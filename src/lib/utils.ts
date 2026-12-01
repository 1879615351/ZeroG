import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
}

export function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return new Date(epochMs).toLocaleDateString();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface SlashCommandDef {
  cmd: string;
  label: string;
  description: string;
}

export const BUILTIN_SLASH_COMMANDS: SlashCommandDef[] = [
  { cmd: "/plan", label: "深度规划模式", description: "先对复杂任务制定分步架构与执行计划再动手编码" },
  { cmd: "/fast", label: "极速执行模式", description: "跳过繁琐推理开销，快速完成直接修改" },
  { cmd: "/goal", label: "目标自治闭环", description: "持续自主迭代测试与修复，直至完全达成目标验收条件" },
  { cmd: "/review", label: "代码审查", description: "对当前分支或未提交改动执行严格的代码质量与安全审查" },
  { cmd: "/diff", label: "改动总结", description: "总结当前会话所做的全部代码变更" },
  { cmd: "/compact", label: "压缩上下文", description: "归纳长对话历史，释放模型上下文窗口空间" },
  { cmd: "/skills", label: "查看可用技能", description: "列出当前工作区与全局可激活的 SKILL.md 技能包" },
  { cmd: "/mcp", label: "检查 MCP 工具", description: "检查已连接的 Model Context Protocol 服务状态" },
];

export interface ParsedFileReference {
  path: string;
  startLine: number | null;
  endLine: number | null;
}

const SOURCE_FILE_EXT_RE =
  /\.(?:rs|ts|tsx|js|jsx|mjs|cjs|json|toml|yaml|yml|md|mdx|css|scss|less|html|vue|svelte|py|go|java|kt|c|cc|cpp|h|hpp|cs|swift|rb|php|sh|bash|zsh|ps1|sql|graphql|proto|xml|svg|lock|env|txt|ini|cfg)$/i;

const KNOWN_EXACT_FILENAMES = new Set([
  "Dockerfile",
  "Makefile",
  "Justfile",
  "CMakeLists.txt",
  ".gitignore",
  ".worktreeinclude",
  "AGENTS.md",
  "GEMINI.md",
]);

/**
 * Parses `file:///abs/path#L10-L25`, `src/foo/bar.ts:42-50`, or `Composer.tsx#L12`
 * into a clean filesystem path (URL-decoded) and 1-based line range.
 */
export function parseFileReference(raw: string): ParsedFileReference | null {
  const trimmed = raw.trim().replace(/^[`'"]+|[`'"]+$/g, "");
  if (!trimmed) return null;

  // Reject external web/mail/conversation protocols
  if (/^(?:https?|mailto|tel|conversation|javascript|data):/i.test(trimmed)) {
    return null;
  }

  let working = trimmed;
  let startLine: number | null = null;
  let endLine: number | null = null;

  if (working.toLowerCase().startsWith("file://")) {
    working = working.slice("file://".length);
    try {
      working = decodeURIComponent(working);
    } catch {
      // keep raw if malformed percent encoding
    }
    // Normalize Windows `file:///C:/...` -> `C:/...`
    if (/^\/[A-Za-z]:\//.test(working)) {
      working = working.slice(1);
    }
  }

  // Extract `#L12-L34` or `#L12-34` or `#L12`
  const hashMatch = working.match(/#L(\d+)(?:-L?(\d+))?$/i);
  if (hashMatch) {
    startLine = parseInt(hashMatch[1], 10);
    endLine = hashMatch[2] ? parseInt(hashMatch[2], 10) : startLine;
    working = working.slice(0, hashMatch.index);
  } else {
    // Extract trailing `:12-34` or `:12:5` or `:12` (avoiding Windows `C:/` drive colon)
    const colonMatch = working.match(/:(\d+)(?:-(\d+)|:\d+)?$/);
    if (colonMatch && colonMatch.index !== undefined && colonMatch.index > 1) {
      startLine = parseInt(colonMatch[1], 10);
      endLine = colonMatch[2] ? parseInt(colonMatch[2], 10) : startLine;
      working = working.slice(0, colonMatch.index);
    }
  }

  const cleanPath = working.trim();
  if (!cleanPath) return null;

  return {
    path: cleanPath,
    startLine,
    endLine,
  };
}

/**
 * Determines whether an inline Markdown `<code>...</code>` token looks like a clickable
 * workspace file reference (e.g. `src/app/App.tsx`, `mod.rs:120`, `Cargo.toml`)
 * rather than an arbitrary code expression or flag.
 */
export function isLikelyInlineFileRef(rawCodeText: string): boolean {
  const s = rawCodeText.trim();
  if (!s || s.length > 220) return false;
  // Must not contain whitespace or code syntax characters
  if (/[\s(){}[\]<>=;|&$*?"'`!]/.test(s)) return false;
  if (s.startsWith("-") || s.startsWith("@")) return false;
  // Single-segment slash command like `/plan` or `/usage` is NOT a file
  if (/^\/[a-z0-9_-]+$/i.test(s)) return false;

  const parsed = parseFileReference(s);
  if (!parsed) return false;

  const p = parsed.path;
  const base = p.split(/[\\/]/).pop() || "";
  if (!base) return false;

  if (KNOWN_EXACT_FILENAMES.has(base)) return true;
  if (SOURCE_FILE_EXT_RE.test(base)) {
    // Exclude bare version numbers like `1.5.20`
    if (/^\d+(?:\.\d+)+$/.test(base)) return false;
    return true;
  }
  return false;
}
