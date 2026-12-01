import React from "react";
import { Coins, ExternalLink, Gauge, Info, RefreshCw, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppStore } from "@/stores/useAppStore";
import { cn } from "@/lib/utils";

export const QuotaModal: React.FC = () => {
  const {
    quotaModalOpen,
    setQuotaModalOpen,
    quota,
    quotaLoading,
    refreshQuota,
  } = useAppStore();

  if (!quotaModalOpen) return null;

  const formatResetTime = (iso: string | null) => {
    if (!iso) return "尚未使用 / 未开始计时";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    const diffMs = dt.getTime() - Date.now();
    if (diffMs <= 0) return "即将重置";
    const totalMins = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days > 0) return `${days}天 ${hours}小时后重置 (${dt.toLocaleString()})`;
    if (hours > 0) return `${hours}小时 ${mins}分钟后重置 (${dt.toLocaleTimeString()})`;
    return `${mins}分钟后重置`;
  };

  return (
    <div
      onClick={() => setQuotaModalOpen(false)}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden select-text"
      >
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-blue-500" />
            <span className="font-semibold text-sm text-[var(--text-primary)]">
              Antigravity 账户额度与 AI Credits 实时监控
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => refreshQuota()}
              disabled={quotaLoading}
              title="立即从 agy /usage & /credits 刷新实时额度"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/70 dark:hover:bg-zinc-700"
            >
              <RefreshCw
                className={cn("w-3.5 h-3.5", quotaLoading && "animate-spin text-blue-500")}
              />
              {quotaLoading ? "刷新中..." : "刷新"}
            </button>
            <button
              onClick={() => setQuotaModalOpen(false)}
              className="p-1 rounded-lg text-zinc-400 hover:text-[var(--text-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Credits Card */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Coins className="w-4 h-4 text-amber-500" />
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  AI Credits 余额
                </div>
                <div className="text-[11px] text-zinc-500">
                  用于超额扩展或高阶请求抵扣
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-base font-bold font-mono-code text-[var(--text-primary)]">
                {quota?.remaining_credits ?? 0}
              </span>
              {quota?.upgrade_uri && (
                <button
                  onClick={() => openUrl(quota.upgrade_uri!)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-blue-600/15 text-blue-500 hover:bg-blue-600/25"
                >
                  升级套餐
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Model Quota Groups */}
          {!quota || quota.groups.length === 0 ? (
            <div className="py-10 text-center text-zinc-400">
              {quotaLoading
                ? "正在读取本地 Antigravity CLI 实时配额..."
                : "暂未读取到配额数据，请确认 `agy` 已登录并点击右上角刷新"}
            </div>
          ) : (
            quota.groups.map((group) => (
              <div
                key={group.name}
                className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3"
              >
                <div className="space-y-0.5">
                  <div className="font-semibold text-sm text-[var(--text-primary)]">
                    {group.name}
                  </div>
                  {group.description && (
                    <div className="text-[11px] text-zinc-500">
                      {group.description}
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-1">
                  {group.buckets.map((b) => {
                    const pct = b.remaining_percent;
                    const barColor =
                      pct >= 50
                        ? "bg-emerald-500"
                        : pct >= 20
                        ? "bg-amber-500"
                        : "bg-red-500";
                    return (
                      <div key={b.id} className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[var(--text-primary)]">
                            {b.window === "5h"
                              ? "5 小时滚动窗口剩余 (5-Hour Limit)"
                              : b.window === "weekly"
                              ? "周度总额度剩余 (Weekly Limit)"
                              : b.name}
                          </span>
                          <span className="font-mono-code font-semibold text-sm">
                            {pct}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            style={{ width: `${pct}%` }}
                            className={cn("h-full rounded-full transition-all", barColor)}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-zinc-500">
                          <span>{formatResetTime(b.reset_time)}</span>
                          {b.description && (
                            <span className="truncate max-w-[280px]" title={b.description}>
                              {b.description}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}

          {/* Quota Saver Tip */}
          <div className="p-3 rounded-xl bg-blue-500/8 border border-blue-500/20 flex items-start gap-2 text-[11px] text-zinc-500">
            <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
            <span>
              提示：5 小时窗口用于平滑高峰并发，周度窗口与账户订阅等级挂钩；日常小改动建议选择 Medium/Low 推理强度以节省配额。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
