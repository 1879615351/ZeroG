import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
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
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, isLikelyInlineFileRef, parseFileReference } from "@/lib/utils";
import type {
  MessageRecord,
  PendingPermissionDto,
  PlanStep,
  ToolCallRecord,
} from "@/lib/types";

const InsidePreContext = React.createContext(false);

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

function safeMarkdownUrlTransform(url: string): string {
  const trimmed = url.trim();
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    return "";
  }
  return trimmed;
}

const PlanChecklistCard: React.FC<{ steps: PlanStep[] }> = ({ steps }) => {
  if (!steps.length) return null;
  const doneCount = steps.filter((s) => s.status === "done").length;
  return (
    <div className="my-2 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/80 border border-[var(--border-subtle)] p-3 space-y-2">
      <div className="flex items-center justify-between text-xs font-medium text-[var(--text-secondary)]">
        <span className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-blue-500" />
          Execution Plan
        </span>
        <span className="font-mono-code text-[11px]">
          {doneCount}/{steps.length} completed
        </span>
      </div>
      <div className="space-y-1">
        {steps.map((step, idx) => (
          <div key={idx} className="flex items-center gap-2 text-xs">
            {step.status === "done" ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : step.status === "in_progress" ? (
              <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />
            ) : step.status === "failed" ? (
              <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
            ) : (
              <Circle className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <span
              className={cn(
                step.status === "done"
                  ? "line-through text-zinc-400"
                  : step.status === "in_progress"
                  ? "text-[var(--text-primary)] font-medium"
                  : "text-[var(--text-secondary)]"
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
    <div className="my-2 space-y-1.5">
      {groups.map((g) => {
        if (g.type === "explore_group" && g.items.length > 1) {
          const open = !!expandedIds[g.id];
          return (
            <div
              key={g.id}
              className="rounded-lg border border-[var(--border-subtle)] bg-zinc-100/50 dark:bg-zinc-900/50 text-xs"
            >
              <button
                onClick={() => toggle(g.id)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 text-zinc-500 hover:text-[var(--text-primary)]"
              >
                <span className="flex items-center gap-1.5">
                  <FolderSearch className="w-3.5 h-3.5 text-blue-500" />
                  Explored {g.items.length} files / queries
                </span>
                {open ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {open && (
                <div className="px-3 pb-2 pt-1 border-t border-[var(--border-subtle)] space-y-1 font-mono-code text-[11px] text-zinc-500">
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
                          "truncate flex items-center justify-between gap-2 rounded px-1 py-0.5",
                          itemFile &&
                            "cursor-pointer hover:bg-blue-500/10 hover:text-blue-500"
                        )}
                      >
                        <span className="truncate">• {item.title}</span>
                        {itemFile && (
                          <span className="text-[10px] text-blue-500 shrink-0">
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
              "rounded-lg border text-xs overflow-hidden",
              isSubagent
                ? "border-purple-500/35 bg-purple-500/8"
                : "border-[var(--border-subtle)] bg-zinc-100/60 dark:bg-zinc-900/60"
            )}
          >
            <button
              onClick={() => toggle(tc.id)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-zinc-200/40 dark:hover:bg-zinc-800/50 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Icon
                  className={cn(
                    "w-3.5 h-3.5 shrink-0",
                    isSubagent ? "text-purple-500" : "text-blue-500"
                  )}
                />
                <span className="font-mono-code text-[12px] truncate text-[var(--text-primary)]">
                  {tc.title}
                </span>
                {isSubagent && (
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      useAppStore.getState().setRightPaneTab("subagents");
                    }}
                    className="px-1.5 py-0.2 rounded text-[10px] bg-purple-500/15 text-purple-500 hover:bg-purple-500/25"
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
                      "inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-medium shrink-0 transition-colors",
                      tc.kind === "edit"
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25"
                        : "bg-blue-500/12 text-blue-500 hover:bg-blue-500/20"
                    )}
                  >
                    {tc.kind === "edit" ? "查看变更" : "查看内容"}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {tc.status === "running" ? (
                  <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin" />
                ) : tc.status === "failed" ? (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                )}
                {open ? (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                )}
              </div>
            </button>

            {open && (tc.input_json || tc.output_text) && (
              <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-zinc-950 text-zinc-200 font-mono-code text-[11px] space-y-1.5 max-h-60 overflow-y-auto select-text">
                {tc.input_json !== null && tc.input_json !== undefined && (
                  <pre className="whitespace-pre-wrap text-zinc-400">
                    {JSON.stringify(tc.input_json, null, 2)}
                  </pre>
                )}
                {tc.output_text && (
                  <pre className="whitespace-pre-wrap text-zinc-200">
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
            <pre className="p-2 rounded-lg bg-zinc-950 text-zinc-200 font-mono-code text-[11px] overflow-x-auto">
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
    projects,
    threads,
    activeThreadId,
    messagesByThread,
    permissionsByThread,
    createNewThread,
    sendPrompt,
    setDiffMode,
    setRightPaneTab,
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
        {/* CLI Missing Onboarding Warning */}
        {cliEnv && !cliEnv.agy_found && (
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-semibold text-amber-600 dark:text-amber-400">
                未在系统 PATH 中检测到 `agy` (Antigravity CLI)
              </div>
              <p className="text-zinc-500">
                请确认已安装 Antigravity CLI，或点击左下角设置图标手动指定 `agy` 二进制文件绝对路径。
              </p>
            </div>
          </div>
        )}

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
                    className="p-3.5 rounded-xl text-left bg-[var(--bg-elevated)] hover:bg-zinc-200/70 dark:hover:bg-zinc-800/80 border border-[var(--border-subtle)] transition-all space-y-1.5 group"
                  >
                    <div className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-blue-500 transition-colors">
                      {card.title}
                    </div>
                    <div className="text-[11px] text-zinc-500 leading-relaxed">
                      {card.desc}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Message & Turn Stream */}
        {messages.map((msg) => {
          const text = msg.content_json?.text || "";
          const atts = msg.content_json?.attachments || [];

          if (msg.role === "user") {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl px-4 py-2.5 bg-zinc-200/80 dark:bg-zinc-800/90 text-[var(--text-primary)] space-y-2">
                  {atts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {atts.map((a, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => a.path && openReferencedFile(a.path)}
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-300/60 dark:bg-zinc-700/70 text-[11px] font-mono-code",
                            a.path && "hover:bg-blue-500/20 hover:text-blue-500 cursor-pointer"
                          )}
                        >
                          <FileCode2 className="w-3 h-3 text-blue-500" />
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="text-[13.5px] whitespace-pre-wrap leading-relaxed">
                    {text}
                  </div>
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
                <div className="rounded-xl border border-[var(--border-subtle)] bg-zinc-100/40 dark:bg-zinc-900/40 overflow-hidden">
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
                    <div className="px-3.5 pb-3 pt-1 text-xs text-zinc-500 whitespace-pre-wrap leading-relaxed border-t border-[var(--border-subtle)]">
                      {msg.thoughts_text}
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
                <div className="prose prose-sm dark:prose-invert max-w-none text-[13.5px] leading-relaxed prose-pre:bg-zinc-950 prose-pre:border prose-pre:border-zinc-800 prose-code:font-mono-code prose-code:before:content-none prose-code:after:content-none">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    urlTransform={safeMarkdownUrlTransform}
                    components={{
                      pre: ({ children, ...props }) => (
                        <InsidePreContext.Provider value={true}>
                          <pre {...props}>{children}</pre>
                        </InsidePreContext.Provider>
                      ),
                      a: ({ href, children, ...props }) => {
                        const rawHref = href || "";
                        if (rawHref.startsWith("conversation://")) {
                          return (
                            <button
                              type="button"
                              onClick={() => setRightPaneTab("subagents")}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md text-[12px] font-medium bg-purple-500/12 hover:bg-purple-500/22 text-purple-600 dark:text-purple-400 border border-purple-500/25 align-baseline cursor-pointer transition-colors"
                            >
                              <Bot className="w-3 h-3 shrink-0" />
                              <span>{children}</span>
                            </button>
                          );
                        }

                        const parsedFile = rawHref
                          ? parseFileReference(rawHref)
                          : null;
                        if (parsedFile) {
                          const lineSuffix = parsedFile.startLine
                            ? parsedFile.endLine &&
                              parsedFile.endLine !== parsedFile.startLine
                              ? `:L${parsedFile.startLine}-${parsedFile.endLine}`
                              : `:L${parsedFile.startLine}`
                            : "";
                          return (
                            <button
                              type="button"
                              title={`点击在右侧查看文件内容与变更记录：${parsedFile.path}${lineSuffix}`}
                              onClick={(e) => {
                                e.preventDefault();
                                openReferencedFile(rawHref);
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md text-[12.5px] font-mono-code bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/25 align-baseline cursor-pointer transition-colors"
                            >
                              <FileCode2 className="w-3 h-3 shrink-0" />
                              <span>{children}</span>
                              {lineSuffix && (
                                <span className="text-[10.5px] opacity-75">
                                  {lineSuffix}
                                </span>
                              )}
                            </button>
                          );
                        }

                        return (
                          <a
                            {...props}
                            href={rawHref}
                            onClick={(e) => {
                              if (/^https?:\/\//i.test(rawHref)) {
                                e.preventDefault();
                                openUrl(rawHref).catch(() => {
                                  window.open(rawHref, "_blank", "noopener,noreferrer");
                                });
                              }
                            }}
                            className="text-blue-500 hover:underline"
                          >
                            {children}
                          </a>
                        );
                      },
                      code: ({ className, children, ...props }) => {
                        return (
                          <InsidePreContext.Consumer>
                            {(insidePre) => {
                              const rawText = String(children ?? "").replace(
                                /\n$/,
                                ""
                              );
                              if (
                                !insidePre &&
                                !className &&
                                isLikelyInlineFileRef(rawText)
                              ) {
                                return (
                                  <button
                                    type="button"
                                    title={`点击在右侧查看 ${rawText} 的内容与变更记录`}
                                    onClick={() => openReferencedFile(rawText)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md text-[12px] font-mono-code bg-zinc-200/75 dark:bg-zinc-800/90 hover:bg-blue-500/15 text-[var(--text-primary)] hover:text-blue-600 dark:hover:text-blue-400 border border-zinc-300/70 dark:border-zinc-700/80 hover:border-blue-500/30 align-baseline cursor-pointer transition-colors"
                                  >
                                    <FileCode2 className="w-3 h-3 text-blue-500 shrink-0" />
                                    <span>{rawText}</span>
                                  </button>
                                );
                              }
                              return (
                                <code
                                  className={cn(
                                    !insidePre &&
                                      "px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800/85 text-[12px]",
                                    className
                                  )}
                                  {...props}
                                >
                                  {children}
                                </code>
                              );
                            }}
                          </InsidePreContext.Consumer>
                        );
                      },
                    }}
                  >
                    {text}
                  </ReactMarkdown>
                </div>
              ) : isStreamingThis ? (
                <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                  <span>Antigravity 正在分析与执行...</span>
                </div>
              ) : null}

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
