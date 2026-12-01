use crate::config::gemini_home_dir;
use crate::platform::{find_executable, get_hydrated_path};
use crate::storage::models::ToolCallRecord;
use crate::storage::SqliteStore;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelOptionDto {
    /// Deduplicated family ID (e.g. `gemini-4-carbon` or `gemini-pro-orchestrator`)
    pub id: String,
    /// Clean human-readable label without effort suffix (e.g. `Gemini 4 Carbon`)
    pub label: String,
    /// Group category (`Gemini` | `Claude` | `Orchestrator` | `Other`)
    pub group: String,
    /// Ordered list of supported efforts (e.g. `["low", "medium", "high"]`), empty if fixed
    pub supported_efforts: Vec<String>,
    /// Map of effort -> exact `agy` model ID (or `"default"` -> exact ID)
    pub variants: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentProfileDto {
    pub id: String,
    pub label: String,
    pub description: String,
    pub scope: String, // "builtin" | "custom"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelsAndAgentsCatalog {
    pub models: Vec<ModelOptionDto>,
    pub agents: Vec<AgentProfileDto>,
    pub efforts: Vec<String>,
    pub modes: Vec<String>,
    pub remote_control_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotaBucketDto {
    pub id: String,
    pub name: String,
    pub window: String, // "5h" | "weekly"
    pub remaining_fraction: f64,
    pub remaining_percent: u32,
    pub reset_time: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotaGroupDto {
    pub name: String,
    pub description: String,
    pub buckets: Vec<QuotaBucketDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotaSummaryDto {
    pub groups: Vec<QuotaGroupDto>,
    pub remaining_credits: Option<f64>,
    pub upgrade_uri: Option<String>,
    pub fetched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubagentRunItem {
    pub id: String,
    pub child_conversation_id: Option<String>,
    pub role: String,
    pub subagent_type: String,
    pub model: Option<String>,
    pub workspace_mode: Option<String>,
    pub status: String, // "running" | "completed" | "failed"
    pub prompt: String,
    pub output_summary: Option<String>,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

pub async fn run_agy_subcommand(custom_bin: Option<&str>, args: &[&str]) -> Result<String> {
    run_agy_subcommand_timeout(custom_bin, args, 15).await
}

pub async fn run_agy_subcommand_timeout(
    custom_bin: Option<&str>,
    args: &[&str],
    timeout_secs: u64,
) -> Result<String> {
    let bin: PathBuf = custom_bin
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| find_executable("agy"))
        .ok_or_else(|| anyhow::anyhow!("未找到 `agy` 可执行文件"))?;

    let out = tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        Command::new(bin)
            .args(args)
            .env("PATH", get_hydrated_path())
            .output(),
    )
    .await??;

    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        anyhow::bail!("{stderr}")
    }
}

const EFFORT_ORDER: &[&str] = &["low", "medium", "high", "xhigh", "max"];

fn split_model_family_and_effort(raw_id: &str, raw_label: &str) -> (String, String, Option<String>) {
    let suffixes = [
        ("-extra-low", "low"),
        ("-xhigh", "xhigh"),
        ("-medium", "medium"),
        ("-high", "high"),
        ("-low", "low"),
        ("-max", "max"),
    ];

    for (suf, eff) in suffixes {
        if let Some(base) = raw_id.strip_suffix(suf) {
            // Strip trailing `(High)`, `(XHigh)`, `(Medium)`, `(Low)`, `(Max)` from display label
            let clean_label = raw_label
                .rsplit_once('(')
                .map(|(prefix, _)| prefix.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| base.to_string());
            return (base.to_string(), clean_label, Some(eff.to_string()));
        }
    }

    (raw_id.to_string(), raw_label.trim().to_string(), None)
}

fn classify_model_group(base_id: &str, label: &str) -> String {
    let lower = format!("{} {}", base_id.to_lowercase(), label.to_lowercase());
    if lower.contains("orchestrator") {
        "Orchestrator".to_string()
    } else if lower.contains("claude") {
        "Claude".to_string()
    } else if lower.contains("gemini") {
        "Gemini".to_string()
    } else {
        "Other".to_string()
    }
}

/// Parses raw `agy models` stdout (handling `\r` terminal spinners and deduplicating effort variants into clean families).
pub fn parse_and_deduplicate_models(raw_stdout: &str) -> Vec<ModelOptionDto> {
    let mut order: Vec<String> = Vec::new();
    let mut map: HashMap<String, ModelOptionDto> = HashMap::new();

    for raw_line in raw_stdout.lines() {
        // Strip spinner frames separated by `\r` (e.g. `\r⠋ Fetching available models...\rgemini-4-neon-high ...`)
        let after_cr = raw_line.rsplit('\r').next().unwrap_or(raw_line).trim();
        if after_cr.is_empty()
            || after_cr.starts_with("Available")
            || after_cr.starts_with("Fetching")
            || after_cr.starts_with("---")
        {
            continue;
        }

        let mut parts = after_cr.splitn(2, char::is_whitespace);
        let Some(raw_id) = parts.next().map(|s| s.trim()).filter(|s| !s.is_empty()) else {
            continue;
        };
        // Ignore stray spinner characters or invalid IDs
        if !raw_id
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric())
        {
            continue;
        }
        let raw_label = parts
            .next()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(raw_id);

        let (base_id, clean_label, effort_opt) = split_model_family_and_effort(raw_id, raw_label);
        let group = classify_model_group(&base_id, &clean_label);

        let entry = map.entry(base_id.clone()).or_insert_with(|| {
            order.push(base_id.clone());
            ModelOptionDto {
                id: base_id.clone(),
                label: clean_label.clone(),
                group,
                supported_efforts: Vec::new(),
                variants: HashMap::new(),
            }
        });

        if let Some(eff) = effort_opt {
            entry.variants.insert(eff.clone(), raw_id.to_string());
            if !entry.supported_efforts.contains(&eff) {
                entry.supported_efforts.push(eff);
            }
        } else {
            entry
                .variants
                .insert("default".to_string(), raw_id.to_string());
        }
    }

    order
        .into_iter()
        .filter_map(|id| {
            let mut item = map.remove(&id)?;
            item.supported_efforts.sort_by_key(|e| {
                EFFORT_ORDER
                    .iter()
                    .position(|x| x == e)
                    .unwrap_or(99)
            });
            Some(item)
        })
        .collect()
}

/// Resolve a family model ID + effort into the exact model string expected by `agy` (e.g. `gemini-4-carbon` + `high` -> `gemini-4-carbon-high`).
pub fn resolve_exact_agy_model_id(model: Option<&str>, effort: Option<&str>) -> Option<String> {
    let m = model?.trim();
    if m.is_empty() {
        return None;
    }
    // Tier aliases or Orchestrator fixed models stay untouched
    if matches!(m, "pro" | "flash" | "flash_lite") || m.contains("orchestrator") {
        return Some(m.to_string());
    }
    // Already has an explicit effort suffix
    for suf in ["-low", "-medium", "-high", "-xhigh", "-max", "-extra-low"] {
        if m.ends_with(suf) {
            return Some(m.to_string());
        }
    }
    if let Some(eff) = effort.map(|e| e.trim()).filter(|e| !e.is_empty()) {
        return Some(format!("{m}-{eff}"));
    }
    Some(m.to_string())
}

pub fn builtin_subagent_profiles() -> Vec<AgentProfileDto> {
    vec![
        AgentProfileDto {
            id: "research".to_string(),
            label: "Research Subagent".to_string(),
            description: "只读沙盒代码库检索、架构梳理与文档调研子智能体".to_string(),
            scope: "builtin".to_string(),
        },
        AgentProfileDto {
            id: "self".to_string(),
            label: "Self (Parallel Worker)".to_string(),
            description: "继承完整读写与终端工具的独立上下文并行研发子智能体".to_string(),
            scope: "builtin".to_string(),
        },
        AgentProfileDto {
            id: "image-generator".to_string(),
            label: "Image Generator".to_string(),
            description: "根据视觉描述生成或编辑界面素材与配图资产".to_string(),
            scope: "builtin".to_string(),
        },
    ]
}

pub async fn query_models_and_agents(custom_bin: Option<&str>) -> ModelsAndAgentsCatalog {
    let mut models = Vec::new();
    if let Ok(out) = run_agy_subcommand_timeout(custom_bin, &["models"], 20).await {
        models = parse_and_deduplicate_models(&out);
    }

    if models.is_empty() {
        models = vec![
            ModelOptionDto {
                id: "gemini-4-neon".to_string(),
                label: "Gemini 4 Neon".to_string(),
                group: "Gemini".to_string(),
                supported_efforts: vec![
                    "low".to_string(),
                    "medium".to_string(),
                    "high".to_string(),
                    "xhigh".to_string(),
                ],
                variants: HashMap::from([
                    ("low".to_string(), "gemini-4-neon-low".to_string()),
                    ("medium".to_string(), "gemini-4-neon-medium".to_string()),
                    ("high".to_string(), "gemini-4-neon-high".to_string()),
                    ("xhigh".to_string(), "gemini-4-neon-xhigh".to_string()),
                ]),
            },
            ModelOptionDto {
                id: "gemini-4-carbon".to_string(),
                label: "Gemini 4 Carbon".to_string(),
                group: "Gemini".to_string(),
                supported_efforts: vec![
                    "low".to_string(),
                    "medium".to_string(),
                    "high".to_string(),
                ],
                variants: HashMap::from([
                    ("low".to_string(), "gemini-4-carbon-low".to_string()),
                    ("medium".to_string(), "gemini-4-carbon-medium".to_string()),
                    ("high".to_string(), "gemini-4-carbon-high".to_string()),
                ]),
            },
            ModelOptionDto {
                id: "gemini-4-hydrogen".to_string(),
                label: "Gemini 4 Hydrogen".to_string(),
                group: "Gemini".to_string(),
                supported_efforts: vec![
                    "low".to_string(),
                    "medium".to_string(),
                    "high".to_string(),
                    "xhigh".to_string(),
                ],
                variants: HashMap::from([
                    ("low".to_string(), "gemini-4-hydrogen-low".to_string()),
                    ("medium".to_string(), "gemini-4-hydrogen-medium".to_string()),
                    ("high".to_string(), "gemini-4-hydrogen-high".to_string()),
                    ("xhigh".to_string(), "gemini-4-hydrogen-xhigh".to_string()),
                ]),
            },
        ];
    }

    let mut agents = builtin_subagent_profiles();
    if let Ok(out) = run_agy_subcommand_timeout(custom_bin, &["agents"], 10).await {
        for line in out.lines() {
            let trimmed = line.rsplit('\r').next().unwrap_or(line).trim();
            if trimmed.is_empty() || trimmed.starts_with("Available") {
                continue;
            }
            let id = trimmed
                .split_whitespace()
                .next()
                .unwrap_or(trimmed)
                .to_string();
            if !agents.iter().any(|a| a.id == id) {
                agents.push(AgentProfileDto {
                    id: id.clone(),
                    label: id,
                    description: trimmed.to_string(),
                    scope: "custom".to_string(),
                });
            }
        }
    }

    let remote_control_status =
        match run_agy_subcommand_timeout(custom_bin, &["remote-control", "status"], 6).await {
            Ok(s) => {
                let lower = s.to_lowercase();
                if lower.contains("running") || lower.contains("active") {
                    "running".to_string()
                } else {
                    "stopped".to_string()
                }
            }
            Err(_) => "stopped".to_string(),
        };

    ModelsAndAgentsCatalog {
        models,
        agents,
        efforts: EFFORT_ORDER.iter().map(|s| (*s).to_string()).collect(),
        modes: vec![
            "auto".to_string(),
            "accept-edits".to_string(),
            "plan".to_string(),
        ],
        remote_control_status,
    }
}

/// Parses JSON from `agy -p "/usage" --output-format json` and `agy -p "/credits" --output-format json`.
pub fn parse_usage_and_credits_json(
    usage_raw: Option<&str>,
    credits_raw: Option<&str>,
) -> QuotaSummaryDto {
    let mut groups = Vec::new();
    if let Some(u_str) = usage_raw {
        // Find the JSON object in stdout (skipping any leading spinner text)
        let json_slice = u_str
            .find('{')
            .map(|idx| &u_str[idx..])
            .unwrap_or(u_str);
        if let Ok(val) = serde_json::from_str::<Value>(json_slice) {
            if let Some(raw_groups) = val
                .get("command")
                .and_then(|c| c.get("data"))
                .and_then(|d| d.get("groups"))
                .and_then(|g| g.as_array())
            {
                for g in raw_groups {
                    let name = g
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Models")
                        .to_string();
                    let description = g
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let mut buckets = Vec::new();
                    if let Some(raw_buckets) = g.get("buckets").and_then(|b| b.as_array()) {
                        for b in raw_buckets {
                            let frac = b
                                .get("remaining_fraction")
                                .or_else(|| b.get("remainingFraction"))
                                .and_then(|v| v.as_f64())
                                .unwrap_or(1.0)
                                .clamp(0.0, 1.0);
                            let reset_raw = b
                                .get("reset_time")
                                .or_else(|| b.get("resetTime"))
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.starts_with("1970-01-01"))
                                .map(|s| s.to_string());
                            buckets.push(QuotaBucketDto {
                                id: b
                                    .get("id")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("bucket")
                                    .to_string(),
                                name: b
                                    .get("name")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("Limit")
                                    .to_string(),
                                window: b
                                    .get("window")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("window")
                                    .to_string(),
                                remaining_fraction: frac,
                                remaining_percent: (frac * 100.0).round() as u32,
                                reset_time: reset_raw,
                                description: b
                                    .get("description")
                                    .and_then(|v| v.as_str())
                                    .map(|s| s.to_string()),
                            });
                        }
                    }
                    groups.push(QuotaGroupDto {
                        name,
                        description,
                        buckets,
                    });
                }
            }
        }
    }

    let mut remaining_credits = None;
    let mut upgrade_uri = None;
    if let Some(c_str) = credits_raw {
        let json_slice = c_str
            .find('{')
            .map(|idx| &c_str[idx..])
            .unwrap_or(c_str);
        if let Ok(val) = serde_json::from_str::<Value>(json_slice) {
            if let Some(data) = val.get("command").and_then(|c| c.get("data")) {
                remaining_credits = data.get("remaining_credits").and_then(|v| v.as_f64());
                upgrade_uri = data
                    .get("upgrade_uri")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
            }
        }
    }

    QuotaSummaryDto {
        groups,
        remaining_credits,
        upgrade_uri,
        fetched_at: SqliteStore::now_ms(),
    }
}

pub async fn query_quota_summary(custom_bin: Option<&str>) -> Result<QuotaSummaryDto> {
    let usage_fut =
        run_agy_subcommand_timeout(custom_bin, &["-p", "/usage", "--output-format", "json"], 25);
    let credits_fut =
        run_agy_subcommand_timeout(custom_bin, &["-p", "/credits", "--output-format", "json"], 25);

    let (usage_res, credits_res) = tokio::join!(usage_fut, credits_fut);
    if usage_res.is_err() && credits_res.is_err() {
        return Err(usage_res.unwrap_err());
    }
    Ok(parse_usage_and_credits_json(
        usage_res.ok().as_deref(),
        credits_res.ok().as_deref(),
    ))
}

/// Collects spawned subagents for a thread by merging recorded `subagent` tool calls
/// AND scanning `~/.gemini/antigravity-cli/brain/<session_id>/.system_generated/logs/transcript.jsonl` if present.
pub fn inspect_subagents_for_thread(
    tool_calls: &[ToolCallRecord],
    external_session_id: Option<&str>,
) -> Vec<SubagentRunItem> {
    let mut items: Vec<SubagentRunItem> = Vec::new();

    // 1. From captured tool calls in ZeroG SQLite
    for tc in tool_calls {
        if tc.kind != "subagent" {
            continue;
        }
        let input = tc.input_json.as_ref();
        let role = input
            .and_then(|v| v.get("Role").or_else(|| v.get("role")).or_else(|| v.get("name")))
            .and_then(|v| v.as_str())
            .unwrap_or(&tc.title)
            .to_string();
        let subagent_type = input
            .and_then(|v| {
                v.get("TypeName")
                    .or_else(|| v.get("type_name"))
                    .or_else(|| v.get("action"))
            })
            .and_then(|v| v.as_str())
            .unwrap_or("subagent")
            .to_string();
        let model = input
            .and_then(|v| v.get("Model").or_else(|| v.get("model")))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let workspace_mode = input
            .and_then(|v| v.get("Workspace").or_else(|| v.get("workspace")))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let prompt = input
            .and_then(|v| {
                v.get("Prompt")
                    .or_else(|| v.get("prompt"))
                    .or_else(|| v.get("brief"))
                    .or_else(|| v.get("Message"))
            })
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        // Extract conversationId if present in output_text
        let child_cid = tc.output_text.as_deref().and_then(extract_uuid_like);

        items.push(SubagentRunItem {
            id: tc.id.clone(),
            child_conversation_id: child_cid,
            role,
            subagent_type,
            model,
            workspace_mode,
            status: tc.status.clone(),
            prompt,
            output_summary: tc.output_text.clone(),
            started_at: tc.started_at,
            finished_at: tc.finished_at,
        });
    }

    // 2. Also scan Antigravity's native transcript.jsonl if session ID is known
    if let Some(sid) = external_session_id.filter(|s| !s.is_empty()) {
        let transcript_path = gemini_home_dir()
            .join("antigravity-cli")
            .join("brain")
            .join(sid)
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");
        if let Ok(raw) = std::fs::read_to_string(&transcript_path) {
            for (idx, line) in raw.lines().enumerate() {
                if !line.contains("invoke_subagent") && !line.contains("swarm") {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                let text_repr = val.to_string();
                let child_cid = extract_uuid_like(&text_repr);
                if let Some(ref cid) = child_cid {
                    if items
                        .iter()
                        .any(|x| x.child_conversation_id.as_deref() == Some(cid.as_str()))
                    {
                        continue;
                    }
                }
                let role = find_json_string_key(&val, &["Role", "role"])
                    .unwrap_or_else(|| format!("Subagent #{}", idx + 1));
                let subagent_type = find_json_string_key(&val, &["TypeName", "typeName"])
                    .unwrap_or_else(|| "research".to_string());
                let prompt =
                    find_json_string_key(&val, &["Prompt", "prompt", "brief"]).unwrap_or_default();
                if !prompt.is_empty() || child_cid.is_some() {
                    items.push(SubagentRunItem {
                        id: format!("transcript-{idx}"),
                        child_conversation_id: child_cid,
                        role,
                        subagent_type,
                        model: find_json_string_key(&val, &["Model", "model"]),
                        workspace_mode: find_json_string_key(&val, &["Workspace", "workspace"]),
                        status: "completed".to_string(),
                        prompt,
                        output_summary: None,
                        started_at: SqliteStore::now_ms(),
                        finished_at: Some(SqliteStore::now_ms()),
                    });
                }
            }
        }
    }

    items
}

pub fn read_subagent_transcript_preview(child_conversation_id: &str) -> Result<String> {
    if child_conversation_id.contains("..") || child_conversation_id.contains('/') {
        anyhow::bail!("非法子会话 ID");
    }
    let transcript_path = gemini_home_dir()
        .join("antigravity-cli")
        .join("brain")
        .join(child_conversation_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    if !transcript_path.is_file() {
        return Ok("暂未找到该子智能体的本地 transcript.jsonl 日志文件。".to_string());
    }
    let content = std::fs::read_to_string(&transcript_path)?;
    let tail: Vec<&str> = content.lines().rev().take(40).collect();
    Ok(tail.into_iter().rev().collect::<Vec<_>>().join("\n"))
}

fn extract_uuid_like(s: &str) -> Option<String> {
    // Match 8-4-4-4-12 UUID
    for token in s.split(|c: char| !c.is_ascii_hexdigit() && c != '-') {
        let parts: Vec<&str> = token.split('-').collect();
        if parts.len() == 5
            && parts[0].len() == 8
            && parts[1].len() == 4
            && parts[2].len() == 4
            && parts[3].len() == 4
            && parts[4].len() == 12
        {
            return Some(token.to_string());
        }
    }
    None
}

fn find_json_string_key(val: &Value, keys: &[&str]) -> Option<String> {
    match val {
        Value::Object(map) => {
            for k in keys {
                if let Some(s) = map.get(*k).and_then(|v| v.as_str()) {
                    return Some(s.to_string());
                }
            }
            for v in map.values() {
                if let Some(found) = find_json_string_key(v, keys) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => {
            for v in arr {
                if let Some(found) = find_json_string_key(v, keys) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

pub async fn validate_plugin_via_cli(
    custom_bin: Option<&str>,
    target: &str,
    strict: bool,
) -> Result<Value> {
    let mut args = vec!["plugin", "validate", target, "--json"];
    if strict {
        args.push("--strict");
    }
    let raw = run_agy_subcommand(custom_bin, &args).await?;
    Ok(serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({ "raw": raw })))
}

pub async fn manage_mcp_via_cli(
    custom_bin: Option<&str>,
    action: &str,
    name: &str,
    command_or_url: Option<&str>,
    extra_args: &[String],
) -> Result<String> {
    let mut args: Vec<String> = vec!["mcp".to_string(), action.to_string()];
    match action {
        "add" => {
            let target = command_or_url.ok_or_else(|| anyhow::anyhow!("缺少命令或 URL"))?;
            args.push(name.to_string());
            args.push(target.to_string());
            args.extend_from_slice(extra_args);
        }
        "remove" | "enable" | "disable" => {
            args.push(name.to_string());
        }
        _ => anyhow::bail!("不支持的 MCP 操作: {action}"),
    }
    let str_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    run_agy_subcommand(custom_bin, &str_refs).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_deduplicate_agy_models_with_spinner_and_efforts() {
        let sample = "\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high             Gemini 4 Neon (High)\n\
gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)\n\
gemini-4-neon-medium           Gemini 4 Neon (Medium)\n\
gemini-4-neon-low              Gemini 4 Neon (Low)\n\
gemini-4-carbon-medium         Gemini 4 Carbon (Medium)\n\
gemini-4-carbon-high           Gemini 4 Carbon (High)\n\
gemini-4-carbon-low            Gemini 4 Carbon (Low)\n\
gemini-pro-orchestrator-neon   Orchestrator (Neon)\n\
claude-sonnet-5-5-low          Claude Sonnet 5.5 (Low)\n\
claude-sonnet-5-5-high         Claude Sonnet 5.5 (High)\n";

        let parsed = parse_and_deduplicate_models(sample);
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed[0].id, "gemini-4-neon");
        assert_eq!(parsed[0].label, "Gemini 4 Neon");
        assert_eq!(
            parsed[0].supported_efforts,
            vec!["low", "medium", "high", "xhigh"]
        );
        assert_eq!(parsed[1].id, "gemini-4-carbon");
        assert_eq!(parsed[1].supported_efforts, vec!["low", "medium", "high"]);
        assert_eq!(parsed[2].id, "gemini-pro-orchestrator-neon");
        assert!(parsed[2].supported_efforts.is_empty());
        assert_eq!(
            resolve_exact_agy_model_id(Some("gemini-4-carbon"), Some("high")).as_deref(),
            Some("gemini-4-carbon-high")
        );
    }

    #[test]
    fn test_parse_usage_and_credits_json() {
        let usage = r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","description":"Gemini 4","buckets":[{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.573,"reset_time":"2026-12-01T07:07:29Z"}]}]}}}"#;
        let credits = r#"{"status":"SUCCESS","command":{"name":"credits","data":{"remaining_credits":25,"upgrade_uri":"https://antigravity.google/g1-upgrade"}}}"#;
        let dto = parse_usage_and_credits_json(Some(usage), Some(credits));
        assert_eq!(dto.groups.len(), 1);
        assert_eq!(dto.groups[0].buckets[0].remaining_percent, 57);
        assert_eq!(dto.remaining_credits, Some(25.0));
    }
}
