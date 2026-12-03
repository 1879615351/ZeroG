pub mod agent;
pub mod commands;
pub mod config;
pub mod git;
pub mod platform;
pub mod pty;
pub mod scheduler;
pub mod ssh;
pub mod state;
pub mod storage;

use crate::agent::supervisor::AgentSupervisor;
use crate::pty::PtyManager;
use crate::scheduler::AutomationScheduler;
use crate::state::AppState;
use crate::storage::SqliteStore;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "zerog=info,warn".into()),
        )
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let app_data_dir: PathBuf = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| {
                    dirs::data_local_dir()
                        .unwrap_or_else(|| PathBuf::from("."))
                        .join("zerog")
                });
            std::fs::create_dir_all(&app_data_dir)?;

            let worktrees_dir = dirs::home_dir()
                .unwrap_or_else(|| app_data_dir.clone())
                .join(".zerog")
                .join("worktrees");
            std::fs::create_dir_all(&worktrees_dir)?;

            let db_path = app_data_dir.join("state.db");
            let store = SqliteStore::open(&db_path)?;
            let supervisor = AgentSupervisor::new(store.clone());
            let pty = PtyManager::new();
            let scheduler =
                AutomationScheduler::new(store.clone(), supervisor.clone(), worktrees_dir.clone());

            scheduler.start_background_loop(app.handle().clone());

            let accounts = crate::agent::auth::AccountRoster::new(&app_data_dir);
            let state = AppState {
                accounts,
                login_cancel: Arc::new(Mutex::new(None)),
                store,
                supervisor,
                pty,
                scheduler,
                app_data_dir,
                worktrees_dir,
                keep_in_background: Arc::new(AtomicBool::new(false)),
                active_watcher: Arc::new(Mutex::new(None)),
            };
            app.manage(state);

            // Best-effort System Tray Icon & Menu
            let _ = (|| -> tauri::Result<()> {
                let show_item =
                    MenuItem::with_id(app, "show", "打开 ZeroG 主工作台", true, None::<&str>)?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "彻底退出 ZeroG", true, None::<&str>)?;
                let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

                if let Some(default_icon) = app.default_window_icon().cloned() {
                    let _ = TrayIconBuilder::new()
                        .icon(default_icon)
                        .tooltip("ZeroG — Antigravity Desktop")
                        .menu(&tray_menu)
                        .on_menu_event(|app, event| match event.id().as_ref() {
                            "show" => {
                                if let Some(win) = app.get_webview_window("main") {
                                    let _ = win.show();
                                    let _ = win.set_focus();
                                }
                            }
                            "quit" => {
                                app.exit(0);
                            }
                            _ => {}
                        })
                        .build(app)?;
                }
                Ok(())
            })();

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = window.state::<AppState>();
                    if state.should_keep_in_background() {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::detect_cli_environment,
            commands::check_agy_update_status,
            commands::run_local_agy_update,
            commands::set_custom_agy_path,
            commands::list_models_and_agents,
            commands::get_quota_summary,
            commands::get_auth_status,
            commands::login_google_account,
            commands::cancel_google_login,
            commands::logout_google_account,
            commands::upsert_account_profile,
            commands::delete_account_profile,
            commands::list_thread_subagents,
            commands::read_subagent_transcript,
            commands::control_remote_daemon,
            commands::open_in_external_editor,
            commands::popout_thread_window,
            commands::set_keep_in_background,
            commands::list_projects,
            commands::add_project,
            commands::update_project,
            commands::remove_project,
            commands::list_workspace_files,
            commands::list_threads,
            commands::create_thread,
            commands::update_thread,
            commands::delete_thread,
            commands::list_messages,
            commands::send_prompt,
            commands::subscribe_thread_stream,
            commands::cancel_turn,
            commands::get_thread_queue,
            commands::remove_queued_prompt,
            commands::list_pending_permissions,
            commands::resolve_permission,
            commands::rewind_thread,
            commands::search_all,
            commands::ask_side_question,
            commands::list_ssh_hosts,
            commands::upsert_ssh_host,
            commands::delete_ssh_host,
            commands::test_ssh_host,
            commands::manage_ssh_remote_agy,
            commands::open_ssh_workspace,
            commands::pty_spawn_ssh,
            commands::get_git_status,
            commands::get_git_diff,
            commands::read_workspace_file,
            commands::save_inline_edit,
            commands::stage_files,
            commands::unstage_files,
            commands::revert_files,
            commands::commit_changes,
            commands::generate_commit_message,
            commands::push_branch,
            commands::create_pr,
            commands::handoff_thread,
            commands::list_worktrees,
            commands::cleanup_worktree,
            commands::watch_workspace,
            commands::list_review_comments,
            commands::add_review_comment,
            commands::update_review_comment_status,
            commands::delete_review_comment,
            commands::pty_spawn,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_kill,
            commands::list_automations,
            commands::upsert_automation,
            commands::delete_automation,
            commands::run_automation_now,
            commands::list_triage_runs,
            commands::update_triage_state,
            commands::get_cli_settings,
            commands::save_cli_settings,
            commands::get_customizations,
            commands::save_skill,
            commands::toggle_plugin,
            commands::validate_plugin,
            commands::manage_mcp_server,
            commands::list_repo_dir,
            commands::get_repo_file_detail,
            commands::inspect_referenced_file,
            commands::get_file_commit_diff,
            commands::get_memory_snapshot,
            commands::save_memory_snapshot,
            commands::summarize_global_memory,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZeroG");
}
