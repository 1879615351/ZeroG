import React, { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";
import {
  AtSign,
  Check,
  Copy,
  Edit3,
  Eye,
  FileCode2,
  FileText,
  GitCommitHorizontal,
  GitCompare,
  History,
  Loader2,
  Save,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatBytes, formatRelativeTime } from "@/lib/utils";
import type { FileDiffDto, ReferencedFileSnapshotDto } from "@/lib/types";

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
    case "mdx":
      return [markdown()];
    case "py":
      return [python()];
    default:
      return [];
  }
}

const DiffPatchBlock: React.FC<{ diff: FileDiffDto }> = ({ diff }) => {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden shadow-2xs">
      <div className="px-3 py-1.5 bg-slate-100/90 dark:bg-zinc-900/80 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px] font-mono-code">
        <span className="truncate font-semibold text-[var(--text-primary)]">{diff.path}</span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="text-emerald-600 dark:text-emerald-400 font-bold">+{diff.additions}</span>
          <span className="text-red-600 dark:text-red-400 font-bold">-{diff.deletions}</span>
        </span>
      </div>

      <div className="divide-y divide-slate-100/60 dark:divide-zinc-500/5 overflow-x-auto">
        {diff.lines.map((ln, idx) => {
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
          return (
            <div
              key={idx}
              className={cn(
                "flex items-start font-mono-code text-[11.5px] leading-5 px-2",
                ln.kind === "add" &&
                  "bg-[#dcfce7] dark:bg-emerald-500/15 text-[#047857] dark:text-emerald-300",
                ln.kind === "del" &&
                  "bg-[#fee2e2] dark:bg-red-500/15 text-[#b91c1c] dark:text-red-300"
              )}
            >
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
          );
        })}
      </div>
    </div>
  );
};

export const FileReferenceInspector: React.FC = () => {
  const {
    theme,
    threads,
    projects,
    activeThreadId,
    activeProjectId,
    inspectedFile,
    recentInspectedFiles,
    openReferencedFile,
    setRightPaneTab,
    setSelectedDiffFile,
    injectIntoComposer,
    refreshGitAndDiff,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const activeProject =
    projects.find((p) => p.id === (activeThread?.project_id || activeProjectId)) ||
    projects[0] ||
    null;
  const effectiveCwd = activeThread?.cwd || activeProject?.root_path || "";

  const [snap, setSnap] = useState<ReferencedFileSnapshotDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // "content" vs "changes" sub-view
  const [subTab, setSubTab] = useState<"content" | "changes">("content");
  // Within "content": "code" (line-numbered), "preview" (markdown), or "edit" (CodeMirror)
  const [contentMode, setContentMode] = useState<"code" | "preview" | "edit">("code");
  const [editDraft, setEditDraft] = useState("");
  const [editDirty, setEditDirty] = useState(false);
  const [copied, setCopied] = useState(false);

  // Highlighted line range inside "code" view
  const [highlightRange, setHighlightRange] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const targetLineRef = useRef<HTMLDivElement | null>(null);

  // Selected historical commit in "changes" view
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [commitDiff, setCommitDiff] = useState<FileDiffDto | null>(null);
  const [commitDiffLoading, setCommitDiffLoading] = useState(false);

  // Load referenced file snapshot whenever `inspectedFile` changes
  useEffect(() => {
    if (!inspectedFile || !effectiveCwd) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCommitDiff(null);
    setSelectedCommitSha(null);

    api
      .inspectReferencedFile(effectiveCwd, inspectedFile.targetPath)
      .then((res) => {
        if (cancelled) return;
        setSnap(res);
        setEditDraft(res.content);
        setEditDirty(false);
        const mdFile = /\.(md|mdx|markdown)$/i.test(res.rel_path);
        setContentMode(
          mdFile && !inspectedFile.startLine ? "preview" : "code"
        );

        if (inspectedFile.startLine) {
          setHighlightRange({
            start: inspectedFile.startLine,
            end: inspectedFile.endLine || inspectedFile.startLine,
          });
        } else {
          setHighlightRange(null);
        }

        // Choose default subTab intelligently
        if (inspectedFile.preferTab) {
          setSubTab(inspectedFile.preferTab);
        } else if (!res.exists && (res.working_diff || res.commits.length > 0)) {
          setSubTab("changes");
        } else {
          setSubTab("content");
        }

        // Pre-select latest commit if no uncommitted working diff exists
        if (!res.working_diff && res.commits.length > 0) {
          setSelectedCommitSha(res.commits[0].sha);
        }
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setSnap(null);
        setError(String(e));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [inspectedFile?.targetPath, inspectedFile?.nonce, effectiveCwd]);

  // Auto-scroll to highlighted line in source code view
  useEffect(() => {
    if (
      subTab === "content" &&
      contentMode === "code" &&
      highlightRange &&
      !loading
    ) {
      const timer = setTimeout(() => {
        targetLineRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [subTab, contentMode, highlightRange?.start, snap?.rel_path, loading, inspectedFile?.nonce]);

  // Fetch diff for selected historical commit
  useEffect(() => {
    if (!selectedCommitSha || !snap?.in_workspace || !effectiveCwd) {
      setCommitDiff(null);
      return;
    }
    let cancelled = false;
    setCommitDiffLoading(true);
    api
      .getFileCommitDiff(effectiveCwd, snap.rel_path, selectedCommitSha)
      .then((d) => {
        if (!cancelled) {
          setCommitDiff(d);
          setCommitDiffLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCommitDiff(null);
          setCommitDiffLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCommitSha, snap?.rel_path, snap?.in_workspace, effectiveCwd]);

  const codeLines = useMemo(() => {
    if (!snap?.content) return [];
    return snap.content.split("\n");
  }, [snap?.content]);

  const isMarkdown = useMemo(() => {
    const p = snap?.rel_path.toLowerCase() || "";
    return p.endsWith(".md") || p.endsWith(".mdx") || p.endsWith(".markdown");
  }, [snap?.rel_path]);

  const handleCopyPath = async () => {
    if (!snap) return;
    const target = snap.in_workspace ? snap.rel_path : snap.abs_path;
    try {
      await writeText(target);
    } catch {
      await navigator.clipboard?.writeText(target);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleSaveEdit = async () => {
    if (!snap || !snap.in_workspace || !effectiveCwd) return;
    try {
      await api.saveInlineEdit(effectiveCwd, snap.rel_path, editDraft);
      setEditDirty(false);
      const refreshed = await api.inspectReferencedFile(effectiveCwd, snap.rel_path);
      setSnap(refreshed);
      await refreshGitAndDiff(effectiveCwd);
      showToast(`已保存 ${snap.rel_path}`, "success");
    } catch (e) {
      showToast(`保存失败: ${String(e)}`, "error");
    }
  };

  const handleMentionInComposer = () => {
    if (!snap) return;
    if (highlightRange) {
      const slice = codeLines
        .slice(Math.max(0, highlightRange.start - 1), highlightRange.end)
        .join("\n");
      injectIntoComposer("", [
        {
          kind: "snippet",
          label: `${snap.rel_path}:L${highlightRange.start}-L${highlightRange.end}`,
          path: snap.abs_path,
          content: slice,
        },
      ]);
      showToast(
        `已引用 ${snap.rel_path} (L${highlightRange.start}-L${highlightRange.end}) 至输入框`,
        "success"
      );
    } else {
      injectIntoComposer("", [
        {
          kind: "file",
          label: snap.rel_path,
          path: snap.abs_path,
        },
      ]);
      showToast(`已引用 ${snap.rel_path} 至输入框`, "success");
    }
  };

  const handleLineClick = (lineNumber: number, shiftKey: boolean) => {
    setHighlightRange((prev) => {
      if (shiftKey && prev) {
        return {
          start: Math.min(prev.start, lineNumber),
          end: Math.max(prev.start, lineNumber),
        };
      }
      if (prev && prev.start === lineNumber && prev.end === lineNumber) {
        return null;
      }
      return { start: lineNumber, end: lineNumber };
    });
  };

  if (!inspectedFile) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-zinc-400 gap-2.5">
        <FileCode2 className="w-8 h-8 opacity-40 text-blue-500" />
        <div className="font-medium text-[var(--text-secondary)]">
          尚未选择引用文件
        </div>
        <p className="max-w-[260px] leading-relaxed text-[11px]">
          在左侧对话中点击 Agent 回复里的文件链接、代码路径标签或工具调用卡片，即可在此处直接查看源码内容与 Git 变更记录。
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Recent Inspected Files Mini-Tabs */}
      {recentInspectedFiles.length > 1 && (
        <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] flex items-center gap-1 overflow-x-auto shrink-0 bg-[var(--bg-canvas)]/30">
          {recentInspectedFiles.map((pathItem) => {
            const base = pathItem.split(/[\\/]/).pop() || pathItem;
            const active = inspectedFile.targetPath === pathItem;
            return (
              <button
                key={pathItem}
                onClick={() => openReferencedFile(pathItem)}
                title={pathItem}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono-code shrink-0 transition-colors cursor-pointer",
                  active
                    ? "bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold"
                    : "text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)]"
                )}
              >
                <FileCode2 className="w-3 h-3 shrink-0" />
                <span className="max-w-[120px] truncate">{base}</span>
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="flex-1 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
          <span>正在加载文件内容与变更记录…</span>
        </div>
      ) : error || !snap ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
          <FileText className="w-7 h-7 text-zinc-400 opacity-50" />
          <div className="text-xs font-medium text-[var(--text-primary)]">
            无法加载引用文件
          </div>
          <div className="text-[11px] font-mono-code text-red-500 break-all max-w-sm">
            {error || inspectedFile.targetPath}
          </div>
        </div>
      ) : (
        <>
          {/* File Metadata & Sub-Tab Bar */}
          <div className="px-3 py-2 border-b border-[var(--border-subtle)] space-y-2 shrink-0 bg-[var(--bg-canvas)]/45">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span
                  title={snap.abs_path}
                  className="font-mono-code text-xs font-semibold text-[var(--text-primary)] truncate"
                >
                  {snap.rel_path}
                </span>
                {highlightRange && (
                  <span className="px-1.5 py-0.2 rounded text-[10px] font-mono-code bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                    {highlightRange.start === highlightRange.end
                      ? `L${highlightRange.start}`
                      : `L${highlightRange.start}-L${highlightRange.end}`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={handleCopyPath}
                  title="复制文件路径"
                  className="p-1 rounded hover:bg-zinc-200/70 dark:hover:bg-zinc-800 text-zinc-500 hover:text-[var(--text-primary)]"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  onClick={handleMentionInComposer}
                  title={
                    highlightRange
                      ? "将选中行代码片段插入 Composer"
                      : "将此文件引用至 Composer"
                  }
                  className="p-1 rounded hover:bg-zinc-200/70 dark:hover:bg-zinc-800 text-zinc-500 hover:text-blue-500"
                >
                  <AtSign className="w-3.5 h-3.5" />
                </button>
                {snap.working_diff && (
                  <button
                    onClick={() => {
                      setSelectedDiffFile(snap.rel_path);
                      setRightPaneTab("diff");
                    }}
                    title="在全局 Diff 面板中打开以执行行级批注或暂存"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium bg-blue-500/10 text-blue-500 hover:bg-blue-500/20"
                  >
                    <GitCompare className="w-3 h-3" />
                    审阅批注
                  </button>
                )}
              </div>
            </div>

            {/* Segmented Switcher: 文件内容 vs 变更记录 */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-slate-200/75 dark:bg-zinc-900 p-1 rounded-xl">
                <button
                  onClick={() => setSubTab("content")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] transition-all cursor-pointer",
                    subTab === "content"
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-bold shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 font-medium"
                  )}
                >
                  <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  文件内容
                  {snap.exists && (
                    <span className="text-[10px] font-mono-code opacity-70">
                      {snap.line_count}L
                    </span>
                  )}
                </button>

                <button
                  onClick={() => setSubTab("changes")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] transition-all cursor-pointer",
                    subTab === "changes"
                      ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 font-bold shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 font-medium"
                  )}
                >
                  <History className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  变更记录
                  {snap.working_diff ? (
                    <span className="px-1.5 rounded-full text-[9.5px] font-semibold bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400">
                      未提交
                    </span>
                  ) : snap.commits.length > 0 ? (
                    <span className="text-[10px] font-mono-code opacity-70">
                      {snap.commits.length}
                    </span>
                  ) : null}
                </button>
              </div>

              {/* Right controls for Content sub-tab */}
              {subTab === "content" && snap.exists && !snap.is_binary && (
                <div className="flex items-center gap-1">
                  {isMarkdown && (
                    <button
                      onClick={() =>
                        setContentMode((m) => (m === "preview" ? "code" : "preview"))
                      }
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer",
                        contentMode === "preview"
                          ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                          : "bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 hover:text-[var(--text-primary)]"
                      )}
                    >
                      <Eye className="w-3 h-3" />
                      {contentMode === "preview" ? "查看源码" : "渲染预览"}
                    </button>
                  )}

                  {snap.in_workspace && (
                    <button
                      onClick={() =>
                        setContentMode((m) => (m === "edit" ? "code" : "edit"))
                      }
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors",
                        contentMode === "edit"
                          ? "bg-blue-600 text-white"
                          : "bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 hover:text-[var(--text-primary)]"
                      )}
                    >
                      <Edit3 className="w-3 h-3" />
                      {contentMode === "edit" ? "退出编辑" : "编辑"}
                    </button>
                  )}

                  {contentMode === "edit" && editDirty && (
                    <button
                      onClick={handleSaveEdit}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <Save className="w-3 h-3" />
                      保存
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Main Body: Content vs Changes */}
          {subTab === "content" ? (
            <div className="flex-1 overflow-auto bg-[var(--bg-canvas)] select-text">
              {!snap.exists ? (
                <div className="p-6 text-center text-xs text-zinc-400 space-y-2">
                  <div>该文件在当前工作区已被删除或尚未创建。</div>
                  <button
                    onClick={() => setSubTab("changes")}
                    className="px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium"
                  >
                    查看变更与提交历史
                  </button>
                </div>
              ) : snap.is_binary ? (
                <div className="p-6 text-center text-xs text-zinc-400">
                  二进制文件（{formatBytes(snap.size_bytes)}），不支持文本预览。
                </div>
              ) : contentMode === "preview" && isMarkdown ? (
                <div className="p-4">
                  <MarkdownRenderer
                    content={snap.content}
                    className="text-[13px] leading-relaxed"
                  />
                </div>
              ) : contentMode === "edit" ? (
                <div
                  className="h-full text-xs"
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                      e.preventDefault();
                      handleSaveEdit();
                    }
                  }}
                >
                  <CodeMirror
                    value={editDraft}
                    height="100%"
                    theme={theme === "dark" ? oneDark : "light"}
                    extensions={languageExtensionForPath(snap.rel_path)}
                    onChange={(val) => {
                      setEditDraft(val);
                      setEditDirty(true);
                    }}
                  />
                </div>
              ) : (
                <div className="py-1.5 font-mono-code text-[11.5px] leading-5">
                  {codeLines.map((lineText, idx) => {
                    const lineNo = idx + 1;
                    const isHighlighted =
                      highlightRange !== null &&
                      lineNo >= highlightRange.start &&
                      lineNo <= highlightRange.end;
                    const isFirstTarget = highlightRange?.start === lineNo;

                    return (
                      <div
                        key={lineNo}
                        ref={isFirstTarget ? targetLineRef : undefined}
                        className={cn(
                          "flex items-start px-2 transition-colors",
                          isHighlighted
                            ? "bg-amber-500/15 dark:bg-amber-500/18 border-l-2 border-amber-500"
                            : "hover:bg-zinc-200/35 dark:hover:bg-zinc-800/35"
                        )}
                      >
                        <button
                          type="button"
                          onClick={(e) => handleLineClick(lineNo, e.shiftKey)}
                          title="点击高亮该行（按住 Shift 点击可选择多行范围）"
                          className={cn(
                            "w-10 shrink-0 text-right pr-3 select-none cursor-pointer",
                            isHighlighted
                              ? "text-amber-600 dark:text-amber-400 font-semibold"
                              : "text-zinc-400 hover:text-[var(--text-primary)]"
                          )}
                        >
                          {lineNo}
                        </button>
                        <span className="whitespace-pre-wrap break-all flex-1 text-[var(--text-primary)]">
                          {lineText || " "}
                        </span>
                      </div>
                    );
                  })}
                  {snap.is_truncated && (
                    <div className="px-3 py-2 text-[11px] text-amber-500 border-t border-[var(--border-subtle)]">
                      文件超过 1 MB，仅展示前 1 MB 内容（总大小 {formatBytes(snap.size_bytes)}）。
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3 space-y-4 bg-[var(--bg-canvas)] select-text">
              {/* 1. Working Tree Uncommitted Changes */}
              <section className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <GitCompare className="w-3.5 h-3.5 text-amber-500" />
                    当前未提交变更 (Working Copy)
                  </span>
                  {snap.working_diff && (
                    <span className="text-[11px] text-zinc-400 font-mono-code">
                      状态: {snap.working_diff.status}
                    </span>
                  )}
                </div>

                {snap.working_diff ? (
                  <DiffPatchBlock diff={snap.working_diff} />
                ) : (
                  <div className="px-3 py-2.5 rounded-xl border border-dashed border-[var(--border-subtle)] text-xs text-zinc-400">
                    当前工作区中该文件无未提交改动。
                  </div>
                )}
              </section>

              {/* 2. Git Commit History */}
              <section className="space-y-2">
                <div className="font-semibold text-xs text-[var(--text-primary)] flex items-center gap-1.5">
                  <GitCommitHorizontal className="w-3.5 h-3.5 text-blue-500" />
                  历史提交记录 ({snap.commits.length})
                </div>

                {snap.commits.length === 0 ? (
                  <div className="px-3 py-3 rounded-xl border border-dashed border-[var(--border-subtle)] text-xs text-zinc-400">
                    暂无该文件的 Git 历史提交记录。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {snap.commits.map((c) => {
                      const active = selectedCommitSha === c.sha;
                      return (
                        <div
                          key={c.sha}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCommitSha((prev) =>
                                prev === c.sha ? null : c.sha
                              )
                            }
                            className={cn(
                              "w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                              active
                                ? "bg-blue-500/10"
                                : "hover:bg-[var(--bg-hover)]"
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {c.summary}
                              </div>
                              <div className="text-[10.5px] text-zinc-500 flex items-center gap-1.5 mt-0.5">
                                <span className="font-mono-code text-blue-500">
                                  {c.short_sha}
                                </span>
                                <span>•</span>
                                <span className="truncate">{c.author}</span>
                              </div>
                            </div>
                            <span className="text-[10.5px] text-zinc-400 shrink-0">
                              {formatRelativeTime(c.timestamp_ms)}
                            </span>
                          </button>

                          {active && (
                            <div className="p-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                              {commitDiffLoading ? (
                                <div className="py-4 flex items-center justify-center gap-2 text-xs text-zinc-400">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                                  <span>读取提交 Diff…</span>
                                </div>
                              ) : commitDiff ? (
                                <DiffPatchBlock diff={commitDiff} />
                              ) : (
                                <div className="py-2 text-center text-xs text-zinc-400">
                                  该次提交未包含可展示的文本行改动
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
};
