'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MONITOR_INTERVAL = 3000;
const MAX_HOST_LENGTH = 253;

// Runs on the remote host. Keep this a fixed string: no user input is interpolated.
const MONITOR_SCRIPT = [
  'while :; do',
  "  printf 'DFD_BEGIN %s\\n' \"$(date +%s)\"",
  "  printf 'DFD_SYS %s|%s|%s\\n' \"$(uname -s)\" \"$(hostname)\" \"$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)\"",
  "  head -n 1 /proc/stat 2>/dev/null | sed 's/^/DFD_CPU /'",
  "  grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo 2>/dev/null | sed 's/^/DFD_MEM /'",
  "  printf 'DFD_LOAD %s\\n' \"$(cat /proc/loadavg 2>/dev/null)\"",
  "  printf 'DFD_UPTIME %s\\n' \"$(cut -d' ' -f1 /proc/uptime 2>/dev/null)\"",
  '  if command -v nvidia-smi >/dev/null 2>&1; then',
  '    if command -v timeout >/dev/null 2>&1; then',
  "      timeout 3 nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | sed 's/^/DFD_GPU /'",
  '    else',
  "      nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | sed 's/^/DFD_GPU /'",
  '    fi',
  '  fi',
  '  echo DFD_END',
  '  sleep 3',
  'done'
].join('\n');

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
  return {
    name: cleanName(input.name, `${username ? `${username}@` : ''}${host}`),
    host,
    port,
    username,
    jump,
    authType,
    keyPath,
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

function buildMonitorArgs(host, knownHostsPath) {
  return [...buildBaseSshArgs(host, knownHostsPath), sshDestination(host), MONITOR_SCRIPT];
}

function buildTestArgs(host, knownHostsPath) {
  return [
    ...buildBaseSshArgs(host, knownHostsPath),
    sshDestination(host),
    "printf 'DFD_OK '; uname -s 2>/dev/null || echo unknown; hostname 2>/dev/null || true"
  ];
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
  const temperature = parseOptionalNumber(parts[parts.length - 1]);
  const memoryTotal = parseOptionalNumber(parts[parts.length - 2]);
  const memoryUsed = parseOptionalNumber(parts[parts.length - 3]);
  const utilization = parseOptionalNumber(parts[parts.length - 4]);
  if (!Number.isFinite(index)) return null;
  if (utilization === null && (memoryTotal === null || memoryUsed === null)) return null;
  return {
    index,
    name: parts.slice(1, parts.length - 4).join(', ') || `GPU ${index}`,
    utilization: utilization === null ? null : Math.max(0, Math.min(100, utilization)),
    memoryUsedBytes: memoryUsed === null ? 0 : Math.max(0, memoryUsed) * 1024 ** 2,
    memoryTotalBytes: memoryTotal === null ? 0 : Math.max(0, memoryTotal) * 1024 ** 2,
    temperature
  };
}

function parseMetricsBlock(lines, previousCpu) {
  const result = {
    timestamp: Date.now(),
    uname: null,
    hostname: null,
    cores: null,
    cpuPercent: null,
    load: [],
    uptimeSeconds: null,
    memory: null,
    gpus: [],
    supported: true
  };
  let cpuSample = null;
  const memLines = [];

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
    } else if (line.startsWith('DFD_MEM ')) {
      memLines.push(line.slice(8));
    } else if (line.startsWith('DFD_LOAD ')) {
      result.load = line.slice(9).trim().split(/\s+/).slice(0, 3).map(Number).filter(Number.isFinite);
    } else if (line.startsWith('DFD_UPTIME ')) {
      const seconds = Number(line.slice(11).trim());
      if (Number.isFinite(seconds)) result.uptimeSeconds = seconds;
    } else if (line.startsWith('DFD_GPU ')) {
      const gpu = parseGpu(line.slice(8));
      if (gpu) result.gpus.push(gpu);
    }
  }

  if (!result.uname && !cpuSample && !memLines.length) return null;
  if (result.uname && result.uname !== 'Linux') result.supported = false;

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

  return { metrics: result, cpu: cpuSample };
}

module.exports = {
  MONITOR_INTERVAL,
  MONITOR_SCRIPT,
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
  buildForwardArgs,
  parseStat,
  parseMeminfo,
  parseGpu,
  parseMetricsBlock
};
