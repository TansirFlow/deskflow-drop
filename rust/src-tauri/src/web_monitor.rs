use crate::config::{normalize_temp_theme, ConfigStore};
use crate::history::MetricHistory;
use crate::ssh::SshManager;
use axum::extract::{Query, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

const INDEX_HTML: &str = include_str!("../../web/index.html");
const WEB_CSS: &str = include_str!("../../web/web.css");
const WEB_JS: &str = include_str!("../../web/web.js");

#[derive(Clone)]
pub struct WebContext {
    pub store: Arc<ConfigStore>,
    pub ssh: Arc<SshManager>,
    pub history: Arc<Mutex<MetricHistory>>,
}

#[derive(Clone)]
pub struct WebMonitorService {
    port: u16,
    running: Arc<AtomicBool>,
    error: Arc<Mutex<String>>,
    urls: Arc<Mutex<Vec<String>>>,
    handle: Arc<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    ctx: WebContext,
    _app: AppHandle,
}

impl WebMonitorService {
    pub fn new(port: u16, ctx: WebContext, app: AppHandle) -> Self {
        Self {
            port,
            running: Arc::new(AtomicBool::new(false)),
            error: Arc::new(Mutex::new(String::new())),
            urls: Arc::new(Mutex::new(Vec::new())),
            handle: Arc::new(Mutex::new(None)),
            ctx,
            _app: app,
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub fn error(&self) -> String {
        self.error.lock().unwrap().clone()
    }

    pub fn urls(&self) -> Vec<String> {
        self.urls.lock().unwrap().clone()
    }

    pub fn status_json(&self, configured: bool) -> Value {
        json!({
            "enabled": self.running(),
            "configured": configured,
            "port": self.port,
            "urls": self.urls(),
            "error": self.error()
        })
    }

    pub async fn start(&self) -> Result<Vec<String>, String> {
        if self.running() {
            return Ok(self.urls());
        }
        let listener = match tokio::net::TcpListener::bind(("0.0.0.0", self.port)).await {
            Ok(listener) => listener,
            Err(error) => {
                let message = if error.kind() == std::io::ErrorKind::AddrInUse {
                    format!("端口 {} 已被占用", self.port)
                } else {
                    error.to_string()
                };
                *self.error.lock().unwrap() = message.clone();
                return Err(message);
            }
        };
        let router = Router::new()
            .route("/", get(index_handler))
            .route("/index.html", get(index_handler))
            .route("/web.css", get(css_handler))
            .route("/web.js", get(js_handler))
            .route("/api/state", get(state_handler))
            .route("/api/memory", get(memory_handler))
            .route("/api/cpu", get(cpu_handler))
            .route("/api/history", get(history_handler))
            .fallback(fallback_handler)
            .with_state(self.clone());
        let handle = tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });
        *self.handle.lock().unwrap() = Some(handle);
        *self.error.lock().unwrap() = String::new();
        let urls: Vec<String> = local_ipv4_addresses()
            .into_iter()
            .map(|address| format!("http://{address}:{}", self.port))
            .collect();
        *self.urls.lock().unwrap() = urls;
        self.running.store(true, Ordering::Relaxed);
        Ok(self.urls())
    }

    pub fn stop(&self) {
        if let Some(handle) = self.handle.lock().unwrap().take() {
            handle.abort();
        }
        self.running.store(false, Ordering::Relaxed);
    }
}

fn public_state(ctx: &WebContext) -> Value {
    let config = ctx.store.config();
    let hosts: Vec<Value> = ctx
        .ssh
        .list_hosts()
        .into_iter()
        .map(|view| {
            json!({
                "id": view.host.id,
                "name": view.host.name,
                "host": view.host.host,
                "port": view.host.port,
                "status": view.status,
                "error": view.error,
                "connectedAt": view.connected_at,
                "metrics": view.metrics
            })
        })
        .collect();
    let forwards: Vec<Value> = ctx
        .ssh
        .list_forwards()
        .into_iter()
        .map(|view| {
            json!({
                "id": view.rule.id,
                "hostId": view.rule.host_id,
                "name": view.rule.name,
                "direction": view.rule.direction,
                "bindHost": view.rule.bind_host,
                "bindPort": view.rule.bind_port,
                "targetHost": view.rule.target_host,
                "targetPort": view.rule.target_port,
                "status": view.status,
                "error": view.error
            })
        })
        .collect();
    json!({
        "appVersion": env!("CARGO_PKG_VERSION"),
        "sshAvailable": ctx.ssh.available(),
        "sshRefreshSeconds": ctx.ssh.refresh_seconds(),
        "tempTheme": normalize_temp_theme(&config.temp_theme),
        "hosts": hosts,
        "forwards": forwards
    })
}

async fn index_handler() -> Response {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        INDEX_HTML,
    )
        .into_response()
}

async fn css_handler() -> Response {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/css; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        WEB_CSS,
    )
        .into_response()
}

async fn js_handler() -> Response {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/javascript; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        WEB_JS,
    )
        .into_response()
}

async fn state_handler(State(service): State<WebMonitorService>) -> Json<Value> {
    Json(public_state(&service.ctx))
}

fn query_host_id(params: &HashMap<String, String>) -> Result<String, (StatusCode, Json<Value>)> {
    let host_id = params.get("hostId").cloned().unwrap_or_default().trim().to_string();
    if host_id.is_empty() {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "缺少 hostId" })),
        ));
    }
    Ok(host_id)
}

async fn memory_handler(
    State(service): State<WebMonitorService>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let host_id = query_host_id(&params)?;
    match service.ctx.ssh.memory_details(&host_id).await {
        Ok(details) => Ok(Json(serde_json::to_value(details).unwrap_or(Value::Null))),
        Err(error) => Err((StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": error })))),
    }
}

async fn cpu_handler(
    State(service): State<WebMonitorService>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let host_id = query_host_id(&params)?;
    match service.ctx.ssh.cpu_details(&host_id).await {
        Ok(metrics) => Ok(Json(serde_json::to_value(metrics).unwrap_or(Value::Null))),
        Err(error) => Err((StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": error })))),
    }
}

async fn history_handler(
    State(service): State<WebMonitorService>,
    Query(params): Query<HashMap<String, String>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let host_id = query_host_id(&params)?;
    if !service.ctx.ssh.hosts().iter().any(|host| host.id == host_id) {
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "主机不存在" })),
        ));
    }
    let hours = params
        .get("hours")
        .and_then(|value| value.parse::<f64>().ok())
        .unwrap_or(24.0)
        .clamp(1.0, 168.0) as u64;
    let since = now_millis().saturating_sub(hours * 60 * 60 * 1000);
    let buckets = service.ctx.history.lock().unwrap().series(&host_id, since);
    Ok(Json(json!({
        "hours": hours,
        "retentionDays": 7,
        "buckets": buckets
    })))
}

async fn fallback_handler() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "页面不存在" }))).into_response()
}

fn local_ipv4_addresses() -> Vec<String> {
    let mut addresses = Vec::new();
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            if let if_addrs::IfAddr::V4(address) = interface.addr {
                if !address.ip.is_loopback() && !address.ip.is_unspecified() {
                    let text = address.ip.to_string();
                    if !addresses.contains(&text) {
                        addresses.push(text);
                    }
                }
            }
        }
    }
    if addresses.is_empty() {
        addresses.push(Ipv4Addr::LOCALHOST.to_string());
    }
    addresses
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
