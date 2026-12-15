use crate::utils::is_path_inside;
use futures_util::StreamExt;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;

const DEFAULT_REPO: &str = "TansirFlow/deskflow-drop";
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const START_DELAY: Duration = Duration::from_secs(20);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(45);
const TEXT_LIMIT: usize = 2 * 1024 * 1024;
const INSTALLER_EXTENSIONS: [&str; 3] = ["dmg", "exe", "AppImage"];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub status: String,
    pub current_version: String,
    pub version: String,
    pub release_url: String,
    pub asset_name: String,
    pub file_path: String,
    pub verified: bool,
    pub progress: u32,
    pub speed: u64,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub proxy: String,
    pub error: String,
    pub checked_at: u64,
}

#[derive(Clone)]
struct Asset {
    name: String,
    size: u64,
    sha256: String,
}

#[derive(Clone)]
struct ReleaseInfo {
    tag: String,
    version: String,
    release_url: String,
    assets: Vec<Asset>,
}

#[derive(Clone)]
pub struct UpdaterService {
    app: AppHandle,
    current_version: String,
    repo: String,
    download_dir: PathBuf,
    proxy: Arc<Mutex<String>>,
    state: Arc<Mutex<UpdateState>>,
    pending: Arc<AtomicBool>,
}

pub fn parse_version(value: &str) -> Option<[u32; 3]> {
    let text = value.trim().trim_start_matches(['v', 'V']);
    let core = text.split(['-', '+']).next().unwrap_or("");
    if core.is_empty() {
        return None;
    }
    let mut parts = [0u32; 3];
    for (index, part) in core.split('.').take(3).enumerate() {
        parts[index] = part.parse::<u32>().ok()?;
    }
    Some(parts)
}

pub fn is_newer(candidate: &str, current: &str) -> bool {
    let (Some(candidate), Some(current)) = (parse_version(candidate), parse_version(current)) else {
        return false;
    };
    candidate > current
}

fn pick_asset<'a>(platform: &str, arch: &str, assets: &'a [Asset]) -> Option<&'a Asset> {
    let has = |asset: &&Asset, needles: &[&str]| {
        let lower = asset.name.to_ascii_lowercase();
        needles.iter().any(|needle| lower.contains(needle))
    };
    match platform {
        "macos" | "darwin" => {
            let dmgs: Vec<&Asset> = assets.iter().filter(|asset| asset.name.to_ascii_lowercase().ends_with(".dmg")).collect();
            if arch == "arm64" || arch == "aarch64" {
                dmgs.iter().find(|asset| has(asset, &["arm64", "aarch64"])).copied()
            } else {
                dmgs.iter().find(|asset| has(asset, &["x64", "x86_64", "x86-64", "intel"])).copied()
            }
        }
        "windows" | "win32" => {
            let exes: Vec<&Asset> = assets.iter().filter(|asset| asset.name.to_ascii_lowercase().ends_with(".exe")).collect();
            if arch == "arm64" || arch == "aarch64" {
                exes.iter().find(|asset| has(asset, &["arm64", "aarch64"])).copied()
            } else {
                exes.iter().find(|asset| has(asset, &["x64", "x86_64"])).copied()
            }
        }
        "linux" => {
            let images: Vec<&Asset> = assets
                .iter()
                .filter(|asset| asset.name.to_ascii_lowercase().ends_with(".appimage"))
                .collect();
            if images.is_empty() {
                return None;
            }
            if arch == "arm64" || arch == "aarch64" {
                images.iter().find(|asset| has(asset, &["arm64", "aarch64"])).copied().or_else(|| images.first().copied())
            } else {
                images.iter().find(|asset| has(asset, &["x64", "x86_64", "amd64"])).copied().or_else(|| images.first().copied())
            }
        }
        _ => None,
    }
}

pub fn checksum_for(map: &std::collections::HashMap<String, String>, name: &str) -> Option<String> {
    if let Some(value) = map.get(name) {
        return Some(value.clone());
    }
    let normalized = name.replace(' ', ".");
    map.iter()
        .find(|(key, _)| key.replace(' ', ".") == normalized)
        .map(|(_, value)| value.clone())
}

pub fn parse_checksums(text: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let Some(hash) = parts.next() else { continue };
        let Some(name) = parts.next() else { continue };
        if hash.len() != 64 || !hash.chars().all(|character| character.is_ascii_hexdigit()) {
            continue;
        }
        map.insert(name.trim().trim_start_matches('*').to_string(), hash.to_ascii_lowercase());
    }
    map
}

fn html_unescape(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn parse_atom_release_tag(feed: &str) -> Option<String> {
    let entry_regex = Regex::new(r"(?s)<entry>(.*?)</entry>").unwrap();
    let link_regex = Regex::new(r#"https://github\.com/[^"\s]+/releases/tag/([^"\s<]+)"#).unwrap();
    let mut best: Option<(String, [u32; 3])> = None;
    for entry in entry_regex.captures_iter(feed) {
        let body = entry.get(1).map(|value| value.as_str()).unwrap_or("");
        let Some(captures) = link_regex.captures(body) else {
            continue;
        };
        let tag = html_unescape(captures.get(1).map(|value| value.as_str()).unwrap_or("").trim());
        if !tag.starts_with("rust-v") {
            continue;
        }
        let Some(version) = parse_version(tag.trim_start_matches("rust-v")) else {
            continue;
        };
        if best.as_ref().map(|(_, best_version)| version > *best_version).unwrap_or(true) {
            best = Some((tag, version));
        }
    }
    best.map(|(tag, _)| tag)
}

fn parse_size_parts(value: &str, unit: &str) -> Option<u64> {
    let number: f64 = value.parse().ok()?;
    let factor = match unit {
        "Bytes" => 1.0,
        "KB" => 1024.0,
        "MB" => 1024.0 * 1024.0,
        "GB" => 1024.0 * 1024.0 * 1024.0,
        _ => return None,
    };
    Some((number * factor).round() as u64)
}

fn parse_expanded_assets(html: &str) -> Vec<Asset> {
    let anchor_regex = Regex::new(
        r#"href="[^"]*/releases/download/[^"/]+/([^"]+)"[^>]*>\s*<span class="text-bold">([^<]+)</span>"#,
    )
    .unwrap();
    let digest_regex = Regex::new(r"sha256:([0-9a-fA-F]{64})").unwrap();
    let size_regex = Regex::new(r">\s*([0-9]+(?:\.[0-9]+)?)\s*(Bytes|KB|MB|GB)\s*<").unwrap();
    let mut assets = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for block in html.split("<li ").skip(1) {
        if !block.contains("/releases/download/") {
            continue;
        }
        let Some(captures) = anchor_regex.captures(block) else {
            continue;
        };
        let name = html_unescape(captures.get(2).map(|value| value.as_str()).unwrap_or(""))
            .trim()
            .to_string();
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let sha256 = digest_regex
            .captures(block)
            .map(|captures| captures[1].to_ascii_lowercase())
            .unwrap_or_default();
        let size = size_regex
            .captures(block)
            .and_then(|captures| parse_size_parts(captures.get(1)?.as_str(), captures.get(2)?.as_str()))
            .unwrap_or(0);
        assets.push(Asset { name, size, sha256 });
    }
    assets
}

pub fn normalize_proxy(value: &str) -> Result<String, String> {
    let text = value.trim().trim_end_matches('/');
    if text.is_empty() || text == "system" {
        return Ok(String::new());
    }
    if text == "direct" {
        return Ok("direct".to_string());
    }
    let regex = Regex::new(r"^(https?|socks5h?)://([A-Za-z0-9.-]+|\[[0-9a-fA-F:.]+\]):(\d{1,5})$").unwrap();
    let Some(captures) = regex.captures(text) else {
        return Err("代理格式应为 http://host:port 或 socks5://host:port".to_string());
    };
    let port: u32 = captures.get(3).and_then(|value| value.as_str().parse().ok()).unwrap_or(0);
    if port == 0 || port > 65535 {
        return Err("代理端口无效".to_string());
    }
    let scheme = captures.get(1).map(|value| value.as_str().replace("socks5h", "socks5")).unwrap_or_default();
    let host = captures.get(2).map(|value| value.as_str()).unwrap_or("");
    Ok(format!("{scheme}://{host}:{port}"))
}

impl UpdaterService {
    pub fn new(app: AppHandle, data_dir: &Path, current_version: &str, proxy: &str) -> Self {
        let download_dir = std::env::var("DESKFLOW_UPDATE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("updates"));
        let state = UpdateState {
            status: "idle".to_string(),
            current_version: current_version.to_string(),
            version: String::new(),
            release_url: String::new(),
            asset_name: String::new(),
            file_path: String::new(),
            verified: false,
            progress: 0,
            speed: 0,
            downloaded_bytes: 0,
            total_bytes: 0,
            proxy: proxy.to_string(),
            error: String::new(),
            checked_at: 0,
        };
        Self {
            app,
            current_version: current_version.to_string(),
            repo: DEFAULT_REPO.to_string(),
            download_dir,
            proxy: Arc::new(Mutex::new(proxy.to_string())),
            state: Arc::new(Mutex::new(state)),
            pending: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn snapshot(&self) -> UpdateState {
        self.state.lock().unwrap().clone()
    }

    fn patch<F>(&self, mutate: F)
    where
        F: FnOnce(&mut UpdateState),
    {
        let snapshot = {
            let mut state = self.state.lock().unwrap();
            mutate(&mut state);
            state.clone()
        };
        let _ = self.app.emit("update-state", &snapshot);
    }

    pub fn set_proxy(&self, value: &str) {
        *self.proxy.lock().unwrap() = value.to_string();
        self.patch(|state| state.proxy = value.to_string());
    }

    fn client(&self, timeout: Option<Duration>) -> Result<reqwest::Client, String> {
        let proxy = self.proxy.lock().unwrap().clone();
        let mut builder = reqwest::Client::builder().user_agent("DeskFlow-Drop-Updater");
        if let Some(timeout) = timeout {
            builder = builder.timeout(timeout);
        }
        if proxy == "direct" {
            builder = builder.no_proxy();
        } else if !proxy.is_empty() {
            let parsed = reqwest::Proxy::all(&proxy).map_err(|error| format!("代理无效：{error}"))?;
            builder = builder.proxy(parsed);
        }
        builder.build().map_err(|error| error.to_string())
    }

    async fn request_text(&self, url: &str) -> Result<String, String> {
        let client = self.client(Some(REQUEST_TIMEOUT))?;
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|error| format!("请求失败：{error}"))?;
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status().as_u16()));
        }
        let bytes = response.bytes().await.map_err(|error| error.to_string())?;
        if bytes.len() > TEXT_LIMIT {
            return Err("响应内容过大".to_string());
        }
        String::from_utf8(bytes.to_vec()).map_err(|_| "响应内容无效".to_string())
    }

    fn asset_url(&self, tag: &str, name: &str) -> String {
        format!(
            "https://github.com/{}/releases/download/{}/{}",
            self.repo,
            urlencoding::encode(tag),
            urlencoding::encode(name)
        )
    }

    pub fn start(self: &Arc<Self>) {
        let service = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(START_DELAY).await;
            let _ = service.check().await;
            loop {
                tokio::time::sleep(CHECK_INTERVAL).await;
                let _ = service.check().await;
            }
        });
    }

    pub async fn check(self: &Arc<Self>) -> UpdateState {
        if self.pending.swap(true, Ordering::Relaxed) {
            return self.snapshot();
        }
        let result = self.run_check().await;
        if let Err(error) = result {
            self.patch(|state| {
                state.status = "error".to_string();
                state.error = format!("检查更新失败：{error}");
                state.checked_at = now_millis();
            });
        }
        self.pending.store(false, Ordering::Relaxed);
        self.snapshot()
    }

    async fn fetch_api_release(&self) -> Result<Option<ReleaseInfo>, String> {
        let raw = self
            .request_text(&format!("https://api.github.com/repos/{}/releases?per_page=30", self.repo))
            .await?;
        let releases: Vec<Value> = serde_json::from_str(&raw).map_err(|_| "更新信息格式不正确".to_string())?;
        let release = releases.into_iter().find(|release| {
            let tag = release.get("tag_name").and_then(|value| value.as_str()).unwrap_or("");
            let draft = release.get("draft").and_then(|value| value.as_bool()).unwrap_or(false);
            let prerelease = release.get("prerelease").and_then(|value| value.as_bool()).unwrap_or(false);
            tag.starts_with("rust-v") && !draft && !prerelease
        });
        let Some(release) = release else {
            return Ok(None);
        };
        let tag = release.get("tag_name").and_then(|value| value.as_str()).unwrap_or("").to_string();
        let version = tag.trim_start_matches("rust-v").to_string();
        let release_url = release.get("html_url").and_then(|value| value.as_str()).unwrap_or("").to_string();
        let assets: Vec<Asset> = release
            .get("assets")
            .and_then(|value| value.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| {
                        let name = item.get("name").and_then(|value| value.as_str())?.to_string();
                        let size = item.get("size").and_then(|value| value.as_u64()).unwrap_or(0);
                        Some(Asset { name, size, sha256: String::new() })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Some(ReleaseInfo { tag, version, release_url, assets }))
    }

    async fn fetch_feed_release(&self) -> Result<ReleaseInfo, String> {
        let feed = self
            .request_text(&format!("https://github.com/{}/releases.atom", self.repo))
            .await
            .map_err(|error| format!("读取发布订阅失败：{error}"))?;
        let Some(tag) = parse_atom_release_tag(&feed) else {
            return Err("未找到 Tauri 版本发布记录".to_string());
        };
        let html = self
            .request_text(&format!(
                "https://github.com/{}/releases/expanded_assets/{}",
                self.repo,
                urlencoding::encode(&tag)
            ))
            .await
            .map_err(|error| format!("读取发布资产失败：{error}"))?;
        let assets = parse_expanded_assets(&html);
        if assets.is_empty() {
            return Err("发布中没有可用的安装包".to_string());
        }
        Ok(ReleaseInfo {
            version: tag.trim_start_matches("rust-v").to_string(),
            release_url: format!("https://github.com/{}/releases/tag/{}", self.repo, urlencoding::encode(&tag)),
            tag,
            assets,
        })
    }

    async fn run_check(self: &Arc<Self>) -> Result<(), String> {
        self.patch(|state| {
            state.status = "checking".to_string();
            state.error.clear();
            state.progress = 0;
            state.checked_at = now_millis();
        });
        let release = match self.fetch_api_release().await {
            Ok(release) => release,
            Err(api_error) => match self.fetch_feed_release().await {
                Ok(release) => Some(release),
                Err(feed_error) => {
                    return Err(format!(
                        "GitHub 接口请求失败（{api_error}），备用发布页也失败（{feed_error}）"
                    ));
                }
            },
        };
        let Some(release) = release else {
            self.patch(|state| {
                state.status = "up-to-date".to_string();
                state.version = state.current_version.clone();
                state.checked_at = now_millis();
            });
            return Ok(());
        };
        let ReleaseInfo { tag, version, release_url, assets } = release;
        if version.is_empty() || !is_newer(&version, &self.current_version) {
            self.patch(|state| {
                state.status = "up-to-date".to_string();
                state.version = if version.is_empty() { state.current_version.clone() } else { version.clone() };
                state.checked_at = now_millis();
            });
            return Ok(());
        }
        let Some(asset) = pick_asset(std::env::consts::OS, std::env::consts::ARCH, &assets).cloned() else {
            self.patch(|state| {
                state.status = "error".to_string();
                state.version = version.clone();
                state.release_url = release_url.clone();
                state.checked_at = now_millis();
                state.error = format!("新版本 v{version} 没有适用于本机的安装包");
            });
            return Ok(());
        };
        let sums_asset = assets
            .iter()
            .find(|item| item.name.to_ascii_uppercase().starts_with("SHA256SUMS"))
            .cloned();
        self.patch(|state| {
            state.status = "available".to_string();
            state.version = version.clone();
            state.release_url = release_url.clone();
            state.asset_name = asset.name.clone();
            state.progress = 0;
            state.checked_at = now_millis();
        });
        if let Err(error) = self.download(&asset, sums_asset.as_ref(), &tag, &version, &release_url).await {
            self.patch(|state| {
                state.status = "error".to_string();
                state.version = version.clone();
                state.release_url = release_url.clone();
                state.checked_at = now_millis();
                state.error = format!("下载更新失败：{error}");
            });
        }
        Ok(())
    }

    async fn download(
        &self,
        asset: &Asset,
        sums_asset: Option<&Asset>,
        tag: &str,
        version: &str,
        release_url: &str,
    ) -> Result<(), String> {
        let safe_name = Path::new(&asset.name)
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default();
        let dest = self.download_dir.join(&safe_name);
        if safe_name.is_empty() || !is_path_inside(&self.download_dir, &dest) {
            return Err("安装包文件名无效".to_string());
        }
        self.patch(|state| {
            state.status = "downloading".to_string();
            state.file_path.clear();
            state.verified = false;
            state.progress = 0;
            state.speed = 0;
            state.downloaded_bytes = 0;
            state.total_bytes = asset.size;
        });
        let mut expected = String::new();
        if let Some(sums) = sums_asset {
            if let Ok(text) = self.request_text(&self.asset_url(tag, &sums.name)).await {
                let map = parse_checksums(&text);
                expected = checksum_for(&map, &asset.name)
                    .or_else(|| checksum_for(&map, &safe_name))
                    .unwrap_or_default();
            }
        }
        if expected.is_empty() && !asset.sha256.is_empty() {
            expected = asset.sha256.clone();
        }
        let mut cached = false;
        if let Ok(metadata) = tokio::fs::metadata(&dest).await {
            if metadata.is_file() && metadata.len() > 0 {
                if !expected.is_empty() {
                    cached = hash_file(&dest).await.map(|hash| hash == expected).unwrap_or(false);
                } else {
                    cached = asset.size > 0 && metadata.len() == asset.size;
                }
            }
        }
        if !cached {
            self.download_file(&self.asset_url(tag, &asset.name), &dest, asset.size).await?;
        }
        if let Ok(metadata) = tokio::fs::metadata(&dest).await {
            let total = self.snapshot().total_bytes.max(metadata.len());
            self.patch(|state| {
                state.downloaded_bytes = metadata.len();
                state.total_bytes = total;
            });
        }
        let mut verified = false;
        if !expected.is_empty() {
            let actual = hash_file(&dest).await?;
            if actual != expected {
                let _ = tokio::fs::remove_file(&dest).await;
                return Err("安装包 SHA-256 校验失败".to_string());
            }
            verified = true;
        }
        self.patch(|state| {
            state.status = "ready".to_string();
            state.version = version.to_string();
            state.release_url = release_url.to_string();
            state.file_path = dest.to_string_lossy().to_string();
            state.verified = verified;
            state.progress = 100;
            state.speed = 0;
            state.checked_at = now_millis();
        });
        self.cleanup_old_versions(&safe_name);
        Ok(())
    }

    async fn download_file(&self, url: &str, dest: &Path, declared_size: u64) -> Result<(), String> {
        let client = self.client(None)?;
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|error| format!("下载请求失败：{error}"))?;
        if !response.status().is_success() {
            return Err(format!("HTTP {}", response.status().as_u16()));
        }
        let total = response.content_length().unwrap_or(declared_size);
        if let Some(parent) = dest.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }
        let part = dest.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
        let mut file = tokio::fs::File::create(&part).await.map_err(|error| error.to_string())?;
        let mut stream = response.bytes_stream();
        let mut received: u64 = 0;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut last_bytes: u64 = 0;
        let result: Result<(), String> = async {
            loop {
                let chunk = tokio::time::timeout(DOWNLOAD_IDLE_TIMEOUT, stream.next())
                    .await
                    .map_err(|_| "下载超时，请检查网络或切换代理".to_string())?;
                let Some(chunk) = chunk else {
                    break;
                };
                let chunk = chunk.map_err(|error| format!("下载失败：{error}"))?;
                file.write_all(&chunk).await.map_err(|error| error.to_string())?;
                received += chunk.len() as u64;
                if last_emit.elapsed() >= Duration::from_millis(800) {
                    let elapsed = last_emit.elapsed().as_secs_f64().max(0.001);
                    let speed = ((received.saturating_sub(last_bytes)) as f64 / elapsed) as u64;
                    let total_bytes = if total > 0 { total } else { received };
                    let progress = if total_bytes > 0 {
                        ((received as f64 / total_bytes as f64) * 100.0).min(99.0).round() as u32
                    } else {
                        0
                    };
                    self.patch(|state| {
                        state.downloaded_bytes = received;
                        state.total_bytes = total_bytes;
                        state.progress = progress;
                        state.speed = speed;
                    });
                    last_emit = Instant::now();
                    last_bytes = received;
                }
            }
            file.flush().await.map_err(|error| error.to_string())?;
            Ok(())
        }
        .await;
        drop(file);
        if let Err(error) = result {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(error);
        }
        if total > 0 && received != total {
            let _ = tokio::fs::remove_file(&part).await;
            return Err("下载文件不完整，请重试".to_string());
        }
        if let Err(error) = tokio::fs::rename(&part, dest).await {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(error.to_string());
        }
        Ok(())
    }

    fn cleanup_old_versions(&self, keep: &str) {
        let Ok(entries) = std::fs::read_dir(&self.download_dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name == keep {
                continue;
            }
            let lower = name.to_ascii_lowercase();
            let is_installer = INSTALLER_EXTENSIONS.iter().any(|extension| lower.ends_with(&format!(".{}", extension.to_lowercase())));
            if is_installer || lower.ends_with(".part") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

pub fn install(app: &AppHandle, updater: &UpdaterService) -> Result<Value, String> {
    let snapshot = updater.snapshot();
    if snapshot.status != "ready" || snapshot.file_path.is_empty() {
        return Err("没有已下载的更新".to_string());
    }
    if !Path::new(&snapshot.file_path).exists() {
        return Err("安装包文件不存在，请重新检查更新".to_string());
    }
    let quit_soon = |app: &AppHandle| {
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(800)).await;
            handle.exit(0);
        });
    };
    #[cfg(target_os = "windows")]
    {
        app.opener()
            .reveal_item_in_dir(&snapshot.file_path)
            .map_err(|error| error.to_string())?;
        quit_soon(app);
        return Ok(json!({ "action": "opened" }));
    }
    #[cfg(target_os = "macos")]
    {
        app.opener()
            .open_path(&snapshot.file_path, None::<&str>)
            .map_err(|error| error.to_string())?;
        quit_soon(app);
        return Ok(json!({ "action": "opened" }));
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        app.opener()
            .reveal_item_in_dir(&snapshot.file_path)
            .map_err(|error| error.to_string())?;
        Ok(json!({ "action": "revealed" }))
    }
}

async fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = tokio::fs::File::open(path).await.map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = {
            use tokio::io::AsyncReadExt;
            file.read(&mut buffer).await.map_err(|error| error.to_string())?
        };
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_semantically() {
        assert_eq!(parse_version("v1.2.3-beta"), Some([1, 2, 3]));
        assert_eq!(parse_version("1.2"), Some([1, 2, 0]));
        assert!(is_newer("1.10.0", "1.9.9"));
        assert!(!is_newer("1.2.0", "1.2.0"));
        assert!(!is_newer("garbage", "1.0.0"));
    }

    #[test]
    fn checksums_and_proxy_parse() {
        let text = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  app.dmg\n";
        let map = parse_checksums(text);
        assert_eq!(
            map.get("app.dmg").map(String::as_str),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert_eq!(normalize_proxy("system").unwrap(), "");
        assert_eq!(normalize_proxy("direct").unwrap(), "direct");
        assert_eq!(normalize_proxy("socks5h://127.0.0.1:1080/").unwrap(), "socks5://127.0.0.1:1080");
        assert!(normalize_proxy("http://127.0.0.1").is_err());
        let map = parse_checksums("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  DeskFlow Drop_0.1.0_aarch64.dmg\n");
        assert_eq!(
            checksum_for(&map, "DeskFlow.Drop_0.1.0_aarch64.dmg").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
    }

    #[test]
    fn asset_selection_matches_platform_and_arch() {
        let assets = vec![
            Asset { name: "DeskFlow Drop_0.1.0_aarch64.dmg".to_string(), size: 1, sha256: String::new() },
            Asset { name: "DeskFlow Drop_0.1.0_x64.dmg".to_string(), size: 1, sha256: String::new() },
            Asset { name: "DeskFlow Drop_0.1.0_arm64-setup.exe".to_string(), size: 1, sha256: String::new() },
            Asset { name: "DeskFlow Drop_0.1.0_x64-setup.exe".to_string(), size: 1, sha256: String::new() },
        ];
        assert_eq!(pick_asset("macos", "aarch64", &assets).unwrap().name, "DeskFlow Drop_0.1.0_aarch64.dmg");
        assert_eq!(pick_asset("macos", "x86_64", &assets).unwrap().name, "DeskFlow Drop_0.1.0_x64.dmg");
        assert_eq!(pick_asset("windows", "aarch64", &assets).unwrap().name, "DeskFlow Drop_0.1.0_arm64-setup.exe");
        assert_eq!(pick_asset("windows", "x86_64", &assets).unwrap().name, "DeskFlow Drop_0.1.0_x64-setup.exe");
        assert!(pick_asset("linux", "x86_64", &assets).is_none());
    }

    #[test]
    fn parses_feed_and_expanded_assets_fallback() {
        let feed = r#"<?xml version="1.0"?><feed><entry>
            <id>tag:github.com,2008:Repository/1/rust-v0.1.3</id>
            <link rel="alternate" type="text/html" href="https://github.com/TansirFlow/deskflow-drop/releases/tag/rust-v0.1.3"/>
            <title>DeskFlow Drop (Tauri) 0.1.3</title></entry>
            <entry><link rel="alternate" href="https://github.com/TansirFlow/deskflow-drop/releases/tag/rust-v0.1.2"/></entry>
            <entry><link rel="alternate" href="https://github.com/TansirFlow/deskflow-drop/releases/tag/v1.12.0"/></entry></feed>"#;
        assert_eq!(parse_atom_release_tag(feed).as_deref(), Some("rust-v0.1.3"));
        assert_eq!(parse_atom_release_tag("<feed><entry><link href=\"https://github.com/a/b/releases/tag/v1.0.0\"/></entry></feed>"), None);

        let html = r#"<ul><li data-view-component="true" class="Box-row">
            <a href="/TansirFlow/deskflow-drop/releases/download/rust-v0.1.3/DeskFlow.Drop_0.1.3_aarch64.dmg" rel="nofollow" class="wb-break-all">
              <span class="text-bold">DeskFlow.Drop_0.1.3_aarch64.dmg</span>
            </a>
            <span class="Truncate-text">sha256:894eaa386a146fc92fceeee966147787c3f6e1afee8892f8f030b686054600a5</span>
            <span class="color-fg-muted text-right">3.49 MB</span></li>
            <li><a href="/TansirFlow/deskflow-drop/archive/refs/tags/rust-v0.1.3.zip"><span class="text-bold">Source code</span></a></li></ul>"#;
        let assets = parse_expanded_assets(html);
        assert_eq!(assets.len(), 1);
        assert_eq!(assets[0].name, "DeskFlow.Drop_0.1.3_aarch64.dmg");
        assert_eq!(assets[0].sha256, "894eaa386a146fc92fceeee966147787c3f6e1afee8892f8f030b686054600a5");
        assert!(assets[0].size > 3_000_000);
    }

    #[tokio::test]
    #[ignore]
    async fn live_feed_fallback_lists_assets() {
        let client = reqwest::Client::builder()
            .user_agent("DeskFlow-Drop-Updater")
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap();
        let feed = client
            .get("https://github.com/TansirFlow/deskflow-drop/releases.atom")
            .send()
            .await
            .expect("fetch feed");
        assert!(feed.status().is_success(), "feed status {}", feed.status());
        let feed_text = feed.text().await.unwrap();
        let tag = parse_atom_release_tag(&feed_text).expect("rust release tag");
        let html = client
            .get(format!(
                "https://github.com/TansirFlow/deskflow-drop/releases/expanded_assets/{}",
                urlencoding::encode(&tag)
            ))
            .send()
            .await
            .expect("fetch assets")
            .text()
            .await
            .unwrap();
        let assets = parse_expanded_assets(&html);
        assert!(
            assets.iter().any(|asset| asset.name.ends_with(".dmg") && asset.sha256.len() == 64),
            "tag={tag} assets={:?}",
            assets.iter().map(|asset| (&asset.name, asset.size, asset.sha256.len())).collect::<Vec<_>>()
        );
    }

    #[tokio::test]
    #[ignore]
    async fn live_github_api_uses_default_proxy() {
        let client = reqwest::Client::builder()
            .user_agent("DeskFlow-Drop-Updater")
            .timeout(Duration::from_secs(20))
            .build()
            .unwrap();
        let response = client
            .get("https://api.github.com/repos/TansirFlow/deskflow-drop/releases?per_page=1")
            .send()
            .await
            .expect("request through system proxy");
        assert!(response.status().is_success(), "status {}", response.status());
    }
}
