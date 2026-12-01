use crate::agent::auth::AccountRoster;
use crate::agent::supervisor::AgentSupervisor;
use crate::pty::PtyManager;
use crate::scheduler::AutomationScheduler;
use crate::storage::SqliteStore;
use notify::RecommendedWatcher;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub struct AppState {
    pub store: SqliteStore,
    pub supervisor: AgentSupervisor,
    pub pty: PtyManager,
    pub scheduler: AutomationScheduler,
    pub app_data_dir: PathBuf,
    pub worktrees_dir: PathBuf,
    pub keep_in_background: Arc<AtomicBool>,
    pub active_watcher: Arc<Mutex<Option<(String, RecommendedWatcher)>>>,
    pub accounts: AccountRoster,
    /// Cancels the in-flight browser OAuth login (if any).
    pub login_cancel: Arc<Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
}

impl AppState {
    pub fn should_keep_in_background(&self) -> bool {
        self.keep_in_background.load(Ordering::Relaxed)
    }

    pub fn set_keep_in_background(&self, val: bool) {
        self.keep_in_background.store(val, Ordering::Relaxed);
    }
}
