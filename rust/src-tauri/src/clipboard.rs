use crate::network::NetworkService;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const MAX_CLIPBOARD_ENTRIES: usize = 20_000;
pub const MAX_CLIPBOARD_MANIFEST_BYTES: usize = 8 * 1024 * 1024;
pub const CLIPBOARD_MOUNT_DIR: &str = "clipboard-mount";
const MAX_CLIPBOARD_DEPTH: usize = 64;
const WATCH_INTERVAL: Duration = Duration::from_millis(350);

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub is_dir: bool,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub modified_ms: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardManifest {
    #[serde(default)]
    pub session: String,
    #[serde(default)]
    pub source_peer_id: String,
    #[serde(default)]
    pub source_name: String,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub entries: Vec<ClipboardEntry>,
}

#[derive(Clone, Debug)]
pub struct OutgoingClipboard {
    pub paths: Vec<PathBuf>,
    pub created_at: u64,
}

#[derive(Clone, Debug)]
pub struct IncomingEntry {
    pub index: usize,
    pub display_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Clone, Debug)]
pub struct IncomingClipboard {
    pub manifest: ClipboardManifest,
    pub entries: Vec<IncomingEntry>,
    pub source_host: String,
    pub source_port: u16,
    pub source_code: String,
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn clipboard_mount_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(CLIPBOARD_MOUNT_DIR)
}

fn metadata_modified_ms(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn collect_manifest(
    paths: &[PathBuf],
    peer_id: &str,
    source_name: &str,
) -> Option<(ClipboardManifest, Vec<PathBuf>)> {
    let mut entries: Vec<ClipboardEntry> = Vec::new();
    let mut sources: Vec<PathBuf> = Vec::new();
    for path in paths {
        if entries.len() >= MAX_CLIPBOARD_ENTRIES {
            break;
        }
        let Ok(metadata) = std::fs::symlink_metadata(path) else {
            continue;
        };
        if metadata.file_type().is_symlink() || (!metadata.is_dir() && !metadata.is_file()) {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        entries.push(ClipboardEntry {
            path: name.to_string(),
            is_dir: metadata.is_dir(),
            size: if metadata.is_file() { metadata.len() } else { 0 },
            modified_ms: metadata_modified_ms(&metadata),
        });
        sources.push(path.clone());
        if metadata.is_dir() {
            walk_directory(path, name, &mut entries, &mut sources, 0);
        }
    }
    if entries.is_empty() {
        return None;
    }
    Some((
        ClipboardManifest {
            session: uuid::Uuid::new_v4().to_string(),
            source_peer_id: peer_id.to_string(),
            source_name: source_name.to_string(),
            created_at: now_millis(),
            entries,
        },
        sources,
    ))
}

fn walk_directory(
    directory: &Path,
    prefix: &str,
    entries: &mut Vec<ClipboardEntry>,
    sources: &mut Vec<PathBuf>,
    depth: usize,
) {
    if depth >= MAX_CLIPBOARD_DEPTH {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(directory) else {
        return;
    };
    let mut children: Vec<_> = read_dir.flatten().collect();
    children.sort_by_key(|entry| entry.file_name());
    for child in children {
        if entries.len() >= MAX_CLIPBOARD_ENTRIES {
            break;
        }
        let path = child.path();
        let Ok(metadata) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if metadata.file_type().is_symlink() || (!metadata.is_dir() && !metadata.is_file()) {
            continue;
        }
        let Some(name) = child.file_name().to_str().map(|value| value.to_string()) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        let relative = format!("{prefix}/{name}");
        let is_dir = metadata.is_dir();
        entries.push(ClipboardEntry {
            path: relative.clone(),
            is_dir,
            size: if is_dir { 0 } else { metadata.len() },
            modified_ms: metadata_modified_ms(&metadata),
        });
        sources.push(path.clone());
        if is_dir {
            walk_directory(&path, &relative, entries, sources, depth + 1);
        }
    }
}

fn is_reserved_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
            | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
            | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    )
}

fn sanitize_component(value: &str, windows: bool) -> String {
    let mut result = String::new();
    for character in value.chars() {
        let invalid = character == '/'
            || character == '\0'
            || character.is_control()
            || (windows && matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\\'));
        if invalid {
            result.push('_');
        } else {
            result.push(character);
        }
    }
    if windows {
        while result.ends_with(' ') || result.ends_with('.') {
            result.pop();
        }
        if result.is_empty() {
            result.push('_');
        }
        if is_reserved_windows_name(&result) {
            result = format!("_{result}");
        }
    } else if result.is_empty() || result == "." || result == ".." {
        result = "_".to_string();
    }
    result
}

fn sanitize_relative_path(raw: &str, windows: bool) -> Vec<String> {
    raw.split('/')
        .filter(|part| !part.is_empty() && *part != "." && *part != "..")
        .map(|part| sanitize_component(part, windows))
        .collect()
}

pub fn build_incoming(
    manifest: ClipboardManifest,
    source_host: String,
    source_port: u16,
    source_code: String,
) -> IncomingClipboard {
    let windows = cfg!(windows);
    let mut entries: Vec<IncomingEntry> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for (index, entry) in manifest.entries.iter().enumerate() {
        let components = sanitize_relative_path(&entry.path, windows);
        if components.is_empty() {
            continue;
        }
        let display_path = components.join("/");
        if !seen.insert(display_path.clone()) {
            continue;
        }
        entries.push(IncomingEntry {
            index,
            display_path,
            is_dir: entry.is_dir,
            size: entry.size,
            modified_ms: entry.modified_ms,
        });
    }
    IncomingClipboard {
        manifest,
        entries,
        source_host,
        source_port,
        source_code,
    }
}

pub fn parent_display_path(path: &str) -> &str {
    match path.rfind('/') {
        Some(index) => &path[..index],
        None => "",
    }
}

pub fn url_host(host: &str) -> String {
    let trimmed = host.trim();
    if trimmed.contains(':') && !trimmed.starts_with('[') {
        format!("[{trimmed}]")
    } else {
        trimmed.to_string()
    }
}

pub fn content_url(incoming: &IncomingClipboard, index: usize) -> String {
    format!(
        "http://{}:{}/api/clipboard/content?session={}&index={}",
        url_host(&incoming.source_host),
        incoming.source_port,
        urlencoding::encode(&incoming.manifest.session),
        index
    )
}

#[cfg(target_os = "macos")]
fn platform_change_token() -> u64 {
    crate::clipboard_mac::change_token()
}

#[cfg(target_os = "windows")]
fn platform_change_token() -> u64 {
    crate::clipboard_win::change_token()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn platform_change_token() -> u64 {
    0
}

#[cfg(target_os = "macos")]
fn platform_read_file_paths() -> Option<Vec<PathBuf>> {
    crate::clipboard_mac::read_file_paths()
}

#[cfg(target_os = "windows")]
fn platform_read_file_paths() -> Option<Vec<PathBuf>> {
    crate::clipboard_win::read_file_paths()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn platform_read_file_paths() -> Option<Vec<PathBuf>> {
    None
}

fn read_local_file_paths(data_dir: &Path) -> Option<Vec<PathBuf>> {
    let paths = platform_read_file_paths()?;
    let mount_dir = clipboard_mount_dir(data_dir);
    let filtered: Vec<PathBuf> = paths
        .into_iter()
        .filter(|path| !crate::utils::is_path_inside(&mount_dir, path))
        .collect();
    if filtered.is_empty() {
        None
    } else {
        Some(filtered)
    }
}

pub fn start_watcher(network: NetworkService) {
    tauri::async_runtime::spawn(async move {
        let mut last_token = platform_change_token();
        loop {
            tokio::select! {
                _ = network.stop_token.cancelled() => break,
                _ = tokio::time::sleep(WATCH_INTERVAL) => {}
            }
            let token = platform_change_token();
            if token == last_token {
                continue;
            }
            last_token = token;
            let Some(paths) = read_local_file_paths(&network.store.data_dir) else {
                continue;
            };
            let config = network.store.config();
            let Some(pairing) = config.pairing.clone() else {
                continue;
            };
            if pairing.code.is_empty() {
                continue;
            }
            let Some(peer) = network.connected_peer() else {
                continue;
            };
            if peer.peer_id != pairing.peer_id {
                continue;
            }
            let Some((manifest, sources)) = collect_manifest(&paths, &config.peer_id, &config.name) else {
                continue;
            };
            let session = manifest.session.clone();
            network.remember_outgoing_clipboard(session, sources);
            let url = format!(
                "http://{}:{}/api/clipboard/manifest",
                url_host(&peer.host),
                peer.port
            );
            let request = network
                .http_client
                .post(url)
                .timeout(Duration::from_secs(20))
                .header("Authorization", format!("Bearer {}", pairing.code))
                .header("X-Peer-Id", config.peer_id.clone())
                .header("X-Peer-Name", urlencoding::encode(&config.name).to_string())
                .header("X-Peer-Platform", config.platform.clone())
                .header("X-Peer-Port", network.http_port().to_string())
                .header("X-Peer-Code", config.pairing_code.clone())
                .json(&manifest);
            match request.send().await {
                Ok(response) if response.status().is_success() => {}
                Ok(response) => {
                    eprintln!("[clipboard] manifest rejected: HTTP {}", response.status().as_u16());
                }
                Err(error) => {
                    eprintln!("[clipboard] manifest send failed: {error}");
                }
            }
        }
    });
}

#[cfg(target_os = "macos")]
pub fn apply_incoming(network: &NetworkService, incoming: &IncomingClipboard) -> Result<(), String> {
    let mount_dir = clipboard_mount_dir(&network.store.data_dir);
    crate::clipboard_mac::apply_incoming(
        incoming,
        &mount_dir,
        network.http_port(),
        network.dav_token(),
    )
}

#[cfg(target_os = "windows")]
pub fn apply_incoming(network: &NetworkService, incoming: &IncomingClipboard) -> Result<(), String> {
    let _ = network;
    crate::clipboard_win::apply_incoming(incoming)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn apply_incoming(_network: &NetworkService, _incoming: &IncomingClipboard) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn shutdown(network: &NetworkService) {
    let mount_dir = clipboard_mount_dir(&network.store.data_dir);
    crate::clipboard_mac::shutdown(&mount_dir);
}

#[cfg(not(target_os = "macos"))]
pub fn shutdown(_network: &NetworkService) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn sanitizes_display_paths_per_platform() {
        let windows = sanitize_relative_path("../folder/aux.txt", true);
        assert_eq!(windows, vec!["folder", "_aux.txt"]);
        let windows_illegal = sanitize_relative_path("a<b>/c:d?.txt", true);
        assert_eq!(windows_illegal, vec!["a_b_", "c_d_.txt"]);
        let unix = sanitize_relative_path("a:b/c\\d.txt", false);
        assert_eq!(unix, vec!["a:b", "c\\d.txt"]);
        assert!(sanitize_relative_path(".././..", false).is_empty());
    }

    #[test]
    fn collects_nested_manifest_and_builds_incoming() {
        let root = std::env::current_dir()
            .unwrap()
            .join(".test-tmp")
            .join(format!("clipboard_manifest_{}", uuid::Uuid::new_v4()));
        let folder = root.join("资料夹");
        fs::create_dir_all(folder.join("sub")).unwrap();
        fs::write(root.join("top.txt"), b"top").unwrap();
        fs::write(folder.join("readme.md"), b"readme").unwrap();
        fs::write(folder.join("sub").join("data.bin"), b"0123456789").unwrap();
        let (manifest, sources) = collect_manifest(
            &[root.join("top.txt"), folder.clone()],
            "peer-1",
            "Test",
        )
        .expect("manifest");
        assert_eq!(sources.len(), manifest.entries.len());
        assert_eq!(manifest.entries[0].path, "top.txt");
        assert_eq!(manifest.entries[1].path, "资料夹");
        assert!(manifest.entries[1].is_dir);
        assert_eq!(manifest.entries[2].path, "资料夹/readme.md");
        assert_eq!(manifest.entries[4].path, "资料夹/sub/data.bin");
        assert_eq!(manifest.entries[4].size, 10);
        let incoming = build_incoming(manifest, "127.0.0.1".to_string(), 47822, "CODE".to_string());
        assert_eq!(incoming.entries.len(), 5);
        assert_eq!(incoming.entries[2].display_path, "资料夹/readme.md");
        assert_eq!(parent_display_path(&incoming.entries[4].display_path), "资料夹/sub");
        assert!(content_url(&incoming, 4).contains("index=4"));
        let _ = fs::remove_dir_all(&root);
    }
}
