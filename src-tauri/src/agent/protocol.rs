use crate::storage::models::{PlanStep, TokenUsage, ToolCallRecord};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptAttachment {
    pub kind: String, // "file" | "image" | "snippet" | "review_comment"
    pub label: String,
    pub path: Option<String>,
    pub content: Option<String>,
    pub mime_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueuedPromptItem {
    pub id: String,
    pub thread_id: String,
    pub text: String,
    pub attachments: Vec<PromptAttachment>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionOptionDto {
    pub option_id: String,
    pub name: String,
    pub kind: String, // "allow_once" | "allow_always" | "reject_once" | "reject_always"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingPermissionDto {
    pub request_id: String,
    pub thread_id: String,
    pub action_kind: String,
    pub summary: String,
    pub raw_target: String,
    pub risk_level: String,
    pub options: Vec<PermissionOptionDto>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionResolution {
    pub decision: String, // "allow_once" | "allow_always" | "deny"
    pub option_id: Option<String>,
    pub remember_rule: Option<String>,
    pub feedback: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentStreamEvent {
    TurnStarted {
        thread_id: String,
        user_message_id: String,
        assistant_message_id: String,
        turn_index: u32,
        pre_turn_tree: Option<String>,
    },
    SessionInitialized {
        thread_id: String,
        driver_kind: String,
        session_id: String,
    },
    ThoughtDelta {
        thread_id: String,
        message_id: String,
        delta: String,
    },
    TextDelta {
        thread_id: String,
        message_id: String,
        delta: String,
    },
    PlanUpdated {
        thread_id: String,
        message_id: String,
        steps: Vec<PlanStep>,
    },
    ToolCallUpsert {
        thread_id: String,
        message_id: String,
        tool_call: ToolCallRecord,
    },
    PermissionRequested {
        permission: PendingPermissionDto,
    },
    PermissionResolved {
        thread_id: String,
        request_id: String,
        decision: String,
    },
    QueueUpdated {
        thread_id: String,
        queue: Vec<QueuedPromptItem>,
    },
    TurnCompleted {
        thread_id: String,
        message_id: String,
        stop_reason: String,
        post_turn_tree: Option<String>,
        usage: Option<TokenUsage>,
    },
    TurnFailed {
        thread_id: String,
        message_id: String,
        error_code: String,
        message: String,
    },
    ProtocolFrame {
        thread_id: String,
        direction: String, // "send" | "recv"
        driver: String,    // "acp" | "stream_json"
        payload: String,
        timestamp: i64,
    },
}
