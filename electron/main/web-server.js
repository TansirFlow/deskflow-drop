'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_WEB_PORT = 18765;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function lanUrls(port) {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

function publicState(state) {
  return {
    appVersion: state.appVersion,
    sshAvailable: state.sshAvailable,
    sshRefreshSeconds: state.sshRefreshSeconds,
    tempTheme: state.tempTheme || null,
    hosts: (state.sshHosts || []).map((host) => ({
      id: host.id,
      name: host.name,
      host: host.host,
      port: host.port,
      status: host.status,
      error: host.error,
      connectedAt: host.connectedAt,
      metrics: host.metrics
    })),
    forwards: (state.sshForwards || []).map((rule) => ({
      id: rule.id,
      hostId: rule.hostId,
      name: rule.name,
      direction: rule.direction,
      bindHost: rule.bindHost,
      bindPort: rule.bindPort,
      targetHost: rule.targetHost,
      targetPort: rule.targetPort,
      status: rule.status,
      error: rule.error
    }))
  };
}

class WebMonitorServer {
  constructor(options = {}) {
    this.port = Number.isInteger(options.port) ? options.port : DEFAULT_WEB_PORT;
    this.staticDir = options.staticDir;
    this.getState = options.getState;
    this.getMemory = options.getMemory;
    this.getCpu = options.getCpu;
    this.getHistory = options.getHistory;
    this.server = null;
    this.error = '';
  }

  get running() {
    return Boolean(this.server);
  }

  get urls() {
    return lanUrls(this.port);
  }

  start() {
    if (this.server) return Promise.resolve({ port: this.port, urls: this.urls });
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handle(req, res).catch((error) => {
          this.sendJson(res, 500, { error: error.message || '请求失败' });
        });
      });
      server.once('error', (error) => {
        this.server = null;
        this.error = error.code === 'EADDRINUSE' ? `端口 ${this.port} 已被占用` : error.message;
        reject(new Error(this.error));
      });
      server.listen(this.port, '0.0.0.0', () => {
        this.port = server.address().port;
        this.server = server;
        this.error = '';
        resolve({ port: this.port, urls: this.urls });
      });
    });
  }

  stop() {
    if (!this.server) return;
    this.server.close();
    this.server = null;
  }

  async handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      this.sendJson(res, 405, { error: '只支持只读访问' });
      return;
    }
    try {
      if (url.pathname === '/api/state') {
        this.sendJson(res, 200, publicState(this.getState()));
      } else if (url.pathname === '/api/memory') {
        this.sendJson(res, 200, await this.getMemory(this.hostId(url)));
      } else if (url.pathname === '/api/cpu') {
        this.sendJson(res, 200, await this.getCpu(this.hostId(url)));
      } else if (url.pathname === '/api/history') {
        const hostId = this.hostId(url);
        const hours = Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 24));
        this.sendJson(res, 200, await this.getHistory(hostId, hours));
      } else if (url.pathname.startsWith('/api/')) {
        this.sendJson(res, 404, { error: '接口不存在' });
      } else {
        this.serveStatic(url.pathname, res);
      }
    } catch (error) {
      this.sendJson(res, 500, { error: error.message || '请求失败' });
    }
  }

  hostId(url) {
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    if (!hostId) throw new Error('缺少 hostId');
    return hostId;
  }

  serveStatic(rawPath, res) {
    const pathname = rawPath === '/' ? '/index.html' : rawPath;
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      this.sendJson(res, 400, { error: '路径无效' });
      return;
    }
    const target = path.normalize(path.join(this.staticDir, decoded));
    if (!target.startsWith(`${this.staticDir}${path.sep}`)) {
      this.sendJson(res, 403, { error: '禁止访问' });
      return;
    }
    fs.readFile(target, (error, data) => {
      if (error) {
        this.sendJson(res, 404, { error: '页面不存在' });
        return;
      }
      const type = MIME_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  sendJson(res, status, body) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
  }
}

module.exports = { DEFAULT_WEB_PORT, WebMonitorServer, lanUrls, publicState };
