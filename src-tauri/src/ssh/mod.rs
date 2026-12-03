use crate::agent::acp_driver::AcpTurnOutcome;
use crate::agent::protocol::{AgentStreamEvent, PromptAttachment};
use crate::platform::get_hydrated_path;
use crate::storage::models::{PlanStep, SshHostRecord, Thread, TokenUsage, ToolCallRecord};
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshProbeResultDto {
    pub reachable: bool,
    pub system_info: Option<String>,
    pub remote_agy_path: Option<String>,
    pub remote_agy_version: Option<String>,
    pub workdir_resolved: Option<String>,
    pub install_command: String,
    pub message: String,
}

pub fn expand_tilde(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed == "~" {
        return dirs::home_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| trimmed.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().to_string();
        }
    }
    trimmed.to_string()
}

pub fn shell_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn build_workdir_cd_expr(workdir: &str) -> String {
    let w = workdir.trim();
    if w.is_empty() || w == "~" {
        "cd \"$HOME\"".to_string()
    } else if let Some(rest) = w.strip_prefix("~/") {
        format!("cd \"$HOME\"/{}", shell_single_quote(rest))
    } else {
        format!("cd {}", shell_single_quote(w))
    }
}

pub fn build_ssh_base_args(host: &SshHostRecord, batch_mode: bool) -> Vec<String> {
    let mut args = Vec::new();
    if host.port != 0 && host.port != 22 {
        args.push("-p".to_string());
        args.push(host.port.to_string());
    }
    if batch_mode {
        args.extend([
            "-o".to_string(),
            "BatchMode=yes".to_string(),
            "-o".to_string(),
            "ConnectTimeout=7".to_string(),
            "-o".to_string(),
            "StrictHostKeyChecking=accept-new".to_string(),
        ]);
    } else {
        args.extend([
            "-o".to_string(),
            "ServerAliveInterval=30".to_string(),
            "-o".to_string(),
            "ServerAliveCountMax=3".to_string(),
            "-o".to_string(),
            "StrictHostKeyChecking=accept-new".to_string(),
        ]);
    }

    if let Some(id_file) = host
        .identity_file
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        args.push("-i".to_string());
        args.push(expand_tilde(id_file));
    }

    if let Some(extra) = host
        .extra_args
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        for tok in extra.split_whitespace() {
            args.push(tok.to_string());
        }
    }

    let target = match host
        .username
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        Some(user) => format!("{user}@{}", host.host.trim()),
        None => host.host.trim().to_string(),
    };
    args.push(target);
    args
}

pub const REMOTE_UNIX_AGY_INSTALL_CMD: &str =
    "curl -fsSL https://antigravity.google/cli/install.sh | bash && export PATH=\"$HOME/.local/bin:$PATH\" && agy --version";

/// Probes SSH connectivity (non-interactive BatchMode), OS info, `agy` binary + version, and workdir existence.
pub async fn probe_ssh_connection(host: &SshHostRecord) -> Result<SshProbeResultDto> {
    let mut args = build_ssh_base_args(host, true);
    let cd_expr = build_workdir_cd_expr(&host.remote_workdir);
    let remote_script = format!(
        "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
         uname -srm 2>/dev/null || echo unknown; \
         echo '__ZG_SEP__'; \
         command -v agy 2>/dev/null || true; \
         echo '__ZG_SEP__'; \
         agy --version 2>/dev/null || true; \
         echo '__ZG_SEP__'; \
         ({cd_expr} 2>/dev/null && pwd) || echo '__MISSING__'"
    );
    args.push(remote_script);

    let out = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        Command::new("ssh")
            .args(&args)
            .env("PATH", get_hydrated_path())
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("SSH 连接探测超时 (10s)，请检查主机地址、端口或防火墙"))??;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let hint = if stderr.to_lowercase().contains("permission denied") {
            "（当前未配置免密公钥或需要输入密码；可直接点击「终端安装/登录 agy」或「打开 SSH 终端」输入密码操作）"
        } else {
            ""
        };
        return Ok(SshProbeResultDto {
            reachable: false,
            system_info: None,
            remote_agy_path: None,
            remote_agy_version: None,
            workdir_resolved: None,
            install_command: REMOTE_UNIX_AGY_INSTALL_CMD.to_string(),
            message: format!("SSH 免密探测未通过: {stderr}{hint}"),
        });
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let sections: Vec<&str> = stdout.split("__ZG_SEP__").collect();
    let sys = sections
        .first()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let agy = sections
        .get(1)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let agy_ver = sections
        .get(2)
        .and_then(|s| s.lines().next())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let wdir_raw = sections.get(3).map(|s| s.trim()).unwrap_or("");
    let wdir = if wdir_raw.is_empty() || wdir_raw == "__MISSING__" {
        None
    } else {
        Some(wdir_raw.to_string())
    };

    let msg = match (&agy, &wdir) {
        (Some(a), Some(w)) => format!(
            "SSH 免密连接正常 • 远端 agy {} ({a}) • 目录: {w}",
            agy_ver.as_deref().unwrap_or("")
        ),
        (None, Some(w)) => format!(
            "SSH 连接正常（目录 {w}），但目标开发机尚未安装 `agy` CLI — 请点击下方「一键在远端安装 agy」"
        ),
        (Some(a), None) => format!("SSH 连接正常（远端 agy: {a}），目标目录将在首次会话时自动创建"),
        (None, None) => "SSH 连接正常，但目标开发机尚未安装 `agy` CLI — 请点击下方「一键在远端安装 agy」".to_string(),
    };

    Ok(SshProbeResultDto {
        reachable: true,
        system_info: sys,
        remote_agy_path: agy,
        remote_agy_version: agy_ver,
        workdir_resolved: wdir,
        install_command: REMOTE_UNIX_AGY_INSTALL_CMD.to_string(),
        message: msg,
    })
}

/// Non-interactive remote `agy` installation or update over SSH (for key-authenticated hosts).
pub async fn manage_remote_agy_cli(host: &SshHostRecord, action: &str) -> Result<SshProbeResultDto> {
    let mut args = build_ssh_base_args(host, true);
    let script = match action {
        "update" => {
            "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
             if command -v agy >/dev/null 2>&1; then agy update; else curl -fsSL https://antigravity.google/cli/install.sh | bash; fi"
        }
        _ => {
            "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
             curl -fsSL https://antigravity.google/cli/install.sh | bash && \
             (\"$HOME/.local/bin/agy\" install --skip-aliases 2>/dev/null || true)"
        }
    };
    args.push(script.to_string());

    let out = tokio::time::timeout(
        std::time::Duration::from_secs(120),
        Command::new("ssh")
            .args(&args)
            .env("PATH", get_hydrated_path())
            .stdin(Stdio::null())
            .output(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("远端安装/更新 `agy` 超时 (120s)，可改用「终端安装 agy」查看实时进度"))??;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        anyhow::bail!(
            "远端执行 `agy` 安装/更新失败（若需输入 SSH 密码或 sudo 权限，请使用交互式终端安装）：{} {}",
            stderr,
            stdout
        );
    }

    probe_ssh_connection(host).await
}

/// Executes an Agent turn remotely over SSH (`agy -p ... --output-format stream-json`) inside `host.remote_workdir`.
pub async fn run_ssh_agent_turn<F>(
    host: &SshHostRecord,
    thread: &Thread,
    assistant_message_id: &str,
    prompt_text: &str,
    attachments: &[PromptAttachment],
    mut cancel_rx: mpsc::Receiver<()>,
    emit_event: F,
) -> Result<AcpTurnOutcome>
where
    F: Fn(AgentStreamEvent) + Send + Sync + 'static,
{
    let mut full_prompt = String::new();
    for att in attachments {
        let mut header = format!("[Context: {}]", att.label);
        if let Some(p) = &att.path {
            header.push_str(&format!(" ({p})"));
        }
        if let Some(body) = att.content.as_deref().filter(|s| !s.is_empty()) {
            full_prompt.push_str(&format!(
                "{header}\n```\n{}\n```\n\n",
                body.chars().take(24_000).collect::<String>()
            ));
        }
    }
    full_prompt.push_str(prompt_text);

    let mut remote_agy_args = vec![
        "agy".to_string(),
        "-p".to_string(),
        shell_single_quote(&full_prompt),
        "--output-format".to_string(),
        "stream-json".to_string(),
    ];

    if let Some(sid) = thread
        .external_session_id
        .as_deref()
        .filter(|s| !s.is_empty())
    {
        remote_agy_args.push("--conversation".to_string());
        remote_agy_args.push(shell_single_quote(sid));
    }
    if thread.sandbox_enabled {
        remote_agy_args.push("--sandbox".to_string());
    }
    if !thread.agent_mode.is_empty() {
        let cli_mode = match thread.agent_mode.as_str() {
            "accept-edits" => "accept-edits",
            "plan" => "plan",
            _ => "auto",
        };
        remote_agy_args.push("--mode".to_string());
        remote_agy_args.push(cli_mode.to_string());
    }
    if let Some(m) = crate::agent::control_plane::resolve_exact_agy_model_id(
        thread.model.as_deref(),
        thread.effort.as_deref(),
    ) {
        remote_agy_args.push("--model".to_string());
        remote_agy_args.push(shell_single_quote(&m));
    }

    let cd_expr = build_workdir_cd_expr(&host.remote_workdir);
    let remote_cmd = format!(
        "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
         if ! command -v agy >/dev/null 2>&1; then echo '__ZEROG_REMOTE_AGY_MISSING__' >&2; exit 127; fi; \
         mkdir -p {} 2>/dev/null || true; \
         {cd_expr} && {}",
        if host.remote_workdir.starts_with("~/") || host.remote_workdir == "~" {
            format!(
                "\"$HOME/{}\"",
                host.remote_workdir.trim_start_matches("~/").trim_start_matches('~')
            )
        } else {
            shell_single_quote(&host.remote_workdir)
        },
        remote_agy_args.join(" ")
    );

    let mut ssh_args = build_ssh_base_args(host, true);
    ssh_args.push(remote_cmd);

    let mut child = Command::new("ssh")
        .args(&ssh_args)
        .env("PATH", get_hydrated_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .with_context(|| format!("启动远程 SSH 会话失败 ({})", host.host))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| anyhow::anyhow!("无法读取 SSH stdout"))?;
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
    let mut session_id = thread.external_session_id.clone().unwrap_or_default();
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
                    driver: "ssh_stream_json".to_string(),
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
                                let tc = ToolCallRecord {
                                    id: SqliteStore::new_id(),
                                    message_id: assistant_message_id.to_string(),
                                    thread_id: thread.id.clone(),
                                    external_call_id: tc_val.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()),
                                    kind: "other".to_string(),
                                    title: format!("[SSH] {raw_name}"),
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
        if stderr_out.contains("__ZEROG_REMOTE_AGY_MISSING__") {
            anyhow::bail!(
                "目标远程开发机 ({}) 尚未安装 `agy` (Antigravity CLI)。请点击顶部「在远端安装 agy」按钮一键安装并完成登录授权后再发起对话。",
                host.label
            );
        }
        anyhow::bail!(
            "远程 SSH Agent 执行退出 ({})：{}",
            status,
            if stderr_out.is_empty() {
                "请确认远端服务器已配置 SSH 免密公钥，且远端已安装并登录 `agy` CLI（可点击「打开 SSH 终端」检查）"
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_ssh_args_and_escapes_workdir() {
        let host = SshHostRecord {
            id: "h1".into(),
            label: "GPU Box".into(),
            host: "10.0.0.8".into(),
            port: 2222,
            username: Some("ubuntu".into()),
            identity_file: Some("~/.ssh/id_ed25519".into()),
            remote_workdir: "~/projects/my app".into(),
            extra_args: Some("-J bastion".into()),
            last_connected_at: None,
            created_at: 0,
            updated_at: 0,
        };
        let args = build_ssh_base_args(&host, true);
        assert!(args.contains(&"-p".to_string()));
        assert!(args.contains(&"2222".to_string()));
        assert!(args.contains(&"-J".to_string()));
        assert_eq!(args.last().unwrap(), "ubuntu@10.0.0.8");
        assert_eq!(
            build_workdir_cd_expr(&host.remote_workdir),
            "cd \"$HOME\"/'projects/my app'"
        );
    }
}
