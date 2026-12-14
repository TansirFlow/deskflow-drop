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

test('rememberPeer refreshes lastSeen and suppresses redundant peer events', async (t) => {
  const root = await makeRoot(t);
  const store = fakeStore(root, 'observer');
  networkA = new NetworkService(store, { httpPort: 0, udpPort: 0, advertise: false });

  let emits = 0;
  networkA.on('peers', () => { emits += 1; });

  const packet = { peerId: 'peer-1', name: 'Office Mac', platform: 'darwin', httpPort: 47822 };
  networkA.rememberPeer(packet, '192.168.1.10');
  assert.equal(emits, 1);

  const stored = networkA.peers.get('peer-1');
  stored.lastSeen = Date.now() - 20000;
  networkA.rememberPeer(packet, '192.168.1.10');
  assert.equal(emits, 1, 'unchanged peer info must not emit redundant events');
  assert.ok(Date.now() - networkA.peers.get('peer-1').lastSeen < 1000, 'lastSeen must be refreshed');

  networkA.prunePeers();
  assert.equal(networkA.peerList.length, 1, 'refreshed peer must not be pruned');

  networkA.rememberPeer({ ...packet, name: 'Renamed Mac' }, '192.168.1.10');
  assert.equal(emits, 2, 'changed peer info must emit peers update');
});

test('concurrent uploads with identical names and long CJK filenames succeed cleanly without requestTimeout', async (t) => {
  const root = await makeRoot(t);
  const storeA = fakeStore(root, 'sender');
  const storeB = fakeStore(root, 'receiver');
  await fs.mkdir(storeA.config.receiveDir, { recursive: true });
  await fs.mkdir(storeB.config.receiveDir, { recursive: true });
  networkA = new NetworkService(storeA, { httpPort: 0, udpPort: 0, advertise: false });
  networkB = new NetworkService(storeB, { httpPort: 0, udpPort: 0, advertise: false });
  await Promise.all([networkA.start(), networkB.start()]);

  assert.equal(networkB.server.requestTimeout, 0, 'server.requestTimeout must be disabled for large transfers');

  await networkA.connect({ host: '127.0.0.1', port: networkB.info.httpPort }, storeB.config.pairingCode);

  const sameFile = path.join(root, 'concurrent.bin');
  const data = crypto.randomBytes(64 * 1024);
  await fs.writeFile(sameFile, data);

  const results = await Promise.all([
    networkA.sendOne(storeA.config.pairing, sameFile),
    networkA.sendOne(storeA.config.pairing, sameFile),
    networkA.sendOne(storeA.config.pairing, sameFile)
  ]);
  const names = results.map((item) => path.basename(item.savedPath)).sort();
  assert.deepEqual(names, ['concurrent (1).bin', 'concurrent (2).bin', 'concurrent.bin']);

  // Long CJK filename exceeding 255 UTF-8 bytes before truncation
  const longSource = path.join(root, `${'报'.repeat(80)}.txt`);
  await fs.writeFile(longSource, 'hello long cjk');
  const longResult = await networkA.sendOne(storeA.config.pairing, longSource);
  assert.equal(await fs.readFile(longResult.savedPath, 'utf8'), 'hello long cjk');
  assert.ok(Buffer.byteLength(path.basename(longResult.savedPath), 'utf8') <= 180);

  // Unpaired send fails cleanly without throwing TypeError
  storeA.config.pairing = null;
  await assert.rejects(() => networkA.sendOne({ host: '127.0.0.1', port: networkB.info.httpPort }, sameFile), /未配对/);
});

test('cancelling an active upload or download cleans up temporary part files', async (t) => {
  const root = await makeRoot(t);
  const storeA = fakeStore(root, 'sender-cancel');
  const storeB = fakeStore(root, 'receiver-cancel');
  await fs.mkdir(storeA.config.receiveDir, { recursive: true });
  await fs.mkdir(storeB.config.receiveDir, { recursive: true });
  networkA = new NetworkService(storeA, { httpPort: 0, udpPort: 0, advertise: false });
  networkB = new NetworkService(storeB, { httpPort: 0, udpPort: 0, advertise: false });
  await Promise.all([networkA.start(), networkB.start()]);
  await networkA.connect({ host: '127.0.0.1', port: networkB.info.httpPort }, storeB.config.pairingCode);

  const bigFile = path.join(root, 'large.bin');
  await fs.writeFile(bigFile, crypto.randomBytes(4 * 1024 * 1024));

  const uploadPromise = networkA.sendOne(storeA.config.pairing, bigFile, { id: 'cancel-me' });
  networkA.once('start', (item) => {
    if (item.id === 'cancel-me') networkA.cancelUpload('cancel-me');
  });
  await assert.rejects(() => uploadPromise, /已取消发送/);
  await new Promise((resolve) => setTimeout(resolve, 60));
  const leftovers = (await fs.readdir(storeB.config.receiveDir)).filter((name) => name.endsWith('.part'));
  assert.deepEqual(leftovers, []);

  // Receiver generates its own transferId (no loopback collision) and cancelDownload cleans up cleanly
  let receivedId = '';
  let receiveError = '';
  networkB.once('start', (item) => {
    receivedId = item.id;
    assert.notEqual(receivedId, 'sender-loopback-id');
    networkB.cancelDownload(receivedId);
  });
  networkB.once('failed', (item) => {
    if (item.id === receivedId) receiveError = item.error;
  });
  await assert.rejects(() => networkA.sendOne(storeA.config.pairing, bigFile, { id: 'sender-loopback-id' }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(receiveError, '已取消接收');
  const leftovers2 = (await fs.readdir(storeB.config.receiveDir)).filter((name) => name.endsWith('.part'));
  assert.deepEqual(leftovers2, []);
});

test('the receiver records the initiator and can transfer back', async (t) => {
  const root = await makeRoot(t);
  const storeA = fakeStore(root, 'initiator');
  const storeB = fakeStore(root, 'receiver');
  await fs.mkdir(storeA.config.receiveDir, { recursive: true });
  await fs.mkdir(storeB.config.receiveDir, { recursive: true });
  networkA = new NetworkService(storeA, { httpPort: 0, udpPort: 0, advertise: false });
  networkB = new NetworkService(storeB, { httpPort: 0, udpPort: 0, advertise: false });
  await Promise.all([networkA.start(), networkB.start()]);

  // A legacy verify without peer headers must not create a pairing on the receiver.
  await new Promise((resolve, reject) => {
    const request = http.get({
      hostname: '127.0.0.1',
      port: networkB.info.httpPort,
      path: '/api/verify',
      headers: { Authorization: `Bearer ${storeB.config.pairingCode}` }
    }, (response) => {
      response.resume();
      response.on('end', resolve);
    });
    request.on('error', reject);
  });
  assert.ok(!storeB.config.pairing);

  const paired = [];
  networkB.on('paired', (peer) => paired.push(peer));
  await networkA.connect({ host: '127.0.0.1', port: networkB.info.httpPort }, storeB.config.pairingCode);
  assert.equal(paired.length, 1);

  const pairingB = storeB.config.pairing;
  assert.equal(pairingB.peerId, storeA.config.peerId);
  assert.equal(pairingB.code, storeA.config.pairingCode);
  assert.equal(pairingB.host, '127.0.0.1');
  assert.equal(pairingB.port, networkA.info.httpPort);

  const file = path.join(root, 'reply.txt');
  await fs.writeFile(file, 'hello back');
  const [result] = await networkB.sendFiles(pairingB, [file]);
  assert.equal(await fs.readFile(result.savedPath, 'utf8'), 'hello back');
  assert.equal(path.dirname(result.savedPath), storeA.config.receiveDir);
});
