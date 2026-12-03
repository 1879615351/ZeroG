import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  FileCode2,
  FileEdit,
  FolderSearch,
  GitCompare,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, isLikelyInlineFileRef } from "@/lib/utils";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";
import type {
  MessageRecord,
  PendingPermissionDto,
  PlanStep,
  ToolCallRecord,
} from "@/lib/types";

function extractToolFilePath(tc: ToolCallRecord): string | null {
  if (tc.input_json && typeof tc.input_json === "object") {
    const obj = tc.input_json as Record<string, unknown>;
    for (const key of [
      "Path",
      "path",
      "file_path",
      "filePath",
      "rel_path",
      "TargetFile",
      "file",
    ]) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
    }
  }
  // Fallback: extract a file-like token from tool title (e.g. `Read src/app/App.tsx`)
  for (const token of tc.title.split(/\s+/)) {
    const cleaned = token.replace(/^['"`(]+|['"`),:;]+$/g, "");
    if (isLikelyInlineFileRef(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

const PlanChecklistCard: React.FC<{ steps: PlanStep[] }> = ({ steps }) => {
  if (!steps.length) return null;
  const doneCount = steps.filter((s) => s.status === "done").length;
  return (
    <div className="my-2.5 rounded-2xl bg-[#f8fafc] dark:bg-zinc-900/75 border border-slate-200/90 dark:border-zinc-800 p-3.5 space-y-2.5 shadow-2xs">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-zinc-200">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          Execution Plan
        </span>
        <span className="font-mono-code text-[11.5px] text-slate-500 dark:text-zinc-400">
          {doneCount}/{steps.length} completed
        </span>
      </div>
      <div className="space-y-1.5">
        {steps.map((step, idx) => (
          <div key={idx} className="flex items-center gap-2 text-[12.5px]">
            {step.status === "done" ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : step.status === "in_progress" ? (
              <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
            ) : step.status === "failed" ? (
              <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
            ) : (
              <Circle className="w-3.5 h-3.5 text-slate-300 dark:text-zinc-600 shrink-0" />
            )}
            <span
              className={cn(
                step.status === "done"
                  ? "text-slate-500 dark:text-zinc-400"
                  : step.status === "in_progress"
                  ? "text-slate-900 dark:text-zinc-100 font-bold"
                  : "text-slate-600 dark:text-zinc-400"
              )}
            >
              {step.title}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

const ToolCallsDisplay: React.FC<{ tools: ToolCallRecord[] }> = ({ tools }) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  if (!tools.length) return null;

  // Group consecutive read/search tools to keep timeline clean like Codex Desktop
  const groups: Array<
    | { type: "single"; tool: ToolCallRecord }
    | { type: "explore_group"; id: string; items: ToolCallRecord[] }
  > = [];

  for (const tc of tools) {
    const isReadOrSearch = tc.kind === "read" || tc.kind === "search";
    const last = groups[groups.length - 1];
    if (isReadOrSearch && last && last.type === "explore_group") {
      last.items.push(tc);
    } else if (isReadOrSearch) {
      groups.push({ type: "explore_group", id: tc.id, items: [tc] });
    } else {
      groups.push({ type: "single", tool: tc });
    }
  }

  const toggle = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="my-2 space-y-2">
      {groups.map((g) => {
        if (g.type === "explore_group" && g.items.length > 1) {
          const open = !!expandedIds[g.id];
          return (
            <div
              key={g.id}
              className="rounded-xl border border-slate-200/90 dark:border-zinc-800 bg-[#f8fafc] dark:bg-zinc-900/60 text-xs shadow-2xs overflow-hidden"
            >
              <button
                onClick={() => toggle(g.id)}
                className="w-full flex items-center justify-between px-3 py-2 text-slate-600 dark:text-zinc-400 hover:text-[var(--text-primary)] hover:bg-slate-100/70 dark:hover:bg-zinc-800/40 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 font-medium">
                  <FolderSearch className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Explored {g.items.length} files / queries
                </span>
                {open ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {open && (
                <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-200/80 dark:border-zinc-800 space-y-1 font-mono-code text-[11px] text-slate-500 dark:text-zinc-400">
                  {g.items.map((item) => {
                    const itemFile = extractToolFilePath(item);
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          if (itemFile) {
                            useAppStore
                              .getState()
                              .openReferencedFile(itemFile, { preferTab: "content" });
                          }
                        }}
                        className={cn(
                          "truncate flex items-center justify-between gap-2 rounded-md px-1.5 py-0.5",
                          itemFile &&
                            "cursor-pointer hover:bg-blue-500/10 hover:text-blue-600 dark:hover:text-blue-400"
                        )}
                      >
                        <span className="truncate">• {item.title}</span>
                        {itemFile && (
                          <span className="px-2 py-0.2 rounded-full text-[10px] font-sans font-semibold bg-blue-100/90 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 shrink-0">
                            查看文件
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        const tc = g.type === "single" ? g.tool : g.items[0];
        const open = !!expandedIds[tc.id];
        const isSubagent = tc.kind === "subagent";
        const toolFile = !isSubagent ? extractToolFilePath(tc) : null;
        const Icon = isSubagent
          ? Bot
          : tc.kind === "shell"
          ? Terminal
          : tc.kind === "edit"
          ? FileEdit
          : tc.kind === "read" || tc.kind === "search"
          ? FolderSearch
          : Wrench;

        return (
          <div
            key={tc.id}
            className={cn(
              "rounded-xl border text-xs overflow-hidden shadow-2xs",
              isSubagent
                ? "border-purple-200/95 dark:border-purple-500/35 bg-[#faf5ff] dark:bg-purple-500/10"
                : "border-slate-200/90 dark:border-zinc-800 bg-[#f8fafc] dark:bg-zinc-900/60"
            )}
          >
            <button
              onClick={() => toggle(tc.id)}
              className={cn(
                "w-full flex items-center justify-between gap-2 px-3 py-2 transition-colors cursor-pointer",
                isSubagent
                  ? "hover:bg-purple-100/50 dark:hover:bg-purple-500/15"
                  : "hover:bg-slate-100/80 dark:hover:bg-zinc-800/50"
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Icon
                  className={cn(
                    "w-3.5 h-3.5 shrink-0",
                    isSubagent
                      ? "text-purple-600 dark:text-purple-400"
                      : tc.kind === "edit"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-blue-600 dark:text-blue-400"
                  )}
                />
                <span
                  className={cn(
                    "text-[12.5px] truncate",
                    isSubagent
                      ? "font-semibold text-purple-800 dark:text-purple-200"
                      : "font-mono-code font-medium text-slate-800 dark:text-zinc-200"
                  )}
                >
                  {tc.title}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isSubagent && (
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      useAppStore.getState().setRightPaneTab("subagents");
                    }}
                    className="px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 hover:bg-purple-200/80 dark:hover:bg-purple-500/30 transition-colors"
                  >
                    面板详情
                  </span>
                )}
                {toolFile && (tc.kind === "edit" || tc.kind === "read") && (
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      useAppStore.getState().openReferencedFile(toolFile, {
                        preferTab: tc.kind === "edit" ? "changes" : "content",
                      });
                    }}
                    title={`在右侧打开 ${toolFile}`}
                    className={cn(
                      "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0 transition-colors",
                      tc.kind === "edit"
                        ? "bg-emerald-100/95 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-200/85"
                        : "bg-blue-100/90 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 hover:bg-blue-200/85"
                    )}
                  >
                    {tc.kind === "edit" ? "查看变更" : "查看内容"}
                  </span>
                )}
                {tc.status === "running" ? (
                  <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin" />
                ) : tc.status === "failed" ? (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                )}
                {open ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                )}
              </div>
            </button>

            {open && (tc.input_json || tc.output_text) && (
              <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-code-block)] text-[var(--text-primary)] font-mono-code text-[11px] space-y-1.5 max-h-60 overflow-y-auto select-text">
                {tc.input_json !== null && tc.input_json !== undefined && (
                  <pre className="whitespace-pre-wrap text-[var(--text-secondary)]">
                    {JSON.stringify(tc.input_json, null, 2)}
                  </pre>
                )}
                {tc.output_text && (
                  <pre className="whitespace-pre-wrap text-[var(--text-primary)]">
                    {tc.output_text}
                  </pre>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const PermissionGateCard: React.FC<{ perm: PendingPermissionDto }> = ({ perm }) => {
  const { showToast } = useAppStore();

  const handleDecision = async (
    decision: "allow_once" | "allow_always" | "deny",
    optionId?: string
  ) => {
    const inferredRule =
      decision === "allow_always"
        ? perm.action_kind === "shell"
          ? `command(${perm.summary.split(" ")[0] || "*"})`
          : undefined
        : undefined;
    try {
      await api.resolvePermission(perm.request_id, {
        decision,
        option_id: optionId || null,
        remember_rule: inferredRule || null,
      });
    } catch (e) {
      showToast(`处理权限请求失败: ${String(e)}`, "error");
    }
  };

  return (
    <div className="my-3 rounded-xl border-2 border-amber-500/50 bg-amber-500/10 p-3.5 space-y-2.5 shadow-sm">
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
            需要安全授权确认 ({perm.action_kind})
          </div>
          <div className="text-sm font-medium text-[var(--text-primary)]">
            {perm.summary}
          </div>
          {perm.raw_target && perm.raw_target !== perm.summary && (
            <pre className="p-2 rounded-lg bg-[var(--bg-code-block)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-mono-code text-[11px] overflow-x-auto">
              {perm.raw_target}
            </pre>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          onClick={() => handleDecision("deny")}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-200 dark:bg-zinc-800 hover:bg-red-500/20 hover:text-red-500 transition-colors"
        >
          拒绝 (Deny)
        </button>
        <button
          onClick={() => handleDecision("allow_always")}
          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/20 text-amber-600 dark:text-amber-300 hover:bg-amber-500/30 transition-colors"
        >
          始终允许同类操作
        </button>
        <button
          onClick={() => handleDecision("allow_once")}
          className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors"
        >
          仅本次允许 (Allow Once)
        </button>
      </div>
    </div>
  );
};

export const Timeline: React.FC = () => {
  const {
    cliEnv,
    agyUpdateStatus,
    projects,
    threads,
    activeThreadId,
    messagesByThread,
    permissionsByThread,
    createNewThread,
    sendPrompt,
    setDiffMode,
    setAgySetupModalOpen,
    openReferencedFile,
    selectThread,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const messages: MessageRecord[] = activeThreadId
    ? messagesByThread[activeThreadId] || []
    : [];
  const pendingPerms = activeThreadId
    ? permissionsByThread[activeThreadId] || []
    : [];

  const [openThoughts, setOpenThoughts] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, pendingPerms.length, activeThreadId]);

  const handleCopy = async (id: string, content: string) => {
    try {
      await writeText(content);
    } catch {
      await navigator.clipboard?.writeText(content);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRewind = async (turnIndex: number) => {
    if (!activeThreadId) return;
    await api.rewindThread(activeThreadId, turnIndex);
    await selectThread(activeThreadId);
    showToast(`已回滚至第 ${turnIndex} 轮之前`, "info");
  };

  const starterCards = [
    {
      title: "审查当前未提交代码变更",
      desc: "检查潜在空指针、并发竞态并给出重构建议",
      prompt: "/review 请审查当前工作区的代码改动，指出潜在 Bug、性能隐患与边界情况。",
      env: "local" as const,
    },
    {
      title: "在隔离 Worktree 中开发新功能",
      desc: "自动创建独立 Git 分支目录，不干扰当前主工作区",
      prompt: "/plan 请先阅读项目架构，为我制定清晰的分步实现方案。",
      env: "worktree" as const,
    },
    {
      title: "排查测试失败并自动修复",
      desc: "运行测试套件定位根因并完成闭环验证",
      prompt: "/goal 运行当前项目的单元测试，定位任何报错并修复直至全部通过。",
      env: "local" as const,
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 select-text">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* CLI Missing or Update Available Onboarding Banner */}
        {cliEnv && !cliEnv.agy_found ? (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <div className="font-semibold text-amber-700 dark:text-amber-300">
                  未在系统 PATH 中检测到 `agy` (Antigravity CLI)
                </div>
                <p className="text-[var(--text-secondary)]">
                  可一键调用官方脚本自动下载安装 `agy`，或手动指定已安装的二进制路径。
                </p>
              </div>
            </div>
            <button
              onClick={() => setAgySetupModalOpen(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 shrink-0 cursor-pointer transition-colors"
            >
              一键下载安装 agy
            </button>
          </div>
        ) : agyUpdateStatus?.update_available ? (
          <div className="px-3.5 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-blue-500 shrink-0" />
              <span className="text-[var(--text-primary)] truncate">
                检测到 `agy` CLI 新版本{" "}
                <strong>v{agyUpdateStatus.latest_version}</strong>（当前 v
                {agyUpdateStatus.installed_version}）
              </span>
            </div>
            <button
              onClick={() => setAgySetupModalOpen(true)}
              className="px-3 py-1 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shrink-0 cursor-pointer"
            >
              查看并一键升级
            </button>
          </div>
        ) : null}

        {/* Empty State / Quick Starters */}
        {messages.length === 0 && (
          <div className="py-12 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-11 h-11 mx-auto rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-bold text-lg shadow-md">
                Z
              </div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                ZeroG — Antigravity Command Center
              </h2>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                支持多项目并行线程、Git Worktree 零冲突隔离、实时代码 Diff 批注内联编辑与后台定时自动化。
              </p>
            </div>

            {projects.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                {starterCards.map((card, i) => (
                  <button
                    key={i}
                    onClick={async () => {
                      if (!activeThread) {
                        const created = await createNewThread({ envType: card.env });
                        if (!created) return;
                      }
                      await sendPrompt(card.prompt, []);
                    }}
                    className="p-4 rounded-2xl text-left bg-white dark:bg-zinc-900/85 hover:bg-slate-50 dark:hover:bg-zinc-800/85 border border-slate-200/90 dark:border-zinc-800 hover:border-blue-400/60 shadow-2xs transition-all space-y-1.5 group cursor-pointer"
                  >
                    <div className="text-xs font-bold text-slate-900 dark:text-zinc-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                      {card.title}
                    </div>
                    <div className="text-[11.5px] text-slate-500 dark:text-zinc-400 leading-relaxed">
                      {card.desc}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Message & Turn Stream */}
        {messages.map((msg, msgIdx) => {
          const text = msg.content_json?.text || "";
          const atts = msg.content_json?.attachments || [];
          const prevMsg = msgIdx > 0 ? messages[msgIdx - 1] : null;
          const isInterjectPrompt =
            msg.role === "user" && prevMsg?.stop_reason === "interjected";

          if (msg.role === "user") {
            return (
              <div key={msg.id} className="flex justify-end">
                <div
                  className={cn(
                    "max-w-[82%] rounded-2xl px-4 py-3 text-[var(--text-primary)] space-y-2 border shadow-2xs",
                    isInterjectPrompt
                      ? "bg-amber-50 dark:bg-amber-500/15 border-amber-300/80 dark:border-amber-500/35"
                      : "bg-[#eef2f6] dark:bg-zinc-800/90 border-slate-200/85 dark:border-zinc-700/60"
                  )}
                >
                  {isInterjectPrompt && (
                    <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      <Zap className="w-3 h-3" />
                      <span>实时插话补充指令</span>
                    </div>
                  )}
                  <div className="text-[13.5px] whitespace-pre-wrap leading-relaxed">
                    {text}
                  </div>
                  {atts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {atts.map((a, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => a.path && openReferencedFile(a.path)}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-100/85 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-500/25 text-[11.5px] font-mono-code font-medium transition-colors",
                            a.path && "hover:bg-blue-200/80 dark:hover:bg-blue-500/25 cursor-pointer"
                          )}
                        >
                          <FileCode2 className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          }

          const isThoughtOpen = !!openThoughts[msg.id];
          const isStreamingThis =
            activeThread?.status === "running" && !msg.stop_reason;

          return (
            <div key={msg.id} className="space-y-2">
              {/* Reasoning / Thoughts Accordion */}
              {msg.thoughts_text && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-zinc-100/50 dark:bg-zinc-900/40 overflow-hidden">
                  <button
                    onClick={() =>
                      setOpenThoughts((p) => ({ ...p, [msg.id]: !p[msg.id] }))
                    }
                    className="w-full flex items-center justify-between px-3 py-1.5 text-xs text-zinc-500 hover:text-[var(--text-primary)]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Brain className="w-3.5 h-3.5 text-indigo-500" />
                      {isStreamingThis ? "Thinking..." : "Reasoning process"}
                    </span>
                    {isThoughtOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {isThoughtOpen && (
                    <div className="px-3.5 pb-3 pt-2 border-t border-[var(--border-subtle)]">
                      <MarkdownRenderer
                        content={msg.thoughts_text}
                        className="text-xs text-[var(--text-secondary)] leading-relaxed"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Live Plan Checklist */}
              {msg.plan_steps.length > 0 && (
                <PlanChecklistCard steps={msg.plan_steps} />
              )}

              {/* Tool Calls */}
              {msg.tool_calls.length > 0 && (
                <ToolCallsDisplay tools={msg.tool_calls} />
              )}

              {/* Markdown Assistant Output with Interactive File Reference Chips */}
              {text ? (
                <MarkdownRenderer
                  content={text}
                  className="text-[13.5px] leading-relaxed"
                />
              ) : isStreamingThis ? (
                <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                  <span>Antigravity 正在分析与执行...</span>
                </div>
              ) : null}

              {/* Interjected Checkpoint Notice */}
              {msg.stop_reason === "interjected" && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                  <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>已在此处实时插话 — 上下文与会话状态已保留并转向执行下方补充指令</span>
                </div>
              )}

              {/* Turn Action & Usage Bar */}
              {msg.stop_reason && (
                <div className="pt-1 flex items-center justify-between text-[11px] text-zinc-400">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => handleCopy(msg.id, text)}
                      className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] transition-colors"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      复制
                    </button>

                    <button
                      onClick={() => setDiffMode("last_turn", msg.pre_turn_tree)}
                      className="inline-flex items-center gap-1 hover:text-blue-500 transition-colors"
                    >
                      <GitCompare className="w-3 h-3" />
                      查看本轮 Diff
                    </button>

                    <button
                      onClick={() => handleRewind(msg.turn_index)}
                      className="inline-flex items-center gap-1 hover:text-amber-500 transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      回滚至此轮前
                    </button>
                  </div>

                  {msg.usage && (
                    <span className="font-mono-code">
                      in:{msg.usage.input_tokens} • out:{msg.usage.output_tokens}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Active Interactive Permission Gates */}
        {pendingPerms.map((perm) => (
          <PermissionGateCard key={perm.request_id} perm={perm} />
        ))}

        <div ref={bottomRef} />
      </div>
    </div>
  );
};
