import React, { useEffect, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import {
  Bot,
  Check,
  Columns2,
  Edit3,
  FileCode2,
  FilePlus2,
  GitCommitHorizontal,
  GitCompare,
  GitPullRequest,
  MessageSquarePlus,
  Minus,
  PanelRightClose,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
  Save,
  Send,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { useAppStore, type DiffRangeMode } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { DiffLineDto } from "@/lib/types";
import {
  WindowControls,
  handleWindowHeaderMouseDown,
} from "@/components/layout/WindowControls";
import { SubagentsInspector } from "./SubagentsInspector";
import { FileReferenceInspector } from "./FileReferenceInspector";

function languageExtensionForPath(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "rs":
      return [rust()];
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
      return [javascript({ jsx: true, typescript: true })];
    case "json":
      return [json()];
    case "md":
      return [markdown()];
    case "py":
      return [python()];
    default:
      return [];
  }
}

export const DiffInspector: React.FC = () => {
  const {
    theme,
    diffPaneWidth,
    setDiffPaneWidth,
    rightPaneTab,
    setRightPaneTab,
    toggleDiffPane,
    threads,
    activeThreadId,
    subagentsByThread,
    gitStatus,
    diffs,
    diffMode,
    selectedDiffFile,
    diffViewStyle,
    reviewComments,
    inspectedFile,
    setDiffMode,
    setSelectedDiffFile,
    setDiffViewStyle,
    refreshGitAndDiff,
    refreshReviewComments,
    injectIntoComposer,
    sendPrompt,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const cwd = activeThread?.cwd || "";
  const currentFileDiff =
    diffs.find((d) => d.path === selectedDiffFile) || diffs[0] || null;

  // Quick Inline Edit state
  const [editorContent, setEditorContent] = useState("");
  const [editorDirty, setEditorDirty] = useState(false);

  // Inline comment composer state
  const [commentingLine, setCommentingLine] = useState<{
    side: "old" | "new";
    line: number;
  } | null>(null);
  const [commentDraft, setCommentDraft] = useState("");

  // Commit & PR state
  const [commitMsg, setCommitMsg] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");

  useEffect(() => {
    if (diffViewStyle === "quick_edit" && cwd && currentFileDiff) {
      api
        .readWorkspaceFile(cwd, currentFileDiff.path)
        .then((txt) => {
          setEditorContent(txt);
          setEditorDirty(false);
        })
        .catch((e) => showToast(`读取文件失败: ${String(e)}`, "error"));
    }
  }, [diffViewStyle, cwd, currentFileDiff?.path]);

  const handleSaveInlineEdit = async () => {
    if (!cwd || !currentFileDiff) return;
    try {
      await api.saveInlineEdit(cwd, currentFileDiff.path, editorContent);
      setEditorDirty(false);
      await refreshGitAndDiff(cwd);
      showToast(`已保存 ${currentFileDiff.path}`, "success");
    } catch (e) {
      showToast(`保存失败: ${String(e)}`, "error");
    }
  };

  const handleStage = async (paths: string[]) => {
    if (!cwd) return;
    await api.stageFiles(cwd, paths);
    await refreshGitAndDiff(cwd);
  };

  const handleUnstage = async (paths: string[]) => {
    if (!cwd) return;
    await api.unstageFiles(cwd, paths);
    await refreshGitAndDiff(cwd);
  };

  const handleRevert = async (paths: string[]) => {
    if (!cwd) return;
    await api.revertFiles(cwd, paths);
    await refreshGitAndDiff(cwd);
    showToast(`已还原 ${paths.join(", ")}`, "info");
  };

  const handleAddInlineComment = async (askImmediately: boolean) => {
    if (!activeThreadId || !currentFileDiff || !commentingLine || !commentDraft.trim()) {
      return;
    }
    const created = await api.addReviewComment({
      thread_id: activeThreadId,
      file_path: currentFileDiff.path,
      side: commentingLine.side,
      start_line: commentingLine.line,
      end_line: commentingLine.line,
      body: commentDraft.trim(),
    });
    setCommentDraft("");
    setCommentingLine(null);
    await refreshReviewComments(activeThreadId);

    if (askImmediately) {
      const formatted = `请根据以下代码审阅意见修改 \`${created.file_path}\` (第 ${created.start_line} 行):\n> ${created.body}`;
      await api.updateReviewCommentStatus(created.id, "sent");
      await refreshReviewComments(activeThreadId);
      await sendPrompt(formatted, [
        {
          kind: "file",
          label: created.file_path,
          path: `${cwd}/${created.file_path}`,
        },
      ]);
    }
  };

  const flushAllDraftCommentsToComposer = async () => {
    if (!activeThreadId) return;
    const drafts = reviewComments.filter((c) => c.status === "draft");
    if (!drafts.length) return;
    const lines = drafts.map(
      (c, i) => `${i + 1}. \`${c.file_path}:${c.start_line}\` — ${c.body}`
    );
    injectIntoComposer(`请统一处理以下代码 Review 批注：\n${lines.join("\n")}`);
    for (const c of drafts) {
      await api.updateReviewCommentStatus(c.id, "sent");
    }
    await refreshReviewComments(activeThreadId);
  };

  const handleGenerateCommitMsg = async () => {
    if (!cwd) return;
    const msg = await api.generateCommitMessage(cwd);
    setCommitMsg(msg);
  };

  const handleCommit = async (andPush: boolean) => {
    if (!cwd || !commitMsg.trim()) {
      showToast("请先填写或生成 Commit Message", "info");
      return;
    }
    setGitBusy(true);
    try {
      await api.commitChanges(cwd, commitMsg.trim(), true);
      setCommitMsg("");
      if (andPush) {
        await api.pushBranch(cwd);
        showToast("已完成 Commit 并推送到远端分支", "success");
      } else {
        showToast("已完成本地 Git Commit", "success");
      }
      await refreshGitAndDiff(cwd);
    } catch (e) {
      showToast(`Git 操作失败: ${String(e)}`, "error");
    } finally {
      setGitBusy(false);
    }
  };

  const handleCreatePr = async () => {
    if (!cwd || !prTitle.trim()) return;
    setGitBusy(true);
    try {
      const url = await api.createPr(cwd, prTitle.trim(), prBody);
      setPrModalOpen(false);
      showToast(`PR 创建成功: ${url}`, "success");
    } catch (e) {
      showToast(`创建 PR 失败: ${String(e)}`, "error");
    } finally {
      setGitBusy(false);
    }
  };

  const draftComments = reviewComments.filter((c) => c.status === "draft");

  const renderSplitRows = (lines: DiffLineDto[]) => {
    return lines.map((ln, idx) => {
      if (ln.kind === "hunk") {
        return (
          <div
            key={idx}
            className="px-3 py-1 bg-[#eff6ff] dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono-code text-[11px] font-medium"
          >
            {ln.content}
          </div>
        );
      }
      const leftText = ln.kind === "add" ? "" : ln.content;
      const rightText = ln.kind === "del" ? "" : ln.content;
      return (
        <div
          key={idx}
          className="grid grid-cols-2 divide-x divide-[var(--border-subtle)] font-mono-code text-[11.5px] leading-5"
        >
          <div
            className={cn(
              "flex px-2 whitespace-pre overflow-x-auto",
              ln.kind === "del" && "bg-[#fee2e2] dark:bg-red-500/15 text-[#b91c1c] dark:text-red-300"
            )}
          >
            <span className="w-8 shrink-0 text-slate-400 dark:text-zinc-500 select-none text-right pr-2">
              {ln.old_line ?? ""}
            </span>
            <span>{leftText}</span>
          </div>
          <div
            className={cn(
              "flex px-2 whitespace-pre overflow-x-auto",
              ln.kind === "add" &&
                "bg-[#dcfce7] dark:bg-emerald-500/15 text-[#047857] dark:text-emerald-300"
            )}
          >
            <span className="w-8 shrink-0 text-slate-400 dark:text-zinc-500 select-none text-right pr-2">
              {ln.new_line ?? ""}
            </span>
            <span>{rightText}</span>
          </div>
        </div>
      );
    });
  };

  const subagentCount = activeThreadId
    ? subagentsByThread[activeThreadId]?.length || 0
    : 0;

  const handleStartResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = diffPaneWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: MouseEvent) => {
      setDiffPaneWidth(startWidth + (startX - ev.clientX));
    };
    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <aside
      style={{ width: `${diffPaneWidth}px` }}
      className="relative shrink-0 h-full flex flex-col bg-[var(--bg-sidebar)] border-l border-[var(--border-subtle)]"
    >
      {/* Left Drag-Resize Handle with Visible Center Grip */}
      <div
        onMouseDown={handleStartResize}
        onDoubleClick={() => setDiffPaneWidth(480)}
        title="拖拽调节右侧边栏宽度（双击恢复默认）"
        className="group/resize absolute top-0 -left-1 w-2 h-full cursor-col-resize hover:bg-blue-500/25 active:bg-blue-500/45 transition-colors z-20 flex items-center justify-center"
      >
        <span className="w-1 h-11 rounded-full bg-blue-500/55 group-hover/resize:bg-blue-600 transition-colors" />
      </div>
      {/* Primary Inspector Switcher: Diff Review vs Referenced File vs Subagents */}
      <div
        data-tauri-drag-region
        onMouseDown={handleWindowHeaderMouseDown}
        className="h-[52px] px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0 bg-[var(--bg-sidebar)] select-none"
      >
        <div className="flex items-center gap-0.5 bg-slate-200/75 dark:bg-zinc-900 p-1 rounded-xl overflow-x-auto">
          <button
            onClick={() => setRightPaneTab("diff")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-all shrink-0 cursor-pointer",
              rightPaneTab === "diff"
                ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-bold shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 font-medium"
            )}
          >
            <GitCompare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            代码审查
            {(gitStatus?.changed_files.length || 0) > 0 && (
              <span className="px-1.5 rounded-full text-[10.5px] font-mono-code font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400">
                {gitStatus?.changed_files.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setRightPaneTab("file")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-all shrink-0 cursor-pointer",
              rightPaneTab === "file"
                ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-bold shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 font-medium"
            )}
          >
            <FileCode2 className="w-3.5 h-3.5 text-sky-500" />
            文件详情
            {inspectedFile && (
              <span className="max-w-[88px] truncate text-[10.5px] font-mono-code text-slate-500 dark:text-sky-400">
                {inspectedFile.targetPath.split(/[\\/]/).pop()}
              </span>
            )}
          </button>

          <button
            onClick={() => setRightPaneTab("subagents")}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition-all shrink-0 cursor-pointer",
              rightPaneTab === "subagents"
                ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-bold shadow-xs"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 font-medium"
            )}
          >
            <Bot className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
            子智能体
            {subagentCount > 0 && (
              <span className="px-1.5 rounded-full text-[10.5px] font-mono-code font-bold bg-purple-600 text-white">
                {subagentCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => toggleDiffPane(false)}
            title="收起右侧边栏 (Cmd/Ctrl+Shift+D)"
            className="p-1.5 rounded-lg text-slate-600 dark:text-zinc-400 bg-slate-200/70 dark:bg-zinc-800/70 hover:bg-slate-300/70 dark:hover:bg-zinc-700 hover:text-[var(--text-primary)] shrink-0 cursor-pointer transition-colors"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
          <WindowControls />
        </div>
      </div>

      {rightPaneTab === "subagents" ? (
        <SubagentsInspector />
      ) : rightPaneTab === "file" ? (
        <FileReferenceInspector />
      ) : (
        <>
          {/* Range Tabs Header */}
          <div className="h-11 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {(
            [
              ["unstaged", "Unstaged"],
              ["staged", "Staged"],
              ["vs_base", "vs Base"],
              ["last_turn", "Last Turn"],
            ] as [DiffRangeMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setDiffMode(mode)}
              className={cn(
                "px-2.5 py-1 rounded-lg text-[11.5px] transition-all cursor-pointer border",
                diffMode === mode
                  ? "bg-white dark:bg-zinc-800 border-slate-300/85 dark:border-zinc-700 text-slate-900 dark:text-zinc-100 font-bold shadow-2xs"
                  : "bg-slate-200/55 dark:bg-zinc-900/80 border-transparent text-slate-500 dark:text-zinc-400 hover:bg-slate-200/90 dark:hover:bg-zinc-800 hover:text-slate-800 dark:hover:text-zinc-200 font-medium"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => refreshGitAndDiff()}
          title="刷新 Git 状态与 Diff"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Changed File Tree */}
      <div className="max-h-48 overflow-y-auto border-b border-[var(--border-subtle)] px-2.5 py-2 space-y-0.5 shrink-0">
        <div className="px-1.5 pb-1.5 flex items-center justify-between text-[11.5px]">
          <span className="font-semibold text-slate-500 dark:text-zinc-400">
            变更文件 ({gitStatus?.changed_files.length || 0})
          </span>
          <div className="flex items-center gap-2.5 font-semibold">
            <button
              onClick={() => handleStage([])}
              className="text-emerald-600 dark:text-emerald-400 hover:underline transition-colors cursor-pointer"
            >
              Stage All
            </button>
            <button
              onClick={() => handleUnstage([])}
              className="text-emerald-600 dark:text-emerald-400 hover:text-amber-600 dark:hover:text-amber-400 hover:underline transition-colors cursor-pointer"
            >
              Unstage All
            </button>
          </div>
        </div>

        {(gitStatus?.changed_files || []).length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-400 dark:text-zinc-500">
            工作区干净，暂无未提交改动
          </div>
        ) : (
          gitStatus?.changed_files.map((file) => {
            const selected =
              (currentFileDiff?.path || selectedDiffFile) === file.path;
            return (
              <div
                key={`${file.path}-${file.staged}`}
                onClick={() => setSelectedDiffFile(file.path)}
                className={cn(
                  "group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors",
                  selected
                    ? "bg-blue-500/[0.11] dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold"
                    : "text-slate-700 dark:text-zinc-300 hover:bg-slate-200/60 dark:hover:bg-zinc-800/60"
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={cn(
                      "w-4 text-center font-mono-code text-[10.5px] font-bold rounded",
                      file.status === "A" || file.status === "U"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : file.status === "D"
                        ? "text-red-600 dark:text-red-400"
                        : "text-amber-500"
                    )}
                  >
                    {file.status}
                  </span>
                  <span className="truncate font-mono-code text-[11.5px]">
                    {file.path}
                  </span>
                  {file.staged && (
                    <span className="text-[9.5px] px-1.5 py-0.2 rounded-full bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-semibold">
                      staged
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono-code text-[10.5px] font-bold text-emerald-600 dark:text-emerald-400 group-hover:hidden">
                    +{file.additions}
                  </span>
                  <span className="font-mono-code text-[10.5px] font-bold text-red-600 dark:text-red-400 group-hover:hidden">
                    -{file.deletions}
                  </span>

                  <div
                    className="hidden group-hover:flex items-center gap-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {file.staged ? (
                      <button
                        title="取消暂存 (Unstage)"
                        onClick={() => handleUnstage([file.path])}
                        className="p-0.5 rounded hover:bg-zinc-300 dark:hover:bg-zinc-700"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        title="暂存文件 (Stage)"
                        onClick={() => handleStage([file.path])}
                        className="p-0.5 rounded hover:bg-zinc-300 dark:hover:bg-zinc-700"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      title="放弃修改还原文件 (Revert)"
                      onClick={() => handleRevert([file.path])}
                      className="p-0.5 rounded hover:bg-red-500/20 hover:text-red-500"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected File Toolbar (Unified / Split / Quick Inline Edit) */}
      {currentFileDiff && (
        <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-white dark:bg-[var(--bg-canvas)]/70 shrink-0">
          <span className="font-mono-code text-xs font-bold truncate text-[var(--text-primary)]">
            {currentFileDiff.path}
          </span>

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => setDiffViewStyle("unified")}
              title="Unified 视图"
              className={cn(
                "p-1 rounded-md text-xs cursor-pointer transition-colors",
                diffViewStyle === "unified"
                  ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                  : "text-slate-400 hover:text-[var(--text-primary)]"
              )}
            >
              <Rows2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setDiffViewStyle("split")}
              title="Split 双栏对比视图"
              className={cn(
                "p-1 rounded-md text-xs cursor-pointer transition-colors",
                diffViewStyle === "split"
                  ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                  : "text-slate-400 hover:text-[var(--text-primary)]"
              )}
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setDiffViewStyle("quick_edit")}
              title="内联快速编辑模式 (无需切出外部 IDE 即可顺手修改保存)"
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer border",
                diffViewStyle === "quick_edit"
                  ? "bg-blue-600 border-blue-600 text-white"
                  : "bg-blue-50 dark:bg-blue-500/15 border-blue-200/80 dark:border-blue-500/25 text-blue-600 dark:text-blue-400 hover:bg-blue-100/80"
              )}
            >
              <Edit3 className="w-3 h-3" />
              Quick Edit
            </button>

            {diffViewStyle === "quick_edit" && editorDirty && (
              <button
                onClick={handleSaveInlineEdit}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Save className="w-3 h-3" />
                Save
              </button>
            )}
          </div>
        </div>
      )}

      {/* Diff Body or CodeMirror Quick Editor */}
      <div className="flex-1 overflow-auto bg-[var(--bg-canvas)] select-text">
        {!currentFileDiff ? (
          <div className="h-full flex flex-col items-center justify-center text-xs text-zinc-400 gap-2 p-6 text-center">
            <FilePlus2 className="w-7 h-7 opacity-40" />
            <span>暂无可显示的 Diff 内容</span>
          </div>
        ) : diffViewStyle === "quick_edit" ? (
          <div
            className="h-full text-xs"
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                handleSaveInlineEdit();
              }
            }}
          >
            <CodeMirror
              value={editorContent}
              height="100%"
              theme={theme === "dark" ? oneDark : "light"}
              extensions={languageExtensionForPath(currentFileDiff.path)}
              onChange={(val) => {
                setEditorContent(val);
                setEditorDirty(true);
              }}
            />
          </div>
        ) : diffViewStyle === "split" ? (
          <div>{renderSplitRows(currentFileDiff.lines)}</div>
        ) : (
          <div className="divide-y divide-slate-100/60 dark:divide-zinc-100/5">
            {currentFileDiff.lines.map((ln, idx) => {
              if (ln.kind === "hunk") {
                return (
                  <div
                    key={idx}
                    className="px-3 py-1 bg-[#eff6ff] dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono-code text-[11px] font-medium"
                  >
                    {ln.content}
                  </div>
                );
              }

              const lineNo = ln.new_line ?? ln.old_line ?? 0;
              const side: "old" | "new" = ln.kind === "del" ? "old" : "new";
              const isCommenting =
                commentingLine?.line === lineNo && commentingLine?.side === side;
              const lineComments = reviewComments.filter(
                (c) =>
                  c.file_path === currentFileDiff.path &&
                  c.start_line === lineNo &&
                  c.side === side
              );

              return (
                <React.Fragment key={idx}>
                  <div
                    className={cn(
                      "group flex items-start font-mono-code text-[11.5px] leading-5 px-2",
                      ln.kind === "add" &&
                        "bg-[#dcfce7] dark:bg-emerald-500/15 text-[#047857] dark:text-emerald-300",
                      ln.kind === "del" &&
                        "bg-[#fee2e2] dark:bg-red-500/15 text-[#b91c1c] dark:text-red-300"
                    )}
                  >
                    <button
                      onClick={() => setCommentingLine({ side, line: lineNo })}
                      title="在此行添加 Review 批注"
                      className="opacity-0 group-hover:opacity-100 w-4 h-5 flex items-center justify-center text-blue-500 shrink-0 cursor-pointer"
                    >
                      <MessageSquarePlus className="w-3 h-3" />
                    </button>
                    <span className="w-8 shrink-0 text-right pr-2 text-slate-400 dark:text-zinc-500 select-none">
                      {ln.old_line ?? ""}
                    </span>
                    <span className="w-8 shrink-0 text-right pr-2 text-slate-400 dark:text-zinc-500 select-none">
                      {ln.new_line ?? ""}
                    </span>
                    <span className="w-4 shrink-0 select-none font-bold opacity-80">
                      {ln.kind === "add" ? "+" : ln.kind === "del" ? "-" : " "}
                    </span>
                    <span className="whitespace-pre-wrap break-all flex-1">
                      {ln.content}
                    </span>
                  </div>

                  {/* Existing Line Review Comments */}
                  {lineComments.map((c) => (
                    <div
                      key={c.id}
                      className="mx-3.5 my-2 p-3 rounded-xl bg-[#f0f7ff] dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/25 text-xs flex items-start justify-between gap-2 shadow-2xs"
                    >
                      <div className="space-y-1">
                        <div className="text-[10.5px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
                          Review Note ({c.status})
                        </div>
                        <div className="text-[var(--text-primary)] leading-relaxed">{c.body}</div>
                      </div>
                      <button
                        onClick={async () => {
                          await api.deleteReviewComment(c.id);
                          if (activeThreadId) await refreshReviewComments(activeThreadId);
                        }}
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}

                  {/* New Inline Comment Editor */}
                  {isCommenting && (
                    <div className="mx-4 my-2 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-blue-500/40 space-y-2 shadow-md">
                      <textarea
                        autoFocus
                        rows={2}
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        placeholder={`针对第 ${lineNo} 行输入代码修改意见...`}
                        className="w-full text-xs bg-transparent focus:outline-none resize-none text-[var(--text-primary)]"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setCommentingLine(null)}
                          className="px-2 py-1 rounded text-[11px] text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                        >
                          取消
                        </button>
                        <button
                          onClick={() => handleAddInlineComment(false)}
                          className="px-2.5 py-1 rounded text-[11px] font-medium bg-zinc-200 dark:bg-zinc-800 text-[var(--text-primary)]"
                        >
                          暂存批注
                        </button>
                        <button
                          onClick={() => handleAddInlineComment(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-blue-600 text-white"
                        >
                          <Send className="w-3 h-3" />
                          立即让 Agent 修改
                        </button>
                      </div>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>

      {/* Pending Draft Comments Batch Flush Banner */}
      {draftComments.length > 0 && (
        <div className="px-3 py-2 bg-blue-500/10 border-t border-blue-500/25 flex items-center justify-between text-xs">
          <span className="text-blue-500 font-medium">
            已添加 {draftComments.length} 条未发送行内批注
          </span>
          <button
            onClick={flushAllDraftCommentsToComposer}
            className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold"
          >
            汇总填入 Composer
          </button>
        </div>
      )}

      {/* Git Commit / Push / Create PR Footer */}
      {gitStatus?.is_git_repo && (
        <div className="p-3 border-t border-[var(--border-subtle)] space-y-2.5 shrink-0 bg-[var(--bg-sidebar)]">
          <div className="flex items-center gap-2">
            <input
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
              placeholder="Commit message..."
              className="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-zinc-900 border border-slate-300/85 dark:border-zinc-700 text-[var(--text-primary)] placeholder:text-slate-400 focus:outline-none focus:border-blue-500 shadow-2xs select-text"
            />
            <button
              onClick={handleGenerateCommitMsg}
              title="智能生成 Commit Message"
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#fef3c7] dark:bg-amber-500/15 hover:bg-amber-200/85 dark:hover:bg-amber-500/25 border border-amber-300/70 dark:border-amber-500/25 text-amber-700 dark:text-amber-300 text-xs font-bold shrink-0 cursor-pointer transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              disabled={gitBusy}
              onClick={() => handleCommit(false)}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold bg-slate-200/85 dark:bg-zinc-800 hover:bg-slate-300/80 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-100 cursor-pointer transition-colors"
            >
              <GitCommitHorizontal className="w-3.5 h-3.5" />
              Commit
            </button>
            <button
              disabled={gitBusy}
              onClick={() => handleCommit(true)}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-xs cursor-pointer transition-colors"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              Commit & Push
            </button>
            <button
              disabled={gitBusy}
              onClick={() => {
                setPrTitle(activeThread?.title || commitMsg || "feat: update");
                setPrModalOpen(!prModalOpen);
              }}
              className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold bg-emerald-100/95 dark:bg-emerald-500/15 hover:bg-emerald-200/85 dark:hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 cursor-pointer transition-colors"
            >
              <GitPullRequest className="w-3.5 h-3.5" />
              Create PR
            </button>
          </div>

          {prModalOpen && (
            <div className="p-2.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
              <input
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                placeholder="PR 标题"
                className="w-full px-2 py-1 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
              />
              <textarea
                rows={2}
                value={prBody}
                onChange={(e) => setPrBody(e.target.value)}
                placeholder="PR 描述说明..."
                className="w-full px-2 py-1 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] resize-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  onClick={() => setPrModalOpen(false)}
                  className="px-2 py-1 text-[11px] text-zinc-500"
                >
                  取消
                </button>
                <button
                  onClick={handleCreatePr}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                >
                  <Check className="w-3 h-3" />
                  创建 GitHub PR
                </button>
              </div>
            </div>
          )}
        </div>
      )}
        </>
      )}
    </aside>
  );
};
