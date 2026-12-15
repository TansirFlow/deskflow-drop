use crate::config::AlertSettings;
use crate::ssh::HostView;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AlertEvent {
    #[serde(rename = "type")]
    pub kind: String,
    pub host: AlertHost,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threshold: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_minutes: Option<u32>,
    pub timestamp: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AlertHost {
    pub id: String,
    pub name: String,
    pub address: String,
}

#[derive(Clone, Debug, Default)]
struct RuleState {
    since: Option<u64>,
    active: bool,
}

pub struct AlertEngine {
    states: HashMap<String, RuleState>,
}

impl Default for AlertEngine {
    fn default() -> Self {
        Self { states: HashMap::new() }
    }
}

impl AlertEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&mut self, host_id: &str) {
        let prefix = format!("{host_id}:");
        self.states.retain(|key, _| !key.starts_with(&prefix));
    }

    pub fn evaluate(&mut self, hosts: &[HostView], settings: &AlertSettings, now: u64) -> Vec<AlertEvent> {
        let mut events = Vec::new();
        for host in hosts {
            let mut checks: Vec<(&str, &str, &str, Option<u32>, Option<f64>, bool)> = Vec::new();
            if let Some(metrics) = &host.metrics {
                let disk = metrics
                    .disks
                    .iter()
                    .map(|disk| disk.percent)
                    .fold(None::<f64>, |best, value| Some(best.map_or(value, |current| current.max(value))));
                checks.push((
                    "cpu",
                    "CPU 使用率",
                    "%",
                    Some(settings.rules.cpu.threshold),
                    metrics.cpu_percent,
                    host.status == "online" && settings.rules.cpu.enabled,
                ));
                checks.push((
                    "memory",
                    "内存使用率",
                    "%",
                    Some(settings.rules.memory.threshold),
                    metrics.memory.as_ref().map(|memory| memory.percent),
                    host.status == "online" && settings.rules.memory.enabled,
                ));
                checks.push((
                    "disk",
                    "磁盘使用率",
                    "%",
                    Some(settings.rules.disk.threshold),
                    disk,
                    host.status == "online" && settings.rules.disk.enabled,
                ));
                checks.push((
                    "temperature",
                    "CPU 温度",
                    "°C",
                    Some(settings.rules.temperature.threshold),
                    metrics.cpu_temperature_c,
                    host.status == "online" && settings.rules.temperature.enabled,
                ));
            }
            checks.push((
                "offline",
                "离线",
                "",
                None,
                None,
                settings.rules.offline.enabled && host.host.auto_connect && host.status != "online",
            ));
            for (rule, label, unit, threshold, value, rule_enabled) in checks {
                let key = format!("{}:{rule}", host.host.id);
                let state = self.states.entry(key).or_default();
                if !settings.enabled || !rule_enabled {
                    state.since = None;
                    state.active = false;
                    continue;
                }
                let condition = if rule == "offline" {
                    true
                } else {
                    match (value, threshold) {
                        (Some(value), Some(threshold)) => value >= threshold as f64,
                        _ => false,
                    }
                };
                if !condition {
                    state.since = None;
                    state.active = false;
                    continue;
                }
                if state.since.is_none() {
                    state.since = Some(now);
                }
                let duration_minutes = if rule == "offline" {
                    settings.rules.offline.duration_minutes
                } else {
                    match rule {
                        "cpu" => settings.rules.cpu.duration_minutes,
                        "memory" => settings.rules.memory.duration_minutes,
                        "disk" => settings.rules.disk.duration_minutes,
                        "temperature" => settings.rules.temperature.duration_minutes,
                        _ => 0,
                    }
                };
                let elapsed = now.saturating_sub(state.since.unwrap_or(now));
                if !state.active && elapsed >= duration_minutes as u64 * 60_000 {
                    state.active = true;
                    events.push(AlertEvent {
                        kind: "alert".to_string(),
                        host: AlertHost {
                            id: host.host.id.clone(),
                            name: if host.host.name.is_empty() { host.host.host.clone() } else { host.host.name.clone() },
                            address: format!("{}:{}", host.host.host, host.host.port),
                        },
                        rule: Some(rule.to_string()),
                        label: Some(label.to_string()),
                        value,
                        unit: Some(unit.to_string()),
                        threshold,
                        duration_minutes: Some(duration_minutes),
                        timestamp: iso_now(),
                    });
                }
            }
        }
        events
    }
}

pub fn test_event(host_name: &str) -> AlertEvent {
    AlertEvent {
        kind: "test".to_string(),
        host: AlertHost { id: String::new(), name: host_name.to_string(), address: String::new() },
        rule: None,
        label: None,
        value: None,
        unit: None,
        threshold: None,
        duration_minutes: None,
        timestamp: iso_now(),
    }
}

pub fn format_alert(event: &AlertEvent) -> (String, String, String) {
    if event.kind == "test" {
        return (
            "DeskFlow Drop 测试通知".to_string(),
            "通知渠道配置正常，告警会按规则发送。".to_string(),
            "测试通知".to_string(),
        );
    }
    let name = if event.host.name.is_empty() { event.host.address.clone() } else { event.host.name.clone() };
    let detail = if event.rule.as_deref() == Some("offline") {
        format!("主机已离线超过 {} 分钟", event.duration_minutes.unwrap_or(0))
    } else {
        let value = event.value.unwrap_or(0.0);
        let rounded = (value * 10.0).round() / 10.0;
        format!(
            "{} {}{}（阈值 {}{}）",
            event.label.clone().unwrap_or_default(),
            rounded,
            event.unit.clone().unwrap_or_default(),
            event.threshold.unwrap_or(0),
            event.unit.clone().unwrap_or_default()
        )
    };
    let address = if event.host.address.is_empty() {
        String::new()
    } else {
        format!(" · {}", event.host.address)
    };
    (
        format!("DeskFlow Drop 告警 · {name}"),
        format!("{detail}{address}"),
        format!("{name}：{detail}"),
    )
}

pub fn webhook_payload(event: &AlertEvent, message: &str) -> Value {
    json!({
        "app": "deskflow-drop",
        "event": event.kind,
        "host": event.host,
        "rule": event.rule,
        "label": event.label.clone().unwrap_or_default(),
        "value": event.value,
        "unit": event.unit.clone().unwrap_or_default(),
        "threshold": event.threshold,
        "message": message,
        "timestamp": event.timestamp
    })
}

fn iso_now() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    format!("{seconds}")
}
