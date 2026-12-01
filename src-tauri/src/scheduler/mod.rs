use crate::agent::stream_json_driver::run_stream_json_turn;
use crate::agent::supervisor::AgentSupervisor;
use crate::git::{create_managed_worktree, get_repo_status};
use crate::storage::models::{Automation, AutomationRun, MessageRecord, Thread};
use crate::storage::SqliteStore;
use anyhow::Result;
use chrono::{Local, Utc};
use cron::Schedule;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{mpsc, Semaphore};

#[derive(Clone)]
pub struct AutomationScheduler {
    store: SqliteStore,
    supervisor: AgentSupervisor,
    worktrees_dir: PathBuf,
    semaphore: Arc<Semaphore>,
}

impl AutomationScheduler {
    pub fn new(store: SqliteStore, supervisor: AgentSupervisor, worktrees_dir: PathBuf) -> Self {
        Self {
            store,
            supervisor,
            worktrees_dir,
            semaphore: Arc::new(Semaphore::new(2)),
        }
    }

    /// Parse standard 5-field (`0 9 * * 1-5`) or 6/7-field cron expression into next epoch ms.
    pub fn compute_next_run_ms(cron_expr: &str) -> Option<i64> {
        let parts: Vec<&str> = cron_expr.split_whitespace().collect();
        let normalized = if parts.len() == 5 {
            format!("0 {}", cron_expr.trim())
        } else {
            cron_expr.trim().to_string()
        };
        let schedule = Schedule::from_str(&normalized).ok()?;
        let next = schedule.upcoming(Local).next()?;
        Some(next.with_timezone(&Utc).timestamp_millis())
    }

    pub fn start_background_loop(&self, app: AppHandle) {
        let sched = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(20));
            loop {
                interval.tick().await;
                let now = SqliteStore::now_ms();
                let Ok(list) = sched.store.list_automations() else {
                    continue;
                };
                for auto in list {
                    if !auto.enabled {
                        continue;
                    }
                    match auto.next_run_at {
                        Some(due) if due <= now => {
                            let next = Self::compute_next_run_ms(&auto.cron_expr);
                            let _ = sched.store.update_automation_next_run(&auto.id, next);
                            let s_clone = sched.clone();
                            let app_clone = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = s_clone.execute_automation(app_clone, auto).await;
                            });
                        }
                        None => {
                            let next = Self::compute_next_run_ms(&auto.cron_expr);
                            let _ = sched.store.update_automation_next_run(&auto.id, next);
                        }
                        _ => {}
                    }
                }
            }
        });
    }

    pub async fn trigger_now(&self, app: AppHandle, automation_id: &str) -> Result<String> {
        let list = self.store.list_automations()?;
        let auto = list
            .into_iter()
            .find(|a| a.id == automation_id)
            .ok_or_else(|| anyhow::anyhow!("未找到 Automation: {automation_id}"))?;

        let sched = self.clone();
        let run_id = SqliteStore::new_id();
        let run_id_ret = run_id.clone();
        tauri::async_runtime::spawn(async move {
            let _ = sched
                .execute_automation_with_id(app, auto, Some(run_id))
                .await;
        });
        Ok(run_id_ret)
    }

    async fn execute_automation(&self, app: AppHandle, auto: Automation) -> Result<()> {
        self.execute_automation_with_id(app, auto, None).await
    }

    async fn execute_automation_with_id(
        &self,
        app: AppHandle,
        auto: Automation,
        explicit_run_id: Option<String>,
    ) -> Result<()> {
        let _permit = self.semaphore.acquire().await?;
        let project = self
            .store
            .get_project(&auto.project_id)?
            .ok_or_else(|| anyhow::anyhow!("Project not found"))?;

        let run_id = explicit_run_id.unwrap_or_else(SqliteStore::new_id);
        let now = SqliteStore::now_ms();

        // Provision isolated worktree if enabled
        let (env_type, cwd, wt_id, wt_branch) = if auto.use_worktree {
            match create_managed_worktree(
                &self.store,
                &self.worktrees_dir,
                &project,
                &format!("auto-{}", auto.name),
                auto.base_branch.as_deref(),
            ) {
                Ok(wt) => (
                    "worktree".to_string(),
                    wt.worktree_path,
                    Some(wt.id),
                    Some(wt.branch_name),
                ),
                Err(_) => ("local".to_string(), project.root_path.clone(), None, None),
            }
        } else {
            ("local".to_string(), project.root_path.clone(), None, None)
        };

        let thread = Thread {
            id: SqliteStore::new_id(),
            project_id: project.id.clone(),
            title: format!("[Auto] {}", auto.name),
            env_type,
            cwd: cwd.clone(),
            worktree_id: wt_id,
            worktree_branch: wt_branch,
            driver_kind: "stream_json".to_string(),
            external_session_id: None,
            model: auto.model.clone(),
            effort: auto.effort.clone(),
            agent_mode: auto.agent_mode.clone(),
            agent_profile: None,
            sandbox_enabled: auto.sandbox_enabled,
            follow_up_behavior: "queue".to_string(),
            status: "running".to_string(),
            has_unread: true,
            is_pinned: false,
            is_archived: false,
            automation_run_id: Some(run_id.clone()),
            last_active_at: now,
            created_at: now,
        };
        let thread = self.store.create_thread(&thread)?;

        let run_rec = AutomationRun {
            id: run_id.clone(),
            automation_id: auto.id.clone(),
            automation_name: Some(auto.name.clone()),
            project_id: Some(project.id.clone()),
            project_name: Some(project.name.clone()),
            thread_id: Some(thread.id.clone()),
            status: "running".to_string(),
            triage_state: "unread".to_string(),
            summary_md: None,
            diff_stats_json: None,
            error_message: None,
            started_at: now,
            finished_at: None,
        };
        self.store.insert_automation_run(&run_rec)?;
        let _ = app.emit("automation:run_updated", &run_rec);

        let mut prompt = auto.prompt_template.clone();
        if !auto.skill_names.is_empty() {
            let skills_hint = auto
                .skill_names
                .iter()
                .map(|s| format!("`{s}`"))
                .collect::<Vec<_>>()
                .join(", ");
            prompt = format!("请结合技能 {skills_hint} 执行以下自动化任务：\n\n{prompt}");
        }

        let user_msg = MessageRecord {
            id: SqliteStore::new_id(),
            thread_id: thread.id.clone(),
            turn_index: 1,
            role: "user".to_string(),
            content_json: serde_json::json!({ "text": prompt }),
            thoughts_text: None,
            plan_steps: vec![],
            tool_calls: vec![],
            pre_turn_tree: None,
            post_turn_tree: None,
            usage: None,
            stop_reason: None,
            created_at: now,
        };
        self.store
            .insert_message(&project.id, &thread.title, &user_msg, &prompt)?;

        let asst_msg_id = SqliteStore::new_id();
        let placeholder = MessageRecord {
            id: asst_msg_id.clone(),
            thread_id: thread.id.clone(),
            turn_index: 1,
            role: "assistant".to_string(),
            content_json: serde_json::json!({ "text": "" }),
            thoughts_text: None,
            plan_steps: vec![],
            tool_calls: vec![],
            pre_turn_tree: None,
            post_turn_tree: None,
            usage: None,
            stop_reason: None,
            created_at: now + 1,
        };
        self.store
            .insert_message(&project.id, &thread.title, &placeholder, "")?;

        let (_cancel_tx, cancel_rx) = mpsc::channel::<()>(1);
        let custom_bin = self.supervisor.get_custom_agy_bin();

        let timeout_dur = std::time::Duration::from_secs(auto.timeout_secs.max(30));
        let turn_res = tokio::time::timeout(
            timeout_dur,
            run_stream_json_turn(
                custom_bin,
                &thread,
                &[],
                &asst_msg_id,
                &prompt,
                &[],
                cancel_rx,
                |_evt| {},
            ),
        )
        .await;

        let repo_status = get_repo_status(std::path::Path::new(&cwd)).ok();
        let diff_stats = repo_status.map(|st| {
            serde_json::json!({
                "files": st.changed_files.len(),
                "added": st.total_additions,
                "deleted": st.total_deletions
            })
        });

        match turn_res {
            Ok(Ok(outcome)) => {
                let summary: String = outcome.full_text.chars().take(600).collect();
                let _ = self.store.finalize_assistant_message(
                    &project.id,
                    &thread.id,
                    &thread.title,
                    &asst_msg_id,
                    &outcome.full_text,
                    if outcome.full_thoughts.is_empty() {
                        None
                    } else {
                        Some(&outcome.full_thoughts)
                    },
                    &outcome.plan_steps,
                    None,
                    outcome.usage.as_ref(),
                    &outcome.stop_reason,
                );
                let _ = self.store.update_thread_status(&thread.id, "idle", Some(true));
                self.store.complete_automation_run(
                    &run_id,
                    "succeeded",
                    "unread",
                    Some(&summary),
                    diff_stats.as_ref(),
                    None,
                )?;
                let _ = app
                    .notification()
                    .builder()
                    .title(format!("自动化任务完成：{}", auto.name))
                    .body(summary.lines().next().unwrap_or("点击在 Triage 收件箱中审阅结果"))
                    .show();
            }
            Ok(Err(e)) => {
                let err_str = e.to_string();
                let _ = self.store.finalize_assistant_message(
                    &project.id,
                    &thread.id,
                    &thread.title,
                    &asst_msg_id,
                    &format!("⚠️ 自动化执行失败：{err_str}"),
                    None,
                    &[],
                    None,
                    None,
                    "error",
                );
                let _ = self.store.update_thread_status(&thread.id, "error", Some(true));
                self.store.complete_automation_run(
                    &run_id,
                    "failed",
                    "unread",
                    None,
                    diff_stats.as_ref(),
                    Some(&err_str),
                )?;
            }
            Err(_) => {
                let msg = format!("执行超时 (> {}s)", auto.timeout_secs);
                let _ = self.store.update_thread_status(&thread.id, "error", Some(true));
                self.store.complete_automation_run(
                    &run_id,
                    "failed",
                    "unread",
                    None,
                    diff_stats.as_ref(),
                    Some(&msg),
                )?;
            }
        }

        let _ = app.emit("automation:triage_unread", serde_json::json!({ "runId": run_id }));
        let _ = app.emit(
            "thread:status_changed",
            serde_json::json!({ "threadId": thread.id, "status": "idle" }),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_5_field_cron_normalization() {
        let next = AutomationScheduler::compute_next_run_ms("0 9 * * 1-5");
        assert!(next.is_some());
    }
}
