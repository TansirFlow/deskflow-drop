use crate::config::ConfigStore;
use crate::utils::{is_path_inside, safe_filename};
use axum::body::Body;
use axum::extract::{ConnectInfo, DefaultBodyLimit, OriginalUri, Query, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, ReadBuf, SeekFrom};
use tokio::net::{TcpListener, UdpSocket};
use tokio_util::io::ReaderStream;
use tokio_util::sync::CancellationToken;

const APP_ID: &str = "deskflow-drop";
const MAX_PACKET: usize = 8192;
const MAX_FILE_SIZE: u64 = 10 * 1024_u64.pow(4);
const DISCOVERY_INTERVAL: Duration = Duration::from_secs(3);
const PEER_TTL_MS: u64 = 15_000;
const MAX_STORED_TRANSFERS: usize = 200;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub peer_id: String,
    pub name: String,
    pub platform: String,
    pub host: String,
    pub port: u16,
}

#[derive(Clone)]
struct KnownPeer {
    peer: Peer,
    last_seen: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    pub id: String,
    pub direction: String,
    pub name: String,
    pub size: u64,
    pub transferred: u64,
    pub status: String,
    pub error: String,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transfer_started_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_path: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    #[serde(default)]
    pub peer_id: String,
    #[serde(default)]
    pub code: String,
    #[serde(default)]
    pub manual_host: String,
    #[serde(default)]
    pub manual_port: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryPacket {
    app: String,
    protocol: u32,
    peer_id: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    platform: String,
    #[serde(default)]
    http_port: Option<u16>,
}

struct QueuedFile {
    id: String,
    peer: Peer,
    file: String,
    name: String,
    size: u64,
    started_at: u64,
    cancelled: bool,
}

struct HashState {
    hasher: Sha256,
    transferred: u64,
    size: u64,
    last_emit: Instant,
}

struct ProgressReader<R> {
    inner: R,
    state: Arc<Mutex<HashState>>,
    network: NetworkService,
    transfer_id: String,
}

impl<R: AsyncRead + Unpin> AsyncRead for ProgressReader<R> {
    fn poll_read(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let this = self.as_mut().get_mut();
        let result = std::pin::Pin::new(&mut this.inner).poll_read(cx, buf);
        if let std::task::Poll::Ready(Ok(())) = &result {
            let after = buf.filled().len();
            if after > before {
                let data = &buf.filled()[before..after];
                let mut state = this.state.lock().unwrap();
                state.hasher.update(data);
                state.transferred += data.len() as u64;
                let should_emit = state.last_emit.elapsed() >= Duration::from_millis(100);
                if should_emit {
                    state.last_emit = Instant::now();
                }
                let transferred = state.transferred;
                let size = state.size;
                drop(state);
                if should_emit {
                    this.network.update_transfer(&this.transfer_id, |transfer| {
                        transfer.transferred = transferred;
                        transfer.size = size;
                    });
                }
            }
        }
        result
    }
}

#[derive(Clone)]
pub struct NetworkService {
    pub(crate) store: Arc<ConfigStore>,
    app: AppHandle,
    peers: Arc<Mutex<HashMap<String, KnownPeer>>>,
    connected: Arc<Mutex<Option<Peer>>>,
    connecting: Arc<AtomicBool>,
    transfers: Arc<Mutex<HashMap<String, Transfer>>>,
    uploads: Arc<Mutex<HashMap<String, CancellationToken>>>,
    downloads: Arc<Mutex<HashMap<String, CancellationToken>>>,
    send_queue: Arc<Mutex<VecDeque<QueuedFile>>>,
    draining: Arc<AtomicBool>,
    http_port: Arc<AtomicU16>,
    udp_port: u16,
    pub(crate) stop_token: CancellationToken,
    discovery_notify: Arc<tokio::sync::Notify>,
    server_handle: Arc<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    discovery_handle: Arc<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>>,
    pub(crate) http_client: reqwest::Client,
    clipboard_outgoing: Arc<Mutex<HashMap<String, crate::clipboard::OutgoingClipboard>>>,
    clipboard_incoming: Arc<Mutex<Option<crate::clipboard::IncomingClipboard>>>,
    dav_token: String,
}

impl NetworkService {
    pub fn new(store: Arc<ConfigStore>, app: AppHandle) -> Self {
        let config = store.config();
        let http_port = std::env::var("DESKFLOW_HTTP_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(config.http_port);
        let udp_port = std::env::var("DESKFLOW_UDP_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(config.udp_port);
        Self {
            store,
            app,
            peers: Arc::new(Mutex::new(HashMap::new())),
            connected: Arc::new(Mutex::new(None)),
            connecting: Arc::new(AtomicBool::new(false)),
            transfers: Arc::new(Mutex::new(HashMap::new())),
            uploads: Arc::new(Mutex::new(HashMap::new())),
            downloads: Arc::new(Mutex::new(HashMap::new())),
            send_queue: Arc::new(Mutex::new(VecDeque::new())),
            draining: Arc::new(AtomicBool::new(false)),
            http_port: Arc::new(AtomicU16::new(http_port)),
            udp_port,
            stop_token: CancellationToken::new(),
            discovery_notify: Arc::new(tokio::sync::Notify::new()),
            server_handle: Arc::new(Mutex::new(None)),
            discovery_handle: Arc::new(Mutex::new(None)),
            http_client: build_lan_http_client(),
            clipboard_outgoing: Arc::new(Mutex::new(HashMap::new())),
            clipboard_incoming: Arc::new(Mutex::new(None)),
            dav_token: uuid::Uuid::new_v4().to_string().replace('-', ""),
        }
    }

    fn changed(&self) {
        let _ = self.app.emit("network-changed", json!({}));
    }

    pub fn http_port(&self) -> u16 {
        self.http_port.load(Ordering::Relaxed)
    }

    pub fn dav_token(&self) -> &str {
        &self.dav_token
    }

    pub fn incoming_clipboard(&self) -> Option<crate::clipboard::IncomingClipboard> {
        self.clipboard_incoming.lock().unwrap().clone()
    }

    pub fn remember_outgoing_clipboard(&self, session: String, paths: Vec<PathBuf>) {
        let now = crate::clipboard::now_millis();
        let mut outgoing = self.clipboard_outgoing.lock().unwrap();
        outgoing.insert(
            session,
            crate::clipboard::OutgoingClipboard {
                paths,
                created_at: now,
            },
        );
        if outgoing.len() > 12 {
            let mut entries: Vec<(String, u64)> = outgoing
                .iter()
                .map(|(key, value)| (key.clone(), value.created_at))
                .collect();
            entries.sort_by_key(|(_, created_at)| *created_at);
            let remove_count = outgoing.len().saturating_sub(12);
            for (key, _) in entries.into_iter().take(remove_count) {
                outgoing.remove(&key);
            }
        }
    }

    pub fn peers(&self) -> Vec<Peer> {
        let peers = self.peers.lock().unwrap();
        let mut list: Vec<Peer> = peers.values().map(|entry| entry.peer.clone()).collect();
        list.sort_by(|a, b| a.name.cmp(&b.name));
        list
    }

    pub fn connected_peer(&self) -> Option<Peer> {
        self.connected.lock().unwrap().clone()
    }

    pub fn connecting(&self) -> bool {
        self.connecting.load(Ordering::Relaxed)
    }

    pub fn transfers(&self) -> Vec<Transfer> {
        let transfers = self.transfers.lock().unwrap();
        let mut list: Vec<Transfer> = transfers.values().cloned().collect();
        list.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        list.truncate(60);
        list
    }

    fn info(&self) -> Value {
        let config = self.store.config();
        json!({
            "app": APP_ID,
            "protocol": 1,
            "peerId": config.peer_id,
            "name": config.name,
            "platform": config.platform,
            "httpPort": self.http_port()
        })
    }

    pub async fn start(&self) -> Result<(), String> {
        let listener = TcpListener::bind(("0.0.0.0", self.http_port()))
            .await
            .map_err(|error| format!("无法启动传输服务：{error}"))?;
        let actual = listener.local_addr().map_err(|error| error.to_string())?.port();
        self.http_port.store(actual, Ordering::Relaxed);
        let router = Router::new()
            .route("/api/health", get(health_handler))
            .route("/api/verify", get(verify_handler))
            .route("/api/upload", post(upload_handler))
            .route("/api/clipboard/manifest", post(clipboard_manifest_handler))
            .route("/api/clipboard/content", get(clipboard_content_handler))
            .route("/dav/{*path}", any(dav_handler))
            .layer(DefaultBodyLimit::max(crate::clipboard::MAX_CLIPBOARD_MANIFEST_BYTES))
            .with_state(self.clone());
        let make = router.into_make_service_with_connect_info::<SocketAddr>();
        let handle = tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, make).await;
        });
        *self.server_handle.lock().unwrap() = Some(handle);
        if self.udp_port != 0 {
            let service = self.clone();
            let handle = tauri::async_runtime::spawn(async move {
                service.discovery_loop().await;
            });
            *self.discovery_handle.lock().unwrap() = Some(handle);
            self.discovery_notify.notify_one();
        }
        self.changed();
        crate::clipboard::start_watcher(self.clone());
        if let Some(pairing) = self.store.config().pairing {
            if pairing.host != "" && pairing.code != "" {
                let peer = Peer {
                    peer_id: pairing.peer_id,
                    name: pairing.name,
                    platform: pairing.platform,
                    host: pairing.host,
                    port: pairing.port,
                };
                let _ = self.connect(peer, pairing.code).await;
            }
        }
        Ok(())
    }

    pub fn stop(&self) {
        self.stop_token.cancel();
        crate::clipboard::shutdown(self);
        for (_, token) in self.uploads.lock().unwrap().iter() {
            token.cancel();
        }
        for (_, token) in self.downloads.lock().unwrap().iter() {
            token.cancel();
        }
        if let Some(handle) = self.server_handle.lock().unwrap().take() {
            handle.abort();
        }
        if let Some(handle) = self.discovery_handle.lock().unwrap().take() {
            handle.abort();
        }
    }

    pub fn discover(&self) {
        self.discovery_notify.notify_one();
    }

    fn remember_peer(&self, packet: &DiscoveryPacket, host: &str) {
        let Some(port) = packet.http_port.filter(|value| *value > 0) else {
            return;
        };
        let config = self.store.config();
        if packet.peer_id == config.peer_id {
            return;
        }
        let peer = Peer {
            peer_id: packet.peer_id.clone(),
            name: if packet.name.is_empty() { host.to_string() } else { packet.name.chars().take(80).collect() },
            platform: if ["darwin", "win32", "linux"].contains(&packet.platform.as_str()) {
                packet.platform.clone()
            } else {
                "unknown".to_string()
            },
            host: host.to_string(),
            port,
        };
        let mut peers = self.peers.lock().unwrap();
        let changed = match peers.get(&peer.peer_id) {
            Some(existing) => {
                existing.peer.name != peer.name
                    || existing.peer.platform != peer.platform
                    || existing.peer.host != peer.host
                    || existing.peer.port != peer.port
            }
            None => true,
        };
        peers.insert(peer.peer_id.clone(), KnownPeer { peer, last_seen: now_millis() });
        drop(peers);
        if changed {
            self.changed();
        }
    }

    fn prune_peers(&self) {
        let now = now_millis();
        let mut peers = self.peers.lock().unwrap();
        let before = peers.len();
        peers.retain(|_, entry| now.saturating_sub(entry.last_seen) <= PEER_TTL_MS);
        let changed = peers.len() != before;
        drop(peers);
        if changed {
            self.changed();
        }
    }

    async fn discovery_loop(&self) {
        let socket = match UdpSocket::bind(("0.0.0.0", self.udp_port)).await {
            Ok(socket) => socket,
            Err(error) => {
                eprintln!("无法启动设备发现：{error}");
                return;
            }
        };
        let _ = socket.set_broadcast(true);
        let mut buffer = vec![0u8; MAX_PACKET];
        let mut interval = tokio::time::interval(DISCOVERY_INTERVAL);
        interval.tick().await;
        loop {
            tokio::select! {
                _ = self.stop_token.cancelled() => break,
                _ = self.discovery_notify.notified() => {
                    self.broadcast_hello(&socket).await;
                    self.prune_peers();
                }
                _ = interval.tick() => {
                    self.broadcast_hello(&socket).await;
                    self.prune_peers();
                }
                received = socket.recv_from(&mut buffer) => {
                    let Ok((length, remote)) = received else { continue };
                    if length > MAX_PACKET { continue; }
                    let text = String::from_utf8_lossy(&buffer[..length]);
                    let Ok(packet) = serde_json::from_str::<DiscoveryPacket>(&text) else { continue };
                    if packet.app != APP_ID || packet.protocol != 1 {
                        continue;
                    }
                    let config = self.store.config();
                    if packet.peer_id == config.peer_id {
                        continue;
                    }
                    if packet.kind == "DIRECT" {
                        self.remember_peer(&packet, &remote.ip().to_string());
                        continue;
                    }
                    if packet.kind != "HELLO" || packet.http_port.is_none() {
                        continue;
                    }
                    self.remember_peer(&packet, &remote.ip().to_string());
                    let mut direct = self.info();
                    if let Some(object) = direct.as_object_mut() {
                        object.insert("kind".to_string(), json!("DIRECT"));
                    }
                    let payload = direct.to_string().into_bytes();
                    let _ = socket.send_to(&payload, remote).await;
                }
            }
        }
    }

    async fn broadcast_hello(&self, socket: &UdpSocket) {
        if self.udp_port == 0 {
            return;
        }
        let mut hello = self.info();
        if let Some(object) = hello.as_object_mut() {
            object.insert("kind".to_string(), json!("HELLO"));
        }
        let payload = hello.to_string().into_bytes();
        let _ = socket
            .send_to(&payload, SocketAddr::from(([255, 255, 255, 255], self.udp_port)))
            .await;
        for address in broadcast_addresses() {
            let _ = socket.send_to(&payload, SocketAddr::from((address, self.udp_port))).await;
        }
    }

    pub async fn connect(&self, mut peer: Peer, code: String) -> Result<Peer, String> {
        if self.connecting() {
            return Err("正在连接，请稍候".to_string());
        }
        if peer.host.trim().is_empty() || peer.port == 0 {
            return Err("设备地址无效".to_string());
        }
        let code: String = code
            .chars()
            .filter(|character| character.is_ascii_alphanumeric())
            .collect::<String>()
            .to_ascii_uppercase();
        if code.len() != 20 {
            return Err("请输入完整的 20 位配对码".to_string());
        }
        peer.host = peer.host.trim().to_string();
        self.connecting.store(true, Ordering::Relaxed);
        self.changed();
        let previous = self.connected.lock().unwrap().clone();
        let result = self.verify(&peer, &code).await;
        self.connecting.store(false, Ordering::Relaxed);
        match result {
            Ok(info_peer) => {
                *self.connected.lock().unwrap() = Some(info_peer.clone());
                let pairing = crate::config::Pairing {
                    peer_id: info_peer.peer_id.clone(),
                    name: info_peer.name.clone(),
                    platform: info_peer.platform.clone(),
                    host: peer.host.clone(),
                    port: peer.port,
                    code,
                };
                self.store.update(|config| config.pairing = Some(pairing));
                self.changed();
                Ok(info_peer)
            }
            Err(error) => {
                if let Some(previous) = previous {
                    if previous.peer_id == peer.peer_id {
                        *self.connected.lock().unwrap() = None;
                    } else {
                        *self.connected.lock().unwrap() = Some(previous);
                    }
                }
                self.changed();
                Err(error)
            }
        }
    }

    async fn verify(&self, peer: &Peer, code: &str) -> Result<Peer, String> {
        let config = self.store.config();
        let url = format!("http://{}:{}/api/verify", url_host(&peer.host), peer.port);
        let request = self
            .http_client
            .get(url)
            .timeout(Duration::from_secs(5))
            .header("Authorization", format!("Bearer {code}"))
            .header("X-Peer-Id", config.peer_id)
            .header("X-Peer-Name", urlencoding::encode(&config.name).to_string())
            .header("X-Peer-Platform", config.platform)
            .header("X-Peer-Port", self.http_port().to_string())
            .header("X-Pairing-Code", config.pairing_code);
        let response = request
            .send()
            .await
            .map_err(|error| format_network_error(&error.to_string()))?;
        let status = response.status();
        let body: Value = response.json().await.map_err(|_| "对方返回了无法识别的响应".to_string())?;
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err("配对码不正确，请检查后重试".to_string());
        }
        if !status.is_success() || body.get("ok").and_then(|value| value.as_bool()) != Some(true) {
            return Err("对方没有响应，请确认两台电脑都打开了工具".to_string());
        }
        let info = body.get("info").cloned().unwrap_or(Value::Null);
        let peer_id = info.get("peerId").and_then(|value| value.as_str()).unwrap_or("").to_string();
        if peer_id.is_empty() {
            return Err("对方返回的设备信息无效".to_string());
        }
        let name = info
            .get("name")
            .and_then(|value| value.as_str())
            .unwrap_or(&peer.host)
            .chars()
            .take(80)
            .collect::<String>();
        let platform = info
            .get("platform")
            .and_then(|value| value.as_str())
            .filter(|value| ["darwin", "win32", "linux"].contains(value))
            .unwrap_or("unknown")
            .to_string();
        let connected = Peer { peer_id, name, platform, host: peer.host.clone(), port: peer.port };
        self.remember_peer(
            &DiscoveryPacket {
                app: APP_ID.to_string(),
                protocol: 1,
                peer_id: connected.peer_id.clone(),
                kind: "DIRECT".to_string(),
                name: connected.name.clone(),
                platform: connected.platform.clone(),
                http_port: Some(peer.port),
            },
            &peer.host,
        );
        Ok(connected)
    }

    fn accept_pairing(&self, headers: &HeaderMap, remote: SocketAddr) {
        let peer_id = header_text(headers, "x-peer-id").chars().take(120).collect::<String>();
        let port: u16 = header_text(headers, "x-peer-port").parse().unwrap_or(0);
        let code = header_text(headers, "x-pairing-code").to_ascii_uppercase();
        if peer_id.is_empty() || port == 0 || code.len() != 20 {
            return;
        }
        let config = self.store.config();
        if peer_id == config.peer_id {
            return;
        }
        let name = urlencoding::decode(&header_text(headers, "x-peer-name"))
            .map(|value| value.to_string())
            .unwrap_or_default();
        let platform = header_text(headers, "x-peer-platform");
        let platform = if ["darwin", "win32", "linux"].contains(&platform.as_str()) {
            platform
        } else {
            "unknown".to_string()
        };
        let host = remote.ip().to_string().trim_start_matches("::ffff:").to_string();
        if host.is_empty() {
            return;
        }
        let peer = Peer {
            peer_id,
            name: if name.is_empty() { host.clone() } else { name.chars().take(80).collect() },
            platform,
            host,
            port,
        };
        let pairing = crate::config::Pairing {
            peer_id: peer.peer_id.clone(),
            name: peer.name.clone(),
            platform: peer.platform.clone(),
            host: peer.host.clone(),
            port: peer.port,
            code,
        };
        self.store.update(|config| config.pairing = Some(pairing));
        *self.connected.lock().unwrap() = Some(peer);
        self.changed();
    }

    pub fn disconnect(&self) {
        *self.connected.lock().unwrap() = None;
        self.connecting.store(false, Ordering::Relaxed);
        for (_, token) in self.uploads.lock().unwrap().iter() {
            token.cancel();
        }
        for entry in self.send_queue.lock().unwrap().iter_mut() {
            entry.cancelled = true;
        }
        self.send_queue.lock().unwrap().clear();
        self.store.update(|config| config.pairing = None);
        self.changed();
    }

    pub async fn send_files(&self, paths: Vec<String>) -> Result<usize, String> {
        let connected = self.connected.lock().unwrap().clone();
        let Some(peer) = connected else {
            return Err("请先连接另一台电脑".to_string());
        };
        let config = self.store.config();
        if config.pairing.as_ref().map(|pairing| pairing.code.is_empty()).unwrap_or(true) {
            return Err("请先连接另一台电脑".to_string());
        }
        let mut accepted: Vec<(String, u64)> = Vec::new();
        for path in paths {
            if let Ok(metadata) = tokio::fs::metadata(&path).await {
                if metadata.is_file() {
                    accepted.push((path, metadata.len()));
                }
            }
        }
        if accepted.is_empty() {
            return Err("文件夹请先在本地压缩后再发送".to_string());
        }
        let count = accepted.len();
        let base = now_millis();
        for (index, (file, size)) in accepted.into_iter().enumerate() {
            let id = uuid::Uuid::new_v4().to_string();
            let name = Path::new(&file)
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| "file".to_string());
            let started_at = base + index as u64;
            let queued = QueuedFile {
                id: id.clone(),
                peer: peer.clone(),
                file,
                name: name.clone(),
                size,
                started_at,
                cancelled: false,
            };
            self.send_queue.lock().unwrap().push_back(queued);
            self.upsert_transfer(Transfer {
                id,
                direction: "sent".to_string(),
                name,
                size,
                transferred: 0,
                status: "queued".to_string(),
                error: String::new(),
                started_at,
                transfer_started_at: None,
                saved_path: None,
            });
        }
        let service = self.clone();
        tauri::async_runtime::spawn(async move {
            service.drain_send_queue().await;
        });
        Ok(count)
    }

    async fn drain_send_queue(&self) {
        if self.draining.swap(true, Ordering::Relaxed) {
            return;
        }
        while let Some(item) = {
            let mut queue = self.send_queue.lock().unwrap();
            queue.pop_front()
        } {
            if item.cancelled {
                continue;
            }
            let connected = self.connected.lock().unwrap().clone();
            let Some(peer) = connected.filter(|peer| peer.peer_id == item.peer.peer_id) else {
                self.upsert_transfer(Transfer {
                    id: item.id,
                    direction: "sent".to_string(),
                    name: item.name,
                    size: item.size,
                    transferred: 0,
                    status: "failed".to_string(),
                    error: "连接已断开".to_string(),
                    started_at: item.started_at,
                    transfer_started_at: None,
                    saved_path: None,
                });
                continue;
            };
            let _ = self.send_one(&peer, &item).await;
        }
        self.draining.store(false, Ordering::Relaxed);
    }

    async fn send_one(&self, peer: &Peer, item: &QueuedFile) -> Result<(), String> {
        let token = CancellationToken::new();
        self.uploads.lock().unwrap().insert(item.id.clone(), token.clone());
        let config = self.store.config();
        let Some(code) = config.pairing.as_ref().map(|pairing| pairing.code.clone()).filter(|code| !code.is_empty()) else {
            self.uploads.lock().unwrap().remove(&item.id);
            return Err("未配对或连接已断开".to_string());
        };
        let metadata = tokio::fs::metadata(&item.file).await.map_err(|error| error.to_string())?;
        if !metadata.is_file() {
            self.uploads.lock().unwrap().remove(&item.id);
            return Err("只能发送文件".to_string());
        }
        if metadata.len() > MAX_FILE_SIZE {
            self.uploads.lock().unwrap().remove(&item.id);
            return Err("文件超过 10 TB 上限".to_string());
        }
        let size = metadata.len();
        let name = item.name.clone();
        let transfer_started = now_millis();
        self.update_transfer(&item.id, |transfer| {
            transfer.status = "sending".to_string();
            transfer.transfer_started_at = Some(transfer_started);
            transfer.size = size;
        });
        let file = match tokio::fs::File::open(&item.file).await {
            Ok(file) => file,
            Err(error) => {
                self.fail_transfer(&item.id, &error.to_string());
                self.uploads.lock().unwrap().remove(&item.id);
                return Err(error.to_string());
            }
        };
        let hash_state = Arc::new(Mutex::new(HashState {
            hasher: Sha256::new(),
            transferred: 0,
            size,
            last_emit: Instant::now() - Duration::from_secs(1),
        }));
        let progress = ProgressReader {
            inner: file,
            state: hash_state.clone(),
            network: self.clone(),
            transfer_id: item.id.clone(),
        };
        let body = reqwest::Body::wrap_stream(ReaderStream::new(progress));
        let url = format!("http://{}:{}/api/upload", url_host(&peer.host), peer.port);
        let request = self
            .http_client
            .post(url)
            .header("Content-Type", "application/octet-stream")
            .header("Content-Length", size.to_string())
            .header("X-File-Name", urlencoding::encode(&safe_filename(&name)).to_string())
            .header("X-File-Size", size.to_string())
            .header("Authorization", format!("Bearer {code}"))
            .header("X-Transfer-Id", item.id.clone())
            .body(body)
            .send();
        let result = tokio::select! {
            _ = token.cancelled() => Err("已取消发送".to_string()),
            response = request => {
                match response {
                    Ok(response) => {
                        let status = response.status();
                        let body: Result<Value, _> = response.json().await;
                        match body {
                            Ok(body) => {
                                if !status.is_success() || body.get("ok").and_then(|value| value.as_bool()) != Some(true) {
                                    Err(body.get("error").and_then(|value| value.as_str()).unwrap_or("发送失败").to_string())
                                } else {
                                    let expected_hash = {
                                        let state = hash_state.lock().unwrap();
                                        hex::encode(state.hasher.clone().finalize())
                                    };
                                    if let Some(remote_hash) = body.get("sha256").and_then(|value| value.as_str()) {
                                        if remote_hash != expected_hash {
                                            Err("文件完整性校验失败，请重新发送".to_string())
                                        } else {
                                            Ok(body)
                                        }
                                    } else {
                                        Ok(body)
                                    }
                                }
                            }
                            Err(_) => Err("对方返回了无法识别的响应".to_string()),
                        }
                    }
                    Err(error) => Err(format_network_error(&error.to_string())),
                }
            }
        };
        self.uploads.lock().unwrap().remove(&item.id);
        match result {
            Ok(body) => {
                let saved_path = body.get("savedPath").and_then(|value| value.as_str()).map(|value| value.to_string());
                let remote_name = body.get("name").and_then(|value| value.as_str()).unwrap_or(&name).to_string();
                let remote_size = body.get("size").and_then(|value| value.as_u64()).unwrap_or(size);
                self.update_transfer(&item.id, |transfer| {
                    transfer.status = "complete".to_string();
                    transfer.error.clear();
                    transfer.name = remote_name;
                    transfer.transferred = remote_size;
                    transfer.size = remote_size;
                    transfer.saved_path = saved_path;
                });
                Ok(())
            }
            Err(error) => {
                self.fail_transfer(&item.id, &error);
                Err(error)
            }
        }
    }

    pub fn cancel(&self, id: &str) {
        let transfer = self.transfers.lock().unwrap().get(id).cloned();
        let Some(transfer) = transfer else {
            return;
        };
        if transfer.status == "queued" {
            {
                let mut queue = self.send_queue.lock().unwrap();
                if let Some(position) = queue.iter().position(|item| item.id == id) {
                    if let Some(item) = queue.get_mut(position) {
                        item.cancelled = true;
                    }
                }
            }
            self.fail_transfer(id, "已取消发送");
        } else if transfer.status == "sending" {
            if let Some(token) = self.uploads.lock().unwrap().get(id) {
                token.cancel();
            }
            self.fail_transfer(id, "已取消发送");
        } else if transfer.status == "receiving" {
            if let Some(token) = self.downloads.lock().unwrap().get(id) {
                token.cancel();
            }
            self.fail_transfer(id, "已取消接收");
        }
    }

    fn upsert_transfer(&self, transfer: Transfer) {
        self.transfers.lock().unwrap().insert(transfer.id.clone(), transfer);
        self.prune_transfers();
        self.changed();
    }

    fn update_transfer<F>(&self, id: &str, mutate: F)
    where
        F: FnOnce(&mut Transfer),
    {
        let mut transfers = self.transfers.lock().unwrap();
        if let Some(transfer) = transfers.get_mut(id) {
            mutate(transfer);
            drop(transfers);
            self.changed();
        }
    }

    fn fail_transfer(&self, id: &str, error: &str) {
        self.update_transfer(id, |transfer| {
            transfer.status = "failed".to_string();
            transfer.error = error.to_string();
        });
    }

    fn prune_transfers(&self) {
        let mut transfers = self.transfers.lock().unwrap();
        if transfers.len() <= MAX_STORED_TRANSFERS {
            return;
        }
        let mut entries: Vec<(String, u64)> = transfers.iter().map(|(id, transfer)| (id.clone(), transfer.started_at)).collect();
        entries.sort_by(|a, b| b.1.cmp(&a.1));
        let keep: HashSet<String> = entries
            .iter()
            .take(MAX_STORED_TRANSFERS)
            .map(|(id, _)| id.clone())
            .collect();
        transfers.retain(|id, transfer| keep.contains(id) || ["queued", "sending", "receiving"].contains(&transfer.status.as_str()));
    }
}

async fn clipboard_manifest_handler(
    State(network): State<NetworkService>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(manifest): Json<crate::clipboard::ClipboardManifest>,
) -> Response {
    if !token_matches(&network.store.config().pairing_code, &auth_token(&headers)) {
        return json_response(StatusCode::UNAUTHORIZED, json!({ "ok": false, "error": "配对码无效" }));
    }
    if manifest.session.trim().is_empty() || manifest.entries.len() > crate::clipboard::MAX_CLIPBOARD_ENTRIES {
        return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "剪贴板清单无效" }));
    }
    let source_port: u16 = header_text(&headers, "x-peer-port").parse().unwrap_or(0);
    if source_port == 0 {
        return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "缺少对端端口" }));
    }
    let source_host = remote.ip().to_string().trim_start_matches("::ffff:").to_string();
    let header_code = header_text(&headers, "x-peer-code").to_ascii_uppercase();
    let source_code = if header_code.is_empty() {
        network.store.config().pairing.map(|pairing| pairing.code).unwrap_or_default()
    } else {
        header_code
    };
    let incoming = crate::clipboard::build_incoming(manifest, source_host, source_port, source_code);
    if incoming.entries.is_empty() {
        return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "文件列表为空" }));
    }
    *network.clipboard_incoming.lock().unwrap() = Some(incoming.clone());
    if let Err(error) = crate::clipboard::apply_incoming(&network, &incoming) {
        eprintln!("[clipboard] apply incoming failed: {error}");
        return json_response(StatusCode::INTERNAL_SERVER_ERROR, json!({ "ok": false, "error": error }));
    }
    json_response(StatusCode::OK, json!({ "ok": true }))
}

async fn clipboard_content_handler(
    State(network): State<NetworkService>,
    Query(params): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    if !token_matches(&network.store.config().pairing_code, &auth_token(&headers)) {
        return json_response(StatusCode::UNAUTHORIZED, json!({ "ok": false, "error": "配对码无效" }));
    }
    let session = params.get("session").cloned().unwrap_or_default();
    let index: usize = params
        .get("index")
        .and_then(|value| value.parse().ok())
        .unwrap_or(usize::MAX);
    let path = {
        let outgoing = network.clipboard_outgoing.lock().unwrap();
        outgoing
            .get(&session)
            .and_then(|item| item.paths.get(index).cloned())
    };
    let Some(path) = path else {
        return json_response(StatusCode::NOT_FOUND, json!({ "ok": false, "error": "文件不存在" }));
    };
    let metadata = match tokio::fs::metadata(&path).await {
        Ok(metadata) if metadata.is_file() => metadata,
        _ => {
            return json_response(StatusCode::NOT_FOUND, json!({ "ok": false, "error": "文件不存在" }));
        }
    };
    let size = metadata.len();
    let range_header = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    let mut start = 0u64;
    let mut end = size.saturating_sub(1);
    let mut partial = false;
    let mut status = StatusCode::OK;
    if size > 0 {
        if let Some(range) = range_header {
            match parse_range_header(&range, size) {
                Some((range_start, range_end)) if range_start < size => {
                    start = range_start;
                    end = range_end.min(size.saturating_sub(1));
                    partial = true;
                    status = StatusCode::PARTIAL_CONTENT;
                }
                Some(_) => {
                    let mut response = json_response(
                        StatusCode::RANGE_NOT_SATISFIABLE,
                        json!({ "ok": false, "error": "请求范围无效" }),
                    );
                    if let Ok(value) = header::HeaderValue::from_str(&format!("bytes */{size}")) {
                        response.headers_mut().insert(header::CONTENT_RANGE, value);
                    }
                    return response;
                }
                None => {}
            }
        }
    }
    let length = if size == 0 { 0 } else { end.saturating_sub(start) + 1 };
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(file) => file,
        Err(error) => {
            return json_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({ "ok": false, "error": error.to_string() }),
            );
        }
    };
    if start > 0 && file.seek(SeekFrom::Start(start)).await.is_err() {
        return json_response(StatusCode::INTERNAL_SERVER_ERROR, json!({ "ok": false, "error": "读取文件失败" }));
    }
    let stream = ReaderStream::new(file.take(length));
    let body = Body::from_stream(stream);
    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_else(|_| json_response(StatusCode::INTERNAL_SERVER_ERROR, json!({ "ok": false })));
    if partial {
        if let Ok(value) = header::HeaderValue::from_str(&format!("bytes {start}-{end}/{size}")) {
            response.headers_mut().insert(header::CONTENT_RANGE, value);
        }
    }
    response
}

fn parse_range_header(value: &str, size: u64) -> Option<(u64, u64)> {
    let text = value.trim();
    let rest = text.strip_prefix("bytes=")?;
    let first = rest.split(',').next()?.trim();
    let (left, right) = first.split_once('-')?;
    if left.trim().is_empty() {
        let suffix: u64 = right.trim().parse().ok()?;
        if suffix == 0 || size == 0 {
            return None;
        }
        let start = size.saturating_sub(suffix);
        Some((start, size.saturating_sub(1)))
    } else {
        let start: u64 = left.trim().parse().ok()?;
        let end = if right.trim().is_empty() {
            size.saturating_sub(1)
        } else {
            right.trim().parse::<u64>().ok()?
        };
        Some((start, end.max(start)))
    }
}

async fn dav_handler(
    State(network): State<NetworkService>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    method: axum::http::Method,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
) -> Response {
    crate::webdav::handle(network, method, uri, headers, remote).await
}

async fn health_handler(State(network): State<NetworkService>) -> Response {
    json_response(StatusCode::OK, json!({ "ok": true, "info": network.info() }))
}

async fn verify_handler(
    State(network): State<NetworkService>,
    headers: HeaderMap,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
) -> Response {
    if !token_matches(&network.store.config().pairing_code, &auth_token(&headers)) {
        return json_response(StatusCode::UNAUTHORIZED, json!({ "ok": false, "error": "配对码无效" }));
    }
    network.accept_pairing(&headers, remote);
    json_response(StatusCode::OK, json!({ "ok": true, "info": network.info() }))
}

async fn upload_handler(State(network): State<NetworkService>, headers: HeaderMap, request: Request<Body>) -> Response {
    if !token_matches(&network.store.config().pairing_code, &auth_token(&headers)) {
        return json_response(StatusCode::UNAUTHORIZED, json!({ "ok": false, "error": "配对码无效" }));
    }
    let raw_size = header_text(&headers, "x-file-size");
    let content_length = header_text(&headers, "content-length");
    let expected_size: u64 = match raw_size.parse() {
        Ok(value) if value <= MAX_FILE_SIZE => value,
        _ => return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "文件大小无效" })),
    };
    if content_length.parse::<u64>().ok() != Some(expected_size) {
        return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "文件长度与声明不一致" }));
    }
    let encoded_name = header_text(&headers, "x-file-name");
    let decoded_name = match urlencoding::decode(&encoded_name) {
        Ok(value) => value.to_string(),
        Err(_) => return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "文件名无效" })),
    };
    let filename = safe_filename(&decoded_name);
    let config = network.store.config();
    let receive_dir = PathBuf::from(&config.receive_dir);
    if let Err(error) = tokio::fs::create_dir_all(&receive_dir).await {
        return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": error.to_string() }));
    }
    if let Ok(available) = fs2::available_space(&receive_dir) {
        if available < expected_size.max(1024 * 1024) {
            return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": "接收磁盘空间不足" }));
        }
    }
    let transfer_id = uuid::Uuid::new_v4().to_string();
    let temporary = receive_dir.join(format!(".dfd-{}.part", uuid::Uuid::new_v4()));
    let token = CancellationToken::new();
    network.downloads.lock().unwrap().insert(transfer_id.clone(), token.clone());
    let started = now_millis();
    network.upsert_transfer(Transfer {
        id: transfer_id.clone(),
        direction: "received".to_string(),
        name: filename.clone(),
        size: expected_size,
        transferred: 0,
        status: "receiving".to_string(),
        error: String::new(),
        started_at: started,
        transfer_started_at: Some(started),
        saved_path: None,
    });
    let mut file = match tokio::fs::File::create(&temporary).await {
        Ok(file) => file,
        Err(error) => {
            network.downloads.lock().unwrap().remove(&transfer_id);
            return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": error.to_string() }));
        }
    };
    let mut stream = request.into_body().into_data_stream();
    let mut hasher = Sha256::new();
    let mut transferred: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut failure: Option<String> = None;
    loop {
        tokio::select! {
            _ = token.cancelled() => {
                failure = Some("已取消接收".to_string());
                break;
            }
            chunk = stream.next() => {
                match chunk {
                    None => break,
                    Some(Err(error)) => {
                        failure = Some(error.to_string());
                        break;
                    }
                    Some(Ok(chunk)) => {
                        if let Err(error) = file.write_all(&chunk).await {
                            failure = Some(error.to_string());
                            break;
                        }
                        hasher.update(&chunk);
                        transferred += chunk.len() as u64;
                        if transferred > expected_size {
                            failure = Some("文件长度与声明不一致".to_string());
                            break;
                        }
                        if last_emit.elapsed() >= Duration::from_millis(100) {
                            last_emit = Instant::now();
                            network.update_transfer(&transfer_id, |transfer| {
                                transfer.transferred = transferred;
                            });
                        }
                    }
                }
            }
        }
    }
    let _ = file.flush().await;
    network.downloads.lock().unwrap().remove(&transfer_id);
    if failure.is_none() && transferred != expected_size {
        failure = Some("文件接收不完整".to_string());
    }
    let Some(failure) = failure else {
        let saved = match commit_to_destination(&temporary, &receive_dir, &filename).await {
            Ok(path) => path,
            Err(error) => {
                let _ = tokio::fs::remove_file(&temporary).await;
                network.fail_transfer(&transfer_id, &error);
                return json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": error }));
            }
        };
        let sha256 = hex::encode(hasher.finalize());
        let saved_text = saved.to_string_lossy().to_string();
        network.update_transfer(&transfer_id, |transfer| {
            transfer.status = "complete".to_string();
            transfer.error.clear();
            transfer.transferred = transferred;
            transfer.saved_path = Some(saved_text.clone());
        });
        crate::notifier::notify_file_received(&network.app, &filename, transferred);
        return json_response(
            StatusCode::OK,
            json!({
                "ok": true,
                "savedPath": saved_text,
                "name": filename,
                "size": transferred,
                "sha256": sha256
            }),
        );
    };
    let _ = tokio::fs::remove_file(&temporary).await;
    network.fail_transfer(&transfer_id, &failure);
    json_response(StatusCode::BAD_REQUEST, json!({ "ok": false, "error": failure }))
}

async fn commit_to_destination(source: &Path, directory: &Path, filename: &str) -> Result<PathBuf, String> {
    let extension = Path::new(filename)
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy()))
        .unwrap_or_default();
    let stem = &filename[..filename.len().saturating_sub(extension.len())];
    for index in 0..10_000 {
        let candidate = directory.join(if index == 0 {
            filename.to_string()
        } else {
            format!("{stem} ({index}){extension}")
        });
        if !is_path_inside(directory, &candidate) {
            return Err("接收路径无效".to_string());
        }
        match tokio::fs::hard_link(source, &candidate).await {
            Ok(()) => {
                let _ = tokio::fs::remove_file(source).await;
                return Ok(candidate);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                let mut input = match tokio::fs::File::open(source).await {
                    Ok(file) => file,
                    Err(error) => return Err(error.to_string()),
                };
                let mut output = match tokio::fs::OpenOptions::new().write(true).create_new(true).open(&candidate).await {
                    Ok(file) => file,
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => return Err(error.to_string()),
                };
                if let Err(error) = tokio::io::copy(&mut input, &mut output).await {
                    let _ = tokio::fs::remove_file(&candidate).await;
                    return Err(error.to_string());
                }
                let _ = tokio::fs::remove_file(source).await;
                return Ok(candidate);
            }
        }
    }
    Err("同名文件过多，请清理接收目录".to_string())
}

fn build_lan_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .no_proxy()
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn json_response(status: StatusCode, value: Value) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

fn auth_token(headers: &HeaderMap) -> String {
    header_text(headers, "authorization")
        .strip_prefix("Bearer ")
        .unwrap_or("")
        .to_string()
}

fn header_text(headers: &HeaderMap, name: &str) -> String {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_string()
}

fn token_matches(expected: &str, actual: &str) -> bool {
    if expected.is_empty() || actual.is_empty() {
        return false;
    }
    let left = expected.as_bytes();
    let right = actual.as_bytes();
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        difference |= a ^ b;
    }
    difference == 0
}

fn url_host(host: &str) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]")
    } else {
        host.to_string()
    }
}

fn format_network_error(message: &str) -> String {
    let lower = message.to_ascii_lowercase();
    if lower.contains("connection refused") || lower.contains("connect error") {
        return "对方未开启接收服务，请确认工具正在运行".to_string();
    }
    if lower.contains("unreachable") {
        return "无法访问目标设备，请检查两台电脑是否在同一局域网".to_string();
    }
    if lower.contains("timed out") || lower.contains("timeout") {
        return "连接超时，请检查防火墙和局域网设置".to_string();
    }
    message.to_string()
}

fn broadcast_addresses() -> Vec<Ipv4Addr> {
    let mut addresses = HashSet::new();
    if let Ok(interfaces) = if_addrs::get_if_addrs() {
        for interface in interfaces {
            if let if_addrs::IfAddr::V4(address) = interface.addr {
                if address.ip.is_loopback() || address.ip.is_unspecified() {
                    continue;
                }
                let ip = u32::from(address.ip);
                let mask = u32::from(address.netmask);
                let broadcast = Ipv4Addr::from(ip | !mask);
                if broadcast != Ipv4Addr::BROADCAST {
                    addresses.insert(broadcast);
                }
            }
        }
    }
    addresses.into_iter().collect()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
