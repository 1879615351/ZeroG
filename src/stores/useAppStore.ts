import { create } from "zustand";
import { api } from "@/lib/api";
import { parseFileReference } from "@/lib/utils";
import type {
  AgentStreamEvent,
  AgyUpdateStatusDto,
  AuthStatusDto,
  Automation,
  AutomationRun,
  CliEnvironmentStatus,
  ComposerDraft,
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
  SideQuestionAnswerDto,
  SshHostRecord,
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
  sidebarWidth: number;
  diffPaneOpen: boolean;
  diffPaneWidth: number;
  rightPaneTab: RightPaneTab;
  terminalOpen: boolean;
  settingsOpen: boolean;
  settingsInitialTab: "memory" | "general" | "worktrees";
  commandPaletteOpen: boolean;
  protocolInspectorOpen: boolean;
  quotaModalOpen: boolean;
  accountModalOpen: boolean;
  sshModalOpen: boolean;
  agySetupModalOpen: boolean;
  popoutThreadId: string | null;

  // SSH Remote Hosts Memory
  sshHosts: SshHostRecord[];
  pendingSshPtyRequest: {
    hostId: string;
    initialCommand?: string | null;
  } | null;

  // agy CLI Install & Update Status
  agyUpdateStatus: AgyUpdateStatusDto | null;
  agyUpdateLoading: boolean;

  // Orchestration & Memory Automation Preferences
  autoSubagentsEnabled: boolean;
  autoMemorySummarizeEnabled: boolean;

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
  sideAnswersByThread: Record<string, SideQuestionAnswerDto[]>;
  sideQuestionBusy: boolean;
  protocolFrames: ProtocolFrameLog[];

  // Composer persistent drafts & external injection
  composerDraftsByThread: Record<string, ComposerDraft>;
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
  toggleSidebar: (force?: boolean) => void;
  setSidebarWidth: (width: number) => void;
  toggleDiffPane: (force?: boolean) => void;
  setDiffPaneWidth: (width: number) => void;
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
  setSshModalOpen: (open: boolean) => void;
  setAgySetupModalOpen: (open: boolean) => void;
  showToast: (message: string, kind?: "info" | "success" | "error") => void;

  checkAgyUpdate: (openModalIfMissing?: boolean) => Promise<void>;
  startLocalAgyTerminalSetup: (mode: "install" | "update") => void;
  setAutoSubagentsEnabled: (enabled: boolean) => void;
  setAutoMemorySummarizeEnabled: (enabled: boolean) => void;
  setComposerDraft: (threadKey: string, patch: Partial<ComposerDraft>) => void;
  clearComposerDraft: (threadKey: string) => void;

  refreshSshHosts: () => Promise<void>;
  connectSshTerminal: (hostId: string, initialCommand?: string | null) => void;
  consumePendingSshPtyRequest: () => {
    hostId: string;
    initialCommand?: string | null;
  } | null;
  openSshWorkspace: (hostId: string) => Promise<void>;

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
    overrideBehavior?: "interject" | "steer" | "queue"
  ) => Promise<void>;
  askSideQuestion: (question: string) => Promise<void>;
  dismissSideAnswer: (threadId: string, id: string) => void;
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
  theme: "light",
  centerView: "thread",
  sidebarOpen: true,
  sidebarWidth: 272,
  diffPaneOpen: true,
  diffPaneWidth: 480,
  rightPaneTab: "diff",
  terminalOpen: false,
  settingsOpen: false,
  settingsInitialTab: "memory",
  commandPaletteOpen: false,
  protocolInspectorOpen: false,
  quotaModalOpen: false,
  accountModalOpen: false,
  sshModalOpen: false,
  agySetupModalOpen: false,
  popoutThreadId: null,

  sshHosts: [],
  pendingSshPtyRequest: null,

  agyUpdateStatus: null,
  agyUpdateLoading: false,

  autoSubagentsEnabled: true,
  autoMemorySummarizeEnabled: false,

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
  sideAnswersByThread: {},
  sideQuestionBusy: false,
  protocolFrames: [],

  composerDraftsByThread: {},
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
    try {
      localStorage.setItem("zerog-theme", theme);
    } catch {
      // ignore storage quota errors
    }
    set({ theme });
  },

  setCenterView: (centerView) => set({ centerView }),
  toggleSidebar: (force) =>
    set((s) => ({ sidebarOpen: force !== undefined ? force : !s.sidebarOpen })),
  setSidebarWidth: (rawWidth) => {
    const sidebarWidth = Math.max(210, Math.min(460, Math.round(rawWidth)));
    try {
      localStorage.setItem("zerog-sidebar-width", String(sidebarWidth));
    } catch {
      // ignore
    }
    set({ sidebarWidth });
  },
  toggleDiffPane: (force) =>
    set((s) => ({ diffPaneOpen: force !== undefined ? force : !s.diffPaneOpen })),
  setDiffPaneWidth: (rawWidth) => {
    const diffPaneWidth = Math.max(330, Math.min(840, Math.round(rawWidth)));
    try {
      localStorage.setItem("zerog-diff-width", String(diffPaneWidth));
    } catch {
      // ignore
    }
    set({ diffPaneWidth });
  },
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
  setSshModalOpen: (sshModalOpen) => {
    set({ sshModalOpen });
    if (sshModalOpen) {
      get().refreshSshHosts();
    }
  },
  setAgySetupModalOpen: (agySetupModalOpen) => {
    set({ agySetupModalOpen });
    if (agySetupModalOpen && !get().agyUpdateLoading) {
      get().checkAgyUpdate(false);
    }
  },

  checkAgyUpdate: async (openModalIfMissing = false) => {
    if (get().agyUpdateLoading) return;
    set({ agyUpdateLoading: true });
    try {
      const status = await api.checkAgyUpdateStatus();
      set({ agyUpdateStatus: status, agyUpdateLoading: false });
      if (!status.agy_found && openModalIfMissing) {
        set({ agySetupModalOpen: true });
      } else if (status.update_available && status.latest_version) {
        get().showToast(
          `检测到 Antigravity CLI 新版本 v${status.latest_version}（当前 ${status.installed_version || "旧版"}），可在左下角一键更新`,
          "info"
        );
      }
    } catch {
      set({ agyUpdateLoading: false });
    }
  },

  startLocalAgyTerminalSetup: (mode) => {
    const st = get().agyUpdateStatus;
    const os = get().cliEnv?.os || "linux";
    const installCmd =
      st?.install_command ||
      (os === "windows"
        ? "irm https://antigravity.google/cli/install.ps1 | iex"
        : "curl -fsSL https://antigravity.google/cli/install.sh | bash");
    const cmd =
      mode === "install"
        ? `${installCmd} && agy --version`
        : `${st?.update_command || "agy update"} && agy --version`;
    set({
      terminalBootCommand: `__ZEROG_AGY_SETUP__:${cmd}`,
      terminalOpen: true,
      agySetupModalOpen: false,
    });
    get().showToast(
      mode === "install"
        ? "已在底部集成终端启动 `agy` 官方安装脚本，安装完成后将自动刷新环境"
        : "已在底部集成终端执行 `agy update`，升级完成后将自动刷新版本状态",
      "info"
    );
  },

  setAutoSubagentsEnabled: (autoSubagentsEnabled) => {
    try {
      localStorage.setItem(
        "zerog-auto-subagents",
        autoSubagentsEnabled ? "1" : "0"
      );
    } catch {
      // ignore
    }
    set({ autoSubagentsEnabled });
  },

  setAutoMemorySummarizeEnabled: (autoMemorySummarizeEnabled) => {
    try {
      localStorage.setItem(
        "zerog-auto-global-memory",
        autoMemorySummarizeEnabled ? "1" : "0"
      );
    } catch {
      // ignore
    }
    set({ autoMemorySummarizeEnabled });
  },

  setComposerDraft: (threadKey, patch) => {
    set((s) => {
      const prev = s.composerDraftsByThread[threadKey] || {
        text: "",
        attachments: [],
      };
      const nextDraft: ComposerDraft = {
        text: patch.text !== undefined ? patch.text : prev.text,
        attachments:
          patch.attachments !== undefined ? patch.attachments : prev.attachments,
      };
      const nextMap = { ...s.composerDraftsByThread, [threadKey]: nextDraft };
      try {
        localStorage.setItem("zerog-composer-drafts", JSON.stringify(nextMap));
      } catch {
        // ignore
      }
      return { composerDraftsByThread: nextMap };
    });
  },

  clearComposerDraft: (threadKey) => {
    set((s) => {
      const nextMap = { ...s.composerDraftsByThread };
      delete nextMap[threadKey];
      try {
        localStorage.setItem("zerog-composer-drafts", JSON.stringify(nextMap));
      } catch {
        // ignore
      }
      return { composerDraftsByThread: nextMap };
    });
  },

  refreshSshHosts: async () => {
    try {
      const sshHosts = await api.listSshHosts();
      set({ sshHosts });
    } catch {
      // ignore
    }
  },

  connectSshTerminal: (hostId: string, initialCommand?: string | null) => {
    set({
      pendingSshPtyRequest: { hostId, initialCommand: initialCommand || null },
      terminalOpen: true,
      sshModalOpen: false,
    });
  },

  consumePendingSshPtyRequest: () => {
    const req = get().pendingSshPtyRequest;
    if (req) set({ pendingSshPtyRequest: null });
    return req;
  },

  openSshWorkspace: async (hostId: string) => {
    try {
      const { project, thread } = await api.openSshWorkspace(hostId);
      const [projects, threads, sshHosts] = await Promise.all([
        api.listProjects(),
        api.listThreads(get().showArchived),
        api.listSshHosts(),
      ]);
      set({
        projects,
        threads,
        sshHosts,
        activeProjectId: project.id,
        sshModalOpen: false,
      });
      await get().selectThread(thread.id);
      get().showToast(`已打开 SSH 远程工作区：${project.name}`, "success");
    } catch (e) {
      get().showToast(`打开 SSH 工作区失败: ${String(e)}`, "error");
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
    // Restore theme, layout widths, orchestration prefs, and unsent drafts from localStorage
    let savedTheme: "light" | "dark" = "light";
    let sidebarWidth = 272;
    let diffPaneWidth = 480;
    let autoSubagentsEnabled = true;
    let autoMemorySummarizeEnabled = false;
    let composerDraftsByThread: Record<string, ComposerDraft> = {};

    try {
      const rawTheme = localStorage.getItem("zerog-theme");
      if (rawTheme === "dark" || rawTheme === "light") {
        savedTheme = rawTheme;
      }
      const sw = Number.parseInt(localStorage.getItem("zerog-sidebar-width") || "", 10);
      if (Number.isFinite(sw) && sw >= 210 && sw <= 460) sidebarWidth = sw;
      const dw = Number.parseInt(localStorage.getItem("zerog-diff-width") || "", 10);
      if (Number.isFinite(dw) && dw >= 330 && dw <= 840) diffPaneWidth = dw;
      const asub = localStorage.getItem("zerog-auto-subagents");
      if (asub === "0") autoSubagentsEnabled = false;
      const amem = localStorage.getItem("zerog-auto-global-memory");
      if (amem === "1") autoMemorySummarizeEnabled = true;
      const rawDrafts = localStorage.getItem("zerog-composer-drafts");
      if (rawDrafts) {
        const parsed = JSON.parse(rawDrafts);
        if (parsed && typeof parsed === "object") {
          composerDraftsByThread = parsed;
        }
      }
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle("dark", savedTheme === "dark");
    set({
      popoutThreadId,
      theme: savedTheme,
      sidebarWidth,
      diffPaneWidth,
      autoSubagentsEnabled,
      autoMemorySummarizeEnabled,
      composerDraftsByThread,
    });

    const [cliEnv, catalog, projects, threads, automations, triageRuns, sshHosts] =
      await Promise.all([
        api.detectCliEnvironment(),
        api.listModelsAndAgents(),
        api.listProjects(),
        api.listThreads(false),
        api.listAutomations(),
        api.listTriageRuns(),
        api.listSshHosts(),
      ]);

    set({
      cliEnv,
      catalog,
      projects,
      threads,
      automations,
      triageRuns,
      sshHosts,
      activeProjectId: projects[0]?.id ?? null,
    });

    // Fetch quota, auth state, and agy CLI install/update status non-blockingly
    get().refreshQuota();
    if (!popoutThreadId) {
      get().refreshAuthStatus();
      get().checkAgyUpdate(true);
    }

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
          auto_subagents: get().autoSubagentsEnabled,
        },
        get().handleStreamEvent
      );
      const threads = await api.listThreads(get().showArchived);
      set({ threads });
    } catch (e) {
      get().showToast(`发送失败: ${String(e)}`, "error");
    }
  },

  askSideQuestion: async (question: string) => {
    const threadId = get().activeThreadId;
    if (!threadId || !question.trim() || get().sideQuestionBusy) return;
    set({ sideQuestionBusy: true });
    try {
      const ans = await api.askSideQuestion(threadId, question.trim());
      set((s) => ({
        sideQuestionBusy: false,
        sideAnswersByThread: {
          ...s.sideAnswersByThread,
          [threadId]: [...(s.sideAnswersByThread[threadId] || []), ans],
        },
      }));
    } catch (e) {
      set({ sideQuestionBusy: false });
      get().showToast(`旁白快问失败: ${String(e)}`, "error");
    }
  },

  dismissSideAnswer: (threadId: string, id: string) => {
    set((s) => ({
      sideAnswersByThread: {
        ...s.sideAnswersByThread,
        [threadId]: (s.sideAnswersByThread[threadId] || []).filter(
          (a) => a.id !== id
        ),
      },
    }));
  },

  handleStreamEvent: (evt: AgentStreamEvent) => {
    if (evt.type === "session_initialized") {
      set((s) => ({
        threads: s.threads.map((t) =>
          t.id === evt.thread_id
            ? { ...t, external_session_id: evt.session_id }
            : t
        ),
      }));
      return;
    }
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
        }
        get().refreshThreadSubagents(tid);
        get().refreshQuota();
        if (
          evt.type === "turn_completed" &&
          evt.stop_reason === "end_turn" &&
          get().autoMemorySummarizeEnabled
        ) {
          api
            .summarizeGlobalMemory({
              thread_id: tid,
              apply_immediately: true,
            })
            .catch(() => {});
        }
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
    const draftKey = get().activeThreadId || "__new__";
    const cur = get().composerDraftsByThread[draftKey] || {
      text: "",
      attachments: [],
    };
    const mergedText = text
      ? cur.text
        ? `${cur.text}\n\n${text}`
        : text
      : cur.text;
    const mergedAtts = [...cur.attachments];
    for (const a of attachments) {
      if (!a.path || !mergedAtts.some((x) => x.path === a.path && x.label === a.label)) {
        mergedAtts.push(a);
      }
    }
    get().setComposerDraft(draftKey, {
      text: mergedText,
      attachments: mergedAtts,
    });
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
