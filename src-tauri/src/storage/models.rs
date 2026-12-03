use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub default_branch: Option<String>,
    pub worktree_setup_script: Option<String>,
    pub settings_json: serde_json::Value,
    pub sort_order: i64,
    pub is_expanded: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeRecord {
    pub id: String,
    pub project_id: String,
    pub branch_name: String,
    pub base_ref: String,
    pub worktree_path: String,
    pub status: String,
    pub disk_bytes: Option<i64>,
    pub created_at: i64,
    pub last_used_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Thread {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub env_type: String, // "local" | "worktree" | "remote"
    pub cwd: String,
    pub worktree_id: Option<String>,
    pub worktree_branch: Option<String>,
    pub driver_kind: String, // "acp" | "stream_json"
    pub external_session_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: String,
    pub agent_profile: Option<String>,
    pub sandbox_enabled: bool,
    pub follow_up_behavior: String, // "steer" | "queue"
    pub status: String,             // "idle" | "running" | "waiting_approval" | "error"
    pub has_unread: bool,
    pub is_pinned: bool,
    pub is_archived: bool,
    pub automation_run_id: Option<String>,
    pub last_active_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanStep {
    pub title: String,
    pub status: String, // "pending" | "in_progress" | "done" | "skipped" | "failed"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenUsage {
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub cached_tokens: u64,
    #[serde(default)]
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCallRecord {
    pub id: String,
    pub message_id: String,
    pub thread_id: String,
    pub external_call_id: Option<String>,
    pub kind: String, // "read" | "edit" | "shell" | "search" | "mcp" | "subagent" | "other"
    pub title: String,
    pub status: String, // "pending" | "waiting_approval" | "running" | "completed" | "failed" | "denied"
    pub input_json: Option<serde_json::Value>,
    pub output_text: Option<String>,
    pub diff_preview: Option<String>,
    pub exit_code: Option<i32>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageRecord {
    pub id: String,
    pub thread_id: String,
    pub turn_index: u32,
    pub role: String, // "user" | "assistant" | "system"
    pub content_json: serde_json::Value,
    pub thoughts_text: Option<String>,
    pub plan_steps: Vec<PlanStep>,
    pub tool_calls: Vec<ToolCallRecord>,
    pub pre_turn_tree: Option<String>,
    pub post_turn_tree: Option<String>,
    pub usage: Option<TokenUsage>,
    pub stop_reason: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewComment {
    pub id: String,
    pub thread_id: String,
    pub file_path: String,
    pub side: String, // "old" | "new"
    pub start_line: u32,
    pub end_line: u32,
    pub body: String,
    pub status: String, // "draft" | "queued" | "sent" | "resolved"
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Automation {
    pub id: String,
    pub name: String,
    pub project_id: String,
    pub cron_expr: String,
    pub timezone: String,
    pub enabled: bool,
    pub use_worktree: bool,
    pub base_branch: Option<String>,
    pub prompt_template: String,
    pub skill_names: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: String,
    pub sandbox_enabled: bool,
    pub timeout_secs: u64,
    pub next_run_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationRun {
    pub id: String,
    pub automation_id: String,
    pub automation_name: Option<String>,
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    pub thread_id: Option<String>,
    pub status: String,
    pub triage_state: String, // "unread" | "reviewed" | "applied" | "archived"
    pub summary_md: Option<String>,
    pub diff_stats_json: Option<serde_json::Value>,
    pub error_message: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub entity_type: String,
    pub entity_id: String,
    pub project_id: String,
    pub thread_id: String,
    pub title: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshHostRecord {
    pub id: String,
    pub label: String,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub identity_file: Option<String>,
    pub remote_workdir: String,
    pub extra_args: Option<String>,
    pub last_connected_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}
