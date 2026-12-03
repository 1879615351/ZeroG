import React, { useEffect, useState } from "react";
import {
  BrainCircuit,
  CircleUserRound,
  Edit3,
  Eye,
  FolderGit2,
  GitBranch,
  Globe,
  Loader2,
  Lock,
  Plus,
  Save,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatBytes } from "@/lib/utils";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";
import type { CliSettingsDto, MemorySnapshotDto, WorktreeRecord } from "@/lib/types";

const MEMORY_SNIPPETS = [
  {
    label: "+ 中文沟通与代码注释偏好",
    text: "\n## 语言与沟通规范\n- 默认使用简体中文与我交流，技术术语与代码标识符保持英文原意。\n- 新增关键公共函数时补充简明中文或英文文档注释。\n",
  },
  {
    label: "+ 工程质量与自测闭环",
    text: "\n## 工程与验证约束\n- 修改代码后必须优先运行对应的类型检查、Linter 与单元测试确认无回归。\n- 保持最小改动面，避免无关重构或引入未声明的外部依赖。\n",
  },
  {
    label: "+ Git 提交规范",
    text: "\n## 版本控制规范\n- Commit message 遵循 Conventional Commits (`feat:`, `fix:`, `refactor:`, `chore:`)。\n- 禁止提交密钥、`.env` 或大体积临时产物。\n",
  },
];

export const SettingsModal: React.FC = () => {
  const {
    settingsOpen,
    settingsInitialTab,
    setSettingsOpen,
    setAccountModalOpen,
    authStatus,
    cliEnv,
    projects,
    activeProjectId,
    activeThreadId,
    autoMemorySummarizeEnabled,
    setAutoMemorySummarizeEnabled,
    refreshEnvironment,
    showToast,
  } = useAppStore();

  const [tab, setTab] = useState<"memory" | "general" | "worktrees">("memory");

  // General & Security state
  const [cliSettings, setCliSettings] = useState<CliSettingsDto | null>(null);
  const [customAgyPath, setCustomAgyPath] = useState("");
  const [allowInput, setAllowInput] = useState("");
  const [denyInput, setDenyInput] = useState("");
  const [keepBg, setKeepBg] = useState(false);
  const [worktrees, setWorktrees] = useState<WorktreeRecord[]>([]);

  // Global & Project Memory state
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [projectScopeTab, setProjectScopeTab] = useState<"shared" | "private">("shared");
  const [sharedFileName, setSharedFileName] = useState<"AGENTS.md" | "GEMINI.md">("AGENTS.md");
  const [memorySnap, setMemorySnap] = useState<MemorySnapshotDto | null>(null);
  const [globalMemDraft, setGlobalMemDraft] = useState("");
  const [globalPreviewMode, setGlobalPreviewMode] = useState<boolean>(false);
  const [summarizingScope, setSummarizingScope] = useState<"thread" | "recent" | null>(null);
  const [memFocusHint, setMemFocusHint] = useState("");
  const [projSharedDraft, setProjSharedDraft] = useState("");
  const [projPrivateDraft, setProjPrivateDraft] = useState("");

  useEffect(() => {
    if (!settingsOpen) return;
    setTab(settingsInitialTab || "memory");
    const defaultPid = activeProjectId || projects[0]?.id || "";
    setSelectedProjectId(defaultPid);

    api.getCliSettings().then(setCliSettings).catch(() => {});
    api.listWorktrees().then(setWorktrees).catch(() => {});
    setCustomAgyPath(cliEnv?.agy_path || "");
  }, [settingsOpen, settingsInitialTab, activeProjectId, projects, cliEnv?.agy_path]);

  // Load Global + Selected Project Memory snapshot
  useEffect(() => {
    if (!settingsOpen) return;
    api
      .getMemorySnapshot(selectedProjectId || null, sharedFileName)
      .then((snap) => {
        setMemorySnap(snap);
        setGlobalMemDraft(snap.global_memory_content);
        setGlobalPreviewMode(Boolean(snap.global_memory_content.trim()));
        setProjSharedDraft(snap.project_shared_content);
        setProjPrivateDraft(snap.project_private_memory);
        if (
          snap.project_shared_file === "GEMINI.md" ||
          snap.project_shared_file === "AGENTS.md"
        ) {
          setSharedFileName(snap.project_shared_file);
        }
      })
      .catch(() => {});
  }, [settingsOpen, selectedProjectId, sharedFileName]);

  if (!settingsOpen) return null;

  const handleSaveAll = async () => {
    try {
      // 1. Save Global & Project Memory
      const savedMem = await api.saveMemorySnapshot({
        global_memory_content: globalMemDraft,
        project_id: selectedProjectId || null,
        project_shared_file: sharedFileName,
        project_shared_content: selectedProjectId ? projSharedDraft : null,
        project_private_memory: selectedProjectId ? projPrivateDraft : null,
      });
      setMemorySnap(savedMem);

      // Reload projects in store so updated `privateMemory` in settings_json is live immediately
      const freshProjects = await api.listProjects();
      useAppStore.setState({ projects: freshProjects });

      // 2. Save CLI Settings & Runtime prefs
      if (customAgyPath.trim() !== (cliEnv?.agy_path || "")) {
        await api.setCustomAgyPath(customAgyPath.trim() || null);
        await refreshEnvironment();
      }
      await api.setKeepInBackground(keepBg);

      if (cliSettings) {
        const updated = await api.saveCliSettings({
          agentMode: cliSettings.agent_mode,
          enableTerminalSandbox: cliSettings.enable_terminal_sandbox,
          verbosity: cliSettings.verbosity,
          permissions: {
            allow: cliSettings.allow_rules,
            deny: cliSettings.deny_rules,
            ask: cliSettings.ask_rules,
          },
        });
        setCliSettings(updated);
      }

      showToast("已保存全局/项目记忆与 Antigravity 设置", "success");
      setSettingsOpen(false);
    } catch (e) {
      showToast(`保存失败: ${String(e)}`, "error");
    }
  };

  const addAllowRule = () => {
    if (!cliSettings || !allowInput.trim()) return;
    setCliSettings({
      ...cliSettings,
      allow_rules: [...cliSettings.allow_rules, allowInput.trim()],
    });
    setAllowInput("");
  };

  const addDenyRule = () => {
    if (!cliSettings || !denyInput.trim()) return;
    setCliSettings({
      ...cliSettings,
      deny_rules: [...cliSettings.deny_rules, denyInput.trim()],
    });
    setDenyInput("");
  };

  const handleAgentSummarizeGlobalMemory = async (
    scope: "thread" | "recent",
    saveDirectly = true
  ) => {
    if (summarizingScope) return;
    if (scope === "thread" && !activeThreadId) {
      showToast("当前未选中活跃会话线程，已改为从近期全部会话提炼", "info");
    }
    const targetTid = scope === "thread" ? activeThreadId : null;
    setSummarizingScope(scope);
    try {
      const res = await api.summarizeGlobalMemory({
        thread_id: targetTid,
        custom_focus: memFocusHint.trim() || null,
        apply_immediately: saveDirectly,
      });
      setGlobalMemDraft(res.merged_markdown);
      setGlobalPreviewMode(true);
      showToast(
        saveDirectly
          ? `Agent 已从 ${res.source_threads_count || 1} 个会话提炼偏好并自动写入全局记忆`
          : "Agent 已生成合并后的全局长期记忆草稿，确认后点击保存即可生效",
        "success"
      );
    } catch (e) {
      showToast(`Agent 自动提炼全局记忆失败: ${String(e)}`, "error");
    } finally {
      setSummarizingScope(null);
    }
  };

  const globalBytes = new Blob([globalMemDraft]).size;
  const sharedBytes = new Blob([projSharedDraft]).size;
  const byteCap = memorySnap?.per_file_byte_limit || 24000;

  return (
    <div
      onClick={() => setSettingsOpen(false)}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Modal Header & Tabs */}
        <div className="px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Settings className="w-4 h-4 text-blue-500" />
            <span className="font-semibold text-sm text-[var(--text-primary)]">
              设置与记忆中心
            </span>

            <div className="flex items-center gap-1 bg-zinc-200/70 dark:bg-zinc-900 p-0.5 rounded-lg ml-2">
              <button
                onClick={() => setTab("memory")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  tab === "memory"
                    ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                    : "text-zinc-500 hover:text-[var(--text-primary)]"
                )}
              >
                <BrainCircuit className="w-3.5 h-3.5 text-purple-500" />
                全局与项目记忆
              </button>
              <button
                onClick={() => setTab("general")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  tab === "general"
                    ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                    : "text-zinc-500 hover:text-[var(--text-primary)]"
                )}
              >
                <Shield className="w-3.5 h-3.5 text-emerald-500" />
                常规与安全权限
              </button>
              <button
                onClick={() => setTab("worktrees")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  tab === "worktrees"
                    ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                    : "text-zinc-500 hover:text-[var(--text-primary)]"
                )}
              >
                <GitBranch className="w-3.5 h-3.5 text-blue-500" />
                Worktrees ({worktrees.length})
              </button>
            </div>
          </div>

          <button
            onClick={() => setSettingsOpen(false)}
            className="p-1 rounded-lg text-zinc-400 hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs select-text">
          {/* TAB 1: GLOBAL & PROJECT MEMORY */}
          {tab === "memory" && (
            <div className="space-y-6">
              {/* 1. Global Memory */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-blue-500" />
                    <span className="font-semibold text-sm text-[var(--text-primary)]">
                      全局长期记忆 (Global Memory)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {globalMemDraft.trim() && (
                      <button
                        type="button"
                        onClick={() => setGlobalPreviewMode((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-zinc-200/75 dark:bg-zinc-800 text-[var(--text-primary)] cursor-pointer"
                      >
                        {globalPreviewMode ? (
                          <>
                            <Edit3 className="w-3 h-3 text-blue-500" />
                            编辑 Markdown
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3 text-blue-500" />
                            渲染预览
                          </>
                        )}
                      </button>
                    )}
                    <span
                      className={cn(
                        "font-mono-code text-[11px]",
                        globalBytes > byteCap
                          ? "text-red-500 font-semibold"
                          : "text-zinc-400"
                      )}
                    >
                      {formatBytes(globalBytes)} / {formatBytes(byteCap)}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-zinc-500">
                  自动同步保存至{" "}
                  <code className="font-mono-code text-[var(--text-secondary)]">
                    {memorySnap?.global_memory_path || "~/.gemini/config/GEMINI.md"}
                  </code>
                  ，对本机所有项目、所有线程与 `agy` 会话全局常驻生效（适合个人语言偏好、通用编码风格与安全底线）。
                </p>

                {/* Agent Automatic Memory Distillation Card */}
                <div className="p-3 rounded-xl border border-purple-500/30 bg-purple-500/8 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 font-semibold text-xs text-[var(--text-primary)]">
                      <WandSparkles className="w-3.5 h-3.5 text-purple-500" />
                      <span>由 Agent 自动总结记录全局长期记忆</span>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoMemorySummarizeEnabled}
                        onChange={(e) =>
                          setAutoMemorySummarizeEnabled(e.target.checked)
                        }
                      />
                      <span>每轮对话结束后自动增量总结并更新全局记忆</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <input
                      value={memFocusHint}
                      onChange={(e) => setMemFocusHint(e.target.value)}
                      placeholder="可选补充提炼侧重点（例如：总结我的前后端技术栈偏好与注释风格）..."
                      className="flex-1 min-w-[210px] px-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-purple-500"
                    />

                    {activeThreadId && (
                      <button
                        type="button"
                        disabled={!!summarizingScope}
                        onClick={() => handleAgentSummarizeGlobalMemory("thread", true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-600/15 hover:bg-purple-600/25 text-purple-700 dark:text-purple-300 border border-purple-500/30 cursor-pointer transition-colors"
                      >
                        {summarizingScope === "thread" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                        )}
                        从当前会话提炼保存
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={!!summarizingScope}
                      onClick={() => handleAgentSummarizeGlobalMemory("recent", true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-600 hover:bg-purple-500 text-white shadow-xs cursor-pointer transition-colors"
                    >
                      {summarizingScope === "recent" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <WandSparkles className="w-3.5 h-3.5" />
                      )}
                      从近期会话一键总结记录
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  {MEMORY_SNIPPETS.map((snip, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        setGlobalMemDraft((prev) => `${prev.trimEnd()}\n${snip.text}`);
                        setGlobalPreviewMode(false);
                      }}
                      className="px-2 py-0.5 rounded-md text-[11px] bg-zinc-200/70 dark:bg-zinc-800 hover:bg-blue-500/15 hover:text-blue-500 transition-colors cursor-pointer"
                    >
                      {snip.label}
                    </button>
                  ))}
                </div>

                {globalPreviewMode && globalMemDraft.trim() ? (
                  <div
                    onDoubleClick={() => setGlobalPreviewMode(false)}
                    title="双击进入 Markdown 源码编辑"
                    className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] max-h-60 overflow-y-auto"
                  >
                    <MarkdownRenderer
                      content={globalMemDraft}
                      className="text-xs leading-relaxed"
                    />
                  </div>
                ) : (
                  <textarea
                    rows={6}
                    value={globalMemDraft}
                    onChange={(e) => setGlobalMemDraft(e.target.value)}
                    placeholder="输入跨所有项目生效的全局记忆与长期指令（支持标准 Markdown），或点击上方「从近期会话一键总结记录」由 Agent 自动生成..."
                    className="w-full p-3 rounded-xl font-mono-code text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:outline-none focus:border-blue-500 leading-relaxed"
                  />
                )}
              </section>

              {/* 2. Project-Scoped Memory */}
              <section className="space-y-3 pt-4 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <FolderGit2 className="w-4 h-4 text-emerald-500" />
                    <span className="font-semibold text-sm text-[var(--text-primary)]">
                      项目专属记忆 (Project Memory)
                    </span>
                  </div>

                  {projects.length > 0 && (
                    <select
                      value={selectedProjectId}
                      onChange={(e) => setSelectedProjectId(e.target.value)}
                      className="px-2.5 py-1 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-medium"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          项目: {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {projects.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-[var(--border-subtle)] text-center text-zinc-400">
                    请先在主界面左侧导入项目仓库，即可配置该项目的专属共享记忆或本地私有记忆。
                  </div>
                ) : (
                  <>
                    {/* Shared Repo File vs Local Private Memory Switch */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 bg-zinc-200/70 dark:bg-zinc-900 p-0.5 rounded-lg">
                        <button
                          onClick={() => setProjectScopeTab("shared")}
                          className={cn(
                            "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                            projectScopeTab === "shared"
                              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                              : "text-zinc-500"
                          )}
                        >
                          仓库共享记忆 ({sharedFileName})
                        </button>
                        <button
                          onClick={() => setProjectScopeTab("private")}
                          className={cn(
                            "inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                            projectScopeTab === "private"
                              ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                              : "text-zinc-500"
                          )}
                        >
                          <Lock className="w-3 h-3 text-amber-500" />
                          本地私有记忆 (不污染 Git)
                        </button>
                      </div>

                      {projectScopeTab === "shared" && (
                        <div className="flex items-center gap-2">
                          <select
                            value={sharedFileName}
                            onChange={(e) =>
                              setSharedFileName(
                                e.target.value as "AGENTS.md" | "GEMINI.md"
                              )
                            }
                            className="px-2 py-1 rounded text-[11px] font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                          >
                            <option value="AGENTS.md">AGENTS.md (推荐通用标准)</option>
                            <option value="GEMINI.md">GEMINI.md</option>
                          </select>
                          <span className="font-mono-code text-[11px] text-zinc-400">
                            {formatBytes(sharedBytes)} / {formatBytes(byteCap)}
                          </span>
                        </div>
                      )}
                    </div>

                    {projectScopeTab === "shared" ? (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-zinc-500">
                          直接读写项目根目录下的{" "}
                          <code className="font-mono-code text-[var(--text-secondary)]">
                            {memorySnap?.project_shared_path || sharedFileName}
                          </code>
                          ，可随 Git 提交与团队共享，并被 `agy` 原生自动加载（适合项目架构约定、构建测试命令与目录规范）。
                        </p>
                        <textarea
                          rows={7}
                          value={projSharedDraft}
                          onChange={(e) => setProjSharedDraft(e.target.value)}
                          placeholder={`记录当前项目的架构背景、常用构建测试命令与代码规范（保存至仓库根 ${sharedFileName}）...`}
                          className="w-full p-3 rounded-xl font-mono-code text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:outline-none focus:border-blue-500 leading-relaxed"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-zinc-500">
                          仅保存在本地 ZeroG 数据库中，**不会在项目仓库内产生任何未跟踪文件或 Git 改动**；每次在该项目启动新线程时自动作为项目上下文注入给 Agent（适合本地环境变量说明、个人调试备忘与私有业务上下文）。
                        </p>
                        <textarea
                          rows={7}
                          value={projPrivateDraft}
                          onChange={(e) => setProjPrivateDraft(e.target.value)}
                          placeholder="输入仅你本机可见的项目私有记忆（如本地测试账号、端口约定、临时重点关注模块）..."
                          className="w-full p-3 rounded-xl font-mono-code text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:outline-none focus:border-blue-500 leading-relaxed"
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: GENERAL & SECURITY */}
          {tab === "general" && (
            <div className="space-y-5">
              <section className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CircleUserRound className="w-4 h-4 text-blue-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Google 账号与认证状态
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {authStatus?.authenticated
                        ? "当前已通过 agy 官方 Google OAuth 登录，可随时切换其他账号或登出"
                        : "当前未登录 Google 账号，点击右侧按钮发起浏览器或终端登录"}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSettingsOpen(false);
                    setAccountModalOpen(true);
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white shrink-0"
                >
                  {authStatus?.authenticated ? "切换 / 管理账号" : "登录 Google 账号"}
                </button>
              </section>

              <section className="space-y-2.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  1. 运行环境与后台驻留
                </div>
                <div className="space-y-1">
                  <label className="text-zinc-500">
                    `agy` 可执行文件路径 (留空自动从登录 Shell `$PATH` 解析)
                  </label>
                  <input
                    value={customAgyPath}
                    onChange={(e) => setCustomAgyPath(e.target.value)}
                    placeholder="/home/user/.local/bin/agy"
                    className="w-full px-3 py-1.5 rounded-lg font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  />
                  <div className="text-[11px] text-zinc-400">
                    当前沙盒后端: {cliEnv?.sandbox_backend} • Git:{" "}
                    {cliEnv?.git_version || "未找到"}
                  </div>
                </div>

                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepBg}
                    onChange={(e) => setKeepBg(e.target.checked)}
                  />
                  <span>
                    关闭主窗口时最小化至系统托盘，保持后台定时自动化与长会话不断连
                  </span>
                </label>
              </section>

              {cliSettings && (
                <section className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-emerald-500" />
                      2. Antigravity 安全策略 (`settings.json`)
                    </span>
                    <span className="font-mono-code text-[10px] text-zinc-400">
                      {cliSettings.path}
                    </span>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="text-zinc-500">默认执行模式 (`agentMode`)</label>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {[
                          { id: "auto", title: "Auto · 智能自动", desc: "自动读写与沙盒命令" },
                          { id: "accept-edits", title: "Accept Edits", desc: "自动改码，命令需确认" },
                          { id: "plan", title: "Plan · 只读规划", desc: "仅探索与输出方案" },
                          { id: "default", title: "Default · 严格确认", desc: "写文件与命令均询问" },
                        ].map((opt) => {
                          const active = cliSettings.agent_mode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setCliSettings({
                                  ...cliSettings,
                                  agent_mode: opt.id,
                                })
                              }
                              className={cn(
                                "p-2.5 rounded-xl border text-left transition-all cursor-pointer",
                                active
                                  ? "border-blue-500 bg-blue-500/10 shadow-2xs"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-zinc-400 dark:hover:border-zinc-700"
                              )}
                            >
                              <div
                                className={cn(
                                  "text-xs font-semibold truncate",
                                  active ? "text-blue-500" : "text-[var(--text-primary)]"
                                )}
                              >
                                {opt.title}
                              </div>
                              <div className="text-[10.5px] text-zinc-500 truncate mt-0.5">
                                {opt.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <label className="flex items-center gap-2 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={cliSettings.enable_terminal_sandbox}
                        onChange={(e) =>
                          setCliSettings({
                            ...cliSettings,
                            enable_terminal_sandbox: e.target.checked,
                          })
                        }
                      />
                      <span>默认开启终端沙盒 (`enableTerminalSandbox`)</span>
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-zinc-500">
                      白名单规则 (`permissions.allow` — 如 `command(git)`、`write_file(src/)`)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        value={allowInput}
                        onChange={(e) => setAllowInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && addAllowRule()}
                        placeholder="command(cargo test)"
                        className="flex-1 px-2.5 py-1.5 rounded-lg font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      />
                      <button
                        onClick={addAllowRule}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {cliSettings.allow_rules.map((r, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono-code text-[11px]"
                        >
                          {r}
                          <button
                            onClick={() =>
                              setCliSettings({
                                ...cliSettings,
                                allow_rules: cliSettings.allow_rules.filter(
                                  (_, i) => i !== idx
                                ),
                              })
                            }
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-zinc-500">
                      高优拦截黑名单 (`permissions.deny` — 优先级高于 Ask & Allow)
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        value={denyInput}
                        onChange={(e) => setDenyInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && addDenyRule()}
                        placeholder="command(rm -rf /)"
                        className="flex-1 px-2.5 py-1.5 rounded-lg font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      />
                      <button
                        onClick={addDenyRule}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {cliSettings.deny_rules.map((r, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/10 text-red-500 font-mono-code text-[11px]"
                        >
                          {r}
                          <button
                            onClick={() =>
                              setCliSettings({
                                ...cliSettings,
                                deny_rules: cliSettings.deny_rules.filter(
                                  (_, i) => i !== idx
                                ),
                              })
                            }
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB 3: WORKTREES GC */}
          {tab === "worktrees" && (
            <section className="space-y-2.5">
              <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-emerald-500" />
                受管 Git Worktrees 磁盘清理 ({worktrees.length})
              </div>
              {worktrees.length === 0 ? (
                <div className="py-10 text-center text-zinc-400 border border-dashed border-[var(--border-subtle)] rounded-xl">
                  当前无活跃受管 Worktree 目录
                </div>
              ) : (
                <div className="space-y-1.5">
                  {worktrees.map((wt) => (
                    <div
                      key={wt.id}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono-code text-xs font-semibold text-emerald-500">
                          {wt.branch_name}
                        </div>
                        <div className="font-mono-code text-[11px] text-zinc-500 truncate">
                          {wt.worktree_path}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await api.cleanupWorktree(wt.id, true);
                          setWorktrees((prev) => prev.filter((x) => x.id !== wt.id));
                          showToast(`已清理 Worktree: ${wt.branch_name}`, "info");
                        }}
                        className="p-1.5 text-zinc-400 hover:text-red-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex justify-end gap-2">
          <button
            onClick={() => setSettingsOpen(false)}
            className="px-3.5 py-1.5 rounded-lg text-xs text-zinc-500"
          >
            取消
          </button>
          <button
            onClick={handleSaveAll}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
          >
            <Save className="w-3.5 h-3.5" />
            保存全部更改
          </button>
        </div>
      </div>
    </div>
  );
};
