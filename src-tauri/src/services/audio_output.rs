//! Honest audio output sink detection for the player volume area.
//!
//! On Linux (PipeWire / PulseAudio via `pactl`), resolves the real sink Flow's
//! own audio stream is routed to:
//! 1. Per-app `sink-input` matching Flow's process tree (main process + child
//!    WebKitWebProcess), preferring uncorked (actively playing) streams.
//! 2. Fallback to the audio server's default sink when Flow has no active
//!    `sink-input` yet (paused / idle).
//! 3. Honest `unknown` when `pactl` is unavailable, the audio daemon is
//!    unreachable, or on platforms without a sink query backend.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioOutputSource {
    /// Matched an active PipeWire/PulseAudio `sink-input` belonging to this app.
    Stream,
    /// No active app `sink-input`; fell back to the server's default sink.
    DefaultSink,
    /// Could not determine the real output sink; never fabricated.
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioOutputKind {
    Headphones,
    Bluetooth,
    Hdmi,
    Speaker,
    Virtual,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputInfo {
    pub source: AudioOutputSource,
    pub label: Option<String>,
    pub sink_name: Option<String>,
    pub port: Option<String>,
    pub kind: AudioOutputKind,
    pub backend: Option<String>,
    pub reason: Option<String>,
}

impl AudioOutputInfo {
    pub fn unknown(reason: impl Into<String>) -> Self {
        Self {
            source: AudioOutputSource::Unknown,
            label: None,
            sink_name: None,
            port: None,
            kind: AudioOutputKind::Unknown,
            backend: None,
            reason: Some(reason.into()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedSink {
    pub index: u32,
    pub name: String,
    pub description: Option<String>,
    pub driver: Option<String>,
    pub active_port: Option<String>,
    pub active_port_description: Option<String>,
    pub device_bus: Option<String>,
    pub form_factor: Option<String>,
    pub icon_name: Option<String>,
    pub is_virtual: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedSinkInput {
    pub index: u32,
    pub sink_index: u32,
    pub corked: bool,
    pub process_id: Option<u32>,
}

/// Queries the real audio output sink for this process.
pub fn query_audio_output_sink() -> AudioOutputInfo {
    #[cfg(target_os = "linux")]
    {
        linux::query_linux_audio_output()
    }

    #[cfg(not(target_os = "linux"))]
    {
        AudioOutputInfo::unknown(
            "System sink inspection is only available on Linux (PipeWire/PulseAudio)",
        )
    }
}

pub(crate) fn classify_sink_kind(sink: &ParsedSink) -> AudioOutputKind {
    let name_lc = sink.name.to_ascii_lowercase();
    let bus_lc = sink
        .device_bus
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase();
    let form_lc = sink
        .form_factor
        .as_deref()
        .unwrap_or("")
        .to_ascii_lowercase();
    let icon_lc = sink.icon_name.as_deref().unwrap_or("").to_ascii_lowercase();
    let port_lc = sink
        .active_port_description
        .as_deref()
        .or(sink.active_port.as_deref())
        .unwrap_or("")
        .to_ascii_lowercase();

    if sink.is_virtual
        || name_lc.contains("easyeffects")
        || name_lc.contains("null")
        || name_lc.contains("loopback")
        || name_lc.contains("virtual")
    {
        return AudioOutputKind::Virtual;
    }

    if bus_lc == "bluetooth" || name_lc.starts_with("bluez_") || icon_lc.contains("bluetooth") {
        return AudioOutputKind::Bluetooth;
    }

    if port_lc.contains("headphone")
        || port_lc.contains("headset")
        || form_lc.contains("headphone")
        || form_lc.contains("headset")
        || icon_lc.contains("headphone")
        || icon_lc.contains("headset")
    {
        return AudioOutputKind::Headphones;
    }

    if port_lc.contains("hdmi")
        || port_lc.contains("displayport")
        || name_lc.contains("hdmi")
        || name_lc.contains("displayport")
    {
        return AudioOutputKind::Hdmi;
    }

    AudioOutputKind::Speaker
}

fn sink_to_info(sink: &ParsedSink, source: AudioOutputSource) -> AudioOutputInfo {
    let label = sink
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(sink.name.as_str())
        .to_string();

    let port = sink
        .active_port_description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let backend = sink.driver.as_deref().and_then(normalize_backend_name);

    AudioOutputInfo {
        source,
        label: Some(label),
        sink_name: Some(sink.name.clone()),
        port,
        kind: classify_sink_kind(sink),
        backend,
        reason: None,
    }
}

fn normalize_backend_name(driver: &str) -> Option<String> {
    let trimmed = driver.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("pipewire") {
        Some("PipeWire".to_string())
    } else if lower.contains("pulse") || lower.contains("alsa") || lower.contains("module-") {
        Some("PulseAudio".to_string())
    } else {
        Some(trimmed.to_string())
    }
}

/// Pure resolution: per-app `sink-input` -> fallback default sink -> honest `unknown`.
pub(crate) fn resolve_audio_output(
    sinks: &[ParsedSink],
    sink_inputs: &[ParsedSinkInput],
    default_sink_name: Option<&str>,
    app_pids: &HashSet<u32>,
) -> AudioOutputInfo {
    // 1. Real per-app sink-input: prefer uncorked (actively playing), then most recent index.
    let mut matching_inputs: Vec<&ParsedSinkInput> = sink_inputs
        .iter()
        .filter(|input| input.process_id.is_some_and(|pid| app_pids.contains(&pid)))
        .collect();

    matching_inputs.sort_by(|a, b| {
        // uncorked (false) before corked (true), then higher index first.
        a.corked.cmp(&b.corked).then_with(|| b.index.cmp(&a.index))
    });

    for input in matching_inputs {
        if let Some(sink) = sinks.iter().find(|s| s.index == input.sink_index) {
            return sink_to_info(sink, AudioOutputSource::Stream);
        }
    }

    // 2. Fallback: audio server's default sink.
    if let Some(default_name) = default_sink_name.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(sink) = sinks.iter().find(|s| s.name == default_name) {
            return sink_to_info(sink, AudioOutputSource::DefaultSink);
        }
    }

    // 3. Honest unknown.
    AudioOutputInfo::unknown("No active stream or matching default sink reported")
}

pub(crate) fn parse_sinks_json(raw: &str) -> Result<Vec<ParsedSink>, String> {
    let value: Value = serde_json::from_str(raw).map_err(|e| format!("Invalid sinks JSON: {e}"))?;
    let arr = value
        .as_array()
        .ok_or_else(|| "Expected JSON array for sinks".to_string())?;

    let mut sinks = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(index) = item
            .get("index")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
        else {
            continue;
        };
        let Some(name) = item
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let props = item.get("properties");
        let prop = |key: &str| -> Option<String> {
            props
                .and_then(|p| p.get(key))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
        };

        let description = item
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .or_else(|| prop("device.description"))
            .or_else(|| prop("node.nick"));

        let driver = item
            .get("driver")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let active_port = item
            .get("active_port")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let active_port_description = active_port.as_deref().and_then(|active| {
            item.get("ports")
                .and_then(Value::as_array)
                .and_then(|ports| {
                    ports.iter().find_map(|port| {
                        let port_name = port.get("name").and_then(Value::as_str)?;
                        if port_name == active {
                            port.get("description")
                                .and_then(Value::as_str)
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .map(ToString::to_string)
                        } else {
                            None
                        }
                    })
                })
        });

        let is_virtual = prop("node.virtual")
            .as_deref()
            .is_some_and(|v| v.eq_ignore_ascii_case("true"));

        sinks.push(ParsedSink {
            index,
            name: name.to_string(),
            description,
            driver,
            active_port,
            active_port_description,
            device_bus: prop("device.bus"),
            form_factor: prop("device.form_factor"),
            icon_name: prop("device.icon_name"),
            is_virtual,
        });
    }

    Ok(sinks)
}

pub(crate) fn parse_sink_inputs_json(raw: &str) -> Result<Vec<ParsedSinkInput>, String> {
    let value: Value =
        serde_json::from_str(raw).map_err(|e| format!("Invalid sink-inputs JSON: {e}"))?;
    let arr = value
        .as_array()
        .ok_or_else(|| "Expected JSON array for sink-inputs".to_string())?;

    let mut inputs = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(index) = item
            .get("index")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
        else {
            continue;
        };
        let Some(sink_index) = item
            .get("sink")
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
        else {
            continue;
        };
        let corked = item.get("corked").and_then(Value::as_bool).unwrap_or(false);
        let process_id = item
            .get("properties")
            .and_then(|p| p.get("application.process.id"))
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.trim().parse::<u32>().ok())
                    .or_else(|| v.as_u64().and_then(|n| u32::try_from(n).ok()))
            });

        inputs.push(ParsedSinkInput {
            index,
            sink_index,
            corked,
            process_id,
        });
    }

    Ok(inputs)
}

/// Plain-text fallback parser for `pactl list sinks` on older PulseAudio versions.
pub(crate) fn parse_sinks_text(raw: &str) -> Vec<ParsedSink> {
    let mut sinks = Vec::new();
    let mut current: Option<ParsedSink> = None;
    let mut port_descriptions: Vec<(String, String)> = Vec::new();
    let mut in_ports = false;

    let flush = |current: &mut Option<ParsedSink>,
                 ports: &mut Vec<(String, String)>,
                 out: &mut Vec<ParsedSink>| {
        if let Some(mut sink) = current.take() {
            if sink.active_port_description.is_none() {
                if let Some(active) = sink.active_port.as_deref() {
                    if let Some((_, desc)) = ports.iter().find(|(n, _)| n == active) {
                        sink.active_port_description = Some(desc.clone());
                    }
                }
            }
            if !sink.name.is_empty() {
                out.push(sink);
            }
        }
        ports.clear();
    };

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("Sink #") {
            flush(&mut current, &mut port_descriptions, &mut sinks);
            in_ports = false;
            if let Ok(index) = rest.trim().parse::<u32>() {
                current = Some(ParsedSink {
                    index,
                    name: String::new(),
                    description: None,
                    driver: None,
                    active_port: None,
                    active_port_description: None,
                    device_bus: None,
                    form_factor: None,
                    icon_name: None,
                    is_virtual: false,
                });
            }
            continue;
        }

        let Some(sink) = current.as_mut() else {
            continue;
        };
        let trimmed = line.trim();

        if trimmed == "Ports:" {
            in_ports = true;
            continue;
        }
        if !line.starts_with("\t\t") && !line.starts_with("        ") {
            in_ports = false;
        }

        if in_ports {
            if let Some((port_name, rest)) = trimmed.split_once(':') {
                let desc = rest.split(" (").next().unwrap_or("").trim();
                if !port_name.trim().is_empty() && !desc.is_empty() {
                    port_descriptions.push((port_name.trim().to_string(), desc.to_string()));
                }
            }
            continue;
        }

        if let Some(val) = trimmed.strip_prefix("Name:") {
            sink.name = val.trim().to_string();
        } else if let Some(val) = trimmed.strip_prefix("Description:") {
            let v = val.trim();
            if !v.is_empty() {
                sink.description = Some(v.to_string());
            }
        } else if let Some(val) = trimmed.strip_prefix("Driver:") {
            let v = val.trim();
            if !v.is_empty() {
                sink.driver = Some(v.to_string());
            }
        } else if let Some(val) = trimmed.strip_prefix("Active Port:") {
            let v = val.trim();
            if !v.is_empty() {
                sink.active_port = Some(v.to_string());
            }
        } else if let Some(val) = strip_quoted_prop(trimmed, "device.bus") {
            sink.device_bus = Some(val);
        } else if let Some(val) = strip_quoted_prop(trimmed, "device.form_factor") {
            sink.form_factor = Some(val);
        } else if let Some(val) = strip_quoted_prop(trimmed, "device.icon_name") {
            sink.icon_name = Some(val);
        } else if let Some(val) = strip_quoted_prop(trimmed, "node.virtual") {
            sink.is_virtual = val.eq_ignore_ascii_case("true");
        }
    }

    flush(&mut current, &mut port_descriptions, &mut sinks);
    sinks
}

/// Plain-text fallback parser for `pactl list sink-inputs`.
pub(crate) fn parse_sink_inputs_text(raw: &str) -> Vec<ParsedSinkInput> {
    let mut inputs = Vec::new();
    let mut current: Option<(u32, Option<u32>, bool, Option<u32>)> = None;

    let flush = |current: &mut Option<(u32, Option<u32>, bool, Option<u32>)>,
                 out: &mut Vec<ParsedSinkInput>| {
        if let Some((index, Some(sink_index), corked, process_id)) = current.take() {
            out.push(ParsedSinkInput {
                index,
                sink_index,
                corked,
                process_id,
            });
        }
    };

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("Sink Input #") {
            flush(&mut current, &mut inputs);
            if let Ok(index) = rest.trim().parse::<u32>() {
                current = Some((index, None, false, None));
            }
            continue;
        }
        let Some((_, sink_idx, corked, pid)) = current.as_mut() else {
            continue;
        };
        let trimmed = line.trim();
        if let Some(val) = trimmed.strip_prefix("Sink:") {
            *sink_idx = val.trim().parse::<u32>().ok();
        } else if let Some(val) = trimmed.strip_prefix("Corked:") {
            *corked = val.trim().eq_ignore_ascii_case("yes");
        } else if let Some(val) = strip_quoted_prop(trimmed, "application.process.id") {
            *pid = val.parse::<u32>().ok();
        }
    }

    flush(&mut current, &mut inputs);
    inputs
}

pub(crate) fn parse_default_sink_from_info(raw: &str) -> Option<String> {
    raw.lines().find_map(|line| {
        line.trim()
            .strip_prefix("Default Sink:")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    })
}

fn strip_quoted_prop(line: &str, key: &str) -> Option<String> {
    let rest = line.strip_prefix(key)?.trim_start();
    let val = rest.strip_prefix('=')?.trim();
    let unquoted = val.trim_matches('"').trim();
    if unquoted.is_empty() {
        None
    } else {
        Some(unquoted.to_string())
    }
}

/// Extracts parent PID from a Linux `/proc/<pid>/stat` line.
/// Handles process names (`comm`) containing spaces or parentheses by locating the last `)`.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn parse_proc_stat_ppid(stat_line: &str) -> Option<u32> {
    let rparen = stat_line.rfind(')')?;
    let after = stat_line.get(rparen + 1..)?.trim_start();
    // Fields after ')': state (0), ppid (1), ...
    let mut parts = after.split_whitespace();
    let _state = parts.next()?;
    parts.next()?.parse::<u32>().ok()
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::{HashMap, HashSet};
    use std::fs;
    use std::process::Command;

    use super::{
        AudioOutputInfo, parse_default_sink_from_info, parse_proc_stat_ppid,
        parse_sink_inputs_json, parse_sink_inputs_text, parse_sinks_json, parse_sinks_text,
        resolve_audio_output,
    };

    /// Collects `root_pid` and all descendant PIDs (e.g. WebKitWebProcess) via `/proc`.
    fn collect_process_tree_pids(root_pid: u32) -> HashSet<u32> {
        let mut parent_map: HashMap<u32, u32> = HashMap::new();
        if let Ok(entries) = fs::read_dir("/proc") {
            for entry in entries.flatten() {
                let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
                    continue;
                };
                if let Ok(stat) = fs::read_to_string(entry.path().join("stat")) {
                    if let Some(ppid) = parse_proc_stat_ppid(&stat) {
                        parent_map.insert(pid, ppid);
                    }
                }
            }
        }

        let mut tree = HashSet::new();
        tree.insert(root_pid);

        for &pid in parent_map.keys() {
            let mut cursor = pid;
            let mut steps = 0;
            while steps < 64 {
                if cursor == root_pid {
                    tree.insert(pid);
                    break;
                }
                let Some(&parent) = parent_map.get(&cursor) else {
                    break;
                };
                if parent == 0 || parent == cursor {
                    break;
                }
                cursor = parent;
                steps += 1;
            }
        }

        tree
    }

    fn run_pactl(args: &[&str]) -> Result<String, String> {
        let output = Command::new("pactl")
            .args(args)
            .env("LC_ALL", "C")
            .output()
            .map_err(|e| format!("pactl unavailable: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                format!("pactl exited with status {}", output.status)
            } else {
                stderr
            });
        }

        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    pub(super) fn query_linux_audio_output() -> AudioOutputInfo {
        let app_pids = collect_process_tree_pids(std::process::id());

        let default_sink = run_pactl(&["get-default-sink"])
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                run_pactl(&["info"])
                    .ok()
                    .and_then(|info| parse_default_sink_from_info(&info))
            });

        // Prefer structured JSON (`pactl -f json`, supported by PipeWire & PulseAudio >= 16).
        if let Ok(sinks_json) = run_pactl(&["-f", "json", "list", "sinks"]) {
            if let Ok(sinks) = parse_sinks_json(&sinks_json) {
                let sink_inputs = run_pactl(&["-f", "json", "list", "sink-inputs"])
                    .ok()
                    .and_then(|raw| parse_sink_inputs_json(&raw).ok())
                    .unwrap_or_default();
                return resolve_audio_output(
                    &sinks,
                    &sink_inputs,
                    default_sink.as_deref(),
                    &app_pids,
                );
            }
        }

        // Plain-text fallback for older PulseAudio `pactl`.
        match run_pactl(&["list", "sinks"]) {
            Ok(sinks_text) => {
                let sinks = parse_sinks_text(&sinks_text);
                let sink_inputs = run_pactl(&["list", "sink-inputs"])
                    .ok()
                    .map(|raw| parse_sink_inputs_text(&raw))
                    .unwrap_or_default();
                resolve_audio_output(&sinks, &sink_inputs, default_sink.as_deref(), &app_pids)
            }
            Err(_) => AudioOutputInfo::unknown("Audio server unavailable"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_SINKS_JSON: &str = r#"[
      {
        "index": 3062,
        "name": "alsa_output.pci-0000_00_1f.3.analog-stereo",
        "description": "Built-in Audio Analog Stereo",
        "driver": "PipeWire",
        "properties": {
          "device.bus": "pci",
          "device.form_factor": "internal",
          "device.icon_name": "audio-card-analog-pci"
        },
        "ports": [
          {"name": "analog-output-speaker", "description": "Speakers"},
          {"name": "analog-output-headphones", "description": "Headphones"}
        ],
        "active_port": "analog-output-speaker"
      },
      {
        "index": 8291,
        "name": "easyeffects_sink",
        "description": "Easy Effects Sink",
        "driver": "PipeWire",
        "properties": {
          "node.virtual": "true"
        },
        "ports": [],
        "active_port": null
      },
      {
        "index": 8705,
        "name": "bluez_output.9D_8F_5D_FC_E0_0E.1",
        "description": "SP-0254 SPK",
        "driver": "PipeWire",
        "properties": {
          "device.bus": "bluetooth",
          "device.form_factor": "headset",
          "device.icon_name": "audio-headset-bluetooth"
        },
        "ports": [
          {"name": "headset-output", "description": "Headset"}
        ],
        "active_port": "headset-output"
      }
    ]"#;

    const SAMPLE_SINK_INPUTS_JSON: &str = r#"[
      {
        "index": 101,
        "sink": 3062,
        "corked": true,
        "properties": {
          "application.process.id": "42001"
        }
      },
      {
        "index": 102,
        "sink": 8705,
        "corked": false,
        "properties": {
          "application.process.id": "42002"
        }
      },
      {
        "index": 103,
        "sink": 8291,
        "corked": false,
        "properties": {
          "application.process.id": "99999"
        }
      }
    ]"#;

    #[test]
    fn prefers_uncorked_per_app_sink_input_over_default_and_other_apps() {
        let sinks = parse_sinks_json(SAMPLE_SINKS_JSON).unwrap();
        let inputs = parse_sink_inputs_json(SAMPLE_SINK_INPUTS_JSON).unwrap();
        // 42001 = main app, 42002 = child WebKitWebProcess
        let pids: HashSet<u32> = [42001, 42002].into_iter().collect();

        let info = resolve_audio_output(&sinks, &inputs, Some("easyeffects_sink"), &pids);
        assert_eq!(info.source, AudioOutputSource::Stream);
        assert_eq!(info.label.as_deref(), Some("SP-0254 SPK"));
        assert_eq!(info.port.as_deref(), Some("Headset"));
        assert_eq!(info.kind, AudioOutputKind::Bluetooth);
        assert_eq!(info.backend.as_deref(), Some("PipeWire"));
        assert!(info.reason.is_none());
    }

    #[test]
    fn falls_back_to_default_sink_when_no_app_stream_matches() {
        let sinks = parse_sinks_json(SAMPLE_SINKS_JSON).unwrap();
        let inputs = parse_sink_inputs_json(SAMPLE_SINK_INPUTS_JSON).unwrap();
        let pids: HashSet<u32> = [77777].into_iter().collect();

        let info = resolve_audio_output(
            &sinks,
            &inputs,
            Some("alsa_output.pci-0000_00_1f.3.analog-stereo"),
            &pids,
        );
        assert_eq!(info.source, AudioOutputSource::DefaultSink);
        assert_eq!(info.label.as_deref(), Some("Built-in Audio Analog Stereo"));
        assert_eq!(info.port.as_deref(), Some("Speakers"));
        assert_eq!(info.kind, AudioOutputKind::Speaker);
        assert_eq!(info.backend.as_deref(), Some("PipeWire"));
    }

    #[test]
    fn returns_honest_unknown_when_neither_stream_nor_default_matches() {
        let sinks = parse_sinks_json(SAMPLE_SINKS_JSON).unwrap();
        let pids: HashSet<u32> = [77777].into_iter().collect();

        let info = resolve_audio_output(&sinks, &[], Some("nonexistent_sink"), &pids);
        assert_eq!(info.source, AudioOutputSource::Unknown);
        assert!(info.label.is_none());
        assert_eq!(info.kind, AudioOutputKind::Unknown);
        assert!(info.reason.is_some());
    }

    #[test]
    fn parses_plain_text_pactl_fallback() {
        let sinks_txt = "\
Sink #42
\tState: RUNNING
\tName: alsa_output.usb-DAC-00.analog-stereo
\tDescription: USB DAC Analog Stereo
\tDriver: module-alsa-card.c
\tPorts:
\t\tanalog-output-headphones: Headphones (type: Headphones, priority: 9900)
\tActive Port: analog-output-headphones
\tProperties:
\t\tdevice.bus = \"usb\"
\t\tdevice.form_factor = \"headphone\"
";
        let inputs_txt = "\
Sink Input #7
\tSink: 42
\tCorked: no
\tProperties:
\t\tapplication.process.id = \"5555\"
";
        let sinks = parse_sinks_text(sinks_txt);
        let inputs = parse_sink_inputs_text(inputs_txt);
        let pids: HashSet<u32> = [5555].into_iter().collect();

        let info = resolve_audio_output(&sinks, &inputs, None, &pids);
        assert_eq!(info.source, AudioOutputSource::Stream);
        assert_eq!(info.label.as_deref(), Some("USB DAC Analog Stereo"));
        assert_eq!(info.port.as_deref(), Some("Headphones"));
        assert_eq!(info.kind, AudioOutputKind::Headphones);
        assert_eq!(info.backend.as_deref(), Some("PulseAudio"));
    }

    #[test]
    fn parses_default_sink_from_pactl_info() {
        let info = "Server Name: PulseAudio (on PipeWire 1.0.5)\nDefault Sink: easyeffects_sink\n";
        assert_eq!(
            parse_default_sink_from_info(info).as_deref(),
            Some("easyeffects_sink")
        );
    }

    #[test]
    fn parses_proc_stat_ppid_with_spaces_and_parens_in_comm() {
        let line = "12345 (WebKit (Web) Process) S 9001 9001 9001 0 -1";
        assert_eq!(parse_proc_stat_ppid(line), Some(9001));
    }
}
