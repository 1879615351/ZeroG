use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub const RULE_PER_FILE_BYTE_LIMIT: usize = 24_000;
pub const RULE_TOTAL_TOKEN_BUDGET: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliSettingsDto {
    pub path: String,
    pub agent_mode: String,
    pub enable_terminal_sandbox: bool,
    pub color_scheme: String,
    pub verbosity: String,
    pub disable_slash_commands: bool,
    pub allow_rules: Vec<String>,
    pub deny_rules: Vec<String>,
    pub ask_rules: Vec<String>,
    pub raw: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillItem {
    pub name: String,
    pub description: String,
    pub scope: String, // "workspace" | "global" | "builtin"
    pub skill_md_path: String,
    pub directory_path: String,
    pub has_scripts: bool,
    pub has_references: bool,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuleItem {
    pub file_name: String,
    pub path: String,
    pub scope: String, // "workspace" | "global" | "plugin"
    pub byte_size: usize,
    pub estimated_tokens: usize,
    pub truncated_by_file_cap: bool,
    pub demoted_by_budget: bool,
    pub content_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RulesBudgetSummary {
    pub per_file_byte_limit: usize,
    pub total_token_budget: usize,
    pub used_tokens: usize,
    pub over_budget: bool,
    pub rules: Vec<RuleItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginItem {
    pub id: String,
    pub name: String,
    pub scope: String, // "workspace" | "global"
    pub directory_path: String,
    pub manifest_path: String,
    pub enabled: bool,
    pub author: Option<String>,
    pub repository: Option<String>,
    pub has_mcp: bool,
    pub has_hooks: bool,
    pub skills_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerItem {
    pub name: String,
    pub transport: String, // "stdio" | "http"
    pub command_or_url: String,
    pub args: Vec<String>,
    pub env_keys: Vec<String>,
    pub source: String, // "global" | "plugin:<name>"
    pub config_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HookEntryItem {
    pub event: String,
    pub matcher: Option<String>,
    pub command: String,
    pub source_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomizationsSnapshot {
    pub skills: Vec<SkillItem>,
    pub rules_budget: RulesBudgetSummary,
    pub plugins: Vec<PluginItem>,
    pub mcp_servers: Vec<McpServerItem>,
    pub hooks: Vec<HookEntryItem>,
}

pub fn gemini_home_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".gemini")
}

pub fn cli_settings_path() -> PathBuf {
    gemini_home_dir()
        .join("antigravity-cli")
        .join("settings.json")
}

pub fn global_config_dir() -> PathBuf {
    gemini_home_dir().join("config")
}

pub fn load_cli_settings() -> Result<CliSettingsDto> {
    let path = cli_settings_path();
    let raw: Value = if path.is_file() {
        let content = std::fs::read_to_string(&path).unwrap_or_else(|_| "{}".to_string());
        serde_json::from_str(&content).unwrap_or_else(|_| serde_json::json!({}))
    } else {
        serde_json::json!({})
    };

    let agent_mode = raw
        .get("agentMode")
        .and_then(|v| v.as_str())
        .unwrap_or("auto")
        .to_string();
    let enable_terminal_sandbox = raw
        .get("enableTerminalSandbox")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let color_scheme = raw
        .get("colorScheme")
        .and_then(|v| v.as_str())
        .unwrap_or("dark")
        .to_string();
    let verbosity = raw
        .get("verbosity")
        .and_then(|v| v.as_str())
        .unwrap_or("high")
        .to_string();
    let disable_slash_commands = raw
        .get("disableSlashCommands")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let extract_str_array = |key: &str| -> Vec<String> {
        raw.get("permissions")
            .and_then(|p| p.get(key))
            .and_then(|arr| arr.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|i| i.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default()
    };

    Ok(CliSettingsDto {
        path: path.to_string_lossy().to_string(),
        agent_mode,
        enable_terminal_sandbox,
        color_scheme,
        verbosity,
        disable_slash_commands,
        allow_rules: extract_str_array("allow"),
        deny_rules: extract_str_array("deny"),
        ask_rules: extract_str_array("ask"),
        raw,
    })
}

pub fn save_cli_settings_patch(patch: &Value) -> Result<CliSettingsDto> {
    let path = cli_settings_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut current: Map<String, Value> = if path.is_file() {
        let text = std::fs::read_to_string(&path).unwrap_or_else(|_| "{}".to_string());
        serde_json::from_str(&text).unwrap_or_default()
    } else {
        Map::new()
    };

    if let Some(obj) = patch.as_object() {
        for (k, v) in obj {
            current.insert(k.clone(), v.clone());
        }
    }

    let formatted = serde_json::to_string_pretty(&Value::Object(current))?;
    std::fs::write(&path, formatted)?;
    load_cli_settings()
}

/// Append a permission rule (e.g. `command(cargo)` or `write_file(src/)`) into `permissions.allow` or `permissions.deny`.
pub fn append_permission_rule(tier: &str, rule: &str) -> Result<CliSettingsDto> {
    let current = load_cli_settings()?;
    let mut root = current.raw.as_object().cloned().unwrap_or_default();
    let mut perms = root
        .get("permissions")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let mut arr: Vec<Value> = perms
        .get(tier)
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if !arr.iter().any(|v| v.as_str() == Some(rule)) {
        arr.push(Value::String(rule.to_string()));
    }
    perms.insert(tier.to_string(), Value::Array(arr));
    root.insert("permissions".to_string(), Value::Object(perms));
    save_cli_settings_patch(&Value::Object(root))
}

fn parse_skill_frontmatter(content: &str, fallback_name: &str) -> (String, String) {
    let trimmed = content.trim_start();
    if let Some(after_open) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = after_open.find("\n---") {
            let yaml_str = &after_open[..end_idx];
            if let Ok(yaml_val) = serde_yaml::from_str::<Value>(yaml_str) {
                let name = yaml_val
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or(fallback_name)
                    .to_string();
                let desc = yaml_val
                    .get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                return (name, desc);
            }
        }
    }
    (fallback_name.to_string(), String::new())
}

fn scan_skills_in_dir(skills_root: &Path, scope: &str, seen: &mut HashSet<PathBuf>, out: &mut Vec<SkillItem>) {
    let Ok(entries) = std::fs::read_dir(skills_root) else {
        return;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let skill_md = dir.join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        let canon = std::fs::canonicalize(&skill_md).unwrap_or_else(|_| skill_md.clone());
        if !seen.insert(canon) {
            continue;
        }
        let fallback = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "skill".to_string());
        let content = std::fs::read_to_string(&skill_md).unwrap_or_default();
        let (name, description) = parse_skill_frontmatter(&content, &fallback);
        out.push(SkillItem {
            name,
            description,
            scope: scope.to_string(),
            skill_md_path: skill_md.to_string_lossy().to_string(),
            directory_path: dir.to_string_lossy().to_string(),
            has_scripts: dir.join("scripts").is_dir(),
            has_references: dir.join("references").is_dir(),
            content,
        });
    }
}

fn estimate_tokens(text: &str) -> usize {
    // Practical hybrid token estimator (~4 bytes for ASCII, ~1.5 tokens per CJK char)
    let ascii = text.bytes().filter(|b| b.is_ascii()).count();
    let non_ascii_chars = text.chars().filter(|c| !c.is_ascii()).count();
    (ascii / 4) + non_ascii_chars + 1
}

pub fn scan_customizations(workspace_cwd: Option<&Path>) -> Result<CustomizationsSnapshot> {
    let mut skills = Vec::new();
    let mut seen_skills = HashSet::new();

    let mut rule_paths: Vec<(PathBuf, String)> = Vec::new();
    let mut seen_rules = HashSet::new();

    let mut plugins = Vec::new();
    let mut mcp_servers = Vec::new();
    let mut hooks = Vec::new();

    // Load global plugin enable/disable map from ~/.gemini/config/config.json
    let global_cfg_dir = global_config_dir();
    let global_cfg_json: Value = {
        let p = global_cfg_dir.join("config.json");
        if p.is_file() {
            serde_json::from_str(&std::fs::read_to_string(&p).unwrap_or_default())
                .unwrap_or_else(|_| serde_json::json!({}))
        } else {
            serde_json::json!({})
        }
    };

    // 1. Walk workspace ancestors up to repository root
    if let Some(start) = workspace_cwd {
        let mut cur_opt = Some(start.to_path_buf());
        while let Some(cur) = cur_opt {
            for rule_name in ["AGENTS.md", "GEMINI.md"] {
                let rp = cur.join(rule_name);
                if rp.is_file() {
                    let canon = std::fs::canonicalize(&rp).unwrap_or_else(|_| rp.clone());
                    if seen_rules.insert(canon) {
                        rule_paths.push((rp, "workspace".to_string()));
                    }
                }
            }
            for dot_dir_name in [".agents", ".agent", "_agents", "_agent"] {
                let dot = cur.join(dot_dir_name);
                if dot.is_dir() {
                    scan_skills_in_dir(&dot.join("skills"), "workspace", &mut seen_skills, &mut skills);
                    if let Ok(rules_dir) = std::fs::read_dir(dot.join("rules")) {
                        for e in rules_dir.flatten() {
                            let p = e.path();
                            if p.extension().and_then(|s| s.to_str()) == Some("md") {
                                let canon = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
                                if seen_rules.insert(canon) {
                                    rule_paths.push((p, "workspace".to_string()));
                                }
                            }
                        }
                    }
                    scan_plugins_in_dir(&dot.join("plugins"), "workspace", &global_cfg_json, &mut plugins, &mut mcp_servers, &mut hooks);
                    scan_hooks_file(&dot.join("hooks.json"), &mut hooks);
                }
            }
            if cur.join(".git").exists() {
                break;
            }
            cur_opt = cur.parent().map(|p| p.to_path_buf());
        }
    }

    // 2. Global customizations (~/.gemini/config/)
    if global_cfg_dir.is_dir() {
        for rule_name in ["AGENTS.md", "GEMINI.md"] {
            let rp = global_cfg_dir.join(rule_name);
            if rp.is_file() {
                let canon = std::fs::canonicalize(&rp).unwrap_or_else(|_| rp.clone());
                if seen_rules.insert(canon) {
                    rule_paths.push((rp, "global".to_string()));
                }
            }
        }
        scan_skills_in_dir(&global_cfg_dir.join("skills"), "global", &mut seen_skills, &mut skills);
        scan_plugins_in_dir(&global_cfg_dir.join("plugins"), "global", &global_cfg_json, &mut plugins, &mut mcp_servers, &mut hooks);
        scan_mcp_file(&global_cfg_dir.join("mcp_config.json"), "global", &mut mcp_servers);
        scan_hooks_file(&global_cfg_dir.join("hooks.json"), &mut hooks);
    }

    // 3. Built-in Antigravity CLI skills (~/.gemini/antigravity-cli/builtin/skills/)
    let builtin_skills_dir = gemini_home_dir()
        .join("antigravity-cli")
        .join("builtin")
        .join("skills");
    if builtin_skills_dir.is_dir() {
        scan_skills_in_dir(&builtin_skills_dir, "builtin", &mut seen_skills, &mut skills);
    }

    // 4. Evaluate Rules 24KB per-file limit & 20,000-token total budget
    let mut used_tokens = 0usize;
    let mut rule_items = Vec::new();
    for (path, scope) in rule_paths {
        let raw = std::fs::read_to_string(&path).unwrap_or_default();
        let byte_size = raw.len();
        let truncated_by_file_cap = byte_size > RULE_PER_FILE_BYTE_LIMIT;
        let effective_slice = if truncated_by_file_cap {
            let mut end = RULE_PER_FILE_BYTE_LIMIT;
            while !raw.is_char_boundary(end) && end > 0 {
                end -= 1;
            }
            &raw[..end]
        } else {
            &raw[..]
        };
        let est = estimate_tokens(effective_slice);
        let demoted_by_budget = used_tokens + est > RULE_TOTAL_TOKEN_BUDGET;
        if !demoted_by_budget {
            used_tokens += est;
        } else {
            used_tokens = used_tokens.saturating_add(est);
        }
        let preview: String = raw.chars().take(600).collect();
        rule_items.push(RuleItem {
            file_name: path
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default(),
            path: path.to_string_lossy().to_string(),
            scope,
            byte_size,
            estimated_tokens: est,
            truncated_by_file_cap,
            demoted_by_budget,
            content_preview: preview,
        });
    }

    Ok(CustomizationsSnapshot {
        skills,
        rules_budget: RulesBudgetSummary {
            per_file_byte_limit: RULE_PER_FILE_BYTE_LIMIT,
            total_token_budget: RULE_TOTAL_TOKEN_BUDGET,
            used_tokens,
            over_budget: used_tokens > RULE_TOTAL_TOKEN_BUDGET,
            rules: rule_items,
        },
        plugins,
        mcp_servers,
        hooks,
    })
}

fn scan_plugins_in_dir(
    plugins_dir: &Path,
    scope: &str,
    global_cfg_json: &Value,
    out_plugins: &mut Vec<PluginItem>,
    out_mcp: &mut Vec<McpServerItem>,
    out_hooks: &mut Vec<HookEntryItem>,
) {
    let Ok(entries) = std::fs::read_dir(plugins_dir) else {
        return;
    };
    for e in entries.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        let manifest_path = dir.join("plugin.json");
        if !manifest_path.is_file() {
            continue;
        }
        let dir_id = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let manifest: Value = std::fs::read_to_string(&manifest_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        let default_enabled = !manifest
            .get("disabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let enabled = global_cfg_json
            .get("plugins")
            .and_then(|p| p.get(&dir_id))
            .and_then(|entry| entry.get("enabled"))
            .and_then(|v| v.as_bool())
            .unwrap_or(default_enabled);

        let name = manifest
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(&dir_id)
            .to_string();
        let author = manifest.get("author").and_then(|a| {
            a.as_str()
                .map(|s| s.to_string())
                .or_else(|| a.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
        });
        let repository = manifest.get("repository").and_then(|r| {
            r.as_str()
                .map(|s| s.to_string())
                .or_else(|| r.get("url").and_then(|u| u.as_str()).map(|s| s.to_string()))
        });

        let mcp_path = dir.join("mcp_config.json");
        let hooks_path = dir.join("hooks.json");
        let skills_count = std::fs::read_dir(dir.join("skills"))
            .map(|rd| rd.flatten().filter(|x| x.path().join("SKILL.md").is_file()).count())
            .unwrap_or(0);

        if enabled {
            scan_mcp_file(&mcp_path, &format!("plugin:{name}"), out_mcp);
            scan_hooks_file(&hooks_path, out_hooks);
        }

        out_plugins.push(PluginItem {
            id: dir_id,
            name,
            scope: scope.to_string(),
            directory_path: dir.to_string_lossy().to_string(),
            manifest_path: manifest_path.to_string_lossy().to_string(),
            enabled,
            author,
            repository,
            has_mcp: mcp_path.is_file(),
            has_hooks: hooks_path.is_file(),
            skills_count,
        });
    }
}

fn scan_mcp_file(path: &Path, source: &str, out: &mut Vec<McpServerItem>) {
    if !path.is_file() {
        return;
    }
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return;
    };
    let Some(servers) = val.get("mcpServers").and_then(|v| v.as_object()) else {
        return;
    };
    for (name, cfg) in servers {
        let url = cfg
            .get("url")
            .or_else(|| cfg.get("serverUrl"))
            .and_then(|v| v.as_str());
        if let Some(u) = url {
            out.push(McpServerItem {
                name: name.clone(),
                transport: "http".to_string(),
                command_or_url: u.to_string(),
                args: Vec::new(),
                env_keys: Vec::new(),
                source: source.to_string(),
                config_path: path.to_string_lossy().to_string(),
            });
        } else if let Some(cmd) = cfg.get("command").and_then(|v| v.as_str()) {
            let args = cfg
                .get("args")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let env_keys = cfg
                .get("env")
                .and_then(|v| v.as_object())
                .map(|obj| obj.keys().cloned().collect())
                .unwrap_or_default();
            out.push(McpServerItem {
                name: name.clone(),
                transport: "stdio".to_string(),
                command_or_url: cmd.to_string(),
                args,
                env_keys,
                source: source.to_string(),
                config_path: path.to_string_lossy().to_string(),
            });
        }
    }
}

fn scan_hooks_file(path: &Path, out: &mut Vec<HookEntryItem>) {
    if !path.is_file() {
        return;
    }
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return;
    };
    let hooks_obj = val
        .get("hooks")
        .and_then(|v| v.as_object())
        .or_else(|| val.as_object());
    let Some(map) = hooks_obj else {
        return;
    };
    for (event, entries) in map {
        if let Some(arr) = entries.as_array() {
            for item in arr {
                let matcher = item
                    .get("matcher")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                if let Some(cmd) = item.get("command").and_then(|v| v.as_str()) {
                    out.push(HookEntryItem {
                        event: event.clone(),
                        matcher: matcher.clone(),
                        command: cmd.to_string(),
                        source_path: path.to_string_lossy().to_string(),
                    });
                } else if let Some(inner_hooks) = item.get("hooks").and_then(|v| v.as_array()) {
                    for h in inner_hooks {
                        if let Some(cmd) = h.get("command").and_then(|v| v.as_str()) {
                            out.push(HookEntryItem {
                                event: event.clone(),
                                matcher: matcher.clone(),
                                command: cmd.to_string(),
                                source_path: path.to_string_lossy().to_string(),
                            });
                        }
                    }
                }
            }
        }
    }
}

pub fn save_skill_markdown(
    target_root: &Path,
    skill_slug: &str,
    content: &str,
) -> Result<String> {
    let clean_slug: String = skill_slug
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c.to_ascii_lowercase() } else { '-' })
        .collect();
    if clean_slug.trim_matches('-').is_empty() {
        anyhow::bail!("Skill 名称不能为空");
    }
    let skill_dir = target_root.join(&clean_slug);
    std::fs::create_dir_all(&skill_dir)
        .with_context(|| format!("无法创建 Skill 目录: {}", skill_dir.display()))?;
    let md_path = skill_dir.join("SKILL.md");
    std::fs::write(&md_path, content)?;
    Ok(md_path.to_string_lossy().to_string())
}

pub fn set_plugin_enabled_in_config(plugin_id: &str, enabled: bool) -> Result<()> {
    let cfg_dir = global_config_dir();
    std::fs::create_dir_all(&cfg_dir)?;
    let cfg_path = cfg_dir.join("config.json");
    let mut root: Map<String, Value> = if cfg_path.is_file() {
        serde_json::from_str(&std::fs::read_to_string(&cfg_path).unwrap_or_default())
            .unwrap_or_default()
    } else {
        Map::new()
    };
    let mut plugins = root
        .get("plugins")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    plugins.insert(
        plugin_id.to_string(),
        serde_json::json!({ "enabled": enabled }),
    );
    root.insert("plugins".to_string(), Value::Object(plugins));
    std::fs::write(&cfg_path, serde_json::to_string_pretty(&Value::Object(root))?)?;
    Ok(())
}

// ---------------- Global & Project Memory Management ----------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemorySnapshotDto {
    pub global_memory_path: String,
    pub global_memory_content: String,
    pub global_byte_size: usize,
    pub project_shared_file: String, // "AGENTS.md" | "GEMINI.md"
    pub project_shared_path: Option<String>,
    pub project_shared_content: String,
    pub project_shared_byte_size: usize,
    pub project_private_memory: String,
    pub per_file_byte_limit: usize,
}

pub fn global_memory_file_path() -> PathBuf {
    let primary = global_config_dir().join("GEMINI.md");
    if primary.is_file() {
        return primary;
    }
    let alt_agents = global_config_dir().join("AGENTS.md");
    if alt_agents.is_file() {
        return alt_agents;
    }
    let legacy = gemini_home_dir().join("GEMINI.md");
    if legacy.is_file() {
        return legacy;
    }
    primary
}

pub fn load_memory_snapshot(
    project_root: Option<&Path>,
    preferred_shared_file: Option<&str>,
    private_memory: Option<&str>,
) -> Result<MemorySnapshotDto> {
    let global_path = global_memory_file_path();
    let global_content = if global_path.is_file() {
        std::fs::read_to_string(&global_path).unwrap_or_default()
    } else {
        String::new()
    };

    let mut chosen_file = match preferred_shared_file {
        Some("GEMINI.md") => "GEMINI.md".to_string(),
        Some("AGENTS.md") => "AGENTS.md".to_string(),
        _ => "AGENTS.md".to_string(),
    };

    let (proj_path_str, proj_content) = if let Some(root) = project_root {
        if preferred_shared_file.is_none() {
            if root.join("AGENTS.md").is_file() {
                chosen_file = "AGENTS.md".to_string();
            } else if root.join("GEMINI.md").is_file() {
                chosen_file = "GEMINI.md".to_string();
            }
        }
        let target = root.join(&chosen_file);
        let content = if target.is_file() {
            std::fs::read_to_string(&target).unwrap_or_default()
        } else {
            String::new()
        };
        (Some(target.to_string_lossy().to_string()), content)
    } else {
        (None, String::new())
    };

    Ok(MemorySnapshotDto {
        global_memory_path: global_path.to_string_lossy().to_string(),
        global_byte_size: global_content.len(),
        global_memory_content: global_content,
        project_shared_file: chosen_file,
        project_shared_path: proj_path_str,
        project_shared_byte_size: proj_content.len(),
        project_shared_content: proj_content,
        project_private_memory: private_memory.unwrap_or_default().to_string(),
        per_file_byte_limit: RULE_PER_FILE_BYTE_LIMIT,
    })
}

pub fn save_global_memory(content: &str) -> Result<String> {
    let target = global_memory_file_path();
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, content)?;
    Ok(target.to_string_lossy().to_string())
}

pub fn save_project_shared_memory(
    project_root: &Path,
    file_name: &str,
    content: &str,
) -> Result<String> {
    let valid_name = match file_name {
        "GEMINI.md" => "GEMINI.md",
        _ => "AGENTS.md",
    };
    let target = project_root.join(valid_name);
    if content.trim().is_empty() && !target.exists() {
        return Ok(target.to_string_lossy().to_string());
    }
    std::fs::write(&target, content)?;
    Ok(target.to_string_lossy().to_string())
}
