import { create } from "zustand";
import { api } from "@/lib/api";
import { parseFileReference } from "@/lib/utils";
import type {
  AgentStreamEvent,
  AuthStatusDto,
  Automation,
  AutomationRun,
  CliEnvironmentStatus,
  FileDiffDto,
  GitRepoStatus,
  GoogleLoginMethod,
  MessageRecord,
  ModelsAndAgentsCatalog,
  PendingPermissionDto,
  Project,
  PromptAttachment,
  ProtocolFrameLog,
  QueuedPromptItem,
  QuotaSummaryDto,
  ReviewComment,
  SubagentRunItem,
  Thread,
  ThreadEnvType,
} from "@/lib/types";

export type CenterViewMode = "thread" | "files" | "automations" | "extensions";
export type RightPaneTab = "diff" | "file" | "subagents";
export type DiffRangeMode = "unstaged" | "staged" | "vs_base" | "last_turn";
export type DiffViewStyle = "unified" | "split" | "quick_edit";

export interface InspectedFileTarget {
  targetPath: string;
  label?: string;
  startLine: number | null;
  endLine: number | null;
  preferTab?: "content" | "changes";
  nonce: number;
}

interface AppStoreState {
  // Theme & Workbench Layout
  theme: "dark" | "light";
  centerView: CenterViewMode;
  sidebarOpen: boolean;
  diffPaneOpen: boolean;
  rightPaneTab: RightPaneTab;
  terminalOpen: boolean;
  settingsOpen: boolean;
  settingsInitialTab: "memory" | "general" | "worktrees";
  commandPaletteOpen: boolean;
  protocolInspectorOpen: boolean;
  quotaModalOpen: boolean;
  accountModalOpen: boolean;
  popoutThreadId: string | null;

  // Google Account (agy official auth)
  authStatus: AuthStatusDto | null;
  authLoading: boolean;
  authBusy: "login" | "logout" | null;
  /** Command typed into a freshly spawned terminal tab (e.g. `agy acp --login`). */
  terminalBootCommand: string | null;

  // Environment, Catalog & Quota
  cliEnv: CliEnvironmentStatus | null;
  catalog: ModelsAndAgentsCatalog | null;
  quota: QuotaSummaryDto | null;
  quotaLoading: boolean;

  // Projects & Threads
  projects: Project[];
  threads: Thread[];
  activeProjectId: string | null;
  activeThreadId: string | null;
  showArchived: boolean;

  // Conversation State
  messagesByThread: Record<string, MessageRecord[]>;
  queuesByThread: Record<string, QueuedPromptItem[]>;
  permissionsByThread: Record<string, PendingPermissionDto[]>;
  subagentsByThread: Record<string, SubagentRunItem[]>;
  protocolFrames: ProtocolFrameLog[];

  // Composer external injection
  composerInjectedText: string;
  composerInjectedAttachments: PromptAttachment[];

  // Review & Git Diff State
  gitStatus: GitRepoStatus | null;
  diffs: FileDiffDto[];
  diffMode: DiffRangeMode;
  diffBaseBranch: string | null;
  selectedTurnBaseRef: string | null;
  selectedDiffFile: string | null;
  diffViewStyle: DiffViewStyle;
  reviewComments: ReviewComment[];
  inspectedFile: InspectedFileTarget | null;
  recentInspectedFiles: string[];

  // Automations & Triage
  automations: Automation[];
  triageRuns: AutomationRun[];

  // Toast message
  toast: { message: string; kind: "info" | "success" | "error" } | null;

  // Actions
  initApp: (popoutThreadId?: string | null) => Promise<void>;
  setTheme: (theme: "dark" | "light") => void;
  setCenterView: (view: CenterViewMode) => void;
  toggleSidebar: () => void;
  toggleDiffPane: (force?: boolean) => void;
  setRightPaneTab: (tab: RightPaneTab) => void;
  toggleTerminal: (force?: boolean) => void;
  setSettingsOpen: (
    open: boolean,
    tab?: "memory" | "general" | "worktrees"
  ) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setProtocolInspectorOpen: (open: boolean) => void;
  setQuotaModalOpen: (open: boolean) => void;
  setAccountModalOpen: (open: boolean) => void;
  showToast: (message: string, kind?: "info" | "success" | "error") => void;

  refreshAuthStatus: () => Promise<void>;
  loginGoogle: (opts: {
    methodId?: GoogleLoginMethod;
    accountId?: string | null;
    logoutFirst?: boolean;
  }) => Promise<boolean>;
  cancelGoogleLogin: () => Promise<void>;
  logoutGoogle: () => Promise<boolean>;
  startTerminalLogin: (logoutFirst?: boolean) => Promise<void>;
  consumeTerminalBootCommand: () => string | null;
  onAccountChanged: () => Promise<void>;

  refreshEnvironment: () => Promise<void>;
  refreshQuota: () => Promise<void>;
  refreshThreadSubagents: (threadId?: string) => Promise<void>;
  addProjectByPath: (path: string) => Promise<Project | null>;
  removeProject: (projectId: string) => Promise<void>;
  toggleProjectExpanded: (project: Project) => Promise<void>;

  selectThread: (threadId: string) => Promise<void>;
  createNewThread: (opts?: {
    projectId?: string;
    envType?: ThreadEnvType;
    title?: string;
    baseBranch?: string;
    model?: string;
    effort?: string;
    agentMode?: string;
    sandboxEnabled?: boolean;
  }) => Promise<Thread | null>;
  updateThreadMeta: (
    threadId: string,
    patch: Partial<Pick<Thread, "title" | "is_pinned" | "is_archived" | "model" | "effort" | "agent_mode" | "agent_profile" | "sandbox_enabled" | "follow_up_behavior">>
  ) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  setShowArchived: (show: boolean) => Promise<void>;

  sendPrompt: (
    text: string,
    attachments: PromptAttachment[],
    overrideBehavior?: "steer" | "queue"
  ) => Promise<void>;
  handleStreamEvent: (evt: AgentStreamEvent) => void;
  cancelActiveTurn: (threadId?: string) => Promise<void>;
  injectIntoComposer: (text?: string, attachments?: PromptAttachment[]) => void;
  clearComposerInjection: () => void;

  refreshGitAndDiff: (cwdOverride?: string) => Promise<void>;
  setDiffMode: (mode: DiffRangeMode, turnBaseRef?: string | null) => Promise<void>;
  setSelectedDiffFile: (path: string | null) => void;
  setDiffViewStyle: (style: DiffViewStyle) => void;
  refreshReviewComments: (threadId: string) => Promise<void>;
  openReferencedFile: (
    rawRef: string,
    opts?: {
      label?: string;
      preferTab?: "content" | "changes";
    }
  ) => void;

  refreshAutomationsAndTriage: () => Promise<void>;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  theme: "dark",
  centerView: "thread",
  sidebarOpen: true,
  diffPaneOpen: true,
  rightPaneTab: "diff",
  terminalOpen: false,
  settingsOpen: false,
  settingsInitialTab: "memory",
  commandPaletteOpen: false,
  protocolInspectorOpen: false,
  quotaModalOpen: false,
  accountModalOpen: false,
  popoutThreadId: null,

  authStatus: null,
  authLoading: false,
  authBusy: null,
  terminalBootCommand: null,

  cliEnv: null,
  catalog: null,
  quota: null,
  quotaLoading: false,

  projects: [],
  threads: [],
  activeProjectId: null,
  activeThreadId: null,
  showArchived: false,

  messagesByThread: {},
  queuesByThread: {},
  permissionsByThread: {},
  subagentsByThread: {},
  protocolFrames: [],

  composerInjectedText: "",
  composerInjectedAttachments: [],

  gitStatus: null,
  diffs: [],
  diffMode: "unstaged",
  diffBaseBranch: null,
  selectedTurnBaseRef: null,
  selectedDiffFile: null,
  diffViewStyle: "unified",
  reviewComments: [],
  inspectedFile: null,
  recentInspectedFiles: [],

  automations: [],
  triageRuns: [],
  toast: null,

  showToast: (message, kind = "info") => {
    set({ toast: { message, kind } });
    setTimeout(() => {
      if (get().toast?.message === message) {
        set({ toast: null });
      }
    }, 3800);
  },

  setTheme: (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    set({ theme });
  },

  setCenterView: (centerView) => set({ centerView }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  toggleDiffPane: (force) =>
    set((s) => ({ diffPaneOpen: force !== undefined ? force : !s.diffPaneOpen })),
  setRightPaneTab: (rightPaneTab) => set({ rightPaneTab, diffPaneOpen: true }),
  toggleTerminal: (force) =>
    set((s) => ({ terminalOpen: force !== undefined ? force : !s.terminalOpen })),
  setSettingsOpen: (settingsOpen, tab) =>
    set((s) => ({
      settingsOpen,
      settingsInitialTab: tab || s.settingsInitialTab,
    })),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setProtocolInspectorOpen: (protocolInspectorOpen) => set({ protocolInspectorOpen }),
  setQuotaModalOpen: (quotaModalOpen) => set({ quotaModalOpen }),
  setAccountModalOpen: (accountModalOpen) => {
    set({ accountModalOpen });
    if (accountModalOpen && !get().authLoading && !get().authBusy) {
      get().refreshAuthStatus();
    }
  },

  refreshAuthStatus: async () => {
    if (get().authLoading) return;
    set({ authLoading: true });
    try {
      const authStatus = await api.getAuthStatus();
      set({ authStatus, authLoading: false });
    } catch (e) {
      set({ authLoading: false });
      get().showToast(`检测登录状态失败: ${String(e)}`, "error");
    }
  },

  onAccountChanged: async () => {
    // Account changes affect available models, tier and quota buckets.
    set({ quota: null });
    await Promise.allSettled([get().refreshEnvironment(), get().refreshQuota()]);
  },

  loginGoogle: async ({ methodId, accountId, logoutFirst }) => {
    if (get().authBusy) return false;
    set({ authBusy: "login" });
    try {
      const authStatus = await api.loginGoogleAccount({
        method_id: methodId ?? null,
        account_id: accountId ?? null,
        logout_first: !!logoutFirst,
      });
      set({ authStatus, authBusy: null });
      get().showToast("Google 账号登录成功，正在刷新模型与额度…", "success");
      await get().onAccountChanged();
      return true;
    } catch (e) {
      set({ authBusy: null });
      const msg = String(e);
      get().showToast(msg.includes("已取消") ? "已取消 Google 登录" : msg, msg.includes("已取消") ? "info" : "error");
      // Logout may already have happened even if the login failed / was cancelled.
      get().refreshAuthStatus();
      return false;
    }
  },

  cancelGoogleLogin: async () => {
    await api.cancelGoogleLogin();
  },

  logoutGoogle: async () => {
    if (get().authBusy) return false;
    set({ authBusy: "logout" });
    try {
      const authStatus = await api.logoutGoogleAccount();
      set({ authStatus, authBusy: null, quota: null });
      get().showToast("已退出当前 Google 账号", "success");
      return true;
    } catch (e) {
      set({ authBusy: null });
      get().showToast(String(e), "error");
      return false;
    }
  },

  startTerminalLogin: async (logoutFirst = false) => {
    if (logoutFirst) {
      const ok = await get().logoutGoogle();
      if (!ok) return;
    }
    const bin = get().cliEnv?.agy_path || "agy";
    const quoted = /\s/.test(bin) ? `"${bin}"` : bin;
    set({
      terminalBootCommand: `${quoted} acp --login`,
      terminalOpen: true,
      accountModalOpen: false,
    });
    get().showToast("已在底部终端启动 `agy acp --login`，完成后回到账号面板点击「重新检测」", "info");
  },

  consumeTerminalBootCommand: () => {
    const cmd = get().terminalBootCommand;
    if (cmd) set({ terminalBootCommand: null });
    return cmd;
  },

  initApp: async (popoutThreadId = null) => {
    set({ popoutThreadId });
    const [cliEnv, catalog, projects, threads, automations, triageRuns] =
      await Promise.all([
        api.detectCliEnvironment(),
        api.listModelsAndAgents(),
        api.listProjects(),
        api.listThreads(false),
        api.listAutomations(),
        api.listTriageRuns(),
      ]);

    set({
      cliEnv,
      catalog,
      projects,
      threads,
      automations,
      triageRuns,
      activeProjectId: projects[0]?.id ?? null,
    });

    // Fetch quota & auth state non-blockingly so main workbench opens immediately
    get().refreshQuota();
    if (!popoutThreadId) get().refreshAuthStatus();

    const targetThreadId = popoutThreadId || threads[0]?.id || null;
    if (targetThreadId) {
      await get().selectThread(targetThreadId);
    }
  },

  refreshEnvironment: async () => {
    const [cliEnv, catalog] = await Promise.all([
      api.detectCliEnvironment(),
      api.listModelsAndAgents(),
    ]);
    set({ cliEnv, catalog });
  },

  refreshQuota: async () => {
    if (get().quotaLoading) return;
    set({ quotaLoading: true });
    try {
      const quota = await api.getQuotaSummary();
      set({ quota, quotaLoading: false });
    } catch {
      set({ quotaLoading: false });
    }
  },

  refreshThreadSubagents: async (threadId) => {
    const tid = threadId || get().activeThreadId;
    if (!tid) return;
    try {
      const items = await api.listThreadSubagents(tid);
      set((s) => ({
        subagentsByThread: { ...s.subagentsByThread, [tid]: items },
      }));
    } catch {
      // ignore
    }
  },

  addProjectByPath: async (path: string) => {
    try {
      const proj = await api.addProject(path);
      const projects = await api.listProjects();
      set({ projects, activeProjectId: proj.id });
      const existingThread = get().threads.find((t) => t.project_id === proj.id);
      if (existingThread) {
        await get().selectThread(existingThread.id);
      } else {
        await get().createNewThread({ projectId: proj.id, envType: "local" });
      }
      get().showToast(`已导入项目 ${proj.name}`, "success");
      return proj;
    } catch (e) {
      get().showToast(`导入项目失败: ${String(e)}`, "error");
      return null;
    }
  },

  removeProject: async (projectId: string) => {
    await api.removeProject(projectId);
    const [projects, threads] = await Promise.all([
      api.listProjects(),
      api.listThreads(get().showArchived),
    ]);
    const nextThread = threads[0]?.id ?? null;
    set({
      projects,
      threads,
      activeProjectId: projects[0]?.id ?? null,
      activeThreadId: nextThread,
    });
    if (nextThread) {
      await get().selectThread(nextThread);
    } else {
      set({ gitStatus: null, diffs: [] });
    }
  },

  toggleProjectExpanded: async (project: Project) => {
    const updated = await api.updateProject({
      project_id: project.id,
      is_expanded: !project.is_expanded,
    });
    set((s) => ({
      projects: s.projects.map((p) => (p.id === updated.id ? updated : p)),
    }));
  },

  selectThread: async (threadId: string) => {
    const thread = get().threads.find((t) => t.id === threadId);
    set({
      activeThreadId: threadId,
      centerView: "thread",
      activeProjectId: thread?.project_id ?? get().activeProjectId,
    });

    if (thread?.has_unread) {
      const updated = await api.updateThread({ thread_id: threadId, has_unread: false });
      set((s) => ({
        threads: s.threads.map((t) => (t.id === threadId ? updated : t)),
      }));
    }

    const [msgs, queue, perms, comments, subagents] = await Promise.all([
      api.listMessages(threadId),
      api.getThreadQueue(threadId),
      api.listPendingPermissions(threadId),
      api.listReviewComments(threadId),
      api.listThreadSubagents(threadId),
    ]);

    set((s) => ({
      messagesByThread: { ...s.messagesByThread, [threadId]: msgs },
      queuesByThread: { ...s.queuesByThread, [threadId]: queue },
      permissionsByThread: { ...s.permissionsByThread, [threadId]: perms },
      subagentsByThread: { ...s.subagentsByThread, [threadId]: subagents },
      reviewComments: comments,
    }));

    // Subscribe to live stream if thread is currently running
    await api.subscribeThreadStream(threadId, get().handleStreamEvent);

    const freshThread = get().threads.find((t) => t.id === threadId);
    if (freshThread) {
      await api.watchWorkspace(freshThread.cwd);
      await get().refreshGitAndDiff(freshThread.cwd);
    }
  },

  createNewThread: async (opts) => {
    const state = get();
    const projectId = opts?.projectId || state.activeProjectId || state.projects[0]?.id;
    if (!projectId) {
      state.showToast("请先点击左侧「添加项目」导入一个代码目录", "info");
      return null;
    }
    try {
      const created = await api.createThread({
        project_id: projectId,
        title: opts?.title || "New Thread",
        env_type: opts?.envType || "local",
        base_branch: opts?.baseBranch,
        model: opts?.model,
        effort: opts?.effort,
        agent_mode: opts?.agentMode,
        sandbox_enabled: opts?.sandboxEnabled,
      });
      const threads = await api.listThreads(state.showArchived);
      set({
        threads,
        activeProjectId: projectId,
        activeThreadId: created.id,
        centerView: "thread",
        messagesByThread: { ...get().messagesByThread, [created.id]: [] },
      });
      await api.watchWorkspace(created.cwd);
      await get().refreshGitAndDiff(created.cwd);
      return created;
    } catch (e) {
      state.showToast(`创建线程失败: ${String(e)}`, "error");
      return null;
    }
  },

  updateThreadMeta: async (threadId, patch) => {
    const updated = await api.updateThread({
      thread_id: threadId,
      title: patch.title,
      is_pinned: patch.is_pinned,
      is_archived: patch.is_archived,
      model: patch.model ?? undefined,
      effort: patch.effort ?? undefined,
      agent_mode: patch.agent_mode,
      agent_profile: patch.agent_profile ?? undefined,
      sandbox_enabled: patch.sandbox_enabled,
      follow_up_behavior: patch.follow_up_behavior,
    });
    const threads = await api.listThreads(get().showArchived);
    set({
      threads: threads.map((t) => (t.id === updated.id ? updated : t)),
    });
  },

  deleteThread: async (threadId: string) => {
    await api.deleteThread(threadId, true);
    const threads = await api.listThreads(get().showArchived);
    const nextId =
      get().activeThreadId === threadId ? threads[0]?.id ?? null : get().activeThreadId;
    set({ threads, activeThreadId: nextId });
    if (nextId) {
      await get().selectThread(nextId);
    }
  },

  setShowArchived: async (show: boolean) => {
    const threads = await api.listThreads(show);
    set({ showArchived: show, threads });
  },

  sendPrompt: async (text, attachments, overrideBehavior) => {
    let threadId = get().activeThreadId;
    if (!threadId) {
      const created = await get().createNewThread();
      if (!created) return;
      threadId = created.id;
    }
    try {
      await api.sendPrompt(
        {
          thread_id: threadId,
          text,
          attachments,
          override_behavior: overrideBehavior,
        },
        get().handleStreamEvent
      );
      const threads = await api.listThreads(get().showArchived);
      set({ threads });
    } catch (e) {
      get().showToast(`发送失败: ${String(e)}`, "error");
    }
  },

  handleStreamEvent: (evt: AgentStreamEvent) => {
    if (evt.type === "protocol_frame") {
      set((s) => ({
        protocolFrames: [...s.protocolFrames.slice(-199), evt],
      }));
      return;
    }

    if (evt.type === "turn_started") {
      api.listMessages(evt.thread_id).then((msgs) => {
        set((s) => ({
          messagesByThread: { ...s.messagesByThread, [evt.thread_id]: msgs },
          threads: s.threads.map((t) =>
            t.id === evt.thread_id ? { ...t, status: "running" } : t
          ),
        }));
      });
      return;
    }

    if (evt.type === "thought_delta") {
      set((s) => {
        const list = s.messagesByThread[evt.thread_id] || [];
        return {
          messagesByThread: {
            ...s.messagesByThread,
            [evt.thread_id]: list.map((m) =>
              m.id === evt.message_id
                ? { ...m, thoughts_text: (m.thoughts_text || "") + evt.delta }
                : m
            ),
          },
        };
      });
      return;
    }

    if (evt.type === "text_delta") {
      set((s) => {
        const list = s.messagesByThread[evt.thread_id] || [];
        return {
          messagesByThread: {
            ...s.messagesByThread,
            [evt.thread_id]: list.map((m) =>
              m.id === evt.message_id
                ? {
                    ...m,
                    content_json: {
                      ...m.content_json,
                      text: (m.content_json.text || "") + evt.delta,
                    },
                  }
                : m
            ),
          },
        };
      });
      return;
    }

    if (evt.type === "plan_updated") {
      set((s) => {
        const list = s.messagesByThread[evt.thread_id] || [];
        return {
          messagesByThread: {
            ...s.messagesByThread,
            [evt.thread_id]: list.map((m) =>
              m.id === evt.message_id ? { ...m, plan_steps: evt.steps } : m
            ),
          },
        };
      });
      return;
    }

    if (evt.type === "tool_call_upsert") {
      set((s) => {
        const list = s.messagesByThread[evt.thread_id] || [];
        return {
          messagesByThread: {
            ...s.messagesByThread,
            [evt.thread_id]: list.map((m) => {
              if (m.id !== evt.message_id) return m;
              const exists = m.tool_calls.some((tc) => tc.id === evt.tool_call.id);
              const nextTools = exists
                ? m.tool_calls.map((tc) =>
                    tc.id === evt.tool_call.id ? evt.tool_call : tc
                  )
                : [...m.tool_calls, evt.tool_call];
              return { ...m, tool_calls: nextTools };
            }),
          },
        };
      });
      if (evt.tool_call.kind === "subagent") {
        get().refreshThreadSubagents(evt.thread_id);
      }
      return;
    }

    if (evt.type === "permission_requested") {
      const tid = evt.permission.thread_id;
      set((s) => ({
        permissionsByThread: {
          ...s.permissionsByThread,
          [tid]: [...(s.permissionsByThread[tid] || []), evt.permission],
        },
        threads: s.threads.map((t) =>
          t.id === tid ? { ...t, status: "waiting_approval" } : t
        ),
      }));
      return;
    }

    if (evt.type === "permission_resolved") {
      set((s) => ({
        permissionsByThread: {
          ...s.permissionsByThread,
          [evt.thread_id]: (s.permissionsByThread[evt.thread_id] || []).filter(
            (p) => p.request_id !== evt.request_id
          ),
        },
        threads: s.threads.map((t) =>
          t.id === evt.thread_id ? { ...t, status: "running" } : t
        ),
      }));
      return;
    }

    if (evt.type === "queue_updated") {
      set((s) => ({
        queuesByThread: { ...s.queuesByThread, [evt.thread_id]: evt.queue },
      }));
      return;
    }

    if (evt.type === "turn_completed" || evt.type === "turn_failed") {
      const tid = evt.thread_id;
      Promise.all([
        api.listMessages(tid),
        api.listThreads(get().showArchived),
      ]).then(([msgs, threads]) => {
        set((s) => ({
          messagesByThread: { ...s.messagesByThread, [tid]: msgs },
          threads,
        }));
        const active = threads.find((t) => t.id === get().activeThreadId);
        if (active && active.id === tid) {
          get().refreshGitAndDiff(active.cwd);
          get().refreshThreadSubagents(tid);
        }
        get().refreshQuota();
      });
    }
  },

  cancelActiveTurn: async (threadId) => {
    const tid = threadId || get().activeThreadId;
    if (!tid) return;
    await api.cancelTurn(tid);
    set((s) => ({
      threads: s.threads.map((t) => (t.id === tid ? { ...t, status: "idle" } : t)),
    }));
  },

  injectIntoComposer: (text = "", attachments = []) => {
    set({
      composerInjectedText: text,
      composerInjectedAttachments: attachments,
      centerView: "thread",
    });
  },

  clearComposerInjection: () => {
    set({ composerInjectedText: "", composerInjectedAttachments: [] });
  },

  refreshGitAndDiff: async (cwdOverride) => {
    const state = get();
    const activeThread = state.threads.find((t) => t.id === state.activeThreadId);
    const cwd = cwdOverride || activeThread?.cwd;
    if (!cwd) return;

    const project = state.projects.find((p) => p.id === activeThread?.project_id);
    const baseBranch = state.diffBaseBranch || project?.default_branch || "HEAD";

    const [gitStatus, diffs] = await Promise.all([
      api.getGitStatus(cwd),
      api.getGitDiff(
        cwd,
        state.diffMode,
        baseBranch,
        state.selectedTurnBaseRef,
        null
      ),
    ]);

    const currentSelected = state.selectedDiffFile;
    const stillExists = diffs.some((d) => d.path === currentSelected);
    set({
      gitStatus,
      diffs,
      selectedDiffFile: stillExists ? currentSelected : diffs[0]?.path ?? null,
    });
  },

  setDiffMode: async (mode, turnBaseRef = null) => {
    set({
      diffMode: mode,
      selectedTurnBaseRef: turnBaseRef,
      diffPaneOpen: true,
    });
    await get().refreshGitAndDiff();
  },

  setSelectedDiffFile: (selectedDiffFile) =>
    set((s) => ({
      selectedDiffFile,
      diffViewStyle: s.diffViewStyle === "quick_edit" ? "unified" : s.diffViewStyle,
    })),

  setDiffViewStyle: (diffViewStyle) => set({ diffViewStyle }),

  refreshReviewComments: async (threadId: string) => {
    const reviewComments = await api.listReviewComments(threadId);
    set({ reviewComments });
  },

  openReferencedFile: (rawRef, opts) => {
    const parsed = parseFileReference(rawRef);
    const targetPath = parsed?.path || rawRef.trim();
    if (!targetPath) return;

    set((s) => {
      const deduped = [
        targetPath,
        ...s.recentInspectedFiles.filter((p) => p !== targetPath),
      ].slice(0, 8);

      return {
        diffPaneOpen: true,
        rightPaneTab: "file",
        inspectedFile: {
          targetPath,
          label: opts?.label,
          startLine: parsed?.startLine ?? null,
          endLine: parsed?.endLine ?? null,
          preferTab: opts?.preferTab,
          nonce: (s.inspectedFile?.nonce || 0) + 1,
        },
        recentInspectedFiles: deduped,
      };
    });
  },

  refreshAutomationsAndTriage: async () => {
    const [automations, triageRuns, threads] = await Promise.all([
      api.listAutomations(),
      api.listTriageRuns(),
      api.listThreads(get().showArchived),
    ]);
    set({ automations, triageRuns, threads });
  },
}));
