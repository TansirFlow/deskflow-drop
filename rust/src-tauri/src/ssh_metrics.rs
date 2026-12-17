use crate::config::{Forward, Host};
use crate::utils::expand_home;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;

const MAX_HOST_LENGTH: usize = 253;
const IGNORED_FS_TYPES: [&str; 25] = [
    "tmpfs", "devtmpfs", "squashfs", "overlay", "ramfs", "aufs", "proc", "sysfs", "cgroup",
    "cgroup2", "devpts", "mqueue", "debugfs", "tracefs", "securityfs", "pstore", "bpf", "autofs",
    "nsfs", "efivarfs", "configfs", "fusectl", "binfmt_misc", "hugetlbfs", "fuse.lxcfs",
];

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CpuCore {
    pub index: u32,
    pub percent: Option<f64>,
    #[serde(default)]
    pub package: Option<i32>,
    #[serde(default)]
    pub core_id: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TopProcess {
    pub pid: u32,
    pub user: String,
    pub cpu_percent: f64,
    pub mem_percent: f64,
    pub cmd: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MemoryInfo {
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub percent: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub filesystem: String,
    #[serde(rename = "type")]
    pub fs_type: String,
    pub mount: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub percent: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PhysicalDiskInfo {
    pub name: String,
    pub model: String,
    pub size_bytes: u64,
    pub serial: String,
    pub rotational: Option<bool>,
    pub transport: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub index: i32,
    pub uuid: String,
    pub name: String,
    pub utilization: Option<f64>,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub temperature: Option<f64>,
    pub power_draw_w: Option<f64>,
    pub power_limit_w: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GpuProcess {
    pub pid: u32,
    pub uuid: String,
    pub memory_bytes: u64,
    pub name: String,
    pub user: String,
    pub cwd: String,
    pub cmd: String,
    pub gpu_index: Option<i32>,
    #[serde(default)]
    pub sm_utilization: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub timestamp: u64,
    pub uname: Option<String>,
    pub hostname: Option<String>,
    pub cores: Option<u32>,
    pub cpu_percent: Option<f64>,
    #[serde(default)]
    pub cpu_model: Option<String>,
    pub cpu_temperature_c: Option<f64>,
    pub cpus: Vec<CpuCore>,
    pub top_processes: Vec<TopProcess>,
    pub load: Vec<f64>,
    pub uptime_seconds: Option<f64>,
    pub memory: Option<MemoryInfo>,
    pub disks: Vec<DiskInfo>,
    #[serde(default)]
    pub physical_disks: Vec<PhysicalDiskInfo>,
    pub gpus: Vec<GpuInfo>,
    pub processes: Vec<GpuProcess>,
    pub supported: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DimmInfo {
    pub locator: String,
    pub bank: String,
    pub size_bytes: u64,
    #[serde(rename = "type")]
    pub dimm_type: String,
    pub speed: String,
    pub manufacturer: String,
    pub part_number: String,
    pub serial_number: String,
    pub rank: String,
    pub ecc: Option<bool>,
    pub correctable: Option<u32>,
    pub uncorrectable: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EdacController {
    pub controller: String,
    pub correctable: Option<u32>,
    pub uncorrectable: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MemoryDetails {
    pub source: String,
    pub dimms: Vec<DimmInfo>,
    pub controllers: Vec<EdacController>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    #[serde(rename = "type")]
    pub kind: String,
    pub changed_host: String,
    pub fingerprints: Vec<String>,
    #[serde(default)]
    pub changed_role: String,
}

#[derive(Clone, Debug, Default)]
pub struct CpuStat {
    pub total: f64,
    pub idle: f64,
}

#[derive(Clone, Debug, Default)]
pub struct CpuSnapshot {
    pub total: f64,
    pub idle: f64,
    pub cores: BTreeMap<u32, CpuStat>,
}

#[derive(Clone, Debug)]
pub struct JumpSpec {
    pub username: String,
    pub host: String,
    pub port: u16,
}

pub fn normalize_refresh_interval(value: u32) -> u32 {
    value.clamp(1, 60)
}

pub fn build_monitor_script(interval_seconds: u32) -> String {
    let seconds = normalize_refresh_interval(interval_seconds.max(1));
    [
        "nvsmi_bounded() {",
        "  if command -v timeout >/dev/null 2>&1; then",
        "    timeout 3 nvidia-smi \"$@\"",
        "  else",
        "    nvidia-smi \"$@\"",
        "  fi",
        "}",
        "while :; do",
        "  printf 'DFD_BEGIN %s\\n' \"$(date +%s)\"",
        "  printf 'DFD_SYS %s|%s|%s\\n' \"$(uname -s)\" \"$(hostname)\" \"$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)\"",
        "  printf 'DFD_CPUMODEL %s\\n' \"$(grep -m1 '^model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed 's/^ *//')\"",
        "  head -n 1 /proc/stat 2>/dev/null | sed 's/^/DFD_CPU /'",
        "  grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo 2>/dev/null | sed 's/^/DFD_MEM /'",
        "  printf 'DFD_LOAD %s\\n' \"$(cat /proc/loadavg 2>/dev/null)\"",
        "  printf 'DFD_UPTIME %s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null)\"",
        "  df -P -k -T 2>/dev/null | awk 'NR>1 { printf \"DFD_DISK %s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n\", $1, $2, $3, $4, $5, $6, $7 }'",
        "  if command -v lsblk >/dev/null 2>&1; then",
        "    lsblk -b -d -n -P -o NAME,MODEL,SIZE,SERIAL,TYPE,ROTA,TRAN 2>/dev/null | sed 's/^/DFD_PHYS /'",
        "  fi",
        "  for zone in /sys/class/thermal/thermal_zone*; do",
        "    [ -r \"$zone/temp\" ] || continue",
        "    printf 'DFD_TEMP %s|%s\\n' \"$(cat \"$zone/type\" 2>/dev/null)\" \"$(cat \"$zone/temp\" 2>/dev/null)\"",
        "  done",
        "  if command -v nvidia-smi >/dev/null 2>&1; then",
        "    gpu_list=$(nvsmi_bounded --query-gpu=index,uuid,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit,name --format=csv,noheader,nounits 2>/dev/null)",
        "    printf '%s\\n' \"$gpu_list\" | sed '/^$/d; s/^/DFD_GPU /'",
        "    proc_list=$(nvsmi_bounded --query-compute-apps=pid,gpu_uuid,used_memory,process_name --format=csv,noheader,nounits 2>/dev/null)",
        "    if [ -n \"$proc_list\" ]; then",
        "      printf '%s\\n' \"$proc_list\" | while IFS=, read -r pid uuid mem name; do",
        "        pid=$(echo \"$pid\" | tr -d ' ')",
        "        [ -n \"$pid\" ] || continue",
        "        user=$(ps -o user= -p \"$pid\" 2>/dev/null)",
        "        cwd=$(readlink \"/proc/$pid/cwd\" 2>/dev/null)",
        "        cmd=$(tr '\\0' ' ' < \"/proc/$pid/cmdline\" 2>/dev/null | cut -c1-240)",
        "        printf 'DFD_PROC %s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \"$pid\" \"$(echo \"$uuid\" | tr -d ' ')\" \"$(echo \"$mem\" | tr -d ' ')\" \"$(echo \"$name\" | tr '\\t' ' ')\" \"$(echo \"$user\" | tr '\\t' ' ')\" \"$(echo \"$cwd\" | tr '\\t' ' ')\" \"$(echo \"$cmd\" | tr '\\t' ' ')\"",
        "      done",
        "      printf '%s\\n' \"$gpu_list\" | cut -d, -f1 | tr -d ' ' | while read -r gpu_index; do",
        "        [ -n \"$gpu_index\" ] || continue",
        "        nvsmi_bounded pmon -i \"$gpu_index\" -c 1 -s um 2>/dev/null | awk '$1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ && $3 == \"C\" && $4 ~ /^[0-9]+([.][0-9]+)?$/ { printf \"DFD_PROCSM %s\\t%s\\t%s\\n\", $2, $1, $4 }'",
        "      done",
        "    fi",
        "  fi",
        "  echo DFD_END",
        &format!("  sleep {seconds}"),
        "done",
    ]
    .join("\n")
}

const DETAIL_BLOCK: [&str; 18] = [
    "printf 'DFD_BEGIN %s\\n' \"$(date +%s)\"",
    "printf 'DFD_SYS %s|%s|%s\\n' \"$(uname -s)\" \"$(hostname)\" \"$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)\"",
    "printf 'DFD_CPUMODEL %s\\n' \"$(grep -m1 '^model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2- | sed 's/^ *//')\"",
    "head -n 1 /proc/stat 2>/dev/null | sed 's/^/DFD_CPU /'",
    "grep -E '^cpu[0-9]+ ' /proc/stat 2>/dev/null | sed 's/^/DFD_CPUS /'",
    "for core in /sys/devices/system/cpu/cpu[0-9]*; do",
    "  [ -r \"$core/topology/physical_package_id\" ] || continue",
    "  printf 'DFD_CPUTOP %s|%s|%s\\n' \"${core##*/cpu}\" \"$(cat \"$core/topology/physical_package_id\" 2>/dev/null)\" \"$(cat \"$core/topology/core_id\" 2>/dev/null)\"",
    "done",
    "grep -E '^(MemTotal|MemAvailable):' /proc/meminfo 2>/dev/null | sed 's/^/DFD_MEM /'",
    "printf 'DFD_LOAD %s\\n' \"$(cat /proc/loadavg 2>/dev/null)\"",
    "printf 'DFD_UPTIME %s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null)\"",
    "ps -eo pid=,user=,pcpu=,pmem=,args= --sort=-pcpu 2>/dev/null | head -n 15 | sed 's/^ */DFD_PS /'",
    "for zone in /sys/class/thermal/thermal_zone*; do",
    "  [ -r \"$zone/temp\" ] || continue",
    "  printf 'DFD_TEMP %s|%s\\n' \"$(cat \"$zone/type\" 2>/dev/null)\" \"$(cat \"$zone/temp\" 2>/dev/null)\"",
    "done",
    "echo DFD_END",
];

pub fn build_detail_monitor_script(interval_seconds: u32) -> String {
    let seconds = normalize_refresh_interval(interval_seconds.max(1));
    let mut lines = vec!["# DFD_CPUDETAIL monitor".to_string(), "while :; do".to_string()];
    for line in DETAIL_BLOCK {
        lines.push(format!("  {line}"));
    }
    lines.push(format!("  sleep {seconds}"));
    lines.push("done".to_string());
    lines.join("\n")
}

pub fn build_detail_snapshot_script() -> String {
    let mut lines = vec!["# DFD_CPUDETAIL snapshot".to_string()];
    lines.extend(DETAIL_BLOCK.iter().map(|line| line.to_string()));
    lines.push("sleep 1".to_string());
    lines.extend(DETAIL_BLOCK.iter().map(|line| line.to_string()));
    lines.join("\n")
}

pub fn build_memory_script() -> String {
    [
        "echo DFD_MEMINFO",
        "if command -v dmidecode >/dev/null 2>&1; then",
        "  dmidecode -t 17 2>/dev/null | sed 's/^/DFD_DMI /'",
        "fi",
        "echo DFD_DMIEND",
        "for mc in /sys/devices/system/edac/mc/mc*; do",
        "  [ -d \"$mc\" ] || continue",
        "  name=$(basename \"$mc\")",
        "  ce=$(cat \"$mc/ce_count\" 2>/dev/null)",
        "  ue=$(cat \"$mc/ue_count\" 2>/dev/null)",
        "  printf 'DFD_EDACMC %s\\t%s\\t%s\\n' \"$name\" \"$ce\" \"$ue\"",
        "  for dimm in \"$mc\"/dimm*; do",
        "    [ -d \"$dimm\" ] || continue",
        "    label=$(cat \"$dimm/dimm_label\" 2>/dev/null)",
        "    size=$(cat \"$dimm/size\" 2>/dev/null)",
        "    ce=$(cat \"$dimm/ce_count\" 2>/dev/null)",
        "    ue=$(cat \"$dimm/ue_count\" 2>/dev/null)",
        "    printf 'DFD_EDAC %s\\t%s\\t%s\\t%s\\t%s\\n' \"$name\" \"$label\" \"$size\" \"$ce\" \"$ue\"",
        "  done",
        "done",
        "echo DFD_MEMEND",
    ]
    .join("\n")
}

fn clean_host_value(value: &str, label: &str) -> Result<String, String> {
    let text = value.trim();
    if text.is_empty() {
        return Err(format!("{label}不能为空"));
    }
    if text.chars().count() > MAX_HOST_LENGTH {
        return Err(format!("{label}过长"));
    }
    if text.starts_with('-') {
        return Err(format!("{label}不能以 - 开头"));
    }
    let allowed = text
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || "._:[]-".contains(character));
    if !allowed {
        return Err(format!("{label}包含不支持的字符"));
    }
    Ok(text.to_string())
}

fn clean_username(value: &str) -> Result<String, String> {
    let text = value.trim();
    if text.is_empty() {
        return Ok(String::new());
    }
    if text.chars().count() > 64 {
        return Err("用户名过长".to_string());
    }
    let allowed = !text.starts_with('-')
        && text
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character));
    if !allowed {
        return Err("用户名包含不支持的字符".to_string());
    }
    Ok(text.to_string())
}

fn clean_name(value: &str, fallback: &str) -> Result<String, String> {
    let text = value.trim();
    let name = if text.is_empty() { fallback } else { text };
    if name.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if name.chars().count() > 80 {
        return Err("名称过长".to_string());
    }
    Ok(name.to_string())
}

fn parse_port_value(value: u32, label: &str) -> Result<u16, String> {
    if value == 0 || value > 65535 {
        return Err(format!("{label}必须是 1–65535"));
    }
    Ok(value as u16)
}

fn jump_regex() -> Regex {
    Regex::new(r"^(?:([A-Za-z0-9._-]+)@)?(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d{1,5}))?$").unwrap()
}

fn clean_jump(value: &str) -> Result<String, String> {
    let text = value.trim();
    if text.is_empty() {
        return Ok(String::new());
    }
    if text.chars().count() > 320 {
        return Err("跳板机地址过长".to_string());
    }
    if text.starts_with('-') {
        return Err("跳板机地址不能以 - 开头".to_string());
    }
    if text.chars().any(char::is_whitespace) {
        return Err("跳板机地址不能包含空格".to_string());
    }
    let captures = jump_regex()
        .captures(text)
        .ok_or_else(|| "跳板机格式应为 [user@]host[:port]".to_string())?;
    if let Some(port) = captures.get(3) {
        let value: u32 = port.as_str().parse().unwrap_or(0);
        parse_port_value(value, "跳板机端口")?;
    }
    Ok(text.to_string())
}

pub fn parse_jump_spec(value: &str) -> Option<JumpSpec> {
    let text = value.trim();
    if text.is_empty() {
        return None;
    }
    let captures = jump_regex().captures(text)?;
    let username = captures.get(1).map(|item| item.as_str().to_string()).unwrap_or_default();
    let host = captures
        .get(2)
        .map(|item| item.as_str().trim_matches(|c| c == '[' || c == ']').to_string())
        .unwrap_or_default();
    let port = captures
        .get(3)
        .and_then(|item| item.as_str().parse::<u16>().ok())
        .unwrap_or(22);
    Some(JumpSpec { username, host, port })
}

fn validate_gpu_pattern(pattern: &str) -> Result<(), String> {
    if pattern.chars().count() > 200 {
        return Err("用户名匹配正则过长".to_string());
    }
    if !pattern.is_empty() {
        Regex::new(pattern).map_err(|_| "用户名匹配正则无效".to_string())?;
    }
    Ok(())
}

pub fn validate_host_input(input: &Host) -> Result<Host, String> {
    let host = clean_host_value(&input.host, "主机地址")?;
    let port = parse_port_value(if input.port == 0 { 22 } else { input.port as u32 }, "SSH 端口")?;
    let username = clean_username(&input.username)?;
    let jump = clean_jump(&input.jump)?;
    let auth_type = if input.auth_type.is_empty() { "key".to_string() } else { input.auth_type.clone() };
    if auth_type != "key" && auth_type != "agent" {
        return Err("认证方式无效".to_string());
    }
    let mut key_path = String::new();
    if auth_type == "key" {
        let expanded = expand_home(&input.key_path);
        if expanded.is_empty() {
            return Err("请选择私钥文件".to_string());
        }
        let metadata = fs::metadata(&expanded).map_err(|_| format!("私钥文件不存在：{expanded}"))?;
        if !metadata.is_file() {
            return Err(format!("私钥路径不是文件：{expanded}"));
        }
        key_path = input.key_path.trim().to_string();
    }
    let gpu_user_pattern = input.gpu_user_pattern.trim().to_string();
    validate_gpu_pattern(&gpu_user_pattern)?;
    let fallback = if username.is_empty() {
        host.clone()
    } else {
        format!("{username}@{host}")
    };
    Ok(Host {
        id: String::new(),
        name: clean_name(&input.name, &fallback)?,
        host,
        port,
        username,
        jump,
        auth_type,
        key_path,
        gpu_user_pattern,
        auto_connect: input.auto_connect,
        created_at: 0,
    })
}

pub fn sanitize_host_record(input: &Host) -> Result<Host, String> {
    let host = clean_host_value(&input.host, "主机地址")?;
    let port = parse_port_value(if input.port == 0 { 22 } else { input.port as u32 }, "SSH 端口")?;
    let username = clean_username(&input.username)?;
    let jump = clean_jump(&input.jump)?;
    let auth_type = if input.auth_type == "key" || input.auth_type == "agent" {
        input.auth_type.clone()
    } else {
        "agent".to_string()
    };
    let key_path = if auth_type == "key" { input.key_path.trim().to_string() } else { String::new() };
    let gpu_user_pattern = input.gpu_user_pattern.trim().to_string();
    validate_gpu_pattern(&gpu_user_pattern)?;
    let fallback = if username.is_empty() {
        host.clone()
    } else {
        format!("{username}@{host}")
    };
    Ok(Host {
        id: String::new(),
        name: clean_name(&input.name, &fallback)?,
        host,
        port,
        username,
        jump,
        auth_type,
        key_path,
        gpu_user_pattern,
        auto_connect: input.auto_connect,
        created_at: 0,
    })
}

pub fn validate_forward_input(input: &Forward, host_id: &str) -> Result<Forward, String> {
    if host_id.is_empty() {
        return Err("转发规则缺少所属主机".to_string());
    }
    let direction = if input.direction.is_empty() { "local".to_string() } else { input.direction.clone() };
    if direction != "local" && direction != "remote" {
        return Err("转发方向无效".to_string());
    }
    let bind_host = clean_host_value(
        if input.bind_host.is_empty() { "127.0.0.1" } else { &input.bind_host },
        "绑定地址",
    )?;
    let bind_port = parse_port_value(input.bind_port as u32, "绑定端口")?;
    let target_host = clean_host_value(&input.target_host, "目标地址")?;
    let target_port = parse_port_value(input.target_port as u32, "目标端口")?;
    let fallback = format!(
        "{} {} → {}",
        if direction == "local" { "本地转发" } else { "远程转发" },
        bind_port,
        target_port
    );
    Ok(Forward {
        id: String::new(),
        host_id: host_id.to_string(),
        name: clean_name(&input.name, &fallback)?,
        direction,
        bind_host,
        bind_port,
        target_host,
        target_port,
        auto_start: input.auto_start,
        created_at: 0,
    })
}

pub fn parse_stat(line: &str) -> Option<CpuStat> {
    let mut parts: Vec<&str> = line.trim().split_whitespace().collect();
    if parts.first() == Some(&"cpu") {
        parts.remove(0);
    }
    let values: Vec<f64> = parts.iter().filter_map(|part| part.parse::<f64>().ok()).collect();
    if values.len() < 8 || values.len() != parts.len() {
        return None;
    }
    Some(CpuStat {
        total: values[..8].iter().sum(),
        idle: values[3] + values[4],
    })
}

pub fn parse_meminfo(lines: &[String]) -> HashMap<String, f64> {
    let regex = Regex::new(r"^(\w+):\s+(\d+)\s*kB$").unwrap();
    let mut values = HashMap::new();
    for line in lines {
        if let Some(captures) = regex.captures(line) {
            if let (Some(name), Some(value)) = (captures.get(1), captures.get(2)) {
                if let Ok(number) = value.as_str().parse::<f64>() {
                    values.insert(name.as_str().to_string(), number);
                }
            }
        }
    }
    values
}

fn parse_optional_number(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = trimmed.trim_matches(|c| c == '[' || c == ']');
    if normalized.eq_ignore_ascii_case("N/A") || normalized.eq_ignore_ascii_case("Not Supported") {
        return None;
    }
    trimmed.parse::<f64>().ok()
}

pub fn parse_gpu(line: &str) -> Option<GpuInfo> {
    let parts: Vec<&str> = line.split(',').map(str::trim).collect();
    if parts.len() < 6 {
        return None;
    }
    let index = parts[0].parse::<i32>().ok()?;
    let with_uuid = parts.len() >= 7;
    let uuid = if with_uuid { parts[1].to_string() } else { String::new() };
    let offset = if with_uuid { 2 } else { 1 };
    let utilization = parse_optional_number(parts[offset]);
    let memory_used = parse_optional_number(parts[offset + 1]);
    let memory_total = parse_optional_number(parts[offset + 2]);
    let temperature = parse_optional_number(parts[offset + 3]);
    let with_power = parts.len() >= 9;
    let power_draw = if with_power { parse_optional_number(parts[offset + 4]) } else { None };
    let power_limit = if with_power { parse_optional_number(parts[offset + 5]) } else { None };
    let name_start = offset + if with_power { 6 } else { 4 };
    if utilization.is_none() && (memory_total.is_none() || memory_used.is_none()) {
        return None;
    }
    let name = if name_start < parts.len() {
        parts[name_start..].join(", ")
    } else {
        format!("GPU {index}")
    };
    Some(GpuInfo {
        index,
        uuid,
        name: if name.is_empty() { format!("GPU {index}") } else { name },
        utilization: utilization.map(|value| value.clamp(0.0, 100.0)),
        memory_used_bytes: memory_used.map(|value| (value.max(0.0) * 1024.0 * 1024.0) as u64).unwrap_or(0),
        memory_total_bytes: memory_total.map(|value| (value.max(0.0) * 1024.0 * 1024.0) as u64).unwrap_or(0),
        temperature,
        power_draw_w: power_draw.map(|value| value.max(0.0)),
        power_limit_w: power_limit.map(|value| value.max(0.0)),
    })
}

fn normalize_sensor_temp(raw: f64) -> Option<f64> {
    let value = if raw.abs() >= 1000.0 { raw / 1000.0 } else { raw };
    if value > -20.0 && value < 150.0 {
        Some(value)
    } else {
        None
    }
}

fn parse_memory_size(text: &str) -> Option<u64> {
    let regex = Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*(kB|KB|MB|GB|TB)$").unwrap();
    let captures = regex.captures(text.trim())?;
    let value: f64 = captures.get(1)?.as_str().parse().ok()?;
    let unit = captures.get(2)?.as_str().to_ascii_uppercase();
    let factor = match unit.as_str() {
        "KB" => 1024_f64,
        "MB" => 1024_f64.powi(2),
        "GB" => 1024_f64.powi(3),
        "TB" => 1024_f64.powi(4),
        _ => return None,
    };
    let bytes = (value * factor).round();
    if bytes > 0.0 {
        Some(bytes as u64)
    } else {
        None
    }
}

fn clean_dim_value(value: &str) -> String {
    let text = value.trim();
    if text.is_empty()
        || text.eq_ignore_ascii_case("unknown")
        || text.eq_ignore_ascii_case("not specified")
        || text.eq_ignore_ascii_case("none")
    {
        String::new()
    } else {
        text.to_string()
    }
}

fn parse_dmi_dimms(lines: &[String]) -> Vec<DimmInfo> {
    let field_regex = Regex::new(r"^\s*([^:]+):\s*(.*)$").unwrap();
    let mut dimms = Vec::new();
    let mut block: Vec<&String> = Vec::new();
    let mut flush = |block: &mut Vec<&String>| {
        if block.is_empty() {
            return;
        }
        let mut fields = HashMap::<String, String>::new();
        for line in block.iter() {
            if let Some(captures) = field_regex.captures(line) {
                if let (Some(key), Some(value)) = (captures.get(1), captures.get(2)) {
                    fields.insert(key.as_str().trim().to_string(), value.as_str().trim().to_string());
                }
            }
        }
        let size_text = fields.get("Size").cloned().unwrap_or_default();
        let installed = !size_text.is_empty()
            && !["No Module", "Not Installed", "Disabled", "Unknown", "Not Specified"]
                .iter()
                .any(|needle| size_text.to_ascii_lowercase().contains(&needle.to_ascii_lowercase()));
        let size_bytes = if installed { parse_memory_size(&size_text) } else { None };
        if let Some(size_bytes) = size_bytes {
            let total_width = fields
                .get("Total Width")
                .and_then(|value| value.split_whitespace().next())
                .and_then(|value| value.parse::<u32>().ok());
            let data_width = fields
                .get("Data Width")
                .and_then(|value| value.split_whitespace().next())
                .and_then(|value| value.parse::<u32>().ok());
            let ecc = match (total_width, data_width) {
                (Some(total), Some(data)) => Some(total > data),
                _ => None,
            };
            dimms.push(DimmInfo {
                locator: fields
                    .get("Locator")
                    .or_else(|| fields.get("Bank Locator"))
                    .cloned()
                    .unwrap_or_else(|| "—".to_string()),
                bank: clean_dim_value(fields.get("Bank Locator").map(String::as_str).unwrap_or("")),
                size_bytes,
                dimm_type: clean_dim_value(fields.get("Type").map(String::as_str).unwrap_or("")),
                speed: {
                    let configured = clean_dim_value(
                        fields.get("Configured Memory Speed").map(String::as_str).unwrap_or(""),
                    );
                    if configured.is_empty() {
                        clean_dim_value(fields.get("Speed").map(String::as_str).unwrap_or(""))
                    } else {
                        configured
                    }
                },
                manufacturer: clean_dim_value(fields.get("Manufacturer").map(String::as_str).unwrap_or("")),
                part_number: clean_dim_value(fields.get("Part Number").map(String::as_str).unwrap_or("")),
                serial_number: clean_dim_value(fields.get("Serial Number").map(String::as_str).unwrap_or("")),
                rank: clean_dim_value(fields.get("Rank").map(String::as_str).unwrap_or("")),
                ecc,
                correctable: None,
                uncorrectable: None,
            });
        }
        block.clear();
    };
    for line in lines {
        if line.trim().is_empty() {
            flush(&mut block);
        } else {
            block.push(line);
        }
    }
    flush(&mut block);
    dimms
}

fn optional_count(text: Option<&str>) -> Option<u32> {
    let value = text?.trim();
    if value.is_empty() {
        return None;
    }
    value.parse::<u32>().ok()
}

pub fn parse_memory_details(lines: &[String]) -> MemoryDetails {
    let mut dmi_lines = Vec::new();
    let mut edac_dimms = Vec::new();
    let mut controllers = Vec::new();
    for raw in lines {
        let line = raw.trim_end_matches('\r');
        if let Some(rest) = line.strip_prefix("DFD_DMI ") {
            dmi_lines.push(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("DFD_EDACMC ") {
            let fields: Vec<&str> = rest.split('\t').collect();
            let controller = fields.first().copied().unwrap_or("").to_string();
            if !controller.is_empty() {
                controllers.push(EdacController {
                    controller,
                    correctable: optional_count(fields.get(1).copied()),
                    uncorrectable: optional_count(fields.get(2).copied()),
                });
            }
        } else if let Some(rest) = line.strip_prefix("DFD_EDAC ") {
            let fields: Vec<&str> = rest.split('\t').collect();
            let controller = fields.first().copied().unwrap_or("").to_string();
            let label = fields.get(1).copied().unwrap_or("");
            let size_mb: f64 = fields.get(2).and_then(|value| value.parse().ok()).unwrap_or(0.0);
            if size_mb > 0.0 {
                edac_dimms.push(DimmInfo {
                    locator: if label.is_empty() { controller.clone() } else { label.to_string() },
                    bank: controller,
                    size_bytes: (size_mb * 1024.0 * 1024.0).round() as u64,
                    dimm_type: String::new(),
                    speed: String::new(),
                    manufacturer: String::new(),
                    part_number: String::new(),
                    serial_number: String::new(),
                    rank: String::new(),
                    ecc: None,
                    correctable: optional_count(fields.get(3).copied()),
                    uncorrectable: optional_count(fields.get(4).copied()),
                });
            }
        }
    }
    let dmi_dimms = parse_dmi_dimms(&dmi_lines);
    let source = if !dmi_dimms.is_empty() {
        "dmi"
    } else if !edac_dimms.is_empty() {
        "edac"
    } else {
        "none"
    };
    MemoryDetails {
        source: source.to_string(),
        dimms: if dmi_dimms.is_empty() { edac_dimms } else { dmi_dimms },
        controllers,
    }
}

pub fn parse_physical_disk(line: &str) -> Option<PhysicalDiskInfo> {
    let regex = Regex::new(r#"([A-Za-z0-9_-]+)="([^"]*)""#).unwrap();
    let mut fields: HashMap<String, String> = HashMap::new();
    for captures in regex.captures_iter(line) {
        let key = captures.get(1)?.as_str().to_ascii_uppercase();
        let value = captures.get(2)?.as_str().to_string();
        fields.insert(key, value);
    }
    let kind = fields.get("TYPE").map(|value| value.trim().to_ascii_lowercase()).unwrap_or_default();
    if kind != "disk" {
        return None;
    }
    let name = fields.get("NAME").map(|value| value.trim().to_string()).unwrap_or_default();
    if name.is_empty()
        || name.starts_with("loop")
        || name.starts_with("ram")
        || name.starts_with("zram")
        || name.starts_with("sr")
    {
        return None;
    }
    let model = fields
        .get("MODEL")
        .map(|value| value.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "未知型号".to_string());
    let size_bytes = fields
        .get("SIZE")
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(0);
    let serial = fields.get("SERIAL").map(|value| value.trim().to_string()).unwrap_or_default();
    let rotational = fields.get("ROTA").and_then(|value| match value.trim() {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    });
    let transport = fields
        .get("TRAN")
        .map(|value| value.trim().to_ascii_lowercase())
        .unwrap_or_default();
    Some(PhysicalDiskInfo {
        name,
        model,
        size_bytes,
        serial,
        rotational,
        transport,
    })
}

pub fn parse_metrics_block(lines: &[String], previous: Option<&CpuSnapshot>) -> Option<(Metrics, Option<CpuSnapshot>)> {
    let mut result = Metrics {
        timestamp: now_millis(),
        uname: None,
        hostname: None,
        cores: None,
        cpu_percent: None,
        cpu_model: None,
        cpu_temperature_c: None,
        cpus: Vec::new(),
        top_processes: Vec::new(),
        load: Vec::new(),
        uptime_seconds: None,
        memory: None,
        disks: Vec::new(),
        physical_disks: Vec::new(),
        gpus: Vec::new(),
        processes: Vec::new(),
        supported: true,
    };
    let mut cpu_sample: Option<CpuStat> = None;
    let mut core_lines: Vec<(u32, CpuStat)> = Vec::new();
    let mut core_topology: HashMap<u32, (Option<i32>, Option<i32>)> = HashMap::new();
    let mut mem_lines: Vec<String> = Vec::new();
    let mut temps: Vec<(String, f64)> = Vec::new();
    let mut process_sm: HashMap<(i32, u32), f64> = HashMap::new();
    let previous_cores = previous.map(|snapshot| &snapshot.cores);

    for line in lines {
        if let Some(rest) = line.strip_prefix("DFD_BEGIN ") {
            if let Ok(seconds) = rest.trim().parse::<u64>() {
                result.timestamp = seconds * 1000;
            }
        } else if let Some(rest) = line.strip_prefix("DFD_SYS ") {
            let parts: Vec<&str> = rest.split('|').collect();
            result.uname = parts.first().filter(|value| !value.is_empty()).map(|value| value.to_string());
            result.hostname = parts.get(1).filter(|value| !value.is_empty()).map(|value| value.to_string());
            result.cores = parts.get(2).and_then(|value| value.parse::<u32>().ok());
        } else if let Some(rest) = line.strip_prefix("DFD_CPUMODEL ") {
            let value = rest.trim();
            if !value.is_empty() {
                result.cpu_model = Some(value.chars().take(200).collect());
            }
        } else if let Some(rest) = line.strip_prefix("DFD_CPU ") {
            cpu_sample = parse_stat(rest);
        } else if let Some(rest) = line.strip_prefix("DFD_CPUS ") {
            let regex = Regex::new(r"^cpu(\d+)\s+(.+)$").unwrap();
            if let Some(captures) = regex.captures(rest.trim()) {
                let index = captures.get(1).and_then(|value| value.as_str().parse::<u32>().ok());
                let sample = captures.get(2).and_then(|value| parse_stat(&format!("cpu {}", value.as_str())));
                if let (Some(index), Some(sample)) = (index, sample) {
                    core_lines.push((index, sample));
                }
            }
        } else if let Some(rest) = line.strip_prefix("DFD_CPUTOP ") {
            let parts: Vec<&str> = rest.split('|').collect();
            if let Some(index) = parts.first().and_then(|value| value.parse::<u32>().ok()) {
                let package = parts.get(1).and_then(|value| value.parse::<i32>().ok());
                let core_id = parts.get(2).and_then(|value| value.parse::<i32>().ok());
                core_topology.insert(index, (package, core_id));
            }
        } else if let Some(rest) = line.strip_prefix("DFD_MEM ") {
            mem_lines.push(rest.to_string());
        } else if let Some(rest) = line.strip_prefix("DFD_LOAD ") {
            result.load = rest
                .split_whitespace()
                .take(3)
                .filter_map(|value| value.parse::<f64>().ok())
                .collect();
        } else if let Some(rest) = line.strip_prefix("DFD_UPTIME ") {
            result.uptime_seconds = rest.trim().parse::<f64>().ok();
        } else if let Some(rest) = line.strip_prefix("DFD_PS ") {
            let regex = Regex::new(r"^(\d+)\s+(\S+)\s+([0-9.]+)\s+([0-9.]+)\s+(.*)$").unwrap();
            if let Some(captures) = regex.captures(rest.trim()) {
                let pid = captures.get(1).and_then(|value| value.as_str().parse::<u32>().ok());
                let cpu_percent = captures.get(3).and_then(|value| value.as_str().parse::<f64>().ok());
                let mem_percent = captures.get(4).and_then(|value| value.as_str().parse::<f64>().ok());
                if let (Some(pid), Some(cpu_percent), Some(mem_percent)) = (pid, cpu_percent, mem_percent) {
                    result.top_processes.push(TopProcess {
                        pid,
                        user: captures.get(2).map(|value| value.as_str().to_string()).unwrap_or_default(),
                        cpu_percent,
                        mem_percent,
                        cmd: captures
                            .get(5)
                            .map(|value| value.as_str().chars().take(240).collect())
                            .unwrap_or_default(),
                    });
                }
            }
        } else if let Some(rest) = line.strip_prefix("DFD_DISK ") {
            let fields: Vec<&str> = rest.split('\t').map(str::trim).collect();
            if fields.len() >= 7 {
                let fs_type = fields[1].to_ascii_lowercase();
                let total_kb: f64 = fields[2].parse().unwrap_or(0.0);
                let used_kb: f64 = fields[3].parse().unwrap_or(0.0);
                let available_kb: f64 = fields[4].parse().unwrap_or(0.0);
                let percent: f64 = fields[5].trim_end_matches('%').parse().unwrap_or(f64::NAN);
                let mount = fields[6..].join(" ");
                if !IGNORED_FS_TYPES.contains(&fs_type.as_str()) && total_kb > 0.0 && !mount.is_empty() {
                    result.disks.push(DiskInfo {
                        filesystem: fields[0].to_string(),
                        fs_type,
                        mount,
                        total_bytes: (total_kb * 1024.0) as u64,
                        used_bytes: (used_kb.max(0.0) * 1024.0) as u64,
                        available_bytes: (available_kb.max(0.0) * 1024.0) as u64,
                        percent: if percent.is_finite() {
                            percent.clamp(0.0, 100.0)
                        } else {
                            (used_kb / total_kb * 100.0).round()
                        },
                    });
                }
            }
        } else if let Some(rest) = line.strip_prefix("DFD_PHYS ") {
            if let Some(disk) = parse_physical_disk(rest) {
                result.physical_disks.push(disk);
            }
        } else if let Some(rest) = line.strip_prefix("DFD_TEMP ") {
            if let Some(separator) = rest.find('|') {
                let sensor_type = rest[..separator].trim().to_ascii_lowercase();
                if let Ok(raw) = rest[separator + 1..].trim().parse::<f64>() {
                    if let Some(celsius) = normalize_sensor_temp(raw) {
                        temps.push((sensor_type, celsius));
                    }
                }
            }
        } else if let Some(rest) = line.strip_prefix("DFD_GPU ") {
            if let Some(gpu) = parse_gpu(rest) {
                result.gpus.push(gpu);
            }
        } else if let Some(rest) = line.strip_prefix("DFD_PROC ") {
            let fields: Vec<&str> = rest.split('\t').map(str::trim).collect();
            if fields.len() >= 6 {
                if let Ok(pid) = fields[0].parse::<u32>() {
                    let memory_mib: f64 = fields[2].parse().unwrap_or(0.0);
                    result.processes.push(GpuProcess {
                        pid,
                        uuid: fields[1].to_string(),
                        memory_bytes: (memory_mib.max(0.0) * 1024.0 * 1024.0) as u64,
                        name: fields[3].to_string(),
                        user: fields[4].to_string(),
                        cwd: fields[5].to_string(),
                        cmd: fields.get(6).copied().unwrap_or("").to_string(),
                        gpu_index: None,
                        sm_utilization: None,
                    });
                }
            }
        } else if let Some(rest) = line.strip_prefix("DFD_PROCSM ") {
            let fields: Vec<&str> = rest.split('\t').map(str::trim).collect();
            if fields.len() >= 3 {
                if let (Ok(pid), Ok(gpu_index), Ok(sm)) = (
                    fields[0].parse::<u32>(),
                    fields[1].parse::<i32>(),
                    fields[2].parse::<f64>(),
                ) {
                    if sm.is_finite() {
                        process_sm.insert((gpu_index, pid), sm.clamp(0.0, 100.0));
                    }
                }
            }
        }
    }

    if !result.disks.is_empty() {
        let mut by_filesystem: HashMap<String, usize> = HashMap::new();
        let mut unique: Vec<DiskInfo> = Vec::new();
        for disk in result.disks.clone() {
            if let Some(&existing_index) = by_filesystem.get(&disk.filesystem) {
                if disk.mount.len() < unique[existing_index].mount.len() {
                    unique[existing_index] = disk;
                }
            } else {
                by_filesystem.insert(disk.filesystem.clone(), unique.len());
                unique.push(disk);
            }
        }
        unique.sort_by(|a, b| a.mount.cmp(&b.mount));
        result.disks = unique;
    }

    if !result.physical_disks.is_empty() {
        let mut seen_names: HashSet<String> = HashSet::new();
        result.physical_disks.retain(|disk| seen_names.insert(disk.name.clone()));
        result.physical_disks.sort_by(|a, b| a.name.cmp(&b.name));
    }

    if !result.processes.is_empty() {
        let index_by_uuid: HashMap<String, i32> = result
            .gpus
            .iter()
            .map(|gpu| (gpu.uuid.clone(), gpu.index))
            .collect();
        for process in &mut result.processes {
            process.gpu_index = index_by_uuid.get(&process.uuid).copied();
            if let Some(gpu_index) = process.gpu_index {
                process.sm_utilization = process_sm.get(&(gpu_index, process.pid)).copied();
            }
        }
    }

    if result.uname.is_none() && cpu_sample.is_none() && mem_lines.is_empty() {
        return None;
    }
    if let Some(uname) = &result.uname {
        if uname != "Linux" {
            result.supported = false;
        }
    }

    if !temps.is_empty() {
        let preferred_regex = Regex::new(r"(x86_pkg_temp|coretemp|package|cpu|soc|k10temp|zenpower)").unwrap();
        let preferred: Vec<&(String, f64)> = temps
            .iter()
            .filter(|(name, _)| preferred_regex.is_match(name))
            .collect();
        let pool: Vec<&(String, f64)> = if preferred.is_empty() { temps.iter().collect() } else { preferred };
        if let Some(max) = pool.iter().map(|(_, value)| *value).reduce(f64::max) {
            result.cpu_temperature_c = Some(max.round());
        }
    }

    let mut core_samples: BTreeMap<u32, CpuStat> = BTreeMap::new();
    if !core_lines.is_empty() {
        core_lines.sort_by_key(|(index, _)| *index);
        for (index, sample) in &core_lines {
            let percent = previous_cores
                .and_then(|cores| cores.get(index))
                .and_then(|previous| {
                    let total_delta = sample.total - previous.total;
                    let idle_delta = sample.idle - previous.idle;
                    if total_delta > 0.0 {
                        Some(((1.0 - idle_delta / total_delta) * 100.0).clamp(0.0, 100.0))
                    } else {
                        None
                    }
                });
            let (package, core_id) = core_topology.get(index).copied().unwrap_or((None, None));
            result.cpus.push(CpuCore { index: *index, percent, package, core_id });
            core_samples.insert(*index, sample.clone());
        }
    }

    if let (Some(sample), Some(previous)) = (&cpu_sample, previous) {
        let total_delta = sample.total - previous.total;
        let idle_delta = sample.idle - previous.idle;
        if total_delta > 0.0 {
            result.cpu_percent = Some(((1.0 - idle_delta / total_delta) * 100.0).clamp(0.0, 100.0));
        }
    }

    let mem = parse_meminfo(&mem_lines);
    if let Some(total_kb) = mem.get("MemTotal").copied() {
        if total_kb > 0.0 {
            let available_kb = mem.get("MemAvailable").copied().unwrap_or_else(|| {
                mem.get("MemFree").copied().unwrap_or(0.0)
                    + mem.get("Buffers").copied().unwrap_or(0.0)
                    + mem.get("Cached").copied().unwrap_or(0.0)
            });
            let total_bytes = (total_kb * 1024.0) as u64;
            let available_bytes = ((available_kb.max(0.0).min(total_kb)) * 1024.0) as u64;
            let used_bytes = total_bytes.saturating_sub(available_bytes);
            result.memory = Some(MemoryInfo {
                total_bytes,
                available_bytes,
                used_bytes,
                percent: used_bytes as f64 / total_bytes as f64 * 100.0,
            });
        }
    }

    let has_cores = !core_lines.is_empty();
    let next_cpu = match cpu_sample {
        Some(sample) if has_cores => Some(CpuSnapshot {
            total: sample.total,
            idle: sample.idle,
            cores: core_samples,
        }),
        Some(sample) => Some(CpuSnapshot { total: sample.total, idle: sample.idle, cores: BTreeMap::new() }),
        None if has_cores => Some(CpuSnapshot { total: 0.0, idle: 0.0, cores: core_samples }),
        None => None,
    };
    Some((result, next_cpu))
}

pub fn normalize_known_host_key(value: &str) -> (String, u16) {
    let text = value.trim().to_ascii_lowercase();
    let regex = Regex::new(r"^\[(.+)\]:(\d+)$").unwrap();
    if let Some(captures) = regex.captures(&text) {
        let host = captures.get(1).map(|item| item.as_str().to_string()).unwrap_or_default();
        let port = captures.get(2).and_then(|item| item.as_str().parse().ok()).unwrap_or(22);
        return (host, port);
    }
    (text.trim_matches(|c| c == '[' || c == ']').to_string(), 22)
}

pub fn ssh_known_host_keys(host: &Host) -> Vec<String> {
    let mut keys = HashSet::new();
    let mut add = |value: &str, port: u16| {
        let target = value.trim_matches(|c| c == '[' || c == ']').to_string();
        if target.is_empty() {
            return;
        }
        keys.insert(target.clone());
        keys.insert(format!("[{target}]:{port}"));
    };
    add(&host.host, host.port);
    if let Some(jump) = parse_jump_spec(&host.jump) {
        add(&jump.host, jump.port);
    }
    keys.into_iter().collect()
}

pub fn extract_host_key_error(stderr: &str, known_hosts_text: &str) -> Option<HostKeyInfo> {
    let changed_regex = Regex::new(r"(?i)HOST IDENTIFICATION HAS CHANGED|Host key verification failed|POSSIBLE DNS SPOOFING").unwrap();
    if !changed_regex.is_match(stderr) {
        return None;
    }
    let fingerprint_regex = Regex::new(r"SHA256:[A-Za-z0-9+/=]+").unwrap();
    let mut fingerprints: Vec<String> = Vec::new();
    for item in fingerprint_regex.find_iter(stderr) {
        if !fingerprints.contains(&item.as_str().to_string()) {
            fingerprints.push(item.as_str().to_string());
        }
        if fingerprints.len() >= 4 {
            break;
        }
    }
    let offending_regex = Regex::new(r"(?i)Offending[^\n]*?key in (.+?):(\d+)").unwrap();
    let changed_host = offending_regex
        .captures(stderr)
        .and_then(|captures| {
            let line_number = captures.get(2)?.as_str().parse::<usize>().ok()?;
            known_hosts_text
                .lines()
                .nth(line_number.saturating_sub(1))
                .and_then(|line| line.trim().split_whitespace().next().map(|value| value.to_string()))
                .filter(|value| !value.starts_with('#'))
        })
        .unwrap_or_default();
    Some(HostKeyInfo {
        kind: "hostkey".to_string(),
        changed_host,
        fingerprints,
        changed_role: String::new(),
    })
}

pub fn describe_error(text: &str) -> String {
    let value = text.trim();
    if value.is_empty() {
        return "SSH 连接失败".to_string();
    }
    let lower = value.to_ascii_lowercase();
    if lower.contains("host identification has changed") || lower.contains("host key verification failed") {
        return "主机指纹已变化或被拒绝。请确认服务器身份后重置主机指纹。".to_string();
    }
    if lower.contains("permission denied") || lower.contains("publickey") {
        return "SSH 认证失败：请检查私钥或 agent 是否已加载。".to_string();
    }
    if lower.contains("load key") || lower.contains("incorrect passphrase") || lower.contains("bad permissions") {
        return "无法读取私钥：请确认私钥权限为 600，或先用 ssh-add 加载到 agent。".to_string();
    }
    if lower.contains("could not resolve hostname") {
        return "无法解析主机名。".to_string();
    }
    if lower.contains("connection timed out") || lower.contains("operation timed out") || lower.contains("no route to host") {
        return "连接超时，请检查网络、端口和防火墙。".to_string();
    }
    if lower.contains("connection refused") {
        return "连接被拒绝，请检查 SSH 端口。".to_string();
    }
    value
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .rev()
        .take(3)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(300)
        .collect()
}

pub fn describe_forward_error(stderr: &str) -> String {
    let value = stderr.trim();
    if value.is_empty() {
        return String::new();
    }
    let lower = value.to_ascii_lowercase();
    if lower.contains("address already in use") {
        return "本地端口已被占用。".to_string();
    }
    if lower.contains("remote port forwarding failed") {
        return "远端端口转发失败：端口可能已被占用或禁止转发。".to_string();
    }
    if lower.contains("permission denied") || lower.contains("publickey") {
        return "SSH 认证失败，无法建立转发。".to_string();
    }
    if lower.contains("host key verification failed") || lower.contains("host identification has changed") {
        return "主机指纹已变化，已拒绝转发。".to_string();
    }
    value
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .rev()
        .take(3)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(300)
        .collect()
}

pub fn is_fatal_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    [
        "host identification has changed",
        "host key verification failed",
        "permission denied",
        "publickey",
        "load key",
        "incorrect passphrase",
        "bad permissions",
        "could not resolve hostname",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn default_known_hosts_path(data_dir: &std::path::Path) -> std::path::PathBuf {
    data_dir.join("ssh_known_hosts")
}
