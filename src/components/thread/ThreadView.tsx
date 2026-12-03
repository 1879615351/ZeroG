import React, { useState } from "react";
import {
  ArrowLeftRight,
  Bot,
  BrainCircuit,
  Code2,
  Download,
  ExternalLink,
  FolderOpen,
  FolderTree,
  GitBranch,
  GitCompare,
  Laptop,
  Loader2,
  LogIn,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Server,
  Terminal as TerminalIcon,
  TriangleAlert,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { Timeline } from "./Timeline";
import { Composer } from "./Composer";
import {
  WindowControls,
  handleWindowHeaderMouseDown,
} from "@/components/layout/WindowControls";
import { cn } from "@/lib/utils";

export const ThreadView: React.FC = () => {
  const {
    sidebarOpen,
    diffPaneOpen,
    rightPaneTab,
    terminalOpen,
    popoutThreadId,
    cliEnv,
    authStatus,
    projects,
    threads,
    activeThreadId,
    subagentsByThread,
    gitStatus,
    toggleSidebar,
    toggleDiffPane,
    setRightPaneTab,
    setCenterView,
    setSettingsOpen,
    setAccountModalOpen,
    setSshModalOpen,
    connectSshTerminal,
    sshHosts,
    toggleTerminal,
    updateThreadMeta,
    selectThread,
    refreshGitAndDiff,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const activeProject =
    projects.find((p) => p.id === activeThread?.project_id) || null;

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [memorySummarizing, setMemorySummarizing] = useState(false);

  const handleQuickSummarizeMemory = async () => {
    if (!activeThread || memorySummarizing) return;
    setMemorySummarizing(true);
    try {
      await api.summarizeGlobalMemory({
        thread_id: activeThread.id,
        apply_immediately: true,
      });
      showToast(
        "Agent 已从当前会话提炼长期偏好并更新至全局长期记忆 (GEMINI.md)",
        "success"
      );
    } catch (e) {
      showToast(`提炼全局记忆失败: ${String(e)}`, "error");
      setSettingsOpen(true, "memory");
    } finally {
      setMemorySummarizing(false);
    }
  };

  const startEditTitle = () => {
    if (!activeThread) return;
    setTitleDraft(activeThread.title);
    setEditingTitle(true);
  };

  const commitTitle = async () => {
    setEditingTitle(false);
    if (activeThread && titleDraft.trim() && titleDraft.trim() !== activeThread.title) {
      await updateThreadMeta(activeThread.id, { title: titleDraft.trim() });
    }
  };

  const handleHandoff = async (targetEnv: "local" | "worktree") => {
    if (!activeThread || handoffBusy) return;
    setHandoffBusy(true);
    try {
      const res = await api.handoffThread(activeThread.id, targetEnv, true);
      const refreshed = await api.listThreads(useAppStore.getState().showArchived);
      useAppStore.setState({ threads: refreshed });
      await selectThread(activeThread.id);
      await refreshGitAndDiff(res.target_cwd);
      if (res.conflicts.length > 0) {
        showToast("Handoff 完成，存在三方合并冲突，请在右侧 Diff 面板审阅", "error");
      } else {
        showToast(res.message, "success");
      }
    } catch (e) {
      showToast(`Handoff 失败: ${String(e)}`, "error");
    } finally {
      setHandoffBusy(false);
    }
  };

  const availableEditors = (cliEnv?.editors || []).filter((e) => e.available);
  const isSshThread =
    activeThread?.env_type === "ssh" ||
    Boolean(activeProject?.root_path.startsWith("ssh://")) ||
    Boolean(activeThread?.cwd?.startsWith("ssh://"));
  const activeSshHostId =
    (activeProject?.settings_json?.sshHostId as string | undefined) ||
    (activeThread?.cwd?.startsWith("ssh://")
      ? activeThread.cwd.slice("ssh://".length).split("/")[0]
      : null);
  const activeSshHost = activeSshHostId
    ? sshHosts.find((h) => h.id === activeSshHostId) || null
    : null;

  return (
    <div className="flex-1 min-w-[420px] h-full flex flex-col bg-[var(--bg-canvas)]">
      {/* Top Thread Header (also acts as frameless window drag bar) */}
      <header
        data-tauri-drag-region
        onMouseDown={handleWindowHeaderMouseDown}
        className="h-[52px] px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-canvas)] select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {!popoutThreadId && (
            <button
              onClick={() => toggleSidebar()}
              title={
                sidebarOpen
                  ? "收起左侧边栏 (Cmd/Ctrl+B)"
                  : "展开左侧边栏 (Cmd/Ctrl+B)"
              }
              className={cn(
                "p-1.5 rounded-lg transition-colors cursor-pointer",
                !sidebarOpen
                  ? "bg-blue-500/12 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20"
                  : "text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
              )}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>
          )}

          {activeThread ? (
            <div className="flex items-center gap-2.5 min-w-0">
              {editingTitle ? (
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitTitle();
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-[15px] font-bold text-[var(--text-primary)] focus:outline-none"
                />
              ) : (
                <h1
                  data-no-drag="true"
                  onDoubleClick={startEditTitle}
                  title="双击重命名线程标题"
                  className="text-[15px] font-bold tracking-tight text-[var(--text-primary)] truncate cursor-pointer"
                >
                  {activeThread.title}
                </h1>
              )}

              {activeProject && (
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-slate-100 dark:bg-zinc-800/85 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-zinc-700/60 shrink-0">
                  {activeProject.name}
                  {gitStatus?.is_git_repo && (
                    <>
                      <span className="opacity-50">·</span>
                      <GitBranch className="w-3 h-3 text-emerald-500" />
                      <span className="font-mono-code">{gitStatus.current_branch}</span>
                    </>
                  )}
                </span>
              )}
            </div>
          ) : (
            <span className="text-sm font-semibold text-slate-500">
              新建或选择一个工程会话
            </span>
          )}
        </div>

        {/* Right Header Controls: SSH, Handoff, Diff Pill, Open in IDE, Pop-out, Terminal, Diff Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isSshThread && (
            <>
              <button
                onClick={() =>
                  activeSshHostId
                    ? connectSshTerminal(
                        activeSshHostId,
                        "curl -fsSL https://antigravity.google/cli/install.sh | bash && export PATH=\"$HOME/.local/bin:$PATH\" && agy --version"
                      )
                    : setSshModalOpen(true)
                }
                title="在目标远程开发机上一键下载安装或升级 `agy` CLI"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:bg-amber-500/22 border border-amber-500/25 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-500" />
                <span>远端安装 agy</span>
              </button>
              <button
                onClick={() =>
                  activeSshHostId
                    ? connectSshTerminal(activeSshHostId)
                    : setSshModalOpen(true)
                }
                title={
                  activeSshHost
                    ? `打开 ${activeSshHost.username || "root"}@${activeSshHost.host} 交互式 SSH 终端`
                    : "打开 SSH 远程连接管理"
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/22 border border-cyan-500/25 transition-colors cursor-pointer"
              >
                <Server className="w-3.5 h-3.5" />
                <span>
                  {activeSshHost
                    ? `SSH 终端 (${activeSshHost.label})`
                    : "SSH 远程终端"}
                </span>
              </button>
            </>
          )}

          {activeThread && activeThread.env_type === "worktree" && (
            <button
              disabled={handoffBusy}
              onClick={() => handleHandoff("local")}
              title="将隔离 Worktree 中的改动应用回本地主检出目录 (Handoff)"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/25 transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {handoffBusy ? "迁移中..." : "Apply to Local"}
            </button>
          )}

          {activeThread && activeThread.env_type === "local" && gitStatus?.is_git_repo && (
            <button
              disabled={handoffBusy}
              onClick={() => handleHandoff("worktree")}
              title="将当前线程与未提交修改迁移至独立 Git Worktree 并行运行"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-200/60 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
            >
              <Laptop className="w-3.5 h-3.5 text-blue-500" />
              {handoffBusy ? "创建中..." : "Move to Worktree"}
            </button>
          )}

          {/* Repo File Explorer Quick Switch */}
          {activeThread && !isSshThread && !popoutThreadId && (
            <button
              onClick={() => setCenterView("files")}
              title="打开当前仓库/Worktree 文件查看页 (Cmd/Ctrl+E)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 hover:bg-slate-200/80 dark:bg-zinc-800/75 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200/80 dark:border-zinc-700/60 transition-colors cursor-pointer"
            >
              <FolderTree className="w-3.5 h-3.5 text-sky-500" />
              <span className="hidden xl:inline">文件浏览</span>
            </button>
          )}

          {/* Quick Distill Thread to Global Memory Pill */}
          {activeThread && (
            <button
              disabled={memorySummarizing}
              onClick={handleQuickSummarizeMemory}
              title="让 Agent 从当前会话自动提炼长期偏好并写入全局记忆 (~/.gemini/config/GEMINI.md)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 hover:bg-purple-100/90 dark:bg-purple-500/12 dark:hover:bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-500/25 transition-colors cursor-pointer"
            >
              {memorySummarizing ? (
                <Loader2 className="w-3.5 h-3.5 text-purple-600 animate-spin" />
              ) : (
                <BrainCircuit className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              )}
              <span className="hidden sm:inline">记忆提炼</span>
            </button>
          )}

          {/* Subagents Inspector Pill */}
          {activeThread && (
            <button
              onClick={() => {
                if (diffPaneOpen && rightPaneTab === "subagents") {
                  toggleDiffPane(false);
                } else {
                  setRightPaneTab("subagents");
                }
              }}
              title="查看与派发子智能体 (Subagents)"
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer",
                diffPaneOpen && rightPaneTab === "subagents"
                  ? "bg-purple-100 dark:bg-purple-500/22 border-purple-300 dark:border-purple-500/45 text-purple-800 dark:text-purple-200 shadow-2xs"
                  : "bg-purple-50/90 hover:bg-purple-100/80 dark:bg-purple-500/10 dark:hover:bg-purple-500/18 border-purple-200/85 dark:border-purple-500/25 text-purple-700 dark:text-purple-300"
              )}
            >
              <Bot className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              <span>Subagents</span>
              {(subagentsByThread[activeThread.id]?.length || 0) > 0 && (
                <span className="px-1.5 rounded-full text-[10.5px] font-mono-code bg-purple-600 text-white">
                  {subagentsByThread[activeThread.id]?.length}
                </span>
              )}
            </button>
          )}

          {/* Live Diff Summary Pill */}
          {gitStatus?.is_git_repo && (
            <button
              onClick={() => {
                if (diffPaneOpen && rightPaneTab === "diff") {
                  toggleDiffPane(false);
                } else {
                  setRightPaneTab("diff");
                }
              }}
              title="打开/关闭代码审查与 Diff 面板 (Cmd/Ctrl+Shift+D)"
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold font-mono-code border transition-colors cursor-pointer",
                diffPaneOpen && rightPaneTab === "diff"
                  ? "bg-blue-50 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/35 text-blue-700 dark:text-blue-300"
                  : "bg-slate-100 hover:bg-slate-200/80 dark:bg-zinc-800/75 border-slate-200/80 dark:border-zinc-700/60 text-slate-600 dark:text-zinc-300"
              )}
            >
              <GitCompare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="text-emerald-600 dark:text-emerald-400">+{gitStatus.total_additions}</span>
              <span className="text-red-600 dark:text-red-400">-{gitStatus.total_deletions}</span>
            </button>
          )}

          {/* Open in External IDE / File Manager */}
          {activeThread && !isSshThread && (
            <div className="flex items-center">
              {availableEditors.length > 0 ? (
                <button
                  onClick={() =>
                    api.openInExternalEditor(availableEditors[0].id, activeThread.cwd)
                  }
                  title={`在 ${availableEditors[0].name} 中打开当前目录`}
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
                >
                  <Code2 className="w-4 h-4" />
                </button>
              ) : null}
              <button
                onClick={() =>
                  api.openInExternalEditor("file_manager", activeThread.cwd)
                }
                title="在系统文件管理器中打开当前目录"
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeThread && !popoutThreadId && (
            <button
              onClick={() => api.popoutThreadWindow(activeThread.id, activeThread.title)}
              title="弹出独立线程窗口 (Cmd/Ctrl+Shift+P)"
              className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
          )}

          <button
            onClick={() => toggleTerminal()}
            title="打开/关闭底部集成终端 (Ctrl+`)"
            className={cn(
              "p-1.5 rounded-lg transition-colors",
              terminalOpen
                ? "bg-blue-500/15 text-blue-500"
                : "text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
            )}
          >
            <TerminalIcon className="w-4 h-4" />
          </button>

          <button
            onClick={() => toggleDiffPane()}
            title={
              diffPaneOpen
                ? "收起右侧边栏 (Cmd/Ctrl+Shift+D)"
                : "展开右侧边栏 (Cmd/Ctrl+Shift+D)"
            }
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              diffPaneOpen
                ? "bg-blue-500/15 text-blue-500"
                : "text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
            )}
          >
            {diffPaneOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>

          {(!diffPaneOpen || Boolean(popoutThreadId)) && <WindowControls />}
        </div>
      </header>

      {/* Unauthenticated Google Account Banner */}
      {authStatus?.state === "unauthenticated" && (
        <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <TriangleAlert className="w-4 h-4 text-amber-500 shrink-0" />
            <span className="text-[var(--text-primary)] truncate">
              当前尚未登录 Google 账号，登录后即可正常发起 Agent 编码对话并同步模型与配额。
            </span>
          </div>
          <button
            onClick={() => setAccountModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white shrink-0"
          >
            <LogIn className="w-3.5 h-3.5" />
            登录 Google 账号
          </button>
        </div>
      )}

      {/* Virtualized/Grouped Conversation Timeline */}
      <Timeline />

      {/* Sticky Multi-Modal Composer */}
      <Composer />
    </div>
  );
};
