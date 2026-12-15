use crate::config::{ConfigStore, Forward, Host};
use crate::ssh_client::{self, RemoteTarget, SshConnection};
use crate::ssh_metrics::{
    build_detail_monitor_script, build_detail_snapshot_script, build_memory_script,
    build_monitor_script, describe_error, describe_forward_error, extract_host_key_error,
    is_fatal_error, normalize_known_host_key, parse_jump_spec, parse_memory_details,
    parse_metrics_block, sanitize_host_record, ssh_known_host_keys, validate_forward_input,
    validate_host_input, CpuSnapshot, HostKeyInfo, MemoryDetails, Metrics,
};
use russh::ChannelMsg;
use serde::Serialize;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

const RETRY_DELAYS: [u64; 5] = [2000, 4000, 8000, 16000, 30000];
const LOG_LIMIT: usize = 2000;
const FIRST_FRAME_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_FRAME_LINES: usize = 4096;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HostView {
    #[serde(flatten)]
    pub host: Host,
    pub status: String,
    pub error: String,
    pub error_info: Option<HostKeyInfo>,
    pub metrics: Option<Metrics>,
    pub connected_at: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ForwardView {
    #[serde(flatten)]
    pub rule: Forward,
    pub status: String,
    pub error: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct SshUpdate {
    reason: String,
    host_id: String,
    available: bool,
    refresh_seconds: u32,
    hosts: Vec<HostView>,
    forwards: Vec<ForwardView>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct CpuDetailEvent {
    host_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    metrics: Option<Metrics>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Clone, Default)]
struct ConnectionInfo {
    status: String,
    error: String,
    error_info: Option<HostKeyInfo>,
    metrics: Option<Metrics>,
    connected_at: Option<u64>,
    was_online: bool,
}

struct ForwardRuntime {
    status: String,
    error: String,
    token: CancellationToken,
}

#[derive(Default)]
struct Runtime {
    connections: HashMap<String, ConnectionInfo>,
    monitor_tokens: HashMap<String, CancellationToken>,
    forwards: HashMap<String, ForwardRuntime>,
    detail_tokens: HashMap<String, CancellationToken>,
    stopped: bool,
}

type MetricsHook = Arc<dyn Fn(Vec<HostView>) + Send + Sync>;

#[derive(Clone)]
pub struct SshManager {
    store: Arc<ConfigStore>,
    app: AppHandle,
    known_hosts_path: PathBuf,
    runtime: Arc<Mutex<Runtime>>,
    metrics_hook: Arc<Mutex<Option<MetricsHook>>>,
}

impl SshManager {
    pub fn new(store: Arc<ConfigStore>, app: AppHandle) -> Self {
        let known_hosts_path = crate::ssh_metrics::default_known_hosts_path(&store.data_dir);
        Self {
            store,
            app,
            known_hosts_path,
            runtime: Arc::new(Mutex::new(Runtime::default())),
            metrics_hook: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_metrics_hook(&self, hook: MetricsHook) {
        *self.metrics_hook.lock().unwrap() = Some(hook);
    }

    pub fn available(&self) -> bool {
        true
    }

    fn config(&self) -> crate::config::AppConfig {
        self.store.config()
    }

    pub fn hosts(&self) -> Vec<Host> {
        self.config().ssh_hosts
    }

    pub fn forwards_list(&self) -> Vec<Forward> {
        self.config().ssh_forwards
    }

    pub fn refresh_seconds(&self) -> u32 {
        self.config().ssh_refresh_seconds.clamp(1, 60)
    }

    pub async fn start(&self) {
        self.emit_update("config", "");
        for host in self.hosts() {
            if host.auto_connect {
                let _ = self.connect(&host.id);
            }
        }
    }

    pub fn stop_all(&self) {
        let mut runtime = self.runtime.lock().unwrap();
        runtime.stopped = true;
        for token in runtime.monitor_tokens.values() {
            token.cancel();
        }
        for token in runtime.detail_tokens.values() {
            token.cancel();
        }
        for state in runtime.forwards.values() {
            state.token.cancel();
        }
        runtime.monitor_tokens.clear();
        runtime.detail_tokens.clear();
        runtime.forwards.clear();
        runtime.connections.clear();
    }

    pub fn list_hosts(&self) -> Vec<HostView> {
        let config = self.config();
        let runtime = self.runtime.lock().unwrap();
        config
            .ssh_hosts
            .iter()
            .map(|host| {
                let connection = runtime.connections.get(&host.id).cloned().unwrap_or(ConnectionInfo {
                    status: "offline".to_string(),
                    ..Default::default()
                });
                HostView {
                    host: host.clone(),
                    status: connection.status,
                    error: connection.error,
                    error_info: self.decorate_host_key_info(host, connection.error_info),
                    metrics: connection.metrics,
                    connected_at: connection.connected_at,
                }
            })
            .collect()
    }

    pub fn list_forwards(&self) -> Vec<ForwardView> {
        let config = self.config();
        let runtime = self.runtime.lock().unwrap();
        config
            .ssh_forwards
            .iter()
            .map(|rule| {
                let state = runtime.forwards.get(&rule.id);
                ForwardView {
                    rule: rule.clone(),
                    status: state.map(|item| item.status.clone()).unwrap_or_else(|| "stopped".to_string()),
                    error: state.map(|item| item.error.clone()).unwrap_or_default(),
                }
            })
            .collect()
    }

    pub fn host_state(&self, host_id: &str) -> Result<HostView, String> {
        self.list_hosts()
            .into_iter()
            .find(|view| view.host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())
    }

    fn emit_update(&self, reason: &str, host_id: &str) {
        let payload = SshUpdate {
            reason: reason.to_string(),
            host_id: host_id.to_string(),
            available: self.available(),
            refresh_seconds: self.refresh_seconds(),
            hosts: self.list_hosts(),
            forwards: self.list_forwards(),
        };
        let _ = self.app.emit("ssh-update", &payload);
    }

    fn decorate_host_key_info(&self, host: &Host, info: Option<HostKeyInfo>) -> Option<HostKeyInfo> {
        let mut info = info?;
        if info.kind != "hostkey" {
            return None;
        }
        let jump = parse_jump_spec(&host.jump);
        let entries: Vec<(String, u16)> = info
            .changed_host
            .split(',')
            .map(normalize_known_host_key)
            .collect();
        let mut role = String::new();
        for (changed_host, changed_port) in &entries {
            if let Some(jump) = &jump {
                if changed_host == &jump.host.to_ascii_lowercase() && *changed_port == jump.port {
                    role = "jump".to_string();
                    break;
                }
            }
            if changed_host == &host.host.to_ascii_lowercase() && *changed_port == host.port {
                role = "target".to_string();
                break;
            }
        }
        if role.is_empty() {
            for (changed_host, _) in &entries {
                if let Some(jump) = &jump {
                    if changed_host == &jump.host.to_ascii_lowercase() {
                        role = "jump".to_string();
                        break;
                    }
                }
                if changed_host == &host.host.to_ascii_lowercase() {
                    role = "target".to_string();
                    break;
                }
            }
        }
        info.changed_role = role;
        Some(info)
    }

    fn set_connection<F>(&self, host_id: &str, mutate: F)
    where
        F: FnOnce(&mut ConnectionInfo),
    {
        let mut runtime = self.runtime.lock().unwrap();
        let connection = runtime.connections.entry(host_id.to_string()).or_insert_with(|| ConnectionInfo {
            status: "offline".to_string(),
            ..Default::default()
        });
        mutate(connection);
    }

    pub fn connect(&self, host_id: &str) -> Result<HostView, String> {
        if !self.hosts().iter().any(|item| item.id == host_id) {
            return Err("主机不存在".to_string());
        }
        {
            let mut runtime = self.runtime.lock().unwrap();
            if let Some(existing) = runtime.connections.get(host_id) {
                if existing.status == "connecting" || existing.status == "online" {
                    drop(runtime);
                    return self.host_state(host_id);
                }
            }
            if let Some(token) = runtime.monitor_tokens.remove(host_id) {
                token.cancel();
            }
            runtime.connections.insert(
                host_id.to_string(),
                ConnectionInfo {
                    status: "connecting".to_string(),
                    ..Default::default()
                },
            );
            let token = CancellationToken::new();
            runtime.monitor_tokens.insert(host_id.to_string(), token.clone());
            let manager = self.clone();
            let host_id_owned = host_id.to_string();
            tauri::async_runtime::spawn(async move {
                manager.monitor_loop(host_id_owned, token).await;
            });
        }
        self.emit_update("status", host_id);
        self.host_state(host_id)
    }

    async fn wait_retry(&self, token: &CancellationToken, attempt: u32) -> bool {
        let delay = RETRY_DELAYS[(attempt.saturating_sub(1) as usize).min(RETRY_DELAYS.len() - 1)];
        tokio::select! {
            _ = token.cancelled() => false,
            _ = tokio::time::sleep(Duration::from_millis(delay)) => true,
        }
    }

    async fn monitor_loop(&self, host_id: String, token: CancellationToken) {
        let mut attempt: u32 = 0;
        loop {
            if token.is_cancelled() || self.runtime.lock().unwrap().stopped {
                return;
            }
            let Some(host) = self.hosts().into_iter().find(|item| item.id == host_id) else {
                return;
            };
            let retry_message = if attempt > 0 {
                format!("连接中断，正在重连（第 {attempt} 次）…")
            } else {
                String::new()
            };
            self.set_connection(&host_id, |connection| {
                connection.status = "connecting".to_string();
                connection.error = retry_message;
                connection.error_info = None;
                connection.metrics = None;
                connection.connected_at = None;
                connection.was_online = false;
            });
            self.emit_update("status", &host_id);

            let script = build_monitor_script(self.refresh_seconds());
            let result = tokio::select! {
                _ = token.cancelled() => return,
                result = ssh_client::exec_stream(&host, &self.known_hosts_path, &script) => result,
            };
            let mut exec = match result {
                Ok(exec) => exec,
                Err(raw) => {
                    if token.is_cancelled() {
                        return;
                    }
                    let message = describe_error(&raw);
                    let host_key_error = self.mark_failure(&host_id, &message, &raw);
                    if host_key_error.is_some() || is_fatal_error(&raw) {
                        return;
                    }
                    attempt += 1;
                    if !self.wait_retry(&token, attempt).await {
                        return;
                    }
                    continue;
                }
            };
            let mut stderr_text = String::new();
            let mut stdout = LineBuffer::default();
            let mut block: Vec<String> = Vec::new();
            let mut overflow = false;
            let mut last_cpu: Option<CpuSnapshot> = None;
            let mut online = false;
            let mut first_frame_timer = Box::pin(tokio::time::sleep(FIRST_FRAME_TIMEOUT));
            let mut end_reason: Option<String> = None;

            loop {
                tokio::select! {
                    _ = token.cancelled() => {
                        exec.disconnect().await;
                        return;
                    }
                    _ = &mut first_frame_timer, if !online => {
                        end_reason = Some("连接超时：15 秒内没有收到远端指标".to_string());
                        exec.disconnect().await;
                        break;
                    }
                    message = exec.next() => {
                        match message {
                            None => break,
                            Some(ChannelMsg::Data { data }) => {
                                for line in stdout.push(&data) {
                                    let line = line.as_str();
                                    if line == "DFD_BEGIN" {
                                        block = vec![line.to_string()];
                                        overflow = false;
                                    } else if line == "DFD_END" {
                                        if !overflow {
                                            if let Some((metrics, next_cpu)) = parse_metrics_block(&block, last_cpu.as_ref()) {
                                                if let Some(next) = next_cpu {
                                                    last_cpu = Some(next);
                                                }
                                                let was_online = self.runtime.lock().unwrap()
                                                    .connections.get(&host_id)
                                                    .map(|connection| connection.was_online)
                                                    .unwrap_or(false);
                                                self.set_connection(&host_id, |connection| {
                                                    connection.status = "online".to_string();
                                                    connection.error.clear();
                                                    connection.error_info = None;
                                                    connection.metrics = Some(metrics);
                                                    connection.connected_at = connection.connected_at.or_else(|| Some(now_millis()));
                                                    connection.was_online = true;
                                                });
                                                online = true;
                                                attempt = 0;
                                                self.emit_update("metrics", &host_id);
                                                if std::env::var_os("DESKFLOW_DEBUG").is_some() {
                                                    if let Ok(view) = self.host_state(&host_id) {
                                                        if let Some(metrics) = view.metrics {
                                                            eprintln!(
                                                                "[dfd] metrics host={} cpu={:?} cores={:?} mem={:?} gpus={} processes={}",
                                                                host_id,
                                                                metrics.cpu_percent,
                                                                metrics.cores,
                                                                metrics.memory.as_ref().map(|memory| memory.percent),
                                                                metrics.gpus.len(),
                                                                metrics.processes.len()
                                                            );
                                                        }
                                                    }
                                                }
                                                self.emit_metrics_hook();
                                                if !was_online {
                                                    self.start_auto_forwards(&host_id);
                                                }
                                            }
                                        }
                                        block.clear();
                                        overflow = false;
                                    } else if line.starts_with("DFD_") {
                                        if block.len() >= MAX_FRAME_LINES {
                                            overflow = true;
                                        } else {
                                            block.push(line.to_string());
                                        }
                                    }
                                }
                            }
                            Some(ChannelMsg::ExtendedData { data, .. }) => append_stderr_text(&mut stderr_text, &data),
                            Some(ChannelMsg::Close) => break,
                            Some(_) => {}
                        }
                    }
                }
            }
            exec.disconnect().await;
            if token.is_cancelled() {
                return;
            }
            let message = match end_reason {
                Some(reason) => reason,
                None => describe_error(if stderr_text.is_empty() { "SSH 连接已退出" } else { &stderr_text }),
            };
            let raw = if stderr_text.is_empty() { message.clone() } else { stderr_text };
            let host_key_error = self.mark_failure(&host_id, &message, &raw);
            if host_key_error.is_some() || is_fatal_error(&raw) {
                return;
            }
            attempt += 1;
            if !self.wait_retry(&token, attempt).await {
                return;
            }
        }
    }

    fn emit_metrics_hook(&self) {
        let hook = self.metrics_hook.lock().unwrap().clone();
        if let Some(hook) = hook {
            hook(self.list_hosts());
        }
    }

    fn mark_failure(&self, host_id: &str, message: &str, raw: &str) -> Option<HostKeyInfo> {
        let known_hosts = fs::read_to_string(&self.known_hosts_path).unwrap_or_default();
        let info = extract_host_key_error(raw, &known_hosts);
        self.set_connection(host_id, |connection| {
            connection.status = "error".to_string();
            connection.error = message.to_string();
            connection.metrics = None;
            connection.error_info = info.clone();
            connection.connected_at = None;
            connection.was_online = false;
        });
        self.emit_update("status", host_id);
        info
    }

    pub fn disconnect(&self, host_id: &str) -> bool {
        {
            let mut runtime = self.runtime.lock().unwrap();
            if let Some(token) = runtime.monitor_tokens.remove(host_id) {
                token.cancel();
            }
            runtime.connections.remove(host_id);
        }
        self.stop_forwards_for_host(host_id);
        self.emit_update("status", host_id);
        true
    }

    pub fn save_host(&self, input: &Host) -> Result<HostView, String> {
        let existing = if input.id.is_empty() {
            None
        } else {
            self.hosts().into_iter().find(|host| host.id == input.id)
        };
        if !input.id.is_empty() && existing.is_none() {
            return Err("主机不存在".to_string());
        }
        let clean = validate_host_input(input)?;
        let host = Host {
            id: existing
                .as_ref()
                .map(|host| host.id.clone())
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            created_at: existing
                .as_ref()
                .map(|host| host.created_at)
                .filter(|value| *value > 0)
                .unwrap_or_else(now_millis),
            ..clean
        };
        if let Some(existing) = &existing {
            let changed = existing.host != host.host
                || existing.port != host.port
                || existing.username != host.username
                || existing.jump != host.jump
                || existing.auth_type != host.auth_type
                || existing.key_path != host.key_path;
            if changed && self.runtime.lock().unwrap().connections.contains_key(&host.id) {
                self.disconnect(&host.id);
            }
        }
        let hosts: Vec<Host> = match &existing {
            Some(existing) => self
                .hosts()
                .into_iter()
                .map(|item| if item.id == existing.id { host.clone() } else { item })
                .collect(),
            None => {
                let mut hosts = self.hosts();
                hosts.push(host.clone());
                hosts
            }
        };
        self.store.update(|config| config.ssh_hosts = hosts);
        self.emit_update("config", "");
        self.host_state(&host.id)
    }

    pub fn reorder_hosts(&self, order: &[String]) -> Vec<HostView> {
        let hosts = self.hosts();
        let mut by_id: HashMap<String, Host> = hosts.iter().map(|host| (host.id.clone(), host.clone())).collect();
        let mut next: Vec<Host> = Vec::new();
        for id in order {
            if let Some(host) = by_id.remove(id) {
                next.push(host);
            }
        }
        for host in hosts {
            if by_id.remove(&host.id).is_some() {
                next.push(host);
            }
        }
        self.store.update(|config| config.ssh_hosts = next);
        self.emit_update("config", "");
        self.list_hosts()
    }

    pub fn delete_host(&self, host_id: &str) -> Result<bool, String> {
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())?;
        self.disconnect(host_id);
        let hosts: Vec<Host> = self.hosts().into_iter().filter(|item| item.id != host_id).collect();
        let mut keep_keys: HashSet<String> = HashSet::new();
        for remaining in &hosts {
            for key in ssh_known_host_keys(remaining) {
                keep_keys.insert(key.to_ascii_lowercase());
            }
        }
        let _ = self.remove_known_host_entries(&host, &[], &keep_keys, true);
        let forwards: Vec<Forward> = self
            .forwards_list()
            .into_iter()
            .filter(|rule| rule.host_id != host_id)
            .collect();
        self.store.update(|config| {
            config.ssh_hosts = hosts;
            config.ssh_forwards = forwards;
        });
        self.emit_update("config", "");
        Ok(true)
    }

    pub fn set_refresh_interval(&self, value: u32) -> u32 {
        let seconds = value.clamp(1, 60);
        self.store.update(|config| config.ssh_refresh_seconds = seconds);
        let active: Vec<String> = {
            let runtime = self.runtime.lock().unwrap();
            runtime
                .connections
                .iter()
                .filter(|(_, connection)| connection.status == "connecting" || connection.status == "online")
                .map(|(host_id, _)| host_id.clone())
                .collect()
        };
        for host_id in active {
            {
                let mut runtime = self.runtime.lock().unwrap();
                if let Some(token) = runtime.monitor_tokens.remove(&host_id) {
                    token.cancel();
                }
                runtime.connections.remove(&host_id);
            }
            let _ = self.connect(&host_id);
        }
        self.emit_update("config", "");
        seconds
    }

    pub fn export_config(&self) -> serde_json::Value {
        let hosts: Vec<_> = self
            .hosts()
            .into_iter()
            .map(|host| {
                json!({
                    "id": host.id,
                    "name": host.name,
                    "host": host.host,
                    "port": host.port,
                    "username": host.username,
                    "jump": host.jump,
                    "authType": host.auth_type,
                    "keyPath": host.key_path,
                    "gpuUserPattern": host.gpu_user_pattern,
                    "autoConnect": host.auto_connect
                })
            })
            .collect();
        let forwards: Vec<_> = self
            .forwards_list()
            .into_iter()
            .map(|rule| {
                json!({
                    "hostId": rule.host_id,
                    "name": rule.name,
                    "direction": rule.direction,
                    "bindHost": rule.bind_host,
                    "bindPort": rule.bind_port,
                    "targetHost": rule.target_host,
                    "targetPort": rule.target_port,
                    "autoStart": rule.auto_start
                })
            })
            .collect();
        json!({
            "app": "deskflow-drop",
            "kind": "ssh-config",
            "version": 1,
            "exportedAt": iso_now(),
            "hosts": hosts,
            "forwards": forwards
        })
    }

    fn host_identity(host: &Host) -> String {
        format!(
            "{}|{}|{}|{}",
            host.host.to_ascii_lowercase(),
            host.port,
            host.username,
            host.jump.to_ascii_lowercase()
        )
    }

    pub fn import_config(&self, payload: &serde_json::Value) -> Result<serde_json::Value, String> {
        let imported_hosts = payload
            .get("hosts")
            .and_then(|value| value.as_array())
            .ok_or_else(|| "导入文件格式不正确".to_string())?;
        let imported_forwards = payload
            .get("forwards")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();
        let mut existing_by_identity: HashMap<String, String> = self
            .hosts()
            .iter()
            .map(|host| (Self::host_identity(host), host.id.clone()))
            .collect();
        let mut id_map: HashMap<String, String> = HashMap::new();
        let mut added_hosts: Vec<Host> = Vec::new();
        let mut skipped_hosts = 0u32;
        for raw in imported_hosts {
            let input: Host = match serde_json::from_value(raw.clone()) {
                Ok(value) => value,
                Err(_) => {
                    skipped_hosts += 1;
                    continue;
                }
            };
            let raw_id = input.id.clone();
            let clean = match sanitize_host_record(&input) {
                Ok(value) => value,
                Err(_) => {
                    skipped_hosts += 1;
                    continue;
                }
            };
            let identity = Self::host_identity(&clean);
            if let Some(existing_id) = existing_by_identity.get(&identity) {
                if !raw_id.is_empty() {
                    id_map.insert(raw_id, existing_id.clone());
                }
                skipped_hosts += 1;
                continue;
            }
            let host = Host {
                id: uuid::Uuid::new_v4().to_string(),
                created_at: now_millis(),
                ..clean
            };
            existing_by_identity.insert(identity, host.id.clone());
            if !raw_id.is_empty() {
                id_map.insert(raw_id, host.id.clone());
            }
            added_hosts.push(host);
        }
        let mut existing_forwards: HashSet<String> = self
            .forwards_list()
            .iter()
            .map(|rule| {
                format!(
                    "{}|{}|{}|{}|{}|{}",
                    rule.host_id,
                    rule.direction,
                    rule.bind_host,
                    rule.bind_port,
                    rule.target_host,
                    rule.target_port
                )
            })
            .collect();
        let mut added_forwards: Vec<Forward> = Vec::new();
        let mut skipped_forwards = 0u32;
        for raw in imported_forwards {
            let raw_host_id = raw.get("hostId").and_then(|value| value.as_str()).unwrap_or("");
            let Some(host_id) = id_map.get(raw_host_id) else {
                skipped_forwards += 1;
                continue;
            };
            let input: Forward = match serde_json::from_value(raw.clone()) {
                Ok(value) => value,
                Err(_) => {
                    skipped_forwards += 1;
                    continue;
                }
            };
            let clean = match validate_forward_input(&input, host_id) {
                Ok(value) => value,
                Err(_) => {
                    skipped_forwards += 1;
                    continue;
                }
            };
            let key = format!(
                "{}|{}|{}|{}|{}|{}",
                clean.host_id,
                clean.direction,
                clean.bind_host,
                clean.bind_port,
                clean.target_host,
                clean.target_port
            );
            if existing_forwards.contains(&key) {
                skipped_forwards += 1;
                continue;
            }
            existing_forwards.insert(key);
            added_forwards.push(Forward {
                id: uuid::Uuid::new_v4().to_string(),
                created_at: now_millis(),
                ..clean
            });
        }
        if !added_hosts.is_empty() || !added_forwards.is_empty() {
            let existing_hosts = self.hosts();
            let existing_forward_list = self.forwards_list();
            self.store.update(|config| {
                config.ssh_hosts = existing_hosts.into_iter().chain(added_hosts.clone()).collect();
                config.ssh_forwards = existing_forward_list.into_iter().chain(added_forwards.clone()).collect();
            });
            self.emit_update("config", "");
        }
        Ok(json!({
            "hosts": added_hosts.len(),
            "forwards": added_forwards.len(),
            "skippedHosts": skipped_hosts,
            "skippedForwards": skipped_forwards
        }))
    }

    pub fn save_forward(&self, input: &Forward) -> Result<ForwardView, String> {
        if input.host_id.is_empty() || !self.hosts().iter().any(|host| host.id == input.host_id) {
            return Err("主机不存在".to_string());
        }
        let existing = if input.id.is_empty() {
            None
        } else {
            self.forwards_list().into_iter().find(|rule| rule.id == input.id)
        };
        if !input.id.is_empty() && existing.is_none() {
            return Err("转发规则不存在".to_string());
        }
        let clean = validate_forward_input(input, &input.host_id)?;
        let rule = Forward {
            id: existing
                .as_ref()
                .map(|rule| rule.id.clone())
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
            created_at: existing
                .as_ref()
                .map(|rule| rule.created_at)
                .filter(|value| *value > 0)
                .unwrap_or_else(now_millis),
            ..clean
        };
        if self.runtime.lock().unwrap().forwards.contains_key(&rule.id) {
            self.stop_forward(&rule.id);
        }
        let forwards: Vec<Forward> = match &existing {
            Some(existing) => self
                .forwards_list()
                .into_iter()
                .map(|item| if item.id == existing.id { rule.clone() } else { item })
                .collect(),
            None => {
                let mut forwards = self.forwards_list();
                forwards.push(rule.clone());
                forwards
            }
        };
        self.store.update(|config| config.ssh_forwards = forwards);
        self.emit_update("config", "");
        self.forward_state(&rule.id)
    }

    pub fn delete_forward(&self, rule_id: &str) -> Result<bool, String> {
        if !self.forwards_list().iter().any(|rule| rule.id == rule_id) {
            return Err("转发规则不存在".to_string());
        }
        self.stop_forward(rule_id);
        let forwards: Vec<Forward> = self
            .forwards_list()
            .into_iter()
            .filter(|rule| rule.id != rule_id)
            .collect();
        self.store.update(|config| config.ssh_forwards = forwards);
        self.emit_update("config", "");
        Ok(true)
    }

    pub fn forward_state(&self, rule_id: &str) -> Result<ForwardView, String> {
        self.list_forwards()
            .into_iter()
            .find(|view| view.rule.id == rule_id)
            .ok_or_else(|| "转发规则不存在".to_string())
    }

    pub fn start_forward(&self, rule_id: &str) -> Result<ForwardView, String> {
        let rule = self
            .forwards_list()
            .into_iter()
            .find(|rule| rule.id == rule_id)
            .ok_or_else(|| "转发规则不存在".to_string())?;
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == rule.host_id)
            .ok_or_else(|| "转发规则所属主机不存在".to_string())?;
        let online = self
            .runtime
            .lock()
            .unwrap()
            .connections
            .get(&rule.host_id)
            .map(|connection| connection.status == "online")
            .unwrap_or(false);
        if !online {
            return Err("请先连接该主机".to_string());
        }
        {
            let runtime = self.runtime.lock().unwrap();
            if let Some(existing) = runtime.forwards.get(rule_id) {
                if existing.status == "starting" || existing.status == "running" {
                    drop(runtime);
                    return self.forward_state(rule_id);
                }
            }
        }
        let token = CancellationToken::new();
        {
            let mut runtime = self.runtime.lock().unwrap();
            if let Some(previous) = runtime.forwards.remove(rule_id) {
                previous.token.cancel();
            }
            runtime.forwards.insert(
                rule_id.to_string(),
                ForwardRuntime {
                    status: "starting".to_string(),
                    error: String::new(),
                    token: token.clone(),
                },
            );
        }
        self.emit_update("status", &rule.host_id);
        let manager = self.clone();
        let rule_id_owned = rule_id.to_string();
        tauri::async_runtime::spawn(async move {
            manager.forward_loop(rule_id_owned, host, rule, token).await;
        });
        self.forward_state(rule_id)
    }

    async fn forward_loop(&self, rule_id: String, host: Host, rule: Forward, token: CancellationToken) {
        let remote_target = if rule.direction == "remote" {
            Some(RemoteTarget {
                host: rule.target_host.clone(),
                port: rule.target_port as u16,
            })
        } else {
            None
        };
        let result = tokio::select! {
            _ = token.cancelled() => return,
            result = SshConnection::connect(&host, &self.known_hosts_path, remote_target) => result,
        };
        let connection = match result {
            Ok(connection) => Arc::new(connection),
            Err(raw) => {
                if token.is_cancelled() {
                    return;
                }
                let message = describe_forward_error(&raw);
                let message = if message.is_empty() { raw } else { message };
                self.set_forward_state(&rule_id, "error", &message, &rule.host_id);
                return;
            }
        };
        if rule.direction == "remote" {
            let bind_host = rule.bind_host.clone();
            let bind_port = rule.bind_port as u16;
            if let Err(raw) = connection.tcpip_forward(&bind_host, bind_port).await {
                connection.disconnect().await;
                let message = describe_forward_error(&raw);
                let message = if message.is_empty() { raw } else { message };
                self.set_forward_state(&rule_id, "error", &message, &rule.host_id);
                return;
            }
            self.set_forward_state(&rule_id, "running", "", &rule.host_id);
            loop {
                tokio::select! {
                    _ = token.cancelled() => {
                        connection.cancel_tcpip_forward(&bind_host, bind_port).await;
                        connection.disconnect().await;
                        return;
                    }
                    _ = tokio::time::sleep(Duration::from_millis(500)) => {
                        if connection.is_closed() {
                            self.set_forward_state(&rule_id, "error", "SSH 连接已断开，转发已停止", &rule.host_id);
                            return;
                        }
                    }
                }
            }
        }
        let bind_host = rule.bind_host.trim_matches(|character| character == '[' || character == ']');
        let listener = match tokio::net::TcpListener::bind((bind_host, rule.bind_port as u16)).await {
            Ok(listener) => listener,
            Err(error) => {
                connection.disconnect().await;
                let raw = if error.kind() == std::io::ErrorKind::AddrInUse {
                    "address already in use".to_string()
                } else {
                    format!("bind failed: {error}")
                };
                let message = describe_forward_error(&raw);
                let message = if message.is_empty() { raw } else { message };
                self.set_forward_state(&rule_id, "error", &message, &rule.host_id);
                return;
            }
        };
        self.set_forward_state(&rule_id, "running", "", &rule.host_id);
        loop {
            tokio::select! {
                _ = token.cancelled() => {
                    connection.disconnect().await;
                    return;
                }
                _ = tokio::time::sleep(Duration::from_millis(500)) => {
                    if connection.is_closed() {
                        self.set_forward_state(&rule_id, "error", "SSH 连接已断开，转发已停止", &rule.host_id);
                        return;
                    }
                }
                accepted = listener.accept() => {
                    match accepted {
                        Ok((tcp, origin)) => {
                            let connection = connection.clone();
                            let target_host = rule.target_host.clone();
                            let target_port = rule.target_port as u16;
                            tokio::spawn(async move {
                                match connection.open_direct_tcpip(&target_host, target_port, origin).await {
                                    Ok(channel) => {
                                        let mut stream = channel.into_stream();
                                        let mut tcp = tcp;
                                        if let Err(error) = tokio::io::copy_bidirectional(&mut stream, &mut tcp).await {
                                            if std::env::var_os("DESKFLOW_DEBUG").is_some() {
                                                eprintln!("[dfd] forward copy ended: {error}");
                                            }
                                        }
                                    }
                                    Err(error) => {
                                        if std::env::var_os("DESKFLOW_DEBUG").is_some() {
                                            eprintln!("[dfd] forward open failed: {error}");
                                        }
                                    }
                                }
                            });
                        }
                        Err(_) => {
                            tokio::time::sleep(Duration::from_millis(100)).await;
                        }
                    }
                }
            }
        }
    }

    fn set_forward_state(&self, rule_id: &str, status: &str, error: &str, host_id: &str) {
        {
            let mut runtime = self.runtime.lock().unwrap();
            if let Some(state) = runtime.forwards.get_mut(rule_id) {
                state.status = status.to_string();
                state.error = error.to_string();
            }
        }
        self.emit_update("status", host_id);
    }

    pub fn stop_forward(&self, rule_id: &str) -> bool {
        let host_id = {
            let mut runtime = self.runtime.lock().unwrap();
            match runtime.forwards.remove(rule_id) {
                Some(state) => {
                    state.token.cancel();
                    self.forwards_list()
                        .into_iter()
                        .find(|rule| rule.id == rule_id)
                        .map(|rule| rule.host_id)
                        .unwrap_or_default()
                }
                None => return false,
            }
        };
        self.emit_update("status", &host_id);
        true
    }

    fn stop_forwards_for_host(&self, host_id: &str) {
        let rule_ids: Vec<String> = self
            .forwards_list()
            .into_iter()
            .filter(|rule| rule.host_id == host_id)
            .map(|rule| rule.id)
            .collect();
        for rule_id in rule_ids {
            self.stop_forward(&rule_id);
        }
    }

    fn start_auto_forwards(&self, host_id: &str) {
        for rule in self.forwards_list() {
            if rule.host_id != host_id || !rule.auto_start {
                continue;
            }
            let _ = self.start_forward(&rule.id);
        }
    }

    pub fn reset_known_host(&self, host_id: &str) -> Result<bool, String> {
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())?;
        let changed_host = self
            .runtime
            .lock()
            .unwrap()
            .connections
            .get(host_id)
            .and_then(|connection| connection.error_info.as_ref())
            .map(|info| info.changed_host.clone())
            .unwrap_or_default();
        let extra_keys: Vec<String> = changed_host
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|value| value.to_string())
            .collect();
        self.disconnect(host_id);
        self.remove_known_host_entries(&host, &extra_keys, &HashSet::new(), false)?;
        Ok(true)
    }

    fn remove_known_host_entries(
        &self,
        host: &Host,
        extra_keys: &[String],
        keep_keys: &HashSet<String>,
        quiet: bool,
    ) -> Result<(), String> {
        let mut keys: HashSet<String> = HashSet::new();
        for key in ssh_known_host_keys(host).into_iter().chain(extra_keys.iter().cloned()) {
            let lower = key.trim().to_ascii_lowercase();
            if !lower.is_empty() && !keep_keys.contains(&lower) {
                keys.insert(lower);
            }
        }
        if keys.is_empty() {
            return Ok(());
        }
        let content = match fs::read_to_string(&self.known_hosts_path) {
            Ok(content) => content,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => {
                if quiet {
                    return Ok(());
                }
                return Err(error.to_string());
            }
        };
        let kept: Vec<&str> = content
            .lines()
            .filter(|line| {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    return true;
                }
                let first = trimmed.split_whitespace().next().unwrap_or("");
                let tokens: Vec<String> = first
                    .split(',')
                    .map(|token| token.trim().to_ascii_lowercase())
                    .collect();
                !tokens.iter().any(|token| keys.contains(token))
            })
            .collect();
        if kept.len() == content.lines().count() {
            return Ok(());
        }
        let serialized = kept.join("\n");
        let temporary = self.known_hosts_path.with_extension(format!(".{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| -> std::io::Result<()> {
            fs::write(&temporary, serialized.as_bytes())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600))?;
            }
            fs::rename(&temporary, &self.known_hosts_path).or_else(|_| {
                fs::write(&self.known_hosts_path, serialized.as_bytes())?;
                let _ = fs::remove_file(&temporary);
                Ok(())
            })
        })();
        if let Err(error) = result {
            let _ = fs::remove_file(&temporary);
            if !quiet {
                return Err(error.to_string());
            }
        }
        Ok(())
    }

    pub async fn test_host(&self, input: &Host) -> Result<serde_json::Value, String> {
        let host = validate_host_input(input)?;
        let command = "printf 'DFD_OK '; uname -s 2>/dev/null || echo unknown; hostname 2>/dev/null || true";
        let (code, stdout, stderr) =
            ssh_client::exec_capture(&host, &self.known_hosts_path, command, Duration::from_secs(15))
                .await
                .map_err(|raw| describe_error(&raw))?;
        if code == 0 && stdout.contains("DFD_OK") {
            Ok(json!({ "ok": true, "output": stdout.trim() }))
        } else {
            let message = describe_error(if stderr.is_empty() { &stdout } else { &stderr });
            Err(if message.is_empty() {
                format!("SSH 退出码 {code}")
            } else {
                message
            })
        }
    }

    pub async fn memory_details(&self, host_id: &str) -> Result<MemoryDetails, String> {
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())?;
        let script = build_memory_script();
        let (code, stdout, stderr) =
            ssh_client::exec_capture(&host, &self.known_hosts_path, &script, Duration::from_secs(15))
                .await
                .map_err(|raw| describe_error(&raw))?;
        if stdout.contains("DFD_MEMEND") {
            Ok(parse_memory_details(
                &stdout.lines().map(|line| line.to_string()).collect::<Vec<_>>(),
            ))
        } else {
            let message = describe_error(if stderr.is_empty() { &stdout } else { &stderr });
            Err(if message.is_empty() {
                format!("SSH 退出码 {code}")
            } else {
                message
            })
        }
    }

    pub async fn cpu_details(&self, host_id: &str) -> Result<Metrics, String> {
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())?;
        let script = build_detail_snapshot_script();
        let (code, stdout, stderr) =
            ssh_client::exec_capture(&host, &self.known_hosts_path, &script, Duration::from_secs(15))
                .await
                .map_err(|raw| describe_error(&raw))?;
        let mut block: Vec<String> = Vec::new();
        let mut overflow = false;
        let mut last_cpu: Option<CpuSnapshot> = None;
        let mut metrics: Option<Metrics> = None;
        let mut frames = 0;
        for line in stdout.lines() {
            if line == "DFD_BEGIN" {
                block = vec![line.to_string()];
                overflow = false;
            } else if line == "DFD_END" {
                if !overflow {
                    if let Some((parsed, next_cpu)) = parse_metrics_block(&block, last_cpu.as_ref()) {
                        if let Some(next) = next_cpu {
                            last_cpu = Some(next);
                        }
                        metrics = Some(parsed);
                        frames += 1;
                    }
                }
                block.clear();
                overflow = false;
            } else if line.starts_with("DFD_") {
                if block.len() >= MAX_FRAME_LINES {
                    overflow = true;
                } else {
                    block.push(line.to_string());
                }
            }
        }
        if frames >= 2 {
            return metrics.ok_or_else(|| "读取 CPU 详情失败".to_string());
        }
        let message = describe_error(if stderr.is_empty() { &stdout } else { &stderr });
        Err(if message.is_empty() { format!("SSH 退出码 {code}") } else { message })
    }

    pub fn start_cpu_details(&self, host_id: &str) -> Result<bool, String> {
        let host = self
            .hosts()
            .into_iter()
            .find(|host| host.id == host_id)
            .ok_or_else(|| "主机不存在".to_string())?;
        {
            let mut runtime = self.runtime.lock().unwrap();
            if runtime.detail_tokens.contains_key(host_id) {
                return Ok(true);
            }
            let token = CancellationToken::new();
            runtime.detail_tokens.insert(host_id.to_string(), token.clone());
            let manager = self.clone();
            let host_id_owned = host_id.to_string();
            tauri::async_runtime::spawn(async move {
                manager.detail_loop(host_id_owned, host, token).await;
            });
        }
        Ok(true)
    }

    async fn detail_loop(&self, host_id: String, host: Host, token: CancellationToken) {
        let script = build_detail_monitor_script(self.refresh_seconds());
        let result = tokio::select! {
            _ = token.cancelled() => return,
            result = ssh_client::exec_stream(&host, &self.known_hosts_path, &script) => result,
        };
        let mut exec = match result {
            Ok(exec) => exec,
            Err(raw) => {
                if !token.is_cancelled() {
                    self.emit_cpu_detail_error(&host_id, describe_error(&raw));
                    self.runtime.lock().unwrap().detail_tokens.remove(&host_id);
                }
                return;
            }
        };
        let mut stderr_text = String::new();
        let mut stdout = LineBuffer::default();
        let mut block: Vec<String> = Vec::new();
        let mut overflow = false;
        let mut last_cpu: Option<CpuSnapshot> = None;
        let mut got_frame = false;
        let mut first_frame_timer = Box::pin(tokio::time::sleep(FIRST_FRAME_TIMEOUT));
        loop {
            tokio::select! {
                _ = token.cancelled() => {
                    exec.disconnect().await;
                    return;
                }
                _ = &mut first_frame_timer, if !got_frame => {
                    self.emit_cpu_detail_error(&host_id, "CPU 详情采样超时".to_string());
                    exec.disconnect().await;
                    break;
                }
                message = exec.next() => {
                    match message {
                        None => break,
                        Some(ChannelMsg::Data { data }) => {
                            for line in stdout.push(&data) {
                                let line = line.as_str();
                                if line == "DFD_BEGIN" {
                                    block = vec![line.to_string()];
                                    overflow = false;
                                } else if line == "DFD_END" {
                                    if !overflow {
                                        if let Some((metrics, next_cpu)) = parse_metrics_block(&block, last_cpu.as_ref()) {
                                            if let Some(next) = next_cpu {
                                                last_cpu = Some(next);
                                            }
                                            got_frame = true;
                                            let _ = self.app.emit("cpu-detail", &CpuDetailEvent {
                                                host_id: host_id.clone(),
                                                metrics: Some(metrics),
                                                error: None,
                                            });
                                        }
                                    }
                                    block.clear();
                                    overflow = false;
                                } else if line.starts_with("DFD_") {
                                    if block.len() >= MAX_FRAME_LINES {
                                        overflow = true;
                                    } else {
                                        block.push(line.to_string());
                                    }
                                }
                            }
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => append_stderr_text(&mut stderr_text, &data),
                        Some(ChannelMsg::Close) => break,
                        Some(_) => {}
                    }
                }
            }
        }
        exec.disconnect().await;
        if token.is_cancelled() {
            return;
        }
        if !stderr_text.trim().is_empty() {
            self.emit_cpu_detail_error(&host_id, describe_error(&stderr_text));
        }
        self.runtime.lock().unwrap().detail_tokens.remove(&host_id);
    }

    fn emit_cpu_detail_error(&self, host_id: &str, message: String) {
        let _ = self.app.emit("cpu-detail", &CpuDetailEvent {
            host_id: host_id.to_string(),
            metrics: None,
            error: Some(message),
        });
    }

    pub fn stop_cpu_details(&self, host_id: &str) -> bool {
        let token = self.runtime.lock().unwrap().detail_tokens.remove(host_id);
        if let Some(token) = token {
            token.cancel();
            true
        } else {
            false
        }
    }
}

#[derive(Default)]
struct LineBuffer {
    pending: Vec<u8>,
}

impl LineBuffer {
    fn push(&mut self, data: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(data);
        let mut lines = Vec::new();
        while let Some(position) = self.pending.iter().position(|byte| *byte == b'\n') {
            let mut line: Vec<u8> = self.pending.drain(..=position).collect();
            if line.last() == Some(&b'\n') {
                line.pop();
            }
            if line.last() == Some(&b'\r') {
                line.pop();
            }
            lines.push(String::from_utf8_lossy(&line).to_string());
        }
        lines
    }
}

fn append_stderr_text(buffer: &mut String, data: &[u8]) {
    buffer.push_str(&String::from_utf8_lossy(data));
    if buffer.len() > LOG_LIMIT {
        let mut cut = buffer.len() - LOG_LIMIT;
        while cut < buffer.len() && !buffer.is_char_boundary(cut) {
            cut += 1;
        }
        *buffer = buffer[cut..].to_string();
    }
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn iso_now() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    format!("{seconds}")
}
