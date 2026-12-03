import { describe, expect, it } from "vitest";
import {
  BUILTIN_SLASH_COMMANDS,
  formatBytes,
  isLikelyInlineFileRef,
  parseFileReference,
  stripAnsi,
} from "../utils";
import { useAppStore } from "../../stores/useAppStore";

describe("ZeroG frontend utilities", () => {
  it("strips ANSI terminal escape codes cleanly for Ask Agent to Fix", () => {
    const raw = "\x1b[31merror[E0308]\x1b[0m: mismatched types in \x1b[1msrc/main.rs\x1b[0m";
    expect(stripAnsi(raw)).toBe("error[E0308]: mismatched types in src/main.rs");
  });

  it("formats rule file byte budgets accurately", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(24000)).toBe("23.4 KB");
  });

  it("exposes Antigravity slash commands catalog", () => {
    expect(BUILTIN_SLASH_COMMANDS.some((c) => c.cmd === "/plan")).toBe(true);
    expect(BUILTIN_SLASH_COMMANDS.some((c) => c.cmd === "/goal")).toBe(true);
  });

  it("parses file:// URLs with UTF-8 paths and #L line ranges", () => {
    const parsed = parseFileReference(
      "file:///home/developer/%E9%A1%B9%E7%9B%AE/ZeroG/src/app/App.tsx#L40-L76"
    );
    expect(parsed).toEqual({
      path: "/home/developer/项目/ZeroG/src/app/App.tsx",
      startLine: 40,
      endLine: 76,
    });

    const colonRef = parseFileReference("src-tauri/src/git/mod.rs:750-780");
    expect(colonRef).toEqual({
      path: "src-tauri/src/git/mod.rs",
      startLine: 750,
      endLine: 780,
    });

    expect(parseFileReference("https://antigravity.google/docs")).toBeNull();
  });

  it("distinguishes clickable inline file paths from flags, domains, and expressions", () => {
    expect(isLikelyInlineFileRef("src/components/thread/Composer.tsx")).toBe(true);
    expect(isLikelyInlineFileRef("acp_driver.rs:157")).toBe(true);
    expect(isLikelyInlineFileRef("Cargo.toml")).toBe(true);
    expect(isLikelyInlineFileRef("Dockerfile")).toBe(true);

    expect(isLikelyInlineFileRef("--output-format")).toBe(false);
    expect(isLikelyInlineFileRef("/plan")).toBe(false);
    expect(isLikelyInlineFileRef("accounts.google.com")).toBe(false);
    expect(isLikelyInlineFileRef("req.method_id")).toBe(false);
    expect(isLikelyInlineFileRef("1.5.20")).toBe(false);
    expect(isLikelyInlineFileRef("fn main() {}")).toBe(false);
  });

  it("defaults to light theme and supports collapsing/expanding both sidebars", () => {
    const initial = useAppStore.getState();
    expect(initial.theme).toBe("light");
    expect(initial.sidebarOpen).toBe(true);
    expect(initial.diffPaneOpen).toBe(true);

    initial.toggleSidebar(false);
    expect(useAppStore.getState().sidebarOpen).toBe(false);
    initial.toggleSidebar();
    expect(useAppStore.getState().sidebarOpen).toBe(true);

    initial.toggleDiffPane(false);
    expect(useAppStore.getState().diffPaneOpen).toBe(false);
    initial.toggleDiffPane(true);
    expect(useAppStore.getState().diffPaneOpen).toBe(true);
  });

  it("clamps resizable sidebar widths and preserves per-thread Composer drafts across view switches", () => {
    const store = useAppStore.getState();

    store.setSidebarWidth(120);
    expect(useAppStore.getState().sidebarWidth).toBe(210);
    store.setSidebarWidth(340);
    expect(useAppStore.getState().sidebarWidth).toBe(340);

    store.setDiffPaneWidth(980);
    expect(useAppStore.getState().diffPaneWidth).toBe(840);
    store.setDiffPaneWidth(520);
    expect(useAppStore.getState().diffPaneWidth).toBe(520);

    // Draft survives switching centerView (e.g. thread -> files -> thread)
    store.setComposerDraft("thread-alpha", {
      text: "重构 SSH 远程连接模块",
      attachments: [{ kind: "file", label: "mod.rs", path: "/repo/mod.rs" }],
    });
    store.setCenterView("files");
    store.setCenterView("thread");

    expect(useAppStore.getState().composerDraftsByThread["thread-alpha"]).toEqual({
      text: "重构 SSH 远程连接模块",
      attachments: [{ kind: "file", label: "mod.rs", path: "/repo/mod.rs" }],
    });

    store.clearComposerDraft("thread-alpha");
    expect(useAppStore.getState().composerDraftsByThread["thread-alpha"]).toBeUndefined();
  });
});
