use crate::agent::acp_driver::{run_acp_turn, PermissionRegistrar};
use crate::agent::protocol::{
    AgentStreamEvent, PendingPermissionDto, PermissionResolution, PromptAttachment,
    QueuedPromptItem,
};
use crate::agent::stream_json_driver::run_stream_json_turn;
use crate::config::append_permission_rule;
use crate::git::capture_head_or_tree_snapshot;
use crate::storage::models::MessageRecord;
use crate::storage::SqliteStore;
use anyhow::Result;
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot};

struct ActiveTurnState {
    cancel_tx: mpsc::Sender<()>,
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
                // Steer: interrupt current turn and steer immediately
                let _ = self.cancel_turn(&app, &thread_id).await;
                tokio::time::sleep(std::time::Duration::from_millis(280)).await;
            }
        }

        self.launch_turn_task(app, thread_id, text, attachments, channel)
            .await
    }

    fn launch_turn_task<'a>(
        &'a self,
        app: AppHandle,
        thread_id: String,
        text: String,
        attachments: Vec<PromptAttachment>,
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
            let pre_turn_tree = capture_head_or_tree_snapshot(Path::new(&thread.cwd)).ok();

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

                let result = if use_stream_json {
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

                let post_turn_tree = capture_head_or_tree_snapshot(Path::new(&thread_clone.cwd)).ok();

                match result {
                    Ok(outcome) => {
                        if !outcome.session_id.is_empty() {
                            let dkind = if use_stream_json {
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

                // Remove active turn & drain next queued prompt if any
                let prev_subs = {
                    let mut active = sup.active_turns.lock().unwrap();
                    active
                        .remove(&thread_clone.id)
                        .map(|s| s.subscribers)
                        .unwrap_or_default()
                };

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
                            first_sub,
                        )
                        .await;
                }
            });

            Ok(())
        })
    }
}
