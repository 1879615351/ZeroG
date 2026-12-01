import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  FileCode2,
  ListOrdered,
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
    composerInjectedText,
    composerInjectedAttachments,
    clearComposerInjection,
    sendPrompt,
    cancelActiveTurn,
    updateThreadMeta,
    createNewThread,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const queue = activeThreadId ? queuesByThread[activeThreadId] || [] : [];
  const isRunning =
    activeThread?.status === "running" || activeThread?.status === "waiting_approval";

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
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

  // Consume external injections (from Terminal error selection or Diff Review Comments)
  useEffect(() => {
    if (composerInjectedText || composerInjectedAttachments.length > 0) {
      if (composerInjectedText) {
        setText((prev) =>
          prev ? `${prev}\n\n${composerInjectedText}` : composerInjectedText
        );
      }
      if (composerInjectedAttachments.length > 0) {
        setAttachments((prev) => [...prev, ...composerInjectedAttachments]);
      }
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

  const handleSubmit = async (overrideBehavior?: "steer" | "queue") => {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;

    const toSendText = trimmed || "请分析附加的文件上下文";
    const toSendAtts = [...attachments];
    setText("");
    setAttachments([]);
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
    await sendPrompt(toSendText, toSendAtts, overrideBehavior);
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
        <div className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus-within:border-blue-500/60 shadow-sm transition-colors">
          {/* Attached Context Chips */}
          {attachments.length > 0 && (
            <div className="px-3 pt-2.5 flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.label}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-primary)] border border-[var(--border-subtle)]"
                >
                  <FileCode2 className="w-3 h-3 text-blue-500" />
                  <span className="max-w-[180px] truncate font-mono-code text-[11px]">
                    {att.label}
                  </span>
                  <button
                    onClick={() =>
                      setAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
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
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              isRunning
                ? followUpBehavior === "steer"
                  ? "Agent 正在运行 — 输入新指令实时纠偏 (Steer)，或切换为 Queue 排队..."
                  : "Agent 正在运行 — 输入后续任务加入执行队列 (Queue)..."
                : "向 Antigravity 描述编码任务，输入 @ 引用文件，输入 / 调用技能与命令..."
            }
            className="w-full px-3.5 pt-3 pb-2 bg-transparent text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-zinc-400 dark:placeholder:text-zinc-500 resize-none focus:outline-none select-text"
          />

          {/* Bottom Codex-Style Control Pills Bar */}
          <div className="px-2.5 pb-2 pt-1.5 flex items-center justify-between gap-2 flex-wrap border-t border-zinc-200/45 dark:border-zinc-800/60">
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
                  setPendingEnvForNew(env);
                  setOpenSelector(null);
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
                  "h-7 inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-medium transition-all border cursor-pointer",
                  currentSandbox
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25 hover:bg-emerald-500/15"
                    : "bg-zinc-200/55 dark:bg-zinc-800/75 text-zinc-400 border-transparent hover:text-[var(--text-primary)]"
                )}
              >
                {currentSandbox ? (
                  <Shield className="w-3 h-3" />
                ) : (
                  <ShieldOff className="w-3 h-3" />
                )}
                <span>Sandbox</span>
              </button>

              {/* Steer vs Queue Switcher */}
              {activeThread && (
                <button
                  type="button"
                  title="运行中发送新消息的行为：Steer (实时打断纠偏) vs Queue (排队顺序执行)"
                  onClick={() =>
                    updateThreadMeta(activeThread.id, {
                      follow_up_behavior:
                        followUpBehavior === "steer" ? "queue" : "steer",
                    })
                  }
                  className="h-7 inline-flex items-center gap-1 px-2.5 rounded-full text-[11.5px] font-medium bg-zinc-200/55 dark:bg-zinc-800/75 hover:bg-zinc-200/90 dark:hover:bg-zinc-800 text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent transition-all cursor-pointer"
                >
                  {followUpBehavior === "steer" ? (
                    <>
                      <Zap className="w-3 h-3 text-amber-500" />
                      <span>Steer</span>
                    </>
                  ) : (
                    <>
                      <ListOrdered className="w-3 h-3 text-blue-500" />
                      <span>Queue</span>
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

              {isRunning && !text.trim() ? (
                <button
                  title="中断当前轮次 (Esc)"
                  onClick={() => cancelActiveTurn()}
                  className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-red-500/15 text-red-500 hover:bg-red-500/25 transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  disabled={!text.trim() && attachments.length === 0}
                  onClick={() => handleSubmit()}
                  className="ml-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white shadow-sm transition-colors"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  {isRunning
                    ? followUpBehavior === "steer"
                      ? "Steer"
                      : "Queue"
                    : "Send"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
