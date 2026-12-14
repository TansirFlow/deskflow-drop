'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {
  Updater,
  parseVersion,
  compareVersions,
  isNewer,
  pickAsset,
  parseChecksums,
  normalizeProxy,
  buildWindowsInstallScript
} = require('../main/updater');

const runtimeRoot = path.join(__dirname, '..', '.runtime');
fsSync.mkdirSync(runtimeRoot, { recursive: true });

const PAYLOAD = 'fake-installer-bytes';
const ASSET_NAME = 'DeskFlow-Drop-1.3.0-arm64.dmg';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

const ASSETS = [
  { name: ASSET_NAME, size: PAYLOAD.length },
  { name: 'DeskFlow-Drop-Setup-1.3.0-x64.exe', size: 2048 },
  { name: 'DeskFlow-Drop-Setup-1.3.0-arm64.exe', size: 2048 },
  { name: 'DeskFlow-Drop-1.3.0-x86_64.AppImage', size: 4096 },
  { name: 'SHA256SUMS-1.3.0.txt', size: 300 }
];

function releaseJson() {
  return JSON.stringify({
    tag_name: 'v1.3.0',
    body: 'Release notes',
    html_url: 'https://github.com/TansirFlow/deskflow-drop/releases/tag/v1.3.0',
    draft: false,
    assets: ASSETS
  });
}

function makeStubs(checksum = sha256(PAYLOAD)) {
  const downloads = [];
  return {
    downloads,
    requestText: async (url) => {
      if (url.endsWith('/releases/latest')) return releaseJson();
      if (url.includes('SHA256SUMS')) return `${checksum}  ${ASSET_NAME}\n`;
      throw new Error(`unexpected url ${url}`);
    },
    downloadFile: async (url, dest, onProgress) => {
      downloads.push(url);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, PAYLOAD);
      onProgress?.(PAYLOAD.length, PAYLOAD.length);
    }
  };
}

async function withUpdater(options, run) {
  const dir = await fs.mkdtemp(path.join(runtimeRoot, 'updater-test-'));
  try {
    const updater = new Updater({
      currentVersion: '1.2.0',
      platform: 'darwin',
      arch: 'arm64',
      downloadDir: dir,
      ...options
    });
    return await run(updater, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('version comparison handles tags and pre-release suffixes', () => {
  assert.deepEqual(parseVersion('v2.0.1-beta.2'), [2, 0, 1]);
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareVersions('v1.2.0', '1.2.0'), 0);
  assert.equal(isNewer('1.3', '1.2.9'), true);
  assert.equal(isNewer('1.2.0', '1.2.0'), false);
});

test('pickAsset chooses the matching installer for each platform', () => {
  assert.equal(pickAsset('darwin', 'arm64', ASSETS).name, ASSET_NAME);
  assert.equal(pickAsset('win32', 'x64', ASSETS).name, 'DeskFlow-Drop-Setup-1.3.0-x64.exe');
  assert.equal(pickAsset('win32', 'arm64', ASSETS).name, 'DeskFlow-Drop-Setup-1.3.0-arm64.exe');
  assert.equal(pickAsset('linux', 'x64', ASSETS).name, 'DeskFlow-Drop-1.3.0-x86_64.AppImage');
  assert.equal(pickAsset('darwin', 'x64', ASSETS), null);
});

test('parseChecksums reads sha256sums lines', () => {
  const hash = 'a'.repeat(64);
  const map = parseChecksums(`${hash}  DeskFlow-Drop-Setup-1.3.0-x64.exe\n${'b'.repeat(64)} *${ASSET_NAME}\n`);
  assert.equal(map.get('DeskFlow-Drop-Setup-1.3.0-x64.exe'), hash);
  assert.equal(map.get(ASSET_NAME), 'b'.repeat(64));
  assert.equal(map.size, 2);
});

test('normalizeProxy maps modes and validates proxy URLs', () => {
  assert.deepEqual(normalizeProxy(''), { mode: 'system' });
  assert.deepEqual(normalizeProxy('system'), { mode: 'system' });
  assert.deepEqual(normalizeProxy('direct'), { mode: 'direct' });
  assert.deepEqual(normalizeProxy('http://127.0.0.1:10808'), {
    proxyRules: 'http://127.0.0.1:10808',
    proxyBypassRules: '<local>'
  });
  assert.deepEqual(normalizeProxy('socks5h://127.0.0.1:1080'), {
    proxyRules: 'socks5://127.0.0.1:1080',
    proxyBypassRules: '<local>'
  });
  assert.deepEqual(normalizeProxy('http://127.0.0.1:10808/'), {
    proxyRules: 'http://127.0.0.1:10808',
    proxyBypassRules: '<local>'
  });
  assert.throws(() => normalizeProxy('127.0.0.1:10808'), /代理格式/);
  assert.throws(() => normalizeProxy('http://host'), /代理格式/);
  assert.throws(() => normalizeProxy('http://host:99999'), /代理端口/);
});

test('buildWindowsInstallScript waits on pid and start time, then runs the installer silently', () => {
  const script = buildWindowsInstallScript(4321, 'C:\\Users\\a\\AppData\\Roaming\\DeskFlow Drop\\updates\\DeskFlow-Drop-Setup-1.4.2-x64.exe');
  assert.ok(script.includes('$processId = 4321'));
  assert.ok(script.includes('$p.StartTime -ne $start'));
  assert.ok(script.includes("Start-Process -FilePath 'C:\\Users\\a\\AppData\\Roaming\\DeskFlow Drop\\updates\\DeskFlow-Drop-Setup-1.4.2-x64.exe' -ArgumentList '/S'"));
  const quoted = buildWindowsInstallScript(7, "C:\\it's\\setup.exe");
  assert.ok(quoted.includes("C:\\it''s\\setup.exe"));
  assert.throws(() => buildWindowsInstallScript('abc', 'C:\\setup.exe'), /无效/);
});

test('updater downloads and verifies a newer release', async () => {
  const stubs = makeStubs();
  await withUpdater(stubs, async (updater, dir) => {
    const state = await updater.check();
    assert.equal(state.status, 'ready');
    assert.equal(state.version, '1.3.0');
    assert.equal(state.verified, true);
    assert.equal(state.progress, 100);
    assert.equal(state.filePath, path.join(dir, ASSET_NAME));
    assert.equal(await fs.readFile(state.filePath, 'utf8'), PAYLOAD);
    assert.equal(stubs.downloads.length, 1);
    assert.ok(stubs.downloads[0].endsWith(encodeURIComponent(ASSET_NAME)));
  });
});

test('updater rejects an installer whose checksum does not match', async () => {
  await withUpdater(makeStubs('c'.repeat(64)), async (updater, dir) => {
    const state = await updater.check();
    assert.equal(state.status, 'error');
    assert.match(state.error, /校验失败/);
    assert.equal(fsSync.existsSync(path.join(dir, ASSET_NAME)), false);
  });
});

test('updater reports up-to-date when the release is not newer', async () => {
  const stubs = makeStubs();
  await withUpdater({ ...stubs, currentVersion: '1.3.0' }, async (updater) => {
    const state = await updater.check();
    assert.equal(state.status, 'up-to-date');
    assert.equal(state.version, '1.3.0');
  });
});

test('updater reports a missing installer instead of downloading', async () => {
  const stubs = makeStubs();
  await withUpdater({ ...stubs, arch: 'x64' }, async (updater) => {
    const state = await updater.check();
    assert.equal(state.status, 'error');
    assert.match(state.error, /没有适用于本机的安装包/);
    assert.equal(stubs.downloads.length, 0);
  });
});

test('updater emits progress before reaching ready', async () => {
  const events = [];
  await withUpdater(makeStubs(), async (updater) => {
    updater.on('update', (state) => events.push(state.status));
    const state = await updater.check();
    assert.equal(state.status, 'ready');
    assert.ok(events.includes('checking'));
    assert.ok(events.includes('available'));
    assert.ok(events.includes('downloading'));
    assert.ok(events.includes('ready'));
  });
});

test('updater ignores prerelease releases and cleans stale .part files', async () => {
  const stubs = makeStubs();
  await withUpdater({
    ...stubs,
    requestText: async () => JSON.stringify({
      tag_name: 'v2.0.0-beta.1',
      prerelease: true,
      draft: false,
      assets: ASSETS
    })
  }, async (updater) => {
    const state = await updater.check();
    assert.equal(state.status, 'up-to-date');
  });

  await withUpdater(stubs, async (updater, dir) => {
    await fs.writeFile(path.join(dir, 'stale.dmg.part'), 'junk');
    await fs.writeFile(path.join(dir, ASSET_NAME), '');
    const state = await updater.check();
    assert.equal(state.status, 'ready');
    assert.equal(fsSync.existsSync(path.join(dir, 'stale.dmg.part')), false);
    assert.equal(await fs.readFile(state.filePath, 'utf8'), PAYLOAD);
  });
});
