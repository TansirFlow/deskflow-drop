'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MONITOR_INTERVAL = 3000;
const MAX_HOST_LENGTH = 253;
const IGNORED_FS_TYPES = new Set([
  'tmpfs', 'devtmpfs', 'squashfs', 'overlay', 'ramfs', 'aufs',
  'proc', 'sysfs', 'cgroup', 'cgroup2', 'devpts', 'mqueue', 'debugfs',
  'tracefs', 'securityfs', 'pstore', 'bpf', 'autofs', 'nsfs', 'efivarfs',
  'configfs', 'fusectl', 'binfmt_misc', 'hugetlbfs', 'fuse.lxcfs',
  'fuse.gvfsd-fuse', 'fuse.portal'
]);

const DEFAULT_REFRESH_SECONDS = 3;

function normalizeRefreshInterval(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_REFRESH_SECONDS;
  return Math.max(1, Math.min(60, Math.round(number)));
}

// Runs on the remote host. Keep this a fixed string: only the validated sleep
// interval is interpolated.
function buildMonitorScript(intervalSeconds = DEFAULT_REFRESH_SECONDS) {
  const seconds = normalizeRefreshInterval(intervalSeconds);
  return [
    'while :; do',
    "  printf 'DFD_BEGIN %s\\n' \"$(date +%s)\"",
    "  printf 'DFD_SYS %s|%s|%s\\n' \"$(uname -s)\" \"$(hostname)\" \"$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)\"",
    "  head -n 1 /proc/stat 2>/dev/null | sed 's/^/DFD_CPU /'",
    "  grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo 2>/dev/null | sed 's/^/DFD_MEM /'",
    "  printf 'DFD_LOAD %s\\n' \"$(cat /proc/loadavg 2>/dev/null)\"",
    "  printf 'DFD_UPTIME %s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null)\"",
    "  df -P -k -T 2>/dev/null | awk 'NR>1 { printf \"DFD_DISK %s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n\", $1, $2, $3, $4, $5, $6, $7 }'",
    '  for zone in /sys/class/thermal/thermal_zone*; do',
    '    [ -r "$zone/temp" ] || continue',
    "    printf 'DFD_TEMP %s|%s\\n' \"$(cat \"$zone/type\" 2>/dev/null)\" \"$(cat \"$zone/temp\" 2>/dev/null)\"",
    '  done',
    '  if command -v nvidia-smi >/dev/null 2>&1; then',
    '    if command -v timeout >/dev/null 2>&1; then',
    "      timeout 3 nvidia-smi --query-gpu=index,uuid,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit,name --format=csv,noheader,nounits 2>/dev/null | sed 's/^/DFD_GPU /'",
    '    else',
    "      nvidia-smi --query-gpu=index,uuid,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit,name --format=csv,noheader,nounits 2>/dev/null | sed 's/^/DFD_GPU /'",
    '    fi',
    "    nvidia-smi --query-compute-apps=pid,gpu_uuid,used_memory,process_name --format=csv,noheader,nounits 2>/dev/null | while IFS=, read -r pid uuid mem name; do",
    "      pid=$(echo \"$pid\" | tr -d ' ')",
    '      [ -n "$pid" ] || continue',
    "      user=$(ps -o user= -p \"$pid\" 2>/dev/null)",
    "      cwd=$(readlink \"/proc/$pid/cwd\" 2>/dev/null)",
    "      cmd=$(tr '\\0' ' ' < \"/proc/$pid/cmdline\" 2>/dev/null | cut -c1-240)",
    "      printf 'DFD_PROC %s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \"$pid\" \"$(echo \"$uuid\" | tr -d ' ')\" \"$(echo \"$mem\" | tr -d ' ')\" \"$(echo \"$name\" | tr '\\t' ' ')\" \"$(echo \"$user\" | tr '\\t' ' ')\" \"$(echo \"$cwd\" | tr '\\t' ' ')\" \"$(echo \"$cmd\" | tr '\\t' ' ')\"",
    '    done',
    '  fi',
    '  echo DFD_END',
    `  sleep ${seconds}`,
    'done'
  ].join('\n');
}

const MONITOR_SCRIPT = buildMonitorScript(DEFAULT_REFRESH_SECONDS);

// Heavy per-core and per-process sampling only runs while the CPU dialog is
// open; it starts and stops with the dialog.
const DETAIL_BLOCK = [
  "printf 'DFD_BEGIN %s\\n' \"$(date +%s)\"",
  "printf 'DFD_SYS %s|%s|%s\\n' \"$(uname -s)\" \"$(hostname)\" \"$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)\"",
  "head -n 1 /proc/stat 2>/dev/null | sed 's/^/DFD_CPU /'",
  "grep -E '^cpu[0-9]+ ' /proc/stat 2>/dev/null | sed 's/^/DFD_CPUS /'",
  'for core in /sys/devices/system/cpu/cpu[0-9]*; do',
  '  [ -r "$core/topology/physical_package_id" ] || continue',
  "  printf 'DFD_CPUTOP %s|%s|%s\\n' \"${core##*/cpu}\" \"$(cat \"$core/topology/physical_package_id\" 2>/dev/null)\" \"$(cat \"$core/topology/core_id\" 2>/dev/null)\"",
  'done',
  "grep -E '^(MemTotal|MemAvailable):' /proc/meminfo 2>/dev/null | sed 's/^/DFD_MEM /'",
  "printf 'DFD_LOAD %s\\n' \"$(cat /proc/loadavg 2>/dev/null)\"",
  "printf 'DFD_UPTIME %s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null)\"",
  "ps -eo pid=,user=,pcpu=,pmem=,args= --sort=-pcpu 2>/dev/null | head -n 15 | sed 's/^ */DFD_PS /'",
  'for zone in /sys/class/thermal/thermal_zone*; do',
  '  [ -r "$zone/temp" ] || continue',
  "  printf 'DFD_TEMP %s|%s\\n' \"$(cat \"$zone/type\" 2>/dev/null)\" \"$(cat \"$zone/temp\" 2>/dev/null)\"",
  'done',
  'echo DFD_END'
];

function buildDetailMonitorScript(intervalSeconds = DEFAULT_REFRESH_SECONDS) {
  const seconds = normalizeRefreshInterval(intervalSeconds);
  return [
    '# DFD_CPUDETAIL monitor',
    'while :; do',
    ...DETAIL_BLOCK.map((line) => `  ${line}`),
    `  sleep ${seconds}`,
    'done'
  ].join('\n');
}

function buildDetailSnapshotScript() {
  return [
    '# DFD_CPUDETAIL snapshot',
    ...DETAIL_BLOCK,
    'sleep 1',
    ...DETAIL_BLOCK
  ].join('\n');
}

function expandHome(value) {
  const text = String(value || '').trim();
  if (text === '~') return os.homedir();
  if (/^~[/\\]/.test(text)) return path.join(os.homedir(), text.slice(2));
  return text;
}

function cleanHost(value, label = '主机地址') {
  const text = String(value || '').trim();
  if (!text) throw new Error(`${label}不能为空`);
  if (text.length > MAX_HOST_LENGTH) throw new Error(`${label}过长`);
  if (text.startsWith('-')) throw new Error(`${label}不能以 - 开头`);
  if (!/^[A-Za-z0-9._:[\]-]+$/.test(text)) throw new Error(`${label}包含不支持的字符`);
  return text;
}

function cleanUsername(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length > 64) throw new Error('用户名过长');
  if (text.startsWith('-') || !/^[A-Za-z0-9._-]+$/.test(text)) throw new Error('用户名包含不支持的字符');
  return text;
}

function cleanName(value, fallback) {
  const text = String(value || '').trim();
  const name = text || fallback;
  if (!name) throw new Error('名称不能为空');
  if (name.length > 80) throw new Error('名称过长');
  return name;
}

function parsePort(value, label = '端口') {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label}必须是 1–65535`);
  return port;
}

function cleanJump(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length > 320) throw new Error('跳板机地址过长');
  if (text.startsWith('-')) throw new Error('跳板机地址不能以 - 开头');
  if (/\s/.test(text)) throw new Error('跳板机地址不能包含空格');
  const match = text.match(/^(?:([A-Za-z0-9._-]+)@)?(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d{1,5}))?$/);
  if (!match) throw new Error('跳板机格式应为 [user@]host[:port]');
  if (match[3] !== undefined) parsePort(match[3], '跳板机端口');
  return text;
}

function parseJumpSpec(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const match = text.match(/^(?:([A-Za-z0-9._-]+)@)?(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d{1,5}))?$/);
  if (!match) return null;
  return {
    username: match[1] || '',
    host: match[2].replace(/^\[|\]$/g, ''),
    port: match[3] === undefined ? 22 : Number(match[3])
  };
}

function normalizeKnownHostKey(value) {
  const text = String(value || '').trim().toLowerCase();
  const match = text.match(/^\[(.+)\]:(\d+)$/);
  if (match) return { host: match[1].replace(/^\[|\]$/g, ''), port: Number(match[2]) };
  return { host: text.replace(/^\[|\]$/g, ''), port: 22 };
}

function sshKnownHostKeys(host) {
  const keys = new Set();
  const add = (value, port) => {
    const target = String(value || '').replace(/^\[|\]$/g, '');
    if (!target) return;
    keys.add(target);
    keys.add(`[${target}]:${port || 22}`);
  };
  add(host.host, host.port);
  const jump = parseJumpSpec(host.jump);
  if (jump) add(jump.host, jump.port);
  return [...keys];
}

// Recognises ssh's host-key verification failures and pulls out what we can show the user:
// the fingerprint(s) ssh reported and, when ssh names an "Offending ... key" line in our
// known_hosts file, the exact host entry it belongs to (helps tell target from jump host).
function extractHostKeyError(stderr, knownHostsText) {
  const text = String(stderr || '');
  if (!/HOST IDENTIFICATION HAS CHANGED|Host key verification failed|POSSIBLE DNS SPOOFING/i.test(text)) return null;
  const fingerprints = [...new Set(text.match(/SHA256:[A-Za-z0-9+/=]+/g) || [])].slice(0, 4);
  let changedHost = '';
  const offending = text.match(/Offending[^\n]*?key in (.+?):(\d+)/i);
  if (offending) {
    const lines = String(knownHostsText || '').split(/\r?\n/);
    const line = lines[Number(offending[2]) - 1];
    if (line) {
      const key = line.trim().split(/\s+/)[0];
      if (key && !key.startsWith('#')) changedHost = key;
    }
  }
  return { type: 'hostkey', changedHost, fingerprints };
}

const DEFAULT_TEMP_THEME = {
  warnAt: 65,
  dangerAt: 80,
  normal: '#21a179',
  warn: '#f2994a',
  danger: '#e05a54'
};

function normalizeColor(value, fallback) {
  const text = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(text) ? text.toLowerCase() : fallback;
}

function normalizeTempTheme(input) {
  const source = input && typeof input === 'object' ? input : {};
  const clamp = (value, fallback) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(0, Math.min(150, Math.round(number)));
  };
  const theme = {
    warnAt: clamp(source.warnAt, DEFAULT_TEMP_THEME.warnAt),
    dangerAt: clamp(source.dangerAt, DEFAULT_TEMP_THEME.dangerAt),
    normal: normalizeColor(source.normal, DEFAULT_TEMP_THEME.normal),
    warn: normalizeColor(source.warn, DEFAULT_TEMP_THEME.warn),
    danger: normalizeColor(source.danger, DEFAULT_TEMP_THEME.danger)
  };
  if (theme.warnAt >= theme.dangerAt) {
    theme.warnAt = Math.max(0, theme.dangerAt - 5);
  }
  return theme;
}

function validateHostInput(input) {
  if (!input || typeof input !== 'object') throw new Error('主机信息无效');
  const host = cleanHost(input.host);
  const port = parsePort(input.port ?? 22, 'SSH 端口');
  const username = cleanUsername(input.username);
  const jump = cleanJump(input.jump);
  const authType = String(input.authType || 'key');
  if (!['key', 'agent'].includes(authType)) throw new Error('认证方式无效');
  let keyPath = '';
  if (authType === 'key') {
    const expanded = expandHome(input.keyPath);
    if (!expanded) throw new Error('请选择私钥文件');
    let stats;
    try { stats = fs.statSync(expanded); } catch { throw new Error(`私钥文件不存在：${expanded}`); }
    if (!stats.isFile()) throw new Error(`私钥路径不是文件：${expanded}`);
    keyPath = String(input.keyPath || '').trim();
  }
  let gpuUserPattern = String(input.gpuUserPattern || '').trim();
  if (gpuUserPattern) {
    if (gpuUserPattern.length > 200) throw new Error('用户名匹配正则过长');
    try {
      new RegExp(gpuUserPattern);
    } catch {
      throw new Error('用户名匹配正则无效');
    }
  }
  return {
    name: cleanName(input.name, `${username ? `${username}@` : ''}${host}`),
    host,
    port,
    username,
    jump,
    authType,
    keyPath,
    gpuUserPattern,
    autoConnect: Boolean(input.autoConnect)
  };
}

// Lenient variant used when importing a config file from another machine: the
// private key is never exported, so a missing key file must not block the import.
function sanitizeHostRecord(input) {
  if (!input || typeof input !== 'object') throw new Error('主机记录无效');
  const host = cleanHost(input.host);
  const port = parsePort(input.port ?? 22, 'SSH 端口');
  const username = cleanUsername(input.username);
  const jump = cleanJump(input.jump);
  const authType = ['key', 'agent'].includes(String(input.authType)) ? String(input.authType) : 'agent';
  const keyPath = authType === 'key' ? String(input.keyPath || '').trim() : '';
  let gpuUserPattern = String(input.gpuUserPattern || '').trim();
  if (gpuUserPattern) {
    if (gpuUserPattern.length > 200) throw new Error('用户名匹配正则过长');
    try {
      new RegExp(gpuUserPattern);
    } catch {
      throw new Error('用户名匹配正则无效');
    }
  }
  return {
    name: cleanName(input.name, `${username ? `${username}@` : ''}${host}`),
    host,
    port,
    username,
    jump,
    authType,
    keyPath,
    gpuUserPattern,
    autoConnect: Boolean(input.autoConnect)
  };
}

function validateForwardInput(input, hostId) {
  if (!input || typeof input !== 'object') throw new Error('转发规则无效');
  if (!hostId) throw new Error('转发规则缺少所属主机');
  const direction = String(input.direction || 'local');
  if (!['local', 'remote'].includes(direction)) throw new Error('转发方向无效');
  const bindHost = cleanHost(input.bindHost || '127.0.0.1', '绑定地址');
  const bindPort = parsePort(input.bindPort, '绑定端口');
  const targetHost = cleanHost(input.targetHost, '目标地址');
  const targetPort = parsePort(input.targetPort, '目标端口');
  const fallback = `${direction === 'local' ? '本地转发' : '远程转发'} ${bindPort} → ${targetPort}`;
  return {
    hostId: String(hostId),
    name: cleanName(input.name, fallback),
    direction,
    bindHost,
    bindPort,
    targetHost,
    targetPort,
    autoStart: Boolean(input.autoStart)
  };
}

function sshDestination(host) {
  return host.username ? `${host.username}@${host.host}` : host.host;
}

// -J does not pass our -o options (known_hosts, accept-new, BatchMode) to the jump
// connection, so the jump host would be verified against the user's own ~/.ssh/known_hosts
// and could never be fixed by resetting the app's fingerprint entry. Build an explicit
// ProxyCommand instead so the jump connection uses the same app-scoped rules.
function buildProxyCommand(host, knownHostsPath) {
  const jump = parseJumpSpec(host.jump);
  if (!jump) return '';
  // Quote only when needed: Windows' cmd.exe and non-space paths make literal quotes riskier.
  const knownHostsValue = /\s/.test(knownHostsPath) ? `"${knownHostsPath}"` : knownHostsPath;
  const parts = [
    'ssh',
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile=${knownHostsValue}`,
    '-o', 'HashKnownHosts=no',
    '-W', '"[%h]:%p"'
  ];
  if (jump.username) parts.push('-l', jump.username);
  if (jump.port !== 22) parts.push('-p', String(jump.port));
  parts.push(jump.host);
  return parts.join(' ');
}

function buildBaseSshArgs(host, knownHostsPath) {
  if (!knownHostsPath) throw new Error('缺少 known_hosts 路径');
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=10',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile="${knownHostsPath}"`,
    '-o', 'HashKnownHosts=no',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-p', String(host.port)
  ];
  if (host.jump) args.push('-o', `ProxyCommand=${buildProxyCommand(host, knownHostsPath)}`);
  if (host.authType === 'key') {
    args.push('-i', expandHome(host.keyPath), '-o', 'IdentitiesOnly=yes');
  }
  return args;
}

function buildMonitorArgs(host, knownHostsPath, intervalSeconds = DEFAULT_REFRESH_SECONDS) {
  return [...buildBaseSshArgs(host, knownHostsPath), sshDestination(host), buildMonitorScript(intervalSeconds)];
}

function buildTestArgs(host, knownHostsPath) {
  return [
    ...buildBaseSshArgs(host, knownHostsPath),
    sshDestination(host),
    "printf 'DFD_OK '; uname -s 2>/dev/null || echo unknown; hostname 2>/dev/null || true"
  ];
}

const MEMORY_SCRIPT = [
  'echo DFD_MEMINFO',
  'if command -v dmidecode >/dev/null 2>&1; then',
  "  dmidecode -t 17 2>/dev/null | sed 's/^/DFD_DMI /'",
  'fi',
  'echo DFD_DMIEND',
  'for mc in /sys/devices/system/edac/mc/mc*; do',
  '  [ -d "$mc" ] || continue',
  '  name=$(basename "$mc")',
  '  ce=$(cat "$mc/ce_count" 2>/dev/null)',
  '  ue=$(cat "$mc/ue_count" 2>/dev/null)',
  "  printf 'DFD_EDACMC %s\\t%s\\t%s\\n' \"$name\" \"$ce\" \"$ue\"",
  '  for dimm in "$mc"/dimm*; do',
  '    [ -d "$dimm" ] || continue',
  '    label=$(cat "$dimm/dimm_label" 2>/dev/null)',
  '    size=$(cat "$dimm/size" 2>/dev/null)',
  '    ce=$(cat "$dimm/ce_count" 2>/dev/null)',
  '    ue=$(cat "$dimm/ue_count" 2>/dev/null)',
  "    printf 'DFD_EDAC %s\\t%s\\t%s\\t%s\\t%s\\n' \"$name\" \"$label\" \"$size\" \"$ce\" \"$ue\"",
  '  done',
  'done',
  'echo DFD_MEMEND'
].join('\n');

function buildMemoryArgs(host, knownHostsPath) {
  return [...buildBaseSshArgs(host, knownHostsPath), sshDestination(host), MEMORY_SCRIPT];
}

function buildDetailMonitorArgs(host, knownHostsPath, intervalSeconds = DEFAULT_REFRESH_SECONDS) {
  return [...buildBaseSshArgs(host, knownHostsPath), sshDestination(host), buildDetailMonitorScript(intervalSeconds)];
}

function buildDetailSnapshotArgs(host, knownHostsPath) {
  return [...buildBaseSshArgs(host, knownHostsPath), sshDestination(host), buildDetailSnapshotScript()];
}

function formatForwardHost(host) {
  const value = String(host || '').trim();
  return value.includes(':') && !value.startsWith('[') ? `[${value}]` : value;
}

function buildForwardArgs(host, rule, knownHostsPath) {
  const spec = `${formatForwardHost(rule.bindHost)}:${rule.bindPort}:${formatForwardHost(rule.targetHost)}:${rule.targetPort}`;
  return [
    ...buildBaseSshArgs(host, knownHostsPath),
    '-N',
    '-o', 'ExitOnForwardFailure=yes',
    rule.direction === 'remote' ? '-R' : '-L', spec,
    sshDestination(host)
  ];
}

function parseStat(line) {
  const parts = String(line || '').trim().split(/\s+/);
  if (parts[0] === 'cpu') parts.shift();
  const values = parts.map(Number);
  if (values.length < 8 || values.some((value) => !Number.isFinite(value))) return null;
  const total = values.slice(0, 8).reduce((sum, value) => sum + value, 0);
  const idle = values[3] + values[4];
  return { total, idle };
}

function parseMeminfo(lines) {
  const values = {};
  for (const line of lines) {
    const match = String(line).match(/^(\w+):\s+(\d+)\s*kB$/);
    if (match) values[match[1]] = Number(match[2]);
  }
  return values;
}

function parseOptionalNumber(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || /^\[?(?:N\/A|Not Supported)\]?$/i.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function parseGpu(line) {
  const parts = String(line || '').split(',').map((part) => part.trim());
  if (parts.length < 6) return null;
  const index = Number(parts[0]);
  if (!Number.isFinite(index)) return null;
  // Current format: index, uuid, utilization, memory.used, memory.total, temperature,
  // power.draw, power.limit, name...
  // Legacy formats without power: index, uuid, utilization, memory.used, memory.total,
  // temperature, name... and index, utilization, memory.used, memory.total, temperature, name.
  const withUuid = parts.length >= 7;
  const uuid = withUuid ? String(parts[1] || '') : '';
  const offset = withUuid ? 2 : 1;
  const utilization = parseOptionalNumber(parts[offset]);
  const memoryUsed = parseOptionalNumber(parts[offset + 1]);
  const memoryTotal = parseOptionalNumber(parts[offset + 2]);
  const temperature = parseOptionalNumber(parts[offset + 3]);
  const withPower = parts.length >= 9;
  const powerDraw = withPower ? parseOptionalNumber(parts[offset + 4]) : null;
  const powerLimit = withPower ? parseOptionalNumber(parts[offset + 5]) : null;
  const nameStart = offset + (withPower ? 6 : 4);
  if (utilization === null && (memoryTotal === null || memoryUsed === null)) return null;
  return {
    index,
    uuid,
    name: parts.slice(nameStart).join(', ') || `GPU ${index}`,
    utilization: utilization === null ? null : Math.max(0, Math.min(100, utilization)),
    memoryUsedBytes: memoryUsed === null ? 0 : Math.max(0, memoryUsed) * 1024 ** 2,
    memoryTotalBytes: memoryTotal === null ? 0 : Math.max(0, memoryTotal) * 1024 ** 2,
    temperature,
    powerDrawW: powerDraw === null ? null : Math.max(0, powerDraw),
    powerLimitW: powerLimit === null ? null : Math.max(0, powerLimit)
  };
}

function normalizeSensorTemp(raw) {
  const value = Math.abs(raw) >= 1000 ? raw / 1000 : raw;
  return Number.isFinite(value) && value > -20 && value < 150 ? value : null;
}

function parseMemorySize(text) {
  const match = String(text || '').trim().match(/^(\d+(?:\.\d+)?)\s*(kB|KB|MB|GB|TB)$/i);
  if (!match) return null;
  const unit = match[2].toUpperCase();
  const factor = unit === 'KB' ? 1024 : unit === 'MB' ? 1024 ** 2 : unit === 'GB' ? 1024 ** 3 : 1024 ** 4;
  const bytes = Math.round(Number(match[1]) * factor);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

function parseDmiDimms(lines) {
  const dimms = [];
  let block = [];
  const clean = (value) => (!value || /^(unknown|not specified|none)$/i.test(value) ? '' : value);
  const flush = () => {
    if (block.length) {
      const fields = {};
      for (const line of block) {
        const match = line.match(/^\s*([^:]+):\s*(.*)$/);
        if (match) fields[match[1].trim()] = match[2].trim();
      }
      const sizeText = fields.Size || '';
      const installed = sizeText
        && !/No Module|Not Installed|Disabled|Unknown|Not Specified/i.test(sizeText);
      const sizeBytes = installed ? parseMemorySize(sizeText) : null;
      if (sizeBytes) {
        const totalWidth = Number.parseInt(fields['Total Width'], 10);
        const dataWidth = Number.parseInt(fields['Data Width'], 10);
        dimms.push({
          locator: fields.Locator || fields['Bank Locator'] || '—',
          bank: clean(fields['Bank Locator']),
          sizeBytes,
          type: clean(fields.Type),
          speed: clean(fields['Configured Memory Speed']) || clean(fields.Speed),
          manufacturer: clean(fields.Manufacturer),
          partNumber: clean(fields['Part Number']),
          serialNumber: clean(fields['Serial Number']),
          rank: clean(fields.Rank),
          ecc: Number.isFinite(totalWidth) && Number.isFinite(dataWidth) ? totalWidth > dataWidth : null,
          correctable: null,
          uncorrectable: null
        });
      }
    }
    block = [];
  };
  for (const line of lines) {
    if (!line.trim()) flush();
    else block.push(line);
  }
  flush();
  return dimms;
}

function parseMemoryDetails(lines) {
  const dmiLines = [];
  const edacDimms = [];
  const controllers = [];
  const optionalCount = (text) => {
    if (text === undefined || String(text).trim() === '') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  };
  for (const raw of lines || []) {
    const line = String(raw || '').replace(/\r$/, '');
    if (line.startsWith('DFD_DMI ')) {
      dmiLines.push(line.slice(8));
    } else if (line.startsWith('DFD_EDACMC ')) {
      const [controller = '', ce, ue] = line.slice(11).split('\t');
      if (controller) {
        controllers.push({
          controller,
          correctable: optionalCount(ce),
          uncorrectable: optionalCount(ue)
        });
      }
    } else if (line.startsWith('DFD_EDAC ')) {
      const [controller = '', label = '', size = '', ce, ue] = line.slice(9).split('\t');
      const sizeMb = Number(size);
      if (Number.isFinite(sizeMb) && sizeMb > 0) {
        edacDimms.push({
          locator: label || controller || '—',
          bank: controller,
          sizeBytes: Math.round(sizeMb * 1024 ** 2),
          type: '',
          speed: '',
          manufacturer: '',
          partNumber: '',
          serialNumber: '',
          rank: '',
          ecc: null,
          correctable: optionalCount(ce),
          uncorrectable: optionalCount(ue)
        });
      }
    }
  }
  const dimms = parseDmiDimms(dmiLines);
  return {
    source: dimms.length ? 'dmi' : (edacDimms.length ? 'edac' : 'none'),
    dimms: dimms.length ? dimms : edacDimms,
    controllers
  };
}

function parseMetricsBlock(lines, previousCpu) {
  const result = {
    timestamp: Date.now(),
    uname: null,
    hostname: null,
    cores: null,
    cpuPercent: null,
    cpuTemperatureC: null,
    cpus: [],
    topProcesses: [],
    load: [],
    uptimeSeconds: null,
    memory: null,
    disks: [],
    gpus: [],
    processes: [],
    supported: true
  };
  let cpuSample = null;
  const coreLines = [];
  const coreTopology = new Map();
  const previousCores = (previousCpu && previousCpu.cores) || null;
  const memLines = [];
  const temps = [];

  for (const line of lines) {
    if (line.startsWith('DFD_BEGIN ')) {
      const seconds = Number(line.slice(10).trim());
      if (Number.isFinite(seconds)) result.timestamp = seconds * 1000;
    } else if (line.startsWith('DFD_SYS ')) {
      const [uname, hostname, cores] = line.slice(8).split('|');
      result.uname = uname || null;
      result.hostname = hostname || null;
      result.cores = Number(cores) || null;
    } else if (line.startsWith('DFD_CPU ')) {
      cpuSample = parseStat(line.slice(8));
    } else if (line.startsWith('DFD_CPUS ')) {
      const match = line.slice(9).trim().match(/^cpu(\d+)\s+(.+)$/);
      if (match) {
        const sample = parseStat(`cpu ${match[2]}`);
        if (sample) coreLines.push({ index: Number(match[1]), sample });
      }
    } else if (line.startsWith('DFD_CPUTOP ')) {
      const [indexText, packageText, coreText] = line.slice(11).split('|');
      const index = Number(indexText);
      if (Number.isInteger(index)) {
        const packageId = Number(packageText);
        const coreId = Number(coreText);
        coreTopology.set(index, {
          package: Number.isFinite(packageId) ? packageId : null,
          coreId: Number.isFinite(coreId) ? coreId : null
        });
      }
    } else if (line.startsWith('DFD_MEM ')) {
      memLines.push(line.slice(8));
    } else if (line.startsWith('DFD_LOAD ')) {
      result.load = line.slice(9).trim().split(/\s+/).slice(0, 3).map(Number).filter(Number.isFinite);
    } else if (line.startsWith('DFD_UPTIME ')) {
      const seconds = Number(line.slice(11).trim());
      if (Number.isFinite(seconds)) result.uptimeSeconds = seconds;
    } else if (line.startsWith('DFD_PS ')) {
      const match = line.slice(7).trim().match(/^(\d+)\s+(\S+)\s+([0-9.]+)\s+([0-9.]+)\s+(.*)$/);
      if (match) {
        result.topProcesses.push({
          pid: Number(match[1]),
          user: match[2],
          cpuPercent: Number(match[3]),
          memPercent: Number(match[4]),
          cmd: match[5].slice(0, 240)
        });
      }
    } else if (line.startsWith('DFD_DISK ')) {
      const fields = line.slice(9).split('\t').map((part) => part.trim());
      if (fields.length >= 7) {
        const type = fields[1].toLowerCase();
        const totalKb = Number(fields[2]);
        const usedKb = Number(fields[3]);
        const availableKb = Number(fields[4]);
        const percent = Number(String(fields[5]).replace('%', ''));
        const mount = fields.slice(6).join(' ');
        if (!IGNORED_FS_TYPES.has(type) && Number.isFinite(totalKb) && totalKb > 0 && mount) {
          result.disks.push({
            filesystem: fields[0],
            type,
            mount,
            totalBytes: totalKb * 1024,
            usedBytes: (Number.isFinite(usedKb) ? usedKb : 0) * 1024,
            availableBytes: (Number.isFinite(availableKb) ? availableKb : 0) * 1024,
            percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : Math.round(usedKb / totalKb * 100)
          });
        }
      }
    } else if (line.startsWith('DFD_TEMP ')) {
      const payload = line.slice(9);
      const sep = payload.indexOf('|');
      if (sep > 0) {
        const type = payload.slice(0, sep).trim().toLowerCase();
        const celsius = normalizeSensorTemp(Number(payload.slice(sep + 1).trim()));
        if (celsius !== null) temps.push({ type, celsius });
      }
    } else if (line.startsWith('DFD_GPU ')) {
      const gpu = parseGpu(line.slice(8));
      if (gpu) result.gpus.push(gpu);
    } else if (line.startsWith('DFD_PROC ')) {
      const fields = line.slice(9).split('\t').map((part) => part.trim());
      if (fields.length >= 6) {
        const pid = Number(fields[0]);
        const memoryMiB = Number(fields[2]);
        if (Number.isFinite(pid)) {
          result.processes.push({
            pid,
            uuid: fields[1] || '',
            memoryBytes: Number.isFinite(memoryMiB) ? Math.max(0, memoryMiB) * 1024 ** 2 : 0,
            name: fields[3] || '',
            user: fields[4] || '',
            cwd: fields[5] || '',
            cmd: fields[6] || ''
          });
        }
      }
    }
  }

  if (result.disks.length) {
    const byFilesystem = new Map();
    const unique = [];
    for (const disk of result.disks) {
      const existing = byFilesystem.get(disk.filesystem);
      if (!existing) {
        byFilesystem.set(disk.filesystem, disk);
        unique.push(disk);
      } else if (disk.mount.length < existing.mount.length) {
        const index = unique.indexOf(existing);
        if (index >= 0) unique[index] = disk;
        byFilesystem.set(disk.filesystem, disk);
      }
    }
    result.disks = unique.sort((a, b) => a.mount.localeCompare(b.mount));
  }

  if (result.processes.length) {
    const indexByUuid = new Map(result.gpus.map((gpu) => [gpu.uuid, gpu.index]));
    for (const item of result.processes) {
      item.gpuIndex = indexByUuid.has(item.uuid) ? indexByUuid.get(item.uuid) : null;
    }
  }

  if (!result.uname && !cpuSample && !memLines.length) return null;
  if (result.uname && result.uname !== 'Linux') result.supported = false;

  if (temps.length) {
    const preferred = temps.filter((item) => /(x86_pkg_temp|coretemp|package|cpu|soc|k10temp|zenpower)/.test(item.type));
    const pool = preferred.length ? preferred : temps;
    result.cpuTemperatureC = Math.round(Math.max(...pool.map((item) => item.celsius)));
  }

  const coreSamples = {};
  if (coreLines.length) {
    coreLines.sort((a, b) => a.index - b.index);
    for (const { index, sample } of coreLines) {
      const previous = previousCores ? previousCores[index] : null;
      let percent = null;
      if (previous) {
        const totalDelta = sample.total - previous.total;
        const idleDelta = sample.idle - previous.idle;
        if (totalDelta > 0) percent = Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100));
      }
      const topo = coreTopology.get(index) || {};
      result.cpus.push({
        index,
        percent,
        package: topo.package ?? null,
        coreId: topo.coreId ?? null
      });
      coreSamples[index] = sample;
    }
  }

  if (cpuSample && previousCpu) {
    const totalDelta = cpuSample.total - previousCpu.total;
    const idleDelta = cpuSample.idle - previousCpu.idle;
    if (totalDelta > 0) {
      result.cpuPercent = Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100));
    }
  }

  const mem = parseMeminfo(memLines);
  const totalKb = mem.MemTotal;
  const availableKb = mem.MemAvailable ?? ((mem.MemFree || 0) + (mem.Buffers || 0) + (mem.Cached || 0));
  if (Number.isFinite(totalKb) && totalKb > 0) {
    const totalBytes = totalKb * 1024;
    const availableBytes = Math.min(Math.max(0, availableKb), totalKb) * 1024;
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    result.memory = {
      totalBytes,
      availableBytes,
      usedBytes,
      percent: usedBytes / totalBytes * 100
    };
  }

  const hasCores = coreLines.length > 0;
  const nextCpu = cpuSample
    ? (hasCores ? { ...cpuSample, cores: coreSamples } : cpuSample)
    : (hasCores ? { cores: coreSamples } : null);
  return { metrics: result, cpu: nextCpu };
}

module.exports = {
  MONITOR_INTERVAL,
  MONITOR_SCRIPT,
  DEFAULT_REFRESH_SECONDS,
  normalizeRefreshInterval,
  buildMonitorScript,
  buildDetailMonitorScript,
  buildDetailMonitorArgs,
  buildDetailSnapshotArgs,
  DEFAULT_TEMP_THEME,
  normalizeTempTheme,
  sanitizeHostRecord,
  expandHome,
  parseJumpSpec,
  normalizeKnownHostKey,
  sshKnownHostKeys,
  extractHostKeyError,
  validateHostInput,
  validateForwardInput,
  buildBaseSshArgs,
  buildProxyCommand,
  buildMonitorArgs,
  buildTestArgs,
  buildMemoryArgs,
  buildForwardArgs,
  parseStat,
  parseMeminfo,
  parseGpu,
  parseMemoryDetails,
  parseMetricsBlock
};
