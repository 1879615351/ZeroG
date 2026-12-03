import React, { useEffect, useState } from "react";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  GitBranch,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";

export const SubagentsInspector: React.FC = () => {
  const {
    activeThreadId,
    catalog,
    subagentsByThread,
    autoSubagentsEnabled,
    setAutoSubagentsEnabled,
    refreshThreadSubagents,
    injectIntoComposer,
    sendPrompt,
    showToast,
  } = useAppStore();

  const subagents = activeThreadId ? subagentsByThread[activeThreadId] || [] : [];
  const availableProfiles = catalog?.agents || [];

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [transcriptMap, setTranscriptMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (activeThreadId) {
      refreshThreadSubagents(activeThreadId);
    }
  }, [activeThreadId]);

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleLoadChildTranscript = async (id: string, childCid: string) => {
    try {
      const log = await api.readSubagentTranscript(childCid);
      setTranscriptMap((prev) => ({ ...prev, [id]: log }));
    } catch (e) {
      showToast(`读取子会话日志失败: ${String(e)}`, "error");
    }
  };

  const handleDispatchSubagent = (agentId: string, label: string) => {
    injectIntoComposer(
      `请调用 \`${agentId}\` 子智能体 (${label}) 并行协助完成以下子任务：\n- `
    );
    showToast(`已在输入框预填 ${label} 派发指令`, "info");
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-4 select-text">
      {/* Section 0: Auto Subagent Parallel Dispatch Policy Toggle */}
      <div className="p-3 rounded-xl border border-purple-500/25 bg-purple-500/8 flex items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-purple-500 shrink-0" />
            <span>子智能体自动并行派发</span>
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
            开启后，遇到多目录调研、跨模块重构或并行验证任务时，主智能体会主动通过 `invoke_subagent` 派发子智能体并发执行。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAutoSubagentsEnabled(!autoSubagentsEnabled)}
          className={cn(
            "w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 cursor-pointer",
            autoSubagentsEnabled
              ? "bg-purple-600 justify-end"
              : "bg-zinc-300 dark:bg-zinc-700 justify-start"
          )}
          title="切换子智能体自动派发策略"
        >
          <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
        </button>
      </div>

      {/* Section 1: Active & Spawned Subagents in Current Thread */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-purple-500" />
            当前线程派生的子智能体 ({subagents.length})
          </span>
          <button
            onClick={() => refreshThreadSubagents()}
            title="刷新子智能体运行状态"
            className="p-1 rounded text-zinc-400 hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {subagents.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-[var(--border-subtle)] text-center space-y-1.5">
            <Bot className="w-6 h-6 mx-auto text-zinc-400 opacity-60" />
            <div className="text-xs font-medium text-zinc-500">
              当前会话暂未派生子智能体
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              当主智能体通过 `invoke_subagent` 或 `swarm` 并行探索代码库或委派子任务时，子智能体的实时状态、角色与返回结果会自动展示在此处。
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {subagents.map((sub) => {
              const open = !!expandedIds[sub.id];
              return (
                <div
                  key={sub.id}
                  className="rounded-xl border border-purple-500/25 bg-purple-500/5 overflow-hidden text-xs"
                >
                  <button
                    onClick={() => toggleExpand(sub.id)}
                    className="w-full p-2.5 flex items-start justify-between gap-2 text-left hover:bg-purple-500/10 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {sub.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 text-purple-500 animate-spin shrink-0" />
                        ) : sub.status === "failed" ? (
                          <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {sub.role}
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-mono-code bg-purple-500/15 text-purple-500">
                          {sub.subagent_type}
                        </span>
                        {sub.workspace_mode && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500">
                            <GitBranch className="w-2.5 h-2.5" />
                            {sub.workspace_mode}
                          </span>
                        )}
                      </div>
                      {sub.prompt && (
                        <div className="text-[11px] text-zinc-500 line-clamp-2">
                          {sub.prompt}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 text-[10px] text-zinc-400">
                      <span>{formatRelativeTime(sub.started_at)}</span>
                      {open ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </div>
                  </button>

                  {open && (
                    <div className="px-3 pb-3 pt-2 border-t border-purple-500/20 space-y-2 bg-[var(--bg-canvas)]/60">
                      {sub.prompt && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-zinc-400 mb-1">
                            委派任务指令 (Prompt Brief)
                          </div>
                          <pre className="p-2 rounded-lg bg-[var(--bg-code-block)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-mono-code text-[11px] whitespace-pre-wrap max-h-36 overflow-y-auto">
                            {sub.prompt}
                          </pre>
                        </div>
                      )}

                      {sub.output_summary && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-zinc-400 mb-1">
                            子智能体返回结果 (Subagent Output)
                          </div>
                          <pre className="p-2 rounded-lg bg-[var(--bg-code-block)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-mono-code text-[11px] whitespace-pre-wrap max-h-48 overflow-y-auto">
                            {sub.output_summary}
                          </pre>
                        </div>
                      )}

                      {sub.child_conversation_id && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-mono-code text-zinc-400">
                              Session: {sub.child_conversation_id}
                            </span>
                            <button
                              onClick={() =>
                                handleLoadChildTranscript(
                                  sub.id,
                                  sub.child_conversation_id!
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-purple-500/15 text-purple-500 hover:bg-purple-500/25"
                            >
                              <FileText className="w-3 h-3" />
                              读取底层 Transcript
                            </button>
                          </div>
                          {transcriptMap[sub.id] && (
                            <pre className="p-2 rounded-lg bg-zinc-950 text-zinc-300 font-mono-code text-[10px] whitespace-pre-wrap max-h-44 overflow-y-auto">
                              {transcriptMap[sub.id]}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Available Subagents Catalog & Quick Dispatch */}
      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
        <div className="px-1 text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-blue-500" />
          可用子智能体目录 (可一键派发并行任务)
        </div>

        <div className="space-y-1.5">
          {availableProfiles.map((ag) => (
            <div
              key={ag.id}
              className="p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    {ag.label}
                  </span>
                  <span
                    className={cn(
                      "text-[10px] px-1.5 py-0.2 rounded font-mono-code",
                      ag.scope === "builtin"
                        ? "bg-blue-500/10 text-blue-500"
                        : "bg-amber-500/10 text-amber-500"
                    )}
                  >
                    {ag.id}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 line-clamp-2">
                  {ag.description}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {ag.id === "research" && (
                  <button
                    onClick={() =>
                      sendPrompt(
                        "请立即调用 `research` 子智能体对当前项目架构、核心模块职责与关键依赖链路进行并行梳理，并输出结构化架构摘要。",
                        []
                      )
                    }
                    title="立即在当前线程启动 Research 子智能体梳理仓库"
                    className="px-2 py-1 rounded-lg text-[11px] font-medium bg-blue-500/12 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 cursor-pointer"
                  >
                    一键调研
                  </button>
                )}
                <button
                  onClick={() => handleDispatchSubagent(ag.id, ag.label)}
                  title="在 Composer 中填入派发给该子智能体的任务指令"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-purple-600/15 text-purple-600 dark:text-purple-400 hover:bg-purple-600/25 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  派发
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
