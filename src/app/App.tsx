import React, { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useAppStore } from "@/stores/useAppStore";
import { Sidebar } from "@/components/layout/Sidebar";
import { WindowResizeEdges } from "@/components/layout/WindowControls";
import { ThreadView } from "@/components/thread/ThreadView";
import { DiffInspector } from "@/components/review/DiffInspector";
import { TerminalDrawer } from "@/components/terminal/TerminalDrawer";
import { AutomationsPage } from "@/components/automations/AutomationsPage";
import { ExtensionsCenter } from "@/components/extensions/ExtensionsCenter";
import { RepoExplorerPage } from "@/components/files/RepoExplorerPage";
import { SettingsModal } from "@/components/settings/SettingsModal";
import { CommandPalette } from "./CommandPalette";
import { ProtocolInspectorModal } from "./ProtocolInspectorModal";
import { QuotaModal } from "./QuotaModal";
import { AccountModal } from "./AccountModal";
import { SshModal } from "./SshModal";
import { AgyCliSetupModal } from "./AgyCliSetupModal";
import { api } from "@/lib/api";
import type { AuthStatusDto } from "@/lib/types";
import { cn } from "@/lib/utils";

export const App: React.FC = () => {
  const {
    centerView,
    sidebarOpen,
    diffPaneOpen,
    terminalOpen,
    popoutThreadId,
    toast,
    initApp,
    createNewThread,
    setCenterView,
    toggleSidebar,
    toggleDiffPane,
    toggleTerminal,
    setSettingsOpen,
    setCommandPaletteOpen,
    refreshGitAndDiff,
    refreshAutomationsAndTriage,
    cancelActiveTurn,
    selectThread,
  } = useAppStore();

  // Initialize application & detect `?popout=<threadId>` query parameter
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const popout = params.get("popout");
    initApp(popout);
  }, []);

  // Subscribe to backend Tauri events for real-time cross-window / watcher sync
  useEffect(() => {
    if (!(typeof window !== "undefined" && "__TAURI_INTERNALS__" in window)) {
      return;
    }
    const unlisteners: Array<Promise<() => void>> = [];

    unlisteners.push(
      listen("git:status_updated", () => {
        refreshGitAndDiff();
      })
    );

    unlisteners.push(
      listen("thread:status_changed", async () => {
        const threads = await api.listThreads(useAppStore.getState().showArchived);
        useAppStore.setState({ threads });
      })
    );

    unlisteners.push(
      listen("automation:triage_unread", () => {
        refreshAutomationsAndTriage();
      })
    );

    unlisteners.push(
      listen<AuthStatusDto>("auth:changed", (event) => {
        useAppStore.setState({ authStatus: event.payload });
        useAppStore.getState().onAccountChanged();
      })
    );

    return () => {
      unlisteners.forEach((p) => p.then((fn) => fn()));
    };
  }, []);

  // Global Codex-compatible Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      // Cmd/Ctrl + K -> Command Palette
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen);
        return;
      }

      // Cmd/Ctrl + N -> New Thread
      if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        createNewThread();
        return;
      }

      // Cmd/Ctrl + B -> Toggle Sidebar
      if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      // Cmd/Ctrl + Shift + D -> Toggle Diff Inspector
      if (mod && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        toggleDiffPane();
        return;
      }

      // Ctrl + ` -> Toggle Integrated Terminal
      if (e.ctrlKey && e.key === "`") {
        e.preventDefault();
        toggleTerminal();
        return;
      }

      // Cmd/Ctrl + , -> Open Settings
      if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }

      // Cmd/Ctrl + E -> Toggle Repository File Explorer
      if (mod && !e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        const cur = useAppStore.getState().centerView;
        setCenterView(cur === "files" ? "thread" : "files");
        return;
      }

      // Cmd/Ctrl + Shift + [ or ] -> Switch previous/next thread
      if (mod && e.shiftKey && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        const { threads, activeThreadId } = useAppStore.getState();
        if (!threads.length) return;
        const idx = threads.findIndex((t) => t.id === activeThreadId);
        const nextIdx =
          e.key === "]"
            ? (idx + 1) % threads.length
            : (idx - 1 + threads.length) % threads.length;
        selectThread(threads[nextIdx].id);
        return;
      }

      // Cmd/Ctrl + . -> Stop active turn
      if (mod && e.key === ".") {
        e.preventDefault();
        cancelActiveTurn();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="w-screen h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      <WindowResizeEdges />
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Project & Thread Sidebar (hidden in pop-out single-thread windows) */}
        {!popoutThreadId && sidebarOpen && <Sidebar />}

        {/* Center Workbench + Optional Bottom Terminal Drawer */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {centerView === "files" && !popoutThreadId ? (
              <RepoExplorerPage />
            ) : centerView === "automations" && !popoutThreadId ? (
              <AutomationsPage />
            ) : centerView === "extensions" && !popoutThreadId ? (
              <ExtensionsCenter />
            ) : (
              <>
                <ThreadView />
                {diffPaneOpen && <DiffInspector />}
              </>
            )}
          </div>

          {terminalOpen && <TerminalDrawer />}
        </div>
      </div>

      {/* Modals & Command Palette */}
      <CommandPalette />
      <SettingsModal />
      <ProtocolInspectorModal />
      <QuotaModal />
      <AccountModal />
      <SshModal />
      <AgyCliSetupModal />

      {/* Toast Notification Pill */}
      {toast && (
        <div
          className={cn(
            "fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-xl border transition-all",
            toast.kind === "error"
              ? "bg-red-50 dark:bg-red-950/95 border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-200"
              : toast.kind === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/95 border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-200"
              : "bg-white dark:bg-zinc-900/95 border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100"
          )}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
};
