import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { cn } from "@/lib/utils";

type ResizeDir =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

function isTauriWindow(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Enables dragging the frameless desktop window (and double-clicking empty header
 * space to maximize/restore) directly from existing top toolbars without needing
 * a dedicated top titlebar row.
 */
export function handleWindowHeaderMouseDown(e: React.MouseEvent<HTMLElement>) {
  if (e.button !== 0 || !isTauriWindow()) return;
  const target = e.target as HTMLElement | null;
  if (
    target?.closest(
      "button, a, input, select, textarea, kbd, label, [role='button'], [data-no-drag]"
    )
  ) {
    return;
  }

  e.preventDefault();
  const win = getCurrentWindow();
  if (e.detail === 2) {
    void win.toggleMaximize();
  } else if (e.detail === 1) {
    void win.startDragging();
  }
}

function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriWindow()) return;
    const win = getCurrentWindow();
    let active = true;

    const sync = () => {
      win
        .isMaximized()
        .then((val) => {
          if (active) setMaximized(val);
        })
        .catch(() => {});
    };

    sync();
    const unlistenPromise = win.onResized(() => {
      sync();
    });

    return () => {
      active = false;
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  return maximized;
}

/**
 * Compact frameless window controls (Minimize, Maximize/Restore, Close)
 * embedded at the far top-right corner of the active top header bar.
 */
export const WindowControls: React.FC<{ className?: string }> = ({
  className,
}) => {
  const maximized = useWindowMaximized();

  if (!isTauriWindow()) return null;

  const win = getCurrentWindow();

  return (
    <div
      data-no-drag="true"
      className={cn("flex items-center gap-0.5 shrink-0 select-none", className)}
    >
      <div className="h-4 w-px bg-[var(--border-subtle)] mx-1 shrink-0" />

      <button
        type="button"
        onClick={() => void win.minimize()}
        title="最小化窗口"
        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:bg-slate-200/80 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={() => void win.toggleMaximize()}
        title={maximized ? "向下还原窗口" : "最大化窗口"}
        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:bg-slate-200/80 dark:hover:bg-zinc-800 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
      >
        {maximized ? (
          <svg
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            className="w-3.5 h-3.5"
            aria-hidden="true"
          >
            <rect x="2" y="4.2" width="7.8" height="7.8" rx="1.2" />
            <path d="M4.5 4.2V3a1 1 0 0 1 1-1H11a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H9.8" />
          </svg>
        ) : (
          <Square className="w-3 h-3" />
        )}
      </button>

      <button
        type="button"
        onClick={() => void win.close()}
        title="关闭窗口"
        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-500 dark:text-zinc-400 hover:bg-red-500 hover:text-white transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

/**
 * Invisible 4px border & 8px corner resize hitzones so frameless windows can
 * always be resized smoothly across Linux (Wayland/X11), Windows, and macOS.
 */
export const WindowResizeEdges: React.FC = () => {
  const maximized = useWindowMaximized();

  if (!isTauriWindow() || maximized) return null;

  const startResize = (dir: ResizeDir) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    void getCurrentWindow().startResizeDragging(dir);
  };

  return (
    <>
      {/* 4 Edges */}
      <div
        onMouseDown={startResize("North")}
        className="fixed top-0 left-2 right-2 h-1 z-50 cursor-n-resize"
      />
      <div
        onMouseDown={startResize("South")}
        className="fixed bottom-0 left-2 right-2 h-1 z-50 cursor-s-resize"
      />
      <div
        onMouseDown={startResize("West")}
        className="fixed left-0 top-2 bottom-2 w-1 z-50 cursor-w-resize"
      />
      <div
        onMouseDown={startResize("East")}
        className="fixed right-0 top-2 bottom-2 w-1 z-50 cursor-e-resize"
      />

      {/* 4 Corners */}
      <div
        onMouseDown={startResize("NorthWest")}
        className="fixed top-0 left-0 w-2.5 h-2.5 z-50 cursor-nw-resize"
      />
      <div
        onMouseDown={startResize("NorthEast")}
        className="fixed top-0 right-0 w-2.5 h-2.5 z-50 cursor-ne-resize"
      />
      <div
        onMouseDown={startResize("SouthWest")}
        className="fixed bottom-0 left-0 w-2.5 h-2.5 z-50 cursor-sw-resize"
      />
      <div
        onMouseDown={startResize("SouthEast")}
        className="fixed bottom-0 right-0 w-2.5 h-2.5 z-50 cursor-se-resize"
      />
    </>
  );
};
