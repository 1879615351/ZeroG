use crate::agent::protocol::{
    AgentStreamEvent, PendingPermissionDto, PermissionOptionDto, PermissionResolution,
    PromptAttachment,
};
use crate::platform::{find_executable, get_hydrated_path};
use crate::storage::models::{PlanStep, Thread, TokenUsage, ToolCallRecord};
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot, Mutex};

pub type PermissionRegistrar = Arc<
    dyn Fn(PendingPermissionDto, oneshot::Sender<PermissionResolution>) + Send + Sync + 'static,
>;

#[derive(Default)]
struct TurnAcc {
    text: String,
    thoughts: String,
    plan: Vec<PlanStep>,
    tool_map: HashMap<String, ToolCallRecord>,
}

pub struct AcpTurnOutcome {
    pub session_id: String,
    pub full_text: String,
    pub full_thoughts: String,
    pub plan_steps: Vec<PlanStep>,
    pub tool_calls: Vec<ToolCallRecord>,
    pub stop_reason: String,
    pub usage: Option<TokenUsage>,
}

/// Runs a complete interactive turn over `agy acp --stdio` (JSON-RPC 2.0 over NDJSON stdio).
pub async fn run_acp_turn<F>(
    custom_agy_bin: Option<String>,
    thread: &Thread,
    extra_dirs: &[String],
    assistant_message_id: &str,
    prompt_text: &str,
    attachments: &[PromptAttachment],
    mut cancel_rx: mpsc::Receiver<()>,
    register_permission: PermissionRegistrar,
    emit_event: F,
) -> Result<AcpTurnOutcome>
where
    F: Fn(AgentStreamEvent) + Send + Sync + 'static,
{
    let agy_bin: PathBuf = custom_agy_bin
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| find_executable("agy"))
        .ok_or_else(|| anyhow::anyhow!("未找到 `agy` 可执行文件，请先安装 Antigravity CLI 或在设置中指定路径"))?;

    let mut cmd = Command::new(&agy_bin);
    cmd.arg("acp").arg("--stdio");

    if thread.sandbox_enabled {
        cmd.arg("--sandbox");
    }
    if let Some(profile) = thread.agent_profile.as_deref().filter(|s| !s.is_empty()) {
        cmd.arg("--agent").arg(profile);
    }
    for dir in extra_dirs {
        if !dir.trim().is_empty() {
            cmd.arg("--add-dir").arg(dir);
        }
    }

    cmd.current_dir(&thread.cwd)
        .env("PATH", get_hydrated_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child: Child = cmd
        .spawn()
        .with_context(|| format!("启动 `agy acp` 失败 (cwd: {})", thread.cwd))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| anyhow::anyhow!("无法打开 agy acp stdin"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("无法打开 agy acp stdout"))?;
    let stderr = child.stderr.take();

    let emit: Arc<dyn Fn(AgentStreamEvent) + Send + Sync> = Arc::new(emit_event);
    let writer = Arc::new(Mutex::new(stdin));
    let pending_rpcs: Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value>>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let next_id = Arc::new(AtomicU64::new(1));

    let stderr_buf = Arc::new(Mutex::new(Vec::<String>::new()));
    if let Some(err_stream) = stderr {
        let stderr_buf_clone = stderr_buf.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(err_stream).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut guard = stderr_buf_clone.lock().await;
                if guard.len() < 40 {
                    guard.push(line);
                }
            }
        });
    }

    let acc = Arc::new(Mutex::new(TurnAcc::default()));
    let thread_id = thread.id.clone();
    let msg_id = assistant_message_id.to_string();
    let thread_cwd = PathBuf::from(&thread.cwd);

    let reader_pending = pending_rpcs.clone();
    let reader_writer = writer.clone();
    let reader_emit = emit.clone();
    let reader_acc = acc.clone();
    let reader_thread_id = thread_id.clone();
    let reader_msg_id = msg_id.clone();
    let reader_perm = register_permission.clone();

    let reader_handle = tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            reader_emit(AgentStreamEvent::ProtocolFrame {
                thread_id: reader_thread_id.clone(),
                direction: "recv".to_string(),
                driver: "acp".to_string(),
                payload: trimmed.chars().take(2000).collect(),
                timestamp: SqliteStore::now_ms(),
            });

            let Ok(frame) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };

            let has_method = frame.get("method").and_then(|m| m.as_str()).map(|s| s.to_string());
            let rpc_id = frame.get("id").cloned();

            match (has_method, rpc_id) {
                (None, Some(id_val)) => {
                    if let Some(id_num) = id_val.as_u64() {
                        if let Some(tx) = reader_pending.lock().await.remove(&id_num) {
                            if let Some(err) = frame.get("error") {
                                let code = err.get("code").and_then(|c| c.as_i64()).unwrap_or(0);
                                let msg = err
                                    .get("message")
                                    .and_then(|m| m.as_str())
                                    .unwrap_or("ACP JSON-RPC error");
                                if code == -32000
                                    || msg.to_lowercase().contains("authentication required")
                                {
                                    let _ = tx.send(Err(anyhow::anyhow!(
                                        "尚未登录 Google 账号或登录已失效 ({msg})，请点击左侧栏底部「Google 账号」完成登录或切换账号"
                                    )));
                                } else {
                                    let _ = tx.send(Err(anyhow::anyhow!("{msg}")));
                                }
                            } else {
                                let res = frame.get("result").cloned().unwrap_or(Value::Null);
                                let _ = tx.send(Ok(res));
                            }
                        }
                    }
                }
                (Some(method), None) => {
                    if method == "session/update" {
                        if let Some(params) = frame.get("params") {
                            handle_acp_session_update(
                                params,
                                &reader_thread_id,
                                &reader_msg_id,
                                &reader_acc,
                                &reader_emit,
                            )
                            .await;
                        }
                    }
                }
                (Some(method), Some(req_id_val)) => {
                    let params = frame.get("params").cloned().unwrap_or(Value::Null);
                    let w = reader_writer.clone();
                    let tid = reader_thread_id.clone();
                    let emit_cb = reader_emit.clone();
                    let perm_cb = reader_perm.clone();
                    let base_cwd = thread_cwd.clone();

                    tokio::spawn(async move {
                        let response_payload = match method.as_str() {
                            "session/request_permission" => {
                                handle_acp_permission_request(
                                    &tid,
                                    &req_id_val,
                                    &params,
                                    perm_cb,
                                    emit_cb.clone(),
                                )
                                .await
                            }
                            "fs/read_text_file" => {
                                let path_str = params
                                    .get("path")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or_default();
                                let full_path = if PathBuf::from(path_str).is_absolute() {
                                    PathBuf::from(path_str)
                                } else {
                                    base_cwd.join(path_str)
                                };
                                match tokio::fs::read_to_string(&full_path).await {
                                    Ok(content) => json!({
                                        "jsonrpc": "2.0",
                                        "id": req_id_val,
                                        "result": { "content": content }
                                    }),
                                    Err(e) => json!({
                                        "jsonrpc": "2.0",
                                        "id": req_id_val,
                                        "error": { "code": -32001, "message": e.to_string() }
                                    }),
                                }
                            }
                            "fs/write_text_file" => {
                                let path_str = params
                                    .get("path")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or_default();
                                let content = params
                                    .get("content")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or_default();
                                let full_path = if PathBuf::from(path_str).is_absolute() {
                                    PathBuf::from(path_str)
                                } else {
                                    base_cwd.join(path_str)
                                };
                                if let Some(p) = full_path.parent() {
                                    let _ = tokio::fs::create_dir_all(p).await;
                                }
                                match tokio::fs::write(&full_path, content).await {
                                    Ok(()) => json!({
                                        "jsonrpc": "2.0",
                                        "id": req_id_val,
                                        "result": {}
                                    }),
                                    Err(e) => json!({
                                        "jsonrpc": "2.0",
                                        "id": req_id_val,
                                        "error": { "code": -32002, "message": e.to_string() }
                                    }),
                                }
                            }
                            _ => json!({
                                "jsonrpc": "2.0",
                                "id": req_id_val,
                                "error": { "code": -32601, "message": format!("Unsupported client method: {method}") }
                            }),
                        };

                        if let Ok(serialized) = serde_json::to_string(&response_payload) {
                            emit_cb(AgentStreamEvent::ProtocolFrame {
                                thread_id: tid,
                                direction: "send".to_string(),
                                driver: "acp".to_string(),
                                payload: serialized.chars().take(2000).collect(),
                                timestamp: SqliteStore::now_ms(),
                            });
                            let mut guard = w.lock().await;
                            let _ = guard.write_all(format!("{serialized}\n").as_bytes()).await;
                            let _ = guard.flush().await;
                        }
                    });
                }
                _ => {}
            }
        }
    });

    let send_rpc = |method: &'static str, params: Value| {
        let writer = writer.clone();
        let pending = pending_rpcs.clone();
        let next_id = next_id.clone();
        let emit = emit.clone();
        let tid = thread_id.clone();
        async move {
            let id = next_id.fetch_add(1, Ordering::SeqCst);
            let (tx, rx) = oneshot::channel();
            pending.lock().await.insert(id, tx);

            let req = json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": method,
                "params": params
            });
            let line = serde_json::to_string(&req)?;
            emit(AgentStreamEvent::ProtocolFrame {
                thread_id: tid,
                direction: "send".to_string(),
                driver: "acp".to_string(),
                payload: line.chars().take(2000).collect(),
                timestamp: SqliteStore::now_ms(),
            });

            {
                let mut guard = writer.lock().await;
                guard.write_all(format!("{line}\n").as_bytes()).await?;
                guard.flush().await?;
            }

            rx.await
                .map_err(|_| anyhow::anyhow!("ACP 子进程在响应 `{method}` 前意外退出"))?
        }
    };

    let init_res = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        send_rpc(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {
                    "fs": {
                        "readTextFile": true,
                        "writeTextFile": true
                    },
                    "terminal": false
                },
                "clientInfo": {
                    "name": "zerog",
                    "title": "ZeroG — Antigravity Desktop",
                    "version": "0.2.0"
                }
            }),
        ),
    )
    .await
    .map_err(|_| anyhow::anyhow!("`agy acp` 初始化握手超时 (20s)"))?;

    let init_val = match init_res {
        Ok(v) => v,
        Err(e) => {
            let stderr_tail = stderr_buf.lock().await.join("\n");
            if stderr_tail.is_empty() {
                return Err(e);
            } else {
                anyhow::bail!("{e}\nCLI stderr:\n{stderr_tail}");
            }
        }
    };

    let supports_load = init_val
        .get("agentCapabilities")
        .and_then(|c| c.get("loadSession"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let mut session_id = String::new();
    if supports_load {
        if let Some(existing_sid) = thread
            .external_session_id
            .as_deref()
            .filter(|s| !s.is_empty() && thread.driver_kind == "acp")
        {
            if send_rpc(
                "session/load",
                json!({
                    "sessionId": existing_sid,
                    "cwd": thread.cwd,
                    "mcpServers": []
                }),
            )
            .await
            .is_ok()
            {
                session_id = existing_sid.to_string();
            }
        }
    }

    if session_id.is_empty() {
        let new_res = send_rpc(
            "session/new",
            json!({
                "cwd": thread.cwd,
                "mcpServers": []
            }),
        )
        .await?;
        session_id = new_res
            .get("sessionId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| anyhow::anyhow!("ACP `session/new` 未返回有效 sessionId"))?
            .to_string();
    }

    emit(AgentStreamEvent::SessionInitialized {
        thread_id: thread_id.clone(),
        driver_kind: "acp".to_string(),
        session_id: session_id.clone(),
    });

    if !thread.agent_mode.is_empty() {
        let _ = send_rpc(
            "session/set_mode",
            json!({
                "sessionId": session_id,
                "modeId": thread.agent_mode
            }),
        )
        .await;
    }
    if let Some(model_id) = crate::agent::control_plane::resolve_exact_agy_model_id(
        thread.model.as_deref(),
        thread.effort.as_deref(),
    ) {
        let _ = send_rpc(
            "session/set_model",
            json!({
                "sessionId": session_id,
                "modelId": model_id
            }),
        )
        .await;
    }

    let mut prompt_blocks: Vec<Value> = Vec::new();
    for att in attachments {
        match att.kind.as_str() {
            "file" | "snippet" | "review_comment" => {
                let mut header = format!("[Context: {}]", att.label);
                if let Some(p) = &att.path {
                    header.push_str(&format!(" ({p})"));
                }
                let body = if let Some(c) = &att.content {
                    c.clone()
                } else if let Some(p) = &att.path {
                    tokio::fs::read_to_string(p)
                        .await
                        .unwrap_or_else(|_| format!("Referenced path: {p}"))
                } else {
                    String::new()
                };
                prompt_blocks.push(json!({
                    "type": "text",
                    "text": format!("{header}\n```\n{}\n```", body.chars().take(24_000).collect::<String>())
                }));
            }
            _ => {}
        }
    }
    prompt_blocks.push(json!({
        "type": "text",
        "text": prompt_text
    }));

    let prompt_fut = send_rpc(
        "session/prompt",
        json!({
            "sessionId": session_id,
            "prompt": prompt_blocks
        }),
    );

    let stop_reason: String;
    let mut usage: Option<TokenUsage> = None;

    tokio::select! {
        res = prompt_fut => {
            match res {
                Ok(val) => {
                    stop_reason = val.get("stopReason")
                        .and_then(|v| v.as_str())
                        .unwrap_or("end_turn")
                        .to_string();
                    if let Some(u) = val.get("usage") {
                        usage = serde_json::from_value(u.clone()).ok();
                    }
                }
                Err(e) => {
                    let _ = child.kill().await;
                    reader_handle.abort();
                    let stderr_tail = stderr_buf.lock().await.join("\n");
                    if stderr_tail.is_empty() {
                        return Err(e);
                    } else {
                        anyhow::bail!("{e}\n{stderr_tail}");
                    }
                }
            }
        }
        _ = cancel_rx.recv() => {
            let cancel_notif = json!({
                "jsonrpc": "2.0",
                "method": "session/cancel",
                "params": { "sessionId": session_id }
            });
            if let Ok(s) = serde_json::to_string(&cancel_notif) {
                let mut guard = writer.lock().await;
                let _ = guard.write_all(format!("{s}\n").as_bytes()).await;
                let _ = guard.flush().await;
            }
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            let _ = child.kill().await;
            stop_reason = "cancelled".to_string();
        }
    }

    let _ = child.kill().await;
    reader_handle.abort();

    let final_acc = acc.lock().await;
    let mut tool_calls: Vec<ToolCallRecord> = final_acc.tool_map.values().cloned().collect();
    tool_calls.sort_by_key(|t| t.started_at);

    Ok(AcpTurnOutcome {
        session_id,
        full_text: final_acc.text.clone(),
        full_thoughts: final_acc.thoughts.clone(),
        plan_steps: final_acc.plan.clone(),
        tool_calls,
        stop_reason,
        usage,
    })
}

async fn handle_acp_session_update(
    params: &Value,
    thread_id: &str,
    message_id: &str,
    acc: &Arc<Mutex<TurnAcc>>,
    emit: &Arc<dyn Fn(AgentStreamEvent) + Send + Sync>,
) {
    let Some(update) = params.get("update") else {
        return;
    };
    let kind = update
        .get("sessionUpdate")
        .or_else(|| update.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or_default();

    let extract_chunk_text = |u: &Value| -> String {
        if let Some(c) = u.get("content") {
            if let Some(s) = c.as_str() {
                return s.to_string();
            }
            if let Some(t) = c.get("text").and_then(|v| v.as_str()) {
                return t.to_string();
            }
        }
        u.get("text")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string()
    };

    match kind {
        "agent_thought_chunk" | "thought_chunk" => {
            let delta = extract_chunk_text(update);
            if !delta.is_empty() {
                acc.lock().await.thoughts.push_str(&delta);
                emit(AgentStreamEvent::ThoughtDelta {
                    thread_id: thread_id.to_string(),
                    message_id: message_id.to_string(),
                    delta,
                });
            }
        }
        "agent_message_chunk" | "message_chunk" => {
            let delta = extract_chunk_text(update);
            if !delta.is_empty() {
                acc.lock().await.text.push_str(&delta);
                emit(AgentStreamEvent::TextDelta {
                    thread_id: thread_id.to_string(),
                    message_id: message_id.to_string(),
                    delta,
                });
            }
        }
        "plan" => {
            let entries = update
                .get("entries")
                .or_else(|| update.get("steps"))
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let steps: Vec<PlanStep> = entries
                .iter()
                .map(|e| PlanStep {
                    title: e
                        .get("content")
                        .or_else(|| e.get("title"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("Step")
                        .to_string(),
                    status: e
                        .get("status")
                        .and_then(|v| v.as_str())
                        .unwrap_or("pending")
                        .to_string(),
                })
                .collect();
            acc.lock().await.plan = steps.clone();
            emit(AgentStreamEvent::PlanUpdated {
                thread_id: thread_id.to_string(),
                message_id: message_id.to_string(),
                steps,
            });
        }
        "tool_call" | "tool_call_update" => {
            let ext_id = update
                .get("toolCallId")
                .or_else(|| update.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("tool")
                .to_string();
            let mut guard = acc.lock().await;
            let now = SqliteStore::now_ms();
            let raw_kind = update
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("other");
            let raw_input = update.get("rawInput").filter(|v| {
                !v.is_null() && v.as_object().map(|o| !o.is_empty()).unwrap_or(true)
            });
            let title_raw = update
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            let detect_subagent = |t_opt: Option<&str>, inp_opt: Option<&Value>| -> bool {
                let t_low = t_opt.unwrap_or("").to_lowercase();
                t_low.contains("subagent")
                    || t_low.contains("invoke_subagent")
                    || t_low.contains("define_subagent")
                    || t_low.contains("run_workflow")
                    || t_low.contains("swarm")
                    || inp_opt.is_some_and(|inp| {
                        inp.get("TypeName").is_some()
                            || inp.get("typeName").is_some()
                            || inp.get("Role").is_some()
                            || inp.get("Recipient").is_some()
                            || inp.get("EnableSubagentTools").is_some()
                            || (inp.get("action").is_some() && inp.get("brief").is_some())
                    })
            };

            let is_subagent_now = detect_subagent(title_raw.as_deref(), raw_input);

            let mapped_kind = if is_subagent_now {
                "subagent".to_string()
            } else {
                match raw_kind {
                    "read" | "read_file" => "read",
                    "edit" | "write" | "edit_file" | "write_file" => "edit",
                    "execute" | "bash" | "shell" | "run_command" => "shell",
                    "search" | "grep" | "find" => "search",
                    other => other,
                }
                .to_string()
            };

            let raw_status = update
                .get("status")
                .and_then(|v| v.as_str())
                .unwrap_or("running");
            let mapped_status = match raw_status {
                "in_progress" | "running" => "running",
                "completed" | "done" | "succeeded" => "completed",
                "failed" | "error" => "failed",
                other => other,
            }
            .to_string();

            let output_text = update.get("content").and_then(|c| {
                if let Some(arr) = c.as_array() {
                    let mut pieces = Vec::new();
                    for item in arr {
                        if let Some(txt) = item
                            .get("content")
                            .and_then(|x| x.get("text"))
                            .and_then(|v| v.as_str())
                        {
                            pieces.push(txt.to_string());
                        } else if let Some(txt) = item.get("text").and_then(|v| v.as_str()) {
                            pieces.push(txt.to_string());
                        }
                    }
                    if pieces.is_empty() {
                        None
                    } else {
                        Some(pieces.join("\n"))
                    }
                } else {
                    c.as_str().map(|s| s.to_string())
                }
            });

            let entry = guard
                .tool_map
                .entry(ext_id.clone())
                .or_insert_with(|| ToolCallRecord {
                    id: SqliteStore::new_id(),
                    message_id: message_id.to_string(),
                    thread_id: thread_id.to_string(),
                    external_call_id: Some(ext_id.clone()),
                    kind: mapped_kind.clone(),
                    title: title_raw.clone().unwrap_or_else(|| ext_id.clone()),
                    status: mapped_status.clone(),
                    input_json: raw_input.cloned().or_else(|| update.get("rawInput").cloned()),
                    output_text: output_text.clone(),
                    diff_preview: None,
                    exit_code: None,
                    started_at: now,
                    finished_at: None,
                });

            if let Some(inp) = raw_input {
                entry.input_json = Some(inp.clone());
            }
            if let Some(ref t) = title_raw {
                entry.title = t.clone();
            }

            // Re-evaluate subagent classification once input_json / title are merged
            if entry.kind == "subagent"
                || detect_subagent(Some(entry.title.as_str()), entry.input_json.as_ref())
            {
                entry.kind = "subagent".to_string();
                let sub_type = entry
                    .input_json
                    .as_ref()
                    .and_then(|i| {
                        i.get("TypeName")
                            .or_else(|| i.get("typeName"))
                            .or_else(|| i.get("action"))
                    })
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                let sub_role = entry
                    .input_json
                    .as_ref()
                    .and_then(|i| {
                        i.get("Role")
                            .or_else(|| i.get("role"))
                            .or_else(|| i.get("name"))
                    })
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                match (sub_type, sub_role) {
                    (Some(tp), Some(rl)) => {
                        entry.title = format!("Subagent [{tp}] • {rl}");
                    }
                    (None, Some(rl)) => {
                        entry.title = format!("Subagent • {rl}");
                    }
                    _ => {}
                }
            } else if entry.kind == "other" && mapped_kind != "other" {
                entry.kind = mapped_kind;
            }

            entry.status = mapped_status.clone();
            if let Some(out) = output_text {
                entry.output_text = Some(out);
            }
            if mapped_status == "completed" || mapped_status == "failed" {
                entry.finished_at = Some(now);
            }
            let snapshot = entry.clone();
            drop(guard);

            emit(AgentStreamEvent::ToolCallUpsert {
                thread_id: thread_id.to_string(),
                message_id: message_id.to_string(),
                tool_call: snapshot,
            });
        }
        _ => {}
    }
}

async fn handle_acp_permission_request(
    thread_id: &str,
    rpc_id: &Value,
    params: &Value,
    register_permission: PermissionRegistrar,
    emit: Arc<dyn Fn(AgentStreamEvent) + Send + Sync>,
) -> Value {
    let req_uuid = SqliteStore::new_id();
    let tool_call = params.get("toolCall");
    let summary = tool_call
        .and_then(|t| t.get("title"))
        .and_then(|v| v.as_str())
        .or_else(|| params.get("title").and_then(|v| v.as_str()))
        .unwrap_or("Agent 请求执行受保护操作")
        .to_string();

    let action_kind = tool_call
        .and_then(|t| t.get("kind"))
        .and_then(|v| v.as_str())
        .unwrap_or("shell")
        .to_string();

    let raw_target = tool_call
        .and_then(|t| t.get("rawInput"))
        .map(|v| v.to_string())
        .unwrap_or_else(|| summary.clone());

    let options: Vec<PermissionOptionDto> = params
        .get("options")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|o| PermissionOptionDto {
                    option_id: o
                        .get("optionId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("allow")
                        .to_string(),
                    name: o
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Allow")
                        .to_string(),
                    kind: o
                        .get("kind")
                        .and_then(|v| v.as_str())
                        .unwrap_or("allow_once")
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_else(|| {
            vec![
                PermissionOptionDto {
                    option_id: "allow_once".to_string(),
                    name: "Allow Once".to_string(),
                    kind: "allow_once".to_string(),
                },
                PermissionOptionDto {
                    option_id: "allow_always".to_string(),
                    name: "Always Allow".to_string(),
                    kind: "allow_always".to_string(),
                },
                PermissionOptionDto {
                    option_id: "reject_once".to_string(),
                    name: "Deny".to_string(),
                    kind: "reject_once".to_string(),
                },
            ]
        });

    let dto = PendingPermissionDto {
        request_id: req_uuid.clone(),
        thread_id: thread_id.to_string(),
        action_kind,
        summary,
        raw_target,
        risk_level: "medium".to_string(),
        options: options.clone(),
        created_at: SqliteStore::now_ms(),
    };

    let (tx, rx) = oneshot::channel::<PermissionResolution>();
    register_permission(dto.clone(), tx);
    emit(AgentStreamEvent::PermissionRequested { permission: dto });

    match rx.await {
        Ok(res) => {
            emit(AgentStreamEvent::PermissionResolved {
                thread_id: thread_id.to_string(),
                request_id: req_uuid,
                decision: res.decision.clone(),
            });

            let chosen_option_id = res.option_id.or_else(|| {
                let target_kind = match res.decision.as_str() {
                    "allow_always" => "allow_always",
                    "deny" => "reject_once",
                    _ => "allow_once",
                };
                options
                    .iter()
                    .find(|o| o.kind == target_kind)
                    .or_else(|| options.first())
                    .map(|o| o.option_id.clone())
            });

            if let Some(opt_id) = chosen_option_id {
                json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "outcome": {
                            "outcome": "selected",
                            "optionId": opt_id
                        }
                    }
                })
            } else {
                json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "outcome": {
                            "outcome": "cancelled"
                        }
                    }
                })
            }
        }
        Err(_) => json!({
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "outcome": {
                    "outcome": "cancelled"
                }
            }
        }),
    }
}
