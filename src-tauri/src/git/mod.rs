use crate::platform::{find_executable, get_hydrated_path, normalize_path};
use crate::storage::models::{Project, WorktreeRecord};
use crate::storage::SqliteStore;
use anyhow::{Context, Result};
use globset::{Glob, GlobSetBuilder};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangedFileEntry {
    pub path: String,
    pub status: String, // "M" | "A" | "D" | "R" | "U"
    pub staged: bool,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitRepoStatus {
    pub is_git_repo: bool,
    pub current_branch: String,
    pub head_short: Option<String>,
    pub branches: Vec<String>,
    pub changed_files: Vec<ChangedFileEntry>,
    pub total_additions: u32,
    pub total_deletions: u32,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffLineDto {
    pub kind: String, // "context" | "add" | "del" | "hunk"
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileDiffDto {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub raw_patch: String,
    pub lines: Vec<DiffLineDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandoffResultDto {
    pub success: bool,
    pub target_cwd: String,
    pub env_type: String,
    pub worktree_id: Option<String>,
    pub branch_name: Option<String>,
    pub stashed_local: bool,
    pub conflicts: Vec<String>,
    pub message: String,
}

fn run_git(cwd: &Path, args: &[&str]) -> Result<std::process::Output> {
    let git_bin = find_executable("git").unwrap_or_else(|| PathBuf::from("git"));
    Command::new(git_bin)
        .args(args)
        .current_dir(cwd)
        .env("PATH", get_hydrated_path())
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .with_context(|| format!("Failed to execute git {:?} in {}", args, cwd.display()))
}

fn run_git_ok(cwd: &Path, args: &[&str]) -> Result<String> {
    let out = run_git(cwd, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        anyhow::bail!("git {} failed: {}", args.join(" "), err)
    }
}

/// Captures a lightweight Git tree hash representing the current working state (including unstaged index snapshot via plumbing if possible, fallback to HEAD).
pub fn capture_head_or_tree_snapshot(cwd: &Path) -> Result<String> {
    let head = run_git_ok(cwd, &["rev-parse", "HEAD"])?;
    Ok(head.trim().to_string())
}

pub fn detect_default_branch(cwd: &Path) -> Option<String> {
    run_git_ok(cwd, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn get_repo_status(cwd: &Path) -> Result<GitRepoStatus> {
    let is_inside = run_git_ok(cwd, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s.trim() == "true")
        .unwrap_or(false);
    if !is_inside {
        return Ok(GitRepoStatus {
            is_git_repo: false,
            current_branch: "non-git".to_string(),
            head_short: None,
            branches: vec![],
            changed_files: vec![],
            total_additions: 0,
            total_deletions: 0,
            ahead: 0,
            behind: 0,
        });
    }

    let current_branch = run_git_ok(cwd, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "HEAD".to_string());

    let head_short = run_git_ok(cwd, &["rev-parse", "--short=7", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut branches = Vec::new();
    if let Ok(branch_out) =
        run_git_ok(cwd, &["for-each-ref", "--format=%(refname:short)", "refs/heads/"])
    {
        for line in branch_out.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                branches.push(trimmed.to_string());
            }
        }
    }

    // Parse porcelain status + numstat for accurate line counts
    let mut numstat_map = std::collections::HashMap::<String, (u32, u32)>::new();
    for extra in [&["diff", "--numstat"][..], &["diff", "--cached", "--numstat"][..]] {
        if let Ok(ns) = run_git_ok(cwd, extra) {
            for line in ns.lines() {
                let parts: Vec<&str> = line.split('\t').collect();
                if parts.len() >= 3 {
                    let add = parts[0].parse::<u32>().unwrap_or(0);
                    let del = parts[1].parse::<u32>().unwrap_or(0);
                    let entry = numstat_map.entry(parts[2].to_string()).or_insert((0, 0));
                    entry.0 += add;
                    entry.1 += del;
                }
            }
        }
    }

    let mut changed_files = Vec::new();
    let mut total_additions = 0u32;
    let mut total_deletions = 0u32;

    if let Ok(porcelain) = run_git_ok(cwd, &["status", "--porcelain=v1", "-uall"]) {
        for line in porcelain.lines() {
            if line.len() < 4 {
                continue;
            }
            let xy = &line[..2];
            let raw_path = line[3..].trim();
            let path = if let Some(idx) = raw_path.find(" -> ") {
                raw_path[idx + 4..].to_string()
            } else {
                raw_path.trim_matches('"').to_string()
            };

            let x = xy.chars().next().unwrap_or(' ');
            let y = xy.chars().nth(1).unwrap_or(' ');
            let staged = x != ' ' && x != '?';
            let status = if xy == "??" {
                "U"
            } else if x == 'A' || y == 'A' {
                "A"
            } else if x == 'D' || y == 'D' {
                "D"
            } else if x == 'R' || y == 'R' {
                "R"
            } else {
                "M"
            }
            .to_string();

            let (mut add, del) = numstat_map.get(&path).copied().unwrap_or((0, 0));
            if status == "U" && add == 0 {
                if let Ok(txt) = std::fs::read_to_string(cwd.join(&path)) {
                    add = txt.lines().count() as u32;
                }
            }
            total_additions += add;
            total_deletions += del;

            changed_files.push(ChangedFileEntry {
                path,
                status,
                staged,
                additions: add,
                deletions: del,
            });
        }
    }

    Ok(GitRepoStatus {
        is_git_repo: true,
        current_branch,
        head_short,
        branches,
        changed_files,
        total_additions,
        total_deletions,
        ahead: 0,
        behind: 0,
    })
}

/// Computes unified & structured line-level diffs across 4 modes:
/// - `"unstaged"` (working tree + untracked files)
/// - `"staged"` (`git diff --cached`)
/// - `"vs_base"` (`git diff <base_branch>`)
/// - `"last_turn"` (`git diff <pre_turn_tree>` if available, fallback to HEAD)
pub fn compute_diffs(
    cwd: &Path,
    mode: &str,
    base_branch: Option<&str>,
    turn_base_ref: Option<&str>,
    filter_file: Option<&str>,
) -> Result<Vec<FileDiffDto>> {
    let mut args: Vec<String> = vec!["diff".to_string(), "--unified=4".to_string()];
    match mode {
        "staged" => {
            args.push("--cached".to_string());
        }
        "vs_base" => {
            let base = base_branch.filter(|b| !b.is_empty()).unwrap_or("HEAD");
            args.push(base.to_string());
        }
        "last_turn" => {
            let base = turn_base_ref.filter(|r| !r.is_empty()).unwrap_or("HEAD");
            args.push(base.to_string());
        }
        _ => {} // unstaged
    }

    if let Some(fp) = filter_file.filter(|f| !f.is_empty()) {
        args.push("--".to_string());
        args.push(fp.to_string());
    }

    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let patch_text = run_git_ok(cwd, &arg_refs).unwrap_or_default();
    let mut files = parse_unified_diff(&patch_text);

    // Include untracked files in unstaged / vs_base modes so new files created by Agent are visible!
    if mode == "unstaged" || mode == "vs_base" || mode == "last_turn" {
        if let Ok(untracked_out) =
            run_git_ok(cwd, &["ls-files", "--others", "--exclude-standard"])
        {
            for rel in untracked_out.lines() {
                let rel = rel.trim();
                if rel.is_empty() {
                    continue;
                }
                if let Some(fp) = filter_file.filter(|f| !f.is_empty()) {
                    if fp != rel {
                        continue;
                    }
                }
                if files.iter().any(|f| f.path == rel) {
                    continue;
                }
                let full_p = cwd.join(rel);
                if let Ok(content) = std::fs::read_to_string(&full_p) {
                    let mut lines = Vec::new();
                    let total = content.lines().count() as u32;
                    lines.push(DiffLineDto {
                        kind: "hunk".to_string(),
                        old_line: None,
                        new_line: None,
                        content: format!("@@ -0,0 +1,{total} @@ (New untracked file)"),
                    });
                    let mut raw_patch = format!("--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{total} @@\n");
                    for (idx, l) in content.lines().take(1500).enumerate() {
                        lines.push(DiffLineDto {
                            kind: "add".to_string(),
                            old_line: None,
                            new_line: Some((idx + 1) as u32),
                            content: l.to_string(),
                        });
                        raw_patch.push('+');
                        raw_patch.push_str(l);
                        raw_patch.push('\n');
                    }
                    files.push(FileDiffDto {
                        path: rel.to_string(),
                        old_path: None,
                        status: "A".to_string(),
                        additions: total,
                        deletions: 0,
                        raw_patch,
                        lines,
                    });
                }
            }
        }
    }

    Ok(files)
}

pub fn parse_unified_diff(patch: &str) -> Vec<FileDiffDto> {
    let mut results = Vec::new();
    let mut cur_file: Option<FileDiffDto> = None;
    let mut old_ln: u32 = 0;
    let mut new_ln: u32 = 0;

    for line in patch.lines() {
        if line.starts_with("diff --git ") {
            if let Some(done) = cur_file.take() {
                results.push(done);
            }
            // Extract b/<path>
            let path = line
                .split(" b/")
                .nth(1)
                .unwrap_or("unknown")
                .trim_matches('"')
                .to_string();
            cur_file = Some(FileDiffDto {
                path,
                old_path: None,
                status: "M".to_string(),
                additions: 0,
                deletions: 0,
                raw_patch: format!("{line}\n"),
                lines: Vec::new(),
            });
            continue;
        }

        let Some(ref mut f) = cur_file else {
            continue;
        };
        f.raw_patch.push_str(line);
        f.raw_patch.push('\n');

        if line.starts_with("new file mode") {
            f.status = "A".to_string();
        } else if line.starts_with("deleted file mode") {
            f.status = "D".to_string();
        } else if let Some(from) = line.strip_prefix("rename from ") {
            f.status = "R".to_string();
            f.old_path = Some(from.trim().to_string());
        } else if line.starts_with("--- ") || line.starts_with("+++ ") || line.starts_with("index ")
        {
            continue;
        } else if line.starts_with("@@ ") {
            // Parse @@ -old_start,old_count +new_start,new_count @@
            let header_part = line.split("@@").nth(1).unwrap_or("").trim();
            for token in header_part.split_whitespace() {
                if let Some(o) = token.strip_prefix('-') {
                    old_ln = o
                        .split(',')
                        .next()
                        .and_then(|n| n.parse().ok())
                        .unwrap_or(1);
                } else if let Some(n) = token.strip_prefix('+') {
                    new_ln = n
                        .split(',')
                        .next()
                        .and_then(|x| x.parse().ok())
                        .unwrap_or(1);
                }
            }
            f.lines.push(DiffLineDto {
                kind: "hunk".to_string(),
                old_line: None,
                new_line: None,
                content: line.to_string(),
            });
        } else if let Some(added) = line.strip_prefix('+') {
            f.additions += 1;
            f.lines.push(DiffLineDto {
                kind: "add".to_string(),
                old_line: None,
                new_line: Some(new_ln),
                content: added.to_string(),
            });
            new_ln += 1;
        } else if let Some(removed) = line.strip_prefix('-') {
            f.deletions += 1;
            f.lines.push(DiffLineDto {
                kind: "del".to_string(),
                old_line: Some(old_ln),
                new_line: None,
                content: removed.to_string(),
            });
            old_ln += 1;
        } else if let Some(ctx) = line.strip_prefix(' ') {
            f.lines.push(DiffLineDto {
                kind: "context".to_string(),
                old_line: Some(old_ln),
                new_line: Some(new_ln),
                content: ctx.to_string(),
            });
            old_ln += 1;
            new_ln += 1;
        }
    }

    if let Some(done) = cur_file {
        results.push(done);
    }
    results
}

pub fn stage_files(cwd: &Path, paths: &[String]) -> Result<()> {
    if paths.is_empty() {
        run_git_ok(cwd, &["add", "-A"])?;
    } else {
        let mut args = vec!["add", "--"];
        for p in paths {
            args.push(p.as_str());
        }
        run_git_ok(cwd, &args)?;
    }
    Ok(())
}

pub fn unstage_files(cwd: &Path, paths: &[String]) -> Result<()> {
    if paths.is_empty() {
        run_git_ok(cwd, &["reset", "HEAD"])?;
    } else {
        let mut args = vec!["reset", "HEAD", "--"];
        for p in paths {
            args.push(p.as_str());
        }
        run_git_ok(cwd, &args)?;
    }
    Ok(())
}

pub fn revert_files(cwd: &Path, paths: &[String]) -> Result<()> {
    for p in paths {
        let full = cwd.join(p);
        // Check if file is tracked
        let tracked = run_git(cwd, &["ls-files", "--error-unmatch", "--", p])
            .map(|o| o.status.success())
            .unwrap_or(false);
        if tracked {
            let _ = run_git_ok(cwd, &["checkout", "HEAD", "--", p]);
        } else if full.is_file() {
            std::fs::remove_file(full)?;
        } else if full.is_dir() {
            std::fs::remove_dir_all(full)?;
        }
    }
    Ok(())
}

pub fn read_workspace_file(cwd: &Path, rel_path: &str) -> Result<String> {
    let target = cwd.join(rel_path);
    let canon_cwd = crate::platform::canonicalize_safe(cwd);
    let canon_target = crate::platform::canonicalize_safe(&target);
    if !canon_target.starts_with(&canon_cwd) {
        anyhow::bail!("拒绝越界读取工作区外文件: {rel_path}");
    }
    Ok(std::fs::read_to_string(canon_target)?)
}

pub fn write_workspace_file(cwd: &Path, rel_path: &str, content: &str) -> Result<()> {
    if rel_path.contains("..") {
        anyhow::bail!("非法相对路径: {rel_path}");
    }
    let target = cwd.join(rel_path);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let canon_cwd = crate::platform::canonicalize_safe(cwd);
    let canon_parent = crate::platform::canonicalize_safe(target.parent().unwrap_or(cwd));
    if !canon_parent.starts_with(&canon_cwd) {
        anyhow::bail!("拒绝越界写入工作区外路径: {rel_path}");
    }
    std::fs::write(&target, content)?;
    Ok(())
}

pub fn commit_changes(cwd: &Path, message: &str, stage_all_if_empty: bool) -> Result<String> {
    if message.trim().is_empty() {
        anyhow::bail!("Commit message 不能为空");
    }
    let staged_check = run_git_ok(cwd, &["diff", "--cached", "--name-only"])?;
    if staged_check.trim().is_empty() && stage_all_if_empty {
        run_git_ok(cwd, &["add", "-A"])?;
    }
    run_git_ok(cwd, &["commit", "-m", message.trim()])
}

pub fn push_current_branch(cwd: &Path) -> Result<String> {
    run_git_ok(cwd, &["push", "-u", "origin", "HEAD"])
}

pub fn create_pull_request(cwd: &Path, title: &str, body: &str) -> Result<String> {
    let gh = find_executable("gh")
        .ok_or_else(|| anyhow::anyhow!("未检测到 GitHub CLI (`gh`)，请先安装并执行 `gh auth login`"))?;
    let out = Command::new(gh)
        .args(["pr", "create", "--title", title, "--body", body])
        .current_dir(cwd)
        .env("PATH", get_hydrated_path())
        .output()?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim())
    }
}

/// Fast `.gitignore`-aware file listing for `@` mention autocomplete in Composer.
pub fn list_workspace_files(cwd: &Path, query: Option<&str>, limit: usize) -> Vec<String> {
    let q_lower = query.unwrap_or("").trim().to_lowercase();
    let mut results = Vec::new();
    let walker = WalkBuilder::new(cwd)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .max_depth(Some(8))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            name != ".git" && name != "node_modules" && name != "target" && name != "dist"
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(cwd) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if q_lower.is_empty() || rel_str.to_lowercase().contains(&q_lower) {
            results.push(rel_str);
            if results.len() >= limit {
                break;
            }
        }
    }
    results
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoTreeEntryDto {
    pub name: String,
    pub rel_path: String,
    pub kind: String, // "dir" | "file"
    pub size_bytes: u64,
    pub git_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoFileDetailDto {
    pub rel_path: String,
    pub abs_path: String,
    pub size_bytes: u64,
    pub line_count: usize,
    pub is_binary: bool,
    pub is_truncated: bool,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileCommitEntryDto {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub timestamp_ms: i64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReferencedFileSnapshotDto {
    pub rel_path: String,
    pub abs_path: String,
    pub exists: bool,
    pub in_workspace: bool,
    pub size_bytes: u64,
    pub line_count: usize,
    pub is_binary: bool,
    pub is_truncated: bool,
    pub content: String,
    pub working_diff: Option<FileDiffDto>,
    pub commits: Vec<FileCommitEntryDto>,
}

pub fn list_repo_dir_entries(
    cwd: &Path,
    rel_dir: Option<&str>,
    show_hidden: bool,
) -> Result<Vec<RepoTreeEntryDto>> {
    let clean_rel = rel_dir
        .unwrap_or("")
        .trim()
        .trim_start_matches('/')
        .trim_start_matches('\\');
    if clean_rel.contains("..") {
        anyhow::bail!("非法目录路径: {clean_rel}");
    }
    let target_dir = if clean_rel.is_empty() {
        cwd.to_path_buf()
    } else {
        cwd.join(clean_rel)
    };
    let canon_cwd = crate::platform::canonicalize_safe(cwd);
    let canon_dir = crate::platform::canonicalize_safe(&target_dir);
    if !canon_dir.starts_with(&canon_cwd) {
        anyhow::bail!("拒绝访问工作区外部目录");
    }

    let git_st = get_repo_status(cwd).ok();
    let mut file_status_map = std::collections::HashMap::<String, String>::new();
    let mut dirty_dirs = std::collections::HashSet::<String>::new();

    if let Some(st) = git_st {
        for cf in st.changed_files {
            let norm = cf.path.replace('\\', "/");
            file_status_map.insert(norm.clone(), cf.status);
            let mut cur = Path::new(&norm).parent();
            while let Some(p) = cur {
                let s = p.to_string_lossy().replace('\\', "/");
                if s.is_empty() {
                    break;
                }
                dirty_dirs.insert(s);
                cur = p.parent();
            }
        }
    }

    let mut entries = Vec::new();
    let rd = std::fs::read_dir(&canon_dir)
        .with_context(|| format!("读取目录失败: {}", canon_dir.display()))?;

    for item in rd.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if name == ".git" {
            continue;
        }
        if !show_hidden
            && name.starts_with('.')
            && name != ".agents"
            && name != ".worktreeinclude"
            && name != ".gitignore"
        {
            continue;
        }
        let Ok(meta) = item.metadata() else {
            continue;
        };
        let is_dir = meta.is_dir();
        let rel_path = if clean_rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", clean_rel.trim_end_matches('/'), name)
        };

        let git_status = if is_dir {
            if dirty_dirs.contains(&rel_path) {
                Some("M".to_string())
            } else {
                None
            }
        } else {
            file_status_map.get(&rel_path).cloned()
        };

        entries.push(RepoTreeEntryDto {
            name,
            rel_path,
            kind: if is_dir {
                "dir".to_string()
            } else {
                "file".to_string()
            },
            size_bytes: if is_dir { 0 } else { meta.len() },
            git_status,
        });
    }

    entries.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
        ("dir", "file") => std::cmp::Ordering::Less,
        ("file", "dir") => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(entries)
}

pub fn read_repo_file_detail(cwd: &Path, rel_path: &str) -> Result<RepoFileDetailDto> {
    let clean_rel = rel_path.trim().trim_start_matches('/').trim_start_matches('\\');
    if clean_rel.is_empty() || clean_rel.contains("..") {
        anyhow::bail!("非法文件路径: {rel_path}");
    }
    let target = cwd.join(clean_rel);
    let canon_cwd = crate::platform::canonicalize_safe(cwd);
    let canon_target = crate::platform::canonicalize_safe(&target);
    if !canon_target.starts_with(&canon_cwd) {
        anyhow::bail!("拒绝越界读取工作区外文件: {rel_path}");
    }

    let meta = std::fs::metadata(&canon_target)
        .with_context(|| format!("无法读取文件元数据: {clean_rel}"))?;
    if meta.is_dir() {
        anyhow::bail!("目标路径是目录而非文件: {clean_rel}");
    }

    let size_bytes = meta.len();
    const MAX_PREVIEW_BYTES: usize = 1_048_576; // 1 MB

    let raw_bytes = std::fs::read(&canon_target)?;
    let sample_len = raw_bytes.len().min(8192);
    let is_binary = raw_bytes[..sample_len].contains(&0);

    if is_binary {
        return Ok(RepoFileDetailDto {
            rel_path: clean_rel.to_string(),
            abs_path: normalize_path(&canon_target),
            size_bytes,
            line_count: 0,
            is_binary: true,
            is_truncated: false,
            content: String::new(),
        });
    }

    let is_truncated = raw_bytes.len() > MAX_PREVIEW_BYTES;
    let slice = if is_truncated {
        &raw_bytes[..MAX_PREVIEW_BYTES]
    } else {
        &raw_bytes[..]
    };
    let content = String::from_utf8_lossy(slice).to_string();
    let line_count = content.lines().count();

    Ok(RepoFileDetailDto {
        rel_path: clean_rel.to_string(),
        abs_path: normalize_path(&canon_target),
        size_bytes,
        line_count,
        is_binary: false,
        is_truncated,
        content,
    })
}

/// Inspects a file referenced inside an Agent message (supports workspace relative paths,
/// bare filenames resolved via `.gitignore`-aware search, workspace absolute paths, and
/// `~/.gemini` artifacts), returning both file content AND git working diff + commit history.
pub fn inspect_referenced_file(cwd: &Path, raw_target: &str) -> Result<ReferencedFileSnapshotDto> {
    let trimmed = raw_target
        .trim()
        .trim_matches('`')
        .trim_matches('"')
        .trim_matches('\'');
    let without_scheme = trimmed.strip_prefix("file://").unwrap_or(trimmed);
    if without_scheme.is_empty() {
        anyhow::bail!("文件路径为空");
    }

    let canon_cwd = crate::platform::canonicalize_safe(cwd);
    let gemini_home = crate::platform::canonicalize_safe(&crate::config::gemini_home_dir());

    let mut in_workspace = true;
    let resolved_rel: String;
    let resolved_abs: PathBuf;

    let candidate_path = Path::new(without_scheme);
    if candidate_path.is_absolute() {
        let canon_target = crate::platform::canonicalize_safe(candidate_path);
        if let Ok(rel) = canon_target.strip_prefix(&canon_cwd) {
            resolved_rel = rel.to_string_lossy().replace('\\', "/");
            resolved_abs = canon_target;
        } else if canon_target.starts_with(&gemini_home) {
            in_workspace = false;
            resolved_rel = canon_target
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| without_scheme.to_string());
            resolved_abs = canon_target;
        } else {
            anyhow::bail!("拒绝访问工作区与 Antigravity 目录之外的文件: {without_scheme}");
        }
    } else {
        let mut clean_rel = without_scheme
            .trim_start_matches("./")
            .trim_start_matches('/')
            .trim_start_matches('\\')
            .replace('\\', "/");
        if clean_rel.is_empty() || clean_rel.contains("..") {
            anyhow::bail!("非法相对文件路径: {without_scheme}");
        }

        let mut candidate_abs = cwd.join(&clean_rel);
        // If bare filename doesn't exist at root, try exact basename lookup in workspace
        if !candidate_abs.exists() && !clean_rel.contains('/') {
            let matches = list_workspace_files(cwd, Some(&clean_rel), 25);
            if let Some(found) = matches
                .into_iter()
                .find(|m| m == &clean_rel || m.ends_with(&format!("/{clean_rel}")))
            {
                clean_rel = found.clone();
                candidate_abs = cwd.join(&clean_rel);
            }
        }

        let canon_target = crate::platform::canonicalize_safe(&candidate_abs);
        if candidate_abs.exists() && !canon_target.starts_with(&canon_cwd) {
            anyhow::bail!("拒绝越界读取工作区外文件: {clean_rel}");
        }
        resolved_rel = clean_rel;
        resolved_abs = if candidate_abs.exists() {
            canon_target
        } else {
            candidate_abs
        };
    }

    let mut exists = false;
    let mut size_bytes = 0u64;
    let mut line_count = 0usize;
    let mut is_binary = false;
    let mut is_truncated = false;
    let mut content = String::new();

    if let Ok(meta) = std::fs::metadata(&resolved_abs) {
        if meta.is_dir() {
            anyhow::bail!("目标路径是目录而非文件: {resolved_rel}");
        }
        exists = true;
        size_bytes = meta.len();
        const MAX_PREVIEW_BYTES: usize = 1_048_576;
        let raw_bytes = std::fs::read(&resolved_abs)?;
        let sample_len = raw_bytes.len().min(8192);
        is_binary = raw_bytes[..sample_len].contains(&0);
        if !is_binary {
            is_truncated = raw_bytes.len() > MAX_PREVIEW_BYTES;
            let slice = if is_truncated {
                &raw_bytes[..MAX_PREVIEW_BYTES]
            } else {
                &raw_bytes[..]
            };
            content = String::from_utf8_lossy(slice).to_string();
            line_count = content.lines().count();
        }
    }

    let mut working_diff = None;
    let mut commits = Vec::new();

    if in_workspace && cwd.is_dir() {
        working_diff = compute_diffs(cwd, "vs_base", Some("HEAD"), None, Some(&resolved_rel))
            .or_else(|_| compute_diffs(cwd, "unstaged", None, None, Some(&resolved_rel)))
            .ok()
            .and_then(|mut v| v.pop());

        if let Ok(log_out) = run_git_ok(
            cwd,
            &[
                "log",
                "-n",
                "25",
                "--follow",
                "--pretty=format:%H\x1f%h\x1f%an\x1f%at\x1f%s",
                "--",
                &resolved_rel,
            ],
        ) {
            for line in log_out.lines() {
                let parts: Vec<&str> = line.splitn(5, '\x1f').collect();
                if parts.len() == 5 {
                    let secs: i64 = parts[3].trim().parse().unwrap_or(0);
                    commits.push(FileCommitEntryDto {
                        sha: parts[0].to_string(),
                        short_sha: parts[1].to_string(),
                        author: parts[2].to_string(),
                        timestamp_ms: secs * 1000,
                        summary: parts[4].to_string(),
                    });
                }
            }
        }
    }

    if !exists && working_diff.is_none() && commits.is_empty() {
        anyhow::bail!("未找到引用文件或对应变更记录: {resolved_rel}");
    }

    Ok(ReferencedFileSnapshotDto {
        rel_path: resolved_rel,
        abs_path: normalize_path(&resolved_abs),
        exists,
        in_workspace,
        size_bytes,
        line_count,
        is_binary,
        is_truncated,
        content,
        working_diff,
        commits,
    })
}

/// Returns the unified diff of a single file in a specific historical Git commit.
pub fn get_file_commit_diff(
    cwd: &Path,
    rel_path: &str,
    commit_sha: &str,
) -> Result<Option<FileDiffDto>> {
    let clean_rel = rel_path.trim().trim_start_matches('/').trim_start_matches('\\');
    if clean_rel.is_empty() || clean_rel.contains("..") {
        anyhow::bail!("非法文件路径: {rel_path}");
    }
    let sha = commit_sha.trim();
    if sha.len() < 4 || sha.len() > 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        anyhow::bail!("非法 Commit SHA: {commit_sha}");
    }
    let patch = run_git_ok(
        cwd,
        &["show", "--format=", "--unified=3", sha, "--", clean_rel],
    )?;
    Ok(parse_unified_diff(&patch).into_iter().next())
}

// ---------------- Worktree Engine & Handoff ----------------

fn slugify(input: &str) -> String {
    let s: String = input
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let collapsed = s
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if collapsed.is_empty() {
        "task".to_string()
    } else {
        collapsed.chars().take(28).collect()
    }
}

pub fn create_managed_worktree(
    store: &SqliteStore,
    worktrees_base_dir: &Path,
    project: &Project,
    slug_hint: &str,
    base_ref: Option<&str>,
) -> Result<WorktreeRecord> {
    let repo_root = Path::new(&project.root_path);
    let mut hasher = Sha256::new();
    hasher.update(project.root_path.as_bytes());
    let repo_hash = &hex::encode(hasher.finalize())[..6];

    let proj_slug = slugify(&project.name);
    let task_slug = slugify(slug_hint);
    let short_uid = &SqliteStore::new_id()[..6];

    let wt_dir = worktrees_base_dir
        .join(format!("{proj_slug}-{repo_hash}"))
        .join(format!("{task_slug}-{short_uid}"));
    if let Some(parent) = wt_dir.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let resolved_base = base_ref
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .or_else(|| project.default_branch.clone())
        .or_else(|| detect_default_branch(repo_root))
        .unwrap_or_else(|| "HEAD".to_string());

    let branch_name = format!("zerog/{task_slug}-{short_uid}");
    let wt_path_str = normalize_path(&wt_dir);

    run_git_ok(
        repo_root,
        &[
            "worktree",
            "add",
            "-b",
            &branch_name,
            &wt_path_str,
            &resolved_base,
        ],
    )?;

    // Mirror `.worktreeinclude` ignored files if present
    apply_worktreeinclude(repo_root, &wt_dir);

    // Run project setup script asynchronously or synchronously if short
    if let Some(script) = project
        .worktree_setup_script
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let wt_clone = wt_dir.clone();
        let script_owned = script.to_string();
        std::thread::spawn(move || {
            let sh = crate::platform::default_shell();
            #[cfg(target_os = "windows")]
            let _ = Command::new(sh)
                .args(["-Command", &script_owned])
                .current_dir(&wt_clone)
                .env("PATH", get_hydrated_path())
                .output();
            #[cfg(not(target_os = "windows"))]
            let _ = Command::new(sh)
                .args(["-c", &script_owned])
                .current_dir(&wt_clone)
                .env("PATH", get_hydrated_path())
                .output();
        });
    }

    let now = SqliteStore::now_ms();
    let rec = WorktreeRecord {
        id: SqliteStore::new_id(),
        project_id: project.id.clone(),
        branch_name,
        base_ref: resolved_base,
        worktree_path: wt_path_str,
        status: "active".to_string(),
        disk_bytes: None,
        created_at: now,
        last_used_at: now,
    };
    store.insert_worktree(&rec)?;
    Ok(rec)
}

fn apply_worktreeinclude(repo_root: &Path, wt_dir: &Path) {
    let include_file = repo_root.join(".worktreeinclude");
    if !include_file.is_file() {
        return;
    }
    let Ok(raw) = std::fs::read_to_string(&include_file) else {
        return;
    };
    let mut builder = GlobSetBuilder::new();
    let mut count = 0usize;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Ok(glob) = Glob::new(trimmed) {
            builder.add(glob);
            count += 1;
        }
    }
    if count == 0 {
        return;
    }
    let Ok(globset) = builder.build() else {
        return;
    };

    let walker = WalkBuilder::new(repo_root)
        .hidden(false)
        .git_ignore(false)
        .max_depth(Some(5))
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            n != ".git" && n != "node_modules" && n != "target"
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(repo_root) else {
            continue;
        };
        if globset.is_match(rel) {
            let dest = wt_dir.join(rel);
            if !dest.exists() {
                if let Some(p) = dest.parent() {
                    let _ = std::fs::create_dir_all(p);
                }
                let _ = std::fs::copy(entry.path(), &dest);
            }
        }
    }
}

/// Handoff between Local <-> Worktree.
pub fn handoff_thread_environment(
    store: &SqliteStore,
    worktrees_base_dir: &Path,
    thread_id: &str,
    target_env: &str, // "local" | "worktree"
    auto_stash_dirty_local: bool,
) -> Result<HandoffResultDto> {
    let thread = store
        .get_thread(thread_id)?
        .ok_or_else(|| anyhow::anyhow!("线程不存在"))?;
    let project = store
        .get_project(&thread.project_id)?
        .ok_or_else(|| anyhow::anyhow!("项目不存在"))?;
    let local_root = PathBuf::from(&project.root_path);

    if target_env == "local" && thread.env_type == "worktree" {
        let wt_root = PathBuf::from(&thread.cwd);
        let mut stashed = false;
        let local_porcelain = run_git_ok(&local_root, &["status", "--porcelain=v1"])?;
        if !local_porcelain.trim().is_empty() {
            if auto_stash_dirty_local {
                run_git_ok(
                    &local_root,
                    &["stash", "push", "-u", "-m", "zerog-handoff-auto-backup"],
                )?;
                stashed = true;
            } else {
                anyhow::bail!("本地主检出目录存在未提交修改，请勾选自动 Stash 备份或先提交本地修改");
            }
        }

        // Stage untracked inside worktree index temporarily with --intent-to-add to capture full patch
        let _ = run_git(&wt_root, &["add", "-N", "."]);
        let base_ref = thread
            .worktree_id
            .as_deref()
            .and_then(|id| store.get_worktree(id).ok().flatten())
            .map(|w| w.base_ref)
            .unwrap_or_else(|| "HEAD".to_string());

        let patch = run_git_ok(&wt_root, &["diff", "--binary", &base_ref])?;
        let mut conflicts = Vec::new();
        if !patch.trim().is_empty() {
            let patch_file = worktrees_base_dir.join(format!("handoff-{thread_id}.patch"));
            if let Some(p) = patch_file.parent() {
                std::fs::create_dir_all(p)?;
            }
            std::fs::write(&patch_file, &patch)?;
            let apply_out = run_git(
                &local_root,
                &["apply", "--3way", &normalize_path(&patch_file)],
            )?;
            let _ = std::fs::remove_file(&patch_file);
            if !apply_out.status.success() {
                let stderr = String::from_utf8_lossy(&apply_out.stderr).to_string();
                conflicts.push(stderr);
            }
        }

        let updated = store.update_thread_env_binding(thread_id, "local", &project.root_path, None)?;
        return Ok(HandoffResultDto {
            success: conflicts.is_empty(),
            target_cwd: updated.cwd,
            env_type: "local".to_string(),
            worktree_id: None,
            branch_name: None,
            stashed_local: stashed,
            conflicts,
            message: "已将 Worktree 改动应用至本地主工作区".to_string(),
        });
    }

    if target_env == "worktree" && thread.env_type == "local" {
        // Capture current dirty state in Local, create Worktree, apply dirty changes into Worktree, clean Local
        let _ = run_git(&local_root, &["add", "-N", "."]);
        let patch = run_git_ok(&local_root, &["diff", "--binary", "HEAD"])?;
        let _ = run_git(&local_root, &["reset"]);

        let wt = create_managed_worktree(
            store,
            worktrees_base_dir,
            &project,
            &thread.title,
            None,
        )?;
        let wt_path = PathBuf::from(&wt.worktree_path);

        if !patch.trim().is_empty() {
            let patch_file = worktrees_base_dir.join(format!("move-wt-{thread_id}.patch"));
            std::fs::write(&patch_file, &patch)?;
            let _ = run_git(
                &wt_path,
                &["apply", "--3way", &normalize_path(&patch_file)],
            );
            let _ = std::fs::remove_file(&patch_file);
            // Clean migrated changes from local checkout so local stays clean
            let _ = run_git(&local_root, &["checkout", "--", "."]);
            let _ = run_git(&local_root, &["clean", "-fd"]);
        }

        let updated = store.update_thread_env_binding(
            thread_id,
            "worktree",
            &wt.worktree_path,
            Some(&wt.id),
        )?;
        return Ok(HandoffResultDto {
            success: true,
            target_cwd: updated.cwd,
            env_type: "worktree".to_string(),
            worktree_id: Some(wt.id),
            branch_name: Some(wt.branch_name),
            stashed_local: false,
            conflicts: vec![],
            message: "已将当前线程及未提交改动无缝迁移至独立 Git Worktree".to_string(),
        });
    }

    Ok(HandoffResultDto {
        success: true,
        target_cwd: thread.cwd,
        env_type: thread.env_type,
        worktree_id: thread.worktree_id,
        branch_name: thread.worktree_branch,
        stashed_local: false,
        conflicts: vec![],
        message: "当前线程已处于目标环境".to_string(),
    })
}

pub fn remove_managed_worktree(store: &SqliteStore, wt_id: &str, force: bool) -> Result<()> {
    let Some(wt) = store.get_worktree(wt_id)? else {
        return Ok(());
    };
    if let Some(proj) = store.get_project(&wt.project_id)? {
        let repo_root = Path::new(&proj.root_path);
        let mut args = vec!["worktree", "remove"];
        if force {
            args.push("--force");
        }
        args.push(&wt.worktree_path);
        let _ = run_git(repo_root, &args);
        let _ = run_git(repo_root, &["worktree", "prune"]);
    }
    if Path::new(&wt.worktree_path).exists() && force {
        let _ = std::fs::remove_dir_all(&wt.worktree_path);
    }
    store.update_worktree_status(wt_id, "cleaned")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_unified_diff_line_numbers() {
        let sample = "\
diff --git a/src/lib.rs b/src/lib.rs
index 1111111..2222222 100644
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -10,3 +10,4 @@ fn demo() {
 let a = 1;
-let b = 2;
+let b = 20;
+let c = 30;
 }
";
        let parsed = parse_unified_diff(sample);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].path, "src/lib.rs");
        assert_eq!(parsed[0].additions, 2);
        assert_eq!(parsed[0].deletions, 1);
    }

    #[test]
    fn test_repo_dir_entries_and_file_detail() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("README.md"), "# Hello ZeroG\nLine 2\n").unwrap();
        std::fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(dir.path().join("bin.dat"), [0u8, 159, 146, 150]).unwrap();

        let root_entries = list_repo_dir_entries(dir.path(), None, false).unwrap();
        assert_eq!(root_entries[0].kind, "dir");
        assert_eq!(root_entries[0].name, "src");

        let detail = read_repo_file_detail(dir.path(), "README.md").unwrap();
        assert!(!detail.is_binary);
        assert_eq!(detail.line_count, 2);

        let bin_detail = read_repo_file_detail(dir.path(), "bin.dat").unwrap();
        assert!(bin_detail.is_binary);

        // Path traversal must be rejected
        assert!(read_repo_file_detail(dir.path(), "../outside.txt").is_err());
    }

    #[test]
    fn test_inspect_referenced_file_and_commit_history() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path();
        let git_ok = |args: &[&str]| {
            let st = Command::new("git")
                .args(args)
                .current_dir(repo)
                .env("GIT_AUTHOR_NAME", "ZeroG")
                .env("GIT_AUTHOR_EMAIL", "test@zerog.dev")
                .env("GIT_COMMITTER_NAME", "ZeroG")
                .env("GIT_COMMITTER_EMAIL", "test@zerog.dev")
                .status()
                .unwrap();
            assert!(st.success());
        };
        git_ok(&["init", "-b", "main"]);
        std::fs::create_dir_all(repo.join("src/nested")).unwrap();
        std::fs::write(repo.join("src/nested/widget.ts"), "export const x = 1;\n").unwrap();
        git_ok(&["add", "."]);
        git_ok(&["commit", "-m", "feat: add widget"]);

        // Modify working tree without committing
        std::fs::write(
            repo.join("src/nested/widget.ts"),
            "export const x = 2;\nexport const y = 3;\n",
        )
        .unwrap();

        // Inspect by bare filename ("widget.ts" -> resolves to "src/nested/widget.ts"!)
        let snap = inspect_referenced_file(repo, "widget.ts").unwrap();
        assert_eq!(snap.rel_path, "src/nested/widget.ts");
        assert!(snap.exists);
        assert_eq!(snap.line_count, 2);
        assert!(snap.working_diff.is_some());
        assert_eq!(snap.commits.len(), 1);
        assert_eq!(snap.commits[0].summary, "feat: add widget");

        // Inspect historical commit diff
        let hist_diff =
            get_file_commit_diff(repo, &snap.rel_path, &snap.commits[0].sha).unwrap();
        assert!(hist_diff.is_some());
        assert_eq!(hist_diff.unwrap().additions, 1);
    }
}
