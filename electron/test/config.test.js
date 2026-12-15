'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ConfigStore } = require('../main/config');

async function makeTempDir(t) {
  const dir = path.join(__dirname, '..', '.test-tmp', `config-${process.pid}-${crypto.randomUUID()}`);
  await fsp.mkdir(dir, { recursive: true });
  t.after(async () => {
    await fsp.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test('ConfigStore persists generated peerId and pairingCode on first launch', async (t) => {
  const dir = await makeTempDir(t);
  const receiveDir = path.join(dir, 'received');
  const store1 = new ConfigStore(dir);
  assert.ok(fs.existsSync(path.join(dir, 'config.json')));
  const firstPeerId = store1.config.peerId;
  const firstCode = store1.config.pairingCode;

  store1.update({ receiveDir });
  const store2 = new ConfigStore(dir);
  assert.equal(store2.config.peerId, firstPeerId);
  assert.equal(store2.config.pairingCode, firstCode);
  assert.equal(store2.config.receiveDir, receiveDir);
});

test('ConfigStore backs up non-object JSON and repairs corrupted fields', async (t) => {
  const dir = await makeTempDir(t);
  await fsp.writeFile(path.join(dir, 'config.json'), 'null', 'utf8');
  const store = new ConfigStore(dir);
  assert.match(store.config.pairingCode, /^[A-F0-9]{20}$/);
  const files = await fsp.readdir(dir);
  assert.ok(files.some((name) => name.startsWith('config.json.broken-')));

  await fsp.writeFile(path.join(dir, 'config.json'), JSON.stringify({
    peerId: '',
    pairingCode: 'invalid',
    httpPort: 999999,
    sshHosts: 'not-an-array'
  }), 'utf8');
  const repaired = new ConfigStore(dir);
  assert.ok(repaired.config.peerId.length > 0);
  assert.match(repaired.config.pairingCode, /^[A-F0-9]{20}$/);
  assert.equal(repaired.config.httpPort, 47822);
  assert.deepEqual(repaired.config.sshHosts, []);
});
