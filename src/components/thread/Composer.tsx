import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  Bot,
  FileCode2,
  ListOrdered,
  Loader2,
  MessageCircleQuestion,
  Mic,
  Paperclip,
  Shield,
  ShieldOff,
  Slash,
  Square,
  X,
  Zap,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { BUILTIN_SLASH_COMMANDS, cn } from "@/lib/utils";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";
import type { PromptAttachment, ThreadEnvType } from "@/lib/types";
import {
  EffortSelectorPopover,
  EnvironmentSelectorPopover,
  ModelSelectorPopover,
  ModeSelectorPopover,
  type OpenSelectorKey,
  usePopoverDismiss,
} from "./ComposerSelectors";

export const Composer: React.FC = () => {
  const {
    threads,
    activeThreadId,
    catalog,
    queuesByThread,
    sideAnswersByThread,
    sideQuestionBusy,
    autoSubagentsEnabled,
    setAutoSubagentsEnabled,
    composerDraftsByThread,
    setComposerDraft,
    clearComposerDraft,
    composerInjectedText,
    composerInjectedAttachments,
    clearComposerInjection,
    sendPrompt,
    askSideQuestion,
    dismissSideAnswer,
    cancelActiveTurn,
    updateThreadMeta,
    createNewThread,
    setSshModalOpen,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const draftKey = activeThreadId || "__new__";
  const currentDraft = composerDraftsByThread[draftKey] || {
    text: "",
    attachments: [],
  };
  const text = currentDraft.text;
  const attachments = currentDraft.attachments;
  const setText = (next: string | ((prev: string) => string)) => {
    const prevVal =
      useAppStore.getState().composerDraftsByThread[draftKey]?.text || "";
    const resolved = typeof next === "function" ? next(prevVal) : next;
    setComposerDraft(draftKey, { text: resolved });
  };
  const setAttachments = (
    next:
      | PromptAttachment[]
      | ((prev: PromptAttachment[]) => PromptAttachment[])
  ) => {
    const prevVal =
      useAppStore.getState().composerDraftsByThread[draftKey]?.attachments ||
      [];
    const resolved = typeof next === "function" ? next(prevVal) : next;
    setComposerDraft(draftKey, { attachments: resolved });
  };

  const queue = activeThreadId ? queuesByThread[activeThreadId] || [] : [];
  const sideAnswers = activeThreadId
    ? sideAnswersByThread[activeThreadId] || []
    : [];
  const isRunning =
    activeThread?.status === "running" || activeThread?.status === "waiting_approval";

  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionFiles, setMentionFiles] = useState<string[]>([]);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashFilter, setSlashFilter] = useState("");
  const [pendingEnvForNew, setPendingEnvForNew] = useState<ThreadEnvType>("local");
  const [pendingModel, setPendingModel] = useState<string>("gemini-4-carbon");
  const [pendingEffort, setPendingEffort] = useState<string>("high");
  const [pendingMode, setPendingMode] = useState<string>("auto");
  const [pendingSandbox, setPendingSandbox] = useState<boolean>(true);
  const [openSelector, setOpenSelector] = useState<OpenSelectorKey>(null);
  const [isDictating, setIsDictating] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectorsBarRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(openSelector, setOpenSelector, selectorsBarRef);

  // Focus Composer when external injection arrives (draft merge already handled in store)
  useEffect(() => {
    if (composerInjectedText || composerInjectedAttachments.length > 0) {
      clearComposerInjection();
      textareaRef.current?.focus();
    }
  }, [composerInjectedText, composerInjectedAttachments, clearComposerInjection]);

  // Query `@` workspace files dynamically
  useEffect(() => {
    if (!mentionOpen || !activeThread?.cwd) return;
    let cancelled = false;
    api.listWorkspaceFiles(activeThread.cwd, mentionQuery, 20).then((files) => {
      if (!cancelled) setMentionFiles(files);
    });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen, mentionQuery, activeThread?.cwd]);

  const handleInputChange = (val: string) => {
    setText(val);

    // Detect trailing `@query`
    const atMatch = val.match(/(?:^|\s)@([^\s@]*)$/);
    if (atMatch) {
      setMentionOpen(true);
      setMentionQuery(atMatch[1]);
    } else {
      setMentionOpen(false);
    }

    // Detect leading `/cmd`
    if (val.startsWith("/") && !val.includes(" ") && !val.includes("\n")) {
      setSlashOpen(true);
      setSlashFilter(val.toLowerCase());
    } else {
      setSlashOpen(false);
    }
  };

  const insertFileMention = (relPath: string) => {
    const fullPath = activeThread ? `${activeThread.cwd}/${relPath}` : relPath;
    setAttachments((prev) =>
      prev.some((a) => a.path === fullPath)
        ? prev
        : [...prev, { kind: "file", label: relPath, path: fullPath }]
    );
    setText((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(" ") ? " " : "")));
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const selectSlashCommand = (cmd: string) => {
    setText(`${cmd} `);
    setSlashOpen(false);
    textareaRef.current?.focus();
  };

  const handleAttachFilePicker = async () => {
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: "附加文件或代码上下文",
      });
      if (!picked) return;
      const list = Array.isArray(picked) ? picked : [picked];
      const next: PromptAttachment[] = list.map((p) => ({
        kind: "file",
        label: p.split(/[\\/]/).pop() || p,
        path: p,
      }));
      setAttachments((prev) => [...prev, ...next]);
    } catch (e) {
      showToast(`选择附件失败: ${String(e)}`, "error");
    }
  };

  const toggleVoiceDictation = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("当前系统 WebView 不支持原生语音听写接口", "info");
      return;
    }
    if (isDictating) {
      setIsDictating(false);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recognition = new (SpeechRec as any)();
      recognition.lang = "zh-CN";
      recognition.continuous = false;
      recognition.interimResults = false;
      setIsDictating(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript;
        if (transcript) {
          setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      recognition.onend = () => setIsDictating(false);
      recognition.onerror = () => setIsDictating(false);
      recognition.start();
    } catch {
      setIsDictating(false);
    }
  };

  const handleSubmit = async (
    overrideBehavior?: "interject" | "steer" | "queue"
  ) => {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;

    const toSendText = trimmed || "请分析附加的文件上下文";
    const toSendAtts = [...attachments];
    clearComposerDraft(draftKey);
    setMentionOpen(false);
    setSlashOpen(false);

    if (!activeThread) {
      const created = await createNewThread({
        envType: pendingEnvForNew,
        model: currentModel,
        effort: currentEffort || undefined,
        agentMode: currentMode,
        sandboxEnabled: currentSandbox,
      });
      if (!created) return;
    }
    const effectiveBehavior =
      overrideBehavior ??
      (isRunning
        ? followUpBehavior === "queue"
          ? "queue"
          : "interject"
        : undefined);
    await sendPrompt(toSendText, toSendAtts, effectiveBehavior);
  };

  const handleSideQuestion = async () => {
    const trimmed = text.trim();
    if (!trimmed || sideQuestionBusy) return;
    setText("");
    setMentionOpen(false);
    setSlashOpen(false);
    await askSideQuestion(trimmed);
  };

  const handleRemoveQueued = async (itemId: string) => {
    if (!activeThreadId) return;
    const nextQueue = await api.removeQueuedPrompt(activeThreadId, itemId);
    useAppStore.setState((s) => ({
      queuesByThread: { ...s.queuesByThread, [activeThreadId]: nextQueue },
    }));
  };

  const filteredSlash = BUILTIN_SLASH_COMMANDS.filter(
    (c) =>
      c.cmd.toLowerCase().includes(slashFilter) ||
      c.label.toLowerCase().includes(slashFilter)
  );

  const modelsList = catalog?.models || [];
  const normalizeModelFamily = (rawModel: string | null | undefined): string => {
    const fallback = modelsList[0]?.id || "gemini-4-carbon";
    if (!rawModel || rawModel === "pro") return fallback;
    if (modelsList.some((m) => m.id === rawModel)) return rawModel;
    // Strip legacy effort suffix if stored earlier (e.g. `gemini-4-carbon-high` -> `gemini-4-carbon`)
    for (const suf of ["-extra-low", "-xhigh", "-medium", "-high", "-low", "-max"]) {
      if (rawModel.endsWith(suf)) {
        const base = rawModel.slice(0, -suf.length);
        if (modelsList.some((m) => m.id === base)) return base;
      }
    }
    return modelsList[0]?.id || rawModel;
  };

  const rawModelChoice = activeThread ? activeThread.model : pendingModel;
  const rawEffortChoice = activeThread ? activeThread.effort : pendingEffort;
  const currentModel = normalizeModelFamily(rawModelChoice);
  const selectedModelMeta = modelsList.find((m) => m.id === currentModel);
  const supportedEfforts =
    selectedModelMeta && selectedModelMeta.supported_efforts.length > 0
      ? selectedModelMeta.supported_efforts
      : selectedModelMeta
      ? []
      : ["low", "medium", "high", "xhigh"];
  const currentEffort =
    supportedEfforts.length > 0
      ? supportedEfforts.includes(rawEffortChoice || "high")
        ? rawEffortChoice || "high"
        : supportedEfforts[supportedEfforts.length - 1]
      : "";
  const currentMode = activeThread ? activeThread.agent_mode || "auto" : pendingMode;
  const currentSandbox = activeThread
    ? activeThread.sandbox_enabled ?? true
    : pendingSandbox;
  const followUpBehavior = activeThread?.follow_up_behavior || "steer";

  const handleSelectModel = (nextId: string) => {
    const meta = modelsList.find((m) => m.id === nextId);
    const nextEff =
      meta && meta.supported_efforts.length > 0
        ? meta.supported_efforts.includes(currentEffort)
          ? currentEffort
          : meta.supported_efforts.includes("high")
          ? "high"
          : meta.supported_efforts[0]
        : "";
    if (activeThread) {
      updateThreadMeta(activeThread.id, { model: nextId, effort: nextEff });
    } else {
      setPendingModel(nextId);
      if (nextEff) setPendingEffort(nextEff);
    }
    setOpenSelector(null);
  };

  const handleSelectEffort = (nextEff: string) => {
    if (activeThread) {
      updateThreadMeta(activeThread.id, { effort: nextEff });
    } else {
      setPendingEffort(nextEff);
    }
    setOpenSelector(null);
  };

  const handleSelectMode = (nextMode: string) => {
    if (activeThread) {
      updateThreadMeta(activeThread.id, { agent_mode: nextMode });
    } else {
      setPendingMode(nextMode);
    }
    setOpenSelector(null);
  };

  const handleToggleSandbox = () => {
    if (activeThread) {
      updateThreadMeta(activeThread.id, { sandbox_enabled: !currentSandbox });
    } else {
      setPendingSandbox((prev) => !prev);
    }
  };

  return (
    <div className="px-4 pb-3 pt-1 shrink-0">
      <div className="max-w-4xl mx-auto relative">
        {/* @ File Mention Typeahead */}
        {mentionOpen && mentionFiles.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-96 max-h-60 overflow-y-auto rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl p-1.5 z-30">
            <div className="px-2 py-1 text-[11px] font-medium text-zinc-400">
              引用工作区文件 (@)
            </div>
            {mentionFiles.map((f) => (
              <button
                key={f}
                onClick={() => insertFileMention(f)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left hover:bg-blue-500/10 hover:text-blue-500 font-mono-code truncate"
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0 text-blue-500" />
                <span className="truncate">{f}</span>
              </button>
            ))}
          </div>
        )}

        {/* / Slash Command Typeahead */}
        {slashOpen && filteredSlash.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-96 max-h-64 overflow-y-auto rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl p-1.5 z-30">
            <div className="px-2 py-1 text-[11px] font-medium text-zinc-400">
              Antigravity 斜杠工作流 (/)
            </div>
            {filteredSlash.map((item) => (
              <button
                key={item.cmd}
                onClick={() => selectSlashCommand(item.cmd)}
                className="w-full flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg text-left hover:bg-blue-500/10 transition-colors"
              >
                <span className="font-mono-code text-xs font-semibold text-blue-500 shrink-0 w-20">
                  {item.cmd}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    {item.description}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Side Question (旁白快问) Busy Indicator & Ephemeral Answers */}
        {sideQuestionBusy && (
          <div className="mb-2 px-3.5 py-2 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center gap-2 text-xs text-indigo-700 dark:text-indigo-300">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 shrink-0" />
            <span>正在后台并行解答旁白问题（不会打断当前主任务执行）…</span>
          </div>
        )}

        {activeThreadId && sideAnswers.length > 0 && (
          <div className="mb-2 space-y-2">
            {sideAnswers.map((ans) => (
              <div
                key={ans.id}
                className="rounded-xl border border-indigo-500/30 bg-[var(--bg-elevated)] shadow-sm overflow-hidden"
              >
                <div className="px-3 py-1.5 bg-indigo-500/10 border-b border-indigo-500/20 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <MessageCircleQuestion className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span className="font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
                      旁白快问
                    </span>
                    <span className="text-[var(--text-secondary)] truncate">
                      “{ans.question}”
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setText(
                          `请参考以下确认信息调整当前任务方向：\n> ${ans.question}\n\n${ans.answer_md}`
                        );
                        dismissSideAnswer(activeThreadId, ans.id);
                        textareaRef.current?.focus();
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 cursor-pointer transition-colors"
                    >
                      <Zap className="w-3 h-3" />
                      填入插话
                    </button>
                    <button
                      type="button"
                      onClick={() => dismissSideAnswer(activeThreadId, ans.id)}
                      title="关闭旁白卡片"
                      className="p-0.5 rounded text-zinc-400 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="px-3.5 py-2.5 max-h-48 overflow-y-auto select-text">
                  <MarkdownRenderer
                    content={ans.answer_md}
                    className="text-xs leading-relaxed"
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Queued Follow-ups Banner while Agent is Running */}
        {queue.length > 0 && (
          <div className="mb-2 px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/20 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-blue-500 font-medium">
              <span className="flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5" />
                排队等待执行的后续指令 ({queue.length})
              </span>
              <span>当前轮次完成后自动依次执行</span>
            </div>
            {queue.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 text-xs bg-[var(--bg-canvas)]/70 px-2.5 py-1 rounded-lg"
              >
                <span className="truncate text-[var(--text-primary)]">{item.text}</span>
                <button
                  onClick={() => handleRemoveQueued(item.id)}
                  className="text-zinc-400 hover:text-red-500"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Main Composer Box */}
        <div
          className={cn(
            "rounded-2xl bg-white dark:bg-[var(--bg-elevated)] border shadow-[0_8px_28px_-6px_rgba(15,23,42,0.08)] dark:shadow-lg transition-all",
            isRunning
              ? "border-amber-400 dark:border-amber-500/55 ring-2 ring-amber-400/15 focus-within:border-amber-500"
              : "border-slate-200/95 dark:border-[var(--border-subtle)] focus-within:border-blue-500/70 focus-within:ring-2 focus-within:ring-blue-500/10"
          )}
        >
          {/* Live Interject Banner while Agent is Running */}
          {isRunning && (
            <div className="rounded-t-2xl px-3.5 py-2 bg-[#fef3c7] dark:bg-amber-500/15 border-b border-amber-300/70 dark:border-amber-500/25 flex items-center justify-between gap-2 text-[11.5px]">
              <div className="flex items-center gap-2 min-w-0 text-amber-950 dark:text-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                <span className="truncate">
                  Agent 执行中 — 支持<strong>「立即插话」</strong>（保留上下文实时转向）、
                  <strong>「旁白快问」</strong>（不打断主任务）或<strong>「排入队列」</strong>
                </span>
              </div>
              {!text.trim() && (
                <button
                  type="button"
                  onClick={() => textareaRef.current?.focus()}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-950 dark:text-amber-200 shrink-0 cursor-pointer transition-colors"
                >
                  <Zap className="w-3 h-3" />
                  输入插话
                </button>
              )}
            </div>
          )}

          {/* Attached Context Chips */}
          {attachments.length > 0 && (
            <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.label}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 font-medium"
                >
                  <FileCode2 className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  <span className="max-w-[180px] truncate font-mono-code text-[11px]">
                    {att.label}
                  </span>
                  <button
                    onClick={() =>
                      setAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-blue-400 hover:text-blue-700 dark:hover:text-blue-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Multiline Prompt Input */}
          <textarea
            ref={textareaRef}
            rows={Math.min(7, Math.max(2, text.split("\n").length))}
            value={text}
            onChange={(e) => handleInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.altKey && !e.nativeEvent.isComposing) {
                if (isRunning && text.trim()) {
                  e.preventDefault();
                  handleSideQuestion();
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              isRunning
                ? followUpBehavior !== "queue"
                  ? "输入插话内容：回车立即插话补充/纠偏（保留当前会话上下文），Alt+Enter 旁白快问不打断..."
                  : "Agent 正在运行 — 回车加入后续队列，或点击右侧「立即插话」实时介入..."
                : "向 Antigravity 描述编码任务，输入 @ 引用文件，输入 / 调用技能与命令..."
            }
            className="w-full px-3.5 pt-3 pb-2 bg-transparent text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 resize-none focus:outline-none select-text"
          />

          {/* Bottom Codex-Style Control Pills Bar */}
          <div className="px-3 pb-2.5 pt-2 flex items-center justify-between gap-2 flex-wrap border-t border-slate-100 dark:border-zinc-800/60">
            <div
              ref={selectorsBarRef}
              className="flex items-center gap-1.5 flex-wrap"
            >
              {/* 0. Environment Target Selector (Local / Worktree / Remote) */}
              <EnvironmentSelectorPopover
                value={pendingEnvForNew}
                lockedThreadEnv={
                  activeThread
                    ? {
                        envType: activeThread.env_type,
                        worktreeBranch: activeThread.worktree_branch,
                      }
                    : null
                }
                isOpen={openSelector === "env"}
                onToggle={() =>
                  setOpenSelector((prev) => (prev === "env" ? null : "env"))
                }
                onSelect={(env) => {
                  setOpenSelector(null);
                  if (env === "ssh") {
                    setSshModalOpen(true);
                    return;
                  }
                  setPendingEnvForNew(env);
                }}
              />

              {/* 1. Deduplicated Grouped Model Family Popover */}
              <ModelSelectorPopover
                models={modelsList}
                currentModelId={currentModel}
                isOpen={openSelector === "model"}
                onToggle={() =>
                  setOpenSelector((prev) => (prev === "model" ? null : "model"))
                }
                onSelect={handleSelectModel}
              />

              {/* 2. Progressive Reasoning Effort Popover */}
              <EffortSelectorPopover
                supportedEfforts={supportedEfforts}
                currentEffort={currentEffort}
                modelLabel={selectedModelMeta?.label}
                isOpen={openSelector === "effort"}
                onToggle={() =>
                  setOpenSelector((prev) =>
                    prev === "effort" ? null : "effort"
                  )
                }
                onSelect={handleSelectEffort}
              />

              {/* 3. Execution Mode & Permissions Popover */}
              <ModeSelectorPopover
                currentMode={currentMode}
                sandboxEnabled={currentSandbox}
                isOpen={openSelector === "mode"}
                onToggle={() =>
                  setOpenSelector((prev) => (prev === "mode" ? null : "mode"))
                }
                onSelectMode={handleSelectMode}
                onToggleSandbox={handleToggleSandbox}
              />

              {/* Compact Quick Sandbox Pill */}
              <button
                type="button"
                title={
                  currentSandbox
                    ? "OS 终端安全沙盒已开启 (--sandbox)，点击快速切换"
                    : "终端沙盒已关闭，点击开启安全隔离"
                }
                onClick={handleToggleSandbox}
                className={cn(
                  "h-7 inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-semibold transition-all border cursor-pointer",
                  currentSandbox
                    ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/25 hover:bg-emerald-100/80"
                    : "bg-slate-100 dark:bg-zinc-800/75 text-slate-500 dark:text-zinc-400 border-slate-200/80 dark:border-zinc-700/60 hover:text-[var(--text-primary)]"
                )}
              >
                {currentSandbox ? (
                  <Shield className="w-3 h-3" />
                ) : (
                  <ShieldOff className="w-3 h-3" />
                )}
                <span>Sandbox</span>
              </button>

              {/* Auto Parallel Subagents Dispatch Pill */}
              <button
                type="button"
                title={
                  autoSubagentsEnabled
                    ? "自动子智能体协同已开启：复杂检索与多模块开发时自动并行派发子智能体"
                    : "自动子智能体协同已关闭：仅使用主智能体串行处理"
                }
                onClick={() => setAutoSubagentsEnabled(!autoSubagentsEnabled)}
                className={cn(
                  "h-7 inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-semibold transition-all border cursor-pointer",
                  autoSubagentsEnabled
                    ? "bg-purple-50 dark:bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-500/25 hover:bg-purple-100/80"
                    : "bg-slate-100 dark:bg-zinc-800/75 text-slate-500 dark:text-zinc-400 border-slate-200/80 dark:border-zinc-700/60 hover:text-[var(--text-primary)]"
                )}
              >
                <Bot className="w-3 h-3" />
                <span>自动子智能体</span>
              </button>

              {/* Default Enter Behavior while Running: Interject vs Queue */}
              {activeThread && (
                <button
                  type="button"
                  title="运行中按回车键的默认行为：立即插话 (保留上下文实时介入) vs 排队 (当前轮次结束后执行)"
                  onClick={() =>
                    updateThreadMeta(activeThread.id, {
                      follow_up_behavior:
                        followUpBehavior === "queue" ? "steer" : "queue",
                    })
                  }
                  className="h-7 inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-semibold bg-slate-100 dark:bg-zinc-800/80 hover:bg-slate-200/80 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 border border-slate-200/80 dark:border-zinc-700/60 transition-all cursor-pointer"
                >
                  {followUpBehavior !== "queue" ? (
                    <>
                      <Zap className="w-3 h-3 text-amber-500" />
                      <span>回车: 插话</span>
                    </>
                  ) : (
                    <>
                      <ListOrdered className="w-3 h-3 text-blue-500" />
                      <span>回车: 排队</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Right Action Buttons */}
            <div className="flex items-center gap-1">
              <button
                title="引用文件 (@)"
                onClick={() => {
                  setText((prev) => `${prev}${prev.endsWith(" ") || !prev ? "@" : " @"}`);
                  setMentionOpen(true);
                  setMentionQuery("");
                  textareaRef.current?.focus();
                }}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
              >
                <AtSign className="w-3.5 h-3.5" />
              </button>
              <button
                title="斜杠命令 (/)"
                onClick={() => {
                  setText("/");
                  setSlashOpen(true);
                  setSlashFilter("/");
                  textareaRef.current?.focus();
                }}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
              >
                <Slash className="w-3.5 h-3.5" />
              </button>
              <button
                title="附加本地文件"
                onClick={handleAttachFilePicker}
                className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>
              <button
                title="语音输入 (Ctrl+M)"
                onClick={toggleVoiceDictation}
                className={cn(
                  "p-1.5 rounded-lg transition-colors",
                  isDictating
                    ? "bg-red-500/20 text-red-500 animate-pulse"
                    : "text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
                )}
              >
                <Mic className="w-3.5 h-3.5" />
              </button>

              {isRunning ? (
                !text.trim() && attachments.length === 0 ? (
                  <div className="ml-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      title="在 Agent 运行时随时插入补充指令"
                      onClick={() => textareaRef.current?.focus()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-bold bg-amber-100/90 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-200/80 dark:hover:bg-amber-500/25 border border-amber-300/80 dark:border-amber-500/30 transition-colors cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      插话
                    </button>
                    <button
                      type="button"
                      title="中断当前轮次 (Cmd/Ctrl+.)"
                      onClick={() => cancelActiveTurn()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-red-50 dark:bg-red-500/12 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/22 border border-red-200/80 dark:border-red-500/25 transition-colors cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      停止
                    </button>
                  </div>
                ) : (
                  <div className="ml-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={sideQuestionBusy || !text.trim()}
                      title="旁白快问：并行只读解答你的疑问，绝不打断当前正在执行的任务 (Alt+Enter)"
                      onClick={handleSideQuestion}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-indigo-50 dark:bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/90 dark:hover:bg-indigo-500/22 border border-indigo-200 dark:border-indigo-500/25 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      {sideQuestionBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <MessageCircleQuestion className="w-3.5 h-3.5" />
                      )}
                      旁白快问
                    </button>

                    <button
                      type="button"
                      title="排入队列：等待当前轮次完成后自动依次执行"
                      onClick={() => handleSubmit("queue")}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200/85 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 border border-slate-200/80 dark:border-zinc-700 transition-colors cursor-pointer"
                    >
                      <ListOrdered className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      排队
                    </button>

                    <button
                      type="button"
                      title="立即插话：保存当前已完成进度并保持同一会话上下文，立即转向执行此指令"
                      onClick={() => handleSubmit("interject")}
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-xs transition-colors cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 fill-current" />
                      立即插话
                    </button>

                    <button
                      type="button"
                      title="直接停止当前轮次"
                      onClick={() => cancelActiveTurn()}
                      className="p-1.5 rounded-full text-red-500 hover:bg-red-500/15 transition-colors cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                    </button>
                  </div>
                )
              ) : (
                <button
                  disabled={!text.trim() && attachments.length === 0}
                  onClick={() => handleSubmit()}
                  className="ml-1 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
