'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  validateHostInput,
  validateForwardInput,
  buildMonitorArgs,
  buildMonitorScript,
  buildMemoryArgs,
  buildDetailMonitorArgs,
  buildDetailSnapshotArgs,
  buildForwardArgs,
  parseStat,
  parseGpu,
  parseMemoryDetails,
  parseMetricsBlock,
  parseJumpSpec,
  sshKnownHostKeys,
  extractHostKeyError,
  buildProxyCommand
} = require('../main/ssh-metrics');
const { SshManager } = require('../main/ssh');

const KEY_FILE = path.join(__dirname, 'ssh.test.js');

test('parseStat totals the first eight cpu fields', () => {
  assert.deepEqual(parseStat('cpu  100 20 30 800 40 5 5 0 99 0'), { total: 1000, idle: 840 });
  assert.equal(parseStat('garbage'), null);
});

test('parseMetricsBlock computes CPU delta, memory usage and GPU details', () => {
  const first = parseMetricsBlock([
    'DFD_BEGIN 1700000000',
    'DFD_SYS Linux|lab-box|16',
    'DFD_CPU cpu  100 0 100 800 0 0 0 0',
    'DFD_CPUS cpu0 100 0 0 100 0 0 0 0',
    'DFD_CPUS cpu1 10 0 0 90 0 0 0 0',
    'DFD_CPUTOP 0|0|0',
    'DFD_CPUTOP 1|0|1',
    'DFD_MEM MemTotal:       1000 kB',
    'DFD_MEM MemAvailable:    250 kB',
    'DFD_LOAD 1.00 0.50 0.25 2/100 123',
    'DFD_UPTIME 3600.50',
    'DFD_TEMP acpitz|42000',
    'DFD_TEMP x86_pkg_temp|61000',
    'DFD_TEMP bogus|n/a',
    'DFD_DISK /dev/sda1\text4\t1000000\t450000\t550000\t45%\t/',
    'DFD_DISK tmpfs\ttmpfs\t1000\t10\t990\t1%\t/run',
    'DFD_DISK /dev/sdb1\txfs\t2000000\t1600000\t400000\t80%\t/data',
    'DFD_DISK /dev/sdb1\txfs\t2000000\t1600000\t400000\t80%\t/data/very/long/bind/path',
    'DFD_GPU 0, GPU-abc-123, 60, 1000, 24000, 55, 150.5, 350, NVIDIA GeForce RTX 3090',
    'DFD_PROC 4242\tGPU-abc-123\t1000\tpython train.py\troot\t/home/alice/robot\tpython train.py --gpu 0',
    'DFD_PS 4242 root 85.5 12.5 python train.py --gpu 0',
    'DFD_PS 1111 alice 12.3 1.2 /usr/bin/code --new-window',
    'DFD_END'
  ], null);
  assert.equal(first.metrics.cpuPercent, null);
  assert.equal(first.metrics.cores, 16);
  assert.equal(first.metrics.cpuTemperatureC, 61);
  assert.equal(first.metrics.disks.length, 2);
  assert.equal(first.metrics.disks[0].mount, '/');
  assert.equal(first.metrics.disks[0].percent, 45);
  assert.equal(first.metrics.disks[1].mount, '/data');
  assert.equal(first.metrics.disks[1].usedBytes, 1600000 * 1024);
  assert.equal(first.metrics.memory.percent, 75);
  assert.equal(first.metrics.memory.usedBytes, 750 * 1024);
  assert.deepEqual(first.metrics.load, [1, 0.5, 0.25]);
  assert.equal(first.metrics.gpus[0].name, 'NVIDIA GeForce RTX 3090');
  assert.equal(first.metrics.gpus[0].uuid, 'GPU-abc-123');
  assert.equal(first.metrics.gpus[0].memoryTotalBytes, 24000 * 1024 ** 2);
  assert.equal(first.metrics.gpus[0].powerDrawW, 150.5);
  assert.equal(first.metrics.gpus[0].powerLimitW, 350);
  assert.equal(first.metrics.processes[0].pid, 4242);
  assert.equal(first.metrics.processes[0].user, 'root');
  assert.equal(first.metrics.processes[0].cwd, '/home/alice/robot');
  assert.equal(first.metrics.processes[0].gpuIndex, 0);
  assert.equal(first.metrics.processes[0].memoryBytes, 1000 * 1024 ** 2);
  assert.equal(first.metrics.topProcesses.length, 2);
  assert.equal(first.metrics.topProcesses[0].pid, 4242);
  assert.equal(first.metrics.topProcesses[0].user, 'root');
  assert.equal(first.metrics.topProcesses[0].cpuPercent, 85.5);
  assert.equal(first.metrics.topProcesses[0].memPercent, 12.5);
  assert.equal(first.metrics.topProcesses[0].cmd, 'python train.py --gpu 0');
  assert.equal(first.metrics.topProcesses[1].user, 'alice');
  assert.equal(first.metrics.supported, true);

  const second = parseMetricsBlock([
    'DFD_BEGIN 1700000003',
    'DFD_CPU cpu 200 0 200 1600 0 0 0 0',
    'DFD_CPUS cpu0 200 0 0 200 0 0 0 0',
    'DFD_CPUS cpu1 20 0 0 180 0 0 0 0',
    'DFD_CPUTOP 0|0|0',
    'DFD_CPUTOP 1|0|1'
  ], first.cpu);
  assert.ok(Math.abs(second.metrics.cpuPercent - 20) < 1e-9);
  assert.equal(first.metrics.cpus[0].percent, null);
  assert.equal(second.metrics.cpus.length, 2);
  assert.equal(second.metrics.cpus[0].index, 0);
  assert.ok(Math.abs(second.metrics.cpus[0].percent - 50) < 1e-9);
  assert.equal(second.metrics.cpus[0].package, 0);
  assert.equal(second.metrics.cpus[0].coreId, 0);
  assert.ok(Math.abs(second.metrics.cpus[1].percent - 10) < 1e-9);
  assert.equal(second.metrics.cpus[1].coreId, 1);
  assert.ok(second.cpu.cores, 'core samples must be carried to the next frame');
});

test('parseMetricsBlock marks non-Linux hosts unsupported', () => {
  const block = parseMetricsBlock(['DFD_SYS Darwin|mac|8', 'DFD_END'], null);
  assert.equal(block.metrics.supported, false);
});

test('buildMonitorArgs routes jump hosts through a ProxyCommand', () => {
  const host = validateHostInput({ host: 'target', authType: 'agent', jump: 'me@bastion.example.com:2222' });
  const args = buildMonitorArgs(host, '/tmp/known_hosts');
  assert.ok(!args.includes('-J'), 'jump must not use -J: it would bypass the app known_hosts');
  const proxy = args.find((item) => item.startsWith('ProxyCommand='));
  assert.ok(proxy, 'missing ProxyCommand');
  assert.ok(proxy.includes('UserKnownHostsFile=/tmp/known_hosts'));
  const spaced = buildProxyCommand(host, '/tmp/known hosts');
  assert.ok(spaced.includes('UserKnownHostsFile="/tmp/known hosts"'));
  assert.ok(proxy.includes('StrictHostKeyChecking=accept-new'));
  assert.ok(proxy.includes('HashKnownHosts=no'));
  assert.ok(proxy.includes('BatchMode=yes'));
  assert.ok(proxy.includes('-W "[%h]:%p"'));
  assert.ok(proxy.includes('-l me'));
  assert.ok(proxy.includes('-p 2222'));
  assert.ok(proxy.endsWith('bastion.example.com'));

  const plain = validateHostInput({ host: 'target', authType: 'agent', jump: '' });
  assert.equal(buildMonitorArgs(plain, '/tmp/known_hosts').find((item) => item.startsWith('ProxyCommand=')), undefined);

  const noUser = validateHostInput({ host: 'target', authType: 'agent', jump: 'bastion.local' });
  const noUserProxy = buildMonitorArgs(noUser, '/tmp/kh').find((item) => item.startsWith('ProxyCommand='));
  assert.ok(!noUserProxy.includes('-l'), 'jump without a user must not force -l');

  assert.equal(validateHostInput({ host: 'target', authType: 'agent', jump: '' }).jump, '');
  assert.equal(validateHostInput({ host: 'target', authType: 'agent', jump: '[::1]:22' }).jump, '[::1]:22');
  assert.throws(() => validateHostInput({ host: 'target', authType: 'agent', jump: 'bad host' }), /空格/);
  assert.throws(() => validateHostInput({ host: 'target', authType: 'agent', jump: 'bastion:99999' }), /跳板机端口/);
});

test('validateHostInput accepts key and agent hosts', () => {
  const keyHost = validateHostInput({
    name: '',
    host: '192.168.1.20',
    port: '22',
    username: 'demo',
    authType: 'key',
    keyPath: KEY_FILE
  });
  assert.equal(keyHost.name, 'demo@192.168.1.20');
  assert.equal(keyHost.port, 22);
  assert.equal(keyHost.keyPath, KEY_FILE);

  const agentHost = validateHostInput({
    host: 'lab.example.com',
    authType: 'agent'
  });
  assert.equal(agentHost.authType, 'agent');
  assert.equal(agentHost.name, 'lab.example.com');
});

test('validateHostInput rejects invalid fields and missing keys', () => {
  assert.throws(() => validateHostInput({ host: '-bad', authType: 'agent' }), /不能以 - 开头/);
  assert.throws(() => validateHostInput({ host: 'host', port: 70000, authType: 'agent' }), /1–65535/);
  assert.throws(() => validateHostInput({ host: 'host', authType: 'agent', username: 'bad user' }), /用户名/);
  assert.throws(() => validateHostInput({ host: 'host', authType: 'key', keyPath: '/no/such/key' }), /私钥文件不存在/);
});

test('validateForwardInput normalizes local and remote rules', () => {
  const local = validateForwardInput({
    direction: 'local',
    bindPort: 8888,
    targetHost: '127.0.0.1',
    targetPort: 6006,
    autoStart: 1
  }, 'host-1');
  assert.equal(local.bindHost, '127.0.0.1');
  assert.equal(local.autoStart, true);
  assert.equal(local.name, '本地转发 8888 → 6006');

  const remote = validateForwardInput({
    direction: 'remote',
    bindHost: '0.0.0.0',
    bindPort: 18889,
    targetHost: 'localhost',
    targetPort: 47822
  }, 'host-1');
  assert.equal(remote.direction, 'remote');
  assert.equal(remote.bindHost, '0.0.0.0');
});

test('buildMonitorArgs uses the key only for key auth and quotes known_hosts', () => {
  const host = validateHostInput({ host: 'example.com', username: 'me', authType: 'key', keyPath: KEY_FILE });
  const args = buildMonitorArgs(host, '/tmp/known hosts');
  const joined = args.join(' ');
  assert.ok(args.includes('-i'));
  assert.equal(args[args.indexOf('-i') + 1], KEY_FILE);
  assert.ok(joined.includes('UserKnownHostsFile="/tmp/known hosts"'));
  assert.ok(joined.includes('me@example.com'));

  const agent = validateHostInput({ host: 'example.com', authType: 'agent' });
  assert.ok(!buildMonitorArgs(agent, '/tmp/known_hosts').includes('-i'));
});

test('buildForwardArgs emits -L and -R specifications', () => {
  const host = validateHostInput({ host: 'example.com', authType: 'agent' });
  const local = validateForwardInput({ direction: 'local', bindPort: 8888, targetHost: '127.0.0.1', targetPort: 6006 }, 'h');
  const remote = validateForwardInput({ direction: 'remote', bindPort: 8889, targetHost: '127.0.0.1', targetPort: 47822 }, 'h');
  const localArgs = buildForwardArgs(host, local, '/tmp/known_hosts');
  const remoteArgs = buildForwardArgs(host, remote, '/tmp/known_hosts');
  assert.ok(localArgs.includes('-N'));
  assert.ok(localArgs.includes('-L'));
  assert.ok(localArgs.includes('127.0.0.1:8888:127.0.0.1:6006'));
  assert.ok(remoteArgs.includes('-R'));
  assert.ok(remoteArgs.includes('127.0.0.1:8889:127.0.0.1:47822'));
});

test('parseJumpSpec and sshKnownHostKeys include target and jump entries', () => {
  assert.deepEqual(parseJumpSpec('me@bastion.example.com:2222'), { username: 'me', host: 'bastion.example.com', port: 2222 });
  assert.deepEqual(parseJumpSpec('[::1]:22'), { username: '', host: '::1', port: 22 });
  assert.equal(parseJumpSpec(''), null);

  const host = validateHostInput({ host: 'target.local', port: 2222, authType: 'agent', jump: 'me@bastion.example.com:2222' });
  const keys = sshKnownHostKeys(host);
  for (const key of ['target.local', '[target.local]:2222', 'bastion.example.com', '[bastion.example.com]:2222']) {
    assert.ok(keys.includes(key), `missing key ${key}`);
  }
});

test('extractHostKeyError reports changed fingerprints and the offending entry', () => {
  const knownHosts = [
    'target.local ssh-ed25519 AAAATARGET',
    '[bastion.example.com]:2222 ssh-ed25519 AAAABASTION'
  ].join('\n');
  const stderr = [
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    'The fingerprint for the ED25519 key sent by the remote host is',
    'SHA256:AbCdEf0123456789+/=.',
    'Offending ED25519 key in /tmp/ssh_known_hosts:2',
    'Host key verification failed.'
  ].join('\n');

  const info = extractHostKeyError(stderr, knownHosts);
  assert.equal(info.type, 'hostkey');
  assert.equal(info.changedHost, '[bastion.example.com]:2222');
  assert.deepEqual(info.fingerprints, ['SHA256:AbCdEf0123456789+/=']);
  assert.equal(extractHostKeyError('ssh: connect to host x port 1: Connection refused', knownHosts), null);
});

test('decorateHostKeyInfo tells a jump host change from a target change', () => {
  const manager = new SshManager({ dataDir: '/tmp' }, { knownHostsPath: '/tmp/ssh_known_hosts_test' });
  const host = { host: 'target.local', port: 2222, jump: 'me@bastion.example.com:2222' };
  const jump = manager.decorateHostKeyInfo(host, { type: 'hostkey', changedHost: '[bastion.example.com]:2222' });
  assert.equal(jump.changedRole, 'jump');
  const target = manager.decorateHostKeyInfo(host, { type: 'hostkey', changedHost: 'target.local' });
  assert.equal(target.changedRole, 'target');
  assert.equal(manager.decorateHostKeyInfo(host, null), null);
  const comma = manager.decorateHostKeyInfo(host, { type: 'hostkey', changedHost: 'target.local,10.0.0.5' });
  assert.equal(comma.changedRole, 'target');
});

test('consumeOutput keeps the aggregate CPU line on many-core hosts', () => {
  const manager = new SshManager({ dataDir: '/tmp' }, { knownHostsPath: '/tmp/kh-manycores' });
  manager.emitUpdate = () => {};
  manager.startAutoForwards = () => {};
  const conn = {
    hostId: 'big',
    buffer: '',
    block: [],
    blockOverflow: false,
    lastCpu: null,
    wasOnline: true,
    metrics: null,
    status: 'connecting'
  };
  const frame = (nonIdle, idle) => {
    const lines = [
      'DFD_BEGIN 1',
      'DFD_SYS Linux|big|104',
      `DFD_CPU cpu ${nonIdle} 0 0 ${idle} 0 0 0 0`
    ];
    for (let index = 0; index < 104; index += 1) lines.push(`DFD_CPUS cpu${index} ${nonIdle} 0 0 ${idle} 0 0 0 0`);
    for (let index = 0; index < 104; index += 1) lines.push(`DFD_CPUTOP ${index}|0|${index}`);
    lines.push('DFD_MEM MemTotal: 1000 kB', 'DFD_MEM MemAvailable: 500 kB');
    lines.push('DFD_LOAD 1.00 1.00 1.00 7/100 1', 'DFD_UPTIME 10.0', 'DFD_END');
    return `${lines.join('\n')}\n`;
  };
  manager.consumeOutput(conn, frame(100, 900));
  manager.consumeOutput(conn, frame(200, 1800));
  assert.equal(conn.metrics.cores, 104);
  assert.equal(conn.metrics.cpus.length, 104);
  assert.ok(Math.abs(conn.metrics.cpuPercent - 10) < 1e-9);
});

test('buildForwardArgs brackets IPv6 addresses and parseGpu handles N/A fields', () => {
  const host = validateHostInput({ host: 'example.com', authType: 'agent' });
  const ipv6Rule = validateForwardInput({
    direction: 'local',
    bindHost: '::1',
    bindPort: 8888,
    targetHost: '::1',
    targetPort: 6006
  }, 'h');
  const args = buildForwardArgs(host, ipv6Rule, '/tmp/known_hosts');
  assert.ok(args.includes('[::1]:8888:[::1]:6006'));

  const gpu = parseGpu('0, GPU-xyz, [N/A], 1024, 81920, [Not Supported], NVIDIA A100-SXM4-80GB');
  assert.equal(gpu.index, 0);
  assert.equal(gpu.uuid, 'GPU-xyz');
  assert.equal(gpu.utilization, null);
  assert.equal(gpu.temperature, null);
  assert.equal(gpu.name, 'NVIDIA A100-SXM4-80GB');
  assert.equal(gpu.memoryUsedBytes, 1024 * 1024 ** 2);
  assert.equal(gpu.memoryTotalBytes, 81920 * 1024 ** 2);
  assert.equal(gpu.powerDrawW, null);
  assert.equal(gpu.powerLimitW, null);

  const powered = parseGpu('0, GPU-xyz, 60, 1024, 81920, 55, 150.5, 350, NVIDIA A100-SXM4-80GB');
  assert.equal(powered.powerDrawW, 150.5);
  assert.equal(powered.powerLimitW, 350);
  assert.equal(powered.name, 'NVIDIA A100-SXM4-80GB');
  const missingPower = parseGpu('0, GPU-xyz, 60, 1024, 81920, 55, [N/A], [N/A], NVIDIA A100-SXM4-80GB');
  assert.equal(missingPower.powerDrawW, null);
  assert.equal(missingPower.powerLimitW, null);
  assert.equal(missingPower.name, 'NVIDIA A100-SXM4-80GB');
});

test('SshManager does not retry fatal errors and preserves shared jump host keys on delete', async (t) => {
  const root = path.join(__dirname, '..', '.test-tmp', `ssh-${process.pid}-${crypto.randomUUID()}`);
  await fsp.mkdir(root, { recursive: true });
  t.after(async () => { await fsp.rm(root, { recursive: true, force: true }); });

  const fakeSsh = path.join(root, 'fake-ssh');
  await fsp.writeFile(fakeSsh, [
    '#!/bin/sh',
    'case "$*" in',
    '  *"-V"*) exit 0 ;;',
    '  *badkey.local*)',
    '    echo "@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@" >&2',
    '    echo "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @" >&2',
    '    echo "SHA256:TestKeyFingerprint1234567890." >&2',
    '    echo "Host key verification failed." >&2',
    '    exit 255 ;;',
    '  *denied.local*)',
    '    echo "Permission denied (publickey)." >&2',
    '    exit 255 ;;',
    'esac',
    'exit 0'
  ].join('\n'), { mode: 0o755 });

  const knownHostsPath = path.join(root, 'ssh_known_hosts');
  await fsp.writeFile(knownHostsPath, [
    'target-a.local,10.0.0.1 ssh-ed25519 AAAA1',
    'target-b.local ssh-ed25519 AAAA2',
    '[bastion.local]:2222 ssh-ed25519 AAAABASTION'
  ].join('\n'), 'utf8');

  const config = { sshHosts: [], sshForwards: [] };
  const store = { dataDir: root, config, update(patch) { Object.assign(config, patch); return config; } };
  const manager = new SshManager(store, { sshBinary: fakeSsh, knownHostsPath });
  t.after(() => manager.stopAll());
  await manager.start();
  assert.equal(manager.available, true);

  const badKeyHost = manager.saveHost({ host: 'badkey.local', authType: 'agent' });
  const deniedHost = manager.saveHost({ host: 'denied.local', authType: 'agent' });

  const waitError = (hostId) => new Promise((resolve) => {
    const onUpdate = (payload) => {
      const h = payload.hosts.find((item) => item.id === hostId);
      if (h?.status === 'error') {
        manager.off('update', onUpdate);
        resolve(h);
      }
    };
    manager.on('update', onUpdate);
    manager.connect(hostId);
  });

  const badState = await waitError(badKeyHost.id);
  assert.equal(badState.errorInfo?.type, 'hostkey');
  assert.equal(manager.connections.get(badKeyHost.id).retryTimer, null, 'hostkey error must never auto-retry');

  await waitError(deniedHost.id);
  assert.equal(manager.connections.get(deniedHost.id).retryTimer, null, 'permission denied error must never auto-retry');

  // Test shared jump host key retention on deleteHost
  const hostA = manager.saveHost({ host: 'target-a.local', authType: 'agent', jump: 'bastion.local:2222' });
  manager.saveHost({ host: 'target-b.local', authType: 'agent', jump: 'bastion.local:2222' });
  manager.deleteHost(hostA.id);
  const remainingKnownHosts = fs.readFileSync(knownHostsPath, 'utf8');
  assert.equal(remainingKnownHosts.includes('target-a.local'), false, 'deleted target host entry (comma-separated) should be removed');
  assert.equal(remainingKnownHosts.includes('[bastion.local]:2222'), true, 'shared jump host entry must be preserved');
});

test('validateHostInput carries autoConnect and flagged hosts connect on start', async (t) => {
  const flagged = validateHostInput({ host: 'auto.local', authType: 'agent', autoConnect: true });
  assert.equal(flagged.autoConnect, true);
  assert.equal(validateHostInput({ host: 'plain.local', authType: 'agent' }).autoConnect, false);
  assert.equal(validateHostInput({ host: 're.local', authType: 'agent', gpuUserPattern: '^/home/([^/]+)/' }).gpuUserPattern, '^/home/([^/]+)/');
  assert.throws(() => validateHostInput({ host: 're.local', authType: 'agent', gpuUserPattern: '(' }), /正则无效/);

  const root = path.join(__dirname, '..', '.test-tmp', `ssh-auto-${process.pid}-${crypto.randomUUID()}`);
  await fsp.mkdir(root, { recursive: true });
  t.after(async () => { await fsp.rm(root, { recursive: true, force: true }); });

  const fakeSsh = path.join(root, 'fake-ssh');
  await fsp.writeFile(fakeSsh, [
    '#!/bin/sh',
    'case "$*" in',
    '  *"-V"*) exit 0 ;;',
    'esac',
    'sleep 30'
  ].join('\n'), { mode: 0o755 });

  const now = Date.now();
  const config = {
    sshHosts: [
      { id: 'auto', name: 'auto', host: 'auto.local', port: 22, username: '', jump: '', authType: 'agent', keyPath: '', autoConnect: true, createdAt: now },
      { id: 'manual', name: 'manual', host: 'manual.local', port: 22, username: '', jump: '', authType: 'agent', keyPath: '', autoConnect: false, createdAt: now }
    ],
    sshForwards: []
  };
  const store = { dataDir: root, config, update(patch) { Object.assign(config, patch); return config; } };
  const manager = new SshManager(store, { sshBinary: fakeSsh, knownHostsPath: path.join(root, 'ssh_known_hosts') });
  t.after(() => manager.stopAll());
  await manager.start();
  assert.equal(manager.connections.has('auto'), true);
  assert.equal(manager.connections.has('manual'), false);
});

test('reorderHosts persists the new order and ignores unknown ids', () => {
  const config = {
    sshHosts: ['a', 'b', 'c'].map((id) => ({
      id, name: id.toUpperCase(), host: `${id}.local`, port: 22, username: '', jump: '', authType: 'agent', keyPath: ''
    })),
    sshForwards: []
  };
  const store = { dataDir: '/tmp', config, update(patch) { Object.assign(config, patch); return config; } };
  const manager = new SshManager(store, { knownHostsPath: '/tmp/ssh_known_hosts_reorder' });
  manager.reorderHosts(['c', 'unknown', 'a']);
  assert.deepEqual(config.sshHosts.map((host) => host.id), ['c', 'a', 'b']);
});

test('parseMemoryDetails prefers SMBIOS slots and falls back to EDAC', () => {
  const details = parseMemoryDetails([
    'DFD_MEMINFO',
    'DFD_DMI # dmidecode 3.5',
    'DFD_DMI Getting SMBIOS data from sysfs.',
    'DFD_DMI SMBIOS 3.3.0 present.',
    'DFD_DMI ',
    'DFD_DMI Handle 0x000A, DMI type 17, 92 bytes',
    'DFD_DMI Memory Device',
    'DFD_DMI \tTotal Width: 72 bits',
    'DFD_DMI \tData Width: 64 bits',
    'DFD_DMI \tSize: 32 GB',
    'DFD_DMI \tLocator: CPU0_DIMM_A1',
    'DFD_DMI \tBank Locator: NODE 0',
    'DFD_DMI \tType: DDR4',
    'DFD_DMI \tSpeed: 3200 MT/s',
    'DFD_DMI \tManufacturer: Samsung',
    'DFD_DMI \tPart Number: M393A4K40DB3-CWE',
    'DFD_DMI \tRank: 2',
    'DFD_DMI \tConfigured Memory Speed: 2933 MT/s',
    'DFD_DMI ',
    'DFD_DMI Handle 0x000B, DMI type 17, 92 bytes',
    'DFD_DMI Memory Device',
    'DFD_DMI \tSize: No Module Installed',
    'DFD_DMI \tLocator: CPU0_DIMM_A2',
    'DFD_DMI ',
    'DFD_DMI Handle 0x000C, DMI type 17, 92 bytes',
    'DFD_DMI Memory Device',
    'DFD_DMI \tTotal Width: 64 bits',
    'DFD_DMI \tData Width: 64 bits',
    'DFD_DMI \tSize: 16384 MB',
    'DFD_DMI \tLocator: CPU1_DIMM_A1',
    'DFD_DMI \tType: DDR4',
    'DFD_DMI \tSpeed: Unknown',
    'DFD_DMI \tManufacturer: Unknown',
    'DFD_DMI \tPart Number: Unknown',
    'DFD_DMI ',
    'DFD_DMIEND',
    'DFD_EDACMC mc0\t3\t1',
    'DFD_EDAC mc0\tCPU_SrcID#0_MC#0_Chan#0_DIMM#0\t32768\t0\t0',
    'DFD_MEMEND'
  ]);
  assert.equal(details.source, 'dmi');
  assert.equal(details.dimms.length, 2);
  assert.equal(details.dimms[0].locator, 'CPU0_DIMM_A1');
  assert.equal(details.dimms[0].sizeBytes, 32 * 1024 ** 3);
  assert.equal(details.dimms[0].type, 'DDR4');
  assert.equal(details.dimms[0].speed, '2933 MT/s');
  assert.equal(details.dimms[0].manufacturer, 'Samsung');
  assert.equal(details.dimms[0].partNumber, 'M393A4K40DB3-CWE');
  assert.equal(details.dimms[0].ecc, true);
  assert.equal(details.dimms[1].locator, 'CPU1_DIMM_A1');
  assert.equal(details.dimms[1].sizeBytes, 16384 * 1024 ** 2);
  assert.equal(details.dimms[1].speed, '');
  assert.equal(details.dimms[1].ecc, false);
  assert.deepEqual(details.controllers, [{ controller: 'mc0', correctable: 3, uncorrectable: 1 }]);

  const edacOnly = parseMemoryDetails([
    'DFD_MEMINFO',
    'DFD_DMIEND',
    'DFD_EDACMC mc0\t0\t0',
    'DFD_EDAC mc0\tCPU_SrcID#0_MC#0_Chan#0_DIMM#0\t32768\t0\t0',
    'DFD_EDAC mc0\tCPU_SrcID#0_MC#0_Chan#1_DIMM#0\t32768\t0\t0',
    'DFD_MEMEND'
  ]);
  assert.equal(edacOnly.source, 'edac');
  assert.equal(edacOnly.dimms.length, 2);
  assert.equal(edacOnly.dimms[0].locator, 'CPU_SrcID#0_MC#0_Chan#0_DIMM#0');
  assert.equal(edacOnly.dimms[0].sizeBytes, 32 * 1024 ** 3);
});

test('buildMemoryArgs sends the fixed memory probe script', () => {
  const host = validateHostInput({ host: 'target.local', authType: 'agent' });
  const args = buildMemoryArgs(host, '/tmp/kh');
  assert.ok(args.includes('target.local'));
  assert.ok(args[args.length - 1].includes('DFD_MEMINFO'));
  assert.ok(args[args.length - 1].includes('DFD_EDAC'));
});

test('buildDetailMonitorArgs keeps heavy sampling out of the base monitor', () => {
  const base = buildMonitorScript(3);
  assert.ok(!base.includes('DFD_CPUS'));
  assert.ok(!base.includes('DFD_CPUTOP'));
  assert.ok(!base.includes('DFD_PS'));
  const host = validateHostInput({ host: 'target.local', authType: 'agent' });
  const args = buildDetailMonitorArgs(host, '/tmp/kh', 5);
  const script = args[args.length - 1];
  assert.ok(script.includes('DFD_CPUS'));
  assert.ok(script.includes('DFD_CPUTOP'));
  assert.ok(script.includes('DFD_PS'));
  assert.ok(script.includes('sleep 5'));
});

test('buildDetailSnapshotArgs emits two samples for the web dashboard', () => {
  const host = validateHostInput({ host: 'target.local', authType: 'agent' });
  const args = buildDetailSnapshotArgs(host, '/tmp/kh');
  const script = args[args.length - 1];
  assert.equal((script.match(/DFD_END/g) || []).length, 2);
  assert.ok(script.includes('DFD_CPUS'));
  assert.ok(script.includes('DFD_PS'));
  assert.ok(!script.includes('while :;'));
});

test('normalizeTempTheme clamps thresholds and falls back for invalid colors', () => {
  const { normalizeTempTheme } = require('../main/ssh-metrics');
  const theme = normalizeTempTheme({ warnAt: 70, dangerAt: 60, normal: '#ABCDEF', warn: 'red', danger: '#123456' });
  assert.equal(theme.dangerAt, 60);
  assert.equal(theme.warnAt, 55);
  assert.equal(theme.normal, '#abcdef');
  assert.equal(theme.warn, '#f2994a');
  assert.equal(theme.danger, '#123456');
  assert.deepEqual(normalizeTempTheme(null), {
    warnAt: 65,
    dangerAt: 80,
    normal: '#21a179',
    warn: '#f2994a',
    danger: '#e05a54'
  });
});

test('buildMonitorArgs uses the configured refresh interval', () => {
  const { normalizeRefreshInterval } = require('../main/ssh-metrics');
  const host = validateHostInput({ host: 'target.local', authType: 'agent' });
  const args = buildMonitorArgs(host, '/tmp/kh', 10);
  const script = args[args.length - 1];
  assert.ok(script.includes('sleep 10'));
  assert.ok(!script.includes('sleep 3'));
  assert.equal(normalizeRefreshInterval(0), 1);
  assert.equal(normalizeRefreshInterval(999), 60);
  assert.equal(normalizeRefreshInterval('nope'), 3);
});

test('exportConfig excludes key material and importConfig merges with new ids', () => {
  const config = { sshHosts: [], sshForwards: [] };
  const store = { dataDir: '/tmp', config, update(patch) { Object.assign(config, patch); return config; } };
  const manager = new SshManager(store, { knownHostsPath: '/tmp/kh-export' });
  const agentHost = manager.saveHost({
    name: 'Agent Host', host: 'agent.local', port: 22, username: 'me',
    authType: 'agent', gpuUserPattern: '^/home/([^/]+)/', autoConnect: true
  });
  manager.saveHost({
    name: 'Key Host', host: 'key.local', port: 22, username: 'me',
    authType: 'key', keyPath: KEY_FILE
  });
  manager.saveForward({
    hostId: agentHost.id, name: 'web', direction: 'local',
    bindHost: '127.0.0.1', bindPort: 18080, targetHost: '127.0.0.1', targetPort: 6006, autoStart: true
  });

  const exported = manager.exportConfig();
  assert.equal(exported.kind, 'ssh-config');
  assert.equal(exported.hosts.length, 2);
  assert.equal(exported.forwards.length, 1);
  const text = JSON.stringify(exported);
  assert.ok(!/PRIVATE KEY|BEGIN OPENSSH/.test(text));
  assert.equal(exported.hosts.find((host) => host.name === 'Key Host').keyPath, KEY_FILE);
  assert.equal(exported.hosts.find((host) => host.name === 'Agent Host').gpuUserPattern, '^/home/([^/]+)/');

  const config2 = { sshHosts: [], sshForwards: [] };
  const store2 = { dataDir: '/tmp', config: config2, update(patch) { Object.assign(config2, patch); return config2; } };
  const manager2 = new SshManager(store2, { knownHostsPath: '/tmp/kh-import' });
  const summary = manager2.importConfig(exported);
  assert.deepEqual(summary, { hosts: 2, forwards: 1, skippedHosts: 0, skippedForwards: 0 });
  const importedAgent = config2.sshHosts.find((host) => host.name === 'Agent Host');
  assert.ok(importedAgent && importedAgent.id !== agentHost.id);
  assert.equal(importedAgent.autoConnect, true);
  assert.equal(config2.sshForwards[0].hostId, importedAgent.id);
  assert.equal(config2.sshForwards[0].targetPort, 6006);

  const again = manager2.importConfig(exported);
  assert.deepEqual(again, { hosts: 0, forwards: 0, skippedHosts: 2, skippedForwards: 1 });

  const lenient = manager2.importConfig({ hosts: [{ id: 'x', host: 'nokey.local', authType: 'key', keyPath: '/no/such/key' }], forwards: [] });
  assert.equal(lenient.hosts, 1);
});
