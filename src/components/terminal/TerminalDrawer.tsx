import React, { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import {
  Eraser,
  Plus,
  Server,
  Sparkles,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, stripAnsi } from "@/lib/utils";

interface TermTab {
  ptyId: string;
  title: string;
  cwd: string;
  term: Terminal;
  fit: FitAddon;
  recentBuffer: string;
}

export const TerminalDrawer: React.FC = () => {
  const {
    projects,
    threads,
    activeThreadId,
    terminalBootCommand,
    pendingSshPtyRequest,
    consumeTerminalBootCommand,
    consumePendingSshPtyRequest,
    setSshModalOpen,
    refreshSshHosts,
    refreshEnvironment,
    checkAgyUpdate,
    refreshAuthStatus,
    onAccountChanged,
    toggleTerminal,
    injectIntoComposer,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const activeProject =
    projects.find((p) => p.id === activeThread?.project_id) || null;
  const cwd = activeThread?.cwd || "";

  const [tabs, setTabs] = useState<TermTab[]>([]);
  const [activePtyId, setActivePtyId] = useState<string | null>(null);
  const containerRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const loginPtyIds = useRef<Set<string>>(new Set());
  const setupPtyIds = useRef<Set<string>>(new Set());

  const createSshTerminalTab = async (
    sshHostId: string,
    initialCommand?: string | null
  ) => {
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily:
        '"JetBrains Mono", "SF Mono", "Cascadia Code", ui-monospace, monospace',
      theme: {
        background: "#09090b",
        foreground: "#e4e4e7",
        cursor: "#06b6d4",
        selectionBackground: "rgba(6, 182, 212, 0.35)",
      },
      scrollback: 5000,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());

    try {
      let tabRef: TermTab | null = null;
      const info = await api.ptySpawnSsh(
        sshHostId,
        88,
        22,
        (chunk) => {
          term.write(chunk);
          if (tabRef) {
            tabRef.recentBuffer = (tabRef.recentBuffer + chunk).slice(-8000);
          }
        },
        activeThread?.id,
        initialCommand
      );

      term.onData((data) => {
        api.ptyWrite(info.pty_id, data);
      });

      const newTab: TermTab = {
        ptyId: info.pty_id,
        title: info.title,
        cwd: info.cwd,
        term,
        fit,
        recentBuffer: "",
      };
      tabRef = newTab;

      setTabs((prev) => [...prev, newTab]);
      setActivePtyId(info.pty_id);
      refreshSshHosts();
    } catch (e) {
      term.dispose();
      showToast(`启动 SSH 远程终端失败: ${String(e)}`, "error");
    }
  };

  const createNewTerminalTab = async (initialCommand?: string | null) => {
    const isSshActive =
      !initialCommand &&
      (activeThread?.env_type === "ssh" ||
        activeProject?.root_path.startsWith("ssh://") ||
        cwd.startsWith("ssh://"));
    if (isSshActive) {
      const sshHostId =
        (activeProject?.settings_json?.sshHostId as string | undefined) ||
        (cwd.startsWith("ssh://")
          ? cwd.slice("ssh://".length).split("/")[0]
          : null);
      if (sshHostId) {
        await createSshTerminalTab(sshHostId);
        return;
      }
    }

    const effectiveCwd = cwd || ".";
    const effectiveThreadId = activeThread?.id || "global";
    if (!initialCommand && !activeThread && !cwd) {
      showToast("请先选择一个活跃项目线程，或点击右侧 SSH 连接远程服务器", "info");
      return;
    }

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily:
        '"JetBrains Mono", "SF Mono", "Cascadia Code", ui-monospace, monospace',
      theme: {
        background: "#09090b",
        foreground: "#e4e4e7",
        cursor: "#3b82f6",
        selectionBackground: "rgba(59, 130, 246, 0.35)",
      },
      scrollback: 5000,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());

    try {
      let tabRef: TermTab | null = null;
      const isAgySetupCmd =
        !!initialCommand && initialCommand.startsWith("__ZEROG_AGY_SETUP__:");
      const cleanCommand = isAgySetupCmd
        ? initialCommand!.slice("__ZEROG_AGY_SETUP__:".length)
        : initialCommand;
      const isLoginCmd = !!cleanCommand && cleanCommand.includes("--login");
      const info = await api.ptySpawn(
        effectiveThreadId,
        effectiveCwd,
        88,
        22,
        (chunk) => {
          term.write(chunk);
          if (tabRef) {
            tabRef.recentBuffer = (tabRef.recentBuffer + chunk).slice(-8000);
          }
        }
      );

      term.onData((data) => {
        api.ptyWrite(info.pty_id, data);
      });

      const newTab: TermTab = {
        ptyId: info.pty_id,
        title: isAgySetupCmd
          ? "agy 安装/升级"
          : isLoginCmd
          ? "Google 登录"
          : info.title,
        cwd: info.cwd,
        term,
        fit,
        recentBuffer: "",
      };
      tabRef = newTab;

      if (isLoginCmd) {
        loginPtyIds.current.add(info.pty_id);
      }
      if (isAgySetupCmd) {
        setupPtyIds.current.add(info.pty_id);
      }

      setTabs((prev) => [...prev, newTab]);
      setActivePtyId(info.pty_id);

      if (cleanCommand) {
        setTimeout(() => {
          api.ptyWrite(
            info.pty_id,
            isLoginCmd || isAgySetupCmd
              ? `${cleanCommand}; exit\n`
              : `${cleanCommand}\n`
          );
        }, 160);
      }
    } catch (e) {
      term.dispose();
      showToast(`启动终端失败: ${String(e)}`, "error");
    }
  };

  // Handle queued SSH PTY request, boot command (e.g. `agy acp --login` or `agy` setup), or auto-create first tab
  useEffect(() => {
    const pendingSsh = consumePendingSshPtyRequest();
    if (pendingSsh) {
      createSshTerminalTab(pendingSsh.hostId, pendingSsh.initialCommand);
      return;
    }
    const boot = consumeTerminalBootCommand();
    if (boot) {
      createNewTerminalTab(boot);
      return;
    }
    if (tabs.length === 0 && activeThread && cwd) {
      createNewTerminalTab();
    }
  }, [activeThread?.id, terminalBootCommand, pendingSshPtyRequest]);

  // Listen for `pty:exited` so terminal Google login or agy CLI setup refreshes environment automatically
  useEffect(() => {
    if (!(typeof window !== "undefined" && "__TAURI_INTERNALS__" in window)) {
      return;
    }
    const unlistenPromise = listen<{ ptyId: string }>("pty:exited", (ev) => {
      const exitedId = ev.payload?.ptyId;
      if (exitedId && loginPtyIds.current.has(exitedId)) {
        loginPtyIds.current.delete(exitedId);
        refreshAuthStatus().then(() => onAccountChanged());
      }
      if (exitedId && setupPtyIds.current.has(exitedId)) {
        setupPtyIds.current.delete(exitedId);
        Promise.allSettled([
          refreshEnvironment(),
          checkAgyUpdate(false),
          refreshAuthStatus(),
        ]).then(() => {
          showToast("已完成 `agy` CLI 环境安装/更新同步", "success");
        });
      }
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  // Mount xterm instance to DOM container and observe resize
  useEffect(() => {
    const activeTab = tabs.find((t) => t.ptyId === activePtyId);
    if (!activeTab) return;
    const el = containerRefs.current[activeTab.ptyId];
    if (!el) return;

    if (!activeTab.term.element) {
      activeTab.term.open(el);
    }
    const fitNow = () => {
      try {
        activeTab.fit.fit();
        api.ptyResize(
          activeTab.ptyId,
          activeTab.term.cols,
          activeTab.term.rows
        );
      } catch {
        // ignore layout race
      }
    };
    const timer = setTimeout(fitNow, 50);
    const ro = new ResizeObserver(() => fitNow());
    ro.observe(el);

    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, [activePtyId, tabs.length]);

  const closeTab = async (ptyId: string) => {
    const target = tabs.find((t) => t.ptyId === ptyId);
    if (target) {
      target.term.dispose();
      await api.ptyKill(ptyId);
    }
    const next = tabs.filter((t) => t.ptyId !== ptyId);
    setTabs(next);
    if (activePtyId === ptyId) {
      setActivePtyId(next[0]?.ptyId ?? null);
    }
    if (next.length === 0) {
      toggleTerminal(false);
    }
  };

  const handleSendOutputToAgent = () => {
    const activeTab = tabs.find((t) => t.ptyId === activePtyId);
    if (!activeTab) return;
    const selected = activeTab.term.getSelection().trim();
    const raw = selected || stripAnsi(activeTab.recentBuffer).trim().slice(-2400);
    if (!raw) {
      showToast("终端暂无可提取输出，请先执行命令或鼠标框选错误日志", "info");
      return;
    }
    injectIntoComposer(
      `请分析并修复以下终端执行报错输出：\n\`\`\`text\n${raw}\n\`\`\``
    );
    showToast("已将终端日志插入 Composer", "success");
  };

  const handleClearActive = () => {
    const activeTab = tabs.find((t) => t.ptyId === activePtyId);
    activeTab?.term.clear();
  };

  return (
    <div className="h-[260px] shrink-0 flex flex-col border-t border-[var(--border-subtle)] bg-zinc-950 text-zinc-200">
      {/* Terminal Tab Header */}
      <div className="h-9 px-2.5 flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          <span className="inline-flex items-center gap-1.5 px-2 text-xs font-medium text-zinc-400">
            <TerminalIcon className="w-3.5 h-3.5 text-blue-400" />
            Terminal
          </span>

          {tabs.map((tab, i) => (
            <div
              key={tab.ptyId}
              onClick={() => setActivePtyId(tab.ptyId)}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors",
                activePtyId === tab.ptyId
                  ? "bg-zinc-800 text-zinc-100 font-medium"
                  : "text-zinc-400 hover:bg-zinc-800/50"
              )}
            >
              <span className="font-mono-code text-[11px]">
                {i + 1}:{tab.title}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.ptyId);
                }}
                className="text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}

          <button
            onClick={() => createNewTerminalTab()}
            title="新建终端标签页"
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setSshModalOpen(true)}
            title="连接或切换已记忆的 SSH 远程终端"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-cyan-400 hover:bg-cyan-500/15 cursor-pointer transition-colors"
          >
            <Server className="w-3 h-3" />
            SSH
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {cwd && (
            <span className="hidden md:inline text-[11px] font-mono-code text-zinc-500 truncate max-w-[260px]">
              {cwd}
            </span>
          )}
          <button
            onClick={handleSendOutputToAgent}
            title="将选中文本或最近报错输出一键填入 Composer 让 Agent 修复"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 border border-blue-500/30"
          >
            <Sparkles className="w-3 h-3" />
            Ask Agent to Fix
          </button>
          <button
            onClick={handleClearActive}
            title="清屏 (Ctrl+L)"
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => toggleTerminal(false)}
            title="隐藏终端面板 (Ctrl+`)"
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Terminal Viewport */}
      <div className="flex-1 relative overflow-hidden p-1.5">
        {tabs.map((tab) => (
          <div
            key={tab.ptyId}
            ref={(el) => {
              containerRefs.current[tab.ptyId] = el;
            }}
            className={cn(
              "w-full h-full",
              activePtyId === tab.ptyId ? "block" : "hidden"
            )}
          />
        ))}
      </div>
    </div>
  );
};
