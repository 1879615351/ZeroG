import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Compass,
  Cpu,
  FileCheck2,
  GitBranch,
  Globe,
  Laptop,
  Search,
  Server,
  Shield,
  ShieldOff,
  Sparkles,
  Workflow,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ModelOptionDto, ThreadEnvType } from "@/lib/types";

export type OpenSelectorKey = "env" | "model" | "effort" | "mode" | null;

/**
 * Codex Desktop–inspired 4-bar progressive reasoning effort meter.
 */
export const ReasoningBarsIcon: React.FC<{
  effort: string;
  className?: string;
}> = ({ effort, className }) => {
  const level =
    effort === "low"
      ? 1
      : effort === "medium"
      ? 2
      : effort === "high"
      ? 3
      : effort === "xhigh" || effort === "max"
      ? 4
      : 3;

  const bars = [
    { x: 1.5, y: 8.5, h: 4 },
    { x: 5, y: 6.2, h: 6.3 },
    { x: 8.5, y: 3.8, h: 8.7 },
    { x: 12, y: 1.5, h: 11 },
  ];

  return (
    <svg
      viewBox="0 0 15 14"
      fill="none"
      className={cn("w-3.5 h-3.5 shrink-0", className)}
      aria-hidden="true"
    >
      {bars.map((b, idx) => {
        const active = idx + 1 <= level;
        return (
          <rect
            key={idx}
            x={b.x}
            y={b.y}
            width="2.1"
            height={b.h}
            rx="1"
            className={cn(
              "transition-opacity duration-150 fill-current",
              active ? "opacity-100" : "opacity-25"
            )}
          />
        );
      })}
    </svg>
  );
};

const POPOVER_SURFACE_CLASS =
  "animate-codex-popover rounded-2xl bg-[var(--bg-popover)] border border-[var(--border-popover)] shadow-[0_14px_38px_-8px_rgba(0,0,0,0.20)] dark:shadow-[0_18px_46px_-8px_rgba(0,0,0,0.72)] p-1.5 z-40 select-none";

const PILL_TRIGGER_BASE =
  "h-7 inline-flex items-center gap-1.5 px-2.5 rounded-full text-[11.5px] font-semibold transition-all duration-150 cursor-pointer select-none border";

const PILL_NEUTRAL =
  "bg-slate-100 dark:bg-zinc-800/80 hover:bg-slate-200/80 dark:hover:bg-zinc-700/80 border-slate-200/80 dark:border-zinc-700/60 text-slate-700 dark:text-zinc-200 hover:text-slate-950 dark:hover:text-white";

const PILL_OPEN =
  "bg-slate-200/95 dark:bg-zinc-800 border-slate-300 dark:border-zinc-600 text-slate-950 dark:text-white shadow-2xs";

function describeModelSubtitle(m: ModelOptionDto): string {
  const key = `${m.id} ${m.label}`.toLowerCase();
  if (key.includes("orchestrator")) {
    return "多智能体协同编排 · 自动思考预算";
  }
  if (key.includes("neon")) {
    return "旗舰深度推理 · 适合架构设计与疑难攻坚";
  }
  if (key.includes("carbon")) {
    return "主力均衡编码 · 兼顾推理质量与响应速度";
  }
  if (key.includes("hydrogen") || key.includes("flash")) {
    return "轻量高速响应 · 适合高频修改与快速问答";
  }
  if (key.includes("opus")) {
    return "深度长链路推理 · 擅长大型代码库重构";
  }
  if (key.includes("sonnet")) {
    return "敏捷全栈研发 · 代码编写与审阅均衡";
  }
  if (m.supported_efforts.length > 0) {
    return `支持 ${m.supported_efforts.join(" / ")} 思考档位`;
  }
  return "通用编码与工具调用模型";
}

function renderModelIcon(group: string, className = "w-3.5 h-3.5") {
  const g = group.toLowerCase();
  if (g.includes("orchestrator")) {
    return <Workflow className={cn(className, "text-violet-500")} />;
  }
  if (g.includes("claude")) {
    return <Cpu className={cn(className, "text-amber-500")} />;
  }
  return <Sparkles className={cn(className, "text-blue-500")} />;
}

export const EFFORT_META: Record<
  string,
  { pill: string; title: string; subtitle: string; badge?: string; accent: string }
> = {
  low: {
    pill: "低 · Low",
    title: "低 (Low)",
    subtitle: "极速响应，适合简单问答、重命名与小改动",
    accent: "text-sky-500",
  },
  medium: {
    pill: "中 · Med",
    title: "中 (Medium)",
    subtitle: "速度与思考深度均衡，适合日常功能开发",
    accent: "text-emerald-500",
  },
  high: {
    pill: "高 · High",
    title: "高 (High)",
    subtitle: "深度多步推理，适合跨文件重构与故障排查",
    badge: "默认推荐",
    accent: "text-blue-500",
  },
  xhigh: {
    pill: "超高 · XHigh",
    title: "超高 (Extra High)",
    subtitle: "扩展长思考链路，适合复杂架构与疑难攻坚",
    accent: "text-violet-500",
  },
  max: {
    pill: "极限 · Max",
    title: "极限 (Max)",
    subtitle: "投入最高推理算力预算，适合极限复杂任务",
    accent: "text-amber-500",
  },
};

export const MODE_OPTIONS: Array<{
  id: string;
  pillLabel: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  pillActiveClass: string;
}> = [
  {
    id: "auto",
    pillLabel: "Auto · 自动",
    title: "智能自动 (Auto)",
    subtitle: "自动读写代码与运行沙盒命令，高风险操作前请求确认",
    icon: Zap,
    iconColor: "text-blue-500",
    pillActiveClass: PILL_NEUTRAL,
  },
  {
    id: "accept-edits",
    pillLabel: "自动改码",
    title: "自动接受修改 (Accept Edits)",
    subtitle: "直接应用工作区文件编辑，执行终端命令前需你批准",
    icon: FileCheck2,
    iconColor: "text-emerald-500",
    pillActiveClass:
      "bg-emerald-500/10 hover:bg-emerald-500/15 border-emerald-500/25 text-emerald-600 dark:text-emerald-400",
  },
  {
    id: "plan",
    pillLabel: "Plan · 规划",
    title: "只读规划模式 (Plan)",
    subtitle: "先调研代码库并输出完整方案，未确认前绝不修改文件",
    icon: Compass,
    iconColor: "text-amber-500",
    pillActiveClass:
      "bg-amber-500/12 hover:bg-amber-500/18 border-amber-500/30 text-amber-600 dark:text-amber-400",
  },
];

const ENV_OPTIONS: Array<{
  id: ThreadEnvType;
  pill: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
}> = [
  {
    id: "local",
    pill: "Local",
    title: "本地工作区 (Local)",
    subtitle: "直接在当前项目目录内读写与运行测试",
    icon: Laptop,
    iconColor: "text-blue-500",
  },
  {
    id: "worktree",
    pill: "Worktree",
    title: "隔离分支工作树 (Git Worktree)",
    subtitle: "自动创建独立分支目录并行开发，零污染主工作区",
    icon: GitBranch,
    iconColor: "text-emerald-500",
  },
  {
    id: "ssh",
    pill: "SSH 远程",
    title: "SSH 远程服务器 (SSH Workspace)",
    subtitle: "通过 SSH 连接已记忆的远程主机并在远端目录执行任务",
    icon: Server,
    iconColor: "text-cyan-500",
  },
  {
    id: "remote",
    pill: "Remote",
    title: "远程执行环境 (Remote Agent)",
    subtitle: "连接远程守护进程执行计算密集型或云端任务",
    icon: Globe,
    iconColor: "text-purple-500",
  },
];

/**
 * Shared outside-click + Escape hook for Composer popovers (including portaled popovers).
 */
export function usePopoverDismiss(
  openKey: OpenSelectorKey,
  setOpenKey: (k: OpenSelectorKey) => void,
  containerRef: React.RefObject<HTMLDivElement | null>
) {
  useEffect(() => {
    if (!openKey) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-composer-popover='true']")) {
        return;
      }
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpenKey(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenKey(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openKey, setOpenKey, containerRef]);
}

/**
 * Portaled viewport-clamped floating popover so selector menus are never clipped
 * by ancestor overflow boundaries, narrow center panes, or bottom terminal drawers.
 */
const FloatingPopover: React.FC<{
  anchorRef: React.RefObject<HTMLElement | null>;
  isOpen: boolean;
  width: number;
  children: React.ReactNode;
}> = ({ anchorRef, isOpen, width, children }) => {
  const [layout, setLayout] = useState<{
    left: number;
    bottom?: number;
    top?: number;
    maxHeight: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setLayout(null);
      return;
    }
    const updatePosition = () => {
      const el = anchorRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const clampedWidth = Math.min(width, vw - 24);
      const left = Math.max(12, Math.min(rect.left, vw - clampedWidth - 12));

      const spaceAbove = rect.top - 16;
      const spaceBelow = vh - rect.bottom - 16;

      if (spaceAbove < 210 && spaceBelow > spaceAbove) {
        setLayout({
          left,
          top: rect.bottom + 8,
          maxHeight: Math.max(160, spaceBelow),
        });
      } else {
        setLayout({
          left,
          bottom: Math.max(12, vh - rect.top + 8),
          maxHeight: Math.max(160, spaceAbove),
        });
      }
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, width, anchorRef]);

  if (!isOpen || !layout || typeof document === "undefined") return null;

  return createPortal(
    <div
      data-composer-popover="true"
      style={{
        position: "fixed",
        left: `${layout.left}px`,
        ...(layout.bottom !== undefined
          ? { bottom: `${layout.bottom}px` }
          : { top: `${layout.top}px` }),
        width: `min(${width}px, calc(100vw - 24px))`,
        maxHeight: `${layout.maxHeight}px`,
      }}
      className={cn(
        POPOVER_SURFACE_CLASS,
        "z-[70] flex flex-col overflow-y-auto"
      )}
    >
      {children}
    </div>,
    document.body
  );
};

// ---------------------------------------------------------------------------
// 0. Environment Selector (Codex Desktop style, used before thread creation)
// ---------------------------------------------------------------------------

export const EnvironmentSelectorPopover: React.FC<{
  value: ThreadEnvType;
  lockedThreadEnv?: { envType: ThreadEnvType; worktreeBranch?: string | null } | null;
  isOpen: boolean;
  onToggle: () => void;
  onSelect: (env: ThreadEnvType) => void;
}> = ({ value, lockedThreadEnv, isOpen, onToggle, onSelect }) => {
  if (lockedThreadEnv) {
    const meta =
      ENV_OPTIONS.find((e) => e.id === lockedThreadEnv.envType) || ENV_OPTIONS[0];
    const Icon = meta.icon;
    const label =
      lockedThreadEnv.envType === "worktree"
        ? lockedThreadEnv.worktreeBranch || "Worktree"
        : meta.pill;
    return (
      <span
        title={`当前会话绑定环境：${meta.title}`}
        className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-full text-[11.5px] font-semibold bg-slate-100 dark:bg-zinc-800/70 text-slate-700 dark:text-zinc-300 border border-slate-200/80 dark:border-zinc-700/60"
      >
        <Icon className={cn("w-3.5 h-3.5 shrink-0", meta.iconColor)} />
        <span className="max-w-[110px] truncate">{label}</span>
      </span>
    );
  }

  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = ENV_OPTIONS.find((e) => e.id === value) || ENV_OPTIONS[0];
  const CurrentIcon = current.icon;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        title="选择新线程运行环境"
        className={cn(PILL_TRIGGER_BASE, isOpen ? PILL_OPEN : PILL_NEUTRAL)}
      >
        <CurrentIcon className={cn("w-3.5 h-3.5", current.iconColor)} />
        <span>{current.pill}</span>
        <ChevronDown
          className={cn(
            "w-3 h-3 opacity-55 transition-transform duration-150",
            isOpen && "rotate-180 opacity-90"
          )}
        />
      </button>

      <FloatingPopover anchorRef={triggerRef} isOpen={isOpen} width={288}>
        <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          运行环境 · Environment
        </div>
        <div className="space-y-0.5">
          {ENV_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const selected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelect(opt.id)}
                className={cn(
                  "w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer",
                  selected
                    ? "bg-blue-500/10 dark:bg-blue-500/15"
                    : "hover:bg-[var(--bg-hover)]"
                )}
              >
                <div className="w-6 h-6 rounded-lg bg-zinc-200/70 dark:bg-zinc-800/90 flex items-center justify-center shrink-0 mt-0.5">
                  <Icon className={cn("w-3.5 h-3.5", opt.iconColor)} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-medium text-[var(--text-primary)] leading-snug">
                    {opt.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug mt-0.5">
                    {opt.subtitle}
                  </div>
                </div>
                {selected && (
                  <Check className="w-4 h-4 text-blue-500 shrink-0 mt-1" />
                )}
              </button>
            );
          })}
        </div>
      </FloatingPopover>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 1. Model Selector Popover (Codex Desktop style)
// ---------------------------------------------------------------------------

export const ModelSelectorPopover: React.FC<{
  models: ModelOptionDto[];
  currentModelId: string;
  isOpen: boolean;
  onToggle: () => void;
  onSelect: (modelId: string) => void;
}> = ({ models, currentModelId, isOpen, onToggle, onSelect }) => {
  const [filter, setFilter] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setFilter("");
    } else if (models.length >= 6) {
      setTimeout(() => searchInputRef.current?.focus(), 30);
    }
  }, [isOpen, models.length]);

  const currentMeta = models.find((m) => m.id === currentModelId);
  const displayLabel = currentMeta?.label || currentModelId;
  const currentGroup = currentMeta?.group || "Gemini";

  const trimmed = filter.trim().toLowerCase();
  const visibleModels = trimmed
    ? models.filter(
        (m) =>
          m.label.toLowerCase().includes(trimmed) ||
          m.id.toLowerCase().includes(trimmed) ||
          (m.group || "").toLowerCase().includes(trimmed)
      )
    : models;

  const groups = Array.from(
    new Set(visibleModels.map((m) => m.group || "Models"))
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        title={`当前模型：${displayLabel}`}
        className={cn(PILL_TRIGGER_BASE, isOpen ? PILL_OPEN : PILL_NEUTRAL)}
      >
        {renderModelIcon(currentGroup, "w-3.5 h-3.5")}
        <span className="max-w-[168px] truncate">{displayLabel}</span>
        <ChevronDown
          className={cn(
            "w-3 h-3 opacity-55 transition-transform duration-150",
            isOpen && "rotate-180 opacity-90"
          )}
        />
      </button>

      <FloatingPopover anchorRef={triggerRef} isOpen={isOpen} width={324}>
        {/* Optional search bar when catalog has multiple families */}
        {models.length >= 5 && (
          <div className="px-2 pt-1 pb-1.5 mb-1 border-b border-[var(--border-subtle)] flex items-center gap-2 shrink-0">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              ref={searchInputRef}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="筛选模型家族..."
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {groups.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              无匹配的模型
            </div>
          ) : (
            groups.map((grp, gIdx) => {
              const items = visibleModels.filter(
                (m) => (m.group || "Models") === grp
              );
              return (
                <div
                  key={grp}
                  className={cn(
                    gIdx > 0 && "pt-1.5 border-t border-[var(--border-subtle)]"
                  )}
                >
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center justify-between">
                    <span>{grp}</span>
                    <span className="opacity-70">{items.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {items.map((m) => {
                      const selected = m.id === currentModelId;
                      const effortBadge =
                        m.supported_efforts.length > 0
                          ? `${m.supported_efforts.length} 档思考`
                          : "自动编排";
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onSelect(m.id)}
                          className={cn(
                            "w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer",
                            selected
                              ? "bg-blue-500/10 dark:bg-blue-500/15"
                              : "hover:bg-[var(--bg-hover)]"
                          )}
                        >
                          <div
                            className={cn(
                              "w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5",
                              selected
                                ? "bg-blue-500/15"
                                : "bg-zinc-200/70 dark:bg-zinc-800/90"
                            )}
                          >
                            {renderModelIcon(m.group || "Gemini", "w-3.5 h-3.5")}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "text-[12.5px] font-medium truncate",
                                  selected
                                    ? "text-blue-600 dark:text-blue-400 font-semibold"
                                    : "text-[var(--text-primary)]"
                                )}
                              >
                                {m.label}
                              </span>
                              <span className="px-1.5 py-0.2 rounded-md text-[9.5px] font-medium bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-muted)] shrink-0">
                                {effortBadge}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                              {describeModelSubtitle(m)}
                            </div>
                          </div>

                          {selected && (
                            <Check className="w-4 h-4 text-blue-500 shrink-0 mt-1" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </FloatingPopover>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Reasoning Effort Selector Popover (Codex Desktop style)
// ---------------------------------------------------------------------------

export const EffortSelectorPopover: React.FC<{
  supportedEfforts: string[];
  currentEffort: string;
  modelLabel?: string;
  isOpen: boolean;
  onToggle: () => void;
  onSelect: (effort: string) => void;
}> = ({
  supportedEfforts,
  currentEffort,
  modelLabel,
  isOpen,
  onToggle,
  onSelect,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (supportedEfforts.length === 0) {
    return (
      <span
        title="当前模型由编排器自动分配推理预算"
        className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-full text-[11.5px] font-medium bg-zinc-200/40 dark:bg-zinc-800/50 text-[var(--text-muted)] border border-transparent"
      >
        <ReasoningBarsIcon effort="high" className="opacity-55" />
        <span>自动思考</span>
      </span>
    );
  }

  const meta = EFFORT_META[currentEffort] || {
    pill: currentEffort,
    title: currentEffort,
    subtitle: "自定义推理预算档位",
    accent: "text-blue-500",
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        title={`思考强度：${meta.title}`}
        className={cn(PILL_TRIGGER_BASE, isOpen ? PILL_OPEN : PILL_NEUTRAL)}
      >
        <ReasoningBarsIcon effort={currentEffort} className={meta.accent} />
        <span>{meta.pill}</span>
        <ChevronDown
          className={cn(
            "w-3 h-3 opacity-55 transition-transform duration-150",
            isOpen && "rotate-180 opacity-90"
          )}
        />
      </button>

      <FloatingPopover anchorRef={triggerRef} isOpen={isOpen} width={292}>
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            思考强度 · Reasoning
          </span>
          {modelLabel && (
            <span className="text-[10.5px] text-[var(--text-muted)] truncate max-w-[130px]">
              {modelLabel}
            </span>
          )}
        </div>

        <div className="space-y-0.5">
          {supportedEfforts.map((eff) => {
            const info = EFFORT_META[eff] || {
              pill: eff,
              title: eff.toUpperCase(),
              subtitle: "调整单轮思考推理预算",
              accent: "text-blue-500",
            };
            const selected = eff === currentEffort;
            return (
              <button
                key={eff}
                type="button"
                onClick={() => onSelect(eff)}
                className={cn(
                  "w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer",
                  selected
                    ? "bg-blue-500/10 dark:bg-blue-500/15"
                    : "hover:bg-[var(--bg-hover)]"
                )}
              >
                <div
                  className={cn(
                    "w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5",
                    selected
                      ? "bg-blue-500/15"
                      : "bg-zinc-200/70 dark:bg-zinc-800/90"
                  )}
                >
                  <ReasoningBarsIcon effort={eff} className={info.accent} />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "text-[12.5px] font-medium",
                        selected
                          ? "text-blue-600 dark:text-blue-400 font-semibold"
                          : "text-[var(--text-primary)]"
                      )}
                    >
                      {info.title}
                    </span>
                    {info.badge && (
                      <span className="px-1.5 py-0.2 rounded-md text-[9.5px] font-medium bg-blue-500/10 text-blue-500">
                        {info.badge}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug mt-0.5">
                    {info.subtitle}
                  </div>
                </div>

                {selected && (
                  <Check className="w-4 h-4 text-blue-500 shrink-0 mt-1" />
                )}
              </button>
            );
          })}
        </div>
      </FloatingPopover>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Execution Mode & Sandbox Popover (Codex Desktop style)
// ---------------------------------------------------------------------------

export const ModeSelectorPopover: React.FC<{
  currentMode: string;
  sandboxEnabled: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onSelectMode: (mode: string) => void;
  onToggleSandbox: () => void;
}> = ({
  currentMode,
  sandboxEnabled,
  isOpen,
  onToggle,
  onSelectMode,
  onToggleSandbox,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeMeta =
    MODE_OPTIONS.find((m) => m.id === currentMode) || MODE_OPTIONS[0];
  const ActiveIcon = activeMeta.icon;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        title={`执行模式：${activeMeta.title}`}
        className={cn(
          PILL_TRIGGER_BASE,
          isOpen ? PILL_OPEN : activeMeta.pillActiveClass
        )}
      >
        <ActiveIcon
          className={cn(
            "w-3.5 h-3.5 shrink-0",
            currentMode === "auto" ? activeMeta.iconColor : "text-current"
          )}
        />
        <span>{activeMeta.pillLabel}</span>
        <ChevronDown
          className={cn(
            "w-3 h-3 opacity-55 transition-transform duration-150",
            isOpen && "rotate-180 opacity-90"
          )}
        />
      </button>

      <FloatingPopover anchorRef={triggerRef} isOpen={isOpen} width={312}>
        <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] shrink-0">
          执行模式 · Agent Mode
        </div>

        <div className="space-y-0.5">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const selected = opt.id === currentMode;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectMode(opt.id)}
                className={cn(
                  "w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer",
                  selected
                    ? "bg-blue-500/10 dark:bg-blue-500/15"
                    : "hover:bg-[var(--bg-hover)]"
                )}
              >
                <div
                  className={cn(
                    "w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5",
                    selected
                      ? "bg-blue-500/15"
                      : "bg-zinc-200/70 dark:bg-zinc-800/90"
                  )}
                >
                  <Icon className={cn("w-3.5 h-3.5", opt.iconColor)} />
                </div>

                <div className="flex-1 min-w-0">
                  <div
                    className={cn(
                      "text-[12.5px] font-medium leading-snug",
                      selected
                        ? "text-blue-600 dark:text-blue-400 font-semibold"
                        : "text-[var(--text-primary)]"
                    )}
                  >
                    {opt.title}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug mt-0.5">
                    {opt.subtitle}
                  </div>
                </div>

                {selected && (
                  <Check className="w-4 h-4 text-blue-500 shrink-0 mt-1" />
                )}
              </button>
            );
          })}
        </div>

        {/* Codex-style Permissions Footer: OS Terminal Sandbox Switch */}
        <div className="mt-1.5 pt-1.5 border-t border-[var(--border-subtle)] shrink-0">
          <button
            type="button"
            onClick={onToggleSandbox}
            className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[var(--bg-hover)] transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              {sandboxEnabled ? (
                <Shield className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              ) : (
                <ShieldOff className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  终端安全沙盒 (--sandbox)
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)] truncate">
                  {sandboxEnabled
                    ? "已启用工作区写保护与网络隔离"
                    : "已关闭沙盒限制，命令直接运行"}
                </div>
              </div>
            </div>

            <span
              className={cn(
                "w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center shrink-0",
                sandboxEnabled
                  ? "bg-emerald-500 justify-end"
                  : "bg-zinc-300 dark:bg-zinc-700 justify-start"
              )}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
            </span>
          </button>
        </div>
      </FloatingPopover>
    </div>
  );
};
