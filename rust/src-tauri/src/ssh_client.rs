use crate::config::Host;
use crate::ssh_metrics::{normalize_known_host_key, parse_jump_spec};
use crate::utils::{expand_home, home_dir};
use russh::client::{self, Handle};
use russh::keys::agent::client::AgentClient;
use russh::keys::agent::AgentIdentity;
use russh::keys::{load_secret_key, HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg, Disconnect};
use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::time::timeout;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
const AUTH_TIMEOUT: Duration = Duration::from_secs(15);
const KEEPALIVE_INTERVAL: Duration = Duration::from_secs(30);
const KEEPALIVE_MAX: usize = 3;
const DEFAULT_KEY_NAMES: [&str; 3] = ["id_ed25519", "id_ecdsa", "id_rsa"];

static KNOWN_HOSTS_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug)]
pub struct RemoteTarget {
    pub host: String,
    pub port: u16,
}

struct ClientHandler {
    known_hosts_path: PathBuf,
    host: String,
    port: u16,
    reject_reason: Arc<Mutex<Option<String>>>,
    remote_target: Option<RemoteTarget>,
}

impl ClientHandler {
    fn new(
        known_hosts_path: PathBuf,
        host: String,
        port: u16,
        reject_reason: Arc<Mutex<Option<String>>>,
        remote_target: Option<RemoteTarget>,
    ) -> Self {
        Self {
            known_hosts_path,
            host,
            port,
            reject_reason,
            remote_target,
        }
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        match verify_host_key(&self.known_hosts_path, &self.host, self.port, key) {
            Ok(()) => Ok(true),
            Err(message) => {
                *self.reject_reason.lock().unwrap() = Some(message);
                Ok(false)
            }
        }
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        _connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let Some(target) = self.remote_target.clone() else {
            reply.reject(russh::ChannelOpenFailure::AdministrativelyProhibited).await;
            return Ok(());
        };
        let host = strip_brackets(&target.host).to_string();
        match timeout(
            CONNECT_TIMEOUT,
            TcpStream::connect((host.as_str(), target.port)),
        )
        .await
        {
            Ok(Ok(mut tcp)) => {
                reply.accept().await;
                tauri::async_runtime::spawn(async move {
                    let mut stream = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut stream, &mut tcp).await;
                });
            }
            _ => {
                reply.reject(russh::ChannelOpenFailure::ConnectFailed).await;
            }
        }
        Ok(())
    }
}

type Msg = russh::client::Msg;

pub struct SshConnection {
    handle: Arc<Handle<ClientHandler>>,
    jump: Option<Arc<Handle<ClientHandler>>>,
}

pub struct SshExec {
    connection: SshConnection,
    channel: Channel<Msg>,
}

impl SshExec {
    pub async fn next(&mut self) -> Option<ChannelMsg> {
        self.channel.wait().await
    }

    pub async fn disconnect(&self) {
        let _ = self.channel.close().await;
        self.connection.disconnect().await;
    }
}

impl SshConnection {
    pub async fn connect(
        host: &Host,
        known_hosts_path: &Path,
        remote_target: Option<RemoteTarget>,
    ) -> Result<Self, String> {
        let target_host = strip_brackets(&host.host).to_string();
        let target_reject = Arc::new(Mutex::new(None));
        let target_handler = ClientHandler::new(
            known_hosts_path.to_path_buf(),
            target_host.clone(),
            host.port,
            target_reject.clone(),
            remote_target,
        );
        let username = resolve_username(host);

        if let Some(jump) = parse_jump_spec(&host.jump) {
            let jump_host = strip_brackets(&jump.host).to_string();
            let jump_reject = Arc::new(Mutex::new(None));
            let jump_handler = ClientHandler::new(
                known_hosts_path.to_path_buf(),
                jump_host.clone(),
                jump.port,
                jump_reject.clone(),
                None,
            );
            let jump_tcp = connect_tcp(&jump_host, jump.port).await?;
            let mut jump_handle =
                handshake_stream(jump_tcp, jump_handler, jump_reject.clone()).await?;
            let jump_user = if jump.username.is_empty() {
                local_username()
            } else {
                jump.username.clone()
            };
            timeout(AUTH_TIMEOUT, authenticate_jump(&mut jump_handle, &jump_user, host))
                .await
                .map_err(|_| "Connection timed out".to_string())??;
            let jump_handle = Arc::new(jump_handle);

            let channel = timeout(
                CONNECT_TIMEOUT,
                jump_handle.channel_open_direct_tcpip(
                    target_host,
                    host.port as u32,
                    "127.0.0.1",
                    0,
                ),
            )
            .await
            .map_err(|_| "Connection timed out".to_string())?
            .map_err(|error| channel_error_text(&error, &target_reject))?;
            let stream = channel.into_stream();
            let mut target_handle =
                handshake_stream(stream, target_handler, target_reject.clone()).await?;
            timeout(AUTH_TIMEOUT, authenticate_target(&mut target_handle, &username, host))
                .await
                .map_err(|_| "Connection timed out".to_string())??;
            Ok(Self {
                handle: Arc::new(target_handle),
                jump: Some(jump_handle),
            })
        } else {
            let tcp = connect_tcp(&target_host, host.port).await?;
            let mut target_handle =
                handshake_stream(tcp, target_handler, target_reject.clone()).await?;
            timeout(AUTH_TIMEOUT, authenticate_target(&mut target_handle, &username, host))
                .await
                .map_err(|_| "Connection timed out".to_string())??;
            Ok(Self {
                handle: Arc::new(target_handle),
                jump: None,
            })
        }
    }

    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    pub async fn open_session(&self) -> Result<Channel<Msg>, String> {
        timeout(CONNECT_TIMEOUT, self.handle.channel_open_session())
            .await
            .map_err(|_| "Connection timed out".to_string())?
            .map_err(|error| error_text(&error, None))
    }

    pub async fn open_direct_tcpip(
        &self,
        host: &str,
        port: u16,
        origin: SocketAddr,
    ) -> Result<Channel<Msg>, String> {
        let target = strip_brackets(host).to_string();
        timeout(
            CONNECT_TIMEOUT,
            self.handle.channel_open_direct_tcpip(
                target,
                port as u32,
                origin.ip().to_string(),
                origin.port() as u32,
            ),
        )
        .await
        .map_err(|_| "Connection timed out".to_string())?
        .map_err(|error| channel_error_text(&error, &Arc::new(Mutex::new(None))))
    }

    pub async fn tcpip_forward(&self, address: &str, port: u16) -> Result<u32, String> {
        let address = strip_brackets(address).to_string();
        timeout(CONNECT_TIMEOUT, self.handle.tcpip_forward(address, port as u32))
            .await
            .map_err(|_| "Connection timed out".to_string())?
            .map_err(|error| error_text(&error, None))
    }

    pub async fn cancel_tcpip_forward(&self, address: &str, port: u16) {
        let address = strip_brackets(address).to_string();
        let _ = timeout(
            Duration::from_secs(2),
            self.handle.cancel_tcpip_forward(address, port as u32),
        )
        .await;
    }

    pub async fn disconnect(&self) {
        let _ = self
            .handle
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
        if let Some(jump) = &self.jump {
            let _ = jump.disconnect(Disconnect::ByApplication, "", "en").await;
        }
    }
}

pub async fn exec_stream(
    host: &Host,
    known_hosts_path: &Path,
    command: &str,
) -> Result<SshExec, String> {
    let connection = SshConnection::connect(host, known_hosts_path, None).await?;
    let channel = connection.open_session().await?;
    channel
        .exec(true, command.as_bytes().to_vec())
        .await
        .map_err(|error| error_text(&error, None))?;
    Ok(SshExec { connection, channel })
}

pub async fn exec_capture(
    host: &Host,
    known_hosts_path: &Path,
    command: &str,
    duration: Duration,
) -> Result<(i32, String, String), String> {
    match timeout(
        duration,
        capture_inner(host, known_hosts_path, command),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => Err("连接超时，请检查网络、端口和私钥".to_string()),
    }
}

async fn capture_inner(
    host: &Host,
    known_hosts_path: &Path,
    command: &str,
) -> Result<(i32, String, String), String> {
    let mut exec = exec_stream(host, known_hosts_path, command).await?;
    let mut stdout: Vec<u8> = Vec::new();
    let mut stderr: Vec<u8> = Vec::new();
    let mut code: i32 = -1;
    while let Some(message) = exec.next().await {
        match message {
            ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
            ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => code = exit_status as i32,
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    exec.disconnect().await;
    Ok((
        code,
        String::from_utf8_lossy(&stdout).to_string(),
        String::from_utf8_lossy(&stderr).to_string(),
    ))
}

async fn handshake_stream<R>(
    stream: R,
    handler: ClientHandler,
    reject_reason: Arc<Mutex<Option<String>>>,
) -> Result<Handle<ClientHandler>, String>
where
    R: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let config = Arc::new(client::Config {
        keepalive_interval: Some(KEEPALIVE_INTERVAL),
        keepalive_max: KEEPALIVE_MAX,
        nodelay: true,
        ..Default::default()
    });
    match timeout(
        HANDSHAKE_TIMEOUT,
        client::connect_stream(config, stream, handler),
    )
    .await
    {
        Ok(Ok(handle)) => Ok(handle),
        Ok(Err(error)) => {
            let reason = reject_reason.lock().unwrap().clone();
            Err(error_text(&error, reason))
        }
        Err(_) => Err("Connection timed out".to_string()),
    }
}

async fn connect_tcp(host: &str, port: u16) -> Result<TcpStream, String> {
    let host = strip_brackets(host);
    let addrs: Vec<SocketAddr> = match timeout(CONNECT_TIMEOUT, tokio::net::lookup_host((host, port))).await {
        Err(_) => return Err(format!("Could not resolve hostname {host}: timed out")),
        Ok(Err(error)) => return Err(format!("Could not resolve hostname {host}: {error}")),
        Ok(Ok(iter)) => iter.collect(),
    };
    if addrs.is_empty() {
        return Err(format!("Could not resolve hostname {host}"));
    }
    let mut first_error: Option<String> = None;
    for addr in addrs {
        match timeout(CONNECT_TIMEOUT, TcpStream::connect(addr)).await {
            Ok(Ok(stream)) => {
                let _ = stream.set_nodelay(true);
                return Ok(stream);
            }
            Ok(Err(error)) => {
                let message = match error.kind() {
                    std::io::ErrorKind::ConnectionRefused => "Connection refused".to_string(),
                    std::io::ErrorKind::TimedOut => "Connection timed out".to_string(),
                    _ => format!("Connection failed: {error}"),
                };
                if first_error.is_none() {
                    first_error = Some(message);
                }
            }
            Err(_) => {
                if first_error.is_none() {
                    first_error = Some("Connection timed out".to_string());
                }
            }
        }
    }
    Err(first_error.unwrap_or_else(|| "Connection failed".to_string()))
}

async fn authenticate_target(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    host: &Host,
) -> Result<(), String> {
    if host.auth_type == "key" {
        let path = expand_home(&host.key_path);
        let key = load_secret_key(&path, None)
            .map_err(|error| format!("load key {}: {error}", path))?;
        if auth_with_private_key(handle, username, key).await? {
            return Ok(());
        }
        return Err("Permission denied (publickey).".to_string());
    }
    if auth_with_agent(handle, username).await? {
        return Ok(());
    }
    if auth_with_default_keys(handle, username, &HashSet::new()).await? {
        return Ok(());
    }
    Err("Permission denied (publickey).".to_string())
}

async fn authenticate_jump(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    host: &Host,
) -> Result<(), String> {
    let mut tried: HashSet<PathBuf> = HashSet::new();
    if host.auth_type == "key" && !host.key_path.trim().is_empty() {
        let path = expand_home(&host.key_path);
        if Path::new(&path).is_file() {
            tried.insert(PathBuf::from(&path));
            if let Ok(key) = load_secret_key(&path, None) {
                if auth_with_private_key(handle, username, key).await? {
                    return Ok(());
                }
            }
        }
    }
    if auth_with_agent(handle, username).await? {
        return Ok(());
    }
    if auth_with_default_keys(handle, username, &tried).await? {
        return Ok(());
    }
    Err("Permission denied (publickey).".to_string())
}

async fn auth_with_private_key(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    key: PrivateKey,
) -> Result<bool, String> {
    let rsa_hash = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
    let result = handle
        .authenticate_publickey(
            username,
            PrivateKeyWithHashAlg::new(Arc::new(key), rsa_hash),
        )
        .await
        .map_err(|error| error_text(&error, None))?;
    Ok(result.success())
}

async fn auth_with_default_keys(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    tried: &HashSet<PathBuf>,
) -> Result<bool, String> {
    let Some(home) = home_dir() else {
        return Ok(false);
    };
    for name in DEFAULT_KEY_NAMES {
        let path = Path::new(&home).join(".ssh").join(name);
        if tried.contains(&path) || !path.is_file() {
            continue;
        }
        let Ok(key) = load_secret_key(&path, None) else {
            continue;
        };
        if auth_with_private_key(handle, username, key).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

async fn auth_with_agent(
    handle: &mut Handle<ClientHandler>,
    username: &str,
) -> Result<bool, String> {
    let rsa_hash = handle.best_supported_rsa_hash().await.ok().flatten().flatten();
    #[cfg(unix)]
    {
        if let Ok(agent) = AgentClient::connect_env().await {
            if agent_identities_auth(handle, username, agent, rsa_hash).await? {
                return Ok(true);
            }
        }
    }
    #[cfg(windows)]
    {
        if let Ok(agent) =
            AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
        {
            if agent_identities_auth(handle, username, agent, rsa_hash).await? {
                return Ok(true);
            }
        }
        if let Ok(agent) = AgentClient::connect_pageant().await {
            if agent_identities_auth(handle, username, agent, rsa_hash).await? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

async fn agent_identities_auth<S>(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    mut agent: AgentClient<S>,
    rsa_hash: Option<HashAlg>,
) -> Result<bool, String>
where
    S: AsyncRead + AsyncWrite + Unpin + Send,
{
    let identities = match agent.request_identities().await {
        Ok(identities) => identities,
        Err(_) => return Ok(false),
    };
    for identity in identities {
        let result = match &identity {
            AgentIdentity::PublicKey { key, .. } => {
                handle
                    .authenticate_publickey_with(username, key.clone(), rsa_hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                handle
                    .authenticate_certificate_with(username, certificate.clone(), rsa_hash, &mut agent)
                    .await
            }
        };
        match result {
            Ok(auth) if auth.success() => return Ok(true),
            Ok(_) => {}
            Err(_) => {}
        }
    }
    Ok(false)
}

fn resolve_username(host: &Host) -> String {
    if host.username.trim().is_empty() {
        local_username()
    } else {
        host.username.trim().to_string()
    }
}

fn local_username() -> String {
    std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "root".to_string())
}

fn strip_brackets(host: &str) -> &str {
    host.trim().trim_matches(|character| character == '[' || character == ']')
}

fn known_host_name(host: &str, port: u16) -> String {
    let host = strip_brackets(host);
    if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    }
}

fn host_pattern_matches(pattern: &str, host: &str, port: u16) -> bool {
    let pattern = pattern.trim();
    if pattern.is_empty() || pattern.starts_with('|') {
        return false;
    }
    let (pattern_host, pattern_port) = normalize_known_host_key(pattern);
    pattern_host == host && pattern_port == port
}

fn verify_host_key(
    known_hosts_path: &Path,
    host: &str,
    port: u16,
    key: &PublicKeyOrCertificate,
) -> Result<(), String> {
    let (server_key, algorithm) = match key {
        PublicKeyOrCertificate::PublicKey { key, .. } => {
            (key.clone(), key.algorithm().as_str().to_string())
        }
        PublicKeyOrCertificate::Certificate(certificate) => {
            let key = PublicKey::new(certificate.public_key().clone(), "");
            (key.clone(), key.algorithm().as_str().to_string())
        }
    };
    let normalized_host = strip_brackets(host).to_ascii_lowercase();
    let _guard = KNOWN_HOSTS_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let content = match std::fs::read_to_string(known_hosts_path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => {
            if std::env::var_os("DESKFLOW_DEBUG").is_some() {
                eprintln!("[dfd] known_hosts read failed: {error}");
            }
            String::new()
        }
    };
    let mut mismatch: Option<(usize, PublicKey)> = None;
    for (index, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut fields = trimmed.split_whitespace();
        let Some(host_field) = fields.next() else {
            continue;
        };
        if host_field.starts_with('@') {
            continue;
        }
        let Some(key_type) = fields.next() else {
            continue;
        };
        let Some(key_data) = fields.next() else {
            continue;
        };
        if !host_field
            .split(',')
            .any(|pattern| host_pattern_matches(pattern, &normalized_host, port))
        {
            continue;
        }
        if key_type != algorithm {
            continue;
        }
        let Ok(parsed) = PublicKey::from_openssh(&format!("{key_type} {key_data}")) else {
            continue;
        };
        if parsed.key_data() == server_key.key_data() {
            return Ok(());
        }
        if mismatch.is_none() {
            mismatch = Some((index + 1, parsed));
        }
    }
    if let Some((line, _old_key)) = mismatch {
        return Err(format_host_key_error(known_hosts_path, line, &server_key));
    }
    append_known_host(known_hosts_path, host, port, &server_key);
    Ok(())
}

fn format_host_key_error(path: &Path, line: usize, server_key: &PublicKey) -> String {
    let fingerprint = server_key.fingerprint(HashAlg::Sha256);
    format!(
        "@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n\
         @    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n\
         @@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n\
         Host key verification failed.\n\
         Offending key in {}:{}\n\
         Server host key {}",
        path.display(),
        line,
        fingerprint
    )
}

fn append_known_host(path: &Path, host: &str, port: u16, key: &PublicKey) {
    let Ok(openssh) = key.to_openssh() else {
        return;
    };
    let line = format!("{} {}\n", known_host_name(host, port), openssh.trim());
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let needs_newline = std::fs::read(path)
        .map(|data| !data.is_empty() && !data.ends_with(b"\n"))
        .unwrap_or(false);
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Ok(mut file) = options.open(path) {
        use std::io::Write;
        if needs_newline {
            let _ = file.write_all(b"\n");
        }
        let _ = file.write_all(line.as_bytes());
    }
    if std::env::var_os("DESKFLOW_DEBUG").is_some() {
        eprintln!("[dfd] known_hosts added {}", known_host_name(host, port));
    }
}

fn error_text(error: &russh::Error, reject_reason: Option<String>) -> String {
    match error {
        russh::Error::UnknownKey => reject_reason
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "Host key verification failed.".to_string()),
        russh::Error::IO(io) => format_io_error(io),
        russh::Error::Keys(error) => format!("load key: {error}"),
        russh::Error::ConnectionTimeout
        | russh::Error::KeepaliveTimeout
        | russh::Error::InactivityTimeout => "Connection timed out".to_string(),
        russh::Error::HUP | russh::Error::Disconnect => {
            "Connection closed by remote host".to_string()
        }
        russh::Error::NotAuthenticated | russh::Error::NoAuthMethod => {
            "Permission denied (publickey).".to_string()
        }
        russh::Error::RequestDenied => {
            "remote port forwarding failed: request denied by server".to_string()
        }
        other => other.to_string(),
    }
}

fn format_io_error(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::ConnectionRefused => "Connection refused".to_string(),
        std::io::ErrorKind::TimedOut => "Connection timed out".to_string(),
        std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted => {
            "Connection closed by remote host".to_string()
        }
        _ => format!("Connection failed: {error}"),
    }
}

fn channel_error_text(
    error: &russh::Error,
    reject_reason: &Arc<Mutex<Option<String>>>,
) -> String {
    match error {
        russh::Error::ChannelOpenFailure(failure) => match failure {
            russh::ChannelOpenFailure::ConnectFailed => {
                "Channel open failed: connect failed (Connection refused or target unreachable)"
                    .to_string()
            }
            russh::ChannelOpenFailure::AdministrativelyProhibited => {
                "Channel open failed: administratively prohibited".to_string()
            }
            other => format!("Channel open failed: {other:?}"),
        },
        _ => {
            let reason = reject_reason.lock().unwrap().clone();
            error_text(error, reason)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh_metrics::extract_host_key_error;

    const KEY_A: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP+L1I1Ip/r//hPcoafA0mdTzsFzvPcFn5IyurhPvTiW known-hosts-test-a";
    const KEY_B: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMO2xFIae8gdRlMBcCbCB7kEJ6yUESTo8cKawhp7njIM known-hosts-test-b";

    fn public(key: &str) -> PublicKeyOrCertificate {
        let parsed = PublicKey::from_openssh(key).unwrap();
        PublicKeyOrCertificate::PublicKey { key: parsed, hash_alg: None }
    }

    fn fingerprint(key: &PublicKeyOrCertificate) -> String {
        match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
            PublicKeyOrCertificate::Certificate(certificate) => {
                PublicKey::new(certificate.public_key().clone(), "")
                    .fingerprint(HashAlg::Sha256)
                    .to_string()
            }
        }
    }

    fn temp_known_hosts(name: &str) -> PathBuf {
        let dir = std::env::current_dir().unwrap().join(".test-tmp");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("known_hosts_{}_{}", std::process::id(), name));
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn known_hosts_tofu_accepts_then_matches_and_detects_change() {
        let path = temp_known_hosts("tofu");
        let host = "192.0.2.10";
        let key_a = public(KEY_A);
        verify_host_key(&path, host, 2222, &key_a).expect("first trust");
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.starts_with("[192.0.2.10]:2222 ssh-ed25519 "));
        verify_host_key(&path, host, 2222, &key_a).expect("repeat match");
        assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 1);

        let key_b = public(KEY_B);
        let error = verify_host_key(&path, host, 2222, &key_b).expect_err("changed key");
        let info = extract_host_key_error(&error, &content).expect("host key info");
        assert_eq!(info.kind, "hostkey");
        assert_eq!(info.changed_host, "[192.0.2.10]:2222");
        assert_eq!(info.fingerprints, vec![fingerprint(&key_b)]);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), content, "mismatch must not modify known_hosts");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn known_hosts_default_port_and_pattern_matching() {
        let path = temp_known_hosts("ports");
        let key_a = public(KEY_A);
        verify_host_key(&path, "jump.example", 22, &key_a).expect("port 22 first trust");
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.starts_with("jump.example ssh-ed25519 "));
        verify_host_key(&path, "jump.example", 22, &key_a).expect("port 22 match");
        verify_host_key(&path, "jump.example", 2200, &key_a).expect("port 2200 separate trust");
        assert!(std::fs::read_to_string(&path).unwrap().contains("[jump.example]:2200 ssh-ed25519 "));
        let _ = std::fs::remove_file(&path);

        assert!(host_pattern_matches("[host]:2200", "host", 2200));
        assert!(host_pattern_matches("host", "host", 22));
        assert!(!host_pattern_matches("[host]:2200", "host", 22));
        assert!(!host_pattern_matches("|1|hashed=", "host", 22));
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;
    use crate::ssh_metrics::{build_monitor_script, parse_metrics_block};

    fn live_host() -> Host {
        Host {
            id: "live".to_string(),
            name: "live".to_string(),
            host: std::env::var("DESKFLOW_TEST_SSH_HOST").expect("DESKFLOW_TEST_SSH_HOST"),
            port: std::env::var("DESKFLOW_TEST_SSH_PORT")
                .ok()
                .and_then(|value| value.parse().ok())
                .unwrap_or(22),
            username: std::env::var("DESKFLOW_TEST_SSH_USER").unwrap_or_default(),
            jump: std::env::var("DESKFLOW_TEST_SSH_JUMP").unwrap_or_default(),
            auth_type: std::env::var("DESKFLOW_TEST_SSH_AUTH").unwrap_or_else(|_| "key".to_string()),
            key_path: std::env::var("DESKFLOW_TEST_SSH_KEY").unwrap_or_default(),
            gpu_user_pattern: String::new(),
            auto_connect: false,
            created_at: 0,
        }
    }

    fn live_known_hosts() -> PathBuf {
        PathBuf::from(
            std::env::var("DESKFLOW_TEST_SSH_KNOWN_HOSTS")
                .expect("DESKFLOW_TEST_SSH_KNOWN_HOSTS"),
        )
    }

    #[tokio::test]
    #[ignore]
    async fn live_host_key_mismatch_reports_offending_host() {
        use crate::ssh_metrics::extract_host_key_error;
        let host = live_host();
        let known_hosts = live_known_hosts();
        let content = std::fs::read_to_string(&known_hosts).expect("known_hosts");
        let lines: Vec<String> = content.lines().map(|line| line.to_string()).collect();
        assert!(lines.len() >= 2, "need jump and target entries: {content}");
        let jump_parts: Vec<&str> = lines[0].split_whitespace().collect();
        let mut changed = Vec::new();
        for line in &lines {
            if line.starts_with(&known_host_name(&host.host, host.port)) {
                changed.push(format!("{} {} {}", known_host_name(&host.host, host.port), jump_parts[1], jump_parts[2]));
            } else {
                changed.push(line.clone());
            }
        }
        let mismatch_path = known_hosts.with_file_name("known_hosts_mismatch");
        let changed_text = format!("{}\n", changed.join("\n"));
        std::fs::write(&mismatch_path, &changed_text).expect("write mismatch");
        let raw = exec_capture(&host, &mismatch_path, "true", Duration::from_secs(20))
            .await
            .expect_err("mismatch should fail");
        println!("mismatch raw:\n{raw}");
        assert!(raw.contains("HOST IDENTIFICATION HAS CHANGED"));
        let info = extract_host_key_error(&raw, &changed_text).expect("host key info");
        println!("host key info: {:?}", info);
        assert_eq!(info.kind, "hostkey");
        assert!(info.changed_host.contains(&host.host));
        assert!(info.fingerprints.iter().any(|value| value.starts_with("SHA256:")));
    }

    #[tokio::test]
    #[ignore]
    async fn live_local_and_remote_forward() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let host = live_host();
        let known_hosts = live_known_hosts();

        // local forward: local port -> target's loopback sshd -> SSH banner
        let connection = SshConnection::connect(&host, &known_hosts, None)
            .await
            .expect("connect local forward session");
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind local forward");
        let local_port = listener.local_addr().unwrap().port();
        let mut client = TcpStream::connect(("127.0.0.1", local_port)).await.expect("connect local listener");
        let (tcp, origin) = listener.accept().await.expect("accept local");
        let channel = connection
            .open_direct_tcpip("127.0.0.1", 22, origin)
            .await
            .expect("open direct-tcpip");
        let bridge = tokio::spawn(async move {
            let mut stream = channel.into_stream();
            let mut tcp = tcp;
            let _ = tokio::io::copy_bidirectional(&mut stream, &mut tcp).await;
        });
        let mut banner = vec![0u8; 64];
        let read = tokio::time::timeout(Duration::from_secs(10), client.read(&mut banner))
            .await
            .expect("banner timeout")
            .expect("banner read");
        let text = String::from_utf8_lossy(&banner[..read]).to_string();
        println!("local forward banner={text:?}");
        assert!(text.starts_with("SSH-2.0"), "unexpected banner {text:?}");
        drop(client);
        let _ = tokio::time::timeout(Duration::from_secs(5), bridge).await;
        connection.disconnect().await;

        // remote forward: target:remote_port -> local listener
        let local_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind local target");
        let local_target_port = local_listener.local_addr().unwrap().port();
        let remote_connection = SshConnection::connect(
            &host,
            &known_hosts,
            Some(RemoteTarget { host: "127.0.0.1".to_string(), port: local_target_port }),
        )
        .await
        .expect("connect remote forward session");
        let remote_port = 35000 + (std::process::id() % 10000) as u16;
        remote_connection
            .tcpip_forward("127.0.0.1", remote_port)
            .await
            .expect("tcpip_forward");
        let accept_task = tokio::spawn(async move {
            let (mut tcp, _) = local_listener.accept().await.expect("accept local target");
            tcp.write_all(b"REMOTE_OK\n").await.expect("write");
            let _ = tcp.shutdown().await;
        });
        let command = format!(
            "python3 -c \"import socket; s=socket.create_connection(('127.0.0.1',{remote_port}),5); print(s.recv(64).decode().strip())\""
        );
        let (code, stdout, stderr) =
            exec_capture(&host, &known_hosts, &command, Duration::from_secs(20))
                .await
                .expect("exec remote probe");
        println!("remote forward code={code} stdout={stdout:?} stderr={stderr:?}");
        assert_eq!(code, 0);
        assert!(stdout.contains("REMOTE_OK"), "stdout={stdout:?} stderr={stderr:?}");
        let _ = tokio::time::timeout(Duration::from_secs(5), accept_task).await;
        remote_connection.cancel_tcpip_forward("127.0.0.1", remote_port).await;
        remote_connection.disconnect().await;
    }

    #[tokio::test]
    #[ignore]
    async fn live_exec_and_monitor_stream() {
        let host = live_host();
        let known_hosts = live_known_hosts();
        let (code, stdout, stderr) =
            exec_capture(&host, &known_hosts, "printf 'DFD_OK '; uname -s; hostname", Duration::from_secs(25))
                .await
                .expect("exec_capture");
        println!("capture code={code} stdout={stdout:?} stderr={stderr:?}");
        assert_eq!(code, 0);
        assert!(stdout.contains("DFD_OK"));
        assert!(stderr.trim().is_empty());

        let script = build_monitor_script(1);
        let mut exec = exec_stream(&host, &known_hosts, &script)
            .await
            .expect("exec_stream");
        let mut buffer = Vec::new();
        let mut block: Vec<String> = Vec::new();
        let mut metrics = None;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        while metrics.is_none() {
            let message = tokio::time::timeout_at(deadline, exec.next())
                .await
                .expect("monitor frame timeout");
            match message {
                Some(ChannelMsg::Data { data }) => {
                    buffer.extend_from_slice(&data);
                    while let Some(position) = buffer.iter().position(|byte| *byte == b'\n') {
                        let line_bytes: Vec<u8> = buffer.drain(..=position).collect();
                        let line = String::from_utf8_lossy(&line_bytes).trim_end().to_string();
                        if line == "DFD_BEGIN" {
                            block = vec![line];
                        } else if line == "DFD_END" {
                            if let Some((parsed, _)) = parse_metrics_block(&block, None) {
                                metrics = Some(parsed);
                            }
                            block.clear();
                        } else if line.starts_with("DFD_") {
                            block.push(line);
                        }
                    }
                }
                Some(_) => {}
                None => panic!("monitor stream ended early; stderr unknown"),
            }
        }
        let metrics = metrics.unwrap();
        println!(
            "metrics hostname={:?} cores={:?} mem={:?} gpus={}",
            metrics.hostname,
            metrics.cores,
            metrics.memory.as_ref().map(|value| value.percent),
            metrics.gpus.len()
        );
        assert!(metrics.cores.unwrap_or(0) > 0);
        assert!(metrics.memory.is_some());
        exec.disconnect().await;
        println!("known_hosts now:\n{}", std::fs::read_to_string(&known_hosts).unwrap_or_default());
    }
}
