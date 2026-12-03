import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AccountProfileDto,
  AgentStreamEvent,
  AgyUpdateStatusDto,
  AuthStatusDto,
  Automation,
  AutomationRun,
  CliEnvironmentStatus,
  CliSettingsDto,
  CustomizationsSnapshot,
  FileDiffDto,
  GitRepoStatus,
  GlobalMemorySummaryResultDto,
  GoogleLoginMethod,
  HandoffResultDto,
  MemorySnapshotDto,
  MessageRecord,
  ModelsAndAgentsCatalog,
  OpenSshWorkspaceDto,
  PendingPermissionDto,
  PermissionResolution,
  Project,
  PromptAttachment,
  PtySessionInfo,
  QueuedPromptItem,
  QuotaSummaryDto,
  ReferencedFileSnapshotDto,
  RepoFileDetailDto,
  RepoTreeEntryDto,
  ReviewComment,
  SearchHit,
  SideQuestionAnswerDto,
  SshHostRecord,
  SshProbeResultDto,
  SubagentRunItem,
  Thread,
  ThreadEnvType,
  WorktreeRecord,
} from "./types";

const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function safeInvoke<T>(cmd: string, args?: Record<string, unknown>, fallback?: T): Promise<T> {
  if (!isTauri()) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Tauri runtime unavailable for command: ${cmd}`);
  }
  return invoke<T>(cmd, args);
}

export const api = {
  // System & Environment
  detectCliEnvironment: () =>
    safeInvoke<CliEnvironmentStatus>("detect_cli_environment", undefined, {
      agy_found: false,
      agy_path: null,
      agy_version: null,
      git_found: true,
      git_version: "git 2.x",
      gh_found: false,
      gh_version: null,
      os: "linux",
      arch: "x86_64",
      sandbox_backend: "Linux Namespaces",
      wsl_available: false,
      wsl_distros: [],
      editors: [],
      hydrated_path: "",
    }),

  setCustomAgyPath: (path: string | null) =>
    safeInvoke<CliEnvironmentStatus>("set_custom_agy_path", { path }),

  checkAgyUpdateStatus: () =>
    safeInvoke<AgyUpdateStatusDto>("check_agy_update_status", undefined, {
      state: "missing",
      agy_found: false,
      agy_path: null,
      installed_version: null,
      latest_version: null,
      update_available: false,
      release_notes: null,
      install_command: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
      update_command: "agy update",
      docs_url: "https://antigravity.google/docs/getting-started",
      checked_at: Date.now(),
    }),

  runLocalAgyUpdate: () =>
    safeInvoke<AgyUpdateStatusDto>("run_local_agy_update"),

  listModelsAndAgents: () =>
    safeInvoke<ModelsAndAgentsCatalog>("list_models_and_agents", undefined, {
      models: [
        {
          id: "gemini-4-neon",
          label: "Gemini 4 Neon",
          group: "Gemini",
          supported_efforts: ["low", "medium", "high", "xhigh"],
          variants: {},
        },
        {
          id: "gemini-4-carbon",
          label: "Gemini 4 Carbon",
          group: "Gemini",
          supported_efforts: ["low", "medium", "high"],
          variants: {},
        },
        {
          id: "gemini-4-hydrogen",
          label: "Gemini 4 Hydrogen",
          group: "Gemini",
          supported_efforts: ["low", "medium", "high", "xhigh"],
          variants: {},
        },
      ],
      agents: [
        {
          id: "research",
          label: "Research Subagent",
          description: "只读沙盒代码库探索与文档调研子智能体",
          scope: "builtin",
        },
        {
          id: "self",
          label: "Self (Parallel Worker)",
          description: "继承完整工具的独立上下文并行子智能体",
          scope: "builtin",
        },
      ],
      efforts: ["low", "medium", "high", "xhigh", "max"],
      modes: ["auto", "accept-edits", "plan"],
      remote_control_status: "stopped",
    }),

  getQuotaSummary: () =>
    safeInvoke<QuotaSummaryDto>("get_quota_summary", undefined, {
      groups: [],
      remaining_credits: null,
      upgrade_uri: null,
      fetched_at: Date.now(),
    }),

  listThreadSubagents: (threadId: string) =>
    safeInvoke<SubagentRunItem[]>("list_thread_subagents", { threadId }, []),

  // Google Account (official agy ACP authenticate / logout)
  getAuthStatus: () =>
    safeInvoke<AuthStatusDto>("get_auth_status", undefined, {
      state: "unknown",
      authenticated: false,
      detail: "Tauri runtime unavailable",
      agent_version: null,
      supports_logout: false,
      auth_methods: [],
      accounts: [],
      active_account_id: null,
      last_method_id: null,
      tier: null,
      checked_at: Date.now(),
    }),

  loginGoogleAccount: (req: {
    method_id?: GoogleLoginMethod | null;
    account_id?: string | null;
    logout_first?: boolean;
    timeout_secs?: number;
  }) => safeInvoke<AuthStatusDto>("login_google_account", { req }),

  cancelGoogleLogin: () => safeInvoke<boolean>("cancel_google_login", undefined, false),

  logoutGoogleAccount: () => safeInvoke<AuthStatusDto>("logout_google_account"),

  upsertAccountProfile: (req: {
    id?: string | null;
    label: string;
    email_hint?: string | null;
    method_id: GoogleLoginMethod;
  }) => safeInvoke<AccountProfileDto>("upsert_account_profile", { req }),

  deleteAccountProfile: (accountId: string) =>
    safeInvoke<void>("delete_account_profile", { accountId }),

  readSubagentTranscript: (childConversationId: string) =>
    safeInvoke<string>("read_subagent_transcript", { childConversationId }, ""),

  controlRemoteDaemon: (action: "start" | "stop" | "status") =>
    safeInvoke<string>("control_remote_daemon", { action }),

  openInExternalEditor: (editorId: string, path: string) =>
    safeInvoke<void>("open_in_external_editor", { editorId, path }),

  popoutThreadWindow: (threadId: string, title: string) =>
    safeInvoke<void>("popout_thread_window", { threadId, title }),

  setKeepInBackground: (enabled: boolean) =>
    safeInvoke<void>("set_keep_in_background", { enabled }),

  // Projects
  listProjects: () => safeInvoke<Project[]>("list_projects", undefined, []),

  addProject: (path: string, name?: string) =>
    safeInvoke<Project>("add_project", { path, name }),

  updateProject: (req: {
    project_id: string;
    name?: string;
    worktree_setup_script?: string;
    settings_json?: Record<string, unknown>;
    is_expanded?: boolean;
  }) => safeInvoke<Project>("update_project", { req }),

  removeProject: (projectId: string) =>
    safeInvoke<void>("remove_project", { projectId }),

  listWorkspaceFiles: (cwd: string, query?: string, limit = 50) =>
    safeInvoke<string[]>("list_workspace_files", { cwd, query, limit }, []),

  // Threads & Messages
  listThreads: (includeArchived = false) =>
    safeInvoke<Thread[]>("list_threads", { includeArchived }, []),

  createThread: (req: {
    project_id: string;
    title?: string;
    env_type?: ThreadEnvType;
    base_branch?: string;
    model?: string;
    effort?: string;
    agent_mode?: string;
    agent_profile?: string | null;
    sandbox_enabled?: boolean;
  }) => safeInvoke<Thread>("create_thread", { req }),

  updateThread: (req: {
    thread_id: string;
    title?: string;
    is_pinned?: boolean;
    is_archived?: boolean;
    has_unread?: boolean;
    model?: string;
    effort?: string;
    agent_mode?: string;
    agent_profile?: string;
    sandbox_enabled?: boolean;
    follow_up_behavior?: "steer" | "queue";
  }) => safeInvoke<Thread>("update_thread", { req }),

  deleteThread: (threadId: string, cleanupWorktree = true) =>
    safeInvoke<void>("delete_thread", { threadId, cleanupWorktree }),

  listMessages: (threadId: string) =>
    safeInvoke<MessageRecord[]>("list_messages", { threadId }, []),

  sendPrompt: async (
    req: {
      thread_id: string;
      text: string;
      attachments: PromptAttachment[];
      override_behavior?: "interject" | "steer" | "queue";
      auto_subagents?: boolean;
    },
    onEvent: (evt: AgentStreamEvent) => void
  ) => {
    const channel = new Channel<AgentStreamEvent>();
    channel.onmessage = onEvent;
    return safeInvoke<void>("send_prompt", { req, onStream: channel });
  },

  subscribeThreadStream: async (
    threadId: string,
    onEvent: (evt: AgentStreamEvent) => void
  ) => {
    if (!isTauri()) return false;
    const channel = new Channel<AgentStreamEvent>();
    channel.onmessage = onEvent;
    return safeInvoke<boolean>("subscribe_thread_stream", { threadId, onStream: channel });
  },

  cancelTurn: (threadId: string) => safeInvoke<void>("cancel_turn", { threadId }),

  getThreadQueue: (threadId: string) =>
    safeInvoke<QueuedPromptItem[]>("get_thread_queue", { threadId }, []),

  removeQueuedPrompt: (threadId: string, itemId: string) =>
    safeInvoke<QueuedPromptItem[]>("remove_queued_prompt", { threadId, itemId }, []),

  listPendingPermissions: (threadId?: string) =>
    safeInvoke<PendingPermissionDto[]>("list_pending_permissions", { threadId }, []),

  resolvePermission: (requestId: string, resolution: PermissionResolution) =>
    safeInvoke<void>("resolve_permission", { requestId, resolution }),

  rewindThread: (threadId: string, fromTurnIndex: number) =>
    safeInvoke<void>("rewind_thread", { threadId, fromTurnIndex }),

  searchAll: (query: string) => safeInvoke<SearchHit[]>("search_all", { query }, []),

  askSideQuestion: (threadId: string, question: string) =>
    safeInvoke<SideQuestionAnswerDto>("ask_side_question", { threadId, question }),

  // SSH Remote Connections & Host Memory
  listSshHosts: () => safeInvoke<SshHostRecord[]>("list_ssh_hosts", undefined, []),

  upsertSshHost: (req: {
    id?: string | null;
    label: string;
    host: string;
    port?: number;
    username?: string | null;
    identity_file?: string | null;
    remote_workdir?: string | null;
    extra_args?: string | null;
  }) => safeInvoke<SshHostRecord>("upsert_ssh_host", { req }),

  deleteSshHost: (hostId: string) =>
    safeInvoke<void>("delete_ssh_host", { hostId }),

  testSshHost: (hostId: string) =>
    safeInvoke<SshProbeResultDto>("test_ssh_host", { hostId }),

  manageSshRemoteAgy: (hostId: string, action: "install" | "update") =>
    safeInvoke<SshProbeResultDto>("manage_ssh_remote_agy", { hostId, action }),

  openSshWorkspace: (hostId: string) =>
    safeInvoke<OpenSshWorkspaceDto>("open_ssh_workspace", { hostId }),

  ptySpawnSsh: async (
    hostId: string,
    cols: number,
    rows: number,
    onData: (chunk: string) => void,
    threadId?: string | null,
    initialCommand?: string | null
  ) => {
    const channel = new Channel<string>();
    channel.onmessage = onData;
    return safeInvoke<PtySessionInfo>("pty_spawn_ssh", {
      hostId,
      threadId: threadId || null,
      initialCommand: initialCommand || null,
      cols,
      rows,
      onData: channel,
    });
  },

  // Git, Diff & Worktrees
  getGitStatus: (cwd: string) =>
    safeInvoke<GitRepoStatus>("get_git_status", { cwd }, {
      is_git_repo: false,
      current_branch: "main",
      head_short: null,
      branches: [],
      changed_files: [],
      total_additions: 0,
      total_deletions: 0,
      ahead: 0,
      behind: 0,
    }),

  getGitDiff: (
    cwd: string,
    mode: "unstaged" | "staged" | "vs_base" | "last_turn",
    baseBranch?: string | null,
    turnBaseRef?: string | null,
    filterFile?: string | null
  ) =>
    safeInvoke<FileDiffDto[]>(
      "get_git_diff",
      { cwd, mode, baseBranch, turnBaseRef, filterFile },
      []
    ),

  readWorkspaceFile: (cwd: string, relPath: string) =>
    safeInvoke<string>("read_workspace_file", { cwd, relPath }),

  saveInlineEdit: (cwd: string, relPath: string, content: string) =>
    safeInvoke<void>("save_inline_edit", { cwd, relPath, content }),

  stageFiles: (cwd: string, paths: string[]) =>
    safeInvoke<GitRepoStatus>("stage_files", { cwd, paths }),

  unstageFiles: (cwd: string, paths: string[]) =>
    safeInvoke<GitRepoStatus>("unstage_files", { cwd, paths }),

  revertFiles: (cwd: string, paths: string[]) =>
    safeInvoke<GitRepoStatus>("revert_files", { cwd, paths }),

  commitChanges: (cwd: string, message: string, stageAllIfEmpty = true) =>
    safeInvoke<string>("commit_changes", { cwd, message, stageAllIfEmpty }),

  generateCommitMessage: (cwd: string) =>
    safeInvoke<string>("generate_commit_message", { cwd }),

  pushBranch: (cwd: string) => safeInvoke<string>("push_branch", { cwd }),

  createPr: (cwd: string, title: string, body: string) =>
    safeInvoke<string>("create_pr", { cwd, title, body }),

  handoffThread: (
    threadId: string,
    targetEnv: "local" | "worktree",
    autoStashDirtyLocal = true
  ) =>
    safeInvoke<HandoffResultDto>("handoff_thread", {
      threadId,
      targetEnv,
      autoStashDirtyLocal,
    }),

  listWorktrees: (projectId?: string) =>
    safeInvoke<WorktreeRecord[]>("list_worktrees", { projectId }, []),

  cleanupWorktree: (worktreeId: string, force = true) =>
    safeInvoke<void>("cleanup_worktree", { worktreeId, force }),

  watchWorkspace: (cwd: string) =>
    safeInvoke<void>("watch_workspace", { cwd }, undefined),

  // Review Comments
  listReviewComments: (threadId: string) =>
    safeInvoke<ReviewComment[]>("list_review_comments", { threadId }, []),

  addReviewComment: (req: {
    thread_id: string;
    file_path: string;
    side: "old" | "new";
    start_line: number;
    end_line: number;
    body: string;
  }) => safeInvoke<ReviewComment>("add_review_comment", { req }),

  updateReviewCommentStatus: (commentId: string, status: string) =>
    safeInvoke<void>("update_review_comment_status", { commentId, status }),

  deleteReviewComment: (commentId: string) =>
    safeInvoke<void>("delete_review_comment", { commentId }),

  // PTY Terminal
  ptySpawn: async (
    threadId: string,
    cwd: string,
    cols: number,
    rows: number,
    onData: (chunk: string) => void,
    shell?: string
  ) => {
    const channel = new Channel<string>();
    channel.onmessage = onData;
    return safeInvoke<PtySessionInfo>("pty_spawn", {
      threadId,
      cwd,
      shell,
      cols,
      rows,
      onData: channel,
    });
  },

  ptyWrite: (ptyId: string, data: string) =>
    safeInvoke<void>("pty_write", { ptyId, data }),

  ptyResize: (ptyId: string, cols: number, rows: number) =>
    safeInvoke<void>("pty_resize", { ptyId, cols, rows }),

  ptyKill: (ptyId: string) => safeInvoke<void>("pty_kill", { ptyId }),

  // Automations & Triage
  listAutomations: () => safeInvoke<Automation[]>("list_automations", undefined, []),

  upsertAutomation: (req: {
    id?: string;
    name: string;
    project_id: string;
    cron_expr: string;
    enabled: boolean;
    use_worktree: boolean;
    base_branch?: string | null;
    prompt_template: string;
    skill_names: string[];
    model?: string | null;
    effort?: string | null;
    agent_mode?: string;
    sandbox_enabled?: boolean;
    timeout_secs?: number;
  }) => safeInvoke<Automation>("upsert_automation", { req }),

  deleteAutomation: (automationId: string) =>
    safeInvoke<void>("delete_automation", { automationId }),

  runAutomationNow: (automationId: string) =>
    safeInvoke<string>("run_automation_now", { automationId }),

  listTriageRuns: (triageFilter?: string) =>
    safeInvoke<AutomationRun[]>("list_triage_runs", { triageFilter }, []),

  updateTriageState: (runId: string, triageState: string) =>
    safeInvoke<void>("update_triage_state", { runId, triageState }),

  // Customizations & Settings
  getCliSettings: () => safeInvoke<CliSettingsDto>("get_cli_settings"),
  saveCliSettings: (patch: Record<string, unknown>) =>
    safeInvoke<CliSettingsDto>("save_cli_settings", { patch }),
  getCustomizations: (cwd?: string | null) =>
    safeInvoke<CustomizationsSnapshot>("get_customizations", { cwd }),
  saveSkill: (
    scope: "workspace" | "global",
    workspaceCwd: string | null,
    skillSlug: string,
    content: string
  ) => safeInvoke<string>("save_skill", { scope, workspaceCwd, skillSlug, content }),
  togglePlugin: (pluginId: string, enabled: boolean) =>
    safeInvoke<void>("toggle_plugin", { pluginId, enabled }),
  validatePlugin: (target: string, strict = false) =>
    safeInvoke<unknown>("validate_plugin", { target, strict }),
  manageMcpServer: (
    action: "add" | "remove" | "enable" | "disable",
    name: string,
    commandOrUrl?: string,
    args: string[] = []
  ) => safeInvoke<string>("manage_mcp_server", { action, name, commandOrUrl, args }),

  // Repository File Explorer & Memory
  listRepoDir: (cwd: string, relDir?: string | null, showHidden = false) =>
    safeInvoke<RepoTreeEntryDto[]>(
      "list_repo_dir",
      { cwd, relDir: relDir || null, showHidden },
      []
    ),

  getRepoFileDetail: (cwd: string, relPath: string) =>
    safeInvoke<RepoFileDetailDto>("get_repo_file_detail", { cwd, relPath }),

  inspectReferencedFile: (cwd: string, targetPath: string) =>
    safeInvoke<ReferencedFileSnapshotDto>("inspect_referenced_file", {
      cwd,
      targetPath,
    }),

  getFileCommitDiff: (cwd: string, relPath: string, commitSha: string) =>
    safeInvoke<FileDiffDto | null>(
      "get_file_commit_diff",
      { cwd, relPath, commitSha },
      null
    ),

  getMemorySnapshot: (projectId?: string | null, sharedFileName?: string | null) =>
    safeInvoke<MemorySnapshotDto>(
      "get_memory_snapshot",
      {
        projectId: projectId || null,
        sharedFileName: sharedFileName || null,
      },
      {
        global_memory_path: "~/.gemini/config/GEMINI.md",
        global_memory_content: "",
        global_byte_size: 0,
        project_shared_file: "AGENTS.md",
        project_shared_path: null,
        project_shared_content: "",
        project_shared_byte_size: 0,
        project_private_memory: "",
        per_file_byte_limit: 24000,
      }
    ),

  saveMemorySnapshot: (req: {
    global_memory_content: string;
    project_id?: string | null;
    project_shared_file?: string | null;
    project_shared_content?: string | null;
    project_private_memory?: string | null;
  }) => safeInvoke<MemorySnapshotDto>("save_memory_snapshot", { req }),

  summarizeGlobalMemory: (req: {
    thread_id?: string | null;
    custom_focus?: string | null;
    apply_immediately?: boolean;
  }) => safeInvoke<GlobalMemorySummaryResultDto>("summarize_global_memory", { req }),
};
