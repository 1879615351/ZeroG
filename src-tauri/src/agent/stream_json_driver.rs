use crate::agent::acp_driver::AcpTurnOutcome;
use crate::agent::protocol::{AgentStreamEvent, PromptAttachment};
use crate::platform::{find_executable, get_hydrated_path};
use crate::storage::models::{PlanStep, Thread, TokenUsage, ToolCallRecord};
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use serde_json::Value;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

/// Runs a headless / remote / explicit-effort turn using `agy -p ... --output-format stream-json`.
pub async fn run_stream_json_turn<F>(
    custom_agy_bin: Option<String>,
    thread: &Thread,
    extra_dirs: &[String],
    assistant_message_id: &str,
    prompt_text: &str,
    attachments: &[PromptAttachment],
    mut cancel_rx: mpsc::Receiver<()>,
    emit_event: F,
) -> Result<AcpTurnOutcome>
where
    F: Fn(AgentStreamEvent) + Send + Sync + 'static,
{
    let agy_bin: PathBuf = custom_agy_bin
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| find_executable("agy"))
        .ok_or_else(|| anyhow::anyhow!("未找到 `agy` 可执行文件"))?;

    let mut full_prompt = String::new();
    for att in attachments {
        let mut header = format!("[Context: {}]", att.label);
        if let Some(p) = &att.path {
            header.push_str(&format!(" ({p})"));
        }
        let body = if let Some(c) = &att.content {
            c.clone()
        } else if let Some(p) = &att.path {
            tokio::fs::read_to_string(p).await.unwrap_or_default()
        } else {
            String::new()
        };
        if !body.is_empty() {
            full_prompt.push_str(&format!(
                "{header}\n```\n{}\n```\n\n",
                body.chars().take(24_000).collect::<String>()
            ));
        }
    }
    full_prompt.push_str(prompt_text);

    let mut cmd = Command::new(&agy_bin);
    cmd.arg("-p")
        .arg(&full_prompt)
        .arg("--output-format")
        .arg("stream-json");

    if let Some(sid) = thread
        .external_session_id
        .as_deref()
        .filter(|s| !s.is_empty() && thread.driver_kind == "stream_json")
    {
        cmd.arg("--conversation").arg(sid);
    }

    if thread.env_type == "remote" {
        cmd.arg("--remote-agent");
    }
    if thread.sandbox_enabled {
        cmd.arg("--sandbox");
    }
    if !thread.agent_mode.is_empty() {
        let cli_mode = match thread.agent_mode.as_str() {
            "accept-edits" => "accept-edits",
            "plan" => "plan",
            _ => "auto",
        };
        cmd.arg("--mode").arg(cli_mode);
    }
    if let Some(m) = crate::agent::control_plane::resolve_exact_agy_model_id(
        thread.model.as_deref(),
        thread.effort.as_deref(),
    ) {
        cmd.arg("--model").arg(m);
    } else if let Some(eff) = thread.effort.as_deref().filter(|s| !s.is_empty()) {
        cmd.arg("--effort").arg(eff);
    }
    if let Some(prof) = thread.agent_profile.as_deref().filter(|s| !s.is_empty()) {
        cmd.arg("--agent").arg(prof);
    }
    for d in extra_dirs {
        if !d.trim().is_empty() {
            cmd.arg("--add-dir").arg(d);
        }
    }

    cmd.current_dir(&thread.cwd)
        .env("PATH", get_hydrated_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .with_context(|| format!("启动 `agy --output-format stream-json` 失败 (cwd: {})", thread.cwd))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("无法读取 agy stdout"))?;
    let stderr = child.stderr.take();

    let stderr_handle = tokio::spawn(async move {
        let mut collected = Vec::new();
        if let Some(es) = stderr {
            let mut lines = BufReader::new(es).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if collected.len() < 30 {
                    collected.push(line);
                }
            }
        }
        collected.join("\n")
    });

    let mut lines = BufReader::new(stdout).lines();
    let mut session_id = thread
        .external_session_id
        .clone()
        .unwrap_or_default();
    let mut full_text = String::new();
    let mut full_thoughts = String::new();
    let mut tool_calls: Vec<ToolCallRecord> = Vec::new();
    let plan_steps: Vec<PlanStep> = Vec::new();
    let mut usage: Option<TokenUsage> = None;
    let mut stop_reason = "end_turn".to_string();

    loop {
        tokio::select! {
            _ = cancel_rx.recv() => {
                let _ = child.kill().await;
                stop_reason = "cancelled".to_string();
                break;
            }
            line_res = lines.next_line() => {
                let Some(line) = line_res? else {
                    break;
                };
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                emit_event(AgentStreamEvent::ProtocolFrame {
                    thread_id: thread.id.clone(),
                    direction: "recv".to_string(),
                    driver: "stream_json".to_string(),
                    payload: trimmed.chars().take(2000).collect(),
                    timestamp: SqliteStore::now_ms(),
                });

                if let Ok(obj) = serde_json::from_str::<Value>(trimmed) {
                    let ev = obj.get("event")
                        .or_else(|| obj.get("type"))
                        .and_then(|v| v.as_str())
                        .unwrap_or_default();

                    match ev {
                        "init" => {
                            if let Some(cid) = obj.get("conversation_id")
                                .or_else(|| obj.get("session_id"))
                                .or_else(|| obj.get("init").and_then(|i| i.get("conversation_id")))
                                .and_then(|v| v.as_str())
                            {
                                session_id = cid.to_string();
                                emit_event(AgentStreamEvent::SessionInitialized {
                                    thread_id: thread.id.clone(),
                                    driver_kind: "stream_json".to_string(),
                                    session_id: session_id.clone(),
                                });
                            }
                        }
                        "step_update" => {
                            let step = obj.get("step_update").unwrap_or(&obj);
                            if let Some(td) = step.get("thought_delta")
                                .or_else(|| step.get("thinking_delta"))
                                .and_then(|v| v.as_str())
                            {
                                if !td.is_empty() {
                                    full_thoughts.push_str(td);
                                    emit_event(AgentStreamEvent::ThoughtDelta {
                                        thread_id: thread.id.clone(),
                                        message_id: assistant_message_id.to_string(),
                                        delta: td.to_string(),
                                    });
                                }
                            }
                            if let Some(delta) = step.get("text_delta")
                                .or_else(|| step.get("delta"))
                                .and_then(|v| v.as_str())
                            {
                                if !delta.is_empty() {
                                    full_text.push_str(delta);
                                    emit_event(AgentStreamEvent::TextDelta {
                                        thread_id: thread.id.clone(),
                                        message_id: assistant_message_id.to_string(),
                                        delta: delta.to_string(),
                                    });
                                }
                            }
                            if let Some(tc_val) = step.get("tool_call") {
                                let raw_name = tc_val.get("name")
                                    .or_else(|| tc_val.get("title"))
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("tool_call");
                                let input_json = tc_val.get("args").or_else(|| tc_val.get("input")).cloned();
                                let is_sub = raw_name.contains("subagent")
                                    || raw_name == "swarm"
                                    || input_json.as_ref().is_some_and(|i| i.get("TypeName").is_some() || i.get("Role").is_some());
                                let title = if is_sub {
                                    let rl = input_json.as_ref()
                                        .and_then(|i| i.get("Role").or_else(|| i.get("name")))
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(raw_name);
                                    format!("Subagent • {rl}")
                                } else {
                                    raw_name.to_string()
                                };
                                let tc = ToolCallRecord {
                                    id: SqliteStore::new_id(),
                                    message_id: assistant_message_id.to_string(),
                                    thread_id: thread.id.clone(),
                                    external_call_id: tc_val.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()),
                                    kind: if is_sub { "subagent".to_string() } else { "other".to_string() },
                                    title,
                                    status: "completed".to_string(),
                                    input_json,
                                    output_text: tc_val.get("output").and_then(|v| v.as_str()).map(|s| s.to_string()),
                                    diff_preview: None,
                                    exit_code: None,
                                    started_at: SqliteStore::now_ms(),
                                    finished_at: Some(SqliteStore::now_ms()),
                                };
                                tool_calls.push(tc.clone());
                                emit_event(AgentStreamEvent::ToolCallUpsert {
                                    thread_id: thread.id.clone(),
                                    message_id: assistant_message_id.to_string(),
                                    tool_call: tc,
                                });
                            }
                        }
                        "result" => {
                            let res_obj = obj.get("result").unwrap_or(&obj);
                            if full_text.is_empty() {
                                if let Some(txt) = res_obj.get("text")
                                    .or_else(|| res_obj.get("response"))
                                    .and_then(|v| v.as_str())
                                {
                                    full_text.push_str(txt);
                                    emit_event(AgentStreamEvent::TextDelta {
                                        thread_id: thread.id.clone(),
                                        message_id: assistant_message_id.to_string(),
                                        delta: txt.to_string(),
                                    });
                                }
                            }
                            if let Some(u) = res_obj.get("usage") {
                                usage = serde_json::from_value(u.clone()).ok();
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let status = child.wait().await?;
    let stderr_out = stderr_handle.await.unwrap_or_default();
    if !status.success() && stop_reason != "cancelled" && full_text.is_empty() {
        anyhow::bail!(
            "`agy` 进程非正常退出 ({}): {}",
            status,
            if stderr_out.is_empty() {
                "请检查 `agy` 登录状态或网络连接"
            } else {
                &stderr_out
            }
        );
    }

    Ok(AcpTurnOutcome {
        session_id,
        full_text,
        full_thoughts,
        plan_steps,
        tool_calls,
        stop_reason,
        usage,
    })
}
