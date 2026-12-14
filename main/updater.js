'use strict';

const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const DEFAULT_REPO = 'TansirFlow/deskflow-drop';
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const START_DELAY = 20 * 1000;
const REQUEST_TIMEOUT = 20 * 1000;
const DOWNLOAD_IDLE_TIMEOUT = 45 * 1000;
const TEXT_LIMIT = 2 * 1024 * 1024;
const INSTALLER_PATTERN = /\.(dmg|exe|AppImage)$/i;
const { isPathInside } = require('../common/utils');

function parseVersion(value) {
  const text = String(value || '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  if (!text) return null;
  const parts = text.split('.').map((part) => Number.parseInt(part, 10));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

function isNewer(candidate, current) {
  return compareVersions(candidate, current) > 0;
}

function pickAsset(platform, arch, assets) {
  const list = (Array.isArray(assets) ? assets : []).filter((asset) => asset && typeof asset.name === 'string');
  if (platform === 'darwin') {
    const dmg = list.filter((asset) => /\.dmg$/i.test(asset.name));
    if (arch === 'arm64') return dmg.find((asset) => /arm64/i.test(asset.name)) || null;
    return dmg.find((asset) => /(x64|x86[_-]64|intel)/i.test(asset.name)) || null;
  }
  if (platform === 'win32') {
    const exe = list.filter((asset) => /\.exe$/i.test(asset.name));
    if (arch === 'arm64') return exe.find((asset) => /arm64/i.test(asset.name)) || null;
    return exe.find((asset) => /(x64|x86[_-]64)/i.test(asset.name)) || null;
  }
  if (platform === 'linux') {
    const images = list.filter((asset) => /\.AppImage$/i.test(asset.name));
    if (!images.length) return null;
    if (arch === 'arm64') return images.find((asset) => /(arm64|aarch64)/i.test(asset.name)) || images[0];
    return images.find((asset) => /(x64|x86[_-]64|amd64)/i.test(asset.name)) || images[0];
  }
  return null;
}

function parseChecksums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match) map.set(match[2].trim(), match[1].toLowerCase());
  }
  return map;
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(hash.digest('hex')));
  });
}

function fileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return -1;
  }
}

function assetUrl(repo, tag, name) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

// '' / 'system' = follow the OS proxy settings; 'direct' = no proxy;
// otherwise an explicit http(s):// or socks5:// proxy for slow networks.
function normalizeProxy(value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  if (!text || text === 'system') return { mode: 'system' };
  if (text === 'direct') return { mode: 'direct' };
  const match = text.match(/^(https?|socks5h?):\/\/([A-Za-z0-9.-]+|\[[0-9a-fA-F:.]+\]):(\d{1,5})$/);
  if (!match) throw new Error('代理格式应为 http://host:port 或 socks5://host:port');
  const port = Number(match[3]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('代理端口无效');
  const scheme = match[1].toLowerCase().replace(/^socks5h$/, 'socks5');
  return { proxyRules: `${scheme}://${match[2]}:${port}`, proxyBypassRules: '<local>' };
}

// Uses Electron's network stack with a dedicated session so the proxy choice
// (system / direct / manual) applies deterministically to update traffic.
async function electronRequest(url, proxy, timeoutMs = REQUEST_TIMEOUT) {
  const { net, session } = require('electron');
  if (!net || typeof net.request !== 'function') throw new Error('当前环境不支持网络请求');
  const ses = session.fromPartition('deskflow-drop-update');
  await ses.setProxy(normalizeProxy(proxy));
  return new Promise((resolve, reject) => {
    let settled = false;
    const request = net.request({ url, redirect: 'follow', session: ses });
    request.setHeader('User-Agent', 'DeskFlow-Drop-Updater');
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { request.abort(); } catch {}
      reject(new Error('请求超时，请检查网络或代理设置'));
    }, timeoutMs);
    timer.unref?.();
    const done = (error, response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({ request, response });
    };
    request.once('response', (response) => {
      if (response.statusCode >= 400) {
        response.resume();
        done(new Error(`HTTP ${response.statusCode}`));
        return;
      }
      done(null, response);
    });
    request.once('error', (error) => done(error));
    request.once('abort', () => done(new Error('请求已中断')));
    request.end();
  });
}

function readStream(stream, limit = TEXT_LIMIT, timeoutMs = REQUEST_TIMEOUT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const timer = setTimeout(() => fail(new Error('读取响应超时，请检查网络或代理设置')), timeoutMs);
    timer.unref?.();
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.destroy?.();
      reject(error);
    };
    stream.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) return fail(new Error('响应内容过大'));
      chunks.push(chunk);
    });
    stream.once('error', fail);
    stream.once('aborted', () => fail(new Error('连接意外中断')));
    stream.once('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

async function requestText(url, proxy) {
  const { response } = await electronRequest(url, proxy, REQUEST_TIMEOUT);
  return readStream(response, TEXT_LIMIT, REQUEST_TIMEOUT);
}

async function downloadFile(url, dest, onProgress, proxy) {
  const { request, response } = await electronRequest(url, proxy, REQUEST_TIMEOUT);
  const rawLength = Array.isArray(response.headers['content-length'])
    ? response.headers['content-length'][0]
    : response.headers['content-length'];
  const total = Number(rawLength || 0) || 0;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    const received = await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(part);
      let bytes = 0;
      let settled = false;
      let idleTimer = null;
      const resetIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => fail(new Error('下载超时，请检查网络或切换代理')), DOWNLOAD_IDLE_TIMEOUT);
        idleTimer.unref?.();
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(idleTimer);
        try { request.abort(); } catch {}
        response.destroy?.();
        out.destroy();
        reject(error);
      };
      resetIdle();
      response.on('data', (chunk) => {
        bytes += chunk.length;
        resetIdle();
        onProgress?.(bytes, total);
      });
      response.once('error', fail);
      response.once('aborted', () => fail(new Error('下载连接意外中断')));
      out.once('error', fail);
      out.once('finish', () => {
        if (settled) return;
        settled = true;
        clearTimeout(idleTimer);
        resolve(bytes);
      });
      response.pipe(out);
    });
    if (total > 0 && received !== total) {
      throw new Error('下载文件不完整，请重试');
    }
    await fsp.rename(part, dest);
  } catch (error) {
    await fsp.rm(part, { force: true }).catch(() => {});
    throw error;
  }
}

// Builds the PowerShell payload that waits for this app to exit (PID plus start
// time, so a reused PID cannot block it) and then runs the silent installer.
// Passed via -EncodedCommand: no batch file, no window, no overwrite races.
function buildWindowsInstallScript(pid, installerPath) {
  const numericPid = Number(pid);
  if (!Number.isInteger(numericPid) || numericPid <= 0) throw new Error('无效的进程 ID');
  const escaped = String(installerPath).replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$processId = ${numericPid}`,
    '$old = Get-Process -Id $processId',
    'if ($old) {',
    '  $start = $old.StartTime',
    '  for ($i = 0; $i -lt 600; $i++) {',
    '    $p = Get-Process -Id $processId',
    '    if (-not $p -or $p.StartTime -ne $start) { break }',
    '    Start-Sleep -Milliseconds 500',
    '  }',
    '}',
    `Start-Process -FilePath '${escaped}' -ArgumentList '/S'`
  ].join('\n');
}

class Updater extends EventEmitter {
  constructor(options = {}) {
    super();
    this.currentVersion = String(options.currentVersion || '0.0.0');
    this.platform = options.platform || process.platform;
    this.arch = options.arch || process.arch;
    this.repo = options.repo || DEFAULT_REPO;
    this.downloadDir = options.downloadDir || path.join(os.tmpdir(), 'deskflow-drop-updates');
    this.requestText = options.requestText || requestText;
    this.downloadFile = options.downloadFile || downloadFile;
    this.proxy = String(options.proxy || '');
    this.timer = null;
    this.startTimer = null;
    this.pending = null;
    this.state = {
      status: 'idle',
      currentVersion: this.currentVersion,
      version: '',
      releaseUrl: '',
      assetName: '',
      filePath: '',
      verified: false,
      progress: 0,
      speed: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      proxy: this.proxy,
      error: '',
      checkedAt: 0
    };
  }

  setProxy(value) {
    const text = String(value || '').trim();
    this.proxy = text;
    this.patch({ proxy: text });
  }

  snapshot() {
    return { ...this.state };
  }

  patch(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('update', this.snapshot());
  }

  start(options = {}) {
    this.stop();
    const delay = Number.isFinite(options.delay) ? options.delay : START_DELAY;
    const interval = Number.isFinite(options.interval) ? options.interval : CHECK_INTERVAL;
    this.startTimer = setTimeout(() => {
      this.check().catch(() => {});
      this.timer = setInterval(() => this.check().catch(() => {}), interval);
      this.timer.unref?.();
    }, delay);
    this.startTimer.unref?.();
  }

  stop() {
    clearTimeout(this.startTimer);
    clearInterval(this.timer);
    this.startTimer = null;
    this.timer = null;
  }

  check({ download = true } = {}) {
    if (this.pending) return this.pending;
    this.pending = this.runCheck({ download })
      .catch((error) => {
        this.patch({ status: 'error', error: `检查更新失败：${error.message}`, checkedAt: Date.now() });
        return this.snapshot();
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  async runCheck({ download }) {
    this.patch({ status: 'checking', error: '', progress: 0, checkedAt: Date.now() });
    const raw = await this.requestText(`https://api.github.com/repos/${this.repo}/releases/latest`, this.proxy);
    const release = JSON.parse(raw);
    if (!release || release.draft || release.prerelease) {
      this.patch({ status: 'up-to-date', version: this.currentVersion, checkedAt: Date.now() });
      return this.snapshot();
    }
    const tag = String(release.tag_name || '');
    const version = tag.replace(/^v/i, '');
    if (!version || !isNewer(version, this.currentVersion)) {
      this.patch({ status: 'up-to-date', version: version || this.currentVersion, checkedAt: Date.now() });
      return this.snapshot();
    }
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const base = {
      version,
      releaseUrl: String(release.html_url || ''),
      checkedAt: Date.now()
    };
    const asset = pickAsset(this.platform, this.arch, assets);
    if (!asset) {
      this.patch({ ...base, status: 'error', error: `新版本 v${version} 没有适用于本机的安装包` });
      return this.snapshot();
    }
    const sumsAsset = assets.find((item) => /^SHA256SUMS/i.test(item.name || ''));
    this.patch({ ...base, status: 'available', assetName: asset.name, progress: 0 });
    if (!download) return this.snapshot();
    try {
      await this.download({ asset, sumsAsset, tag, base });
    } catch (error) {
      this.patch({ ...base, status: 'error', error: `下载更新失败：${error.message}` });
    }
    return this.snapshot();
  }

  async download({ asset, sumsAsset, tag, base }) {
    const safeAssetName = path.basename(String(asset.name || ''));
    const dest = path.join(this.downloadDir, safeAssetName);
    if (!safeAssetName || !isPathInside(this.downloadDir, dest)) {
      throw new Error('安装包文件名无效');
    }
    this.patch({
      status: 'downloading',
      filePath: '',
      verified: false,
      progress: 0,
      speed: 0,
      downloadedBytes: 0,
      totalBytes: Number(asset.size) || 0
    });

    let expected = '';
    if (sumsAsset) {
      try {
        const text = await this.requestText(assetUrl(this.repo, tag, sumsAsset.name), this.proxy);
        expected = parseChecksums(text).get(asset.name) || parseChecksums(text).get(safeAssetName) || '';
      } catch {}
    }

    let cached = false;
    if (fileSize(dest) > 0) {
      if (expected) cached = (await hashFile(dest)) === expected;
      else cached = Number(asset.size) ? fileSize(dest) === Number(asset.size) : true;
    }
    if (!cached) {
      let lastPercent = -1;
      let lastAt = Date.now();
      let lastBytes = 0;
      await this.downloadFile(assetUrl(this.repo, tag, asset.name), dest, (received, total) => {
        const totalBytes = total || Number(asset.size) || 0;
        const percent = totalBytes ? Math.min(99, Math.round((received / totalBytes) * 100)) : 0;
        const now = Date.now();
        const elapsed = (now - lastAt) / 1000;
        const shouldUpdateSpeed = elapsed >= 0.8;
        const shouldUpdatePercent = percent !== lastPercent;
        if (!shouldUpdateSpeed && !shouldUpdatePercent) return;
        const update = { downloadedBytes: received, totalBytes, progress: percent };
        if (shouldUpdateSpeed) {
          update.speed = Math.max(0, Math.round((received - lastBytes) / elapsed));
          lastAt = now;
          lastBytes = received;
        }
        lastPercent = percent;
        this.patch(update);
      }, this.proxy);
    }
    const finalBytes = fileSize(dest);
    if (finalBytes > 0) {
      this.patch({ downloadedBytes: finalBytes, totalBytes: this.state.totalBytes || finalBytes });
    }

    let verified = false;
    if (expected) {
      const actual = await hashFile(dest);
      if (actual !== expected) {
        await fsp.rm(dest, { force: true });
        throw new Error('安装包 SHA-256 校验失败');
      }
      verified = true;
    }

    this.patch({ ...base, status: 'ready', filePath: dest, verified, progress: 100, speed: 0, checkedAt: Date.now() });
    this.cleanupOldVersions(safeAssetName);
  }

  cleanupOldVersions(keepName) {
    try {
      for (const name of fs.readdirSync(this.downloadDir)) {
        if (name === keepName) continue;
        if (!INSTALLER_PATTERN.test(name) && !name.endsWith('.part')) continue;
        try { fs.rmSync(path.join(this.downloadDir, name), { force: true }); } catch {}
      }
    } catch {}
  }
}

module.exports = {
  Updater,
  DEFAULT_REPO,
  CHECK_INTERVAL,
  START_DELAY,
  parseVersion,
  compareVersions,
  isNewer,
  pickAsset,
  parseChecksums,
  normalizeProxy,
  buildWindowsInstallScript,
  assetUrl
};
