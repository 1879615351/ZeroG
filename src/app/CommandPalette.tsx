import React, { useEffect, useState } from "react";
import {
  Blocks,
  BrainCircuit,
  CalendarClock,
  CircleUserRound,
  FolderTree,
  GitBranch,
  GitCompare,
  MessageSquare,
  PanelLeft,
  Plus,
  Search,
  Server,
  Settings,
  Terminal,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import type { SearchHit } from "@/lib/types";

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    createNewThread,
    selectThread,
    setCenterView,
    toggleSidebar,
    toggleDiffPane,
    toggleTerminal,
    setSettingsOpen,
    setAccountModalOpen,
    setSshModalOpen,
    theme,
    setTheme,
  } = useAppStore();

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);

  useEffect(() => {
    if (!commandPaletteOpen) {
      setQuery("");
      setHits([]);
      return;
    }
  }, [commandPaletteOpen]);

  useEffect(() => {
    if (!query.trim()) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      api.searchAll(query).then(setHits).catch(() => {});
    }, 120);
    return () => clearTimeout(timer);
  }, [query]);

  if (!commandPaletteOpen) return null;

  const closeAndRun = (fn: () => void) => {
    setCommandPaletteOpen(false);
    fn();
  };

  const quickCommands = [
    {
      label: "New Local Thread (新建本地线程)",
      shortcut: "⌘N",
      icon: Plus,
      action: () => createNewThread({ envType: "local" }),
    },
    {
      label: "New Isolated Worktree Thread (新建 Git Worktree 并行线程)",
      shortcut: "WT",
      icon: GitBranch,
      action: () => createNewThread({ envType: "worktree" }),
    },
    {
      label: "SSH Remote Connections & Host Memory (SSH 远程连接与主机记忆)",
      shortcut: "SSH",
      icon: Server,
      action: () => setSshModalOpen(true),
    },
    {
      label: "Toggle Left Sidebar (收起/展开左侧边栏)",
      shortcut: "⌘B",
      icon: PanelLeft,
      action: () => toggleSidebar(),
    },
    {
      label: "Open Repository File Explorer (打开仓库文件查看页)",
      shortcut: "⌘E",
      icon: FolderTree,
      action: () => setCenterView("files"),
    },
    {
      label: "Google Account Login & Switcher (登录或切换 Google 账号)",
      shortcut: "",
      icon: CircleUserRound,
      action: () => setAccountModalOpen(true),
    },
    {
      label: "Open Global & Project Memory (打开全局与项目记忆设置)",
      shortcut: "",
      icon: BrainCircuit,
      action: () => setSettingsOpen(true, "memory"),
    },
    {
      label: "Toggle Review & Diff Inspector (切换右侧代码审查面板)",
      shortcut: "⌘⇧D",
      icon: GitCompare,
      action: () => toggleDiffPane(),
    },
    {
      label: "Toggle Integrated Terminal (切换底部终端面板)",
      shortcut: "Ctrl+`",
      icon: Terminal,
      action: () => toggleTerminal(),
    },
    {
      label: "Open Automations & Triage Inbox (打开自动化与收件箱)",
      shortcut: "",
      icon: CalendarClock,
      action: () => setCenterView("automations"),
    },
    {
      label: "Open Skills, Rules & MCP Center (打开技能与扩展中心)",
      shortcut: "",
      icon: Blocks,
      action: () => setCenterView("extensions"),
    },
    {
      label: `Switch to ${theme === "dark" ? "Light" : "Dark"} Theme (切换深浅色主题)`,
      shortcut: "",
      icon: Settings,
      action: () => setTheme(theme === "dark" ? "light" : "dark"),
    },
    {
      label: "Open Global Settings (打开全局与权限设置)",
      shortcut: "⌘,",
      icon: Settings,
      action: () => setSettingsOpen(true),
    },
  ].filter(
    (c) =>
      !query.trim() || c.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div
      onClick={() => setCommandPaletteOpen(false)}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start justify-center pt-[14vh] p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-zinc-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCommandPaletteOpen(false);
              if (e.key === "Enter") {
                if (hits[0]) {
                  closeAndRun(() => selectThread(hits[0].thread_id));
                } else if (quickCommands[0]) {
                  closeAndRun(quickCommands[0].action);
                }
              }
            }}
            placeholder="全文检索历史对话 (FTS5) 或输入操作命令..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] focus:outline-none"
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-400 font-mono-code">
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-2">
          {hits.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase text-zinc-400">
                对话与线程全文检索结果
              </div>
              {hits.map((h) => (
                <button
                  key={`${h.entity_type}-${h.entity_id}`}
                  onClick={() => closeAndRun(() => selectThread(h.thread_id))}
                  className="w-full flex items-start gap-2.5 px-3 py-2 rounded-xl text-left hover:bg-blue-500/10 transition-colors"
                >
                  <MessageSquare className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {h.title}
                    </div>
                    {h.snippet && (
                      <div className="text-[11px] text-zinc-500 truncate">
                        {h.snippet}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}

          <div>
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase text-zinc-400">
              快捷命令
            </div>
            {quickCommands.map((cmd, idx) => {
              const Icon = cmd.icon;
              return (
                <button
                  key={idx}
                  onClick={() => closeAndRun(cmd.action)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs text-[var(--text-primary)] hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-blue-500" />
                    {cmd.label}
                  </span>
                  {cmd.shortcut && (
                    <kbd className="text-[10px] font-mono-code text-zinc-400">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
