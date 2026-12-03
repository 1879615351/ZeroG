import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Blocks,
  BookOpen,
  CheckCircle2,
  PanelLeftOpen,
  Plus,
  Puzzle,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatBytes } from "@/lib/utils";
import {
  WindowControls,
  handleWindowHeaderMouseDown,
} from "@/components/layout/WindowControls";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";
import type { CustomizationsSnapshot, SkillItem } from "@/lib/types";

type ExtTab = "skills" | "rules" | "plugins" | "mcp" | "hooks";

export const ExtensionsCenter: React.FC = () => {
  const {
    sidebarOpen,
    toggleSidebar,
    threads,
    activeThreadId,
    projects,
    activeProjectId,
    showToast,
  } = useAppStore();

  const activeThread = threads.find((t) => t.id === activeThreadId);
  const activeProject = projects.find((p) => p.id === activeProjectId);
  const targetCwd = activeThread?.cwd || activeProject?.root_path || null;

  const [tab, setTab] = useState<ExtTab>("skills");
  const [snapshot, setSnapshot] = useState<CustomizationsSnapshot | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<SkillItem | null>(null);
  const [showRawSkillSource, setShowRawSkillSource] = useState(false);

  // Skill creator / editor state
  const [editingSkill, setEditingSkill] = useState(false);
  const [skillScope, setSkillScope] = useState<"workspace" | "global">("workspace");
  const [skillSlug, setSkillSlug] = useState("");
  const [skillBody, setSkillBody] = useState(
    "---\nname: my-workflow\ndescription: Use this skill when running custom verification steps.\n---\n\n# My Workflow\n\n1. Step one\n2. Step two\n"
  );

  // MCP Add form
  const [mcpName, setMcpName] = useState("");
  const [mcpTarget, setMcpTarget] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");

  // Plugin validation output
  const [validationResult, setValidationResult] = useState<string | null>(null);

  const loadSnapshot = async () => {
    try {
      const snap = await api.getCustomizations(targetCwd);
      setSnapshot(snap);
      if (snap.skills.length > 0 && !selectedSkill) {
        setSelectedSkill(snap.skills[0]);
      }
    } catch (e) {
      showToast(`扫描定制项失败: ${String(e)}`, "error");
    }
  };

  useEffect(() => {
    loadSnapshot();
  }, [targetCwd]);

  const handleSaveSkill = async () => {
    if (!skillSlug.trim()) {
      showToast("请填写 Skill 目录标识符 (slug)", "info");
      return;
    }
    try {
      const savedPath = await api.saveSkill(
        skillScope,
        targetCwd,
        skillSlug.trim(),
        skillBody
      );
      setEditingSkill(false);
      await loadSnapshot();
      showToast(`已保存 SKILL.md 至 ${savedPath}`, "success");
    } catch (e) {
      showToast(`保存 Skill 失败: ${String(e)}`, "error");
    }
  };

  const handleAddMcp = async () => {
    if (!mcpName.trim() || !mcpTarget.trim()) return;
    try {
      const parsedArgs = mcpArgs
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.manageMcpServer("add", mcpName.trim(), mcpTarget.trim(), parsedArgs);
      setMcpName("");
      setMcpTarget("");
      setMcpArgs("");
      await loadSnapshot();
      showToast(`已添加 MCP Server: ${mcpName}`, "success");
    } catch (e) {
      showToast(`MCP 配置失败: ${String(e)}`, "error");
    }
  };

  const budget = snapshot?.rules_budget;
  const budgetPct = budget
    ? Math.min(100, Math.round((budget.used_tokens / budget.total_token_budget) * 100))
    : 0;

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
          <Blocks className="w-4 h-4 text-emerald-500" />
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">
            Antigravity Customizations
          </h1>
          <div className="flex items-center gap-1 bg-zinc-200/60 dark:bg-zinc-900 p-0.5 rounded-lg ml-2">
            {(
              [
                ["skills", `Skills (${snapshot?.skills.length || 0})`],
                ["rules", `Rules (${snapshot?.rules_budget.rules.length || 0})`],
                ["plugins", `Plugins (${snapshot?.plugins.length || 0})`],
                ["mcp", `MCP (${snapshot?.mcp_servers.length || 0})`],
                ["hooks", `Hooks (${snapshot?.hooks.length || 0})`],
              ] as [ExtTab, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                  tab === k
                    ? "bg-[var(--bg-canvas)] text-[var(--text-primary)] shadow-xs"
                    : "text-zinc-500"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={loadSnapshot}
            className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <WindowControls />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6 select-text">
        <div className="max-w-5xl mx-auto space-y-5">
          {/* 1. SKILLS TAB */}
          {tab === "skills" && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <button
                  onClick={() => {
                    setEditingSkill(true);
                    setSkillSlug("custom-skill");
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建 SKILL.md 技能包
                </button>

                <div className="space-y-1.5 max-h-[68vh] overflow-y-auto pr-1">
                  {(snapshot?.skills || []).map((sk) => (
                    <div
                      key={sk.skill_md_path}
                      onClick={() => {
                        setEditingSkill(false);
                        setSelectedSkill(sk);
                      }}
                      className={cn(
                        "p-3 rounded-xl border cursor-pointer transition-colors space-y-1",
                        selectedSkill?.skill_md_path === sk.skill_md_path && !editingSkill
                          ? "border-blue-500/50 bg-blue-500/10"
                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-zinc-400/50"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-[var(--text-primary)] truncate">
                          {sk.name}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-zinc-500">
                          {sk.scope}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 line-clamp-2">
                        {sk.description || "无描述"}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="md:col-span-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                {editingSkill ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold">创建 / 编辑 SKILL.md</span>
                      <div className="flex items-center gap-2">
                        <select
                          value={skillScope}
                          onChange={(e) =>
                            setSkillScope(e.target.value as "workspace" | "global")
                          }
                          className="px-2 py-1 rounded text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                        >
                          <option value="workspace">Workspace (.agents/skills/)</option>
                          <option value="global">Global (~/.gemini/config/skills/)</option>
                        </select>
                        <input
                          value={skillSlug}
                          onChange={(e) => setSkillSlug(e.target.value)}
                          placeholder="skill-folder-name"
                          className="px-2.5 py-1 rounded text-xs font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                        />
                        <button
                          onClick={handleSaveSkill}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-600 text-white"
                        >
                          <Save className="w-3.5 h-3.5" />
                          保存
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={18}
                      value={skillBody}
                      onChange={(e) => setSkillBody(e.target.value)}
                      className="w-full p-3 rounded-xl font-mono-code text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:outline-none"
                    />
                  </div>
                ) : selectedSkill ? (
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                      <div>
                        <h3 className="text-base font-semibold text-[var(--text-primary)]">
                          {selectedSkill.name}
                        </h3>
                        <p className="text-xs font-mono-code text-zinc-500">
                          {selectedSkill.skill_md_path}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => setShowRawSkillSource((v) => !v)}
                          className="px-2.5 py-1 rounded-lg text-xs bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-primary)] cursor-pointer"
                        >
                          {showRawSkillSource ? "渲染预览" : "查看源码"}
                        </button>
                        {selectedSkill.scope !== "builtin" && (
                          <button
                            onClick={() => {
                              setSkillScope(
                                selectedSkill.scope === "workspace" ? "workspace" : "global"
                              );
                              setSkillSlug(selectedSkill.name);
                              setSkillBody(selectedSkill.content);
                              setEditingSkill(true);
                            }}
                            className="px-2.5 py-1 rounded-lg text-xs bg-blue-600 text-white cursor-pointer"
                          >
                            编辑内容
                          </button>
                        )}
                      </div>
                    </div>
                    {showRawSkillSource ? (
                      <pre className="p-3 rounded-xl bg-[var(--bg-code-block)] border border-[var(--border-subtle)] text-xs font-mono-code whitespace-pre-wrap text-[var(--text-primary)] max-h-[58vh] overflow-y-auto">
                        {selectedSkill.content}
                      </pre>
                    ) : (
                      <div className="max-h-[58vh] overflow-y-auto pr-1">
                        <MarkdownRenderer
                          content={selectedSkill.content.replace(
                            /^---[\s\S]*?\n---\n*/,
                            ""
                          )}
                          className="text-[13px] leading-relaxed"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-zinc-400">
                    选择左侧任意 Skill 查看详细定义与渐进式披露说明
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. RULES & TOKEN BUDGET METER TAB */}
          {tab === "rules" && budget && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-blue-500" />
                    <span className="text-sm font-semibold">
                      Always-On Rules 上下文预算仪表盘 (`GEMINI.md` / `AGENTS.md`)
                    </span>
                  </div>
                  <span className="text-xs font-mono-code">
                    {budget.used_tokens.toLocaleString()} /{" "}
                    {budget.total_token_budget.toLocaleString()} tokens ({budgetPct}%)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    style={{ width: `${budgetPct}%` }}
                    className={cn(
                      "h-full transition-all",
                      budget.over_budget
                        ? "bg-red-500"
                        : budgetPct > 75
                        ? "bg-amber-500"
                        : "bg-emerald-500"
                    )}
                  />
                </div>
                <p className="text-[11px] text-zinc-500">
                  Antigravity 规范限制：单个规则文件上限 24,000 Bytes (24 KB)，全局与目录级常驻规则总预算 20,000 Tokens。超限文件会被截断或降级为按需读取路径指针。
                </p>
              </div>

              {budget.rules.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                  当前工作区层级与全局配置中未发现 `AGENTS.md` 或 `GEMINI.md` 规则文件
                </div>
              ) : (
                budget.rules.map((r) => (
                  <div
                    key={r.path}
                    className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-xs">{r.file_name}</span>
                        <span className="text-[11px] font-mono-code text-zinc-500">
                          {r.path}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-mono-code">
                        <span>{formatBytes(r.byte_size)} / 24 KB</span>
                        <span>• ~{r.estimated_tokens} tok</span>
                        {r.truncated_by_file_cap && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 text-red-500 text-[10px]">
                            <AlertCircle className="w-3 h-3" />
                            超过 24KB 被截断
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] max-h-44 overflow-y-auto">
                      <MarkdownRenderer
                        content={r.content_preview}
                        className="text-xs leading-relaxed"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 3. PLUGINS TAB */}
          {tab === "plugins" && (
            <div className="space-y-3">
              {validationResult && (
                <pre className="p-3 rounded-xl bg-zinc-950 text-zinc-200 font-mono-code text-xs overflow-x-auto">
                  {validationResult}
                </pre>
              )}
              {(snapshot?.plugins || []).length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                  暂无已安装插件 (`.agents/plugins/` 或 `~/.gemini/config/plugins/`)
                </div>
              ) : (
                snapshot?.plugins.map((pl) => (
                  <div
                    key={pl.manifest_path}
                    className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Puzzle className="w-4 h-4 text-indigo-500" />
                        <span className="font-semibold text-sm">{pl.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-500">
                          {pl.scope}
                        </span>
                      </div>
                      <div className="text-xs font-mono-code text-zinc-500">
                        {pl.directory_path} • Skills: {pl.skills_count}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          try {
                            const report = await api.validatePlugin(
                              pl.directory_path,
                              false
                            );
                            setValidationResult(JSON.stringify(report, null, 2));
                          } catch (e) {
                            showToast(`校验失败: ${String(e)}`, "error");
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-zinc-200 dark:bg-zinc-800"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
                        Validate
                      </button>
                      <button
                        onClick={async () => {
                          await api.togglePlugin(pl.id, !pl.enabled);
                          await loadSnapshot();
                        }}
                        className={cn(
                          "px-3 py-1 rounded-lg text-xs font-medium",
                          pl.enabled
                            ? "bg-emerald-500/15 text-emerald-500"
                            : "bg-zinc-200 dark:bg-zinc-800 text-zinc-400"
                        )}
                      >
                        {pl.enabled ? "Enabled" : "Disabled"}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 4. MCP SERVERS TAB */}
          {tab === "mcp" && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-3">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  注册新 MCP Server (同步调用 `agy mcp add`)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                  <input
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="名称 (如 filesystem)"
                    className="px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  />
                  <input
                    value={mcpTarget}
                    onChange={(e) => setMcpTarget(e.target.value)}
                    placeholder="命令或 Streamable HTTP URL"
                    className="md:col-span-2 px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  />
                  <div className="flex gap-1.5">
                    <input
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                      placeholder="可选参数"
                      className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                    />
                    <button
                      onClick={handleAddMcp}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white shrink-0"
                    >
                      添加
                    </button>
                  </div>
                </div>
              </div>

              {(snapshot?.mcp_servers || []).length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                  暂未配置任何 MCP Server (`~/.gemini/config/mcp_config.json`)
                </div>
              ) : (
                snapshot?.mcp_servers.map((srv) => (
                  <div
                    key={`${srv.source}-${srv.name}`}
                    className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Server className="w-4 h-4 text-emerald-500" />
                        <span className="font-semibold text-sm">{srv.name}</span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 font-mono-code">
                          {srv.transport}
                        </span>
                        <span className="text-[10px] text-zinc-400">{srv.source}</span>
                      </div>
                      <div className="text-xs font-mono-code text-zinc-500 truncate">
                        {srv.command_or_url} {srv.args.join(" ")}
                      </div>
                    </div>

                    {srv.source === "global" && (
                      <button
                        onClick={async () => {
                          await api.manageMcpServer("remove", srv.name);
                          await loadSnapshot();
                        }}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* 5. HOOKS INSPECTOR TAB */}
          {tab === "hooks" && (
            <div className="space-y-3">
              {(snapshot?.hooks || []).length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500 border border-dashed border-[var(--border-subtle)] rounded-2xl">
                  当前未检测到激活的生命周期 `hooks.json` (`PreToolUse` / `PostToolUse` / `Stop`)
                </div>
              ) : (
                snapshot?.hooks.map((hk, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-1"
                  >
                    <div className="flex items-center gap-2">
                      <Webhook className="w-4 h-4 text-amber-500" />
                      <span className="font-semibold text-xs text-amber-500">
                        {hk.event}
                      </span>
                      {hk.matcher && (
                        <span className="text-xs font-mono-code px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800">
                          matcher: {hk.matcher}
                        </span>
                      )}
                      <span className="text-[11px] text-zinc-400 ml-auto font-mono-code">
                        <CheckCircle2 className="w-3 h-3 inline mr-1 text-emerald-500" />
                        {hk.source_path}
                      </span>
                    </div>
                    <pre className="text-xs font-mono-code text-[var(--text-primary)] pt-1">
                      {hk.command}
                    </pre>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
