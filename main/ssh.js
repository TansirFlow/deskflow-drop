'use strict';

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  validateHostInput,
  validateForwardInput,
  buildMonitorArgs,
  buildTestArgs,
  buildForwardArgs,
  parseMetricsBlock,
  parseJumpSpec,
  normalizeKnownHostKey,
  sshKnownHostKeys,
  extractHostKeyError
} = require('./ssh-metrics');

const RETRY_DELAYS = [2000, 4000, 8000, 16000, 30000];
const LOG_LIMIT = 2000;
const FIRST_FRAME_TIMEOUT = 15000;

class SshManager extends EventEmitter {
  constructor(store, options = {}) {
    super();
    this.store = store;
    this.knownHostsPath = options.knownHostsPath || path.join(store.dataDir || os.tmpdir(), 'ssh_known_hosts');
    this.sshBinary = options.sshBinary || 'ssh';
    this.available = false;
    this.stopped = false;
    this.connections = new Map();
    this.forwards = new Map();
  }

  // ConfigStore.update() replaces its config object, so always read it through the store.
  get config() { return this.store.config; }
  get hosts() { return Array.isArray(this.config.sshHosts) ? this.config.sshHosts : []; }
  get forwardsList() { return Array.isArray(this.config.sshForwards) ? this.config.sshForwards : []; }

  async start() {
    this.available = await this.checkAvailable();
    this.emitUpdate('config');
    return this.available;
  }

  checkAvailable() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let child;
      try {
        child = spawn(this.sshBinary, ['-V'], { windowsHide: true, stdio: 'ignore' });
      } catch {
        finish(false);
        return;
      }
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        finish(false);
      }, 3000);
      timer.unref?.();
      child.once('error', () => { clearTimeout(timer); finish(false); });
      child.once('close', (code) => { clearTimeout(timer); finish(code === 0); });
    });
  }

  snapshot() {
    return {
      available: this.available,
      hosts: this.listHosts(),
      forwards: this.listForwards()
    };
  }

  emitUpdate(reason, hostId = '') {
    this.emit('update', { reason, hostId, ...this.snapshot() });
  }

  hostState(hostId) {
    const host = this.hosts.find((item) => item.id === hostId);
    if (!host) throw new Error('主机不存在');
    const conn = this.connections.get(hostId);
    return {
      ...host,
      status: conn?.status || 'offline',
      error: conn?.error || '',
      errorInfo: this.decorateHostKeyInfo(host, conn?.errorInfo),
      metrics: conn?.metrics || null,
      connectedAt: conn?.connectedAt || null
    };
  }

  listHosts() {
    return this.hosts.map((host) => {
      const conn = this.connections.get(host.id);
      return {
        ...host,
        status: conn?.status || 'offline',
        error: conn?.error || '',
        errorInfo: this.decorateHostKeyInfo(host, conn?.errorInfo),
        metrics: conn?.metrics || null,
        connectedAt: conn?.connectedAt || null
      };
    });
  }

  // Attach which machine (target or jump host) changed its key, so the UI can say so plainly.
  decorateHostKeyInfo(host, info) {
    if (!info || info.type !== 'hostkey') return null;
    const stripped = (value) => String(value || '').replace(/^\[|\]$/g, '').toLowerCase();
    const jump = parseJumpSpec(host.jump);
    let changedRole = '';
    if (info.changedHost) {
      const changed = normalizeKnownHostKey(info.changedHost);
      if (jump && changed.host === stripped(jump.host) && changed.port === jump.port) changedRole = 'jump';
      else if (changed.host === stripped(host.host) && changed.port === Number(host.port)) changedRole = 'target';
      else if (jump && changed.host === stripped(jump.host)) changedRole = 'jump';
      else if (changed.host === stripped(host.host)) changedRole = 'target';
    }
    return { ...info, changedRole };
  }

  forwardState(ruleId) {
    const rule = this.forwardsList.find((item) => item.id === ruleId);
    if (!rule) throw new Error('转发规则不存在');
    const state = this.forwards.get(ruleId);
    return {
      ...rule,
      status: state?.status || 'stopped',
      error: state?.error || ''
    };
  }

  listForwards() {
    return this.forwardsList.map((rule) => {
      const state = this.forwards.get(rule.id);
      return { ...rule, status: state?.status || 'stopped', error: state?.error || '' };
    });
  }

  saveHost(input) {
    const existing = input?.id ? this.hosts.find((host) => host.id === input.id) : null;
    if (input?.id && !existing) throw new Error('主机不存在');
    const clean = validateHostInput(input);
    const host = {
      id: existing?.id || crypto.randomUUID(),
      ...clean,
      createdAt: existing?.createdAt || Date.now()
    };
    if (existing && this.connections.has(existing.id)) {
      const changed = ['host', 'port', 'username', 'jump', 'authType', 'keyPath']
        .some((key) => existing[key] !== host[key]);
      if (changed) this.disconnect(existing.id);
    }
    const hosts = existing
      ? this.hosts.map((item) => (item.id === host.id ? host : item))
      : [...this.hosts, host];
    this.store.update({ sshHosts: hosts });
    this.emitUpdate('config');
    return this.hostState(host.id);
  }

  deleteHost(hostId) {
    const host = this.hosts.find((item) => item.id === hostId);
    if (!host) throw new Error('主机不存在');
    this.disconnect(hostId);
    this.removeKnownHostEntries(host, { quiet: true });
    const hosts = this.hosts.filter((item) => item.id !== hostId);
    const forwards = this.forwardsList.filter((rule) => rule.hostId !== hostId);
    this.store.update({ sshHosts: hosts, sshForwards: forwards });
    this.emitUpdate('config');
    return true;
  }

  connect(hostId) {
    if (!this.available) throw new Error('未找到 ssh 命令，请先安装 OpenSSH 客户端');
    const host = this.hosts.find((item) => item.id === hostId);
    if (!host) throw new Error('主机不存在');
    const current = this.connections.get(hostId);
    if (current && ['connecting', 'online'].includes(current.status)) return this.hostState(hostId);
    if (current) {
      current.intentional = true;
      clearTimeout(current.retryTimer);
      clearTimeout(current.firstFrameTimer);
      this.killChild(current.child);
      this.connections.delete(hostId);
    }

    const conn = {
      hostId,
      status: 'connecting',
      error: '',
      metrics: null,
      child: null,
      buffer: '',
      block: [],
      lastCpu: null,
      attempt: 0,
      intentional: false,
      failureHandled: false,
      errorInfo: null,
      retryTimer: null,
      firstFrameTimer: null,
      stderr: '',
      connectedAt: null,
      wasOnline: false
    };
    this.connections.set(hostId, conn);
    this.spawnMonitor(conn, host);
    this.emitUpdate('status', hostId);
    return this.hostState(hostId);
  }

  spawnMonitor(conn, host) {
    if (this.stopped || conn.intentional || !host) return;
    conn.status = 'connecting';
    conn.buffer = '';
    conn.block = [];
    conn.stderr = '';
    conn.failureHandled = false;
    conn.errorInfo = null;
    conn.error = conn.attempt ? `连接中断，正在重连（第 ${conn.attempt} 次）…` : '';

    let child;
    try {
      child = spawn(this.sshBinary, buildMonitorArgs(host, this.knownHostsPath), {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      this.failConnection(conn, error.message);
      return;
    }
    conn.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => this.consumeOutput(conn, chunk));
    child.stderr.on('data', (chunk) => {
      conn.stderr = `${conn.stderr}${chunk}`.slice(-LOG_LIMIT);
    });
    child.once('error', (error) => {
      if (conn.intentional || this.stopped) return;
      this.failConnection(conn, this.describeError(`${error.message} ${conn.stderr}`));
    });
    child.once('close', (code, signal) => {
      clearTimeout(conn.firstFrameTimer);
      if (conn.child === child) conn.child = null;
      if (conn.intentional || this.stopped) return;
      const stderr = conn.stderr;
      conn.errorInfo = this.hostKeyInfo(stderr);
      this.failConnection(conn, this.describeError(stderr || `ssh 已退出（${code ?? signal}）`));
    });
    conn.firstFrameTimer = setTimeout(() => {
      if (conn.metrics || !conn.child) return;
      this.failConnection(conn, '连接超时：15 秒内没有收到远端指标');
      this.killChild(conn.child);
    }, FIRST_FRAME_TIMEOUT);
    conn.firstFrameTimer.unref?.();
  }

  consumeOutput(conn, chunk) {
    conn.buffer += chunk;
    if (conn.buffer.length > 256 * 1024) conn.buffer = conn.buffer.slice(-64 * 1024);
    let index;
    while ((index = conn.buffer.indexOf('\n')) >= 0) {
      let line = conn.buffer.slice(0, index);
      conn.buffer = conn.buffer.slice(index + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (line === 'DFD_END') {
        const block = conn.block;
        conn.block = [];
        const parsed = parseMetricsBlock(block, conn.lastCpu);
        if (!parsed) continue;
        conn.lastCpu = parsed.cpu || conn.lastCpu;
        conn.metrics = parsed.metrics;
        conn.status = 'online';
        conn.attempt = 0;
        conn.error = '';
        conn.errorInfo = null;
        conn.failureHandled = false;
        conn.connectedAt = conn.connectedAt || Date.now();
        clearTimeout(conn.firstFrameTimer);
        if (!conn.wasOnline) {
          conn.wasOnline = true;
          this.startAutoForwards(conn.hostId);
        }
        this.emitUpdate('metrics', conn.hostId);
      } else if (line.startsWith('DFD_')) {
        conn.block.push(line);
        if (conn.block.length > 200) conn.block.shift();
      }
    }
  }

  failConnection(conn, message) {
    if (conn.intentional || this.stopped || conn.failureHandled) return;
    conn.failureHandled = true;
    clearTimeout(conn.firstFrameTimer);
    conn.status = 'error';
    conn.error = message;
    conn.metrics = null;
    conn.wasOnline = false;
    this.emitUpdate('status', conn.hostId);

    if (this.isFatalError(message)) return;
    conn.attempt += 1;
    const delay = RETRY_DELAYS[Math.min(conn.attempt - 1, RETRY_DELAYS.length - 1)];
    conn.retryTimer = setTimeout(() => {
      if (conn.intentional || this.stopped) return;
      const host = this.hosts.find((item) => item.id === conn.hostId);
      if (!host) return;
      conn.failureHandled = false;
      this.spawnMonitor(conn, host);
      this.emitUpdate('status', conn.hostId);
    }, delay);
    conn.retryTimer.unref?.();
  }

  isFatalError(message) {
    return /HOST IDENTIFICATION HAS CHANGED|Host key verification failed|Permission denied|publickey|Load key|incorrect passphrase|Bad permissions|Could not resolve hostname/i.test(String(message || ''));
  }

  describeError(text) {
    const value = String(text || '').trim();
    if (/HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(value)) {
      return '主机指纹已变化或被拒绝。请确认服务器身份后重置主机指纹。';
    }
    if (/Permission denied|publickey/i.test(value)) {
      return 'SSH 认证失败：请检查私钥或 agent 是否已加载。';
    }
    if (/Load key|incorrect passphrase|Bad permissions/i.test(value)) {
      return '无法读取私钥：请确认私钥权限为 600，或先用 ssh-add 加载到 agent。';
    }
    if (/Could not resolve hostname/i.test(value)) return '无法解析主机名。';
    if (/Connection timed out|Operation timed out|No route to host/i.test(value)) {
      return '连接超时，请检查网络、端口和防火墙。';
    }
    if (/Connection refused/i.test(value)) return '连接被拒绝，请检查 SSH 端口。';
    return value.split('\n').map((line) => line.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 300) || 'SSH 连接失败';
  }

  hostKeyInfo(stderr) {
    try {
      let knownHosts = '';
      try { knownHosts = fs.readFileSync(this.knownHostsPath, 'utf8'); } catch {}
      return extractHostKeyError(stderr, knownHosts);
    } catch {
      return null;
    }
  }

  disconnect(hostId) {
    const conn = this.connections.get(hostId);
    if (conn) {
      conn.intentional = true;
      clearTimeout(conn.retryTimer);
      clearTimeout(conn.firstFrameTimer);
      this.killChild(conn.child);
      this.connections.delete(hostId);
    }
    this.stopForwardsForHost(hostId);
    this.emitUpdate('status', hostId);
    return true;
  }

  stopAll() {
    this.stopped = true;
    for (const conn of this.connections.values()) {
      conn.intentional = true;
      clearTimeout(conn.retryTimer);
      clearTimeout(conn.firstFrameTimer);
      this.killChild(conn.child);
    }
    this.connections.clear();
    for (const state of this.forwards.values()) {
      state.intentional = true;
      clearTimeout(state.startTimer);
      this.killChild(state.child);
    }
    this.forwards.clear();
  }

  killChild(child) {
    if (!child) return;
    try { child.kill('SIGTERM'); } catch {}
    const timer = setTimeout(() => {
      try { if (child.exitCode === null) child.kill('SIGKILL'); } catch {}
    }, 1500);
    timer.unref?.();
  }

  async testHost(input) {
    const host = validateHostInput(input);
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(this.sshBinary, buildTestArgs(host, this.knownHostsPath), {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (error) {
        reject(new Error(error.code === 'ENOENT' ? '未找到 ssh 命令' : error.message));
        return;
      }
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        this.killChild(child);
        reject(new Error('连接超时，请检查网络、端口和私钥'));
      }, 15000);
      timer.unref?.();
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout = `${stdout}${chunk}`.slice(-LOG_LIMIT); });
      child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-LOG_LIMIT); });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(new Error(error.code === 'ENOENT' ? '未找到 ssh 命令' : error.message));
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && stdout.includes('DFD_OK')) {
          resolve({ ok: true, output: stdout.trim() });
        } else {
          reject(new Error(this.describeError(stderr || stdout) || `SSH 退出码 ${code}`));
        }
      });
    });
  }

  saveForward(input) {
    const hostId = String(input?.hostId || '');
    if (!this.hosts.some((host) => host.id === hostId)) throw new Error('主机不存在');
    const existing = input?.id ? this.forwardsList.find((rule) => rule.id === input.id) : null;
    if (input?.id && !existing) throw new Error('转发规则不存在');
    const clean = validateForwardInput(input, hostId);
    const rule = {
      id: existing?.id || crypto.randomUUID(),
      ...clean,
      createdAt: existing?.createdAt || Date.now()
    };
    if (this.forwards.has(rule.id)) this.stopForward(rule.id);
    const forwards = existing
      ? this.forwardsList.map((item) => (item.id === rule.id ? rule : item))
      : [...this.forwardsList, rule];
    this.store.update({ sshForwards: forwards });
    this.emitUpdate('config');
    return this.forwardState(rule.id);
  }

  deleteForward(ruleId) {
    if (!this.forwardsList.some((rule) => rule.id === ruleId)) throw new Error('转发规则不存在');
    this.stopForward(ruleId);
    const forwards = this.forwardsList.filter((rule) => rule.id !== ruleId);
    this.store.update({ sshForwards: forwards });
    this.emitUpdate('config');
    return true;
  }

  startForward(ruleId) {
    const rule = this.forwardsList.find((item) => item.id === ruleId);
    if (!rule) throw new Error('转发规则不存在');
    const host = this.hosts.find((item) => item.id === rule.hostId);
    if (!host) throw new Error('转发规则所属主机不存在');
    const conn = this.connections.get(rule.hostId);
    if (!conn || conn.status !== 'online') throw new Error('请先连接该主机');
    const current = this.forwards.get(ruleId);
    if (current && ['starting', 'running'].includes(current.status)) return this.forwardState(ruleId);
    if (current) {
      current.intentional = true;
      clearTimeout(current.startTimer);
      this.killChild(current.child);
      this.forwards.delete(ruleId);
    }

    const state = {
      status: 'starting',
      error: '',
      child: null,
      stderr: '',
      intentional: false,
      startedAt: Date.now(),
      startTimer: null
    };
    this.forwards.set(ruleId, state);
    let child;
    try {
      child = spawn(this.sshBinary, buildForwardArgs(host, rule, this.knownHostsPath), {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe']
      });
    } catch (error) {
      state.status = 'error';
      state.error = error.message;
      this.emitUpdate('status', rule.hostId);
      throw error;
    }
    state.child = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      state.stderr = `${state.stderr}${chunk}`.slice(-LOG_LIMIT);
    });
    child.once('error', (error) => {
      state.status = 'error';
      state.error = error.message;
      this.emitUpdate('status', rule.hostId);
    });
    child.once('close', (code, signal) => {
      clearTimeout(state.startTimer);
      if (state.intentional || this.stopped) return;
      state.status = 'error';
      state.error = this.describeForwardError(state.stderr) || `SSH 转发已退出（${code ?? signal}）`;
      this.emitUpdate('status', rule.hostId);
    });
    state.startTimer = setTimeout(() => {
      if (state.child && state.status === 'starting') {
        state.status = 'running';
        this.emitUpdate('status', rule.hostId);
      }
    }, 1200);
    state.startTimer.unref?.();
    this.emitUpdate('status', rule.hostId);
    return this.forwardState(ruleId);
  }

  stopForward(ruleId) {
    const state = this.forwards.get(ruleId);
    if (!state) return false;
    state.intentional = true;
    clearTimeout(state.startTimer);
    this.killChild(state.child);
    this.forwards.delete(ruleId);
    const rule = this.forwardsList.find((item) => item.id === ruleId);
    this.emitUpdate('status', rule?.hostId || '');
    return true;
  }

  stopForwardsForHost(hostId) {
    for (const rule of this.forwardsList) {
      if (rule.hostId === hostId && this.forwards.has(rule.id)) this.stopForward(rule.id);
    }
  }

  startAutoForwards(hostId) {
    for (const rule of this.forwardsList) {
      if (rule.hostId !== hostId || !rule.autoStart) continue;
      try {
        this.startForward(rule.id);
      } catch (error) {
        this.forwards.set(rule.id, {
          status: 'error',
          error: error.message,
          child: null,
          intentional: false,
          startTimer: null
        });
        this.emitUpdate('status', hostId);
      }
    }
  }

  describeForwardError(stderr) {
    const value = String(stderr || '').trim();
    if (!value) return '';
    if (/Address already in use|bind: Address already in use/i.test(value)) return '本地端口已被占用。';
    if (/remote port forwarding failed/i.test(value)) return '远端端口转发失败：端口可能已被占用或禁止转发。';
    if (/Permission denied|publickey/i.test(value)) return 'SSH 认证失败，无法建立转发。';
    if (/Host key verification failed|HOST IDENTIFICATION HAS CHANGED/i.test(value)) return '主机指纹已变化，已拒绝转发。';
    return value.split('\n').map((line) => line.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 300);
  }

  resetKnownHost(hostId) {
    const host = this.hosts.find((item) => item.id === hostId);
    if (!host) throw new Error('主机不存在');
    this.disconnect(hostId);
    this.removeKnownHostEntries(host, { quiet: false });
    return true;
  }

  removeKnownHostEntries(host, options = {}) {
    const keys = new Set(sshKnownHostKeys(host));
    let content = '';
    try {
      content = fs.readFileSync(this.knownHostsPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      if (options.quiet) return;
      throw error;
    }
    const lines = content.split(/\r?\n/);
    const kept = lines.filter((line) => {
      const key = line.trim().split(/\s+/)[0];
      return !keys.has(key);
    });
    if (kept.length === lines.length) return;
    fs.writeFileSync(this.knownHostsPath, kept.join('\n'), { mode: 0o600 });
  }
}

module.exports = { SshManager };
