import React, { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Building2,
  CircleCheck,
  CircleUserRound,
  Info,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { AccountProfileDto, GoogleLoginMethod } from "@/lib/types";

const METHOD_LABEL: Record<string, string> = {
  "oauth-personal": "Google 个人账号",
  "oauth-business": "Gemini Enterprise / Workspace",
};

interface DraftAccount {
  id: string | null;
  label: string;
  email_hint: string;
  method_id: GoogleLoginMethod;
}

const EMPTY_DRAFT: DraftAccount = {
  id: null,
  label: "",
  email_hint: "",
  method_id: "oauth-personal",
};

export const AccountModal: React.FC = () => {
  const {
    accountModalOpen,
    setAccountModalOpen,
    authStatus,
    authLoading,
    authBusy,
    threads,
    refreshAuthStatus,
    loginGoogle,
    cancelGoogleLogin,
    logoutGoogle,
    startTerminalLogin,
    showToast,
  } = useAppStore();

  const [draft, setDraft] = useState<DraftAccount | null>(null);

  useEffect(() => {
    if (!accountModalOpen) setDraft(null);
  }, [accountModalOpen]);

  if (!accountModalOpen) return null;

  const authed = authStatus?.authenticated ?? false;
  const accounts = authStatus?.accounts ?? [];
  const activeAccount = accounts.find((a) => a.id === authStatus?.active_account_id) || null;
  const runningCount = threads.filter(
    (t) => t.status === "running" || t.status === "waiting_approval"
  ).length;
  const methods = authStatus?.auth_methods ?? [];
  const hasMethod = (id: string) => methods.length === 0 || methods.some((m) => m.id === id);
  const otherMethods = methods.filter((m) => !m.supported_in_app);

  const confirmIfRunning = (action: string) => {
    if (runningCount === 0) return true;
    return window.confirm(
      `当前有 ${runningCount} 个线程正在运行。${action}会影响后续请求所使用的 Google 账号，确定继续吗？`
    );
  };

  const doLogin = async (methodId: GoogleLoginMethod, accountId?: string | null, logoutFirst = false) => {
    if (logoutFirst && !confirmIfRunning("切换账号")) return;
    await loginGoogle({ methodId, accountId, logoutFirst });
  };

  const doSwitchTo = (acc: AccountProfileDto) =>
    doLogin(acc.method_id as GoogleLoginMethod, acc.id, authed);

  const doLogout = async () => {
    if (!confirmIfRunning("退出登录")) return;
    await logoutGoogle();
  };

  const saveDraft = async () => {
    if (!draft) return;
    try {
      await api.upsertAccountProfile({
        id: draft.id,
        label: draft.label,
        email_hint: draft.email_hint || null,
        method_id: draft.method_id,
      });
      setDraft(null);
      await refreshAuthStatus();
      showToast("已保存账号快捷入口", "success");
    } catch (e) {
      showToast(String(e), "error");
    }
  };

  const deleteAccount = async (acc: AccountProfileDto) => {
    if (!window.confirm(`从 ZeroG 中移除快捷入口「${acc.label}」？（不会影响 Google 账号本身）`)) return;
    await api.deleteAccountProfile(acc.id);
    await refreshAuthStatus();
  };

  const stateBadge = () => {
    if (authLoading && !authStatus) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-zinc-500/15 text-zinc-400">
          <Loader2 className="w-3 h-3 animate-spin" /> 检测中
        </span>
      );
    }
    if (authStatus?.state === "authenticated") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-500">
          <CircleCheck className="w-3 h-3" /> 已登录
        </span>
      );
    }
    if (authStatus?.state === "unauthenticated") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-500">
          <TriangleAlert className="w-3 h-3" /> 未登录
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-zinc-500/15 text-zinc-400">
        <Info className="w-3 h-3" /> 状态未知
      </span>
    );
  };

  return (
    <div
      onClick={() => !authBusy && setAccountModalOpen(false)}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <CircleUserRound className="w-4 h-4 text-blue-500" />
            <span className="font-semibold text-sm text-[var(--text-primary)]">
              Google 账号登录与切换
            </span>
            {stateBadge()}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => refreshAuthStatus()}
              disabled={authLoading || !!authBusy}
              title="重新检测 agy 登录状态"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-500 hover:text-[var(--text-primary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", authLoading && "animate-spin text-blue-500")} />
              重新检测
            </button>
            <button
              onClick={() => setAccountModalOpen(false)}
              disabled={!!authBusy}
              className="p-1 rounded-lg text-zinc-400 hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Waiting for browser */}
          {authBusy === "login" && (
            <div className="p-4 rounded-xl border border-blue-500/30 bg-blue-500/10 flex items-center gap-3">
              <Loader2 className="w-5 h-5 text-blue-500 animate-spin shrink-0" />
              <div className="flex-1 space-y-0.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  等待你在浏览器中完成 Google 登录…
                </div>
                <div className="text-[11px] text-zinc-500">
                  agy 已打开系统浏览器的 Google 授权页（本地回环回调）。如浏览器未弹出，可取消后改用「终端交互式登录」。
                </div>
              </div>
              <button
                onClick={() => cancelGoogleLogin()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700"
              >
                取消
              </button>
            </div>
          )}

          {/* Current account */}
          <section className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={cn(
                    "w-10 h-10 rounded-full flex items-center justify-center text-white font-semibold shrink-0",
                    authed ? "bg-gradient-to-br from-blue-500 to-emerald-500" : "bg-zinc-400 dark:bg-zinc-700"
                  )}
                >
                  {(activeAccount?.label || (authed ? "G" : "?")).slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-[var(--text-primary)] truncate">
                    {authed
                      ? activeAccount?.label || "已登录的 Google 账号"
                      : authStatus?.state === "unauthenticated"
                      ? "尚未登录 Google 账号"
                      : "无法确认登录状态"}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    {authed
                      ? [
                          activeAccount?.email_hint,
                          METHOD_LABEL[authStatus?.last_method_id || ""] || null,
                          authStatus?.tier,
                        ]
                          .filter(Boolean)
                          .join(" • ") || "由 agy 官方凭据管理（ZeroG 不读取或保存令牌）"
                      : authStatus?.detail || "登录后即可使用对话、模型列表与额度查询"}
                  </div>
                </div>
              </div>
              {authStatus?.agent_version && (
                <span className="font-mono-code text-[10px] text-zinc-400 shrink-0">
                  agy {authStatus.agent_version}
                </span>
              )}
            </div>

            {authed && (
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={!!authBusy}
                  onClick={() => doLogin("oauth-personal", null, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  切换到其他 Google 账号
                </button>
                <button
                  disabled={!!authBusy || !authStatus?.supports_logout}
                  onClick={doLogout}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-200 dark:bg-zinc-800 hover:bg-red-500/15 hover:text-red-500 disabled:opacity-50"
                >
                  {authBusy === "logout" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  退出登录
                </button>
              </div>
            )}
          </section>

          {/* Login methods */}
          {!authed && (
            <section className="space-y-2">
              <div className="font-semibold text-[var(--text-primary)]">选择登录方式</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  disabled={!!authBusy || !hasMethod("oauth-personal")}
                  onClick={() => doLogin("oauth-personal")}
                  className="p-3 rounded-xl border border-[var(--border-subtle)] hover:border-blue-500 hover:bg-blue-500/5 text-left space-y-1 disabled:opacity-50 transition-colors"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <LogIn className="w-4 h-4 text-blue-500" />
                    使用浏览器登录 Google
                  </div>
                  <div className="text-[11px] text-zinc-500">个人 Google 账号（oauth-personal）</div>
                </button>
                <button
                  disabled={!!authBusy || !hasMethod("oauth-business")}
                  onClick={() => doLogin("oauth-business")}
                  className="p-3 rounded-xl border border-[var(--border-subtle)] hover:border-indigo-500 hover:bg-indigo-500/5 text-left space-y-1 disabled:opacity-50 transition-colors"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <Building2 className="w-4 h-4 text-indigo-500" />
                    Gemini Enterprise 登录
                  </div>
                  <div className="text-[11px] text-zinc-500">企业 / Workspace 账号（oauth-business）</div>
                </button>
              </div>
              <button
                disabled={!!authBusy}
                onClick={() => startTerminalLogin(false)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs border border-dashed border-[var(--border-subtle)] text-zinc-500 hover:text-[var(--text-primary)] hover:border-zinc-400 disabled:opacity-50"
              >
                <SquareTerminal className="w-3.5 h-3.5" />
                终端交互式登录（<code className="font-mono-code">agy acp --login</code>，适合远程 / 无法自动打开浏览器）
              </button>
              {otherMethods.length > 0 && (
                <div className="text-[11px] text-zinc-400">
                  其他认证方式（{otherMethods.map((m) => m.name).join("、")}）需按 agy 官方文档通过环境变量或终端配置。
                </div>
              )}
            </section>
          )}

          {/* Saved account shortcuts */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-[var(--text-primary)]">
                常用账号快捷切换 ({accounts.length})
              </div>
              {!draft && (
                <button
                  onClick={() => setDraft({ ...EMPTY_DRAFT })}
                  className="inline-flex items-center gap-1 text-[11px] text-blue-500 hover:text-blue-400 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加账号
                </button>
              )}
            </div>

            {draft && (
              <div className="p-3 rounded-xl border border-blue-500/40 bg-blue-500/5 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    autoFocus
                    value={draft.label}
                    onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                    placeholder="名称，如：个人 Pro / 公司账号"
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  />
                  <input
                    value={draft.email_hint}
                    onChange={(e) => setDraft({ ...draft, email_hint: e.target.value })}
                    placeholder="邮箱备注（可选，仅用于识别）"
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={draft.method_id}
                    onChange={(e) =>
                      setDraft({ ...draft, method_id: e.target.value as GoogleLoginMethod })
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  >
                    <option value="oauth-personal">Google 个人账号</option>
                    <option value="oauth-business">Gemini Enterprise / Workspace</option>
                  </select>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => setDraft(null)}
                      className="px-3 py-1.5 rounded-lg text-zinc-500"
                    >
                      取消
                    </button>
                    <button
                      onClick={saveDraft}
                      disabled={!draft.label.trim()}
                      className="px-3 py-1.5 rounded-lg font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                    >
                      保存
                    </button>
                  </div>
                </div>
              </div>
            )}

            {accounts.length === 0 && !draft ? (
              <div className="p-4 rounded-xl border border-dashed border-[var(--border-subtle)] text-center text-zinc-400">
                添加常用账号后可一键切换：ZeroG 会调用 agy 官方登出，再拉起对应方式的 Google 登录。
              </div>
            ) : (
              <div className="space-y-1.5">
                {accounts.map((acc) => {
                  const isActive = authed && acc.id === authStatus?.active_account_id;
                  return (
                    <div
                      key={acc.id}
                      className={cn(
                        "flex items-center gap-3 px-3 py-2 rounded-xl border",
                        isActive
                          ? "border-emerald-500/40 bg-emerald-500/5"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                      )}
                    >
                      <div className="w-7 h-7 rounded-full bg-zinc-200 dark:bg-zinc-800 flex items-center justify-center font-semibold text-[var(--text-primary)] shrink-0">
                        {acc.label.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)] truncate">
                          {acc.label}
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-500 font-medium">
                              当前
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">
                          {[acc.email_hint, METHOD_LABEL[acc.method_id] || acc.method_id]
                            .filter(Boolean)
                            .join(" • ")}
                          {acc.last_used_at ? ` • ${formatRelativeTime(acc.last_used_at)}使用` : ""}
                        </div>
                      </div>
                      {!isActive && (
                        <button
                          disabled={!!authBusy}
                          onClick={() => doSwitchTo(acc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                        >
                          {authed ? <ArrowLeftRight className="w-3 h-3" /> : <LogIn className="w-3 h-3" />}
                          {authed ? "切换" : "登录"}
                        </button>
                      )}
                      <button
                        title="编辑"
                        onClick={() =>
                          setDraft({
                            id: acc.id,
                            label: acc.label,
                            email_hint: acc.email_hint || "",
                            method_id: acc.method_id as GoogleLoginMethod,
                          })
                        }
                        className="p-1 text-zinc-400 hover:text-[var(--text-primary)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        title="移除快捷入口"
                        onClick={() => deleteAccount(acc)}
                        className="p-1 text-zinc-400 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex gap-2 p-3 rounded-xl bg-zinc-200/50 dark:bg-zinc-900/70 text-[11px] text-zinc-500 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              登录、登出全部通过 agy 官方 ACP 接口（<code className="font-mono-code">authenticate</code> /{" "}
              <code className="font-mono-code">logout</code>）完成，凭据由 agy 自行保管，ZeroG 不读取、不复制、不上传任何令牌。
              agy 同一时间只保留一个已登录账号，因此切换时会先登出，再在浏览器的 Google 账号选择页中选择目标账号；
              快捷入口仅保存名称、邮箱备注与登录方式。切换后模型列表与额度会自动刷新。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
