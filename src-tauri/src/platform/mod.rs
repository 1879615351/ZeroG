use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

static HYDRATED_PATH: OnceLock<String> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorInfo {
    pub id: String,
    pub name: String,
    pub binary: String,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliEnvironmentStatus {
    pub agy_found: bool,
    pub agy_path: Option<String>,
    pub agy_version: Option<String>,
    pub git_found: bool,
    pub git_version: Option<String>,
    pub gh_found: bool,
    pub gh_version: Option<String>,
    pub os: String,
    pub arch: String,
    pub sandbox_backend: String,
    pub wsl_available: bool,
    pub wsl_distros: Vec<String>,
    pub editors: Vec<EditorInfo>,
    pub hydrated_path: String,
}

/// Normalize paths across macOS/Linux/Windows (strips Windows `\\?\` extended-length prefix).
pub fn normalize_path(path: &Path) -> String {
    let raw = path.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        if let Some(stripped) = raw.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    raw
}

pub fn canonicalize_safe(path: &Path) -> PathBuf {
    match std::fs::canonicalize(path) {
        Ok(p) => {
            #[cfg(target_os = "windows")]
            {
                let s = p.to_string_lossy();
                if let Some(stripped) = s.strip_prefix(r"\\?\") {
                    return PathBuf::from(stripped);
                }
            }
            p
        }
        Err(_) => path.to_path_buf(),
    }
}

/// Build an augmented PATH so GUI-launched Tauri processes on macOS/Linux/Windows
/// reliably find `~/.local/bin/agy`, `~/.cargo/bin`, Homebrew, fnm/nvm, etc.
pub fn get_hydrated_path() -> String {
    HYDRATED_PATH
        .get_or_init(|| {
            let sep = if cfg!(windows) { ";" } else { ":" };
            let mut dirs_ordered: Vec<String> = Vec::new();
            let mut seen: HashSet<String> = HashSet::new();

            let mut push_dir = |d: String| {
                let trimmed = d.trim().to_string();
                if !trimmed.is_empty() && seen.insert(trimmed.clone()) {
                    dirs_ordered.push(trimmed);
                }
            };

            // 1. Common user binary directories first
            if let Some(home) = dirs::home_dir() {
                push_dir(home.join(".local/bin").to_string_lossy().to_string());
                push_dir(home.join(".cargo/bin").to_string_lossy().to_string());
                push_dir(
                    home.join(".local/share/fnm/aliases/default/bin")
                        .to_string_lossy()
                        .to_string(),
                );
                push_dir(home.join(".bun/bin").to_string_lossy().to_string());
                #[cfg(target_os = "macos")]
                {
                    push_dir("/opt/homebrew/bin".to_string());
                    push_dir("/opt/homebrew/sbin".to_string());
                    push_dir("/usr/local/bin".to_string());
                }
                #[cfg(target_os = "windows")]
                {
                    if let Some(local_app) = dirs::data_local_dir() {
                        push_dir(
                            local_app
                                .join("Programs")
                                .join("Antigravity")
                                .to_string_lossy()
                                .to_string(),
                        );
                        push_dir(
                            local_app
                                .join("Programs")
                                .join("Microsoft VS Code")
                                .join("bin")
                                .to_string_lossy()
                                .to_string(),
                        );
                    }
                }
            }

            // 2. Try reading interactive login shell PATH on Unix
            #[cfg(not(target_os = "windows"))]
            {
                let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());
                if let Ok(output) = Command::new(&shell)
                    .args(["-lc", "printf '__ZEROG_PATH__%s__END__' \"$PATH\""])
                    .output()
                {
                    let text = String::from_utf8_lossy(&output.stdout);
                    if let Some(start) = text.find("__ZEROG_PATH__") {
                        let rest = &text[start + "__ZEROG_PATH__".len()..];
                        if let Some(end) = rest.find("__END__") {
                            for part in rest[..end].split(':') {
                                push_dir(part.to_string());
                            }
                        }
                    }
                }
            }

            // 3. Inherit current process PATH
            if let Ok(current) = env::var("PATH") {
                for part in current.split(sep) {
                    push_dir(part.to_string());
                }
            }

            dirs_ordered.join(sep)
        })
        .clone()
}

/// Resolve an executable inside the hydrated PATH.
pub fn find_executable(name: &str) -> Option<PathBuf> {
    let hydrated = get_hydrated_path();
    let sep = if cfg!(windows) { ';' } else { ':' };
    let candidates: Vec<String> = if cfg!(windows) && !name.ends_with(".exe") {
        vec![
            format!("{name}.exe"),
            format!("{name}.cmd"),
            format!("{name}.bat"),
            name.to_string(),
        ]
    } else {
        vec![name.to_string()]
    };

    for dir in hydrated.split(sep) {
        if dir.is_empty() {
            continue;
        }
        let base = Path::new(dir);
        for cand in &candidates {
            let full = base.join(cand);
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

fn query_version(bin: &Path, arg: &str) -> Option<String> {
    let output = Command::new(bin)
        .arg(arg)
        .env("PATH", get_hydrated_path())
        .output()
        .ok()?;
    if !output.status.success() && output.stdout.is_empty() {
        return None;
    }
    let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if s.is_empty() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        err.lines().next().map(|l| l.to_string())
    } else {
        s.lines().next().map(|l| l.to_string())
    }
}

pub fn default_shell() -> String {
    #[cfg(target_os = "windows")]
    {
        if find_executable("pwsh").is_some() {
            "pwsh.exe".to_string()
        } else {
            "powershell.exe".to_string()
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    }
}

pub fn detect_cli_environment(custom_agy_path: Option<&str>) -> CliEnvironmentStatus {
    let agy_bin = custom_agy_path
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| find_executable("agy"));

    let agy_version = agy_bin.as_ref().and_then(|p| query_version(p, "--version"));
    let git_bin = find_executable("git");
    let git_version = git_bin.as_ref().and_then(|p| query_version(p, "--version"));
    let gh_bin = find_executable("gh");
    let gh_version = gh_bin.as_ref().and_then(|p| query_version(p, "--version"));

    let sandbox_backend = if cfg!(target_os = "linux") {
        "Linux Namespaces (Kernel Sandbox)".to_string()
    } else if cfg!(target_os = "macos") {
        "macOS Seatbelt (sandbox-exec)".to_string()
    } else if cfg!(target_os = "windows") {
        "Windows AppContainer / Restricted Token".to_string()
    } else {
        "OS Sandbox".to_string()
    };

    #[allow(unused_mut)]
    let mut wsl_available = false;
    #[allow(unused_mut)]
    let mut wsl_distros = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Some(wsl) = find_executable("wsl") {
            if let Ok(out) = Command::new(wsl).args(["-l", "-q"]).output() {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout).replace('\0', "");
                    for line in text.lines() {
                        let d = line.trim();
                        if !d.is_empty() {
                            wsl_distros.push(d.to_string());
                        }
                    }
                    wsl_available = !wsl_distros.is_empty();
                }
            }
        }
    }

    let editor_defs = [
        ("vscode", "VS Code", "code"),
        ("cursor", "Cursor", "cursor"),
        ("zed", "Zed", "zed"),
        ("antigravity", "Antigravity CLI/IDE", "agy"),
    ];
    let editors = editor_defs
        .iter()
        .map(|(id, name, bin)| {
            let resolved = find_executable(bin);
            EditorInfo {
                id: (*id).to_string(),
                name: (*name).to_string(),
                binary: resolved
                    .as_ref()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| (*bin).to_string()),
                available: resolved.is_some(),
            }
        })
        .collect();

    CliEnvironmentStatus {
        agy_found: agy_bin.is_some(),
        agy_path: agy_bin.map(|p| p.to_string_lossy().to_string()),
        agy_version,
        git_found: git_bin.is_some(),
        git_version,
        gh_found: gh_bin.is_some(),
        gh_version,
        os: env::consts::OS.to_string(),
        arch: env::consts::ARCH.to_string(),
        sandbox_backend,
        wsl_available,
        wsl_distros,
        editors,
        hydrated_path: get_hydrated_path(),
    }
}

pub fn open_in_external_editor(editor_id: &str, target_path: &Path) -> anyhow::Result<()> {
    let path_str = normalize_path(target_path);
    match editor_id {
        "finder" | "explorer" | "file_manager" => {
            #[cfg(target_os = "macos")]
            Command::new("open").arg(&path_str).spawn()?;
            #[cfg(target_os = "windows")]
            Command::new("explorer").arg(&path_str).spawn()?;
            #[cfg(target_os = "linux")]
            Command::new("xdg-open").arg(&path_str).spawn()?;
            return Ok(());
        }
        _ => {}
    }

    let bin_name = match editor_id {
        "vscode" => "code",
        "cursor" => "cursor",
        "zed" => "zed",
        other => other,
    };

    let bin = find_executable(bin_name)
        .ok_or_else(|| anyhow::anyhow!("未找到外部编辑器可执行文件: {bin_name}"))?;

    Command::new(bin)
        .arg(&path_str)
        .env("PATH", get_hydrated_path())
        .spawn()?;
    Ok(())
}
