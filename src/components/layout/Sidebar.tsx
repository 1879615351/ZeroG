import React from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  ArrowLeftRight,
  Blocks,
  BrainCircuit,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  ExternalLink,
  FolderGit2,
  FolderPlus,
  FolderTree,
  Gauge,
  GitBranch,
  Loader2,
  LogIn,
  Moon,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Sun,
  TerminalSquare,
  Trash2,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { Thread } from "@/lib/types";

export const Sidebar: React.FC = () => {
  const {
    theme,
    setTheme,
    centerView,
    setCenterView,
    cliEnv,
    catalog,
    quota,
    quotaLoading,
    authStatus,
    authLoading,
    authBusy,
    projects,
    threads,
    activeProjectId,
    activeThreadId,
    showArchived,
    triageRuns,
    selectThread,
    createNewThread,
    addProjectByPath,
    removeProject,
    toggleProjectExpanded,
    updateThreadMeta,
    deleteThread,
    setShowArchived,
    setSettingsOpen,
    setCommandPaletteOpen,
    setProtocolInspectorOpen,
    setQuotaModalOpen,
    setAccountModalOpen,
    refreshEnvironment,
    refreshQuota,
    showToast,
  } = useAppStore();

  const geminiGroup = quota?.groups.find((g) =>
    g.name.toLowerCase().includes("gemini")
  );
  const gemini5h = geminiGroup?.buckets.find((b) => b.window === "5h");
  const geminiWeekly = geminiGroup?.buckets.find((b) => b.window === "weekly");

  const unreadTriageCount = triageRuns.filter((r) => r.triage_state === "unread").length;
  const pinnedThreads = threads.filter((t) => t.is_pinned && !t.is_archived);

  const handlePickProjectFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "选择项目代码仓库目录",
      });
      if (typeof selected === "string" && selected.trim()) {
        await addProjectByPath(selected);
      }
    } catch {
      const manual = window.prompt("输入本地代码仓库绝对路径：");
      if (manual && manual.trim()) {
        await addProjectByPath(manual.trim());
      }
    }
  };

  const toggleRemoteDaemon = async () => {
    try {
      const isRunning = catalog?.remote_control_status === "running";
      await api.controlRemoteDaemon(isRunning ? "stop" : "start");
      await refreshEnvironment();
      showToast(isRunning ? "已停止 Remote Control 守护进程" : "已启动 Remote Control 守护进程", "success");
    } catch (e) {
      showToast(`Remote Control 操作失败: ${String(e)}`, "error");
    }
  };

  const renderStatusIndicator = (thread: Thread) => {
    if (thread.status === "running") {
      return <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />;
    }
    if (thread.status === "waiting_approval") {
      return (
        <span
          title="等待权限审批"
          className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0"
        />
      );
    }
    if (thread.status === "error") {
      return <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />;
    }
    if (thread.has_unread) {
      return <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />;
    }
    return <span className="w-1.5 h-1.5 rounded-full bg-zinc-400/50 dark:bg-zinc-600 shrink-0" />;
  };

  const renderThreadRow = (thread: Thread) => {
    const isActive = centerView === "thread" && activeThreadId === thread.id;
    return (
      <div
        key={thread.id}
        onClick={() => selectThread(thread.id)}
        className={cn(
          "group flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer transition-colors",
          isActive
            ? "bg-zinc-200/80 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100 font-medium"
            : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50 hover:text-zinc-900 dark:hover:text-zinc-200"
        )}
      >
        {renderStatusIndicator(thread)}
        <span className="truncate flex-1">{thread.title}</span>

        {thread.env_type === "worktree" && (
          <span
            title={`隔离 Worktree: ${thread.worktree_branch || thread.cwd}`}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0"
          >
            <GitBranch className="w-2.5 h-2.5" />
            wt
          </span>
        )}
        {thread.env_type === "remote" && (
          <span className="px-1.5 py-0.5 text-[10px] rounded bg-purple-500/10 text-purple-500 border border-purple-500/20 shrink-0">
            remote
          </span>
        )}

        <span className="text-[11px] text-zinc-400 dark:text-zinc-500 group-hover:hidden shrink-0">
          {formatRelativeTime(thread.last_active_at)}
        </span>

        <div
          className="hidden group-hover:flex items-center gap-0.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            title={thread.is_pinned ? "取消置顶" : "置顶线程"}
            onClick={() => updateThreadMeta(thread.id, { is_pinned: !thread.is_pinned })}
            className={cn(
              "p-1 rounded hover:bg-zinc-300/60 dark:hover:bg-zinc-700",
              thread.is_pinned && "text-blue-500"
            )}
          >
            <Pin className="w-3 h-3" />
          </button>
          <button
            title="独立窗口弹出 (Pop out)"
            onClick={() => api.popoutThreadWindow(thread.id, thread.title)}
            className="p-1 rounded hover:bg-zinc-300/60 dark:hover:bg-zinc-700"
          >
            <ExternalLink className="w-3 h-3" />
          </button>
          <button
            title={thread.is_archived ? "取消归档" : "归档线程"}
            onClick={() => updateThreadMeta(thread.id, { is_archived: !thread.is_archived })}
            className="p-1 rounded hover:bg-zinc-300/60 dark:hover:bg-zinc-700"
          >
            <Archive className="w-3 h-3" />
          </button>
          <button
            title="删除线程"
            onClick={() => deleteThread(thread.id)}
            className="p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-500"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-[272px] shrink-0 h-full flex flex-col bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] select-none">
      {/* App Brand & Search Trigger */}
      <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-sm">
            Z
          </div>
          <span className="font-semibold text-sm tracking-tight text-[var(--text-primary)]">
            ZeroG
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-500 font-medium">
            AGY
          </span>
        </div>

        <button
          onClick={() => setCommandPaletteOpen(true)}
          title="全局搜索与命令面板 (Ctrl/Cmd+K)"
          className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-zinc-500 bg-zinc-200/60 dark:bg-zinc-800/70 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
          <kbd className="text-[10px] font-mono-code opacity-75">⌘K</kbd>
        </button>
      </div>

      {/* Primary Command Center Navigation */}
      <div className="px-2.5 space-y-0.5 pb-2 border-b border-[var(--border-subtle)]">
        <button
          onClick={() => createNewThread()}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] font-medium text-zinc-800 dark:text-zinc-100 bg-zinc-200/60 dark:bg-zinc-800/60 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors"
        >
          <span className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-500" />
            New thread
          </span>
          <kbd className="text-[10px] text-zinc-400 font-mono-code">⌘N</kbd>
        </button>

        <button
          onClick={() => setCenterView("files")}
          className={cn(
            "w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition-colors",
            centerView === "files"
              ? "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium"
              : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/40 dark:hover:bg-zinc-800/40"
          )}
        >
          <span className="flex items-center gap-2">
            <FolderTree className="w-4 h-4 text-sky-500" />
            仓库文件浏览
          </span>
          <kbd className="text-[10px] text-zinc-400 font-mono-code">⌘E</kbd>
        </button>

        <button
          onClick={() => setCenterView("automations")}
          className={cn(
            "w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition-colors",
            centerView === "automations"
              ? "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium"
              : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/40 dark:hover:bg-zinc-800/40"
          )}
        >
          <span className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-amber-500" />
            Automations & Triage
          </span>
          {unreadTriageCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[11px] font-semibold bg-blue-500 text-white">
              {unreadTriageCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setCenterView("extensions")}
          className={cn(
            "w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition-colors",
            centerView === "extensions"
              ? "bg-zinc-200/80 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 font-medium"
              : "text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/40 dark:hover:bg-zinc-800/40"
          )}
        >
          <span className="flex items-center gap-2">
            <Blocks className="w-4 h-4 text-emerald-500" />
            Skills, Rules & MCP
          </span>
        </button>
      </div>

      {/* Scrollable Pinned + Project/Thread Hierarchy */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4">
        {pinnedThreads.length > 0 && (
          <div>
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Pinned
            </div>
            <div className="space-y-0.5">{pinnedThreads.map(renderThreadRow)}</div>
          </div>
        )}

        <div>
          <div className="px-2 pb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Projects
            </span>
            <button
              onClick={handlePickProjectFolder}
              title="导入本地 Git 仓库项目"
              className="flex items-center gap-1 text-[11px] text-blue-500 hover:text-blue-400 font-medium"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              添加项目
            </button>
          </div>

          {projects.length === 0 ? (
            <div className="mx-1 p-3 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 text-center space-y-2">
              <FolderGit2 className="w-6 h-6 mx-auto text-zinc-400" />
              <p className="text-xs text-zinc-500">
                导入本地代码仓库以开启多 Worktree 并行编码会话
              </p>
              <button
                onClick={handlePickProjectFolder}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                选择本地目录
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {projects.map((proj) => {
                const projThreads = threads.filter((t) => t.project_id === proj.id);
                const isSelectedProj = activeProjectId === proj.id;
                return (
                  <div key={proj.id} className="space-y-0.5">
                    <div
                      className={cn(
                        "group flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-semibold cursor-pointer",
                        isSelectedProj
                          ? "text-zinc-900 dark:text-zinc-100"
                          : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                      )}
                      onClick={() => toggleProjectExpanded(proj)}
                    >
                      {proj.is_expanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <FolderGit2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      <span className="truncate flex-1" title={proj.root_path}>
                        {proj.name}
                      </span>

                      <div
                        className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          title="在此项目新建本地线程"
                          onClick={() =>
                            createNewThread({ projectId: proj.id, envType: "local" })
                          }
                          className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          title="在此项目新建隔离 Worktree 线程"
                          onClick={() =>
                            createNewThread({ projectId: proj.id, envType: "worktree" })
                          }
                          className="p-1 rounded hover:bg-emerald-500/15 text-emerald-500"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                        </button>
                        <button
                          title="从列表移除项目"
                          onClick={() => removeProject(proj.id)}
                          className="p-1 rounded hover:bg-red-500/15 text-zinc-400 hover:text-red-500"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {proj.is_expanded && (
                      <div className="pl-3 space-y-0.5">
                        {projThreads.length === 0 ? (
                          <div className="px-2.5 py-1 text-[11px] text-zinc-400 italic">
                            暂无活跃线程
                          </div>
                        ) : (
                          projThreads.map(renderThreadRow)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Account Switcher, Quota Widget, Archived Toggle & CLI Footer */}
      <div className="px-3 py-2 border-t border-[var(--border-subtle)] space-y-2 text-xs">
        {/* Google Account Login / Switcher Pill */}
        {(() => {
          const authed = authStatus?.authenticated ?? false;
          const activeAcc =
            authStatus?.accounts.find((a) => a.id === authStatus.active_account_id) ||
            null;
          const titleText =
            authBusy === "login"
              ? "等待浏览器 Google 授权…"
              : authed
              ? activeAcc?.label || "Google 账号已登录"
              : authStatus?.state === "unauthenticated"
              ? "未登录 Google 账号"
              : "Google 账号管理";
          const subText = authed
            ? activeAcc?.email_hint || authStatus?.tier || "点击切换或管理 Google 账号"
            : "点击使用浏览器或终端登录";

          return (
            <div
              onClick={() => setAccountModalOpen(true)}
              title="点击登录、退出或切换 Google 账号"
              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-zinc-200/55 dark:bg-zinc-900/90 hover:bg-zinc-200 dark:hover:bg-zinc-800/90 border border-[var(--border-subtle)] cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="relative shrink-0">
                  <div
                    className={cn(
                      "w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold text-white",
                      authed
                        ? "bg-gradient-to-br from-blue-500 to-emerald-500"
                        : "bg-zinc-400 dark:bg-zinc-700"
                    )}
                  >
                    {authLoading || authBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : activeAcc ? (
                      activeAcc.label.slice(0, 1).toUpperCase()
                    ) : (
                      <CircleUserRound className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <span
                    className={cn(
                      "absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[var(--bg-sidebar)]",
                      authed
                        ? "bg-emerald-500"
                        : authStatus?.state === "unauthenticated"
                        ? "bg-amber-500"
                        : "bg-zinc-400"
                    )}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                    {titleText}
                  </div>
                  <div className="text-[10px] text-zinc-500 truncate">{subText}</div>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-blue-500/10 text-blue-500 shrink-0">
                {authed ? (
                  <>
                    <ArrowLeftRight className="w-2.5 h-2.5" />
                    切换
                  </>
                ) : (
                  <>
                    <LogIn className="w-2.5 h-2.5" />
                    登录
                  </>
                )}
              </span>
            </div>
          );
        })()}

        {/* Compact Live Quota Status Bar */}
        <div
          onClick={() => setQuotaModalOpen(true)}
          title="点击查看 Gemini & Claude/GPT 详细配额窗口与重置倒计时"
          className="p-2 rounded-xl bg-zinc-200/55 dark:bg-zinc-900/90 hover:bg-zinc-200 dark:hover:bg-zinc-800/90 border border-[var(--border-subtle)] cursor-pointer transition-colors space-y-1.5"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
              <Gauge className="w-3.5 h-3.5 text-blue-500" />
              额度剩余 (Quota)
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                refreshQuota();
              }}
              title="刷新实时额度"
              className="p-0.5 rounded hover:bg-zinc-300/60 dark:hover:bg-zinc-700 text-zinc-400 hover:text-[var(--text-primary)]"
            >
              <RefreshCw
                className={cn("w-3 h-3", quotaLoading && "animate-spin text-blue-500")}
              />
            </button>
          </div>

          {gemini5h || geminiWeekly ? (
            <div className="grid grid-cols-2 gap-2">
              {gemini5h && (
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] text-zinc-500">
                    <span>5h 窗口</span>
                    <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                      {gemini5h.remaining_percent}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-800 overflow-hidden">
                    <div
                      style={{ width: `${gemini5h.remaining_percent}%` }}
                      className={cn(
                        "h-full rounded-full",
                        gemini5h.remaining_percent >= 50
                          ? "bg-emerald-500"
                          : gemini5h.remaining_percent >= 20
                          ? "bg-amber-500"
                          : "bg-red-500"
                      )}
                    />
                  </div>
                </div>
              )}

              {geminiWeekly && (
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] text-zinc-500">
                    <span>周度额度</span>
                    <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                      {geminiWeekly.remaining_percent}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-800 overflow-hidden">
                    <div
                      style={{ width: `${geminiWeekly.remaining_percent}%` }}
                      className={cn(
                        "h-full rounded-full",
                        geminiWeekly.remaining_percent >= 50
                          ? "bg-blue-500"
                          : geminiWeekly.remaining_percent >= 20
                          ? "bg-amber-500"
                          : "bg-red-500"
                      )}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10px] text-zinc-400">
              {quotaLoading ? "正在同步 CLI 实时配额..." : "点击查询实时额度与重置时间"}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-zinc-500">
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors text-[11px]"
          >
            {showArchived ? "隐藏归档线程" : "显示已归档线程"}
          </button>

          <button
            onClick={toggleRemoteDaemon}
            title="切换 Antigravity Remote Control 守护进程"
            className="flex items-center gap-1 text-[11px] hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            <Radio
              className={cn(
                "w-3 h-3",
                catalog?.remote_control_status === "running"
                  ? "text-emerald-500"
                  : "text-zinc-400"
              )}
            />
            RC
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-zinc-200/60 dark:border-zinc-800/60">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={cn(
                "w-2 h-2 rounded-full shrink-0",
                cliEnv?.agy_found ? "bg-emerald-500" : "bg-amber-500"
              )}
            />
            <span className="truncate text-[11px] font-mono-code text-zinc-500">
              {cliEnv?.agy_found ? `agy ${cliEnv.agy_version || ""}` : "agy 未检测到"}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              title="全局与项目记忆设置 (Global & Project Memory)"
              onClick={() => setSettingsOpen(true, "memory")}
              className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-purple-500"
            >
              <BrainCircuit className="w-3.5 h-3.5" />
            </button>
            <button
              title="ACP / Stream-JSON 协议监控器"
              onClick={() => setProtocolInspectorOpen(true)}
              className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200"
            >
              <TerminalSquare className="w-3.5 h-3.5" />
            </button>
            <button
              title="切换深浅色主题"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200"
            >
              {theme === "dark" ? (
                <Sun className="w-3.5 h-3.5" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              title="设置与权限规则 (Cmd/Ctrl+,)"
              onClick={() => setSettingsOpen(true)}
              className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-800 dark:hover:text-zinc-200"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
