'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { APP_ID } = require('./config');
const { safeFilename, isPathInside } = require('../common/utils');

const MAX_PACKET = 8192;
const MAX_FILE_SIZE = 10 * 1024 ** 4;
const DISCOVERY_INTERVAL = 3000;
const PEER_TTL = 15000;

function tokenMatches(expected, actual) {
  if (!expected || !actual) return false;
  const left = Buffer.from(String(expected));
  const right = Buffer.from(String(actual));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function authToken(request) {
  const value = String(request.headers.authorization || '');
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}

function sendJson(response, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  response.end(body);
}

function formatNetworkError(error) {
  const root = error?.code ? error : (Array.isArray(error?.errors) && error.errors[0]) || error;
  const code = root?.code || '';
  const message = root?.message || error?.message || '网络连接失败';
  if (code === 'ECONNREFUSED' || message.includes('ECONNREFUSED')) {
    return '对方未开启接收服务，请确认工具正在运行';
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return '无法访问目标设备，请检查两台电脑是否在同一局域网';
  }
  if (code === 'ETIMEDOUT') {
    return '连接超时，请检查防火墙和局域网设置';
  }
  return message;
}

function readResponse(response) {
  return new Promise((resolve, reject) => {
    let body = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => {
      body += chunk;
      if (body.length > 65536) {
        response.destroy(new Error('对方返回了无法识别的响应'));
      }
    });
    response.on('end', () => {
      try { resolve(JSON.parse(body)); } catch { reject(new Error('对方返回了无法识别的响应')); }
    });
    response.on('error', reject);
  });
}

class NetworkService extends EventEmitter {
  constructor(configSource, options = {}) {
    super();
    this.store = configSource?.config && typeof configSource.update === 'function' ? configSource : null;
    this._config = this.store ? this.store.config : configSource;
    this.httpPort = options.httpPort ?? this._config.httpPort;
    this.udpPort = options.udpPort ?? this._config.udpPort;
    this.advertise = options.advertise ?? true;
    this.server = null;
    this.udp = null;
    this.peers = new Map();
    this.sockets = new Set();
    this.uploads = new Map();
    this.downloads = new Map();
    this.tempFiles = new Set();
    this.timers = [];
    this.running = false;
  }

  get config() {
    return this.store ? this.store.config : this._config;
  }

  get info() {
    const base = this.store?.publicInfo || this.config.publicInfo || {};
    return { ...base, httpPort: this.server?.address()?.port || this.httpPort };
  }

  async start() {
    if (this.running) return;
    this.server = http.createServer((request, response) => this.handleRequest(request, response));
    // Disable the default 5-minute requestTimeout so multi-gigabyte LAN transfers are not aborted.
    this.server.requestTimeout = 0;
    this.server.headersTimeout = 60000;
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.httpPort, '0.0.0.0', resolve);
    });
    this.running = true;
    if (this.advertise) {
      try {
        await this.startDiscovery();
      } catch (error) {
        this.emit('discovery-error', error.message);
      }
    }
    this.emit('listening', this.info);
  }

  async startDiscovery() {
    const udp = dgram.createSocket('udp4');
    this.udp = udp;
    udp.on('message', (message, remote) => {
      if (message.length > MAX_PACKET) return;
      let packet;
      try { packet = JSON.parse(message.toString('utf8')); } catch { return; }
      if (packet.app !== APP_ID || packet.protocol !== 1 || packet.peerId === this.config.peerId) return;
      if (packet.kind === 'DIRECT') {
        this.rememberPeer(packet, remote.address);
        return;
      }
      if (packet.kind !== 'HELLO' || !Number.isInteger(packet.httpPort)) return;
      this.rememberPeer(packet, remote.address);
      const payload = Buffer.from(JSON.stringify({ ...this.info, kind: 'DIRECT' }));
      udp.send(payload, remote.port, remote.address, () => {});
    });
    try {
      await new Promise((resolve, reject) => {
        udp.once('error', reject);
        udp.bind(this.udpPort, '0.0.0.0', resolve);
      });
      // Windows throws EBADF if setBroadcast() runs before the socket is bound.
      udp.setBroadcast(true);
    } catch (error) {
      this.udp = null;
      try { udp.close(); } catch {}
      throw error;
    }
    udp.on('error', () => {});
    if (this.udpPort !== 0) {
      this.sendDiscovery();
      this.timers.push(setInterval(() => {
        this.sendDiscovery();
        this.prunePeers();
      }, DISCOVERY_INTERVAL));
    }
  }

  sendDiscovery() {
    if (!this.udp || this.udpPort === 0) return;
    const hello = Buffer.from(JSON.stringify({ ...this.info, kind: 'HELLO' }));
    this.udp.send(hello, this.udpPort, '255.255.255.255', () => {});
    for (const address of this.broadcastAddresses()) {
      this.udp.send(hello, this.udpPort, address, () => {});
    }
  }

  discover() {
    this.prunePeers();
    this.sendDiscovery();
    return this.peerList;
  }

  broadcastAddresses() {
    const addresses = new Set();
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) {
          const ipParts = String(entry.address || '').split('.').map(Number);
          if (ipParts.length !== 4 || ipParts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) continue;
          const maskParts = String(entry.netmask || '').split('.').map(Number);
          const broadcast = maskParts.length === 4 && maskParts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
            ? ipParts.map((octet, index) => (octet | (~maskParts[index] & 255)))
            : [ipParts[0], ipParts[1], ipParts[2], 255];
          const address = broadcast.join('.');
          if (address !== '255.255.255.255') addresses.add(address);
        }
      }
    }
    return [...addresses];
  }

  prunePeers() {
    const now = Date.now();
    let changed = false;
    for (const [id, peer] of this.peers) {
      if (now - peer.lastSeen > PEER_TTL) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit('peers', this.peerList);
  }

  get peerList() {
    return [...this.peers.values()]
      .map(({ lastSeen, ...peer }) => peer)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  rememberPeer(packet, host) {
    if (!packet.peerId || !Number.isInteger(packet.httpPort) || packet.httpPort < 1 || packet.httpPort > 65535) return;
    const now = Date.now();
    const peer = {
      peerId: String(packet.peerId),
      name: String(packet.name || host).slice(0, 80),
      platform: ['darwin', 'win32', 'linux'].includes(packet.platform) ? packet.platform : 'unknown',
      host,
      port: packet.httpPort,
      lastSeen: now
    };
    const existing = this.peers.get(peer.peerId);
    const changed = !existing
      || existing.name !== peer.name
      || existing.platform !== peer.platform
      || existing.host !== peer.host
      || existing.port !== peer.port;
    this.peers.set(peer.peerId, peer);
    if (changed) this.emit('peers', this.peerList);
  }

  async connect(peer, pairingCode) {
    const host = String(peer?.host || '').trim();
    const port = Number(peer?.port);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('设备地址无效');
    const code = String(pairingCode || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (!/^[A-F0-9]{20}$/.test(code)) throw new Error('请输入完整的 20 位配对码');
    const target = { ...peer, host, port };
    this.emit('connecting', target);
    try {
      const info = await this.verify(target, code);
      this.rememberPeer(info, target.host);
      const connected = {
        peerId: info.peerId,
        name: info.name,
        platform: info.platform,
        host: target.host,
        port: target.port
      };
      const savedPairing = { pairing: { ...connected, code } };
      if (this.store) this.store.update(savedPairing);
      else if (typeof this.config.update === 'function') this.config.update(savedPairing);
      else this.config.pairing = savedPairing.pairing;
      this.emit('connected', connected);
      return connected;
    } catch (error) {
      this.emit('disconnected', error.message);
      throw error;
    }
  }

  verify(peer, code) {
    return new Promise((resolve, reject) => {
      const self = this.info;
      const selfCode = String(this.config.pairingCode || '');
      // The extra headers let the receiver pair back, so one completed
      // connection makes both machines able to send to each other.
      const headers = { Authorization: `Bearer ${code}` };
      if (selfCode) {
        headers['X-Peer-Id'] = String(self.peerId || '');
        headers['X-Peer-Name'] = encodeURIComponent(String(self.name || '').slice(0, 80));
        headers['X-Peer-Platform'] = String(self.platform || 'unknown');
        headers['X-Peer-Port'] = String(self.httpPort || 0);
        headers['X-Pairing-Code'] = selfCode;
      }
      const request = http.get({
        hostname: peer.host,
        port: peer.port,
        path: '/api/verify',
        timeout: 5000,
        headers
      }, async (response) => {
        try {
          const body = await readResponse(response);
          if (response.statusCode !== 200 || !body.ok) {
            reject(new Error(response.statusCode === 401 ? '配对码不正确，请检查后重试' : '对方没有响应，请确认两台电脑都打开了工具'));
          } else {
            resolve(body.info);
          }
        } catch (error) { reject(error); }
      });
      request.on('timeout', () => request.destroy(new Error('连接超时，请检查防火墙和局域网设置')));
      request.on('error', (error) => reject(new Error(formatNetworkError(error))));
    });
  }

  // A successful verify also tells the receiver who called, so it can show the
  // same pairing and send files back without the user entering codes twice.
  acceptPairing(request) {
    const headers = request.headers || {};
    const peerId = String(headers['x-peer-id'] || '').trim().slice(0, 120);
    const port = Number(headers['x-peer-port']);
    const code = String(headers['x-pairing-code'] || '').trim().toUpperCase();
    if (!peerId || !Number.isInteger(port) || port < 1 || port > 65535) return;
    if (!/^[A-F0-9]{20}$/.test(code)) return;
    if (peerId === this.info.peerId) return;
    let name = '';
    try { name = decodeURIComponent(String(headers['x-peer-name'] || '')); } catch {}
    const platform = ['darwin', 'win32', 'linux'].includes(String(headers['x-peer-platform']))
      ? String(headers['x-peer-platform'])
      : 'unknown';
    const host = String(request.socket?.remoteAddress || '').replace(/^::ffff:/i, '');
    if (!host) return;
    const peer = {
      peerId,
      name: (name || host).slice(0, 80),
      platform,
      host,
      port
    };
    const pairing = { ...peer, code };
    try {
      if (this.store?.update) this.store.update({ pairing });
      else if (typeof this.config.update === 'function') this.config.update({ pairing });
      else this.config.pairing = pairing;
    } catch {}
    this.emit('paired', peer);
  }

  async handleRequest(request, response) {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET' && url.pathname === '/api/health') {
        return sendJson(response, 200, { ok: true, info: this.info });
      }
      if (!tokenMatches(this.config.pairingCode, authToken(request))) {
        return sendJson(response, 401, { ok: false, error: '配对码无效' }, { Connection: 'close' });
      }
      if (request.method === 'GET' && url.pathname === '/api/verify') {
        this.acceptPairing(request);
        return sendJson(response, 200, { ok: true, info: this.info });
      }
      if (request.method === 'POST' && url.pathname === '/api/upload') {
        return await this.receiveFile(request, response);
      }
      return sendJson(response, 404, { ok: false, error: '接口不存在' });
    } catch {
      if (!response.headersSent) sendJson(response, 400, { ok: false, error: '请求无效' }, { Connection: 'close' });
      else response.destroy();
    }
  }

  async receiveFile(request, response) {
    // Always generate a receiver-local ID so incoming transfers never collide with local send IDs (e.g. loopback tests).
    const transferId = crypto.randomUUID();
    let temporaryPath = '';
    let filename = '';
    let cancelReason = '';
    const started = Date.now();
    let lastProgress = 0;

    try {
      const rawExpectedSize = String(request.headers['x-file-size'] ?? '').trim();
      const rawContentLength = String(request.headers['content-length'] ?? '').trim();
      const expectedSize = rawExpectedSize === '' ? NaN : Number(rawExpectedSize);
      const contentLength = rawContentLength === '' ? NaN : Number(rawContentLength);
      if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > MAX_FILE_SIZE) {
        throw new Error('文件大小无效');
      }
      if (contentLength !== expectedSize) throw new Error('文件长度与声明不一致');
      let encodedName;
      try { encodedName = decodeURIComponent(String(request.headers['x-file-name'] || '')); }
      catch { throw new Error('文件名无效'); }
      filename = safeFilename(encodedName);
      const receiveDir = this.config.receiveDir;
      await fsp.mkdir(receiveDir, { recursive: true });
      try {
        const stats = await fsp.statfs(receiveDir);
        if (stats.bavail * stats.bsize < Math.max(expectedSize, 1024 * 1024)) {
          throw new Error('接收磁盘空间不足');
        }
      } catch (error) {
        if (error.message === '接收磁盘空间不足') throw error;
        if (!['ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
      }

      temporaryPath = path.join(receiveDir, `.dfd-${crypto.randomUUID()}.part`);
      this.tempFiles.add(temporaryPath);
      const hash = crypto.createHash('sha256');
      const service = this;
      let transferred = 0;
      const meter = new Transform({
        transform(chunk, encoding, callback) {
          hash.update(chunk);
          transferred += chunk.length;
          const now = Date.now();
          if (now - lastProgress > 100) {
            lastProgress = now;
            service.emit('progress', {
              id: transferId,
              direction: 'received',
              name: filename,
              size: expectedSize,
              transferred,
              startedAt: started
            });
          }
          callback(null, chunk);
        }
      });
      const output = fs.createWriteStream(temporaryPath, { flags: 'wx' });
      const controller = new AbortController();
      request.setTimeout(60000, () => {
        if (!cancelReason) cancelReason = '发送端长时间无响应，接收已中断';
        controller.abort(new Error(cancelReason));
      });
      this.downloads.set(transferId, {
        abort: (reason = '已取消接收') => {
          if (!cancelReason) cancelReason = reason;
          controller.abort(new Error(cancelReason));
        }
      });
      const transferPromise = pipeline(request, meter, output, { signal: controller.signal });
      this.emit('start', { id: transferId, direction: 'received', name: filename, size: expectedSize, transferred: 0, startedAt: started, transferStartedAt: started });
      await transferPromise;
      if (transferred !== expectedSize) throw new Error('文件接收不完整');
      const savedPath = await this.commitToDestination(temporaryPath, receiveDir, filename);
      this.tempFiles.delete(temporaryPath);
      temporaryPath = '';
      const result = { savedPath, name: filename, size: transferred, sha256: hash.digest('hex') };
      this.emit('complete', { id: transferId, direction: 'received', transferred, startedAt: started, ...result });
      return sendJson(response, 200, { ok: true, ...result });
    } catch (error) {
      const message = cancelReason || error.message;
      if (temporaryPath) {
        await fsp.rm(temporaryPath, { force: true }).catch(() => {});
        this.tempFiles.delete(temporaryPath);
      }
      if (!response.headersSent && !response.destroyed && !response.writableEnded) {
        sendJson(response, 400, { ok: false, error: message }, { Connection: 'close' });
      } else {
        response.destroy();
      }
      this.emit('failed', { id: transferId, direction: 'received', name: filename, startedAt: started, error: message });
    } finally {
      this.downloads.delete(transferId);
    }
  }

  async commitToDestination(source, directory, filename) {
    const extension = path.extname(filename);
    const stem = filename.slice(0, filename.length - extension.length);
    for (let index = 0; index < 10000; index += 1) {
      const candidate = path.join(directory, index === 0 ? filename : `${stem} (${index})${extension}`);
      if (!isPathInside(directory, candidate)) throw new Error('接收路径无效');
      try {
        await this.commitFile(source, candidate);
        return candidate;
      } catch (error) {
        if (error.code === 'EEXIST') continue;
        throw error;
      }
    }
    throw new Error('同名文件过多，请清理接收目录');
  }

  async commitFile(source, destination) {
    try {
      await fsp.link(source, destination);
    } catch (error) {
      if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EACCES'].includes(error.code)) throw error;
      await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
    }
    await fsp.unlink(source);
  }

  async sendFiles(peer, files) {
    const results = [];
    for (const file of files) {
      results.push(await this.sendOne(peer, file));
    }
    return results;
  }

  sendOne(peer, file, options = {}) {
    return new Promise((resolve, reject) => {
      const id = options.id || crypto.randomUUID();
      const started = options.startedAt || Date.now();
      const name = path.basename(file);
      let settled = false;
      let lastEmit = 0;
      let activeRequest = null;
      let activeSource = null;
      const cleanupStreams = () => {
        if (activeSource && !activeSource.destroyed) activeSource.destroy();
        if (activeRequest && !activeRequest.destroyed) activeRequest.destroy();
      };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        this.uploads.delete(id);
        if (error) {
          cleanupStreams();
          reject(error);
        } else {
          resolve(value);
        }
      };
      const fail = (error) => {
        if (settled) return;
        const message = formatNetworkError(error);
        this.emit('failed', { id, direction: 'sent', name, startedAt: started, error: message });
        finish(new Error(message));
      };
      const token = peer?.code || this.config.pairing?.code;
      if (!token) {
        fail(new Error('未配对或连接已断开'));
        return;
      }
      this.uploads.set(id, {
        abort: (reason = '已取消发送') => {
          const error = new Error(reason);
          if (activeSource && !activeSource.destroyed) activeSource.destroy();
          if (activeRequest && !activeRequest.destroyed) activeRequest.destroy(error);
          fail(error);
        }
      });

      fsp.stat(file).then((stats) => {
        if (settled) return;
        if (!stats.isFile()) throw new Error('只能发送文件');
        if (stats.size > MAX_FILE_SIZE) throw new Error('文件超过 10 TB 上限');
        const transferStartedAt = Date.now();
        this.emit('start', { id, direction: 'sent', name, size: stats.size, transferred: 0, startedAt: started, transferStartedAt });
        const source = fs.createReadStream(file);
        activeSource = source;
        const hash = crypto.createHash('sha256');
        let transferred = 0;
        source.on('data', (chunk) => {
          hash.update(chunk);
          transferred += chunk.length;
          const now = Date.now();
          if (now - lastEmit > 100) {
            lastEmit = now;
            this.emit('progress', {
              id,
              direction: 'sent',
              name,
              size: stats.size,
              transferred,
              startedAt: started,
              transferStartedAt
            });
          }
        });
        const request = http.request({
          hostname: peer.host,
          port: peer.port,
          path: '/api/upload',
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': stats.size,
            'X-File-Name': encodeURIComponent(safeFilename(name)),
            'X-File-Size': String(stats.size),
            Authorization: `Bearer ${token}`,
            'X-Transfer-Id': id
          },
          timeout: 60000
        }, async (response) => {
          try {
            const body = await readResponse(response);
            if (response.statusCode !== 200 || !body.ok) throw new Error(body.error || '发送失败');
            if (body.sha256) {
              const expectedHash = hash.digest('hex');
              if (body.sha256 !== expectedHash) throw new Error('文件完整性校验失败，请重新发送');
            }
            const result = {
              id,
              direction: 'sent',
              name: body.name,
              size: body.size,
              transferred: body.size,
              startedAt: started,
              savedPath: body.savedPath
            };
            this.emit('complete', result);
            finish(null, result);
          } catch (error) { fail(error); }
        });
        activeRequest = request;
        request.on('timeout', () => {
          fail(new Error('对方长时间没有响应，传输已中断'));
        });
        request.on('error', fail);
        source.on('error', fail);
        source.pipe(request);
      }).catch(fail);
    });
  }

  cancelUpload(id) {
    const upload = this.uploads.get(id);
    if (!upload) return false;
    upload.abort('已取消发送');
    return true;
  }

  cancelAllUploads(reason = '已取消发送') {
    for (const upload of [...this.uploads.values()]) upload.abort(reason);
  }

  cancelDownload(id) {
    const download = this.downloads.get(id);
    if (!download) return false;
    download.abort('已取消接收');
    return true;
  }

  async stop() {
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const upload of [...this.uploads.values()]) upload.abort('服务已停止');
    this.uploads.clear();
    for (const download of [...this.downloads.values()]) download.abort('服务已停止');
    this.downloads.clear();
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    for (const tempPath of [...this.tempFiles]) {
      try { fs.rmSync(tempPath, { force: true }); } catch {}
      this.tempFiles.delete(tempPath);
    }
    if (this.udp) {
      const udp = this.udp;
      this.udp = null;
      await new Promise((resolve) => udp.close(resolve));
    }
    if (this.server) {
      const server = this.server;
      this.server = null;
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

module.exports = { NetworkService };
