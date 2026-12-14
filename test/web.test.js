'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { WebMonitorServer, publicState } = require('../main/web-server');
const { APP_ENTRIES, copyProductionDependencies } = require('../scripts/package-mac');
const pkg = require('../package.json');

test('mac packaging copies every top-level entry in build.files', () => {
  const tops = new Set(pkg.build.files.map((entry) => entry.split('/')[0]));
  for (const top of tops) {
    assert.ok(APP_ENTRIES.includes(top), `mac 打包缺少 ${top}`);
  }
});

test('mac packaging copies production node modules', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dfd-deps-'));
  try {
    const count = await copyProductionDependencies(dir);
    assert.ok(count >= 1);
    await fs.access(path.join(dir, 'node_modules', 'nodemailer', 'package.json'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('publicState hides SSH credentials and key paths', () => {
  const state = publicState({
    appVersion: '9.9.9',
    sshAvailable: true,
    sshRefreshSeconds: 5,
    sshHosts: [{
      id: 'h1',
      name: 'Box',
      host: '10.0.0.5',
      port: 22,
      username: 'root',
      jump: 'me@bastion',
      authType: 'key',
      keyPath: '/home/me/.ssh/id_ed25519',
      gpuUserPattern: '^/home/([^/]+)/',
      status: 'online',
      error: '',
      connectedAt: 1,
      metrics: { cpuPercent: 10 }
    }],
    sshForwards: [{
      id: 'f1',
      hostId: 'h1',
      name: 'web',
      direction: 'local',
      bindHost: '127.0.0.1',
      bindPort: 8080,
      targetHost: '127.0.0.1',
      targetPort: 80,
      status: 'running',
      error: '',
      createdAt: 1
    }]
  });
  assert.equal(state.hosts.length, 1);
  assert.equal(state.hosts[0].name, 'Box');
  assert.equal(state.hosts[0].username, undefined);
  assert.equal(state.hosts[0].jump, undefined);
  assert.equal(state.hosts[0].keyPath, undefined);
  assert.equal(state.hosts[0].gpuUserPattern, undefined);
  assert.equal(state.forwards[0].name, 'web');
  assert.equal(state.forwards[0].createdAt, undefined);
});

test('WebMonitorServer serves state, statics and rejects writes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dfd-web-'));
  await fs.writeFile(path.join(dir, 'index.html'), '<title>DeskFlow Web</title>');
  const server = new WebMonitorServer({
    port: 0,
    staticDir: dir,
    getState: () => ({
      appVersion: '1.0.0',
      sshAvailable: true,
      sshRefreshSeconds: 3,
      sshHosts: [{ id: 'h1', name: 'Box', host: '10.0.0.5', port: 22, username: 'root', keyPath: '/secret', status: 'online', metrics: null }],
      sshForwards: []
    }),
    getMemory: async () => ({ source: 'edac', dimms: [], controllers: [] }),
    getCpu: async () => ({ cpus: [], topProcesses: [] }),
    getHistory: async (hostId, hours) => ({ hours, buckets: [{ t: Date.now(), cpu: 10 }] })
  });
  const { port } = await server.start();
  try {
    const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
    assert.equal(state.hosts[0].name, 'Box');
    assert.equal(state.hosts[0].keyPath, undefined);
    const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.ok(page.includes('DeskFlow Web'));
    const memory = await (await fetch(`http://127.0.0.1:${port}/api/memory?hostId=h1`)).json();
    assert.equal(memory.source, 'edac');
    const history = await (await fetch(`http://127.0.0.1:${port}/api/history?hostId=h1&hours=6`)).json();
    assert.equal(history.hours, 6);
    assert.equal(history.buckets.length, 1);
    const missing = await fetch(`http://127.0.0.1:${port}/api/memory`);
    assert.equal(missing.status, 500);
    const write = await fetch(`http://127.0.0.1:${port}/api/state`, { method: 'POST' });
    assert.equal(write.status, 405);
    const traversal = await fetch(`http://127.0.0.1:${port}/..%2f..%2fpackage.json`);
    assert.ok([403, 404].includes(traversal.status));
  } finally {
    server.stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
