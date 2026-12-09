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

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  response.end(body);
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
      const hello = Buffer.from(JSON.stringify({ ...this.info, kind: 'HELLO' }));
      this.udp.send(hello, this.udpPort, '255.255.255.255');
      for (const address of this.broadcastAddresses()) this.udp.send(hello, this.udpPort, address);
      this.timers.push(setInterval(() => {
        if (!this.udp) return;
        const hello = Buffer.from(JSON.stringify({ ...this.info, kind: 'HELLO' }));
        this.udp.send(hello, this.udpPort, '255.255.255.255');
        for (const address of this.broadcastAddresses()) this.udp.send(hello, this.udpPort, address);
        this.prunePeers();
      }, DISCOVERY_INTERVAL));
    }
  }

  broadcastAddresses() {
    const addresses = new Set();
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) {
          const parts = entry.address.split('.').map(Number);
          parts[3] = 255;
          addresses.add(parts.join('.'));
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
    const peer = {
      peerId: String(packet.peerId),
      name: String(packet.name || host).slice(0, 80),
      platform: ['darwin', 'win32', 'linux'].includes(packet.platform) ? packet.platform : 'unknown',
      host,
      port: packet.httpPort,
      lastSeen: Date.now()
    };
    const existing = this.peers.get(peer.peerId);
    this.peers.set(peer.peerId, { ...peer, lastSeen: existing?.lastSeen || Date.now() });
    this.emit('peers', this.peerList);
  }

  async connect(peer, pairingCode) {
    if (!peer?.host || !Number.isInteger(peer.port)) throw new Error('设备地址无效');
    const code = String(pairingCode || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (!/^[A-F0-9]{20}$/.test(code)) throw new Error('请输入完整的 20 位配对码');
    const target = { ...peer, host: String(peer.host).trim() };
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
      const request = http.get({
        hostname: peer.host,
        port: peer.port,
        path: '/api/verify',
        timeout: 5000,
        headers: { Authorization: `Bearer ${code}` }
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
      request.on('error', (error) => reject(new Error(error.message.includes('ECONNREFUSED') ? '对方未开启接收服务，请确认工具正在运行' : error.message)));
    });
  }

  async handleRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(response, 200, { ok: true, info: this.info });
    }
    if (!tokenMatches(this.config.pairingCode, authToken(request))) {
      return sendJson(response, 401, { ok: false, error: '配对码无效' });
    }
    if (request.method === 'GET' && url.pathname === '/api/verify') {
      return sendJson(response, 200, { ok: true, info: this.info });
    }
    if (request.method === 'POST' && url.pathname === '/api/upload') {
      return this.receiveFile(request, response);
    }
    return sendJson(response, 404, { ok: false, error: '接口不存在' });
  }

  async receiveFile(request, response) {
    const transferId = String(request.headers['x-transfer-id'] || crypto.randomUUID()).slice(0, 80);
    let temporaryPath = '';
    let filename = '';
    const started = Date.now();
    let lastProgress = 0;

    try {
      const expectedSize = Number(request.headers['x-file-size']);
      const contentLength = Number(request.headers['content-length']);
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
      const stats = await fsp.statfs(receiveDir);
      if (stats.bavail * stats.bsize < Math.max(expectedSize, 1024 * 1024)) throw new Error('接收磁盘空间不足');

      temporaryPath = path.join(receiveDir, `.${filename}.${crypto.randomUUID()}.part`);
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
      this.emit('start', { id: transferId, direction: 'received', name: filename, size: expectedSize, startedAt: started });
      const output = fs.createWriteStream(temporaryPath, { flags: 'wx' });
      await pipeline(request, meter, output);
      if (transferred !== expectedSize) throw new Error('文件接收不完整');
      const savedPath = await this.claimDestination(receiveDir, filename);
      await this.commitFile(temporaryPath, savedPath);
      temporaryPath = '';
      const result = { savedPath, name: filename, size: transferred, sha256: hash.digest('hex') };
      this.emit('complete', { id: transferId, direction: 'received', ...result });
      return sendJson(response, 200, { ok: true, ...result });
    } catch (error) {
      if (temporaryPath) await fsp.rm(temporaryPath, { force: true }).catch(() => {});
      if (!response.headersSent) sendJson(response, 400, { ok: false, error: error.message });
      else response.destroy();
      this.emit('failed', { id: transferId, direction: 'received', name: filename, error: error.message });
    }
  }

  async claimDestination(directory, filename) {
    const extension = path.extname(filename);
    const stem = filename.slice(0, filename.length - extension.length);
    for (let index = 0; index < 10000; index += 1) {
      const candidate = path.join(directory, index === 0 ? filename : `${stem} (${index})${extension}`);
      if (!isPathInside(directory, candidate)) throw new Error('接收路径无效');
      try {
        await fsp.lstat(candidate);
      } catch (error) {
        if (error.code === 'ENOENT') return candidate;
        throw error;
      }
    }
    throw new Error('同名文件过多，请清理接收目录');
  }

  async commitFile(source, destination) {
    try {
      await fsp.link(source, destination);
    } catch (error) {
      if (!['EPERM', 'ENOTSUP', 'EXDEV'].includes(error.code)) throw error;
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

  sendOne(peer, file) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const started = Date.now();
      let settled = false;
      let lastEmit = 0;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        this.uploads.delete(id);
        if (error) reject(error);
        else resolve(value);
      };
      const fail = (error) => {
        if (settled) return;
        this.emit('failed', { id, direction: 'sent', name: path.basename(file), error: error.message });
        finish(error);
      };

      fsp.stat(file).then((stats) => {
        if (!stats.isFile()) throw new Error('只能发送文件');
        if (stats.size > MAX_FILE_SIZE) throw new Error('文件超过 10 TB 上限');
        this.emit('start', { id, direction: 'sent', name: path.basename(file), size: stats.size, startedAt: started });
        const source = fs.createReadStream(file);
        let transferred = 0;
        source.on('data', (chunk) => {
          transferred += chunk.length;
          const now = Date.now();
          if (now - lastEmit > 100) {
            lastEmit = now;
            this.emit('progress', {
              id,
              direction: 'sent',
              name: path.basename(file),
              size: stats.size,
              transferred,
              startedAt: started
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
            'X-File-Name': encodeURIComponent(safeFilename(path.basename(file))),
            'X-File-Size': String(stats.size),
            Authorization: `Bearer ${this.config.pairing.code}`,
            'X-Transfer-Id': id
          },
          timeout: 60000
        }, async (response) => {
          try {
            const body = await readResponse(response);
            if (response.statusCode !== 200 || !body.ok) throw new Error(body.error || '发送失败');
            const result = { id, direction: 'sent', name: body.name, size: body.size, savedPath: body.savedPath };
            this.emit('complete', result);
            finish(null, result);
          } catch (error) { fail(error); }
        });
        this.uploads.set(id, request);
        request.on('timeout', () => {
          request.destroy();
          fail(new Error('对方长时间没有响应，传输已中断'));
        });
        request.on('error', fail);
        source.on('error', (error) => {
          request.destroy();
          fail(error);
        });
        source.pipe(request);
      }).catch(fail);
    });
  }

  cancelUpload(id) {
    const request = this.uploads.get(id);
    if (!request) return false;
    request.destroy(new Error('已取消发送'));
    return true;
  }

  async stop() {
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const request of this.uploads.values()) request.destroy();
    this.uploads.clear();
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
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
