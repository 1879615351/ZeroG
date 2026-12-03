use crate::agent::auth::{
    login_with_method, logout_current, probe_auth_status, AccountProfileDto, AuthStatusDto,
    LoginRequest,
};
use crate::agent::control_plane::{
    inspect_subagents_for_thread, manage_mcp_via_cli, query_models_and_agents,
    query_quota_summary, read_subagent_transcript_preview, run_agy_subcommand,
    validate_plugin_via_cli, ModelsAndAgentsCatalog, QuotaSummaryDto, SubagentRunItem,
};
use crate::agent::protocol::{
    AgentStreamEvent, PendingPermissionDto, PermissionResolution, PromptAttachment,
    QueuedPromptItem,
};
use crate::config::{
    global_config_dir, load_cli_settings, load_memory_snapshot, save_cli_settings_patch,
    save_global_memory, save_project_shared_memory, save_skill_markdown, scan_customizations,
    set_plugin_enabled_in_config, CliSettingsDto, CustomizationsSnapshot, MemorySnapshotDto,
};
use crate::git::{
    commit_changes as git_commit, compute_diffs, create_managed_worktree, create_pull_request,
    detect_default_branch, get_file_commit_diff as git_commit_file_diff, get_repo_status,
    handoff_thread_environment, inspect_referenced_file as git_inspect_ref_file,
    list_repo_dir_entries, list_workspace_files as walk_files, push_current_branch,
    read_repo_file_detail, read_workspace_file as git_read_file, remove_managed_worktree,
    revert_files as git_revert, stage_files as git_stage, unstage_files as git_unstage,
    write_workspace_file as git_write_file, FileDiffDto, GitRepoStatus, HandoffResultDto,
    ReferencedFileSnapshotDto, RepoFileDetailDto, RepoTreeEntryDto,
};
use crate::platform::{
    canonicalize_safe, check_agy_cli_update_status, detect_cli_environment as probe_env,
    normalize_path, open_in_external_editor as launch_editor, AgyUpdateStatusDto,
    CliEnvironmentStatus,
};
use crate::agent::supervisor::{GlobalMemorySummaryResultDto, SideQuestionAnswerDto};
use crate::pty::PtySessionInfo;
use crate::scheduler::AutomationScheduler;
use crate::ssh::{manage_remote_agy_cli, probe_ssh_connection, SshProbeResultDto};
use crate::state::AppState;
use crate::storage::models::{
    Automation, AutomationRun, MessageRecord, Project, ReviewComment, SearchHit, SshHostRecord,
    Thread, WorktreeRecord,
};
use crate::storage::SqliteStore;
use notify::{Event, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State, WebviewUrl, WebviewWindowBuilder};

type CmdResult<T> = Result<T, String>;

fn err_str(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------------- System & Environment ----------------

#[tauri::command]
pub async fn detect_cli_environment(state: State<'_, AppState>) -> CmdResult<CliEnvironmentStatus> {
    let custom = state.supervisor.get_custom_agy_bin();
    Ok(probe_env(custom.as_deref()))
}

#[tauri::command]
pub async fn check_agy_update_status(
    state: State<'_, AppState>,
) -> CmdResult<AgyUpdateStatusDto> {
    let custom = state.supervisor.get_custom_agy_bin();
    Ok(check_agy_cli_update_status(custom.as_deref()).await)
}

#[tauri::command]
pub async fn run_local_agy_update(
    state: State<'_, AppState>,
) -> CmdResult<AgyUpdateStatusDto> {
    let custom = state.supervisor.get_custom_agy_bin();
    let _ = crate::agent::control_plane::run_agy_subcommand_timeout(
        custom.as_deref(),
        &["update"],
        120,
    )
    .await
    .map_err(err_str)?;
    Ok(check_agy_cli_update_status(custom.as_deref()).await)
}

#[tauri::command]
pub async fn set_custom_agy_path(
    state: State<'_, AppState>,
    path: Option<String>,
) -> CmdResult<CliEnvironmentStatus> {
    let clean = path.filter(|s| !s.trim().is_empty());
    state.supervisor.set_custom_agy_bin(clean.clone());
    Ok(probe_env(clean.as_deref()))
}

#[tauri::command]
pub async fn list_models_and_agents(
    state: State<'_, AppState>,
) -> CmdResult<ModelsAndAgentsCatalog> {
    let custom = state.supervisor.get_custom_agy_bin();
    Ok(query_models_and_agents(custom.as_deref()).await)
}

#[tauri::command]
pub async fn get_quota_summary(state: State<'_, AppState>) -> CmdResult<QuotaSummaryDto> {
    let custom = state.supervisor.get_custom_agy_bin();
    query_quota_summary(custom.as_deref()).await.map_err(err_str)
}

// ---------------- Google Account Login / Logout / Switching ----------------

#[tauri::command]
pub async fn get_auth_status(state: State<'_, AppState>) -> CmdResult<AuthStatusDto> {
    let custom = state.supervisor.get_custom_agy_bin();
    Ok(probe_auth_status(custom.as_deref(), &state.accounts).await)
}

#[derive(Debug, Deserialize)]
pub struct LoginGoogleReq {
    pub method_id: Option<String>,
    pub account_id: Option<String>,
    #[serde(default)]
    pub logout_first: bool,
    pub timeout_secs: Option<u64>,
}

#[tauri::command]
pub async fn login_google_account(
    app: AppHandle,
    state: State<'_, AppState>,
    req: LoginGoogleReq,
) -> CmdResult<AuthStatusDto> {
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    {
        let mut guard = state.login_cancel.lock().unwrap();
        if guard.is_some() {
            return Err("已有一个 Google 登录流程正在进行，请先完成或取消".to_string());
        }
        *guard = Some(tx);
    }
    let custom = state.supervisor.get_custom_agy_bin();
    let method_id = match (&req.method_id, &req.account_id) {
        (Some(m), _) if !m.trim().is_empty() => m.clone(),
        (_, Some(aid)) => state
            .accounts
            .load()
            .accounts
            .into_iter()
            .find(|a| &a.id == aid)
            .map(|a| a.method_id)
            .unwrap_or_else(|| "oauth-personal".to_string()),
        _ => "oauth-personal".to_string(),
    };
    let result = login_with_method(
        custom.as_deref(),
        &state.accounts,
        LoginRequest {
            method_id,
            account_id: req.account_id,
            logout_first: req.logout_first,
            timeout_secs: req.timeout_secs.unwrap_or(300).clamp(30, 900),
        },
        rx,
    )
    .await;
    state.login_cancel.lock().unwrap().take();
    let status = result.map_err(err_str)?;
    let _ = app.emit("auth:changed", &status);
    Ok(status)
}

#[tauri::command]
pub async fn cancel_google_login(state: State<'_, AppState>) -> CmdResult<bool> {
    let tx = state.login_cancel.lock().unwrap().take();
    Ok(tx.map(|t| t.send(()).is_ok()).unwrap_or(false))
}

#[tauri::command]
pub async fn logout_google_account(
    app: AppHandle,
    state: State<'_, AppState>,
) -> CmdResult<AuthStatusDto> {
    let custom = state.supervisor.get_custom_agy_bin();
    let status = logout_current(custom.as_deref(), &state.accounts)
        .await
        .map_err(err_str)?;
    let _ = app.emit("auth:changed", &status);
    Ok(status)
}

#[derive(Debug, Deserialize)]
pub struct UpsertAccountReq {
    pub id: Option<String>,
    pub label: String,
    pub email_hint: Option<String>,
    pub method_id: String,
}

#[tauri::command]
pub async fn upsert_account_profile(
    state: State<'_, AppState>,
    req: UpsertAccountReq,
) -> CmdResult<AccountProfileDto> {
    state
        .accounts
        .upsert(
            req.id.as_deref(),
            &req.label,
            req.email_hint.as_deref(),
            &req.method_id,
        )
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_account_profile(state: State<'_, AppState>, account_id: String) -> CmdResult<()> {
    state.accounts.delete(&account_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_thread_subagents(
    state: State<'_, AppState>,
    thread_id: String,
) -> CmdResult<Vec<SubagentRunItem>> {
    let thread = state
        .store
        .get_thread(&thread_id)
        .map_err(err_str)?
        .ok_or_else(|| "线程不存在".to_string())?;
    let msgs = state.store.list_messages(&thread_id).map_err(err_str)?;
    let all_tools: Vec<_> = msgs.into_iter().flat_map(|m| m.tool_calls).collect();
    Ok(inspect_subagents_for_thread(
        &all_tools,
        thread.external_session_id.as_deref(),
    ))
}

#[tauri::command]
pub async fn read_subagent_transcript(child_conversation_id: String) -> CmdResult<String> {
    read_subagent_transcript_preview(&child_conversation_id).map_err(err_str)
}

#[tauri::command]
pub async fn control_remote_daemon(
    state: State<'_, AppState>,
    action: String,
) -> CmdResult<String> {
    let valid = match action.as_str() {
        "start" | "stop" | "status" => action.as_str(),
        _ => return Err("不支持的 remote-control 动作".to_string()),
    };
    let custom = state.supervisor.get_custom_agy_bin();
    run_agy_subcommand(custom.as_deref(), &["remote-control", valid])
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn open_in_external_editor(editor_id: String, path: String) -> CmdResult<()> {
    launch_editor(&editor_id, Path::new(&path)).map_err(err_str)
}

#[tauri::command]
pub async fn popout_thread_window(
    app: AppHandle,
    thread_id: String,
    title: String,
) -> CmdResult<()> {
    let label = format!("popout-{}", &thread_id[..thread_id.len().min(12)]);
    if let Some(win) = tauri::Manager::get_webview_window(&app, &label) {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let url = format!("index.html?popout={thread_id}");
    WebviewWindowBuilder::new(&app, label, WebviewUrl::App(url.into()))
        .title(format!("ZeroG — {title}"))
        .inner_size(980.0, 760.0)
        .min_inner_size(640.0, 500.0)
        .decorations(false)
        .build()
        .map_err(err_str)?;
    Ok(())
}

#[tauri::command]
pub async fn set_keep_in_background(state: State<'_, AppState>, enabled: bool) -> CmdResult<()> {
    state.set_keep_in_background(enabled);
    Ok(())
}

// ---------------- Projects & Workspace ----------------

#[tauri::command]
pub async fn list_projects(state: State<'_, AppState>) -> CmdResult<Vec<Project>> {
    state.store.list_projects().map_err(err_str)
}

#[tauri::command]
pub async fn add_project(
    state: State<'_, AppState>,
    path: String,
    name: Option<String>,
) -> CmdResult<Project> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err(format!("目录不存在: {path}"));
    }
    let canon = canonicalize_safe(&p);
    let norm = normalize_path(&canon);
    let inferred_name = name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
        canon
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "Workspace".to_string())
    });
    let default_branch = detect_default_branch(&canon);
    state
        .store
        .add_or_get_project(&inferred_name, &norm, default_branch.as_deref())
        .map_err(err_str)
}

#[derive(Debug, Deserialize)]
pub struct UpdateProjectReq {
    pub project_id: String,
    pub name: Option<String>,
    pub worktree_setup_script: Option<String>,
    pub settings_json: Option<Value>,
    pub is_expanded: Option<bool>,
}

#[tauri::command]
pub async fn update_project(
    state: State<'_, AppState>,
    req: UpdateProjectReq,
) -> CmdResult<Project> {
    state
        .store
        .update_project(
            &req.project_id,
            req.name.as_deref(),
            req.worktree_setup_script.as_deref(),
            req.settings_json.as_ref(),
            req.is_expanded,
        )
        .map_err(err_str)
}

#[tauri::command]
pub async fn remove_project(state: State<'_, AppState>, project_id: String) -> CmdResult<()> {
    state.store.remove_project(&project_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_workspace_files(
    cwd: String,
    query: Option<String>,
    limit: Option<usize>,
) -> CmdResult<Vec<String>> {
    let p = PathBuf::from(cwd);
    if !p.is_dir() {
        return Ok(Vec::new());
    }
    let res = tauri::async_runtime::spawn_blocking(move || {
        walk_files(&p, query.as_deref(), limit.unwrap_or(60))
    })
    .await
    .map_err(err_str)?;
    Ok(res)
}

// ---------------- Threads & Agent Execution ----------------

#[derive(Debug, Deserialize)]
pub struct CreateThreadReq {
    pub project_id: String,
    pub title: Option<String>,
    pub env_type: Option<String>, // "local" | "worktree" | "remote"
    pub base_branch: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    pub agent_profile: Option<String>,
    pub sandbox_enabled: Option<bool>,
}

#[tauri::command]
pub async fn list_threads(
    state: State<'_, AppState>,
    include_archived: Option<bool>,
) -> CmdResult<Vec<Thread>> {
    state
        .store
        .list_threads(include_archived.unwrap_or(false))
        .map_err(err_str)
}

#[tauri::command]
pub async fn create_thread(
    state: State<'_, AppState>,
    req: CreateThreadReq,
) -> CmdResult<Thread> {
    let project = state
        .store
        .get_project(&req.project_id)
        .map_err(err_str)?
        .ok_or_else(|| "项目不存在".to_string())?;

    let is_ssh_project = project.settings_json.get("sshHostId").is_some();
    let env_type = if is_ssh_project {
        "ssh".to_string()
    } else {
        req.env_type.unwrap_or_else(|| "local".to_string())
    };
    let title = req
        .title
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "New Thread".to_string());

    let (cwd, wt_id, wt_branch) = if env_type == "ssh" {
        let remote_dir = project
            .settings_json
            .get("remoteWorkdir")
            .and_then(|v| v.as_str())
            .unwrap_or("~")
            .to_string();
        (remote_dir, None, None)
    } else if env_type == "worktree" {
        let store_cl = state.store.clone();
        let wt_base = state.worktrees_dir.clone();
        let proj_cl = project.clone();
        let title_cl = title.clone();
        let base_cl = req.base_branch.clone();
        let wt = tauri::async_runtime::spawn_blocking(move || {
            create_managed_worktree(&store_cl, &wt_base, &proj_cl, &title_cl, base_cl.as_deref())
        })
        .await
        .map_err(err_str)?
        .map_err(err_str)?;
        (wt.worktree_path, Some(wt.id), Some(wt.branch_name))
    } else {
        (project.root_path.clone(), None, None)
    };

    let driver_kind = if env_type == "remote" || env_type == "ssh" {
        "stream_json".to_string()
    } else {
        "acp".to_string()
    };

    let now = SqliteStore::now_ms();
    let thread = Thread {
        id: SqliteStore::new_id(),
        project_id: project.id,
        title,
        env_type,
        cwd,
        worktree_id: wt_id,
        worktree_branch: wt_branch,
        driver_kind,
        external_session_id: None,
        model: req.model.or_else(|| Some("gemini-4-carbon".to_string())),
        effort: req.effort.or_else(|| Some("high".to_string())),
        agent_mode: req.agent_mode.unwrap_or_else(|| "auto".to_string()),
        agent_profile: req.agent_profile,
        sandbox_enabled: req.sandbox_enabled.unwrap_or(true),
        follow_up_behavior: "steer".to_string(),
        status: "idle".to_string(),
        has_unread: false,
        is_pinned: false,
        is_archived: false,
        automation_run_id: None,
        last_active_at: now,
        created_at: now,
    };

    state.store.create_thread(&thread).map_err(err_str)
}

#[derive(Debug, Deserialize)]
pub struct UpdateThreadReq {
    pub thread_id: String,
    pub title: Option<String>,
    pub is_pinned: Option<bool>,
    pub is_archived: Option<bool>,
    pub has_unread: Option<bool>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    pub agent_profile: Option<String>,
    pub sandbox_enabled: Option<bool>,
    pub follow_up_behavior: Option<String>,
}

#[tauri::command]
pub async fn update_thread(
    state: State<'_, AppState>,
    req: UpdateThreadReq,
) -> CmdResult<Thread> {
    state
        .store
        .update_thread_metadata(
            &req.thread_id,
            req.title.as_deref(),
            req.is_pinned,
            req.is_archived,
            req.has_unread,
            req.model.as_deref(),
            req.effort.as_deref(),
            req.agent_mode.as_deref(),
            req.agent_profile.as_deref(),
            req.sandbox_enabled,
            req.follow_up_behavior.as_deref(),
        )
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_thread(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    cleanup_worktree: Option<bool>,
) -> CmdResult<()> {
    let _ = state.supervisor.cancel_turn(&app, &thread_id).await;
    if cleanup_worktree.unwrap_or(true) {
        if let Ok(Some(t)) = state.store.get_thread(&thread_id) {
            if let Some(wt_id) = t.worktree_id {
                let _ = remove_managed_worktree(&state.store, &wt_id, true);
            }
        }
    }
    state.store.delete_thread(&thread_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_messages(
    state: State<'_, AppState>,
    thread_id: String,
) -> CmdResult<Vec<MessageRecord>> {
    state.store.list_messages(&thread_id).map_err(err_str)
}

#[derive(Debug, Deserialize)]
pub struct SendPromptReq {
    pub thread_id: String,
    pub text: String,
    #[serde(default)]
    pub attachments: Vec<PromptAttachment>,
    pub override_behavior: Option<String>,
    pub auto_subagents: Option<bool>,
}

#[tauri::command]
pub async fn send_prompt(
    app: AppHandle,
    state: State<'_, AppState>,
    req: SendPromptReq,
    on_stream: Channel<AgentStreamEvent>,
) -> CmdResult<()> {
    state
        .supervisor
        .submit_prompt(
            app,
            req.thread_id,
            req.text,
            req.attachments,
            req.override_behavior,
            req.auto_subagents,
            Some(on_stream),
        )
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn subscribe_thread_stream(
    state: State<'_, AppState>,
    thread_id: String,
    on_stream: Channel<AgentStreamEvent>,
) -> CmdResult<bool> {
    let running = state.supervisor.is_thread_running(&thread_id);
    if running {
        state.supervisor.subscribe_thread(&thread_id, on_stream);
    }
    Ok(running)
}

#[tauri::command]
pub async fn cancel_turn(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
) -> CmdResult<()> {
    state
        .supervisor
        .cancel_turn(&app, &thread_id)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_thread_queue(
    state: State<'_, AppState>,
    thread_id: String,
) -> CmdResult<Vec<QueuedPromptItem>> {
    Ok(state.supervisor.get_queue(&thread_id))
}

#[tauri::command]
pub async fn remove_queued_prompt(
    state: State<'_, AppState>,
    thread_id: String,
    item_id: String,
) -> CmdResult<Vec<QueuedPromptItem>> {
    Ok(state.supervisor.remove_queued_item(&thread_id, &item_id))
}

#[tauri::command]
pub async fn list_pending_permissions(
    state: State<'_, AppState>,
    thread_id: Option<String>,
) -> CmdResult<Vec<PendingPermissionDto>> {
    Ok(state
        .supervisor
        .list_pending_permissions(thread_id.as_deref()))
}

#[tauri::command]
pub async fn resolve_permission(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    resolution: PermissionResolution,
) -> CmdResult<()> {
    state
        .supervisor
        .resolve_permission(&app, &request_id, resolution)
        .map_err(err_str)
}

#[tauri::command]
pub async fn rewind_thread(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    from_turn_index: u32,
) -> CmdResult<()> {
    let _ = state.supervisor.cancel_turn(&app, &thread_id).await;
    state
        .store
        .delete_messages_from_turn(&thread_id, from_turn_index)
        .map_err(err_str)?;
    Ok(())
}

#[tauri::command]
pub async fn search_all(state: State<'_, AppState>, query: String) -> CmdResult<Vec<SearchHit>> {
    state.store.search(&query, 30).map_err(err_str)
}

#[tauri::command]
pub async fn ask_side_question(
    state: State<'_, AppState>,
    thread_id: String,
    question: String,
) -> CmdResult<SideQuestionAnswerDto> {
    state
        .supervisor
        .ask_side_question(&thread_id, &question)
        .await
        .map_err(err_str)
}

// ---------------- SSH Remote Connections & Host Memory ----------------

#[derive(Debug, Deserialize)]
pub struct UpsertSshHostReq {
    pub id: Option<String>,
    pub label: String,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub identity_file: Option<String>,
    pub remote_workdir: Option<String>,
    pub extra_args: Option<String>,
}

#[tauri::command]
pub async fn list_ssh_hosts(state: State<'_, AppState>) -> CmdResult<Vec<SshHostRecord>> {
    state.store.list_ssh_hosts().map_err(err_str)
}

#[tauri::command]
pub async fn upsert_ssh_host(
    state: State<'_, AppState>,
    req: UpsertSshHostReq,
) -> CmdResult<SshHostRecord> {
    let label = req.label.trim().to_string();
    let host = req.host.trim().to_string();
    if label.is_empty() || host.is_empty() {
        return Err("SSH 主机名称与地址不能为空".to_string());
    }
    let now = SqliteStore::now_ms();
    let existing = req
        .id
        .as_deref()
        .and_then(|id| state.store.get_ssh_host(id).ok().flatten());
    let rec = SshHostRecord {
        id: existing
            .as_ref()
            .map(|e| e.id.clone())
            .unwrap_or_else(SqliteStore::new_id),
        label,
        host,
        port: req.port.filter(|p| *p > 0).unwrap_or(22),
        username: req.username.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        identity_file: req
            .identity_file
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        remote_workdir: req
            .remote_workdir
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "~".to_string()),
        extra_args: req
            .extra_args
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        last_connected_at: existing.as_ref().and_then(|e| e.last_connected_at),
        created_at: existing.map(|e| e.created_at).unwrap_or(now),
        updated_at: now,
    };
    state.store.upsert_ssh_host(&rec).map_err(err_str)
}

#[tauri::command]
pub async fn delete_ssh_host(state: State<'_, AppState>, host_id: String) -> CmdResult<()> {
    state.store.delete_ssh_host(&host_id).map_err(err_str)
}

#[tauri::command]
pub async fn test_ssh_host(
    state: State<'_, AppState>,
    host_id: String,
) -> CmdResult<SshProbeResultDto> {
    let host = state
        .store
        .get_ssh_host(&host_id)
        .map_err(err_str)?
        .ok_or_else(|| "SSH 主机记录不存在".to_string())?;
    let res = probe_ssh_connection(&host).await.map_err(err_str)?;
    if res.reachable {
        let _ = state.store.touch_ssh_host_connected(&host.id);
    }
    Ok(res)
}

#[derive(Debug, Serialize)]
pub struct OpenSshWorkspaceDto {
    pub project: Project,
    pub thread: Thread,
}

#[tauri::command]
pub async fn open_ssh_workspace(
    state: State<'_, AppState>,
    host_id: String,
) -> CmdResult<OpenSshWorkspaceDto> {
    let host = state
        .store
        .get_ssh_host(&host_id)
        .map_err(err_str)?
        .ok_or_else(|| "SSH 主机记录不存在".to_string())?;
    let _ = state.store.touch_ssh_host_connected(&host.id);

    let user_prefix = host
        .username
        .as_deref()
        .map(|u| format!("{u}@"))
        .unwrap_or_default();
    let virtual_root = format!(
        "ssh://{}{}:{}{}",
        user_prefix,
        host.host,
        host.port,
        if host.remote_workdir.starts_with('/') {
            host.remote_workdir.clone()
        } else {
            format!("/{}", host.remote_workdir)
        }
    );
    let proj_name = format!("SSH • {}", host.label);
    let proj = state
        .store
        .add_or_get_project(&proj_name, &virtual_root, Some("main"))
        .map_err(err_str)?;

    let mut settings_obj = proj
        .settings_json
        .as_object()
        .cloned()
        .unwrap_or_default();
    settings_obj.insert("sshHostId".to_string(), Value::String(host.id.clone()));
    settings_obj.insert(
        "remoteWorkdir".to_string(),
        Value::String(host.remote_workdir.clone()),
    );
    let updated_proj = state
        .store
        .update_project(
            &proj.id,
            Some(&proj_name),
            None,
            Some(&Value::Object(settings_obj)),
            Some(true),
        )
        .map_err(err_str)?;

    // Reuse latest active thread on this SSH project or create a fresh one
    let existing_thread = state
        .store
        .list_threads(false)
        .map_err(err_str)?
        .into_iter()
        .find(|t| t.project_id == updated_proj.id);

    let thread = if let Some(t) = existing_thread {
        t
    } else {
        let now = SqliteStore::now_ms();
        state
            .store
            .create_thread(&Thread {
                id: SqliteStore::new_id(),
                project_id: updated_proj.id.clone(),
                title: format!("{} 远程会话", host.label),
                env_type: "ssh".to_string(),
                cwd: host.remote_workdir.clone(),
                worktree_id: None,
                worktree_branch: None,
                driver_kind: "stream_json".to_string(),
                external_session_id: None,
                model: Some("gemini-4-carbon".to_string()),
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
            .map_err(err_str)?
    };

    Ok(OpenSshWorkspaceDto {
        project: updated_proj,
        thread,
    })
}

#[tauri::command]
pub async fn manage_ssh_remote_agy(
    state: State<'_, AppState>,
    host_id: String,
    action: String,
) -> CmdResult<SshProbeResultDto> {
    let host = state
        .store
        .get_ssh_host(&host_id)
        .map_err(err_str)?
        .ok_or_else(|| "SSH 主机记录不存在".to_string())?;
    let res = manage_remote_agy_cli(&host, &action)
        .await
        .map_err(err_str)?;
    let _ = state.store.touch_ssh_host_connected(&host.id);
    Ok(res)
}

#[tauri::command]
pub async fn pty_spawn_ssh(
    app: AppHandle,
    state: State<'_, AppState>,
    host_id: String,
    thread_id: Option<String>,
    initial_command: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<String>,
) -> CmdResult<PtySessionInfo> {
    let host = state
        .store
        .get_ssh_host(&host_id)
        .map_err(err_str)?
        .ok_or_else(|| "SSH 主机记录不存在".to_string())?;
    let _ = state.store.touch_ssh_host_connected(&host.id);
    state
        .pty
        .spawn_ssh_session(
            app,
            thread_id.as_deref().unwrap_or("ssh"),
            &host,
            initial_command.as_deref(),
            cols,
            rows,
            on_data,
        )
        .map_err(err_str)
}

// ---------------- Git, Worktree & Diff Inspector ----------------

#[tauri::command]
pub async fn get_git_status(cwd: String) -> CmdResult<GitRepoStatus> {
    if cwd.starts_with("ssh://") || !Path::new(&cwd).is_dir() {
        return Ok(GitRepoStatus {
            is_git_repo: false,
            current_branch: "remote".to_string(),
            head_short: None,
            branches: vec![],
            changed_files: vec![],
            total_additions: 0,
            total_deletions: 0,
            ahead: 0,
            behind: 0,
        });
    }
    tauri::async_runtime::spawn_blocking(move || get_repo_status(Path::new(&cwd)))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_git_diff(
    cwd: String,
    mode: String,
    base_branch: Option<String>,
    turn_base_ref: Option<String>,
    filter_file: Option<String>,
) -> CmdResult<Vec<FileDiffDto>> {
    if cwd.starts_with("ssh://") || !Path::new(&cwd).is_dir() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        compute_diffs(
            Path::new(&cwd),
            &mode,
            base_branch.as_deref(),
            turn_base_ref.as_deref(),
            filter_file.as_deref(),
        )
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)
}

#[tauri::command]
pub async fn read_workspace_file(cwd: String, rel_path: String) -> CmdResult<String> {
    git_read_file(Path::new(&cwd), &rel_path).map_err(err_str)
}

#[tauri::command]
pub async fn save_inline_edit(
    app: AppHandle,
    cwd: String,
    rel_path: String,
    content: String,
) -> CmdResult<()> {
    git_write_file(Path::new(&cwd), &rel_path, &content).map_err(err_str)?;
    let _ = app.emit("git:status_updated", serde_json::json!({ "cwd": cwd }));
    Ok(())
}

#[tauri::command]
pub async fn stage_files(
    app: AppHandle,
    cwd: String,
    paths: Vec<String>,
) -> CmdResult<GitRepoStatus> {
    let p = PathBuf::from(&cwd);
    git_stage(&p, &paths).map_err(err_str)?;
    let st = get_repo_status(&p).map_err(err_str)?;
    let _ = app.emit("git:status_updated", serde_json::json!({ "cwd": cwd }));
    Ok(st)
}

#[tauri::command]
pub async fn unstage_files(
    app: AppHandle,
    cwd: String,
    paths: Vec<String>,
) -> CmdResult<GitRepoStatus> {
    let p = PathBuf::from(&cwd);
    git_unstage(&p, &paths).map_err(err_str)?;
    let st = get_repo_status(&p).map_err(err_str)?;
    let _ = app.emit("git:status_updated", serde_json::json!({ "cwd": cwd }));
    Ok(st)
}

#[tauri::command]
pub async fn revert_files(
    app: AppHandle,
    cwd: String,
    paths: Vec<String>,
) -> CmdResult<GitRepoStatus> {
    let p = PathBuf::from(&cwd);
    git_revert(&p, &paths).map_err(err_str)?;
    let st = get_repo_status(&p).map_err(err_str)?;
    let _ = app.emit("git:status_updated", serde_json::json!({ "cwd": cwd }));
    Ok(st)
}

#[tauri::command]
pub async fn commit_changes(
    app: AppHandle,
    cwd: String,
    message: String,
    stage_all_if_empty: bool,
) -> CmdResult<String> {
    let p = PathBuf::from(&cwd);
    let out = git_commit(&p, &message, stage_all_if_empty).map_err(err_str)?;
    let _ = app.emit("git:status_updated", serde_json::json!({ "cwd": cwd }));
    Ok(out)
}

#[tauri::command]
pub async fn generate_commit_message(cwd: String) -> CmdResult<String> {
    let st = get_repo_status(Path::new(&cwd)).map_err(err_str)?;
    if st.changed_files.is_empty() {
        return Ok("chore: update workspace".to_string());
    }
    let added_cnt = st.changed_files.iter().filter(|f| f.status == "A" || f.status == "U").count();
    let mod_cnt = st.changed_files.iter().filter(|f| f.status == "M").count();
    let del_cnt = st.changed_files.iter().filter(|f| f.status == "D").count();

    let prefix = if added_cnt > 0 && mod_cnt == 0 && del_cnt == 0 {
        "feat"
    } else if del_cnt > 0 && added_cnt == 0 && mod_cnt == 0 {
        "chore"
    } else {
        "refactor"
    };

    let sample_names: Vec<String> = st
        .changed_files
        .iter()
        .take(3)
        .map(|f| {
            Path::new(&f.path)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| f.path.clone())
        })
        .collect();
    let suffix = if st.changed_files.len() > 3 {
        format!(" and {} more files", st.changed_files.len() - 3)
    } else {
        String::new()
    };

    Ok(format!(
        "{prefix}: update {}{suffix} (+{} -{})",
        sample_names.join(", "),
        st.total_additions,
        st.total_deletions
    ))
}

#[tauri::command]
pub async fn push_branch(cwd: String) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || push_current_branch(Path::new(&cwd)))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn create_pr(cwd: String, title: String, body: String) -> CmdResult<String> {
    tauri::async_runtime::spawn_blocking(move || create_pull_request(Path::new(&cwd), &title, &body))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn handoff_thread(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    target_env: String,
    auto_stash_dirty_local: bool,
) -> CmdResult<HandoffResultDto> {
    let store = state.store.clone();
    let wt_base = state.worktrees_dir.clone();
    let tid = thread_id.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        handoff_thread_environment(&store, &wt_base, &tid, &target_env, auto_stash_dirty_local)
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)?;

    let _ = app.emit(
        "git:status_updated",
        serde_json::json!({ "cwd": res.target_cwd }),
    );
    let _ = app.emit(
        "thread:status_changed",
        serde_json::json!({ "threadId": thread_id, "status": "idle" }),
    );
    Ok(res)
}

#[tauri::command]
pub async fn list_worktrees(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> CmdResult<Vec<WorktreeRecord>> {
    state
        .store
        .list_worktrees(project_id.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub async fn cleanup_worktree(
    state: State<'_, AppState>,
    worktree_id: String,
    force: bool,
) -> CmdResult<()> {
    remove_managed_worktree(&state.store, &worktree_id, force).map_err(err_str)
}

#[tauri::command]
pub async fn watch_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    cwd: String,
) -> CmdResult<()> {
    let path = PathBuf::from(&cwd);
    if !path.is_dir() {
        return Ok(());
    }
    let mut guard = state.active_watcher.lock().unwrap();
    if let Some((existing_cwd, _)) = guard.as_ref() {
        if existing_cwd == &cwd {
            return Ok(());
        }
    }

    let last_emit = Arc::new(AtomicI64::new(0));
    let cwd_emit = cwd.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        if let Ok(event) = res {
            let ignored = event.paths.iter().any(|p| {
                let s = p.to_string_lossy();
                s.contains("node_modules")
                    || s.contains("/target/")
                    || s.contains("\\target\\")
                    || s.contains(".git/objects")
                    || s.contains(".git\\objects")
            });
            if ignored {
                return;
            }
            let now = SqliteStore::now_ms();
            let prev = last_emit.load(Ordering::Relaxed);
            if now - prev >= 450 {
                last_emit.store(now, Ordering::Relaxed);
                let _ = app.emit(
                    "git:status_updated",
                    serde_json::json!({ "cwd": cwd_emit }),
                );
            }
        }
    })
    .map_err(err_str)?;

    watcher
        .watch(&path, RecursiveMode::Recursive)
        .map_err(err_str)?;
    *guard = Some((cwd, watcher));
    Ok(())
}

// ---------------- Review Comments ----------------

#[derive(Debug, Deserialize)]
pub struct AddReviewCommentReq {
    pub thread_id: String,
    pub file_path: String,
    pub side: String,
    pub start_line: u32,
    pub end_line: u32,
    pub body: String,
}

#[tauri::command]
pub async fn list_review_comments(
    state: State<'_, AppState>,
    thread_id: String,
) -> CmdResult<Vec<ReviewComment>> {
    state
        .store
        .list_review_comments(&thread_id)
        .map_err(err_str)
}

#[tauri::command]
pub async fn add_review_comment(
    state: State<'_, AppState>,
    req: AddReviewCommentReq,
) -> CmdResult<ReviewComment> {
    let comment = ReviewComment {
        id: SqliteStore::new_id(),
        thread_id: req.thread_id,
        file_path: req.file_path,
        side: req.side,
        start_line: req.start_line,
        end_line: req.end_line,
        body: req.body,
        status: "draft".to_string(),
        created_at: SqliteStore::now_ms(),
    };
    state.store.add_review_comment(&comment).map_err(err_str)
}

#[tauri::command]
pub async fn update_review_comment_status(
    state: State<'_, AppState>,
    comment_id: String,
    status: String,
) -> CmdResult<()> {
    state
        .store
        .update_review_comment_status(&comment_id, &status)
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_review_comment(
    state: State<'_, AppState>,
    comment_id: String,
) -> CmdResult<()> {
    state
        .store
        .delete_review_comment(&comment_id)
        .map_err(err_str)
}

// ---------------- PTY Terminal ----------------

#[tauri::command]
pub async fn pty_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    thread_id: String,
    cwd: String,
    shell: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<String>,
) -> CmdResult<PtySessionInfo> {
    state
        .pty
        .spawn_session(app, &thread_id, &cwd, shell.as_deref(), cols, rows, on_data)
        .map_err(err_str)
}

#[tauri::command]
pub async fn pty_write(
    state: State<'_, AppState>,
    pty_id: String,
    data: String,
) -> CmdResult<()> {
    state.pty.write(&pty_id, &data).map_err(err_str)
}

#[tauri::command]
pub async fn pty_resize(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u16,
    rows: u16,
) -> CmdResult<()> {
    state.pty.resize(&pty_id, cols, rows).map_err(err_str)
}

#[tauri::command]
pub async fn pty_kill(state: State<'_, AppState>, pty_id: String) -> CmdResult<()> {
    state.pty.kill(&pty_id).map_err(err_str)
}

// ---------------- Automations & Triage ----------------

#[derive(Debug, Serialize, Deserialize)]
pub struct UpsertAutomationReq {
    pub id: Option<String>,
    pub name: String,
    pub project_id: String,
    pub cron_expr: String,
    pub enabled: bool,
    pub use_worktree: bool,
    pub base_branch: Option<String>,
    pub prompt_template: String,
    #[serde(default)]
    pub skill_names: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub agent_mode: Option<String>,
    pub sandbox_enabled: Option<bool>,
    pub timeout_secs: Option<u64>,
}

#[tauri::command]
pub async fn list_automations(state: State<'_, AppState>) -> CmdResult<Vec<Automation>> {
    state.store.list_automations().map_err(err_str)
}

#[tauri::command]
pub async fn upsert_automation(
    state: State<'_, AppState>,
    req: UpsertAutomationReq,
) -> CmdResult<Automation> {
    let next_run_at = AutomationScheduler::compute_next_run_ms(&req.cron_expr)
        .ok_or_else(|| format!("无效的 Cron 表达式: `{}` (示例: `0 9 * * 1-5`)", req.cron_expr))?;
    let now = SqliteStore::now_ms();
    let auto = Automation {
        id: req.id.unwrap_or_else(SqliteStore::new_id),
        name: req.name,
        project_id: req.project_id,
        cron_expr: req.cron_expr,
        timezone: "local".to_string(),
        enabled: req.enabled,
        use_worktree: req.use_worktree,
        base_branch: req.base_branch,
        prompt_template: req.prompt_template,
        skill_names: req.skill_names,
        model: req.model.or_else(|| Some("flash".to_string())),
        effort: req.effort.or_else(|| Some("medium".to_string())),
        agent_mode: req.agent_mode.unwrap_or_else(|| "auto".to_string()),
        sandbox_enabled: req.sandbox_enabled.unwrap_or(true),
        timeout_secs: req.timeout_secs.unwrap_or(900),
        next_run_at: Some(next_run_at),
        created_at: now,
        updated_at: now,
    };
    state.store.upsert_automation(&auto).map_err(err_str)
}

#[tauri::command]
pub async fn delete_automation(
    state: State<'_, AppState>,
    automation_id: String,
) -> CmdResult<()> {
    state
        .store
        .delete_automation(&automation_id)
        .map_err(err_str)
}

#[tauri::command]
pub async fn run_automation_now(
    app: AppHandle,
    state: State<'_, AppState>,
    automation_id: String,
) -> CmdResult<String> {
    state
        .scheduler
        .trigger_now(app, &automation_id)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_triage_runs(
    state: State<'_, AppState>,
    triage_filter: Option<String>,
) -> CmdResult<Vec<AutomationRun>> {
    state
        .store
        .list_triage_runs(triage_filter.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub async fn update_triage_state(
    state: State<'_, AppState>,
    run_id: String,
    triage_state: String,
) -> CmdResult<()> {
    state
        .store
        .update_triage_state(&run_id, &triage_state)
        .map_err(err_str)
}

// ---------------- Customizations & CLI Settings ----------------

#[tauri::command]
pub async fn get_cli_settings() -> CmdResult<CliSettingsDto> {
    load_cli_settings().map_err(err_str)
}

#[tauri::command]
pub async fn save_cli_settings(patch: Value) -> CmdResult<CliSettingsDto> {
    save_cli_settings_patch(&patch).map_err(err_str)
}

#[tauri::command]
pub async fn get_customizations(cwd: Option<String>) -> CmdResult<CustomizationsSnapshot> {
    let p = cwd.filter(|s| !s.trim().is_empty()).map(PathBuf::from);
    tauri::async_runtime::spawn_blocking(move || scan_customizations(p.as_deref()))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn save_skill(
    scope: String,
    workspace_cwd: Option<String>,
    skill_slug: String,
    content: String,
) -> CmdResult<String> {
    let target_root = if scope == "workspace" {
        let ws = workspace_cwd
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "保存到工作区需要选中有效项目目录".to_string())?;
        PathBuf::from(ws).join(".agents").join("skills")
    } else {
        global_config_dir().join("skills")
    };
    save_skill_markdown(&target_root, &skill_slug, &content).map_err(err_str)
}

#[tauri::command]
pub async fn toggle_plugin(plugin_id: String, enabled: bool) -> CmdResult<()> {
    set_plugin_enabled_in_config(&plugin_id, enabled).map_err(err_str)
}

#[tauri::command]
pub async fn validate_plugin(
    state: State<'_, AppState>,
    target: String,
    strict: bool,
) -> CmdResult<Value> {
    let custom = state.supervisor.get_custom_agy_bin();
    validate_plugin_via_cli(custom.as_deref(), &target, strict)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn manage_mcp_server(
    state: State<'_, AppState>,
    action: String,
    name: String,
    command_or_url: Option<String>,
    args: Vec<String>,
) -> CmdResult<String> {
    let custom = state.supervisor.get_custom_agy_bin();
    manage_mcp_via_cli(
        custom.as_deref(),
        &action,
        &name,
        command_or_url.as_deref(),
        &args,
    )
    .await
    .map_err(err_str)
}

// ---------------- Repository File Explorer & Global/Project Memory ----------------

#[tauri::command]
pub async fn list_repo_dir(
    cwd: String,
    rel_dir: Option<String>,
    show_hidden: Option<bool>,
) -> CmdResult<Vec<RepoTreeEntryDto>> {
    let base = PathBuf::from(cwd);
    if !base.is_dir() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        list_repo_dir_entries(&base, rel_dir.as_deref(), show_hidden.unwrap_or(false))
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)
}

#[tauri::command]
pub async fn get_repo_file_detail(cwd: String, rel_path: String) -> CmdResult<RepoFileDetailDto> {
    let base = PathBuf::from(cwd);
    tauri::async_runtime::spawn_blocking(move || read_repo_file_detail(&base, &rel_path))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn inspect_referenced_file(
    cwd: String,
    target_path: String,
) -> CmdResult<ReferencedFileSnapshotDto> {
    let base = PathBuf::from(cwd);
    tauri::async_runtime::spawn_blocking(move || git_inspect_ref_file(&base, &target_path))
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
pub async fn get_file_commit_diff(
    cwd: String,
    rel_path: String,
    commit_sha: String,
) -> CmdResult<Option<FileDiffDto>> {
    let base = PathBuf::from(cwd);
    tauri::async_runtime::spawn_blocking(move || {
        git_commit_file_diff(&base, &rel_path, &commit_sha)
    })
    .await
    .map_err(err_str)?
    .map_err(err_str)
}

#[tauri::command]
pub async fn get_memory_snapshot(
    state: State<'_, AppState>,
    project_id: Option<String>,
    shared_file_name: Option<String>,
) -> CmdResult<MemorySnapshotDto> {
    let proj = match project_id.as_deref().filter(|s| !s.is_empty()) {
        Some(pid) => state.store.get_project(pid).map_err(err_str)?,
        None => None,
    };
    let root_buf = proj.as_ref().map(|p| PathBuf::from(&p.root_path));
    let priv_mem = proj
        .as_ref()
        .and_then(|p| p.settings_json.get("privateMemory"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    load_memory_snapshot(
        root_buf.as_deref(),
        shared_file_name.as_deref(),
        priv_mem.as_deref(),
    )
    .map_err(err_str)
}

#[derive(Debug, Deserialize)]
pub struct SaveMemoryReq {
    pub global_memory_content: String,
    pub project_id: Option<String>,
    pub project_shared_file: Option<String>,
    pub project_shared_content: Option<String>,
    pub project_private_memory: Option<String>,
}

#[tauri::command]
pub async fn save_memory_snapshot(
    state: State<'_, AppState>,
    req: SaveMemoryReq,
) -> CmdResult<MemorySnapshotDto> {
    save_global_memory(&req.global_memory_content).map_err(err_str)?;

    let mut proj_root: Option<PathBuf> = None;
    let mut final_priv = req.project_private_memory.clone();

    if let Some(pid) = req.project_id.as_deref().filter(|s| !s.is_empty()) {
        if let Some(proj) = state.store.get_project(pid).map_err(err_str)? {
            let root = PathBuf::from(&proj.root_path);
            if let Some(shared_content) = req.project_shared_content.as_deref() {
                let fname = req.project_shared_file.as_deref().unwrap_or("AGENTS.md");
                save_project_shared_memory(&root, fname, shared_content).map_err(err_str)?;
            }
            if let Some(ref pmem) = req.project_private_memory {
                let mut settings_obj = proj
                    .settings_json
                    .as_object()
                    .cloned()
                    .unwrap_or_default();
                settings_obj.insert("privateMemory".to_string(), Value::String(pmem.clone()));
                state
                    .store
                    .update_project(pid, None, None, Some(&Value::Object(settings_obj)), None)
                    .map_err(err_str)?;
            } else {
                final_priv = proj
                    .settings_json
                    .get("privateMemory")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
            }
            proj_root = Some(root);
        }
    }

    load_memory_snapshot(
        proj_root.as_deref(),
        req.project_shared_file.as_deref(),
        final_priv.as_deref(),
    )
    .map_err(err_str)
}

#[derive(Debug, Deserialize)]
pub struct SummarizeGlobalMemoryReq {
    pub thread_id: Option<String>,
    pub custom_focus: Option<String>,
    #[serde(default)]
    pub apply_immediately: bool,
}

#[tauri::command]
pub async fn summarize_global_memory(
    state: State<'_, AppState>,
    req: SummarizeGlobalMemoryReq,
) -> CmdResult<GlobalMemorySummaryResultDto> {
    state
        .supervisor
        .summarize_global_memory_with_agent(
            req.thread_id.as_deref(),
            req.custom_focus.as_deref(),
            req.apply_immediately,
        )
        .await
        .map_err(err_str)
}
