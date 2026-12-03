import React, { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FolderOpen,
  KeyRound,
  Loader2,
  LogIn,
  MessageSquarePlus,
  Plus,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Wifi,
  X,
  XCircle,
} from "lucide-react";
import { useAppStore } from "@/stores/useAppStore";
import { api } from "@/lib/api";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { SshHostRecord, SshProbeResultDto } from "@/lib/types";

interface HostFormState {
  id?: string;
  label: string;
  host: string;
  port: string;
  username: string;
  identity_file: string;
  remote_workdir: string;
  extra_args: string;
}

const EMPTY_FORM: HostFormState = {
  label: "",
  host: "",
  port: "22",
  username: "root",
  identity_file: "",
  remote_workdir: "~",
  extra_args: "",
};

export const SshModal: React.FC = () => {
  const {
    sshModalOpen,
    sshHosts,
    setSshModalOpen,
    refreshSshHosts,
    connectSshTerminal,
    openSshWorkspace,
    showToast,
  } = useAppStore();

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<HostFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [installingRemoteId, setInstallingRemoteId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<
    Record<string, SshProbeResultDto>
  >({});

  useEffect(() => {
    if (sshModalOpen) {
      refreshSshHosts().then(() => {
        if (useAppStore.getState().sshHosts.length === 0) {
          setEditing(true);
        }
      });
    }
  }, [sshModalOpen]);

  if (!sshModalOpen) return null;

  const startCreate = () => {
    setForm(EMPTY_FORM);
    setEditing(true);
  };

  const startEdit = (h: SshHostRecord) => {
    setForm({
      id: h.id,
      label: h.label,
      host: h.host,
      port: String(h.port || 22),
      username: h.username || "root",
      identity_file: h.identity_file || "",
      remote_workdir: h.remote_workdir || "~",
      extra_args: h.extra_args || "",
    });
    setEditing(true);
  };

  const handlePickIdentityFile = async () => {
    try {
      const picked = await open({
        directory: false,
        multiple: false,
        title: "选择本地 SSH 私钥文件 (如 ~/.ssh/id_ed25519)",
      });
      if (typeof picked === "string" && picked.trim()) {
        setForm((prev) => ({ ...prev, identity_file: picked.trim() }));
      }
    } catch {
      // user cancelled or running outside tauri dialog
    }
  };

  const saveHostRecord = async (): Promise<SshHostRecord | null> => {
    const cleanHost = form.host.trim();
    const cleanUser = form.username.trim() || "root";
    if (!cleanHost) {
      showToast("请填写远程主机地址 (Host / IP 或 ~/.ssh/config 别名)", "info");
      return null;
    }
    const parsedPort = Number.parseInt(form.port.trim() || "22", 10);
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 22;

    setSaving(true);
    try {
      const saved = await api.upsertSshHost({
        id: form.id,
        label: form.label.trim() || `${cleanUser}@${cleanHost}`,
        host: cleanHost,
        port,
        username: cleanUser,
        identity_file: form.identity_file.trim() || null,
        remote_workdir: form.remote_workdir.trim() || "~",
        extra_args: form.extra_args.trim() || null,
      });
      await refreshSshHosts();
      setEditing(false);
      showToast(`已保存并记忆 SSH 主机：${saved.label}`, "success");
      return saved;
    } catch (e) {
      showToast(`保存 SSH 主机失败: ${String(e)}`, "error");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleProbe = async (hostId: string) => {
    setProbingId(hostId);
    try {
      const res = await api.testSshHost(hostId);
      setProbeResults((prev) => ({ ...prev, [hostId]: res }));
      await refreshSshHosts();
      if (res.reachable) {
        showToast("SSH 连通性检测通过", "success");
      } else {
        showToast(res.message, "error");
      }
    } catch (e) {
      showToast(`SSH 测试失败: ${String(e)}`, "error");
    } finally {
      setProbingId(null);
    }
  };

  const handleManageRemoteAgy = async (
    host: SshHostRecord,
    action: "install" | "update"
  ) => {
    setInstallingRemoteId(host.id);
    try {
      const res = await api.manageSshRemoteAgy(host.id, action);
      setProbeResults((prev) => ({ ...prev, [host.id]: res }));
      await refreshSshHosts();
      if (res.remote_agy_path) {
        showToast(
          `远端主机 ${host.label} 已成功${action === "install" ? "安装" : "升级"} agy ${
            res.remote_agy_version || ""
          }`,
          "success"
        );
      } else {
        showToast(res.message, "info");
      }
    } catch {
      // Fallback smoothly to interactive SSH PTY installer (supports password auth & sudo)
      const cmd =
        action === "install"
          ? "curl -fsSL https://antigravity.google/cli/install.sh | bash && export PATH=\"$HOME/.local/bin:$PATH\" && agy --version"
          : "agy update && agy --version";
      connectSshTerminal(host.id, cmd);
      showToast(
        `已在交互式 SSH 终端启动远端 agy ${action === "install" ? "安装" : "更新"}流程`,
        "info"
      );
    } finally {
      setInstallingRemoteId(null);
    }
  };

  const handleOpenWorkspace = async (hostId: string) => {
    setOpeningId(hostId);
    try {
      await openSshWorkspace(hostId);
    } finally {
      setOpeningId(null);
    }
  };

  const handleDelete = async (h: SshHostRecord) => {
    try {
      await api.deleteSshHost(h.id);
      await refreshSshHosts();
      showToast(`已删除主机记忆：${h.label}`, "info");
    } catch (e) {
      showToast(`删除失败: ${String(e)}`, "error");
    }
  };

  return (
    <div
      onClick={() => setSshModalOpen(false)}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-sidebar)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                SSH 远程连接与主机记忆
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                自动持久化保存常用远程服务器配置，支持一键打开交互式 SSH 终端或远程 Agent 编程工作区
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!editing && (
              <button
                onClick={startCreate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新增远程主机
              </button>
            )}
            <button
              onClick={() => setSshModalOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-[var(--text-primary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Add / Edit Host Form */}
          {editing && (
            <div className="p-4 rounded-xl border border-blue-500/35 bg-[var(--bg-canvas)] space-y-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-blue-500" />
                  {form.id ? "编辑已记忆的 SSH 主机" : "添加并记忆新 SSH 远程主机"}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  推荐使用 SSH 公钥 / ssh-agent / ~/.ssh/config 免密认证
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    备注名称 (可选)
                  </label>
                  <input
                    value={form.label}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, label: e.target.value }))
                    }
                    placeholder="例如：阿里云开发机 / A100 训练节点"
                    className="w-full px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    主机地址 (IP / 域名 / SSH Config Host) *
                  </label>
                  <input
                    autoFocus
                    value={form.host}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, host: e.target.value }))
                    }
                    placeholder="例如：192.168.1.100 或 dev.example.com"
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      登录用户名
                    </label>
                    <input
                      value={form.username}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, username: e.target.value }))
                      }
                      placeholder="ubuntu / root"
                      className="w-full px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      端口
                    </label>
                    <input
                      value={form.port}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, port: e.target.value }))
                      }
                      placeholder="22"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    远程默认工作目录
                  </label>
                  <input
                    value={form.remote_workdir}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, remote_workdir: e.target.value }))
                    }
                    placeholder="例如：~/workspace/my-project"
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    本地私钥路径 IdentityFile (可选)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={form.identity_file}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, identity_file: e.target.value }))
                      }
                      placeholder="默认自动读取 ~/.ssh，或指定 ~/.ssh/id_ed25519"
                      className="flex-1 px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={handlePickIdentityFile}
                      title="浏览选择本地私钥文件"
                      className="p-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                    附加 SSH 参数 (可选)
                  </label>
                  <input
                    value={form.extra_args}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, extra_args: e.target.value }))
                    }
                    placeholder="例如：-J jump@bastion -o ForwardAgent=yes"
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono-code bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-[var(--border-subtle)]">
                {sshHosts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    取消
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveHostRecord()}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/80 dark:bg-zinc-800 hover:bg-zinc-300/80 dark:hover:bg-zinc-700 text-[var(--text-primary)] cursor-pointer"
                >
                  仅保存记忆
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    const saved = await saveHostRecord();
                    if (saved) {
                      connectSshTerminal(saved.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  保存并打开 SSH 终端
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    const saved = await saveHostRecord();
                    if (saved) {
                      await handleOpenWorkspace(saved.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  保存并进入远程会话
                </button>
              </div>
            </div>
          )}

          {/* Remembered SSH Hosts List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">
                已记忆的远程主机 ({sshHosts.length})
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                按最近连接时间自动排序
              </span>
            </div>

            {sshHosts.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-xl">
                暂未保存任何 SSH 远程主机，请在上方填写连接信息后保存记忆。
              </div>
            ) : (
              sshHosts.map((h) => {
                const probe = probeResults[h.id];
                const isProbing = probingId === h.id;
                const isOpening = openingId === h.id;

                return (
                  <div
                    key={h.id}
                    className="p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-blue-500/35 transition-colors space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-[var(--text-primary)]">
                            {h.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-mono-code bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/20">
                            {h.username ? `${h.username}@` : ""}
                            {h.host}
                            {h.port !== 22 ? `:${h.port}` : ""}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-mono-code bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-secondary)]">
                            {h.remote_workdir || "~"}
                          </span>
                        </div>

                        <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)] flex-wrap">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {h.last_connected_at
                              ? `上次连接：${formatRelativeTime(h.last_connected_at)}`
                              : "尚未连接"}
                          </span>
                          {h.identity_file && (
                            <span className="inline-flex items-center gap-1 font-mono-code truncate max-w-[240px]">
                              <KeyRound className="w-3 h-3" />
                              {h.identity_file}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => startEdit(h)}
                          title="编辑此主机配置"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(h)}
                          title="删除此主机记忆"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Probe Result Banner */}
                    {probe && (
                      <div
                        className={cn(
                          "px-3 py-2.5 rounded-lg text-xs flex items-start justify-between gap-3 border",
                          !probe.reachable
                            ? "bg-red-500/10 border-red-500/25 text-red-700 dark:text-red-300"
                            : !probe.remote_agy_path
                            ? "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200"
                            : "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
                        )}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {!probe.reachable ? (
                            <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                          ) : !probe.remote_agy_path ? (
                            <Download className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          )}
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-medium break-all">{probe.message}</div>
                            {probe.reachable && (
                              <div className="text-[11px] opacity-85 font-mono-code">
                                系统: {probe.system_info || "unknown"} • 远程 agy:{" "}
                                {probe.remote_agy_path
                                  ? `${probe.remote_agy_version || "已安装"} (${probe.remote_agy_path})`
                                  : "尚未安装"}
                                {" • "}目录:{" "}
                                {probe.workdir_resolved || h.remote_workdir || "~"}
                              </div>
                            )}
                          </div>
                        </div>

                        {probe.reachable && !probe.remote_agy_path && (
                          <button
                            disabled={installingRemoteId === h.id}
                            onClick={() => handleManageRemoteAgy(h, "install")}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 shrink-0 cursor-pointer transition-colors"
                          >
                            {installingRemoteId === h.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            一键在远端安装 agy
                          </button>
                        )}
                      </div>
                    )}

                    {/* Quick Connect & Remote agy Setup Actions */}
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          disabled={installingRemoteId === h.id}
                          onClick={() =>
                            handleManageRemoteAgy(
                              h,
                              probe?.remote_agy_path ? "update" : "install"
                            )
                          }
                          title="在目标远程开发机上一键自动下载安装或升级 `agy` CLI（若需输入密码将自动转入交互式 SSH 终端执行）"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/12 hover:bg-amber-500/22 text-amber-800 dark:text-amber-300 border border-amber-500/25 cursor-pointer transition-colors"
                        >
                          {installingRemoteId === h.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : probe?.remote_agy_path ? (
                            <ArrowUpCircle className="w-3.5 h-3.5 text-amber-500" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-amber-500" />
                          )}
                          {probe?.remote_agy_path ? "升级远端 agy" : "安装远端 agy"}
                        </button>

                        <button
                          onClick={() => connectSshTerminal(h.id, "agy acp --login")}
                          title="在远端 SSH 终端启动 `agy acp --login` 以完成远端开发机的 Google 账号登录授权"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/70 dark:hover:bg-zinc-700 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                        >
                          <LogIn className="w-3.5 h-3.5 text-blue-500" />
                          远端登录授权
                        </button>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          disabled={isProbing}
                          onClick={() => handleProbe(h.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200/70 dark:bg-zinc-800 hover:bg-zinc-300/70 dark:hover:bg-zinc-700 text-[var(--text-primary)] cursor-pointer transition-colors"
                        >
                          {isProbing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                          ) : (
                            <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                          )}
                          测试连通性
                        </button>

                        <button
                          onClick={() => connectSshTerminal(h.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25 cursor-pointer transition-colors"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          SSH 终端
                        </button>

                        <button
                          disabled={isOpening}
                          onClick={() => handleOpenWorkspace(h.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors"
                        >
                          {isOpening ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                          )}
                          连接远程工作区
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
