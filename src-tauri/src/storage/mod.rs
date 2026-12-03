pub mod models;

use anyhow::{Context, Result};
use chrono::Utc;
use models::*;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Clone)]
pub struct SqliteStore {
    conn: Arc<Mutex<Connection>>,
}

impl SqliteStore {
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("Failed to create db dir: {}", parent.display()))?;
        }
        let conn = Connection::open(db_path)
            .with_context(|| format!("Failed to open SQLite database: {}", db_path.display()))?;
        let store = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        store.init_schema()?;
        Ok(store)
    }

    pub fn now_ms() -> i64 {
        Utc::now().timestamp_millis()
    }

    pub fn new_id() -> String {
        Uuid::now_v7().to_string()
    }

    fn init_schema(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS projects (
                id                    TEXT PRIMARY KEY,
                name                  TEXT NOT NULL,
                root_path             TEXT NOT NULL UNIQUE,
                default_branch        TEXT,
                worktree_setup_script TEXT,
                settings_json         TEXT NOT NULL DEFAULT '{}',
                sort_order            INTEGER NOT NULL DEFAULT 0,
                is_expanded           INTEGER NOT NULL DEFAULT 1,
                created_at            INTEGER NOT NULL,
                updated_at            INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS worktrees (
                id              TEXT PRIMARY KEY,
                project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                branch_name     TEXT NOT NULL,
                base_ref        TEXT NOT NULL,
                worktree_path   TEXT NOT NULL UNIQUE,
                status          TEXT NOT NULL DEFAULT 'active',
                disk_bytes      INTEGER,
                created_at      INTEGER NOT NULL,
                last_used_at    INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS threads (
                id                  TEXT PRIMARY KEY,
                project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                title               TEXT NOT NULL,
                env_type            TEXT NOT NULL DEFAULT 'local',
                cwd                 TEXT NOT NULL,
                worktree_id         TEXT REFERENCES worktrees(id) ON DELETE SET NULL,
                driver_kind         TEXT NOT NULL DEFAULT 'acp',
                external_session_id TEXT,
                model               TEXT,
                effort              TEXT,
                agent_mode          TEXT NOT NULL DEFAULT 'auto',
                agent_profile       TEXT,
                sandbox_enabled     INTEGER NOT NULL DEFAULT 1,
                follow_up_behavior  TEXT NOT NULL DEFAULT 'steer',
                status              TEXT NOT NULL DEFAULT 'idle',
                has_unread          INTEGER NOT NULL DEFAULT 0,
                is_pinned           INTEGER NOT NULL DEFAULT 0,
                is_archived         INTEGER NOT NULL DEFAULT 0,
                automation_run_id   TEXT,
                last_active_at      INTEGER NOT NULL,
                created_at          INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_threads_project_active
                ON threads(project_id, is_archived, last_active_at DESC);

            CREATE TABLE IF NOT EXISTS messages (
                id              TEXT PRIMARY KEY,
                thread_id       TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                turn_index      INTEGER NOT NULL,
                role            TEXT NOT NULL,
                content_json    TEXT NOT NULL,
                thoughts_text   TEXT,
                plan_json       TEXT,
                pre_turn_tree   TEXT,
                post_turn_tree  TEXT,
                usage_json      TEXT,
                stop_reason     TEXT,
                created_at      INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_thread_turn
                ON messages(thread_id, turn_index, created_at);

            CREATE TABLE IF NOT EXISTS tool_calls (
                id               TEXT PRIMARY KEY,
                message_id       TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                thread_id        TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                external_call_id TEXT,
                kind             TEXT NOT NULL,
                title            TEXT NOT NULL,
                status           TEXT NOT NULL,
                input_json       TEXT,
                output_text      TEXT,
                diff_preview     TEXT,
                exit_code        INTEGER,
                started_at       INTEGER NOT NULL,
                finished_at      INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_tool_calls_message ON tool_calls(message_id);

            CREATE TABLE IF NOT EXISTS review_comments (
                id          TEXT PRIMARY KEY,
                thread_id   TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
                file_path   TEXT NOT NULL,
                side        TEXT NOT NULL,
                start_line  INTEGER NOT NULL,
                end_line    INTEGER NOT NULL,
                body        TEXT NOT NULL,
                status      TEXT NOT NULL DEFAULT 'draft',
                created_at  INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_review_comments_thread ON review_comments(thread_id);

            CREATE TABLE IF NOT EXISTS automations (
                id              TEXT PRIMARY KEY,
                name            TEXT NOT NULL,
                project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                cron_expr       TEXT NOT NULL,
                timezone        TEXT NOT NULL DEFAULT 'local',
                enabled         INTEGER NOT NULL DEFAULT 1,
                use_worktree    INTEGER NOT NULL DEFAULT 1,
                base_branch     TEXT,
                prompt_template TEXT NOT NULL,
                skill_names     TEXT NOT NULL DEFAULT '[]',
                model           TEXT,
                effort          TEXT,
                agent_mode      TEXT NOT NULL DEFAULT 'auto',
                sandbox_enabled INTEGER NOT NULL DEFAULT 1,
                timeout_secs    INTEGER NOT NULL DEFAULT 900,
                next_run_at     INTEGER,
                created_at      INTEGER NOT NULL,
                updated_at      INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS automation_runs (
                id              TEXT PRIMARY KEY,
                automation_id   TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
                thread_id       TEXT REFERENCES threads(id) ON DELETE SET NULL,
                status          TEXT NOT NULL,
                triage_state    TEXT NOT NULL DEFAULT 'unread',
                summary_md      TEXT,
                diff_stats_json TEXT,
                error_message   TEXT,
                started_at      INTEGER NOT NULL,
                finished_at     INTEGER
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS fts_search USING fts5(
                entity_type,
                entity_id,
                project_id,
                thread_id,
                title,
                body,
                tokenize = 'unicode61'
            );

            CREATE TABLE IF NOT EXISTS ssh_hosts (
                id                TEXT PRIMARY KEY,
                label             TEXT NOT NULL,
                host              TEXT NOT NULL,
                port              INTEGER NOT NULL DEFAULT 22,
                username          TEXT,
                identity_file     TEXT,
                remote_workdir    TEXT NOT NULL DEFAULT '~',
                extra_args        TEXT,
                last_connected_at INTEGER,
                created_at        INTEGER NOT NULL,
                updated_at        INTEGER NOT NULL
            );
            "#,
        )?;
        Ok(())
    }

    // ---------------- Projects ----------------

    pub fn list_projects(&self) -> Result<Vec<Project>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, root_path, default_branch, worktree_setup_script, settings_json,
                    sort_order, is_expanded, created_at, updated_at
             FROM projects
             ORDER BY sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            let settings_str: String = r.get(5)?;
            Ok(Project {
                id: r.get(0)?,
                name: r.get(1)?,
                root_path: r.get(2)?,
                default_branch: r.get(3)?,
                worktree_setup_script: r.get(4)?,
                settings_json: serde_json::from_str(&settings_str)
                    .unwrap_or(serde_json::json!({})),
                sort_order: r.get(6)?,
                is_expanded: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(Into::into)
    }

    pub fn get_project(&self, project_id: &str) -> Result<Option<Project>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, root_path, default_branch, worktree_setup_script, settings_json,
                    sort_order, is_expanded, created_at, updated_at
             FROM projects WHERE id = ?1",
        )?;
        stmt.query_row(params![project_id], |r| {
            let settings_str: String = r.get(5)?;
            Ok(Project {
                id: r.get(0)?,
                name: r.get(1)?,
                root_path: r.get(2)?,
                default_branch: r.get(3)?,
                worktree_setup_script: r.get(4)?,
                settings_json: serde_json::from_str(&settings_str)
                    .unwrap_or(serde_json::json!({})),
                sort_order: r.get(6)?,
                is_expanded: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        })
        .optional()
        .map_err(Into::into)
    }

    pub fn add_or_get_project(
        &self,
        name: &str,
        root_path: &str,
        default_branch: Option<&str>,
    ) -> Result<Project> {
        {
            let conn = self.conn.lock().unwrap();
            let existing: Option<String> = conn
                .query_row(
                    "SELECT id FROM projects WHERE root_path = ?1",
                    params![root_path],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(id) = existing {
                drop(conn);
                return self
                    .get_project(&id)?
                    .ok_or_else(|| anyhow::anyhow!("Project vanished"));
            }
            let id = Self::new_id();
            let now = Self::now_ms();
            conn.execute(
                "INSERT INTO projects (id, name, root_path, default_branch, settings_json, sort_order, is_expanded, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, '{}', 0, 1, ?5, ?5)",
                params![id, name, root_path, default_branch, now],
            )?;
            drop(conn);
            self.get_project(&id)?
                .ok_or_else(|| anyhow::anyhow!("Failed to load inserted project"))
        }
    }

    pub fn update_project(
        &self,
        project_id: &str,
        name: Option<&str>,
        worktree_setup_script: Option<&str>,
        settings_json: Option<&serde_json::Value>,
        is_expanded: Option<bool>,
    ) -> Result<Project> {
        let current = self
            .get_project(project_id)?
            .ok_or_else(|| anyhow::anyhow!("Project not found: {project_id}"))?;
        let now = Self::now_ms();
        let new_name = name.unwrap_or(&current.name);
        let new_script = match worktree_setup_script {
            Some(s) => Some(s.to_string()),
            None => current.worktree_setup_script.clone(),
        };
        let new_settings = settings_json
            .cloned()
            .unwrap_or(current.settings_json.clone());
        let new_expanded = is_expanded.unwrap_or(current.is_expanded);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE projects
             SET name = ?2, worktree_setup_script = ?3, settings_json = ?4, is_expanded = ?5, updated_at = ?6
             WHERE id = ?1",
            params![
                project_id,
                new_name,
                new_script,
                serde_json::to_string(&new_settings)?,
                if new_expanded { 1 } else { 0 },
                now
            ],
        )?;
        drop(conn);
        self.get_project(project_id)?
            .ok_or_else(|| anyhow::anyhow!("Project not found after update"))
    }

    pub fn remove_project(&self, project_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM fts_search WHERE project_id = ?1", params![project_id])?;
        conn.execute("DELETE FROM projects WHERE id = ?1", params![project_id])?;
        Ok(())
    }

    // ---------------- Worktrees ----------------

    pub fn insert_worktree(&self, wt: &WorktreeRecord) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO worktrees (id, project_id, branch_name, base_ref, worktree_path, status, disk_bytes, created_at, last_used_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                wt.id,
                wt.project_id,
                wt.branch_name,
                wt.base_ref,
                wt.worktree_path,
                wt.status,
                wt.disk_bytes,
                wt.created_at,
                wt.last_used_at
            ],
        )?;
        Ok(())
    }

    pub fn get_worktree(&self, wt_id: &str) -> Result<Option<WorktreeRecord>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, project_id, branch_name, base_ref, worktree_path, status, disk_bytes, created_at, last_used_at
             FROM worktrees WHERE id = ?1",
            params![wt_id],
            |r| {
                Ok(WorktreeRecord {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    branch_name: r.get(2)?,
                    base_ref: r.get(3)?,
                    worktree_path: r.get(4)?,
                    status: r.get(5)?,
                    disk_bytes: r.get(6)?,
                    created_at: r.get(7)?,
                    last_used_at: r.get(8)?,
                })
            },
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_worktrees(&self, project_id: Option<&str>) -> Result<Vec<WorktreeRecord>> {
        let conn = self.conn.lock().unwrap();
        let sql = if project_id.is_some() {
            "SELECT id, project_id, branch_name, base_ref, worktree_path, status, disk_bytes, created_at, last_used_at
             FROM worktrees WHERE project_id = ?1 AND status != 'cleaned' ORDER BY last_used_at DESC"
        } else {
            "SELECT id, project_id, branch_name, base_ref, worktree_path, status, disk_bytes, created_at, last_used_at
             FROM worktrees WHERE status != 'cleaned' ORDER BY last_used_at DESC"
        };
        let mut stmt = conn.prepare(sql)?;
        let mapper = |r: &rusqlite::Row<'_>| {
            Ok(WorktreeRecord {
                id: r.get(0)?,
                project_id: r.get(1)?,
                branch_name: r.get(2)?,
                base_ref: r.get(3)?,
                worktree_path: r.get(4)?,
                status: r.get(5)?,
                disk_bytes: r.get(6)?,
                created_at: r.get(7)?,
                last_used_at: r.get(8)?,
            })
        };
        let rows = if let Some(pid) = project_id {
            stmt.query_map(params![pid], mapper)?
                .collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            stmt.query_map([], mapper)?
                .collect::<rusqlite::Result<Vec<_>>>()?
        };
        Ok(rows)
    }

    pub fn update_worktree_status(&self, wt_id: &str, status: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE worktrees SET status = ?2, last_used_at = ?3 WHERE id = ?1",
            params![wt_id, status, Self::now_ms()],
        )?;
        Ok(())
    }

    // ---------------- Threads ----------------

    fn row_to_thread(r: &rusqlite::Row<'_>) -> rusqlite::Result<Thread> {
        Ok(Thread {
            id: r.get(0)?,
            project_id: r.get(1)?,
            title: r.get(2)?,
            env_type: r.get(3)?,
            cwd: r.get(4)?,
            worktree_id: r.get(5)?,
            worktree_branch: r.get(6)?,
            driver_kind: r.get(7)?,
            external_session_id: r.get(8)?,
            model: r.get(9)?,
            effort: r.get(10)?,
            agent_mode: r.get(11)?,
            agent_profile: r.get(12)?,
            sandbox_enabled: r.get::<_, i64>(13)? != 0,
            follow_up_behavior: r.get(14)?,
            status: r.get(15)?,
            has_unread: r.get::<_, i64>(16)? != 0,
            is_pinned: r.get::<_, i64>(17)? != 0,
            is_archived: r.get::<_, i64>(18)? != 0,
            automation_run_id: r.get(19)?,
            last_active_at: r.get(20)?,
            created_at: r.get(21)?,
        })
    }

    pub fn create_thread(&self, t: &Thread) -> Result<Thread> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO threads (
                id, project_id, title, env_type, cwd, worktree_id, driver_kind, external_session_id,
                model, effort, agent_mode, agent_profile, sandbox_enabled, follow_up_behavior,
                status, has_unread, is_pinned, is_archived, automation_run_id, last_active_at, created_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                ?9, ?10, ?11, ?12, ?13, ?14,
                ?15, ?16, ?17, ?18, ?19, ?20, ?21
            )",
            params![
                t.id,
                t.project_id,
                t.title,
                t.env_type,
                t.cwd,
                t.worktree_id,
                t.driver_kind,
                t.external_session_id,
                t.model,
                t.effort,
                t.agent_mode,
                t.agent_profile,
                if t.sandbox_enabled { 1 } else { 0 },
                t.follow_up_behavior,
                t.status,
                if t.has_unread { 1 } else { 0 },
                if t.is_pinned { 1 } else { 0 },
                if t.is_archived { 1 } else { 0 },
                t.automation_run_id,
                t.last_active_at,
                t.created_at
            ],
        )?;
        conn.execute(
            "INSERT INTO fts_search (entity_type, entity_id, project_id, thread_id, title, body)
             VALUES ('thread', ?1, ?2, ?1, ?3, '')",
            params![t.id, t.project_id, t.title],
        )?;
        drop(conn);
        self.get_thread(&t.id)?
            .ok_or_else(|| anyhow::anyhow!("Failed to read created thread"))
    }

    pub fn get_thread(&self, thread_id: &str) -> Result<Option<Thread>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT t.id, t.project_id, t.title, t.env_type, t.cwd, t.worktree_id, w.branch_name,
                    t.driver_kind, t.external_session_id, t.model, t.effort, t.agent_mode,
                    t.agent_profile, t.sandbox_enabled, t.follow_up_behavior, t.status,
                    t.has_unread, t.is_pinned, t.is_archived, t.automation_run_id,
                    t.last_active_at, t.created_at
             FROM threads t
             LEFT JOIN worktrees w ON t.worktree_id = w.id
             WHERE t.id = ?1",
            params![thread_id],
            Self::row_to_thread,
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn list_threads(&self, include_archived: bool) -> Result<Vec<Thread>> {
        let conn = self.conn.lock().unwrap();
        let sql = if include_archived {
            "SELECT t.id, t.project_id, t.title, t.env_type, t.cwd, t.worktree_id, w.branch_name,
                    t.driver_kind, t.external_session_id, t.model, t.effort, t.agent_mode,
                    t.agent_profile, t.sandbox_enabled, t.follow_up_behavior, t.status,
                    t.has_unread, t.is_pinned, t.is_archived, t.automation_run_id,
                    t.last_active_at, t.created_at
             FROM threads t
             LEFT JOIN worktrees w ON t.worktree_id = w.id
             ORDER BY t.is_pinned DESC, t.last_active_at DESC"
        } else {
            "SELECT t.id, t.project_id, t.title, t.env_type, t.cwd, t.worktree_id, w.branch_name,
                    t.driver_kind, t.external_session_id, t.model, t.effort, t.agent_mode,
                    t.agent_profile, t.sandbox_enabled, t.follow_up_behavior, t.status,
                    t.has_unread, t.is_pinned, t.is_archived, t.automation_run_id,
                    t.last_active_at, t.created_at
             FROM threads t
             LEFT JOIN worktrees w ON t.worktree_id = w.id
             WHERE t.is_archived = 0
             ORDER BY t.is_pinned DESC, t.last_active_at DESC"
        };
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt
            .query_map([], Self::row_to_thread)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn update_thread_status(
        &self,
        thread_id: &str,
        status: &str,
        has_unread: Option<bool>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let now = Self::now_ms();
        if let Some(unread) = has_unread {
            conn.execute(
                "UPDATE threads SET status = ?2, has_unread = ?3, last_active_at = ?4 WHERE id = ?1",
                params![thread_id, status, if unread { 1 } else { 0 }, now],
            )?;
        } else {
            conn.execute(
                "UPDATE threads SET status = ?2, last_active_at = ?3 WHERE id = ?1",
                params![thread_id, status, now],
            )?;
        }
        Ok(())
    }

    pub fn update_thread_metadata(
        &self,
        thread_id: &str,
        title: Option<&str>,
        is_pinned: Option<bool>,
        is_archived: Option<bool>,
        has_unread: Option<bool>,
        model: Option<&str>,
        effort: Option<&str>,
        agent_mode: Option<&str>,
        agent_profile: Option<&str>,
        sandbox_enabled: Option<bool>,
        follow_up_behavior: Option<&str>,
    ) -> Result<Thread> {
        let cur = self
            .get_thread(thread_id)?
            .ok_or_else(|| anyhow::anyhow!("Thread not found: {thread_id}"))?;
        let new_title = title.unwrap_or(&cur.title);
        let new_pinned = is_pinned.unwrap_or(cur.is_pinned);
        let new_archived = is_archived.unwrap_or(cur.is_archived);
        let new_unread = has_unread.unwrap_or(cur.has_unread);
        let new_model = model.map(|s| s.to_string()).or(cur.model);
        let new_effort = effort.map(|s| s.to_string()).or(cur.effort);
        let new_mode = agent_mode.unwrap_or(&cur.agent_mode);
        let new_profile = agent_profile.map(|s| s.to_string()).or(cur.agent_profile);
        let new_sandbox = sandbox_enabled.unwrap_or(cur.sandbox_enabled);
        let new_followup = follow_up_behavior.unwrap_or(&cur.follow_up_behavior);

        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE threads
             SET title = ?2, is_pinned = ?3, is_archived = ?4, has_unread = ?5,
                 model = ?6, effort = ?7, agent_mode = ?8, agent_profile = ?9,
                 sandbox_enabled = ?10, follow_up_behavior = ?11
             WHERE id = ?1",
            params![
                thread_id,
                new_title,
                if new_pinned { 1 } else { 0 },
                if new_archived { 1 } else { 0 },
                if new_unread { 1 } else { 0 },
                new_model,
                new_effort,
                new_mode,
                new_profile,
                if new_sandbox { 1 } else { 0 },
                new_followup
            ],
        )?;
        if title.is_some() {
            conn.execute(
                "UPDATE fts_search SET title = ?2 WHERE entity_type = 'thread' AND entity_id = ?1",
                params![thread_id, new_title],
            )?;
        }
        drop(conn);
        self.get_thread(thread_id)?
            .ok_or_else(|| anyhow::anyhow!("Thread vanished after update"))
    }

    pub fn update_thread_env_binding(
        &self,
        thread_id: &str,
        env_type: &str,
        cwd: &str,
        worktree_id: Option<&str>,
    ) -> Result<Thread> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE threads SET env_type = ?2, cwd = ?3, worktree_id = ?4, external_session_id = NULL, last_active_at = ?5 WHERE id = ?1",
            params![thread_id, env_type, cwd, worktree_id, Self::now_ms()],
        )?;
        drop(conn);
        self.get_thread(thread_id)?
            .ok_or_else(|| anyhow::anyhow!("Thread not found after env update"))
    }

    pub fn set_thread_external_session(
        &self,
        thread_id: &str,
        driver_kind: &str,
        session_id: &str,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE threads SET driver_kind = ?2, external_session_id = ?3 WHERE id = ?1",
            params![thread_id, driver_kind, session_id],
        )?;
        Ok(())
    }

    pub fn delete_thread(&self, thread_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM fts_search WHERE thread_id = ?1", params![thread_id])?;
        conn.execute("DELETE FROM threads WHERE id = ?1", params![thread_id])?;
        Ok(())
    }

    // ---------------- Messages & Tool Calls ----------------

    pub fn next_turn_index(&self, thread_id: &str) -> Result<u32> {
        let conn = self.conn.lock().unwrap();
        let max_turn: Option<u32> = conn.query_row(
            "SELECT MAX(turn_index) FROM messages WHERE thread_id = ?1",
            params![thread_id],
            |r| r.get(0),
        )?;
        Ok(max_turn.map(|n| n + 1).unwrap_or(1))
    }

    pub fn insert_message(
        &self,
        project_id: &str,
        thread_title: &str,
        msg: &MessageRecord,
        plain_text_for_fts: &str,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let content_str = serde_json::to_string(&msg.content_json)?;
        let plan_str = if msg.plan_steps.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&msg.plan_steps)?)
        };
        let usage_str = msg
            .usage
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        conn.execute(
            "INSERT INTO messages (
                id, thread_id, turn_index, role, content_json, thoughts_text,
                plan_json, pre_turn_tree, post_turn_tree, usage_json, stop_reason, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                msg.id,
                msg.thread_id,
                msg.turn_index,
                msg.role,
                content_str,
                msg.thoughts_text,
                plan_str,
                msg.pre_turn_tree,
                msg.post_turn_tree,
                usage_str,
                msg.stop_reason,
                msg.created_at
            ],
        )?;

        if !plain_text_for_fts.trim().is_empty() {
            conn.execute(
                "INSERT INTO fts_search (entity_type, entity_id, project_id, thread_id, title, body)
                 VALUES ('message', ?1, ?2, ?3, ?4, ?5)",
                params![msg.id, project_id, msg.thread_id, thread_title, plain_text_for_fts],
            )?;
        }
        Ok(())
    }

    pub fn finalize_assistant_message(
        &self,
        project_id: &str,
        thread_id: &str,
        thread_title: &str,
        message_id: &str,
        text: &str,
        thoughts: Option<&str>,
        plan_steps: &[PlanStep],
        post_turn_tree: Option<&str>,
        usage: Option<&TokenUsage>,
        stop_reason: &str,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let content_json = serde_json::json!({ "text": text });
        let plan_str = if plan_steps.is_empty() {
            None
        } else {
            Some(serde_json::to_string(plan_steps)?)
        };
        let usage_str = usage.map(serde_json::to_string).transpose()?;
        conn.execute(
            "UPDATE messages
             SET content_json = ?2, thoughts_text = ?3, plan_json = ?4,
                 post_turn_tree = ?5, usage_json = ?6, stop_reason = ?7
             WHERE id = ?1",
            params![
                message_id,
                serde_json::to_string(&content_json)?,
                thoughts,
                plan_str,
                post_turn_tree,
                usage_str,
                stop_reason
            ],
        )?;
        if !text.trim().is_empty() {
            conn.execute(
                "INSERT INTO fts_search (entity_type, entity_id, project_id, thread_id, title, body)
                 VALUES ('message', ?1, ?2, ?3, ?4, ?5)",
                params![message_id, project_id, thread_id, thread_title, text],
            )?;
        }
        Ok(())
    }

    pub fn upsert_tool_call(&self, tc: &ToolCallRecord) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let input_str = tc
            .input_json
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        conn.execute(
            "INSERT INTO tool_calls (
                id, message_id, thread_id, external_call_id, kind, title, status,
                input_json, output_text, diff_preview, exit_code, started_at, finished_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                status = excluded.status,
                input_json = COALESCE(excluded.input_json, tool_calls.input_json),
                output_text = COALESCE(excluded.output_text, tool_calls.output_text),
                diff_preview = COALESCE(excluded.diff_preview, tool_calls.diff_preview),
                exit_code = COALESCE(excluded.exit_code, tool_calls.exit_code),
                finished_at = COALESCE(excluded.finished_at, tool_calls.finished_at)",
            params![
                tc.id,
                tc.message_id,
                tc.thread_id,
                tc.external_call_id,
                tc.kind,
                tc.title,
                tc.status,
                input_str,
                tc.output_text,
                tc.diff_preview,
                tc.exit_code,
                tc.started_at,
                tc.finished_at
            ],
        )?;
        Ok(())
    }

    pub fn list_messages(&self, thread_id: &str) -> Result<Vec<MessageRecord>> {
        let conn = self.conn.lock().unwrap();
        let mut tc_stmt = conn.prepare(
            "SELECT id, message_id, thread_id, external_call_id, kind, title, status,
                    input_json, output_text, diff_preview, exit_code, started_at, finished_at
             FROM tool_calls
             WHERE thread_id = ?1
             ORDER BY started_at ASC",
        )?;
        let all_tcs = tc_stmt
            .query_map(params![thread_id], |r| {
                let input_str: Option<String> = r.get(7)?;
                Ok(ToolCallRecord {
                    id: r.get(0)?,
                    message_id: r.get(1)?,
                    thread_id: r.get(2)?,
                    external_call_id: r.get(3)?,
                    kind: r.get(4)?,
                    title: r.get(5)?,
                    status: r.get(6)?,
                    input_json: input_str
                        .and_then(|s| serde_json::from_str(&s).ok()),
                    output_text: r.get(8)?,
                    diff_preview: r.get(9)?,
                    exit_code: r.get(10)?,
                    started_at: r.get(11)?,
                    finished_at: r.get(12)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        let mut stmt = conn.prepare(
            "SELECT id, thread_id, turn_index, role, content_json, thoughts_text,
                    plan_json, pre_turn_tree, post_turn_tree, usage_json, stop_reason, created_at
             FROM messages
             WHERE thread_id = ?1
             ORDER BY turn_index ASC, created_at ASC",
        )?;
        let msgs = stmt
            .query_map(params![thread_id], |r| {
                let id: String = r.get(0)?;
                let content_str: String = r.get(4)?;
                let plan_str: Option<String> = r.get(6)?;
                let usage_str: Option<String> = r.get(9)?;
                let msg_tcs = all_tcs
                    .iter()
                    .filter(|tc| tc.message_id == id)
                    .cloned()
                    .collect();
                Ok(MessageRecord {
                    id,
                    thread_id: r.get(1)?,
                    turn_index: r.get(2)?,
                    role: r.get(3)?,
                    content_json: serde_json::from_str(&content_str)
                        .unwrap_or(serde_json::json!({ "text": content_str })),
                    thoughts_text: r.get(5)?,
                    plan_steps: plan_str
                        .and_then(|s| serde_json::from_str(&s).ok())
                        .unwrap_or_default(),
                    tool_calls: msg_tcs,
                    pre_turn_tree: r.get(7)?,
                    post_turn_tree: r.get(8)?,
                    usage: usage_str.and_then(|s| serde_json::from_str(&s).ok()),
                    stop_reason: r.get(10)?,
                    created_at: r.get(11)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(msgs)
    }

    pub fn delete_messages_from_turn(&self, thread_id: &str, from_turn_index: u32) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let pre_tree: Option<String> = conn
            .query_row(
                "SELECT pre_turn_tree FROM messages
                 WHERE thread_id = ?1 AND turn_index >= ?2 AND pre_turn_tree IS NOT NULL
                 ORDER BY turn_index ASC LIMIT 1",
                params![thread_id, from_turn_index],
                |r| r.get(0),
            )
            .optional()?
            .flatten();

        conn.execute(
            "DELETE FROM messages WHERE thread_id = ?1 AND turn_index >= ?2",
            params![thread_id, from_turn_index],
        )?;
        Ok(pre_tree)
    }

    // ---------------- Review Comments ----------------

    pub fn list_review_comments(&self, thread_id: &str) -> Result<Vec<ReviewComment>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, thread_id, file_path, side, start_line, end_line, body, status, created_at
             FROM review_comments WHERE thread_id = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt
            .query_map(params![thread_id], |r| {
                Ok(ReviewComment {
                    id: r.get(0)?,
                    thread_id: r.get(1)?,
                    file_path: r.get(2)?,
                    side: r.get(3)?,
                    start_line: r.get(4)?,
                    end_line: r.get(5)?,
                    body: r.get(6)?,
                    status: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn add_review_comment(&self, c: &ReviewComment) -> Result<ReviewComment> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO review_comments (id, thread_id, file_path, side, start_line, end_line, body, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                c.id,
                c.thread_id,
                c.file_path,
                c.side,
                c.start_line,
                c.end_line,
                c.body,
                c.status,
                c.created_at
            ],
        )?;
        Ok(c.clone())
    }

    pub fn update_review_comment_status(&self, comment_id: &str, status: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE review_comments SET status = ?2 WHERE id = ?1",
            params![comment_id, status],
        )?;
        Ok(())
    }

    pub fn delete_review_comment(&self, comment_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM review_comments WHERE id = ?1", params![comment_id])?;
        Ok(())
    }

    // ---------------- Automations & Triage ----------------

    pub fn list_automations(&self) -> Result<Vec<Automation>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, project_id, cron_expr, timezone, enabled, use_worktree, base_branch,
                    prompt_template, skill_names, model, effort, agent_mode, sandbox_enabled,
                    timeout_secs, next_run_at, created_at, updated_at
             FROM automations ORDER BY created_at DESC",
        )?;
        let rows = stmt
            .query_map([], |r| {
                let skills_str: String = r.get(9)?;
                Ok(Automation {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    project_id: r.get(2)?,
                    cron_expr: r.get(3)?,
                    timezone: r.get(4)?,
                    enabled: r.get::<_, i64>(5)? != 0,
                    use_worktree: r.get::<_, i64>(6)? != 0,
                    base_branch: r.get(7)?,
                    prompt_template: r.get(8)?,
                    skill_names: serde_json::from_str(&skills_str).unwrap_or_default(),
                    model: r.get(10)?,
                    effort: r.get(11)?,
                    agent_mode: r.get(12)?,
                    sandbox_enabled: r.get::<_, i64>(13)? != 0,
                    timeout_secs: r.get::<_, i64>(14)? as u64,
                    next_run_at: r.get(15)?,
                    created_at: r.get(16)?,
                    updated_at: r.get(17)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn upsert_automation(&self, a: &Automation) -> Result<Automation> {
        let conn = self.conn.lock().unwrap();
        let skills_str = serde_json::to_string(&a.skill_names)?;
        conn.execute(
            "INSERT INTO automations (
                id, name, project_id, cron_expr, timezone, enabled, use_worktree, base_branch,
                prompt_template, skill_names, model, effort, agent_mode, sandbox_enabled,
                timeout_secs, next_run_at, created_at, updated_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                ?9, ?10, ?11, ?12, ?13, ?14,
                ?15, ?16, ?17, ?18
            )
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                project_id = excluded.project_id,
                cron_expr = excluded.cron_expr,
                timezone = excluded.timezone,
                enabled = excluded.enabled,
                use_worktree = excluded.use_worktree,
                base_branch = excluded.base_branch,
                prompt_template = excluded.prompt_template,
                skill_names = excluded.skill_names,
                model = excluded.model,
                effort = excluded.effort,
                agent_mode = excluded.agent_mode,
                sandbox_enabled = excluded.sandbox_enabled,
                timeout_secs = excluded.timeout_secs,
                next_run_at = excluded.next_run_at,
                updated_at = excluded.updated_at",
            params![
                a.id,
                a.name,
                a.project_id,
                a.cron_expr,
                a.timezone,
                if a.enabled { 1 } else { 0 },
                if a.use_worktree { 1 } else { 0 },
                a.base_branch,
                a.prompt_template,
                skills_str,
                a.model,
                a.effort,
                a.agent_mode,
                if a.sandbox_enabled { 1 } else { 0 },
                a.timeout_secs as i64,
                a.next_run_at,
                a.created_at,
                a.updated_at
            ],
        )?;
        Ok(a.clone())
    }

    pub fn update_automation_next_run(&self, automation_id: &str, next_run_at: Option<i64>) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE automations SET next_run_at = ?2 WHERE id = ?1",
            params![automation_id, next_run_at],
        )?;
        Ok(())
    }

    pub fn delete_automation(&self, automation_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM automations WHERE id = ?1", params![automation_id])?;
        Ok(())
    }

    pub fn insert_automation_run(&self, run: &AutomationRun) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let diff_str = run
            .diff_stats_json
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        conn.execute(
            "INSERT INTO automation_runs (
                id, automation_id, thread_id, status, triage_state,
                summary_md, diff_stats_json, error_message, started_at, finished_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                run.id,
                run.automation_id,
                run.thread_id,
                run.status,
                run.triage_state,
                run.summary_md,
                diff_str,
                run.error_message,
                run.started_at,
                run.finished_at
            ],
        )?;
        Ok(())
    }

    pub fn complete_automation_run(
        &self,
        run_id: &str,
        status: &str,
        triage_state: &str,
        summary_md: Option<&str>,
        diff_stats: Option<&serde_json::Value>,
        error_message: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let diff_str = diff_stats.map(serde_json::to_string).transpose()?;
        conn.execute(
            "UPDATE automation_runs
             SET status = ?2, triage_state = ?3, summary_md = ?4, diff_stats_json = ?5,
                 error_message = ?6, finished_at = ?7
             WHERE id = ?1",
            params![
                run_id,
                status,
                triage_state,
                summary_md,
                diff_str,
                error_message,
                Self::now_ms()
            ],
        )?;
        Ok(())
    }

    pub fn list_triage_runs(&self, triage_filter: Option<&str>) -> Result<Vec<AutomationRun>> {
        let conn = self.conn.lock().unwrap();
        let base_sql = "SELECT r.id, r.automation_id, a.name, a.project_id, p.name, r.thread_id,
                               r.status, r.triage_state, r.summary_md, r.diff_stats_json,
                               r.error_message, r.started_at, r.finished_at
                        FROM automation_runs r
                        JOIN automations a ON r.automation_id = a.id
                        JOIN projects p ON a.project_id = p.id";
        let sql = if triage_filter.is_some() {
            format!("{base_sql} WHERE r.triage_state = ?1 ORDER BY r.started_at DESC LIMIT 100")
        } else {
            format!("{base_sql} ORDER BY r.started_at DESC LIMIT 100")
        };
        let mut stmt = conn.prepare(&sql)?;
        let mapper = |r: &rusqlite::Row<'_>| {
            let diff_str: Option<String> = r.get(9)?;
            Ok(AutomationRun {
                id: r.get(0)?,
                automation_id: r.get(1)?,
                automation_name: r.get(2)?,
                project_id: r.get(3)?,
                project_name: r.get(4)?,
                thread_id: r.get(5)?,
                status: r.get(6)?,
                triage_state: r.get(7)?,
                summary_md: r.get(8)?,
                diff_stats_json: diff_str.and_then(|s| serde_json::from_str(&s).ok()),
                error_message: r.get(10)?,
                started_at: r.get(11)?,
                finished_at: r.get(12)?,
            })
        };
        let rows = if let Some(f) = triage_filter {
            stmt.query_map(params![f], mapper)?
                .collect::<rusqlite::Result<Vec<_>>>()?
        } else {
            stmt.query_map([], mapper)?
                .collect::<rusqlite::Result<Vec<_>>>()?
        };
        Ok(rows)
    }

    pub fn update_triage_state(&self, run_id: &str, triage_state: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE automation_runs SET triage_state = ?2 WHERE id = ?1",
            params![run_id, triage_state],
        )?;
        Ok(())
    }

    // ---------------- FTS5 Full-Text Search ----------------

    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        // Escape FTS5 special characters by wrapping tokens in double quotes
        let safe_query = trimmed
            .split_whitespace()
            .map(|tok| format!("\"{}\"*", tok.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" AND ");

        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT entity_type, entity_id, project_id, thread_id, title,
                    snippet(fts_search, 5, '[', ']', '…', 18)
             FROM fts_search
             WHERE fts_search MATCH ?1
             ORDER BY rank
             LIMIT ?2",
        )?;
        let hits = stmt
            .query_map(params![safe_query, limit as i64], |r| {
                Ok(SearchHit {
                    entity_type: r.get(0)?,
                    entity_id: r.get(1)?,
                    project_id: r.get(2)?,
                    thread_id: r.get(3)?,
                    title: r.get(4)?,
                    snippet: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(hits)
    }

    // ---------------- Remembered SSH Hosts ----------------

    pub fn list_ssh_hosts(&self) -> Result<Vec<SshHostRecord>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, label, host, port, username, identity_file, remote_workdir,
                    extra_args, last_connected_at, created_at, updated_at
             FROM ssh_hosts
             ORDER BY COALESCE(last_connected_at, 0) DESC, updated_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SshHostRecord {
                id: r.get(0)?,
                label: r.get(1)?,
                host: r.get(2)?,
                port: r.get::<_, u16>(3).unwrap_or(22),
                username: r.get(4)?,
                identity_file: r.get(5)?,
                remote_workdir: r.get(6)?,
                extra_args: r.get(7)?,
                last_connected_at: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(Into::into)
    }

    pub fn get_ssh_host(&self, host_id: &str) -> Result<Option<SshHostRecord>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT id, label, host, port, username, identity_file, remote_workdir,
                    extra_args, last_connected_at, created_at, updated_at
             FROM ssh_hosts WHERE id = ?1",
            params![host_id],
            |r| {
                Ok(SshHostRecord {
                    id: r.get(0)?,
                    label: r.get(1)?,
                    host: r.get(2)?,
                    port: r.get::<_, u16>(3).unwrap_or(22),
                    username: r.get(4)?,
                    identity_file: r.get(5)?,
                    remote_workdir: r.get(6)?,
                    extra_args: r.get(7)?,
                    last_connected_at: r.get(8)?,
                    created_at: r.get(9)?,
                    updated_at: r.get(10)?,
                })
            },
        )
        .optional()
        .map_err(Into::into)
    }

    pub fn upsert_ssh_host(&self, item: &SshHostRecord) -> Result<SshHostRecord> {
        let now = Self::now_ms();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO ssh_hosts (
                id, label, host, port, username, identity_file, remote_workdir,
                extra_args, last_connected_at, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
                label = excluded.label,
                host = excluded.host,
                port = excluded.port,
                username = excluded.username,
                identity_file = excluded.identity_file,
                remote_workdir = excluded.remote_workdir,
                extra_args = excluded.extra_args,
                updated_at = ?11",
            params![
                item.id,
                item.label,
                item.host,
                item.port as i64,
                item.username,
                item.identity_file,
                item.remote_workdir,
                item.extra_args,
                item.last_connected_at,
                item.created_at,
                now
            ],
        )?;
        drop(conn);
        self.get_ssh_host(&item.id)?
            .ok_or_else(|| anyhow::anyhow!("Failed to load saved SSH host"))
    }

    pub fn touch_ssh_host_connected(&self, host_id: &str) -> Result<()> {
        let now = Self::now_ms();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE ssh_hosts SET last_connected_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![host_id, now],
        )?;
        Ok(())
    }

    pub fn delete_ssh_host(&self, host_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM ssh_hosts WHERE id = ?1", params![host_id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn test_sqlite_store_crud_and_fts() {
        let dir = tempdir().unwrap();
        let store = SqliteStore::open(&dir.path().join("state.db")).unwrap();

        let proj = store
            .add_or_get_project("ZeroG", "/tmp/zerog", Some("main"))
            .unwrap();
        assert_eq!(proj.name, "ZeroG");

        let thread = Thread {
            id: SqliteStore::new_id(),
            project_id: proj.id.clone(),
            title: "Implement Worktree Handoff".to_string(),
            env_type: "local".to_string(),
            cwd: "/tmp/zerog".to_string(),
            worktree_id: None,
            worktree_branch: None,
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
            is_pinned: true,
            is_archived: false,
            automation_run_id: None,
            last_active_at: SqliteStore::now_ms(),
            created_at: SqliteStore::now_ms(),
        };
        let created = store.create_thread(&thread).unwrap();
        assert!(created.is_pinned);

        let msg = MessageRecord {
            id: SqliteStore::new_id(),
            thread_id: created.id.clone(),
            turn_index: 1,
            role: "user".to_string(),
            content_json: serde_json::json!({ "text": "Please wire portable-pty into Tauri channel" }),
            thoughts_text: None,
            plan_steps: vec![],
            tool_calls: vec![],
            pre_turn_tree: Some("abc1234".to_string()),
            post_turn_tree: None,
            usage: None,
            stop_reason: None,
            created_at: SqliteStore::now_ms(),
        };
        store
            .insert_message(
                &proj.id,
                &created.title,
                &msg,
                "Please wire portable-pty into Tauri channel",
            )
            .unwrap();

        let hits = store.search("portable", 10).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].thread_id, created.id);
    }
}
