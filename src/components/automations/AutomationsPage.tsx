import React, { useEffect, useState } from "react";
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Inbox,
  PanelLeftOpen,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";
import {
  WindowControls,
  handleWindowHeaderMouseDown,
} from "@/components/layout/WindowControls";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";

const CRON_PRESETS = [
  { label: "工作日每天 09:00", expr: "0 9 * * 1-5" },
  { label: "每天凌晨 02:00 巡检", expr: "0 2 * * *" },
  { label: "每 6 小时执行一次", expr: "0 */6 * * *" },
  { label: "每周一 10:00 周报与依赖检查", expr: "0 10 * * 1" },
];

export const AutomationsPage: React.FC = () => {
  const {
    sidebarOpen,
    toggleSidebar,
    projects,
    automations,
    triageRuns,
    refreshAutomationsAndTriage,
    selectThread,
    showToast,
  } = useAppStore();

  const [tab, setTab] = useState<"triage" | "schedules">("triage");
  const [creating, setCreating] = useState(false);

  // Form state
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id || "");
  const [cronExpr, setCronExpr] = useState("0 9 * * 1-5");
  const [useWorktree, setUseWorktree] = useState(true);
  const [sandboxEnabled, setSandboxEnabled] = useState(true);
  const [promptTemplate, setPromptTemplate] = useState(
    "运行项目测试套件，检查近期提交是否有潜在问题并输出精简报告。"
  );

  useEffect(() => {
    refreshAutomationsAndTriage();
  }, []);

  useEffect(() => {
    if (!projectId && projects[0]) {
      setProjectId(projects[0].id);
    }
  }, [projects, projectId]);

  const handleSaveAutomation = async () => {
    if (!name.trim() || !projectId || !promptTemplate.trim()) {
      showToast("请完整填写任务名称、所属项目与执行 Prompt", "info");
      return;
    }
    try {
      await api.upsertAutomation({
        name: name.trim(),
        project_id: projectId,
        cron_expr: cronExpr.trim(),
        enabled: true,
        use_worktree: useWorktree,
        prompt_template: promptTemplate.trim(),
        skill_names: [],
        sandbox_enabled: sandboxEnabled,
      });
      setCreating(false);
      setName("");
      await refreshAutomationsAndTriage();
      showToast("已保存本地定时自动化任务", "success");
    } catch (e) {
      showToast(`保存失败: ${String(e)}`, "error");
    }
  };

  const handleRunNow = async (automationId: string) => {
    try {
      await api.runAutomationNow(automationId);
      showToast("已在后台启动自动化运行，完成后将推送至 Triage 收件箱", "success");
      setTimeout(() => refreshAutomationsAndTriage(), 800);
    } catch (e) {
      showToast(`触发失败: ${String(e)}`, "error");
    }
  };

  const handleToggleEnabled = async (auto: (typeof automations)[number]) => {
    await api.upsertAutomation({
      id: auto.id,
      name: auto.name,
      project_id: auto.project_id,
      cron_expr: auto.cron_expr,
      enabled: !auto.enabled,
      use_worktree: auto.use_worktree,
      base_branch: auto.base_branch,
      prompt_template: auto.prompt_template,
      skill_names: auto.skill_names,
      model: auto.model,
      effort: auto.effort,
      agent_mode: auto.agent_mode,
      sandbox_enabled: auto.sandbox_enabled,
      timeout_secs: auto.timeout_secs,
    });
    await refreshAutomationsAndTriage();
  };

  const handleTriageMark = async (
    runId: string,
    state: "reviewed" | "archived"
  ) => {
    await api.updateTriageState(runId, state);
    await refreshAutomationsAndTriage();
  };

  const visibleRuns = triageRuns.filter((r) => r.triage_state !== "archived");

  return (
    <div className="flex-1 h-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
      <header
        data-tauri-drag-region
        onMouseDown={handleWindowHeaderMouseDown}
        className="h-[52px] px-5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0 select-none"
      >
        <div className="flex items-center gap-3">
          {!sidebarOpen && (
            <button
              onClick={() => toggleSidebar(true)}
              title="展开左侧边栏 (Cmd/Ctrl+B)"
              className="p-1.5 rounded-lg bg-blue-500/12 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 shrink-0 cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <CalendarClock className="w-4 h-4 text-amber-500" />
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">
            Automations & Triage Inbox
          </h1>
          <div className="flex items-center gap-1 bg-zinc-200/60 dark:bg-zinc-900 p-0.5 rounded-lg ml-2">
            <button
              onClick={() => setTab("triage")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                tab === "triage"
                  ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                  : "text-zinc-500"
              )}
            >
              Triage 收件箱 ({visibleRuns.length})
            </button>
            <button
              onClick={() => setTab("schedules")}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                tab === "schedules"
                  ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                  : "text-zinc-500"
              )}
            >
              定时调度器 ({automations.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => refreshAutomationsAndTriage()}
            className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setTab("schedules");
              setCreating(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            新建定时任务
          </button>

          <WindowControls />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-4">
          {tab === "triage" ? (
            visibleRuns.length === 0 ? (
              <div className="py-16 text-center space-y-2 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                <Inbox className="w-8 h-8 mx-auto text-zinc-400" />
                <div className="text-sm font-medium text-[var(--text-primary)]">
                  Triage 收件箱为空
                </div>
                <p className="text-xs text-zinc-500">
                  后台定时任务执行完成后，审阅报告与隔离 Worktree 代码变更会自动投递至此处。
                </p>
              </div>
            ) : (
              visibleRuns.map((run) => (
                <div
                  key={run.id}
                  className={cn(
                    "p-4 rounded-xl border bg-[var(--bg-elevated)] space-y-2.5",
                    run.triage_state === "unread"
                      ? "border-blue-500/40"
                      : "border-[var(--border-subtle)]"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {run.triage_state === "unread" && (
                        <span className="w-2 h-2 rounded-full bg-blue-500" />
                      )}
                      <span className="font-semibold text-sm text-[var(--text-primary)]">
                        {run.automation_name || "Automation Run"}
                      </span>
                      <span className="text-xs px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500">
                        {run.project_name}
                      </span>
                      <span
                        className={cn(
                          "text-[11px] px-2 py-0.5 rounded font-medium",
                          run.status === "succeeded"
                            ? "bg-emerald-500/15 text-emerald-500"
                            : run.status === "running"
                            ? "bg-blue-500/15 text-blue-500"
                            : "bg-red-500/15 text-red-500"
                        )}
                      >
                        {run.status}
                      </span>
                    </div>
                    <span className="text-xs text-zinc-400">
                      {formatRelativeTime(run.started_at)}
                    </span>
                  </div>

                  {run.summary_md && (
                    <div className="max-h-40 overflow-y-auto rounded-lg bg-[var(--bg-canvas)]/70 p-2.5 border border-[var(--border-subtle)]">
                      <MarkdownRenderer
                        content={run.summary_md}
                        className="text-xs leading-relaxed"
                      />
                    </div>
                  )}
                  {run.error_message && (
                    <p className="text-xs text-red-500 font-mono-code">
                      {run.error_message}
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <div className="text-xs font-mono-code text-zinc-500">
                      {run.diff_stats_json ? (
                        <span>
                          {run.diff_stats_json.files} files changed (
                          <span className="text-emerald-500">
                            +{run.diff_stats_json.added}
                          </span>{" "}
                          <span className="text-red-500">
                            -{run.diff_stats_json.deleted}
                          </span>
                          )
                        </span>
                      ) : (
                        <span>无代码文件变更</span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {run.thread_id && (
                        <button
                          onClick={async () => {
                            await handleTriageMark(run.id, "reviewed");
                            await selectThread(run.thread_id!);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500"
                        >
                          <ExternalLink className="w-3 h-3" />
                          打开线程与审阅 Diff
                        </button>
                      )}
                      {run.triage_state === "unread" && (
                        <button
                          onClick={() => handleTriageMark(run.id, "reviewed")}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-zinc-200 dark:bg-zinc-800 text-[var(--text-primary)]"
                        >
                          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                          标为已读
                        </button>
                      )}
                      <button
                        onClick={() => handleTriageMark(run.id, "archived")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-zinc-500 hover:text-[var(--text-primary)]"
                      >
                        <Archive className="w-3 h-3" />
                        归档
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )
          ) : (
            <div className="space-y-4">
              {creating && (
                <div className="p-5 rounded-2xl border border-blue-500/40 bg-[var(--bg-elevated)] space-y-3.5">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    配置新定时自动化任务
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs text-zinc-500">任务名称</label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="例如：每日单元测试与依赖健康度扫描"
                        className="w-full px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs text-zinc-500">绑定项目仓库</label>
                      <select
                        value={projectId}
                        onChange={(e) => setProjectId(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      >
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.root_path})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-500">
                      Cron 调度表达式 (支持 5 段标准 Cron)
                    </label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        value={cronExpr}
                        onChange={(e) => setCronExpr(e.target.value)}
                        className="w-48 px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                      />
                      {CRON_PRESETS.map((preset) => (
                        <button
                          key={preset.expr}
                          onClick={() => setCronExpr(preset.expr)}
                          className="px-2 py-1 rounded-md text-[11px] bg-zinc-200/70 dark:bg-zinc-800 hover:bg-blue-500/15 hover:text-blue-500"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-zinc-500">Agent 执行指令</label>
                    <textarea
                      rows={3}
                      value={promptTemplate}
                      onChange={(e) => setPromptTemplate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] resize-none"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useWorktree}
                          onChange={(e) => setUseWorktree(e.target.checked)}
                        />
                        <span>在隔离 Git Worktree 中运行 (零主分支污染)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sandboxEnabled}
                          onChange={(e) => setSandboxEnabled(e.target.checked)}
                        />
                        <span>启用 OS 终端沙盒 (--sandbox)</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setCreating(false)}
                        className="px-3 py-1.5 rounded-lg text-xs text-zinc-500"
                      >
                        取消
                      </button>
                      <button
                        onClick={handleSaveAutomation}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white"
                      >
                        保存任务
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {automations.length === 0 && !creating ? (
                <div className="py-14 text-center text-xs text-zinc-500 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                  暂未创建定时任务，点击右上角「新建定时任务」即可将重复性代码巡检、测试与构建排查交给后台 Agent。
                </div>
              ) : (
                automations.map((auto) => {
                  const proj = projects.find((p) => p.id === auto.project_id);
                  return (
                    <div
                      key={auto.id}
                      className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-[var(--text-primary)]">
                            {auto.name}
                          </span>
                          <span className="font-mono-code text-[11px] px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-amber-500">
                            {auto.cron_expr}
                          </span>
                          {auto.use_worktree && (
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500">
                              <GitBranch className="w-3 h-3" />
                              Worktree
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500 truncate">
                          {proj?.name || "Project"} • {auto.prompt_template}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleRunNow(auto.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-blue-500/15 text-blue-500 hover:bg-blue-500/25"
                        >
                          <Play className="w-3 h-3" />
                          立即运行
                        </button>
                        <button
                          onClick={() => handleToggleEnabled(auto)}
                          className={cn(
                            "px-2.5 py-1.5 rounded-lg text-xs font-medium",
                            auto.enabled
                              ? "bg-emerald-500/15 text-emerald-500"
                              : "bg-zinc-200 dark:bg-zinc-800 text-zinc-400"
                          )}
                        >
                          {auto.enabled ? "已启用" : "已暂停"}
                        </button>
                        <button
                          onClick={async () => {
                            await api.deleteAutomation(auto.id);
                            await refreshAutomationsAndTriage();
                          }}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
