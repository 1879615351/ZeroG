import React, { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { MarkdownRenderer } from "@/components/common/MarkdownRenderer";

export const AgyCliSetupModal: React.FC = () => {
  const {
    agySetupModalOpen,
    agyUpdateStatus,
    agyUpdateLoading,
    cliEnv,
    setAgySetupModalOpen,
    checkAgyUpdate,
    startLocalAgyTerminalSetup,
    refreshEnvironment,
    refreshAuthStatus,
    showToast,
  } = useAppStore();

  const [updatingBg, setUpdatingBg] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!agySetupModalOpen) return null;

  const agyFound = agyUpdateStatus?.agy_found ?? cliEnv?.agy_found ?? false;
  const updateAvailable = agyUpdateStatus?.update_available ?? false;
  const installedVer =
    agyUpdateStatus?.installed_version || cliEnv?.agy_version || null;
  const latestVer = agyUpdateStatus?.latest_version || null;
  const installCmd =
    agyUpdateStatus?.install_command ||
    (cliEnv?.os === "windows"
      ? "irm https://antigravity.google/cli/install.ps1 | iex"
      : "curl -fsSL https://antigravity.google/cli/install.sh | bash");
  const targetCmd = agyFound
    ? agyUpdateStatus?.update_command || "agy update"
    : installCmd;

  const handleCopyCommand = async () => {
    try {
      await writeText(targetCmd);
    } catch {
      await navigator.clipboard?.writeText(targetCmd);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handlePickLocalBinary = async () => {
    try {
      const picked = await open({
        multiple: false,
        directory: false,
        title: "选择本机已安装的 agy 可执行文件",
      });
      if (typeof picked === "string" && picked.trim()) {
        await api.setCustomAgyPath(picked.trim());
        await refreshEnvironment();
        await checkAgyUpdate(false);
        await refreshAuthStatus();
        showToast(`已绑定 agy 路径：${picked.trim()}`, "success");
      }
    } catch (e) {
      showToast(`选择可执行文件失败: ${String(e)}`, "error");
    }
  };

  const handleRunSilentUpdate = async () => {
    setUpdatingBg(true);
    try {
      const next = await api.runLocalAgyUpdate();
      useAppStore.setState({ agyUpdateStatus: next });
      await refreshEnvironment();
      showToast(
        `Antigravity CLI 已更新至 ${next.installed_version || "最新版本"}`,
        "success"
      );
    } catch {
      // Fallback to interactive terminal if `agy update` requires interactive confirmation or sudo
      startLocalAgyTerminalSetup("update");
    } finally {
      setUpdatingBg(false);
    }
  };

  return (
    <div
      onClick={() => setAgySetupModalOpen(false)}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "w-8 h-8 rounded-xl flex items-center justify-center shrink-0",
                !agyFound
                  ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  : updateAvailable
                  ? "bg-blue-500/15 text-blue-600 dark:text-blue-400"
                  : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              )}
            >
              {!agyFound ? (
                <Download className="w-4 h-4" />
              ) : updateAvailable ? (
                <ArrowUpCircle className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Antigravity CLI (`agy`) 安装与更新向导
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                ZeroG 启动时自动检测本机 `agy` 环境与官方最新版本
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => checkAgyUpdate(false)}
              disabled={agyUpdateLoading}
              title="重新检测本机环境与官方最新版本"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RefreshCw
                className={cn("w-4 h-4", agyUpdateLoading && "animate-spin text-blue-500")}
              />
            </button>
            <button
              onClick={() => setAgySetupModalOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-[var(--text-primary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs select-text max-h-[76vh] overflow-y-auto">
          {/* Status Summary Card */}
          <div
            className={cn(
              "p-3.5 rounded-xl border flex items-start gap-3",
              !agyFound
                ? "bg-amber-500/10 border-amber-500/30"
                : updateAvailable
                ? "bg-blue-500/10 border-blue-500/30"
                : "bg-emerald-500/10 border-emerald-500/25"
            )}
          >
            {!agyFound ? (
              <TriangleAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            ) : updateAvailable ? (
              <ArrowUpCircle className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            )}

            <div className="space-y-1 min-w-0 flex-1">
              <div className="font-semibold text-[13px] text-[var(--text-primary)]">
                {!agyFound
                  ? "未在系统 PATH 中检测到 `agy` (Antigravity CLI)"
                  : updateAvailable
                  ? `发现新版本 v${latestVer}（当前已安装 v${installedVer || "未知"}）`
                  : `当前已安装 ` +
                    (installedVer ? `v${installedVer}` : "agy") +
                    (latestVer ? "（已是最新官方版本）" : "")}
              </div>

              <div className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                {!agyFound
                  ? "点击下方「一键在内置终端自动下载安装」，ZeroG 将自动调用 Google 官方安装脚本将 `agy` 安装至 `~/.local/bin/agy` 并自动完成环境绑定。"
                  : updateAvailable
                  ? "建议一键升级至最新版 `agy`，以获取最新模型家族、更快 ACP 会话恢复与子智能体并发改进。"
                  : `可执行文件路径：${agyUpdateStatus?.agy_path || cliEnv?.agy_path || "agy"}`}
              </div>
            </div>
          </div>

          {/* Command Preview Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span className="font-medium">
                {!agyFound ? "官方一键安装命令" : "官方更新命令"}
              </span>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    复制命令
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 rounded-xl bg-[var(--bg-code-block)] border border-[var(--border-subtle)] font-mono-code text-[11.5px] text-[var(--text-primary)] overflow-x-auto">
              {targetCmd}
            </pre>
          </div>

          {/* Latest Release Notes if available */}
          {agyUpdateStatus?.release_notes && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                最新 CLI 版本更新摘要 {latestVer ? `(v${latestVer})` : ""}
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] max-h-40 overflow-y-auto">
                <MarkdownRenderer
                  content={agyUpdateStatus.release_notes}
                  className="text-xs leading-relaxed"
                />
              </div>
            </div>
          )}

          {/* Primary Actions */}
          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePickLocalBinary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/75 dark:bg-zinc-800 hover:bg-zinc-300/75 dark:hover:bg-zinc-700 text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-500" />
                手动指定已有 `agy` 路径
              </button>

              <button
                type="button"
                onClick={() => {
                  const url =
                    agyUpdateStatus?.docs_url ||
                    "https://antigravity.google/docs/getting-started";
                  openUrl(url).catch(() => window.open(url, "_blank"));
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                安装文档
              </button>
            </div>

            <div className="flex items-center gap-2">
              {!agyFound ? (
                <button
                  type="button"
                  onClick={() => startLocalAgyTerminalSetup("install")}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-sm cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  一键自动下载安装 `agy`
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => startLocalAgyTerminalSetup("update")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 text-[var(--text-primary)] cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-cyan-500" />
                    终端内升级
                  </button>
                  <button
                    type="button"
                    disabled={updatingBg}
                    onClick={handleRunSilentUpdate}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white shadow-sm cursor-pointer transition-colors"
                  >
                    {updatingBg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                    )}
                    {updateAvailable ? `立即更新至 v${latestVer}` : "检查并运行 agy update"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
