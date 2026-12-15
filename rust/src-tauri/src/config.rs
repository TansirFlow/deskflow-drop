use crate::utils::{home_dir, make_pairing_code};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

pub const APP_ID: &str = "deskflow-drop";
pub const DEFAULT_HTTP_PORT: u16 = 47822;
pub const DEFAULT_UDP_PORT: u16 = 47821;
pub const DEFAULT_REFRESH_SECONDS: u32 = 3;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    #[serde(default)]
    pub peer_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub code: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub jump: String,
    #[serde(default = "default_auth_type")]
    pub auth_type: String,
    #[serde(default)]
    pub key_path: String,
    #[serde(default)]
    pub gpu_user_pattern: String,
    #[serde(default)]
    pub auto_connect: bool,
    #[serde(default)]
    pub created_at: u64,
}

fn default_auth_type() -> String {
    "key".to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Forward {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub host_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_forward_direction")]
    pub direction: String,
    #[serde(default = "default_bind_host")]
    pub bind_host: String,
    #[serde(default)]
    pub bind_port: u16,
    #[serde(default = "default_bind_host")]
    pub target_host: String,
    #[serde(default)]
    pub target_port: u16,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub created_at: u64,
}

fn default_forward_direction() -> String {
    "local".to_string()
}

fn default_bind_host() -> String {
    "127.0.0.1".to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TempTheme {
    #[serde(default = "default_warn_at")]
    pub warn_at: u32,
    #[serde(default = "default_danger_at")]
    pub danger_at: u32,
    #[serde(default = "default_normal_color")]
    pub normal: String,
    #[serde(default = "default_warn_color")]
    pub warn: String,
    #[serde(default = "default_danger_color")]
    pub danger: String,
}

fn default_warn_at() -> u32 {
    65
}
fn default_danger_at() -> u32 {
    80
}
fn default_normal_color() -> String {
    "#21a179".to_string()
}
fn default_warn_color() -> String {
    "#f2994a".to_string()
}
fn default_danger_color() -> String {
    "#e05a54".to_string()
}

impl Default for TempTheme {
    fn default() -> Self {
        Self {
            warn_at: default_warn_at(),
            danger_at: default_danger_at(),
            normal: default_normal_color(),
            warn: default_warn_color(),
            danger: default_danger_color(),
        }
    }
}

fn normalize_color(value: &str, fallback: &str) -> String {
    let text = value.trim().to_ascii_lowercase();
    if text.len() == 7 && text.starts_with('#') && text[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        text
    } else {
        fallback.to_string()
    }
}

pub fn normalize_temp_theme(input: &TempTheme) -> TempTheme {
    let clamp = |value: u32| value.min(150);
    let mut theme = TempTheme {
        warn_at: clamp(input.warn_at),
        danger_at: clamp(input.danger_at),
        normal: normalize_color(&input.normal, default_normal_color().as_str()),
        warn: normalize_color(&input.warn, default_warn_color().as_str()),
        danger: normalize_color(&input.danger, default_danger_color().as_str()),
    };
    if theme.warn_at >= theme.danger_at {
        theme.warn_at = theme.danger_at.saturating_sub(5);
    }
    theme
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ThresholdRule {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub threshold: u32,
    #[serde(default)]
    pub duration_minutes: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OfflineRule {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_offline_duration")]
    pub duration_minutes: u32,
}

fn default_true() -> bool {
    true
}
fn default_offline_duration() -> u32 {
    2
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertRules {
    pub cpu: ThresholdRule,
    pub memory: ThresholdRule,
    pub disk: ThresholdRule,
    pub temperature: ThresholdRule,
    pub offline: OfflineRule,
}

impl Default for AlertRules {
    fn default() -> Self {
        Self {
            cpu: ThresholdRule { enabled: true, threshold: 90, duration_minutes: 5 },
            memory: ThresholdRule { enabled: true, threshold: 90, duration_minutes: 5 },
            disk: ThresholdRule { enabled: true, threshold: 95, duration_minutes: 10 },
            temperature: ThresholdRule { enabled: true, threshold: 90, duration_minutes: 1 },
            offline: OfflineRule { enabled: true, duration_minutes: 2 },
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct WebhookChannel {
    pub enabled: bool,
    pub url: String,
}

impl Default for WebhookChannel {
    fn default() -> Self {
        Self { enabled: false, url: String::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct SmtpChannel {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub secure: bool,
    pub user: String,
    pub password: String,
    pub from: String,
    pub to: String,
}

impl Default for SmtpChannel {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            port: 465,
            secure: true,
            user: String::new(),
            password: String::new(),
            from: String::new(),
            to: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertChannels {
    pub system: bool,
    pub webhook: WebhookChannel,
    pub smtp: SmtpChannel,
}

impl Default for AlertChannels {
    fn default() -> Self {
        Self { system: true, webhook: WebhookChannel::default(), smtp: SmtpChannel::default() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertSettings {
    pub enabled: bool,
    pub rules: AlertRules,
    pub channels: AlertChannels,
}

impl Default for AlertSettings {
    fn default() -> Self {
        Self { enabled: false, rules: AlertRules::default(), channels: AlertChannels::default() }
    }
}

fn clamp_number(value: u32, min: u32, max: u32) -> u32 {
    value.clamp(min, max)
}

fn valid_webhook(url: &str) -> String {
    let text = url.trim();
    if text.starts_with("http://") || text.starts_with("https://") {
        text.to_string()
    } else {
        String::new()
    }
}

pub fn normalize_alert_settings(input: &AlertSettings) -> AlertSettings {
    let rules = &input.rules;
    let channels = &input.channels;
    AlertSettings {
        enabled: input.enabled,
        rules: AlertRules {
            cpu: ThresholdRule {
                enabled: rules.cpu.enabled,
                threshold: clamp_number(rules.cpu.threshold, 1, 100),
                duration_minutes: clamp_number(rules.cpu.duration_minutes, 0, 1440),
            },
            memory: ThresholdRule {
                enabled: rules.memory.enabled,
                threshold: clamp_number(rules.memory.threshold, 1, 100),
                duration_minutes: clamp_number(rules.memory.duration_minutes, 0, 1440),
            },
            disk: ThresholdRule {
                enabled: rules.disk.enabled,
                threshold: clamp_number(rules.disk.threshold, 1, 100),
                duration_minutes: clamp_number(rules.disk.duration_minutes, 0, 1440),
            },
            temperature: ThresholdRule {
                enabled: rules.temperature.enabled,
                threshold: clamp_number(rules.temperature.threshold, 1, 150),
                duration_minutes: clamp_number(rules.temperature.duration_minutes, 0, 1440),
            },
            offline: OfflineRule {
                enabled: rules.offline.enabled,
                duration_minutes: clamp_number(rules.offline.duration_minutes, 1, 1440),
            },
        },
        channels: AlertChannels {
            system: channels.system,
            webhook: WebhookChannel {
                enabled: channels.webhook.enabled,
                url: valid_webhook(&channels.webhook.url),
            },
            smtp: SmtpChannel {
                enabled: channels.smtp.enabled,
                host: channels.smtp.host.trim().chars().take(255).collect(),
                port: clamp_number(channels.smtp.port as u32, 1, 65535) as u16,
                secure: channels.smtp.secure,
                user: channels.smtp.user.trim().chars().take(256).collect(),
                password: channels.smtp.password.chars().take(512).collect(),
                from: channels.smtp.from.trim().chars().take(256).collect(),
                to: channels.smtp.to.trim().chars().take(512).collect(),
            },
        },
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub peer_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub pairing_code: String,
    #[serde(default)]
    pub receive_dir: String,
    #[serde(default = "default_http_port")]
    pub http_port: u16,
    #[serde(default = "default_udp_port")]
    pub udp_port: u16,
    #[serde(default)]
    pub pairing: Option<Pairing>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub update_proxy: String,
    #[serde(default)]
    pub gpu_columns: u8,
    #[serde(default)]
    pub temp_theme: TempTheme,
    #[serde(default)]
    pub ssh_hosts: Vec<Host>,
    #[serde(default)]
    pub ssh_forwards: Vec<Forward>,
    #[serde(default)]
    pub web_monitor_enabled: bool,
    #[serde(default)]
    pub alerts: AlertSettings,
    #[serde(default = "default_refresh_seconds")]
    pub ssh_refresh_seconds: u32,
}

fn default_http_port() -> u16 {
    DEFAULT_HTTP_PORT
}
fn default_udp_port() -> u16 {
    DEFAULT_UDP_PORT
}
fn default_refresh_seconds() -> u32 {
    DEFAULT_REFRESH_SECONDS
}

fn default_platform() -> String {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
    .to_string()
}

impl Default for AppConfig {
    fn default() -> Self {
        let home = home_dir().unwrap_or_default();
        Self {
            peer_id: uuid::Uuid::new_v4().to_string(),
            name: hostname::get()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|_| "DeskFlow Drop".to_string()),
            platform: default_platform(),
            pairing_code: make_pairing_code(),
            receive_dir: Path::new(&home).join("Downloads").join("DeskFlow Drop").to_string_lossy().to_string(),
            http_port: DEFAULT_HTTP_PORT,
            udp_port: DEFAULT_UDP_PORT,
            pairing: None,
            notes: String::new(),
            update_proxy: String::new(),
            gpu_columns: 0,
            temp_theme: TempTheme::default(),
            ssh_hosts: Vec::new(),
            ssh_forwards: Vec::new(),
            web_monitor_enabled: false,
            alerts: AlertSettings::default(),
            ssh_refresh_seconds: DEFAULT_REFRESH_SECONDS,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PublicInfo {
    pub app: String,
    pub protocol: u32,
    pub peer_id: String,
    pub name: String,
    pub platform: String,
    pub http_port: u16,
}

pub struct ConfigStore {
    pub data_dir: PathBuf,
    pub file_path: PathBuf,
    config: RwLock<AppConfig>,
    fallback_receive_dir: PathBuf,
}

fn merge_value(base: &mut Value, patch: Value) {
    if let (Value::Object(base_map), Value::Object(patch_map)) = (base, patch) {
        for (key, value) in patch_map {
            match base_map.get_mut(&key) {
                Some(Value::Object(_)) if value.is_object() => merge_value(base_map.get_mut(&key).unwrap(), value),
                _ => {
                    base_map.insert(key, value);
                }
            }
        }
    }
}

impl ConfigStore {
    pub fn new(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&data_dir);
        let file_path = data_dir.join("config.json");
        let fallback_receive_dir = home_dir()
            .map(|home| Path::new(&home).join("Downloads").join("DeskFlow Drop"))
            .unwrap_or_else(|| data_dir.join("received"));
        let store = Self {
            data_dir,
            file_path,
            config: RwLock::new(AppConfig::default()),
            fallback_receive_dir,
        };
        let (config, repaired) = store.load();
        if fs::create_dir_all(&config.receive_dir).is_err() {
            let mut fallback = config.clone();
            fallback.receive_dir = store.fallback_receive_dir.to_string_lossy().to_string();
            let _ = fs::create_dir_all(&fallback.receive_dir);
            *store.config.write().unwrap() = fallback;
        } else {
            *store.config.write().unwrap() = config;
        }
        if repaired {
            store.persist();
        }
        store
    }

    fn load(&self) -> (AppConfig, bool) {
        let defaults = AppConfig::default();
        let saved = match fs::read_to_string(&self.file_path) {
            Ok(text) => match serde_json::from_str::<Value>(&text) {
                Ok(value) if value.is_object() => value,
                _ => {
                    let backup = format!("{}.broken-{}", self.file_path.display(), chrono_millis());
                    let _ = fs::rename(&self.file_path, backup);
                    return (defaults, true);
                }
            },
            Err(_) => return (defaults, true),
        };
        let mut merged = serde_json::to_value(&defaults).unwrap_or(Value::Object(Default::default()));
        merge_value(&mut merged, saved);
        let mut config: AppConfig = match serde_json::from_value(merged) {
            Ok(config) => config,
            Err(error) => {
                eprintln!("无法读取配置，使用默认值：{error}");
                let backup = format!("{}.broken-{}", self.file_path.display(), chrono_millis());
                let _ = fs::rename(&self.file_path, backup);
                return (defaults, true);
            }
        };
        let mut repaired = false;
        if config.peer_id.trim().is_empty() {
            config.peer_id = uuid::Uuid::new_v4().to_string();
            repaired = true;
        }
        if !is_valid_pairing_code(&config.pairing_code) {
            config.pairing_code = make_pairing_code();
            repaired = true;
        } else if config.pairing_code != config.pairing_code.trim().to_ascii_uppercase() {
            config.pairing_code = config.pairing_code.trim().to_ascii_uppercase();
            repaired = true;
        }
        if config.receive_dir.trim().is_empty() {
            config.receive_dir = defaults.receive_dir.clone();
            repaired = true;
        }
        if config.platform.is_empty() {
            config.platform = default_platform();
            repaired = true;
        }
        if config.ssh_refresh_seconds < 1 || config.ssh_refresh_seconds > 60 {
            config.ssh_refresh_seconds = DEFAULT_REFRESH_SECONDS;
            repaired = true;
        }
        if config.gpu_columns > 4 {
            config.gpu_columns = 0;
            repaired = true;
        }
        config.temp_theme = normalize_temp_theme(&config.temp_theme);
        config.alerts = normalize_alert_settings(&config.alerts);
        (config, repaired)
    }

    pub fn config(&self) -> AppConfig {
        self.config.read().unwrap().clone()
    }

    pub fn update<F>(&self, mutate: F) -> AppConfig
    where
        F: FnOnce(&mut AppConfig),
    {
        let next = {
            let mut config = self.config.write().unwrap();
            mutate(&mut config);
            config.clone()
        };
        self.persist_with(&next);
        next
    }

    pub fn persist(&self) {
        let config = self.config();
        self.persist_with(&config);
    }

    fn persist_with(&self, config: &AppConfig) {
        let _ = fs::create_dir_all(&self.data_dir);
        let serialized = match serde_json::to_string_pretty(config) {
            Ok(text) => text,
            Err(error) => {
                eprintln!("无法序列化配置：{error}");
                return;
            }
        };
        let temporary = self.file_path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| -> std::io::Result<()> {
            fs::write(&temporary, serialized.as_bytes())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600))?;
            }
            match fs::rename(&temporary, &self.file_path) {
                Ok(()) => Ok(()),
                Err(_) => {
                    fs::write(&self.file_path, serialized.as_bytes())?;
                    let _ = fs::remove_file(&temporary);
                    Ok(())
                }
            }
        })();
        if let Err(error) = result {
            let _ = fs::remove_file(&temporary);
            eprintln!("无法保存配置：{error}");
        }
    }

    pub fn public_info(&self) -> PublicInfo {
        let config = self.config.read().unwrap();
        PublicInfo {
            app: APP_ID.to_string(),
            protocol: 1,
            peer_id: config.peer_id.clone(),
            name: config.name.clone(),
            platform: config.platform.clone(),
            http_port: config.http_port,
        }
    }
}

fn is_valid_pairing_code(code: &str) -> bool {
    let text = code.trim();
    text.len() == 20 && text.chars().all(|character| character.is_ascii_hexdigit())
}

fn chrono_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}
