'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { NetworkService } = require('../main/network');

function fakeConfig(root, name) {
  return {
    peerId: crypto.randomUUID(),
    name,
    platform: 'darwin',
    pairingCode: 'ABCDEF0123456789ABCD',
    receiveDir: path.join(root, name, 'received'),
    httpPort: 0,
    udpPort: 0,
    publicInfo: null,
    update(patch) { Object.assign(this, patch); }
  };
}

function prepareConfig(config) {
  Object.defineProperty(config, 'publicInfo', {
    get() {
      return {
        app: 'deskflow-drop',
        protocol: 1,
        peerId: this.peerId,
        name: this.name,
        platform: this.platform,
        httpPort: this.httpPort
      };
    }
  });
  return config;
}

function fakeStore(root, name) {
  const config = prepareConfig(fakeConfig(root, name));
  delete config.publicInfo;
  return {
    config,
    update(patch) { Object.assign(config, patch); return config; },
    get publicInfo() {
      return {
        app: 'deskflow-drop',
        protocol: 1,
        peerId: config.peerId,
        name: config.name,
        platform: config.platform,
        httpPort: config.httpPort
      };
    }
  };
}

async function makeRoot(t) {
  const root = path.join(__dirname, '..', '.test-tmp', `network-${process.pid}-${crypto.randomUUID()}`);
  await fs.mkdir(root, { recursive: true });
  t.after(async () => {
    await networkA?.stop();
    await networkB?.stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

let networkA;
let networkB;

test('two peers verify a pairing code and transfer Unicode files with deduplication', async (t) => {
  const root = await makeRoot(t);
  const storeA = fakeStore(root, 'mac');
  const storeB = fakeStore(root, 'windows');
  const configA = storeA.config;
  const configB = storeB.config;
  await fs.mkdir(configA.receiveDir, { recursive: true });
  await fs.mkdir(configB.receiveDir, { recursive: true });
  networkA = new NetworkService(storeA, { httpPort: 0, udpPort: 0, advertise: false });
  networkB = new NetworkService(storeB, { httpPort: 0, udpPort: 0, advertise: false });
  await Promise.all([networkA.start(), networkB.start()]);

  const peerB = { host: '127.0.0.1', port: networkB.info.httpPort };
  await assert.rejects(() => networkA.connect(peerB, '00000000000000000000'), /配对码不正确/);
  await networkA.connect(peerB, configB.pairingCode);
  assert.equal(storeA.config.pairing.peerId, configB.peerId);

  const source = path.join(root, '季度报告 + café.bin');
  const contents = crypto.randomBytes(1024 * 1024 + 137);
  await fs.writeFile(source, contents);
  const progress = [];
  networkA.on('progress', (item) => progress.push(item));
  const [result] = await networkA.sendFiles(networkA.config.pairing, [source]);
  assert.equal(result.size, contents.length);
  assert.deepEqual(await fs.readFile(result.savedPath), contents);
  assert.equal(path.basename(result.savedPath), path.basename(source));
  assert.ok(progress.some((item) => item.direction === 'sent' && item.transferred > 0));

  const [duplicate] = await networkA.sendFiles(networkA.config.pairing, [source]);
  assert.equal(path.basename(duplicate.savedPath), '季度报告 + café (1).bin');
  assert.deepEqual(await fs.readFile(duplicate.savedPath), contents);
  assert.deepEqual((await fs.readdir(configB.receiveDir)).filter((name) => name.endsWith('.part')), []);
});

test('upload endpoint rejects requests without the pairing token', async (t) => {
  const root = await makeRoot(t);
  const config = prepareConfig(fakeConfig(root, 'receiver'));
  await fs.mkdir(config.receiveDir, { recursive: true });
  networkA = new NetworkService(config, { httpPort: 0, udpPort: 0, advertise: false });
  await networkA.start();
  const status = await new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1',
      port: networkA.info.httpPort,
      path: '/api/upload',
      method: 'POST',
      headers: { 'Content-Length': 0 }
    }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(status, 401);
  assert.deepEqual(await fs.readdir(config.receiveDir), []);
});
