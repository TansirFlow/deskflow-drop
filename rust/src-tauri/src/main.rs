#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(test)]
mod tests;
mod alerts;
mod clipboard;
#[cfg(target_os = "macos")]
mod clipboard_mac;
#[cfg(target_os = "windows")]
mod clipboard_win;
mod config;
mod drop_popup;
mod history;
mod network;
mod notifier;
mod ssh;
mod ssh_client;
mod ssh_metrics;
mod updater;
mod utils;
mod web_monitor;
mod webdav;

use alerts::{test_event, AlertEngine};
use config::{
    normalize_alert_settings, normalize_temp_theme, AlertSettings, ConfigStore, Forward, Host,
    TempTheme,
};
use history::MetricHistory;
use network::{ConnectRequest, NetworkService, Peer};
use serde_json::{json, Value};
use ssh::{HostView, SshManager};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use updater::{normalize_proxy, UpdaterService};
use web_monitor::{WebContext, WebMonitorService};

pub struct AppState {
    pub store: Arc<ConfigStore>,
    pub ssh: Arc<SshManager>,
    pub network: Arc<NetworkService>,
    pub history: Arc<Mutex<MetricHistory>>,
    pub alert_engine: Arc<Mutex<AlertEngine>>,
    pub web: Arc<WebMonitorService>,
    pub updater: Arc<UpdaterService>,
    pub app: tauri::AppHandle,
}

impl AppState {
    fn push_state(&self) {
        let _ = self.app.emit("state", snapshot(self));
    }
}

fn snapshot(state: &AppState) -> serde_json::Value {
    let config = state.store.config();
    let temp_theme = normalize_temp_theme(&config.temp_theme);
    json!({
        "info": state.store.public_info(),
        "pairingCode": config.pairing_code,
        "receiveDir": config.receive_dir,
        "peers": state.network.peers(),
        "connectedPeer": state.network.connected_peer(),
        "connecting": state.network.connecting(),
        "transfers": state.network.transfers(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "update": state.updater.snapshot(),
        "gpuColumns": config.gpu_columns,
        "tempTheme": temp_theme,
        "sshAvailable": state.ssh.available(),
        "sshRefreshSeconds": config.ssh_refresh_seconds,
        "sshHosts": state.ssh.list_hosts(),
        "sshForwards": state.ssh.list_forwards(),
        "web": state.web.status_json(config.web_monitor_enabled),
        "alerts": normalize_alert_settings(&config.alerts),
        "history": { "retentionDays": 7 }
    })
}

#[tauri::command]
fn app_state(state: State<AppState>) -> serde_json::Value {
    snapshot(&state)
}

#[tauri::command]
fn notes_get(state: State<AppState>) -> String {
    state.store.config().notes
}

#[tauri::command]
fn notes_save(state: State<AppState>, text: String) -> Result<usize, String> {
    if text.chars().count() > 200_000 {
        return Err("记事本内容过长（上限 20 万字符）".to_string());
    }
    let length = text.chars().count();
    state.store.update(|config| config.notes = text);
    state.push_state();
    Ok(length)
}

#[tauri::command]
fn ssh_host_save(state: State<AppState>, payload: Host) -> Result<HostView, String> {
    state.ssh.save_host(&payload)
}

#[tauri::command]
fn ssh_host_delete(state: State<AppState>, host_id: String) -> Result<bool, String> {
    let result = state.ssh.delete_host(&host_id)?;
    state.history.lock().unwrap().remove_host(&host_id);
    state.alert_engine.lock().unwrap().reset(&host_id);
    Ok(result)
}

#[tauri::command]
fn ssh_connect(state: State<AppState>, host_id: String) -> Result<HostView, String> {
    state.ssh.connect(&host_id)
}

#[tauri::command]
fn ssh_disconnect(state: State<AppState>, host_id: String) -> Result<bool, String> {
    Ok(state.ssh.disconnect(&host_id))
}

#[tauri::command]
async fn ssh_test(state: State<'_, AppState>, payload: Host) -> Result<serde_json::Value, String> {
    state.ssh.test_host(&payload).await
}

#[tauri::command]
async fn ssh_memory_details(
    state: State<'_, AppState>,
    host_id: String,
) -> Result<ssh_metrics::MemoryDetails, String> {
    state.ssh.memory_details(&host_id).await
}

#[tauri::command]
fn ssh_cpu_details_start(state: State<AppState>, host_id: String) -> Result<bool, String> {
    state.ssh.start_cpu_details(&host_id)
}

#[tauri::command]
fn ssh_cpu_details_stop(state: State<AppState>, host_id: String) -> Result<bool, String> {
    Ok(state.ssh.stop_cpu_details(&host_id))
}

#[tauri::command]
async fn ssh_cpu_details(
    state: State<'_, AppState>,
    host_id: String,
) -> Result<ssh_metrics::Metrics, String> {
    state.ssh.cpu_details(&host_id).await
}

#[tauri::command]
fn ssh_forward_save(state: State<AppState>, payload: Forward) -> Result<ssh::ForwardView, String> {
    state.ssh.save_forward(&payload)
}

#[tauri::command]
fn ssh_forward_delete(state: State<AppState>, rule_id: String) -> Result<bool, String> {
    state.ssh.delete_forward(&rule_id)
}

#[tauri::command]
fn ssh_forward_start(state: State<AppState>, rule_id: String) -> Result<ssh::ForwardView, String> {
    state.ssh.start_forward(&rule_id)
}

#[tauri::command]
fn ssh_forward_stop(state: State<AppState>, rule_id: String) -> Result<bool, String> {
    Ok(state.ssh.stop_forward(&rule_id))
}

#[tauri::command]
fn quick_ssh_forward(state: State<AppState>, payload: Value) -> Result<Value, String> {
    let host_id = payload.get("hostId").and_then(|value| value.as_str()).unwrap_or("");
    let host = state
        .ssh
        .hosts()
        .into_iter()
        .find(|host| host.id == host_id)
        .ok_or_else(|| "主机不存在".to_string())?;
    if state.ssh.host_state(host_id)?.status != "online" {
        return Err("请先连接该主机".to_string());
    }
    let server_port = payload.get("port").and_then(|value| value.as_u64()).unwrap_or(0);
    if server_port == 0 || server_port > 65535 {
        return Err("端口必须是 1–65535".to_string());
    }
    let used: std::collections::HashSet<u16> = state
        .ssh
        .forwards_list()
        .into_iter()
        .filter(|rule| rule.bind_host == "127.0.0.1" || rule.bind_host == "localhost")
        .map(|rule| rule.bind_port)
        .collect();
    let mut candidate = server_port as u16;
    let mut chosen = None;
    for _ in 0..200 {
        if !used.contains(&candidate)
            && std::net::TcpListener::bind(("127.0.0.1", candidate)).is_ok()
        {
            chosen = Some(candidate);
            break;
        }
        if candidate == u16::MAX {
            break;
        }
        candidate += 1;
    }
    let Some(local_port) = chosen else {
        return Err("没有找到可用的本地端口".to_string());
    };
    let saved = state.ssh.save_forward(&Forward {
        id: String::new(),
        host_id: host.id.clone(),
        name: format!("快速转发 {server_port}"),
        direction: "local".to_string(),
        bind_host: "127.0.0.1".to_string(),
        bind_port: local_port,
        target_host: "127.0.0.1".to_string(),
        target_port: server_port as u16,
        auto_start: false,
        created_at: 0,
    })?;
    if let Err(error) = state.ssh.start_forward(&saved.rule.id) {
        let _ = state.ssh.delete_forward(&saved.rule.id);
        return Err(error);
    }
    Ok(json!({ "id": saved.rule.id, "localPort": local_port, "serverPort": server_port }))
}

#[tauri::command]
fn ssh_host_reorder(state: State<AppState>, order: Vec<String>) -> Vec<HostView> {
    state.ssh.reorder_hosts(&order)
}

#[tauri::command]
fn ssh_refresh_set(state: State<AppState>, value: u32) -> u32 {
    state.ssh.set_refresh_interval(value)
}

#[tauri::command]
fn ssh_known_hosts_reset(state: State<AppState>, host_id: String) -> Result<bool, String> {
    state.ssh.reset_known_host(&host_id)
}

#[tauri::command]
fn peers_refresh(state: State<AppState>) -> Vec<Peer> {
    state.network.discover();
    state.network.peers()
}

#[tauri::command]
async fn connection_connect(state: State<'_, AppState>, payload: ConnectRequest) -> Result<Peer, String> {
    let peer = if !payload.peer_id.is_empty() {
        state.network.peers().into_iter().find(|peer| peer.peer_id == payload.peer_id)
    } else {
        None
    };
    let peer = match peer {
        Some(peer) => peer,
        None if !payload.manual_host.trim().is_empty() => {
            let host = payload.manual_host.trim().to_string();
            let port = payload
                .manual_port
                .filter(|value| *value > 0)
                .unwrap_or(state.store.config().http_port);
            if port == 0 {
                return Err("端口必须是 1–65535".to_string());
            }
            Peer {
                peer_id: format!("manual-{host}"),
                name: host.clone(),
                platform: "unknown".to_string(),
                host,
                port,
            }
        }
        None => return Err("没有找到这台设备，请手动填写 IP 地址".to_string()),
    };
    state.network.connect(peer, payload.code).await
}

#[tauri::command]
fn connection_disconnect(state: State<AppState>) {
    state.network.disconnect();
}

#[tauri::command]
async fn files_send(state: State<'_, AppState>, paths: Vec<String>) -> Result<usize, String> {
    state.network.send_files(paths).await
}

#[tauri::command]
fn drop_popup_state(state: State<AppState>) -> Value {
    match state.network.connected_peer() {
        Some(peer) => json!({ "connected": true, "peerName": peer.name }),
        None => json!({ "connected": false, "peerName": "" }),
    }
}

#[tauri::command]
fn drop_popup_open_main(state: State<AppState>) {
    drop_popup::close_popup(&state.app);
    show_main_window(&state.app);
}

#[tauri::command]
fn transfer_cancel(state: State<AppState>, id: String) {
    state.network.cancel(&id);
}

#[tauri::command]
fn folder_reveal(state: State<AppState>, id: String) -> Result<bool, String> {
    let Some(transfer) = state.network.transfers().into_iter().find(|transfer| transfer.id == id) else {
        return Ok(false);
    };
    let Some(saved_path) = transfer.saved_path else {
        return Ok(false);
    };
    if !std::path::Path::new(&saved_path).exists() {
        return Err("文件已被移动或删除".to_string());
    }
    state
        .app
        .opener()
        .reveal_item_in_dir(saved_path)
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
fn temp_theme_save(state: State<AppState>, value: TempTheme) -> TempTheme {
    let theme = normalize_temp_theme(&value);
    state.store.update(|config| config.temp_theme = theme.clone());
    state.push_state();
    theme
}

#[tauri::command]
fn gpu_columns_save(state: State<AppState>, value: u8) -> Result<u8, String> {
    if value > 4 {
        return Err("每行显卡数量无效".to_string());
    }
    state.store.update(|config| config.gpu_columns = value);
    state.push_state();
    Ok(value)
}

#[tauri::command]
fn alerts_save(state: State<AppState>, payload: AlertSettings) -> AlertSettings {
    let alerts = normalize_alert_settings(&payload);
    state.store.update(|config| config.alerts = alerts.clone());
    state.push_state();
    alerts
}

#[tauri::command]
async fn web_monitor_set(state: State<'_, AppState>, enabled: bool) -> Result<Value, String> {
    if enabled {
        state.web.start().await?;
        state.store.update(|config| config.web_monitor_enabled = true);
    } else {
        state.store.update(|config| config.web_monitor_enabled = false);
        state.web.stop();
    }
    state.push_state();
    Ok(state.web.status_json(state.store.config().web_monitor_enabled))
}

#[tauri::command]
async fn alerts_test(state: State<'_, AppState>, payload: AlertSettings) -> Result<Value, String> {
    let settings = normalize_alert_settings(&payload);
    let host_name = hostname::get()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|_| "DeskFlow Drop".to_string());
    let event = test_event(&host_name);
    Ok(notifier::send_event(&state.app, &settings, &event).await)
}

#[tauri::command]
fn window_hide(state: State<AppState>) {
    hide_main_window(&state.app);
}

#[tauri::command]
fn window_toggle_maximize(state: State<AppState>) {
    if let Some(window) = state.app.get_webview_window("main") {
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
}

#[tauri::command]
fn window_close(state: State<AppState>) {
    if let Some(window) = state.app.get_webview_window("main") {
        let _ = window.close();
    }
}

#[tauri::command]
fn update_check(state: State<AppState>) -> updater::UpdateState {
    let updater = state.updater.clone();
    tauri::async_runtime::spawn(async move {
        updater.check().await;
    });
    state.updater.snapshot()
}

#[tauri::command]
fn update_install(state: State<AppState>) -> Result<Value, String> {
    updater::install(&state.app, &state.updater)
}

#[tauri::command]
fn update_proxy_save(state: State<AppState>, value: String) -> Result<String, String> {
    let text = value.trim().trim_end_matches('/');
    let normalized = normalize_proxy(text)?;
    state.store.update(|config| config.update_proxy = normalized.clone());
    state.updater.set_proxy(&normalized);
    Ok(normalized)
}

#[tauri::command]
fn history_get(state: State<AppState>, payload: Value) -> Result<Value, String> {
    let host_id = payload.get("hostId").and_then(|value| value.as_str()).unwrap_or("");
    if !state.ssh.hosts().iter().any(|host| host.id == host_id) {
        return Err("主机不存在".to_string());
    }
    let hours = payload
        .get("hours")
        .and_then(|value| value.as_f64())
        .unwrap_or(24.0)
        .clamp(1.0, 168.0) as u64;
    let since = now_millis().saturating_sub(hours * 60 * 60 * 1000);
    let buckets = state.history.lock().unwrap().series(host_id, since);
    Ok(json!({
        "hours": hours,
        "retentionDays": 7,
        "buckets": buckets
    }))
}

fn dialog_path(path: tauri_plugin_dialog::FilePath) -> Option<String> {
    path.into_path().ok().map(|value| value.to_string_lossy().to_string())
}

#[tauri::command]
async fn ssh_key_choose(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let directory = utils::home_dir().map(|home| PathBuf::from(home).join(".ssh"));
    let mut dialog = app.dialog().file().set_title("选择 SSH 私钥");
    if let Some(directory) = directory {
        dialog = dialog.set_directory(directory);
    }
    Ok(dialog.blocking_pick_file().and_then(dialog_path))
}

#[tauri::command]
async fn files_choose(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let files = app
        .dialog()
        .file()
        .set_title("选择要发送的文件")
        .blocking_pick_files()
        .unwrap_or_default();
    Ok(files.into_iter().filter_map(dialog_path).collect())
}

#[tauri::command]
async fn folder_choose(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let Some(folder) = state
        .app
        .dialog()
        .file()
        .set_title("选择接收文件保存位置")
        .blocking_pick_folder()
        .and_then(dialog_path)
    else {
        return Ok(None);
    };
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    state.store.update(|config| config.receive_dir = folder.clone());
    state.push_state();
    Ok(Some(folder))
}

#[tauri::command]
async fn open_receive_folder(state: State<'_, AppState>) -> Result<bool, String> {
    let receive_dir = state.store.config().receive_dir;
    std::fs::create_dir_all(&receive_dir).map_err(|error| error.to_string())?;
    state
        .app
        .opener()
        .open_path(receive_dir, None::<&str>)
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
fn shell_open_url(app: tauri::AppHandle, url: String) -> Result<bool, String> {
    let parsed = url::Url::parse(&url).map_err(|_| "链接无效".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("只支持打开 http/https 链接".to_string());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
fn app_open_external(app: tauri::AppHandle, url: String) -> Result<bool, String> {
    let text = url.trim();
    if !text.to_ascii_lowercase().starts_with("https://github.com/") {
        return Err("不允许的链接".to_string());
    }
    app.opener()
        .open_url(text, None::<&str>)
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn ssh_config_export(state: State<'_, AppState>) -> Result<Option<serde_json::Value>, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let Some(path) = state
        .app
        .dialog()
        .file()
        .set_title("导出 SSH 配置")
        .set_file_name(format!("deskflow-drop-ssh-{stamp}.json"))
        .add_filter("JSON", &["json"])
        .blocking_save_file()
        .and_then(dialog_path)
    else {
        return Ok(None);
    };
    let data = state.ssh.export_config();
    let hosts = data.get("hosts").and_then(|value| value.as_array()).map(|value| value.len()).unwrap_or(0);
    let forwards = data.get("forwards").and_then(|value| value.as_array()).map(|value| value.len()).unwrap_or(0);
    std::fs::write(&path, serde_json::to_string_pretty(&data).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    Ok(Some(json!({ "path": path, "hosts": hosts, "forwards": forwards })))
}

#[tauri::command]
async fn ssh_config_import(state: State<'_, AppState>) -> Result<Option<serde_json::Value>, String> {
    let Some(path) = state
        .app
        .dialog()
        .file()
        .set_title("导入 SSH 配置")
        .add_filter("JSON", &["json"])
        .blocking_pick_file()
        .and_then(dialog_path)
    else {
        return Ok(None);
    };
    let text = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let payload: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| "无法读取配置文件，请确认是有效的 JSON".to_string())?;
    let summary = state.ssh.import_config(&payload)?;
    let mut result = json!({ "path": path });
    if let (Some(target), Some(source)) = (result.as_object_mut(), summary.as_object()) {
        for (key, value) in source {
            target.insert(key.clone(), value.clone());
        }
    }
    Ok(Some(result))
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let data_dir = std::env::var("DESKFLOW_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|_| app.path().app_data_dir().expect("无法定位应用数据目录"));
            let store = Arc::new(ConfigStore::new(data_dir.clone()));
            let ssh = Arc::new(SshManager::new(store.clone(), app.handle().clone()));
            let network = Arc::new(NetworkService::new(store.clone(), app.handle().clone()));
            let history = Arc::new(Mutex::new(MetricHistory::new(data_dir.join("metrics-history.json"))));
            {
                let host_ids: Vec<String> = store.config().ssh_hosts.iter().map(|host| host.id.clone()).collect();
                history.lock().unwrap().prune_hosts(&host_ids);
            }
            let alert_engine = Arc::new(Mutex::new(AlertEngine::new()));
            let web_port = std::env::var("DESKFLOW_WEB_PORT")
                .ok()
                .and_then(|value| value.parse::<u16>().ok())
                .filter(|value| *value > 0)
                .unwrap_or(18765);
            let web = Arc::new(WebMonitorService::new(
                web_port,
                WebContext {
                    store: store.clone(),
                    ssh: ssh.clone(),
                    history: history.clone(),
                },
                app.handle().clone(),
            ));
            let start_web = store.config().web_monitor_enabled;
            let updater = Arc::new(UpdaterService::new(
                app.handle().clone(),
                &data_dir,
                env!("CARGO_PKG_VERSION"),
                &store.config().update_proxy,
            ));
            let start_updater = cfg!(not(debug_assertions));
            {
                let hook_store = store.clone();
                let hook_app = app.handle().clone();
                let hook_history = history.clone();
                let hook_engine = alert_engine.clone();
                ssh.set_metrics_hook(Arc::new(move |hosts| {
                    hook_history.lock().unwrap().record_hosts(&hosts);
                    let settings = hook_store.config().alerts;
                    let events = hook_engine
                        .lock()
                        .unwrap()
                        .evaluate(&hosts, &settings, now_millis());
                    for event in events {
                        let app = hook_app.clone();
                        let settings = settings.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = notifier::send_event(&app, &settings, &event).await;
                        });
                    }
                }));
            }
            let flush_history = history.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    flush_history.lock().unwrap().flush();
                }
            });
            app.manage(AppState {
                store,
                ssh: ssh.clone(),
                network: network.clone(),
                history,
                alert_engine,
                web: web.clone(),
                updater: updater.clone(),
                app: app.handle().clone(),
            });
            if start_updater {
                updater.start();
            }
            let _ = setup_tray(app);
            let notification_app = app.handle().clone();
            if let Err(error) = app.handle().notification().on_action(move |action| {
                if matches!(action.action_id(), "tap" | "default") {
                    show_main_window(&notification_app);
                }
            }) {
                eprintln!("注册通知点击处理失败：{error}");
            }
            drop_popup::start(app.handle().clone());
            if let Some(window) = app.get_webview_window("main") {
                attach_window_handlers(window, app.handle().clone());
            }
            #[cfg(target_os = "macos")]
            {
                let watcher_app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        tokio::time::sleep(Duration::from_millis(300)).await;
                        if let Some(window) = watcher_app.get_webview_window("main") {
                            if window.is_minimized().unwrap_or(false) {
                                let _ = window.close();
                            }
                        }
                    }
                });
            }
            if start_web {
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = web.start().await {
                        eprintln!("Web 监控启动失败：{error}");
                    }
                });
            }
            tauri::async_runtime::spawn(async move {
                ssh.start().await;
            });
            let start_network = network.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = start_network.start().await {
                    eprintln!("{error}");
                }
            });
            let _ = &network;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_state,
            notes_get,
            notes_save,
            ssh_host_save,
            ssh_host_delete,
            ssh_connect,
            ssh_disconnect,
            ssh_test,
            ssh_memory_details,
            ssh_cpu_details_start,
            ssh_cpu_details_stop,
            ssh_cpu_details,
            ssh_forward_save,
            ssh_forward_delete,
            ssh_forward_start,
            ssh_forward_stop,
            quick_ssh_forward,
            ssh_host_reorder,
            ssh_refresh_set,
            ssh_known_hosts_reset,
            ssh_config_export,
            ssh_config_import,
            ssh_key_choose,
            files_choose,
            folder_choose,
            open_receive_folder,
            shell_open_url,
            app_open_external,
            peers_refresh,
            connection_connect,
            connection_disconnect,
            files_send,
            drop_popup_state,
            drop_popup_open_main,
            transfer_cancel,
            folder_reveal,
            temp_theme_save,
            gpu_columns_save,
            alerts_save,
            alerts_test,
            history_get,
            web_monitor_set,
            update_check,
            update_install,
            update_proxy_save,
            window_hide,
            window_toggle_maximize,
            window_close
        ])
        .build(tauri::generate_context!())
        .expect("error while building DeskFlow Drop");
    app.run(|app_handle, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            let hiding = HIDING_TO_TRAY.swap(false, Ordering::SeqCst);
            if code.is_none()
                && (hiding || app_handle.get_webview_window("main").is_none())
            {
                api.prevent_exit();
            }
        }
        tauri::RunEvent::Exit => {
            drop_popup::close_popup(app_handle);
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.network.stop();
                state.ssh.stop_all();
                state.web.stop();
                state.history.lock().unwrap().flush();
            }
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show_main_window(app_handle),
        _ => {}
    });
}

#[derive(Clone, Copy)]
struct WindowGeometry {
    width: f64,
    height: f64,
    x: f64,
    y: f64,
    maximized: bool,
}

static WINDOW_GEOMETRY: Mutex<Option<WindowGeometry>> = Mutex::new(None);
static HIDING_TO_TRAY: AtomicBool = AtomicBool::new(false);
static WINDOW_CREATING: AtomicBool = AtomicBool::new(false);

fn remember_window_geometry(window: &tauri::WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(scale) = window.scale_factor() else {
        return;
    };
    if scale <= 0.0 {
        return;
    }
    let (Ok(size), Ok(position)) = (window.inner_size(), window.outer_position()) else {
        return;
    };
    if size.width < 200 || size.height < 200 {
        return;
    }
    let size = size.to_logical::<f64>(scale);
    let position = position.to_logical::<f64>(scale);
    let maximized = window.is_maximized().unwrap_or(false);
    let mut geometry = WINDOW_GEOMETRY.lock().unwrap();
    if maximized {
        match geometry.as_mut() {
            Some(existing) => existing.maximized = true,
            None => {
                *geometry = Some(WindowGeometry {
                    width: size.width,
                    height: size.height,
                    x: position.x,
                    y: position.y,
                    maximized: true,
                });
            }
        }
    } else {
        *geometry = Some(WindowGeometry {
            width: size.width,
            height: size.height,
            x: position.x,
            y: position.y,
            maximized: false,
        });
    }
}

fn geometry_is_visible(app: &tauri::AppHandle, geometry: &WindowGeometry) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    monitors.iter().any(|monitor| {
        let scale = monitor.scale_factor();
        let origin = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        geometry.x < origin.x + size.width
            && geometry.x + geometry.width > origin.x
            && geometry.y < origin.y + size.height
            && geometry.y + geometry.height > origin.y
    })
}

fn build_main_window(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow, String> {
    let config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or_else(|| "缺少主窗口配置".to_string())?;
    let mut builder = tauri::WebviewWindowBuilder::from_config(app, &config).map_err(|error| error.to_string())?;
    if let Some(geometry) = *WINDOW_GEOMETRY.lock().unwrap() {
        builder = builder.inner_size(geometry.width, geometry.height);
        if geometry_is_visible(app, &geometry) {
            builder = builder.position(geometry.x, geometry.y);
        }
        if geometry.maximized {
            builder = builder.maximized(true);
        }
    }
    let window = builder
        .visible(true)
        .focused(true)
        .build()
        .map_err(|error| error.to_string())?;
    attach_window_handlers(window.clone(), app.clone());
    Ok(window)
}

fn attach_window_handlers(window: tauri::WebviewWindow, app: tauri::AppHandle) {
    let win = window.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { .. } => {
            remember_window_geometry(&win);
            HIDING_TO_TRAY.store(true, Ordering::SeqCst);
            #[cfg(target_os = "macos")]
            {
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
        }
        tauri::WindowEvent::Resized(_) => {
            if win.is_minimized().unwrap_or(false) {
                let _ = win.close();
            } else {
                remember_window_geometry(&win);
            }
        }
        tauri::WindowEvent::Moved(_) => remember_window_geometry(&win),
        _ => {}
    });
}

fn show_main_window(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    if WINDOW_CREATING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Some(window) = app.get_webview_window("main") {
            if window.is_minimized().unwrap_or(false) {
                let _ = window.unminimize();
            }
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            match build_main_window(&app) {
                Ok(window) => {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                Err(error) => eprintln!("创建主窗口失败：{error}"),
            }
        }
        WINDOW_CREATING.store(false, Ordering::SeqCst);
    });
}

fn hide_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        remember_window_geometry(&window);
        let _ = window.close();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示主界面", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 DeskFlow Drop", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    TrayIconBuilder::with_id("main-tray")
        .tooltip("DeskFlow Drop")
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
