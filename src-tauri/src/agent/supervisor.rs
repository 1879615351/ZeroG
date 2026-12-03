use crate::agent::acp_driver::{run_acp_turn, PermissionRegistrar};
use crate::agent::control_plane::run_agy_subcommand_timeout;
use crate::agent::protocol::{
    AgentStreamEvent, PendingPermissionDto, PermissionResolution, PromptAttachment,
    QueuedPromptItem,
};
use crate::agent::stream_json_driver::run_stream_json_turn;
use crate::config::{append_permission_rule, load_memory_snapshot, save_global_memory};
use crate::git::capture_head_or_tree_snapshot;
use crate::ssh::run_ssh_agent_turn;
use crate::storage::models::MessageRecord;
use crate::storage::SqliteStore;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot, Notify};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SideQuestionAnswerDto {
    pub id: String,
    pub thread_id: String,
    pub question: String,
    pub answer_md: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalMemorySummaryResultDto {
    pub merged_markdown: String,
    pub saved: bool,
    pub global_memory_path: String,
    pub byte_size: usize,
    pub source_threads_count: usize,
}

struct ActiveTurnState {
    cancel_tx: mpsc::Sender<()>,
    interjected: Arc<AtomicBool>,
    done_notify: Arc<Notify>,
    subscribers: Vec<Channel<AgentStreamEvent>>,
}

#[derive(Clone)]
pub struct AgentSupervisor {
    store: SqliteStore,
    custom_agy_bin: Arc<Mutex<Option<String>>>,
    active_turns: Arc<Mutex<HashMap<String, ActiveTurnState>>>,
    queues: Arc<Mutex<HashMap<String, VecDeque<QueuedPromptItem>>>>,
    pending_permissions:
        Arc<Mutex<HashMap<String, (PendingPermissionDto, oneshot::Sender<PermissionResolution>)>>>,
}

impl AgentSupervisor {
    pub fn new(store: SqliteStore) -> Self {
        Self {
            store,
            custom_agy_bin: Arc::new(Mutex::new(None)),
            active_turns: Arc::new(Mutex::new(HashMap::new())),
            queues: Arc::new(Mutex::new(HashMap::new())),
            pending_permissions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn set_custom_agy_bin(&self, bin: Option<String>) {
        *self.custom_agy_bin.lock().unwrap() = bin;
    }

    pub fn get_custom_agy_bin(&self) -> Option<String> {
        self.custom_agy_bin.lock().unwrap().clone()
    }

    pub fn subscribe_thread(&self, thread_id: &str, channel: Channel<AgentStreamEvent>) {
        let mut active = self.active_turns.lock().unwrap();
        if let Some(turn) = active.get_mut(thread_id) {
            turn.subscribers.push(channel);
        }
    }

    pub fn list_pending_permissions(&self, thread_id: Option<&str>) -> Vec<PendingPermissionDto> {
        let guard = self.pending_permissions.lock().unwrap();
        guard
            .values()
            .filter(|(dto, _)| thread_id.map(|tid| dto.thread_id == tid).unwrap_or(true))
            .map(|(dto, _)| dto.clone())
            .collect()
    }

    pub fn get_queue(&self, thread_id: &str) -> Vec<QueuedPromptItem> {
        let guard = self.queues.lock().unwrap();
        guard
            .get(thread_id)
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn remove_queued_item(&self, thread_id: &str, item_id: &str) -> Vec<QueuedPromptItem> {
        let mut guard = self.queues.lock().unwrap();
        if let Some(q) = guard.get_mut(thread_id) {
            q.retain(|item| item.id != item_id);
            return q.iter().cloned().collect();
        }
        Vec::new()
    }

    pub fn is_thread_running(&self, thread_id: &str) -> bool {
        self.active_turns.lock().unwrap().contains_key(thread_id)
    }

    pub async fn cancel_turn(&self, app: &AppHandle, thread_id: &str) -> Result<()> {
        let tx_opt = {
            let guard = self.active_turns.lock().unwrap();
            guard.get(thread_id).map(|s| s.cancel_tx.clone())
        };
        if let Some(tx) = tx_opt {
            let _ = tx.send(()).await;
        }
        self.store
            .update_thread_status(thread_id, "idle", None)?;
        let _ = app.emit(
            "thread:status_changed",
            serde_json::json!({ "threadId": thread_id, "status": "idle" }),
        );
        Ok(())
    }

    pub fn resolve_permission(
        &self,
        app: &AppHandle,
        request_id: &str,
        resolution: PermissionResolution,
    ) -> Result<()> {
        if let Some(rule) = resolution.remember_rule.as_deref().filter(|r| !r.is_empty()) {
            let tier = if resolution.decision == "deny" {
                "deny"
            } else {
                "allow"
            };
            let _ = append_permission_rule(tier, rule);
        }

        let removed = self.pending_permissions.lock().unwrap().remove(request_id);
        if let Some((dto, tx)) = removed {
            let _ = self
                .store
                .update_thread_status(&dto.thread_id, "running", None);
            let _ = app.emit(
                "thread:status_changed",
                serde_json::json!({ "threadId": dto.thread_id, "status": "running" }),
            );
            let _ = tx.send(resolution);
        }
        Ok(())
    }

    /// Submit a prompt to a thread. If the thread is already running:
    /// - `behavior == "queue"`: appends to FIFO queue and emits `QueueUpdated`.
    /// - `behavior == "steer"`: cancels the active turn and immediately launches the steered prompt.
    pub async fn submit_prompt(
        &self,
        app: AppHandle,
        thread_id: String,
        text: String,
        attachments: Vec<PromptAttachment>,
        override_behavior: Option<String>,
        auto_subagents: Option<bool>,
        channel: Option<Channel<AgentStreamEvent>>,
    ) -> Result<()> {
        let thread = self
            .store
            .get_thread(&thread_id)?
            .ok_or_else(|| anyhow::anyhow!("线程不存在: {thread_id}"))?;

        if self.is_thread_running(&thread_id) {
            let behavior = override_behavior
                .unwrap_or_else(|| thread.follow_up_behavior.clone());
            if behavior == "queue" {
                let item = QueuedPromptItem {
                    id: SqliteStore::new_id(),
                    thread_id: thread_id.clone(),
                    text,
                    attachments,
                    created_at: SqliteStore::now_ms(),
                };
                let snapshot: Vec<QueuedPromptItem> = {
                    let mut q_guard = self.queues.lock().unwrap();
                    let q = q_guard.entry(thread_id.clone()).or_default();
                    q.push_back(item);
                    q.iter().cloned().collect()
                };
                if let Some(ch) = &channel {
                    let _ = ch.send(AgentStreamEvent::QueueUpdated {
                        thread_id: thread_id.clone(),
                        queue: snapshot.clone(),
                    });
                }
                let _ = app.emit(
                    "thread:queue_updated",
                    serde_json::json!({ "threadId": thread_id, "queue": snapshot }),
                );
                return Ok(());
            } else {
                // Interject / Steer: mark active turn as interjected, cancel cleanly, wait for partial checkpoint save, then resume session!
                let wait_pair = {
                    let guard = self.active_turns.lock().unwrap();
                    guard.get(&thread_id).map(|s| {
                        s.interjected.store(true, Ordering::SeqCst);
                        (s.cancel_tx.clone(), s.done_notify.clone())
                    })
                };
                if let Some((tx, notify)) = wait_pair {
                    let _ = tx.send(()).await;
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_millis(2200),
                        notify.notified(),
                    )
                    .await;
                }
            }
        }

        self.launch_turn_task(app, thread_id, text, attachments, auto_subagents, channel)
            .await
    }

    /// Uses `agy` in read-only plan mode to automatically distill durable user preferences,
    /// coding conventions, and workflow habits from recent thread conversations into Global Memory (`GEMINI.md`).
    pub async fn summarize_global_memory_with_agent(
        &self,
        thread_id: Option<&str>,
        custom_focus: Option<&str>,
        apply_immediately: bool,
    ) -> Result<GlobalMemorySummaryResultDto> {
        let mem_snap = load_memory_snapshot(None, None, None)?;
        let mut digest_blocks: Vec<String> = Vec::new();
        let mut source_threads_count = 0usize;

        if let Some(tid) = thread_id.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            let msgs = self.store.list_messages(tid).unwrap_or_default();
            if !msgs.is_empty() {
                source_threads_count = 1;
                let title = self
                    .store
                    .get_thread(tid)?
                    .map(|t| t.title)
                    .unwrap_or_else(|| "当前会话".to_string());
                let mut lines = vec![format!("### 会话：{title}")];
                for m in msgs.iter().rev().take(16).rev() {
                    let role = if m.role == "user" { "User" } else { "Assistant" };
                    let txt = m
                        .content_json
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if !txt.is_empty() {
                        let snippet: String = txt.chars().take(500).collect();
                        lines.push(format!("- [{role}]: {snippet}"));
                    }
                }
                digest_blocks.push(lines.join("\n"));
            }
        } else {
            let threads = self.store.list_threads(false).unwrap_or_default();
            for t in threads.into_iter().take(6) {
                let msgs = self.store.list_messages(&t.id).unwrap_or_default();
                if msgs.is_empty() {
                    continue;
                }
                source_threads_count += 1;
                let mut lines = vec![format!("### 会话：{}", t.title)];
                for m in msgs.iter().rev().take(8).rev() {
                    let role = if m.role == "user" { "User" } else { "Assistant" };
                    let txt = m
                        .content_json
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if !txt.is_empty() {
                        let snippet: String = txt.chars().take(380).collect();
                        lines.push(format!("- [{role}]: {snippet}"));
                    }
                }
                digest_blocks.push(lines.join("\n"));
            }
        }

        if digest_blocks.is_empty() && custom_focus.map(|s| s.trim().is_empty()).unwrap_or(true) {
            anyhow::bail!("暂无可提炼的历史对话内容，请先与 Agent 进行至少一轮对话或输入补充总结要求");
        }

        let focus_section = custom_focus
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| format!("\n【用户额外强调的提炼重点】\n{s}\n"))
            .unwrap_or_default();

        let existing_mem = if mem_snap.global_memory_content.trim().is_empty() {
            "（当前为空）".to_string()
        } else {
            mem_snap.global_memory_content.clone()
        };

        let prompt = format!(
            "你是用户的全局长期记忆整理助手。请阅读【现有全局记忆】与【近期对话记录】，提炼出值得跨所有项目长期保留的用户偏好（沟通语言、界面/工程习惯、代码规范、测试与验证底线、常见纠偏结论），并与现有全局记忆去重合并。\n\
             严格要求：\n\
             1. 只输出最终可直接写入 `GEMINI.md` 的纯 Markdown 正文，不要包含任何解释性开场白、结语或最外层 ```markdown 代码块围栏；\n\
             2. 保留现有全局记忆中仍然有效的条目，去除重复项，不要写入一次性文件路径、临时报错或任何密钥凭据；\n\
             3. 结构清晰（如 `## 语言与沟通偏好`、`## 编码与架构规范`、`## 工具与验证习惯`），总长度精炼控制在 4000 字以内。\n\
             {focus_section}\n\
             【现有全局记忆】\n{existing_mem}\n\n\
             【近期对话记录】\n{}",
            digest_blocks.join("\n\n")
        );

        let custom_bin = self.get_custom_agy_bin();
        let raw = run_agy_subcommand_timeout(
            custom_bin.as_deref(),
            &[
                "-p",
                &prompt,
                "--mode",
                "plan",
                "--sandbox",
                "--output-format",
                "json",
            ],
            75,
        )
        .await?;

        let json_slice = raw.find('{').map(|i| &raw[i..]).unwrap_or(&raw);
        let extracted = serde_json::from_str::<serde_json::Value>(json_slice)
            .ok()
            .and_then(|v| {
                v.get("response")
                    .or_else(|| v.get("text"))
                    .or_else(|| {
                        v.get("result")
                            .and_then(|r| r.get("response").or_else(|| r.get("text")))
                    })
                    .and_then(|s| s.as_str())
                    .map(|s| s.trim().to_string())
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| raw.trim().to_string());

        // Strip accidental outer ```markdown ... ``` fence if model added one
        let mut merged_markdown = extracted.trim().to_string();
        if let Some(rest) = merged_markdown
            .strip_prefix("```markdown")
            .or_else(|| merged_markdown.strip_prefix("```md"))
            .or_else(|| merged_markdown.strip_prefix("```"))
        {
            if let Some(inner) = rest.trim().strip_suffix("```") {
                merged_markdown = inner.trim().to_string();
            }
        }

        let global_memory_path = if apply_immediately {
            save_global_memory(&merged_markdown)?
        } else {
            mem_snap.global_memory_path
        };

        Ok(GlobalMemorySummaryResultDto {
            byte_size: merged_markdown.len(),
            merged_markdown,
            saved: apply_immediately,
            global_memory_path,
            source_threads_count,
        })
    }

    /// Non-interrupting side interjection ("旁白快问"): answers a quick question in read-only `plan` mode
    /// using the thread's recent context while the main turn keeps running uninterrupted!
    pub async fn ask_side_question(
        &self,
        thread_id: &str,
        question: &str,
    ) -> Result<SideQuestionAnswerDto> {
        let q_trim = question.trim();
        if q_trim.is_empty() {
            anyhow::bail!("旁白提问内容不能为空");
        }
        let thread = self
            .store
            .get_thread(thread_id)?
            .ok_or_else(|| anyhow::anyhow!("线程不存在: {thread_id}"))?;
        let recent_msgs = self.store.list_messages(thread_id).unwrap_or_default();
        let mut ctx_lines = Vec::new();
        for m in recent_msgs.iter().rev().take(4).rev() {
            let role = if m.role == "user" { "User" } else { "Assistant" };
            let txt = m
                .content_json
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !txt.trim().is_empty() {
                let snippet: String = txt.chars().take(600).collect();
                ctx_lines.push(format!("[{role}]: {snippet}"));
            }
        }

        let prompt = if ctx_lines.is_empty() {
            format!(
                "【旁白快问 / Side Question（请用精炼 Markdown 直接回答，不要修改任何文件）】\n{q_trim}"
            )
        } else {
            format!(
                "【当前会话背景摘要】\n{}\n\n【旁白快问 / Side Question（请用精炼 Markdown 直接回答，不要修改任何文件）】\n{q_trim}",
                ctx_lines.join("\n")
            )
        };

        let custom_bin = self.get_custom_agy_bin();
        let raw = run_agy_subcommand_timeout(
            custom_bin.as_deref(),
            &[
                "-p",
                &prompt,
                "--mode",
                "plan",
                "--sandbox",
                "--output-format",
                "json",
            ],
            60,
        )
        .await?;

        let json_slice = raw.find('{').map(|i| &raw[i..]).unwrap_or(&raw);
        let answer_md = serde_json::from_str::<serde_json::Value>(json_slice)
            .ok()
            .and_then(|v| {
                v.get("response")
                    .or_else(|| v.get("text"))
                    .or_else(|| v.get("result").and_then(|r| r.get("response").or_else(|| r.get("text"))))
                    .and_then(|s| s.as_str())
                    .map(|s| s.trim().to_string())
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| raw.trim().to_string());

        let _ = thread;
        Ok(SideQuestionAnswerDto {
            id: SqliteStore::new_id(),
            thread_id: thread_id.to_string(),
            question: q_trim.to_string(),
            answer_md,
            created_at: SqliteStore::now_ms(),
        })
    }

    fn launch_turn_task<'a>(
        &'a self,
        app: AppHandle,
        thread_id: String,
        text: String,
        attachments: Vec<PromptAttachment>,
        auto_subagents: Option<bool>,
        channel: Option<Channel<AgentStreamEvent>>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<()>> + Send + 'a>> {
        Box::pin(async move {
            let mut thread = self
                .store
                .get_thread(&thread_id)?
                .ok_or_else(|| anyhow::anyhow!("线程不存在: {thread_id}"))?;
            let project = self
                .store
                .get_project(&thread.project_id)?
                .ok_or_else(|| anyhow::anyhow!("项目不存在: {}", thread.project_id))?;

            // Auto-title thread on first user message if still default "New Thread" / "新线程"
            if (thread.title == "New Thread" || thread.title == "新线程") && !text.trim().is_empty() {
                let auto_title: String = text
                    .lines()
                    .next()
                    .unwrap_or("New Thread")
                    .chars()
                    .take(46)
                    .collect();
                thread = self.store.update_thread_metadata(
                    &thread.id,
                    Some(&auto_title),
                    None,
                    None,
                    Some(false),
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                )?;
            }

            let turn_index = self.store.next_turn_index(&thread.id)?;
            let pre_turn_tree = if thread.env_type == "ssh" {
                None
            } else {
                capture_head_or_tree_snapshot(Path::new(&thread.cwd)).ok()
            };

            let user_msg_id = SqliteStore::new_id();
            let assistant_msg_id = SqliteStore::new_id();
            let now = SqliteStore::now_ms();

            let user_msg = MessageRecord {
                id: user_msg_id.clone(),
                thread_id: thread.id.clone(),
                turn_index,
                role: "user".to_string(),
                content_json: serde_json::json!({
                    "text": text,
                    "attachments": attachments
                }),
                thoughts_text: None,
                plan_steps: vec![],
                tool_calls: vec![],
                pre_turn_tree: pre_turn_tree.clone(),
                post_turn_tree: None,
                usage: None,
                stop_reason: None,
                created_at: now,
            };
            self.store
                .insert_message(&project.id, &thread.title, &user_msg, &text)?;

            let placeholder_assistant = MessageRecord {
                id: assistant_msg_id.clone(),
                thread_id: thread.id.clone(),
                turn_index,
                role: "assistant".to_string(),
                content_json: serde_json::json!({ "text": "" }),
                thoughts_text: None,
                plan_steps: vec![],
                tool_calls: vec![],
                pre_turn_tree: pre_turn_tree.clone(),
                post_turn_tree: None,
                usage: None,
                stop_reason: None,
                created_at: now + 1,
            };
            self.store
                .insert_message(&project.id, &thread.title, &placeholder_assistant, "")?;

            let (cancel_tx, cancel_rx) = mpsc::channel::<()>(2);
            let interjected_flag = Arc::new(AtomicBool::new(false));
            let done_notify = Arc::new(Notify::new());
            {
                let mut active = self.active_turns.lock().unwrap();
                let mut subscribers = Vec::new();
                if let Some(ch) = channel {
                    subscribers.push(ch);
                }
                active.insert(
                    thread.id.clone(),
                    ActiveTurnState {
                        cancel_tx,
                        interjected: interjected_flag.clone(),
                        done_notify: done_notify.clone(),
                        subscribers,
                    },
                );
            }

            self.store
                .update_thread_status(&thread.id, "running", Some(false))?;
            let _ = app.emit(
                "thread:status_changed",
                serde_json::json!({
                    "threadId": thread.id,
                    "status": "running",
                    "title": thread.title
                }),
            );

            let extra_dirs: Vec<String> = project
                .settings_json
                .get("extraDirs")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();

            // Inject Project Private Memory if configured in Settings (only on first turn of a session or stream_json)
            let mut driver_attachments = attachments.clone();
            if turn_index == 1 || thread.external_session_id.is_none() {
                if let Some(priv_mem) = project
                    .settings_json
                    .get("privateMemory")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    driver_attachments.insert(
                        0,
                        PromptAttachment {
                            kind: "snippet".to_string(),
                            label: format!("Project Memory ({})", project.name),
                            path: None,
                            content: Some(priv_mem.to_string()),
                            mime_type: None,
                        },
                    );
                }
            }

            // Inject Subagent Auto-Orchestration Guidance when enabled and prompt is non-trivial
            let trimmed_prompt = text.trim();
            if auto_subagents.unwrap_or(true)
                && trimmed_prompt.chars().count() >= 18
                && !trimmed_prompt.starts_with('/')
                && thread.env_type != "ssh"
            {
                driver_attachments.push(PromptAttachment {
                    kind: "snippet".to_string(),
                    label: "Subagent Parallel Orchestration Policy".to_string(),
                    path: None,
                    content: Some(
                        "当本轮任务涉及跨目录/多文件代码检索、复杂架构梳理、多模块并行实现或独立专项审查时，请主动优先使用 `invoke_subagent` 并行派发子智能体（如 `research` 负责只读并发调研、`self` 负责独立子模块实现与测试），充分利用多智能体并发优势后再汇总结果。"
                            .to_string(),
                    ),
                    mime_type: None,
                });
            }

            let ssh_host_opt = if thread.env_type == "ssh" {
                project
                    .settings_json
                    .get("sshHostId")
                    .and_then(|v| v.as_str())
                    .and_then(|hid| self.store.get_ssh_host(hid).ok().flatten())
            } else {
                None
            };
            let use_stream_json =
                thread.env_type == "remote" || thread.driver_kind == "stream_json";

            let sup = self.clone();
            let app_clone = app.clone();
            let thread_clone = thread.clone();
            let project_id = project.id.clone();
            let user_msg_id_clone = user_msg_id.clone();
            let assistant_msg_id_clone = assistant_msg_id.clone();
            let pre_tree_clone = pre_turn_tree.clone();

            tauri::async_runtime::spawn(async move {
                let broadcast = {
                    let active_map = sup.active_turns.clone();
                    let store_for_tc = sup.store.clone();
                    let app_for_evt = app_clone.clone();
                    let tid = thread_clone.id.clone();
                    move |evt: AgentStreamEvent| {
                        if let AgentStreamEvent::SessionInitialized {
                            ref driver_kind,
                            ref session_id,
                            ..
                        } = evt
                        {
                            let _ = store_for_tc.set_thread_external_session(
                                &tid,
                                driver_kind,
                                session_id,
                            );
                        }
                        if let AgentStreamEvent::ToolCallUpsert { ref tool_call, .. } = evt {
                            let _ = store_for_tc.upsert_tool_call(tool_call);
                        }
                        if let AgentStreamEvent::PermissionRequested { ref permission } = evt {
                            let _ = store_for_tc.update_thread_status(
                                &permission.thread_id,
                                "waiting_approval",
                                Some(true),
                            );
                            let _ = app_for_evt.emit("permission:requested", permission);
                            let _ = app_for_evt.emit(
                                "thread:status_changed",
                                serde_json::json!({
                                    "threadId": permission.thread_id,
                                    "status": "waiting_approval"
                                }),
                            );
                        }
                        let guard = active_map.lock().unwrap();
                        if let Some(turn_state) = guard.get(&tid) {
                            for sub in &turn_state.subscribers {
                                let _ = sub.send(evt.clone());
                            }
                        }
                    }
                };

                broadcast(AgentStreamEvent::TurnStarted {
                    thread_id: thread_clone.id.clone(),
                    user_message_id: user_msg_id_clone,
                    assistant_message_id: assistant_msg_id_clone.clone(),
                    turn_index,
                    pre_turn_tree: pre_tree_clone,
                });

                let perm_map = sup.pending_permissions.clone();
                let register_perm: PermissionRegistrar =
                    Arc::new(move |dto, tx| {
                        perm_map
                            .lock()
                            .unwrap()
                            .insert(dto.request_id.clone(), (dto, tx));
                    });

                let custom_bin = sup.get_custom_agy_bin();
                let broadcast_cl = broadcast.clone();

                let result = if let Some(ref ssh_host) = ssh_host_opt {
                    let _ = sup.store.touch_ssh_host_connected(&ssh_host.id);
                    run_ssh_agent_turn(
                        ssh_host,
                        &thread_clone,
                        &assistant_msg_id_clone,
                        &text,
                        &driver_attachments,
                        cancel_rx,
                        broadcast_cl,
                    )
                    .await
                } else if use_stream_json {
                    run_stream_json_turn(
                        custom_bin,
                        &thread_clone,
                        &extra_dirs,
                        &assistant_msg_id_clone,
                        &text,
                        &driver_attachments,
                        cancel_rx,
                        broadcast_cl,
                    )
                    .await
                } else {
                    run_acp_turn(
                        custom_bin,
                        &thread_clone,
                        &extra_dirs,
                        &assistant_msg_id_clone,
                        &text,
                        &driver_attachments,
                        cancel_rx,
                        register_perm,
                        broadcast_cl,
                    )
                    .await
                };

                let post_turn_tree = if thread_clone.env_type == "ssh" {
                    None
                } else {
                    capture_head_or_tree_snapshot(Path::new(&thread_clone.cwd)).ok()
                };

                match result {
                    Ok(mut outcome) => {
                        if outcome.stop_reason == "cancelled"
                            && interjected_flag.load(Ordering::SeqCst)
                        {
                            outcome.stop_reason = "interjected".to_string();
                        }
                        if !outcome.session_id.is_empty() {
                            let dkind = if ssh_host_opt.is_some() || use_stream_json {
                                "stream_json"
                            } else {
                                "acp"
                            };
                            let _ = sup.store.set_thread_external_session(
                                &thread_clone.id,
                                dkind,
                                &outcome.session_id,
                            );
                        }
                        for tc in &outcome.tool_calls {
                            let _ = sup.store.upsert_tool_call(tc);
                        }
                        let thoughts_opt = if outcome.full_thoughts.is_empty() {
                            None
                        } else {
                            Some(outcome.full_thoughts.as_str())
                        };
                        let _ = sup.store.finalize_assistant_message(
                            &project_id,
                            &thread_clone.id,
                            &thread_clone.title,
                            &assistant_msg_id_clone,
                            &outcome.full_text,
                            thoughts_opt,
                            &outcome.plan_steps,
                            post_turn_tree.as_deref(),
                            outcome.usage.as_ref(),
                            &outcome.stop_reason,
                        );
                        let _ = sup
                            .store
                            .update_thread_status(&thread_clone.id, "idle", Some(true));

                        broadcast(AgentStreamEvent::TurnCompleted {
                            thread_id: thread_clone.id.clone(),
                            message_id: assistant_msg_id_clone,
                            stop_reason: outcome.stop_reason,
                            post_turn_tree,
                            usage: outcome.usage,
                        });
                        let _ = app_clone.emit(
                            "thread:status_changed",
                            serde_json::json!({
                                "threadId": thread_clone.id,
                                "status": "idle",
                                "hasUnread": true
                            }),
                        );
                        let _ = app_clone.emit(
                            "git:status_updated",
                            serde_json::json!({ "cwd": thread_clone.cwd }),
                        );
                    }
                    Err(err) => {
                        let err_msg = err.to_string();
                        let _ = sup.store.finalize_assistant_message(
                            &project_id,
                            &thread_clone.id,
                            &thread_clone.title,
                            &assistant_msg_id_clone,
                            &format!("⚠️ 执行出错：{err_msg}"),
                            None,
                            &[],
                            post_turn_tree.as_deref(),
                            None,
                            "error",
                        );
                        let _ = sup
                            .store
                            .update_thread_status(&thread_clone.id, "error", Some(true));

                        broadcast(AgentStreamEvent::TurnFailed {
                            thread_id: thread_clone.id.clone(),
                            message_id: assistant_msg_id_clone,
                            error_code: "runtime_error".to_string(),
                            message: err_msg,
                        });
                        let _ = app_clone.emit(
                            "thread:status_changed",
                            serde_json::json!({
                                "threadId": thread_clone.id,
                                "status": "error"
                            }),
                        );
                    }
                }

                // Remove active turn, notify any waiting interjection, & drain next queued prompt if any
                let prev_subs = {
                    let mut active = sup.active_turns.lock().unwrap();
                    active
                        .remove(&thread_clone.id)
                        .map(|s| s.subscribers)
                        .unwrap_or_default()
                };
                done_notify.notify_waiters();

                if interjected_flag.load(Ordering::SeqCst) {
                    return;
                }

                let next_queued = {
                    let mut q_guard = sup.queues.lock().unwrap();
                    if let Some(q) = q_guard.get_mut(&thread_clone.id) {
                        let popped = q.pop_front();
                        let remaining: Vec<QueuedPromptItem> = q.iter().cloned().collect();
                        let _ = app_clone.emit(
                            "thread:queue_updated",
                            serde_json::json!({ "threadId": thread_clone.id, "queue": remaining }),
                        );
                        popped
                    } else {
                        None
                    }
                };

                if let Some(next_item) = next_queued {
                    let first_sub = prev_subs.into_iter().next();
                    let _ = sup
                        .launch_turn_task(
                            app_clone,
                            next_item.thread_id,
                            next_item.text,
                            next_item.attachments,
                            Some(true),
                            first_sub,
                        )
                        .await;
                }
            });

            Ok(())
        })
    }
}
