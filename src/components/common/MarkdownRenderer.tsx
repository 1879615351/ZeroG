import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bot, Check, Copy, FileCode2 } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppStore } from "@/stores/useAppStore";
import { cn, isLikelyInlineFileRef, parseFileReference } from "@/lib/utils";

const InsidePreContext = React.createContext(false);

function safeMarkdownUrlTransform(url: string): string {
  const trimmed = url.trim();
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    return "";
  }
  return trimmed;
}

const CodeFenceBlock: React.FC<{
  language: string;
  codeText: string;
}> = ({ language, codeText }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await writeText(codeText);
    } catch {
      await navigator.clipboard?.writeText(codeText);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="my-3 rounded-2xl border border-slate-200/90 dark:border-[var(--border-subtle)] bg-[#f6f8fa] dark:bg-[var(--bg-code-block)] overflow-hidden shadow-2xs">
      <div className="px-3.5 py-1.5 border-b border-slate-200/80 dark:border-[var(--border-subtle)] bg-[#eef1f5] dark:bg-white/[0.04] flex items-center justify-between text-[11.5px] text-slate-500 dark:text-[var(--text-muted)] select-none">
        <span className="font-mono-code lowercase font-medium">{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-500" />
              <span className="text-emerald-600 dark:text-emerald-400">已复制</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto font-mono-code text-[12px] leading-relaxed text-[var(--text-primary)] m-0">
        <code>{codeText}</code>
      </pre>
    </div>
  );
};

export const MarkdownRenderer: React.FC<{
  content: string;
  className?: string;
  enableFileLinks?: boolean;
}> = ({ content, className, enableFileLinks = true }) => {
  const { openReferencedFile, setRightPaneTab } = useAppStore();

  return (
    <div className={cn("markdown-body", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeMarkdownUrlTransform}
        components={{
          pre: ({ children }) => (
            <InsidePreContext.Provider value={true}>
              {children}
            </InsidePreContext.Provider>
          ),
          a: ({ href, children, ...props }) => {
            const rawHref = href || "";
            if (enableFileLinks && rawHref.startsWith("conversation://")) {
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

            const parsedFile =
              enableFileLinks && rawHref ? parseFileReference(rawHref) : null;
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
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 mx-0.5 rounded-full text-[12px] font-mono-code font-semibold bg-blue-50 hover:bg-blue-100/90 dark:bg-blue-500/12 dark:hover:bg-blue-500/22 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 align-baseline cursor-pointer transition-colors"
                >
                  <FileCode2 className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{children}</span>
                  {lineSuffix && (
                    <span className="text-[10.5px] opacity-80">{lineSuffix}</span>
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
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                {children}
              </a>
            );
          },
          code: ({ className: codeClass, children, ...props }) => (
            <InsidePreContext.Consumer>
              {(insidePre) => {
                const rawText = String(children ?? "").replace(/\n$/, "");
                if (insidePre) {
                  const langMatch = /language-([\w+-]+)/.exec(codeClass || "");
                  return (
                    <CodeFenceBlock
                      language={langMatch ? langMatch[1] : ""}
                      codeText={rawText}
                    />
                  );
                }

                if (enableFileLinks && !codeClass && isLikelyInlineFileRef(rawText)) {
                  return (
                    <button
                      type="button"
                      title={`点击在右侧查看 ${rawText} 的内容与变更记录`}
                      onClick={() => openReferencedFile(rawText)}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 mx-0.5 rounded-full text-[12px] font-mono-code font-semibold bg-blue-50 hover:bg-blue-100/90 dark:bg-blue-500/12 dark:hover:bg-blue-500/22 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 align-baseline cursor-pointer transition-colors"
                    >
                      <FileCode2 className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>{rawText}</span>
                    </button>
                  );
                }

                return (
                  <code
                    className={cn(
                      "px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-zinc-800/85 border border-slate-200/70 dark:border-zinc-700/60 font-mono-code text-[12px] text-slate-800 dark:text-zinc-200",
                      codeClass
                    )}
                    {...props}
                  >
                    {children}
                  </code>
                );
              }}
            </InsidePreContext.Consumer>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
