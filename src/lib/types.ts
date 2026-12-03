export interface EditorInfo {
  id: string;
  name: string;
  binary: string;
  available: boolean;
}

export interface CliEnvironmentStatus {
  agy_found: boolean;
  agy_path: string | null;
  agy_version: string | null;
  git_found: boolean;
  git_version: string | null;
  gh_found: boolean;
  gh_version: string | null;
  os: string;
  arch: string;
  sandbox_backend: string;
  wsl_available: boolean;
  wsl_distros: string[];
  editors: EditorInfo[];
  hydrated_path: string;
}

export interface AgyUpdateStatusDto {
  state: "missing" | "update_available" | "up_to_date" | "installed_offline" | string;
  agy_found: boolean;
  agy_path: string | null;
  installed_version: string | null;
  latest_version: string | null;
  update_available: boolean;
  release_notes: string | null;
  install_command: string;
  update_command: string;
  docs_url: string;
  checked_at: number;
}

export interface ModelOptionDto {
  id: string;
  label: string;
  group: string;
  supported_efforts: string[];
  variants: Record<string, string>;
}

export interface AgentProfileDto {
  id: string;
  label: string;
  description: string;
  scope: "builtin" | "custom" | string;
}

export interface QuotaBucketDto {
  id: string;
  name: string;
  window: string;
  remaining_fraction: number;
  remaining_percent: number;
  reset_time: string | null;
  description: string | null;
}

export interface QuotaGroupDto {
  name: string;
  description: string;
  buckets: QuotaBucketDto[];
}

export interface QuotaSummaryDto {
  groups: QuotaGroupDto[];
  remaining_credits: number | null;
  upgrade_uri: string | null;
  fetched_at: number;
}

export interface SubagentRunItem {
  id: string;
  child_conversation_id: string | null;
  role: string;
  subagent_type: string;
  model: string | null;
  workspace_mode: string | null;
  status: string;
  prompt: string;
  output_summary: string | null;
  started_at: number;
  finished_at: number | null;
}

export interface ModelsAndAgentsCatalog {
  models: ModelOptionDto[];
  agents: AgentProfileDto[];
  efforts: string[];
  modes: string[];
  remote_control_status: string;
}

export type GoogleLoginMethod = "oauth-personal" | "oauth-business";

export interface AuthMethodDto {
  id: string;
  name: string;
  description: string;
  supported_in_app: boolean;
}

export interface AccountProfileDto {
  id: string;
  label: string;
  email_hint: string | null;
  method_id: GoogleLoginMethod | string;
  created_at: number;
  last_used_at: number | null;
}

export interface AuthStatusDto {
  state: "authenticated" | "unauthenticated" | "unknown";
  authenticated: boolean;
  detail: string | null;
  agent_version: string | null;
  supports_logout: boolean;
  auth_methods: AuthMethodDto[];
  accounts: AccountProfileDto[];
  active_account_id: string | null;
  last_method_id: string | null;
  tier: string | null;
  checked_at: number;
}

export interface Project {
  id: string;
  name: string;
  root_path: string;
  default_branch: string | null;
  worktree_setup_script: string | null;
  settings_json: Record<string, unknown>;
  sort_order: number;
  is_expanded: boolean;
  created_at: number;
  updated_at: number;
}

export interface WorktreeRecord {
  id: string;
  project_id: string;
  branch_name: string;
  base_ref: string;
  worktree_path: string;
  status: string;
  disk_bytes: number | null;
  created_at: number;
  last_used_at: number;
}

export type ThreadEnvType = "local" | "worktree" | "remote" | "ssh";
export type ThreadStatus = "idle" | "running" | "waiting_approval" | "error";
export type FollowUpBehavior = "steer" | "queue";

export interface SshHostRecord {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string | null;
  identity_file: string | null;
  remote_workdir: string;
  extra_args: string | null;
  last_connected_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface SshProbeResultDto {
  reachable: boolean;
  system_info: string | null;
  remote_agy_path: string | null;
  remote_agy_version: string | null;
  workdir_resolved: string | null;
  install_command: string;
  message: string;
}

export interface GlobalMemorySummaryResultDto {
  merged_markdown: string;
  saved: boolean;
  global_memory_path: string;
  byte_size: number;
  source_threads_count: number;
}

export interface ComposerDraft {
  text: string;
  attachments: PromptAttachment[];
}

export interface OpenSshWorkspaceDto {
  project: Project;
  thread: Thread;
}

export interface SideQuestionAnswerDto {
  id: string;
  thread_id: string;
  question: string;
  answer_md: string;
  created_at: number;
}

export interface Thread {
  id: string;
  project_id: string;
  title: string;
  env_type: ThreadEnvType;
  cwd: string;
  worktree_id: string | null;
  worktree_branch: string | null;
  driver_kind: "acp" | "stream_json";
  external_session_id: string | null;
  model: string | null;
  effort: string | null;
  agent_mode: string;
  agent_profile: string | null;
  sandbox_enabled: boolean;
  follow_up_behavior: FollowUpBehavior;
  status: ThreadStatus;
  has_unread: boolean;
  is_pinned: boolean;
  is_archived: boolean;
  automation_run_id: string | null;
  last_active_at: number;
  created_at: number;
}

export interface PlanStep {
  title: string;
  status: "pending" | "in_progress" | "done" | "skipped" | "failed" | string;
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  duration_ms: number;
}

export interface ToolCallRecord {
  id: string;
  message_id: string;
  thread_id: string;
  external_call_id: string | null;
  kind: string;
  title: string;
  status: string;
  input_json: unknown | null;
  output_text: string | null;
  diff_preview: string | null;
  exit_code: number | null;
  started_at: number;
  finished_at: number | null;
}

export interface PromptAttachment {
  kind: "file" | "image" | "snippet" | "review_comment";
  label: string;
  path?: string | null;
  content?: string | null;
  mime_type?: string | null;
}

export interface MessageContent {
  text?: string;
  attachments?: PromptAttachment[];
}

export interface MessageRecord {
  id: string;
  thread_id: string;
  turn_index: number;
  role: "user" | "assistant" | "system";
  content_json: MessageContent;
  thoughts_text: string | null;
  plan_steps: PlanStep[];
  tool_calls: ToolCallRecord[];
  pre_turn_tree: string | null;
  post_turn_tree: string | null;
  usage: TokenUsage | null;
  stop_reason: string | null;
  created_at: number;
}

export interface QueuedPromptItem {
  id: string;
  thread_id: string;
  text: string;
  attachments: PromptAttachment[];
  created_at: number;
}

export interface PermissionOptionDto {
  option_id: string;
  name: string;
  kind: string;
}

export interface PendingPermissionDto {
  request_id: string;
  thread_id: string;
  action_kind: string;
  summary: string;
  raw_target: string;
  risk_level: string;
  options: PermissionOptionDto[];
  created_at: number;
}

export interface PermissionResolution {
  decision: "allow_once" | "allow_always" | "deny";
  option_id?: string | null;
  remember_rule?: string | null;
  feedback?: string | null;
}

export interface ProtocolFrameLog {
  thread_id: string;
  direction: "send" | "recv";
  driver: string;
  payload: string;
  timestamp: number;
}

export type AgentStreamEvent =
  | {
      type: "turn_started";
      thread_id: string;
      user_message_id: string;
      assistant_message_id: string;
      turn_index: number;
      pre_turn_tree: string | null;
    }
  | {
      type: "session_initialized";
      thread_id: string;
      driver_kind: string;
      session_id: string;
    }
  | {
      type: "thought_delta";
      thread_id: string;
      message_id: string;
      delta: string;
    }
  | {
      type: "text_delta";
      thread_id: string;
      message_id: string;
      delta: string;
    }
  | {
      type: "plan_updated";
      thread_id: string;
      message_id: string;
      steps: PlanStep[];
    }
  | {
      type: "tool_call_upsert";
      thread_id: string;
      message_id: string;
      tool_call: ToolCallRecord;
    }
  | {
      type: "permission_requested";
      permission: PendingPermissionDto;
    }
  | {
      type: "permission_resolved";
      thread_id: string;
      request_id: string;
      decision: string;
    }
  | {
      type: "queue_updated";
      thread_id: string;
      queue: QueuedPromptItem[];
    }
  | {
      type: "turn_completed";
      thread_id: string;
      message_id: string;
      stop_reason: string;
      post_turn_tree: string | null;
      usage: TokenUsage | null;
    }
  | {
      type: "turn_failed";
      thread_id: string;
      message_id: string;
      error_code: string;
      message: string;
    }
  | {
      type: "protocol_frame";
      thread_id: string;
      direction: "send" | "recv";
      driver: string;
      payload: string;
      timestamp: number;
    };

export interface ChangedFileEntry {
  path: string;
  status: "M" | "A" | "D" | "R" | "U" | string;
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface GitRepoStatus {
  is_git_repo: boolean;
  current_branch: string;
  head_short: string | null;
  branches: string[];
  changed_files: ChangedFileEntry[];
  total_additions: number;
  total_deletions: number;
  ahead: number;
  behind: number;
}

export interface DiffLineDto {
  kind: "context" | "add" | "del" | "hunk";
  old_line: number | null;
  new_line: number | null;
  content: string;
}

export interface FileDiffDto {
  path: string;
  old_path: string | null;
  status: string;
  additions: number;
  deletions: number;
  raw_patch: string;
  lines: DiffLineDto[];
}

export interface HandoffResultDto {
  success: boolean;
  target_cwd: string;
  env_type: ThreadEnvType;
  worktree_id: string | null;
  branch_name: string | null;
  stashed_local: boolean;
  conflicts: string[];
  message: string;
}

export interface ReviewComment {
  id: string;
  thread_id: string;
  file_path: string;
  side: "old" | "new";
  start_line: number;
  end_line: number;
  body: string;
  status: "draft" | "queued" | "sent" | "resolved";
  created_at: number;
}

export interface PtySessionInfo {
  pty_id: string;
  thread_id: string;
  title: string;
  cwd: string;
  shell: string;
}

export interface Automation {
  id: string;
  name: string;
  project_id: string;
  cron_expr: string;
  timezone: string;
  enabled: boolean;
  use_worktree: boolean;
  base_branch: string | null;
  prompt_template: string;
  skill_names: string[];
  model: string | null;
  effort: string | null;
  agent_mode: string;
  sandbox_enabled: boolean;
  timeout_secs: number;
  next_run_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface AutomationRun {
  id: string;
  automation_id: string;
  automation_name: string | null;
  project_id: string | null;
  project_name: string | null;
  thread_id: string | null;
  status: string;
  triage_state: "unread" | "reviewed" | "applied" | "archived";
  summary_md: string | null;
  diff_stats_json: { files: number; added: number; deleted: number } | null;
  error_message: string | null;
  started_at: number;
  finished_at: number | null;
}

export interface SearchHit {
  entity_type: "thread" | "message";
  entity_id: string;
  project_id: string;
  thread_id: string;
  title: string;
  snippet: string;
}

export interface CliSettingsDto {
  path: string;
  agent_mode: string;
  enable_terminal_sandbox: boolean;
  color_scheme: string;
  verbosity: string;
  disable_slash_commands: boolean;
  allow_rules: string[];
  deny_rules: string[];
  ask_rules: string[];
  raw: Record<string, unknown>;
}

export interface SkillItem {
  name: string;
  description: string;
  scope: "workspace" | "global" | "builtin";
  skill_md_path: string;
  directory_path: string;
  has_scripts: boolean;
  has_references: boolean;
  content: string;
}

export interface RuleItem {
  file_name: string;
  path: string;
  scope: string;
  byte_size: number;
  estimated_tokens: number;
  truncated_by_file_cap: boolean;
  demoted_by_budget: boolean;
  content_preview: string;
}

export interface RulesBudgetSummary {
  per_file_byte_limit: number;
  total_token_budget: number;
  used_tokens: number;
  over_budget: boolean;
  rules: RuleItem[];
}

export interface PluginItem {
  id: string;
  name: string;
  scope: string;
  directory_path: string;
  manifest_path: string;
  enabled: boolean;
  author: string | null;
  repository: string | null;
  has_mcp: boolean;
  has_hooks: boolean;
  skills_count: number;
}

export interface McpServerItem {
  name: string;
  transport: "stdio" | "http";
  command_or_url: string;
  args: string[];
  env_keys: string[];
  source: string;
  config_path: string;
}

export interface HookEntryItem {
  event: string;
  matcher: string | null;
  command: string;
  source_path: string;
}

export interface CustomizationsSnapshot {
  skills: SkillItem[];
  rules_budget: RulesBudgetSummary;
  plugins: PluginItem[];
  mcp_servers: McpServerItem[];
  hooks: HookEntryItem[];
}

export interface RepoTreeEntryDto {
  name: string;
  rel_path: string;
  kind: "dir" | "file";
  size_bytes: number;
  git_status: string | null;
}

export interface RepoFileDetailDto {
  rel_path: string;
  abs_path: string;
  size_bytes: number;
  line_count: number;
  is_binary: boolean;
  is_truncated: boolean;
  content: string;
}

export interface FileCommitEntryDto {
  sha: string;
  short_sha: string;
  author: string;
  timestamp_ms: number;
  summary: string;
}

export interface ReferencedFileSnapshotDto {
  rel_path: string;
  abs_path: string;
  exists: boolean;
  in_workspace: boolean;
  size_bytes: number;
  line_count: number;
  is_binary: boolean;
  is_truncated: boolean;
  content: string;
  working_diff: FileDiffDto | null;
  commits: FileCommitEntryDto[];
}

export interface MemorySnapshotDto {
  global_memory_path: string;
  global_memory_content: string;
  global_byte_size: number;
  project_shared_file: "AGENTS.md" | "GEMINI.md" | string;
  project_shared_path: string | null;
  project_shared_content: string;
  project_shared_byte_size: number;
  project_private_memory: string;
  per_file_byte_limit: number;
}
