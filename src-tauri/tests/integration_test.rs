use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use tempfile::tempdir;
use tokio::sync::mpsc;

use zerog_lib::agent::acp_driver::{run_acp_turn, PermissionRegistrar};
use zerog_lib::agent::protocol::{AgentStreamEvent, PermissionResolution};
use zerog_lib::git::{create_managed_worktree, handoff_thread_environment};
use zerog_lib::storage::models::Thread;
use zerog_lib::storage::SqliteStore;

fn run_git_cmd(cwd: &Path, args: &[&str]) {
    let status = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_AUTHOR_NAME", "ZeroG Test")
        .env("GIT_AUTHOR_EMAIL", "test@zerog.dev")
        .env("GIT_COMMITTER_NAME", "ZeroG Test")
        .env("GIT_COMMITTER_EMAIL", "test@zerog.dev")
        .status()
        .expect("git failed to spawn");
    assert!(status.success(), "git {:?} failed", args);
}

#[test]
fn test_git_worktree_and_handoff_roundtrip() {
    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("demo-repo");
    let wt_base_dir = tmp.path().join("worktrees");
    fs::create_dir_all(&repo_dir).unwrap();
    fs::create_dir_all(&wt_base_dir).unwrap();

    // Initialize real Git repository
    run_git_cmd(&repo_dir, &["init", "-b", "main"]);
    fs::write(repo_dir.join(".gitignore"), ".env.local\n").unwrap();
    fs::write(repo_dir.join(".worktreeinclude"), ".env.local\n").unwrap();
    fs::write(repo_dir.join(".env.local"), "API_SECRET=42\n").unwrap();
    fs::write(repo_dir.join("lib.rs"), "pub fn answer() -> i32 { 41 }\n").unwrap();
    run_git_cmd(&repo_dir, &["add", "."]);
    run_git_cmd(&repo_dir, &["commit", "-m", "initial commit"]);

    let store = SqliteStore::open(&tmp.path().join("state.db")).unwrap();
    let project = store
        .add_or_get_project("demo-repo", &repo_dir.to_string_lossy(), Some("main"))
        .unwrap();

    // 1. Provision isolated Worktree & verify `.worktreeinclude` copied `.env.local`
    let wt = create_managed_worktree(&store, &wt_base_dir, &project, "fix-answer", Some("main"))
        .unwrap();
    let wt_path = Path::new(&wt.worktree_path);
    assert!(wt_path.join("lib.rs").is_file());
    assert_eq!(
        fs::read_to_string(wt_path.join(".env.local")).unwrap(),
        "API_SECRET=42\n"
    );

    // 2. Create Thread bound to Worktree & modify files inside Worktree
    let now = SqliteStore::now_ms();
    let thread = store
        .create_thread(&Thread {
            id: SqliteStore::new_id(),
            project_id: project.id.clone(),
            title: "Fix answer".to_string(),
            env_type: "worktree".to_string(),
            cwd: wt.worktree_path.clone(),
            worktree_id: Some(wt.id.clone()),
            worktree_branch: Some(wt.branch_name.clone()),
            driver_kind: "acp".to_string(),
            external_session_id: None,
            model: Some("pro".to_string()),
            effort: Some("high".to_string()),
            agent_mode: "auto".to_string(),
            agent_profile: None,
            sandbox_enabled: true,
            follow_up_behavior: "steer".to_string(),
            status: "idle".to_string(),
            has_unread: false,
            is_pinned: false,
            is_archived: false,
            automation_run_id: None,
            last_active_at: now,
            created_at: now,
        })
        .unwrap();

    fs::write(wt_path.join("lib.rs"), "pub fn answer() -> i32 { 42 }\n").unwrap();
    fs::write(wt_path.join("extra.txt"), "created in worktree\n").unwrap();

    // Main checkout should still have 41 before handoff
    assert!(fs::read_to_string(repo_dir.join("lib.rs"))
        .unwrap()
        .contains("41"));

    // 3. Handoff Worktree -> Local
    let handoff =
        handoff_thread_environment(&store, &wt_base_dir, &thread.id, "local", true).unwrap();
    assert!(handoff.success, "conflicts: {:?}", handoff.conflicts);
    assert_eq!(
        fs::read_to_string(repo_dir.join("lib.rs")).unwrap(),
        "pub fn answer() -> i32 { 42 }\n"
    );
    assert_eq!(
        fs::read_to_string(repo_dir.join("extra.txt")).unwrap(),
        "created in worktree\n"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn test_acp_driver_with_mock_agent_server() {
    use std::os::unix::fs::PermissionsExt;

    let tmp = tempdir().unwrap();
    let mock_agy = tmp.path().join("mock-agy.py");

    // Python mock ACP JSON-RPC 2.0 server exercising initialize, session/new,
    // session/prompt, session/request_permission callback, thoughts, plan, tool_call, and text chunks!
    let script = r#"#!/usr/bin/env python3
import sys, json

for raw in sys.stdin:
    line = raw.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    req_id = msg.get("id")

    if method == "initialize":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": 1,
                "agentCapabilities": {"loadSession": True}
            }
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/new":
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"sessionId": "sess_mock_001"}
        }) + "\n")
        sys.stdout.flush()
    elif method in ("session/set_mode", "session/set_model"):
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {}
        }) + "\n")
        sys.stdout.flush()
    elif method == "session/prompt":
        # 1. Emit thought delta
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "sess_mock_001",
                "update": {"sessionUpdate": "agent_thought_chunk", "content": "Inspecting workspace..."}
            }
        }) + "\n")
        # 2. Emit plan
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "sess_mock_001",
                "update": {
                    "sessionUpdate": "plan",
                    "entries": [{"content": "Run cargo check", "status": "done"}]
                }
            }
        }) + "\n")
        # 3. Request interactive permission from client
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "session/request_permission",
            "params": {
                "sessionId": "sess_mock_001",
                "toolCall": {"title": "cargo test", "kind": "shell"},
                "options": [{"optionId": "allow_once", "name": "Allow Once", "kind": "allow_once"}]
            }
        }) + "\n")
        sys.stdout.flush()

        # Read client's permission response
        perm_reply = json.loads(sys.stdin.readline().strip())
        chosen = perm_reply["result"]["outcome"]["optionId"]

        # 4. Stream assistant text response & finish turn
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "sess_mock_001",
                "update": {"sessionUpdate": "agent_message_chunk", "content": f"Approved ({chosen}) and completed!"}
            }
        }) + "\n")
        sys.stdout.write(json.dumps({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "stopReason": "end_turn",
                "usage": {"input_tokens": 120, "output_tokens": 45, "cached_tokens": 0, "duration_ms": 50}
            }
        }) + "\n")
        sys.stdout.flush()
        break
"#;
    fs::write(&mock_agy, script).unwrap();
    let mut perms = fs::metadata(&mock_agy).unwrap().permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&mock_agy, perms).unwrap();

    let now = SqliteStore::now_ms();
    let thread = Thread {
        id: "thread_1".to_string(),
        project_id: "proj_1".to_string(),
        title: "Test ACP".to_string(),
        env_type: "local".to_string(),
        cwd: tmp.path().to_string_lossy().to_string(),
        worktree_id: None,
        worktree_branch: None,
        driver_kind: "acp".to_string(),
        external_session_id: None,
        model: Some("pro".to_string()),
        effort: Some("high".to_string()),
        agent_mode: "auto".to_string(),
        agent_profile: None,
        sandbox_enabled: false,
        follow_up_behavior: "steer".to_string(),
        status: "running".to_string(),
        has_unread: false,
        is_pinned: false,
        is_archived: false,
        automation_run_id: None,
        last_active_at: now,
        created_at: now,
    };

    let (_cancel_tx, cancel_rx) = mpsc::channel(1);
    let events = Arc::new(Mutex::new(Vec::<AgentStreamEvent>::new()));
    let events_cl = events.clone();

    // Auto-approve incoming permission gate
    let register_perm: PermissionRegistrar = Arc::new(|_dto, tx| {
        let _ = tx.send(PermissionResolution {
            decision: "allow_once".to_string(),
            option_id: Some("allow_once".to_string()),
            remember_rule: None,
            feedback: None,
        });
    });

    let outcome = run_acp_turn(
        Some(mock_agy.to_string_lossy().to_string()),
        &thread,
        &[],
        "msg_asst_1",
        "Run tests please",
        &[],
        cancel_rx,
        register_perm,
        move |evt| {
            events_cl.lock().unwrap().push(evt);
        },
    )
    .await
    .unwrap();

    assert_eq!(outcome.session_id, "sess_mock_001");
    assert_eq!(outcome.full_thoughts, "Inspecting workspace...");
    assert_eq!(outcome.full_text, "Approved (allow_once) and completed!");
    assert_eq!(outcome.plan_steps.len(), 1);
    assert_eq!(outcome.stop_reason, "end_turn");
    assert!(events
        .lock()
        .unwrap()
        .iter()
        .any(|e| matches!(e, AgentStreamEvent::PermissionRequested { .. })));
}

#[cfg(unix)]
#[tokio::test]
async fn test_google_auth_flow_with_mock_acp_server() {
    use std::os::unix::fs::PermissionsExt;
    use zerog_lib::agent::auth::{
        login_with_method, logout_current, probe_auth_status, AccountRoster, LoginRequest,
    };

    let tmp = tempdir().unwrap();
    let state_file = tmp.path().join("authed.flag");
    let log_file = tmp.path().join("calls.log");
    let mock_agy = tmp.path().join("mock-agy-auth.py");

    // Mock reproducing agy 1.5.20 auth semantics: `session/list` -> -32000 when logged out,
    // `authenticate` sets the flag, `logout` clears it. Each spawn is a fresh process.
    let script = format!(
        r#"#!/usr/bin/env python3
import sys, json, os
FLAG = {flag:?}
LOG = {log:?}
def reply(i, res=None, err=None):
    m = {{"jsonrpc": "2.0", "id": i}}
    if err: m["error"] = err
    else: m["result"] = res if res is not None else {{}}
    sys.stdout.write(json.dumps(m) + "\n"); sys.stdout.flush()
for raw in sys.stdin:
    if not raw.strip(): continue
    msg = json.loads(raw); method = msg.get("method"); i = msg.get("id")
    with open(LOG, "a") as f: f.write(method + "\n")
    if method == "initialize":
        reply(i, {{"protocolVersion": 1, "agentCapabilities": {{"auth": {{"logout": {{}}}}}},
                  "agentInfo": {{"name": "mock", "version": "9.9.9"}},
                  "authMethods": [{{"id": "oauth-personal", "name": "Log in with Google", "description": ""}},
                                  {{"id": "oauth-business", "name": "Enterprise", "description": ""}}]}})
    elif method == "session/list":
        if os.path.exists(FLAG): reply(i, {{"sessions": []}})
        else: reply(i, err={{"code": -32000, "message": "Authentication required"}})
    elif method == "authenticate":
        sys.stdout.write(json.dumps({{"jsonrpc": "2.0", "method": "session/update", "params": {{}}}}) + "\n")
        open(FLAG, "w").write(msg["params"]["methodId"])
        reply(i, {{"_meta": {{"antigravity": {{"tier": {{"tierDisplayName": "Google AI Pro"}}}}}}}})
    elif method == "logout":
        if os.path.exists(FLAG): os.remove(FLAG)
        reply(i, {{}})
    else:
        reply(i, err={{"code": -32601, "message": "Method not found"}})
"#,
        flag = state_file.to_string_lossy(),
        log = log_file.to_string_lossy()
    );
    fs::write(&mock_agy, script).unwrap();
    let mut perms = fs::metadata(&mock_agy).unwrap().permissions();
    perms.set_mode(0o755);
    fs::set_permissions(&mock_agy, perms).unwrap();
    let bin = mock_agy.to_string_lossy().to_string();

    let roster = AccountRoster::new(tmp.path());
    let work = roster
        .upsert(None, "公司 Workspace", Some("me@corp.com"), "oauth-business")
        .unwrap();

    // 1. Logged out initially
    let st = probe_auth_status(Some(&bin), &roster).await;
    assert_eq!(st.state, "unauthenticated");
    assert_eq!(st.auth_methods.len(), 2);
    assert!(st.supports_logout);
    assert_eq!(st.agent_version.as_deref(), Some("9.9.9"));

    // 2. Switch to saved account => logout + authenticate(oauth-business)
    let (_tx, rx) = tokio::sync::oneshot::channel();
    let st = login_with_method(
        Some(&bin),
        &roster,
        LoginRequest {
            method_id: "oauth-business".into(),
            account_id: Some(work.id.clone()),
            logout_first: true,
            timeout_secs: 30,
        },
        rx,
    )
    .await
    .unwrap();
    assert!(st.authenticated);
    assert_eq!(st.active_account_id.as_deref(), Some(work.id.as_str()));
    assert_eq!(st.tier.as_deref(), Some("Google AI Pro"));
    assert_eq!(fs::read_to_string(&state_file).unwrap(), "oauth-business");
    let calls = fs::read_to_string(&log_file).unwrap();
    assert!(calls.contains("logout\nauthenticate"), "calls: {calls}");

    let st = probe_auth_status(Some(&bin), &roster).await;
    assert_eq!(st.state, "authenticated");
    assert_eq!(st.active_account_id.as_deref(), Some(work.id.as_str()));

    // 3. Unsupported method rejected without touching agy
    let (_tx2, rx2) = tokio::sync::oneshot::channel();
    assert!(login_with_method(
        Some(&bin),
        &roster,
        LoginRequest { method_id: "gemini-api-key".into(), account_id: None, logout_first: false, timeout_secs: 30 },
        rx2,
    )
    .await
    .is_err());

    // 4. Logout
    let st = logout_current(Some(&bin), &roster).await.unwrap();
    assert!(!st.authenticated);
    assert!(st.active_account_id.is_none());
    assert_eq!(probe_auth_status(Some(&bin), &roster).await.state, "unauthenticated");
}
