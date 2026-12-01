import { describe, expect, it } from "vitest";
import {
  BUILTIN_SLASH_COMMANDS,
  formatBytes,
  isLikelyInlineFileRef,
  parseFileReference,
  stripAnsi,
} from "../utils";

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
});
