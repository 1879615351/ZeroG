//! Google account login / logout / switching for Antigravity CLI.
//!
//! Everything here goes through the **official ACP auth surface** of `agy acp --stdio`
//! (verified against agy 1.5.20):
//! - `initialize` advertises `authMethods` (`oauth-personal`, `oauth-business`, …) and
//!   `agentCapabilities.auth.logout`.
//! - `authenticate { methodId }` runs agy's own browser OAuth loopback flow.
//! - `logout {}` clears agy's active credential.
//! - `session/list` fails with `-32000 Authentication required` when not logged in, which we use
//!   as a cheap, side-effect free auth probe.
//!
//! ZeroG never reads, copies or stores OAuth tokens. The local account roster below only keeps
//! user-facing metadata (label, email hint, preferred login method, timestamps).
//!
//! NOTE: agy keeps a single active Google credential per OS user (we verified that
//! `--app-data-dir` does NOT isolate the login), so "switching" = official `logout` + `authenticate`
//! where the user picks the target account in Google's account chooser.

use crate::platform::{find_executable, get_hydrated_path};
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

pub const GOOGLE_LOGIN_METHODS: &[&str] = &["oauth-personal", "oauth-business"];
const AUTH_REQUIRED_CODE: i64 = -32000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuthMethodDto {
    pub id: String,
    pub name: String,
    pub description: String,
    /// Whether ZeroG can drive this method from the GUI (Google OAuth methods only).
    pub supported_in_app: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AccountProfileDto {
    pub id: String,
    pub label: String,
    pub email_hint: Option<String>,
    /// `oauth-personal` | `oauth-business`
    pub method_id: String,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AccountRosterFile {
    #[serde(default)]
    pub accounts: Vec<AccountProfileDto>,
    #[serde(default)]
    pub active_account_id: Option<String>,
    #[serde(default)]
    pub last_method_id: Option<String>,
    #[serde(default)]
    pub last_tier: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthStatusDto {
    /// `authenticated` | `unauthenticated` | `unknown`
    pub state: String,
    pub authenticated: bool,
    pub detail: Option<String>,
    pub agent_version: Option<String>,
    pub supports_logout: bool,
    pub auth_methods: Vec<AuthMethodDto>,
    pub accounts: Vec<AccountProfileDto>,
    pub active_account_id: Option<String>,
    pub last_method_id: Option<String>,
    pub tier: Option<String>,
    pub checked_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Account roster (metadata only, never secrets)
// ---------------------------------------------------------------------------

#[derive(Clone)]
pub struct AccountRoster {
    path: PathBuf,
    lock: Arc<std::sync::Mutex<()>>,
}

impl AccountRoster {
    pub fn new(app_data_dir: &Path) -> Self {
        Self {
            path: app_data_dir.join("accounts.json"),
            lock: Arc::new(std::sync::Mutex::new(())),
        }
    }

    pub fn load(&self) -> AccountRosterFile {
        let _g = self.lock.lock().unwrap();
        self.load_unlocked()
    }

    fn load_unlocked(&self) -> AccountRosterFile {
        std::fs::read_to_string(&self.path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save_unlocked(&self, data: &AccountRosterFile) -> Result<()> {
        if let Some(p) = self.path.parent() {
            std::fs::create_dir_all(p)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(data)?)?;
        std::fs::rename(&tmp, &self.path)?;
        Ok(())
    }

    fn mutate<T>(&self, f: impl FnOnce(&mut AccountRosterFile) -> Result<T>) -> Result<T> {
        let _g = self.lock.lock().unwrap();
        let mut data = self.load_unlocked();
        let out = f(&mut data)?;
        self.save_unlocked(&data)?;
        Ok(out)
    }

    pub fn upsert(
        &self,
        id: Option<&str>,
        label: &str,
        email_hint: Option<&str>,
        method_id: &str,
    ) -> Result<AccountProfileDto> {
        let label = label.trim();
        if label.is_empty() {
            anyhow::bail!("账号名称不能为空");
        }
        if !GOOGLE_LOGIN_METHODS.contains(&method_id) {
            anyhow::bail!("不支持的登录方式: {method_id}");
        }
        let email = email_hint
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        self.mutate(|data| {
            if let Some(existing) = id.and_then(|i| data.accounts.iter_mut().find(|a| a.id == i)) {
                existing.label = label.to_string();
                existing.email_hint = email.clone();
                existing.method_id = method_id.to_string();
                return Ok(existing.clone());
            }
            let item = AccountProfileDto {
                id: SqliteStore::new_id(),
                label: label.to_string(),
                email_hint: email.clone(),
                method_id: method_id.to_string(),
                created_at: SqliteStore::now_ms(),
                last_used_at: None,
            };
            data.accounts.push(item.clone());
            Ok(item)
        })
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        self.mutate(|data| {
            data.accounts.retain(|a| a.id != id);
            if data.active_account_id.as_deref() == Some(id) {
                data.active_account_id = None;
            }
            Ok(())
        })
    }

    pub fn mark_logged_in(
        &self,
        account_id: Option<&str>,
        method_id: &str,
        tier: Option<String>,
    ) -> Result<()> {
        self.mutate(|data| {
            data.last_method_id = Some(method_id.to_string());
            if tier.is_some() {
                data.last_tier = tier;
            }
            data.active_account_id = None;
            if let Some(acc) = account_id.and_then(|i| data.accounts.iter_mut().find(|a| a.id == i)) {
                acc.last_used_at = Some(SqliteStore::now_ms());
                acc.method_id = method_id.to_string();
                data.active_account_id = Some(acc.id.clone());
            }
            Ok(())
        })
    }

    pub fn mark_logged_out(&self) -> Result<()> {
        self.mutate(|data| {
            data.active_account_id = None;
            data.last_tier = None;
            Ok(())
        })
    }
}

// ---------------------------------------------------------------------------
// Minimal ACP JSON-RPC client used for auth operations
// ---------------------------------------------------------------------------

pub struct MiniAcpClient {
    child: Child,
    stdin: ChildStdin,
    lines: Lines<BufReader<ChildStdout>>,
    next_id: u64,
    stderr_tail: Arc<Mutex<Vec<String>>>,
}

pub fn resolve_agy_bin(custom_bin: Option<&str>) -> Result<PathBuf> {
    custom_bin
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| find_executable("agy"))
        .ok_or_else(|| anyhow::anyhow!("未找到 `agy` 可执行文件，请先安装 Antigravity CLI 或在设置中指定路径"))
}

impl MiniAcpClient {
    pub async fn spawn(custom_bin: Option<&str>) -> Result<Self> {
        let bin = resolve_agy_bin(custom_bin)?;
        let cwd = dirs::home_dir().unwrap_or_else(std::env::temp_dir);
        let mut child = Command::new(&bin)
            .arg("acp")
            .arg("--stdio")
            .current_dir(cwd)
            .env("PATH", get_hydrated_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .with_context(|| format!("启动 `{} acp --stdio` 失败", bin.display()))?;

        let stdin = child.stdin.take().context("无法打开 agy acp stdin")?;
        let stdout = child.stdout.take().context("无法打开 agy acp stdout")?;
        let stderr_tail = Arc::new(Mutex::new(Vec::<String>::new()));
        if let Some(err) = child.stderr.take() {
            let tail = stderr_tail.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut g = tail.lock().await;
                    g.push(line);
                    if g.len() > 30 {
                        g.remove(0);
                    }
                }
            });
        }
        Ok(Self {
            child,
            stdin,
            lines: BufReader::new(stdout).lines(),
            next_id: 1,
            stderr_tail,
        })
    }

    /// Sends a request and waits for its response; ignores notifications and politely rejects
    /// any agent→client requests (none are expected during auth).
    pub async fn call(&mut self, method: &str, params: Value) -> Result<std::result::Result<Value, RpcError>> {
        let id = self.next_id;
        self.next_id += 1;
        let req = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        self.stdin
            .write_all(format!("{}\n", serde_json::to_string(&req)?).as_bytes())
            .await?;
        self.stdin.flush().await?;

        loop {
            let Some(line) = self.lines.next_line().await? else {
                let tail = self.stderr_tail.lock().await.join("\n");
                anyhow::bail!(
                    "`agy acp` 在响应 `{method}` 前退出{}",
                    if tail.is_empty() { String::new() } else { format!("：\n{tail}") }
                );
            };
            let Ok(frame) = serde_json::from_str::<Value>(line.trim()) else {
                continue;
            };
            let has_method = frame.get("method").is_some();
            match (has_method, frame.get("id")) {
                (false, Some(fid)) if fid.as_u64() == Some(id) => {
                    if let Some(err) = frame.get("error") {
                        return Ok(Err(RpcError {
                            code: err.get("code").and_then(|v| v.as_i64()).unwrap_or(0),
                            message: err
                                .get("message")
                                .and_then(|v| v.as_str())
                                .unwrap_or("ACP error")
                                .to_string(),
                        }));
                    }
                    return Ok(Ok(frame.get("result").cloned().unwrap_or(Value::Null)));
                }
                (true, Some(req_id)) => {
                    let reply = json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": { "code": -32601, "message": "ZeroG auth client does not handle this request" }
                    });
                    let _ = self
                        .stdin
                        .write_all(format!("{}\n", reply).as_bytes())
                        .await;
                    let _ = self.stdin.flush().await;
                }
                _ => {}
            }
        }
    }

    pub async fn initialize(&mut self) -> Result<Value> {
        let res = tokio::time::timeout(
            std::time::Duration::from_secs(20),
            self.call(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                    "clientInfo": { "name": "zerog", "title": "ZeroG — Antigravity Desktop", "version": env!("CARGO_PKG_VERSION") }
                }),
            ),
        )
        .await
        .map_err(|_| anyhow::anyhow!("`agy acp` 初始化握手超时 (20s)"))??;
        res.map_err(|e| anyhow::anyhow!("ACP initialize 失败: {}", e.message))
    }

    pub async fn shutdown(mut self) {
        let _ = self.child.kill().await;
    }
}

// ---------------------------------------------------------------------------
// Pure parsing helpers (unit tested)
// ---------------------------------------------------------------------------

pub fn parse_auth_methods(init: &Value) -> Vec<AuthMethodDto> {
    init.get("authMethods")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let id = m.get("id").and_then(|v| v.as_str())?.to_string();
                    Some(AuthMethodDto {
                        supported_in_app: GOOGLE_LOGIN_METHODS.contains(&id.as_str()),
                        name: m
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&id)
                            .to_string(),
                        description: m
                            .get("description")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        id,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn supports_logout(init: &Value) -> bool {
    init.get("agentCapabilities")
        .and_then(|c| c.get("auth"))
        .and_then(|a| a.get("logout"))
        .is_some()
}

/// Maps the response of the `session/list` probe to (`state`, `detail`).
pub fn classify_auth_probe(res: &std::result::Result<Value, RpcError>) -> (String, Option<String>) {
    match res {
        Ok(_) => ("authenticated".to_string(), None),
        Err(e) if e.code == AUTH_REQUIRED_CODE || e.message.to_lowercase().contains("authentication required") => {
            ("unauthenticated".to_string(), Some(e.message.clone()))
        }
        Err(e) => ("unknown".to_string(), Some(e.message.clone())),
    }
}

/// Best-effort extraction of a tier display name from an ACP `_meta` payload.
pub fn extract_tier(val: &Value) -> Option<String> {
    fn walk(v: &Value, depth: u8) -> Option<String> {
        if depth > 6 {
            return None;
        }
        match v {
            Value::Object(map) => {
                for key in ["tierDisplayName", "tier_display_name", "TierDisplayName", "tierName", "planName"] {
                    if let Some(s) = map.get(key).and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                        return Some(s.to_string());
                    }
                }
                if let Some(s) = map.get("tier").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                    return Some(s.to_string());
                }
                map.values().find_map(|x| walk(x, depth + 1))
            }
            Value::Array(arr) => arr.iter().find_map(|x| walk(x, depth + 1)),
            _ => None,
        }
    }
    walk(val, 0)
}

// ---------------------------------------------------------------------------
// High level operations
// ---------------------------------------------------------------------------

fn build_status(
    roster: &AccountRoster,
    init: Option<&Value>,
    state: String,
    detail: Option<String>,
) -> AuthStatusDto {
    let file = roster.load();
    let authenticated = state == "authenticated";
    AuthStatusDto {
        authenticated,
        detail,
        agent_version: init
            .and_then(|i| i.get("agentInfo"))
            .and_then(|a| a.get("version"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        supports_logout: init.map(supports_logout).unwrap_or(false),
        auth_methods: init.map(parse_auth_methods).unwrap_or_default(),
        accounts: file.accounts,
        active_account_id: if authenticated { file.active_account_id } else { None },
        last_method_id: file.last_method_id,
        tier: if authenticated { file.last_tier } else { None },
        checked_at: SqliteStore::now_ms(),
        state,
    }
}

/// Probes the current auth state via `initialize` + `session/list`.
pub async fn probe_auth_status(custom_bin: Option<&str>, roster: &AccountRoster) -> AuthStatusDto {
    let mut client = match MiniAcpClient::spawn(custom_bin).await {
        Ok(c) => c,
        Err(e) => return build_status(roster, None, "unknown".into(), Some(e.to_string())),
    };
    let init = match client.initialize().await {
        Ok(v) => v,
        Err(e) => {
            client.shutdown().await;
            return build_status(roster, None, "unknown".into(), Some(e.to_string()));
        }
    };
    let probe = tokio::time::timeout(
        std::time::Duration::from_secs(45),
        client.call("session/list", json!({})),
    )
    .await;
    client.shutdown().await;
    let (state, detail) = match probe {
        Ok(Ok(res)) => classify_auth_probe(&res),
        Ok(Err(e)) => ("unknown".to_string(), Some(e.to_string())),
        Err(_) => ("unknown".to_string(), Some("检测登录状态超时 (45s)".to_string())),
    };
    build_status(roster, Some(&init), state, detail)
}

pub struct LoginRequest {
    pub method_id: String,
    pub account_id: Option<String>,
    /// Call official `logout` first so the user can pick a different Google account.
    pub logout_first: bool,
    pub timeout_secs: u64,
}

/// Runs the official browser OAuth flow (`authenticate`), optionally after `logout`.
/// Resolves when the user finishes in the browser, the timeout elapses, or `cancel_rx` fires.
pub async fn login_with_method(
    custom_bin: Option<&str>,
    roster: &AccountRoster,
    req: LoginRequest,
    cancel_rx: tokio::sync::oneshot::Receiver<()>,
) -> Result<AuthStatusDto> {
    if !GOOGLE_LOGIN_METHODS.contains(&req.method_id.as_str()) {
        anyhow::bail!("ZeroG 仅支持在界面内发起 Google 登录（oauth-personal / oauth-business）");
    }
    let mut client = MiniAcpClient::spawn(custom_bin).await?;
    let init = client.initialize().await?;
    let methods = parse_auth_methods(&init);
    if !methods.is_empty() && !methods.iter().any(|m| m.id == req.method_id) {
        client.shutdown().await;
        anyhow::bail!("当前 agy 版本未提供登录方式 `{}`", req.method_id);
    }

    if req.logout_first && supports_logout(&init) {
        if let Err(e) = client.call("logout", json!({})).await? {
            client.shutdown().await;
            anyhow::bail!("退出当前账号失败: {}", e.message);
        }
        let _ = roster.mark_logged_out();
    }

    let auth_fut = client.call("authenticate", json!({ "methodId": req.method_id }));
    let outcome = tokio::select! {
        r = tokio::time::timeout(std::time::Duration::from_secs(req.timeout_secs), auth_fut) => Some(r),
        _ = cancel_rx => None,
    };

    let result = match outcome {
        None => Err(anyhow::anyhow!("已取消 Google 登录")),
        Some(Err(_)) => Err(anyhow::anyhow!(
            "等待浏览器完成 Google 登录超时 ({}s)，可改用「终端交互式登录」",
            req.timeout_secs
        )),
        Some(Ok(Err(e))) => Err(e),
        Some(Ok(Ok(Err(rpc)))) => {
            let lower = rpc.message.to_lowercase();
            let hint = if lower.contains("browser") {
                "（无法打开系统浏览器，请改用「终端交互式登录」）"
            } else {
                ""
            };
            Err(anyhow::anyhow!("Google 登录失败: {}{hint}", rpc.message))
        }
        Some(Ok(Ok(Ok(val)))) => {
            let tier = extract_tier(&val);
            roster.mark_logged_in(req.account_id.as_deref(), &req.method_id, tier)?;
            Ok(())
        }
    };
    client.shutdown().await;
    result?;
    Ok(build_status(roster, Some(&init), "authenticated".into(), None))
}

/// Official ACP `logout`.
pub async fn logout_current(custom_bin: Option<&str>, roster: &AccountRoster) -> Result<AuthStatusDto> {
    let mut client = MiniAcpClient::spawn(custom_bin).await?;
    let init = client.initialize().await?;
    if !supports_logout(&init) {
        client.shutdown().await;
        anyhow::bail!("当前 agy 版本未声明 ACP logout 能力，请在终端执行 `agy` 后输入 /logout");
    }
    let res = tokio::time::timeout(std::time::Duration::from_secs(30), client.call("logout", json!({})))
        .await
        .map_err(|_| anyhow::anyhow!("退出登录超时"))??;
    client.shutdown().await;
    if let Err(e) = res {
        anyhow::bail!("退出登录失败: {}", e.message);
    }
    roster.mark_logged_out()?;
    Ok(build_status(roster, Some(&init), "unauthenticated".into(), None))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_init() -> Value {
        serde_json::from_str(r#"{"protocolVersion":1,"agentCapabilities":{"loadSession":true,"auth":{"logout":{}}},"agentInfo":{"name":"Antigravity ACP Server","version":"1.5.20"},"authMethods":[{"id":"oauth-personal","name":"Log in with Google","description":"Log in with your Google account"},{"id":"oauth-business","name":"Log in with Gemini Enterprise","description":"Log in with your Gemini Enterprise account"},{"id":"gemini-api-key","name":"Gemini API key","description":"Use an API key with Gemini Developer API"}]}"#).unwrap()
    }

    #[test]
    fn parses_methods_and_logout_capability() {
        let init = sample_init();
        let methods = parse_auth_methods(&init);
        assert_eq!(methods.len(), 3);
        assert!(methods[0].supported_in_app && methods[1].supported_in_app);
        assert!(!methods[2].supported_in_app);
        assert!(supports_logout(&init));
        assert!(!supports_logout(&json!({ "agentCapabilities": {} })));
    }

    #[test]
    fn classifies_probe_results() {
        assert_eq!(classify_auth_probe(&Ok(json!({"sessions": []}))).0, "authenticated");
        let unauth = Err(RpcError { code: -32000, message: "Authentication required".into() });
        assert_eq!(classify_auth_probe(&unauth).0, "unauthenticated");
        let other = Err(RpcError { code: -32603, message: "language server failed".into() });
        assert_eq!(classify_auth_probe(&other).0, "unknown");
    }

    #[test]
    fn extracts_tier_from_meta() {
        let v = json!({ "_meta": { "antigravity": { "tier": { "tierDisplayName": "Google AI Pro" } } } });
        assert_eq!(extract_tier(&v).as_deref(), Some("Google AI Pro"));
        assert_eq!(extract_tier(&json!({})), None);
    }

    #[test]
    fn roster_crud_and_active_tracking() {
        let dir = tempfile::tempdir().unwrap();
        let roster = AccountRoster::new(dir.path());
        let a = roster.upsert(None, "个人 Pro", Some("me@gmail.com"), "oauth-personal").unwrap();
        let b = roster.upsert(None, "公司", None, "oauth-business").unwrap();
        assert!(roster.upsert(None, "  ", None, "oauth-personal").is_err());
        assert!(roster.upsert(None, "x", None, "gemini-api-key").is_err());

        roster.mark_logged_in(Some(&b.id), "oauth-business", Some("Enterprise".into())).unwrap();
        let f = roster.load();
        assert_eq!(f.active_account_id.as_deref(), Some(b.id.as_str()));
        assert_eq!(f.last_tier.as_deref(), Some("Enterprise"));

        let renamed = roster.upsert(Some(&a.id), "个人账号", None, "oauth-personal").unwrap();
        assert_eq!(renamed.id, a.id);
        assert_eq!(roster.load().accounts.len(), 2);

        roster.delete(&b.id).unwrap();
        let f = roster.load();
        assert_eq!(f.accounts.len(), 1);
        assert!(f.active_account_id.is_none());

        roster.mark_logged_out().unwrap();
        assert!(roster.load().last_tier.is_none());
    }
}
