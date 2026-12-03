use crate::platform::{default_shell, get_hydrated_path};
use crate::ssh::{build_ssh_base_args, build_workdir_cd_expr};
use crate::storage::models::SshHostRecord;
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter};

struct PtyInstance {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PtySessionInfo {
    pub pty_id: String,
    pub thread_id: String,
    pub title: String,
    pub cwd: String,
    pub shell: String,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtyInstance>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn spawn_session(
        &self,
        app: AppHandle,
        thread_id: &str,
        cwd: &str,
        shell_override: Option<&str>,
        cols: u16,
        rows: u16,
        on_data: Channel<String>,
    ) -> Result<PtySessionInfo> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(10),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("创建系统 PTY 失败")?;

        let shell = shell_override
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(default_shell);

        let mut cmd = CommandBuilder::new(&shell);
        if Path::new(cwd).is_dir() {
            cmd.cwd(cwd);
        }
        cmd.env("PATH", get_hydrated_path());
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("ZEROG_THREAD_ID", thread_id);

        let child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("启动终端 Shell `{shell}` 失败"))?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        let pty_id = SqliteStore::new_id();

        let title = Path::new(&shell)
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| shell.clone());

        self.sessions.lock().unwrap().insert(
            pty_id.clone(),
            PtyInstance {
                master: pair.master,
                writer,
                child,
            },
        );

        let pty_id_reader = pty_id.clone();
        let sessions_ref = self.sessions.clone();

        // Dedicated OS reader thread with UTF-8 multi-byte boundary carry-over protection
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut carry = Vec::<u8>::new();

            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        carry.extend_from_slice(&buf[..n]);
                        match std::str::from_utf8(&carry) {
                            Ok(valid) => {
                                let _ = on_data.send(valid.to_string());
                                carry.clear();
                            }
                            Err(err) => {
                                let valid_up_to = err.valid_up_to();
                                if valid_up_to > 0 {
                                    let valid_str =
                                        String::from_utf8_lossy(&carry[..valid_up_to]).to_string();
                                    let _ = on_data.send(valid_str);
                                    carry.drain(..valid_up_to);
                                }
                                if err.error_len().is_some() {
                                    // Malformed byte sequence: flush lossily
                                    let s = String::from_utf8_lossy(&carry).to_string();
                                    let _ = on_data.send(s);
                                    carry.clear();
                                }
                            }
                        }
                    }
                    Err(_) => break,
                }
            }

            sessions_ref.lock().unwrap().remove(&pty_id_reader);
            let _ = app.emit(
                "pty:exited",
                serde_json::json!({ "ptyId": pty_id_reader }),
            );
        });

        Ok(PtySessionInfo {
            pty_id,
            thread_id: thread_id.to_string(),
            title,
            cwd: cwd.to_string(),
            shell,
        })
    }

    pub fn spawn_ssh_session(
        &self,
        app: AppHandle,
        thread_id: &str,
        host: &SshHostRecord,
        initial_command: Option<&str>,
        cols: u16,
        rows: u16,
        on_data: Channel<String>,
    ) -> Result<PtySessionInfo> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(10),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .context("创建系统 PTY 失败")?;

        let mut cmd = CommandBuilder::new("ssh");
        cmd.arg("-t");
        for arg in build_ssh_base_args(host, false) {
            cmd.arg(arg);
        }
        let cd_expr = build_workdir_cd_expr(&host.remote_workdir);
        let remote_entry = match initial_command.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            Some(init_cmd) => format!(
                "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
                 mkdir -p {} 2>/dev/null || true; \
                 {cd_expr} 2>/dev/null || true; \
                 {init_cmd}; \
                 exec ${{SHELL:-/bin/bash}} -l",
                if host.remote_workdir.starts_with("~/") || host.remote_workdir == "~" {
                    format!(
                        "\"$HOME/{}\"",
                        host.remote_workdir.trim_start_matches("~/").trim_start_matches('~')
                    )
                } else {
                    crate::ssh::shell_single_quote(&host.remote_workdir)
                }
            ),
            None => format!(
                "export PATH=\"$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH\"; \
                 {cd_expr} 2>/dev/null || true; \
                 exec ${{SHELL:-/bin/bash}} -l"
            ),
        };
        cmd.arg(remote_entry);
        cmd.env("PATH", get_hydrated_path());
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        let child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("启动 SSH 终端连接 `{}` 失败", host.host))?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        let pty_id = SqliteStore::new_id();
        let title = format!("SSH:{}", host.label);
        let sessions_ref = self.sessions.clone();

        self.sessions.lock().unwrap().insert(
            pty_id.clone(),
            PtyInstance {
                master: pair.master,
                writer,
                child,
            },
        );

        let pty_id_reader = pty_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut carry = Vec::<u8>::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        carry.extend_from_slice(&buf[..n]);
                        match std::str::from_utf8(&carry) {
                            Ok(valid) => {
                                let _ = on_data.send(valid.to_string());
                                carry.clear();
                            }
                            Err(err) => {
                                let valid_up_to = err.valid_up_to();
                                if valid_up_to > 0 {
                                    let valid_str =
                                        String::from_utf8_lossy(&carry[..valid_up_to]).to_string();
                                    let _ = on_data.send(valid_str);
                                    carry.drain(..valid_up_to);
                                }
                                if err.error_len().is_some() {
                                    let s = String::from_utf8_lossy(&carry).to_string();
                                    let _ = on_data.send(s);
                                    carry.clear();
                                }
                            }
                        }
                    }
                    Err(_) => break,
                }
            }
            sessions_ref.lock().unwrap().remove(&pty_id_reader);
            let _ = app.emit(
                "pty:exited",
                serde_json::json!({ "ptyId": pty_id_reader }),
            );
        });

        Ok(PtySessionInfo {
            pty_id,
            thread_id: thread_id.to_string(),
            title,
            cwd: format!("ssh://{}:{}", host.host, host.remote_workdir),
            shell: "ssh".to_string(),
        })
    }

    pub fn write(&self, pty_id: &str, data: &str) -> Result<()> {
        let mut guard = self.sessions.lock().unwrap();
        if let Some(inst) = guard.get_mut(pty_id) {
            inst.writer.write_all(data.as_bytes())?;
            inst.writer.flush()?;
        }
        Ok(())
    }

    pub fn resize(&self, pty_id: &str, cols: u16, rows: u16) -> Result<()> {
        let guard = self.sessions.lock().unwrap();
        if let Some(inst) = guard.get(pty_id) {
            inst.master.resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })?;
        }
        Ok(())
    }

    pub fn kill(&self, pty_id: &str) -> Result<()> {
        let removed = self.sessions.lock().unwrap().remove(pty_id);
        if let Some(mut inst) = removed {
            let _ = inst.child.kill();
        }
        Ok(())
    }
}
