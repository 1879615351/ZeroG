import React, { useEffect, useState } from "react";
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
  ArrowLeft,
  AtSign,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderTree,
  GitBranch,
  PanelLeftOpen,
  RefreshCw,
  Save,
  Search,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatBytes } from "@/lib/utils";
import {
  WindowControls,
  handleWindowHeaderMouseDown,
} from "@/components/layout/WindowControls";
import type { RepoFileDetailDto, RepoTreeEntryDto } from "@/lib/types";

function languageForFile(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "rs":
      return [rust()];
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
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

interface OpenFileTab {
  relPath: string;
  detail: RepoFileDetailDto;
  draftContent: string;
  dirty: boolean;
  previewMarkdown: boolean;
}

export const RepoExplorerPage: React.FC = () => {
  const {
    theme,
    sidebarOpen,
    toggleSidebar,
    cliEnv,
    projects,
    threads,
    activeProjectId,
    activeThreadId,
    setCenterView,
    injectIntoComposer,
    refreshGitAndDiff,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const activeProject =
    projects.find((p) => p.id === (activeThread?.project_id || activeProjectId)) ||
    projects[0] ||
    null;

  // Target directory: defaults to activeThread.cwd (supports inspecting isolated Worktrees!) or project.root_path
  const [customCwd, setCustomCwd] = useState<string | null>(null);
  const currentCwd =
    customCwd || activeThread?.cwd || activeProject?.root_path || "";

  const [showHidden, setShowHidden] = useState(false);
  const [dirMap, setDirMap] = useState<Record<string, RepoTreeEntryDto[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<string[]>([]);

  const [tabs, setTabs] = useState<OpenFileTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [treeWidth, setTreeWidth] = useState<number>(290);

  const loadDirectory = async (relDir: string) => {
    if (!currentCwd) return;
    try {
      const entries = await api.listRepoDir(
        currentCwd,
        relDir || null,
        showHidden
      );
      setDirMap((prev) => ({ ...prev, [relDir]: entries }));
    } catch (e) {
      showToast(`加载目录失败: ${String(e)}`, "error");
    }
  };

  // Reload root tree when cwd or showHidden changes
  useEffect(() => {
    setDirMap({});
    setExpandedDirs({});
    if (currentCwd) {
      loadDirectory("");
    }
  }, [currentCwd, showHidden]);

  // Fuzzy file search across repo
  useEffect(() => {
    if (!searchQuery.trim() || !currentCwd) {
      setSearchHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      api.listWorkspaceFiles(currentCwd, searchQuery.trim(), 50).then((res) => {
        if (!cancelled) setSearchHits(res);
      });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, currentCwd]);

  const toggleFolder = async (relPath: string) => {
    const nextOpen = !expandedDirs[relPath];
    setExpandedDirs((prev) => ({ ...prev, [relPath]: nextOpen }));
    if (nextOpen && !dirMap[relPath]) {
      await loadDirectory(relPath);
    }
  };

  const openFile = async (relPath: string) => {
    if (!currentCwd) return;
    const existing = tabs.find((t) => t.relPath === relPath);
    if (existing) {
      setActiveTabPath(relPath);
      return;
    }
    try {
      const detail = await api.getRepoFileDetail(currentCwd, relPath);
      const isMd = /\.(md|mdx|markdown)$/i.test(relPath);
      const newTab: OpenFileTab = {
        relPath,
        detail,
        draftContent: detail.content,
        dirty: false,
        previewMarkdown: isMd,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabPath(relPath);
    } catch (e) {
      showToast(`打开文件失败: ${String(e)}`, "error");
    }
  };

  const closeTab = (relPath: string) => {
    const next = tabs.filter((t) => t.relPath !== relPath);
    setTabs(next);
    if (activeTabPath === relPath) {
      setActiveTabPath(next[next.length - 1]?.relPath ?? null);
    }
  };

  const activeTab = tabs.find((t) => t.relPath === activeTabPath) || null;

  const handleSaveCurrentFile = async () => {
    if (!activeTab || !currentCwd || activeTab.detail.is_binary) return;
    try {
      await api.saveInlineEdit(
        currentCwd,
        activeTab.relPath,
        activeTab.draftContent
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.relPath === activeTab.relPath
            ? {
                ...t,
                dirty: false,
                detail: {
                  ...t.detail,
                  content: t.draftContent,
                  size_bytes: new Blob([t.draftContent]).size,
                  line_count: t.draftContent.split("\n").length,
                },
              }
            : t
        )
      );
      await loadDirectory("");
      await refreshGitAndDiff(currentCwd);
      showToast(`已保存 ${activeTab.relPath}`, "success");
    } catch (e) {
      showToast(`保存失败: ${String(e)}`, "error");
    }
  };

  const handleCreateNewFile = async () => {
    if (!currentCwd) return;
    const rel = window.prompt("输入要新建的文件相对路径（例如 src/new_module.rs 或 AGENTS.md）：");
    if (!rel || !rel.trim()) return;
    const clean = rel.trim().replace(/^\/+/, "");
    try {
      await api.saveInlineEdit(currentCwd, clean, "");
      await loadDirectory("");
      await openFile(clean);
      showToast(`已创建 ${clean}`, "success");
    } catch (e) {
      showToast(`新建文件失败: ${String(e)}`, "error");
    }
  };

  const handleAttachToChat = () => {
    if (!activeTab || !currentCwd) return;
    injectIntoComposer("", [
      {
        kind: "file",
        label: activeTab.relPath,
        path: `${currentCwd}/${activeTab.relPath}`,
      },
    ]);
    showToast(`已将 @${activeTab.relPath} 附加到当前对话输入框`, "success");
  };

  const handleCopyPath = async (abs: boolean) => {
    if (!activeTab) return;
    const val = abs ? activeTab.detail.abs_path : activeTab.relPath;
    try {
      await writeText(val);
    } catch {
      await navigator.clipboard?.writeText(val);
    }
    showToast(`已复制路径: ${val}`, "info");
  };

  const renderTreeNodes = (parentRel: string, depth: number): React.ReactNode => {
    const entries = dirMap[parentRel] || [];
    return entries.map((entry) => {
      const isDir = entry.kind === "dir";
      const isExpanded = !!expandedDirs[entry.rel_path];
      const isSelected = activeTabPath === entry.rel_path;

      const statusColor =
        entry.git_status === "A" || entry.git_status === "U"
          ? "text-emerald-500"
          : entry.git_status === "D"
          ? "text-red-500"
          : entry.git_status === "M"
          ? "text-amber-500"
          : "";

      return (
        <React.Fragment key={entry.rel_path}>
          <div
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            onClick={() =>
              isDir ? toggleFolder(entry.rel_path) : openFile(entry.rel_path)
            }
            className={cn(
              "flex items-center justify-between gap-1.5 pr-2 py-1 rounded-md text-xs cursor-pointer transition-colors",
              isSelected
                ? "bg-blue-500/15 text-blue-500 font-medium"
                : "text-[var(--text-secondary)] hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 hover:text-[var(--text-primary)]"
            )}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {isDir ? (
                <>
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  )}
                  {isExpanded ? (
                    <FolderOpen className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  ) : (
                    <Folder className="w-3.5 h-3.5 text-blue-500/80 shrink-0" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                </>
              )}
              <span className={cn("truncate font-mono-code text-[12px]", statusColor)}>
                {entry.name}
              </span>
            </div>

            {entry.git_status && (
              <span
                className={cn(
                  "text-[10px] font-mono-code font-bold shrink-0",
                  statusColor
                )}
              >
                {isDir ? "●" : entry.git_status}
              </span>
            )}
          </div>

          {isDir && isExpanded && renderTreeNodes(entry.rel_path, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const availableEditors = (cliEnv?.editors || []).filter((e) => e.available);
  const isMdFile = activeTab ? /\.(md|mdx|markdown)$/i.test(activeTab.relPath) : false;

  const handleResizeTree = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = treeWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev: MouseEvent) => {
      setTreeWidth(Math.max(200, Math.min(520, startW + (ev.clientX - startX))));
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
    <div className="flex-1 h-full flex flex-col bg-[var(--bg-canvas)] overflow-hidden">
      {/* Top Explorer Header */}
      <header
        data-tauri-drag-region
        onMouseDown={handleWindowHeaderMouseDown}
        className="h-[52px] px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0 select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {!sidebarOpen && (
            <button
              onClick={() => toggleSidebar(true)}
              title="展开左侧边栏 (Cmd/Ctrl+B)"
              className="p-1.5 rounded-lg bg-blue-500/12 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 shrink-0 cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => setCenterView("thread")}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/70 dark:hover:bg-zinc-700 text-[var(--text-primary)] shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回对话
          </button>

          <FolderTree className="w-4 h-4 text-blue-500 shrink-0" />
          <h1 className="text-sm font-semibold text-[var(--text-primary)] shrink-0">
            仓库文件浏览
          </h1>

          {/* Workspace / Worktree Context Selector */}
          {projects.length > 0 && (
            <select
              value={currentCwd}
              onChange={(e) => {
                setCustomCwd(e.target.value);
                setTabs([]);
                setActiveTabPath(null);
              }}
              className="max-w-xs px-2.5 py-1 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] truncate"
            >
              {activeThread?.env_type === "worktree" && (
                <option value={activeThread.cwd}>
                  [Worktree: {activeThread.worktree_branch}] {activeThread.cwd}
                </option>
              )}
              {projects.map((p) => (
                <option key={p.id} value={p.root_path}>
                  [Project: {p.name}] {p.root_path}
                </option>
              ))}
            </select>
          )}

          {activeThread?.env_type === "worktree" && currentCwd === activeThread.cwd && (
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-emerald-500/10 text-emerald-500 border border-emerald-500/25 shrink-0">
              <GitBranch className="w-3 h-3" />
              隔离 Worktree 视图
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setShowHidden(!showHidden)}
            title="显示/隐藏点号开头的隐藏文件"
            className={cn(
              "inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition-colors",
              showHidden
                ? "bg-blue-500/15 text-blue-500"
                : "text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
            )}
          >
            {showHidden ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
            隐藏文件
          </button>

          <button
            onClick={handleCreateNewFile}
            title="在当前仓库创建新文件"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/60 dark:hover:bg-zinc-700 text-[var(--text-primary)]"
          >
            <FilePlus className="w-3.5 h-3.5 text-emerald-500" />
            新建文件
          </button>

          <button
            onClick={() => loadDirectory("")}
            title="刷新文件树"
            className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <WindowControls />
        </div>
      </header>

      {/* Main Split Body: Left Tree + Right Multi-Tab Viewer/Editor */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Directory Tree & Search */}
        <aside
          style={{ width: `${treeWidth}px` }}
          className="relative shrink-0 h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
        >
          <div
            onMouseDown={handleResizeTree}
            onDoubleClick={() => setTreeWidth(290)}
            title="拖拽调节目录树宽度（双击恢复默认）"
            className="absolute top-0 -right-1 w-2 h-full cursor-col-resize hover:bg-blue-500/40 active:bg-blue-500 transition-colors z-20"
          />
          <div className="p-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="快速过滤搜索文件名..."
                className="flex-1 bg-transparent text-xs text-[var(--text-primary)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="text-zinc-400 hover:text-[var(--text-primary)]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {!currentCwd ? (
              <div className="py-12 text-center text-xs text-zinc-400 px-4">
                请先在左侧导入一个本地代码仓库
              </div>
            ) : searchQuery.trim() ? (
              searchHits.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-400">
                  未找到匹配 `{searchQuery}` 的文件
                </div>
              ) : (
                searchHits.map((rel) => (
                  <button
                    key={rel}
                    onClick={() => openFile(rel)}
                    className={cn(
                      "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left font-mono-code truncate",
                      activeTabPath === rel
                        ? "bg-blue-500/15 text-blue-500 font-medium"
                        : "text-[var(--text-secondary)] hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60"
                    )}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span className="truncate">{rel}</span>
                  </button>
                ))
              )
            ) : (
              renderTreeNodes("", 0)
            )}
          </div>
        </aside>

        {/* Right File Viewer / CodeMirror Editor */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[var(--bg-canvas)]">
          {/* Open File Tabs */}
          {tabs.length > 0 && (
            <div className="h-9 px-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center gap-1 overflow-x-auto shrink-0">
              {tabs.map((tab) => {
                const fileName = tab.relPath.split("/").pop() || tab.relPath;
                const active = tab.relPath === activeTabPath;
                return (
                  <div
                    key={tab.relPath}
                    onClick={() => setActiveTabPath(tab.relPath)}
                    className={cn(
                      "group flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs cursor-pointer shrink-0 transition-colors",
                      active
                        ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] font-medium shadow-xs border border-[var(--border-subtle)]"
                        : "text-zinc-500 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60"
                    )}
                  >
                    <FileText className="w-3 h-3 text-blue-500 shrink-0" />
                    <span className="font-mono-code text-[11.5px] max-w-[160px] truncate">
                      {fileName}
                    </span>
                    {tab.dirty && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.relPath);
                      }}
                      className="text-zinc-400 hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {!activeTab ? (
            <div className="flex-1 flex flex-col items-center justify-center text-zinc-400 gap-2 p-6">
              <FolderTree className="w-9 h-9 opacity-35" />
              <div className="text-sm font-medium text-[var(--text-secondary)]">
                点击左侧任意仓库文件查看源码或 Markdown 文档
              </div>
              <p className="text-xs text-zinc-500">
                支持语法高亮编辑保存 (`Cmd/Ctrl+S`)、Markdown 实时渲染预览以及一键 `@` 引用至当前对话。
              </p>
            </div>
          ) : (
            <>
              {/* Active File Breadcrumb & Action Bar */}
              <div className="px-4 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]/50 shrink-0">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <span className="font-mono-code font-medium text-[var(--text-primary)] truncate">
                    {activeTab.relPath}
                  </span>
                  <span className="text-[11px] text-zinc-400 font-mono-code shrink-0">
                    {activeTab.detail.is_binary
                      ? `${formatBytes(activeTab.detail.size_bytes)} • Binary`
                      : `${activeTab.detail.line_count} lines • ${formatBytes(
                          activeTab.detail.size_bytes
                        )}`}
                  </span>
                  {activeTab.detail.is_truncated && (
                    <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/15 text-amber-500">
                      已截断预览前 1 MB
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isMdFile && !activeTab.detail.is_binary && (
                    <button
                      onClick={() =>
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.relPath === activeTab.relPath
                              ? { ...t, previewMarkdown: !t.previewMarkdown }
                              : t
                          )
                        )
                      }
                      className="px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-primary)]"
                    >
                      {activeTab.previewMarkdown ? "编辑源码" : "Markdown 预览"}
                    </button>
                  )}

                  {activeTab.dirty && (
                    <button
                      onClick={handleSaveCurrentFile}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      <Save className="w-3.5 h-3.5" />
                      保存 (⌘S)
                    </button>
                  )}

                  <button
                    onClick={handleAttachToChat}
                    title="将该文件作为 @ 上下文附加到当前线程输入框"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-600/15 text-blue-500 hover:bg-blue-600/25"
                  >
                    <AtSign className="w-3.5 h-3.5" />
                    引用到对话
                  </button>

                  <button
                    onClick={() => handleCopyPath(false)}
                    title="复制文件相对路径"
                    className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>

                  {availableEditors.length > 0 && (
                    <button
                      onClick={() =>
                        api.openInExternalEditor(
                          availableEditors[0].id,
                          activeTab.detail.abs_path
                        )
                      }
                      title={`在 ${availableEditors[0].name} 中打开此文件`}
                      className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Viewer / Editor Content */}
              <div
                className="flex-1 overflow-auto select-text"
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault();
                    handleSaveCurrentFile();
                  }
                }}
              >
                {activeTab.detail.is_binary ? (
                  <div className="h-full flex flex-col items-center justify-center gap-3 text-xs text-zinc-500 p-6">
                    <div>
                      该文件为二进制格式 ({formatBytes(activeTab.detail.size_bytes)})，不支持纯文本渲染
                    </div>
                    <button
                      onClick={() =>
                        api.openInExternalEditor(
                          "file_manager",
                          activeTab.detail.abs_path
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-zinc-200 dark:bg-zinc-800 text-[var(--text-primary)]"
                    >
                      使用系统默认应用打开
                    </button>
                  </div>
                ) : isMdFile && activeTab.previewMarkdown ? (
                  <div className="max-w-4xl mx-auto p-6">
                    <MarkdownRenderer
                      content={activeTab.draftContent}
                      className="text-[13.5px] leading-relaxed"
                    />
                  </div>
                ) : (
                  <div className="h-full text-xs">
                    <CodeMirror
                      value={activeTab.draftContent}
                      height="100%"
                      theme={theme === "dark" ? oneDark : "light"}
                      extensions={languageForFile(activeTab.relPath)}
                      onChange={(val) => {
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.relPath === activeTab.relPath
                              ? {
                                  ...t,
                                  draftContent: val,
                                  dirty: val !== t.detail.content,
                                }
                              : t
                          )
                        );
                      }}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
};
