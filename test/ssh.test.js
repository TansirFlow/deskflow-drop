'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  validateHostInput,
  validateForwardInput,
  buildMonitorArgs,
  buildForwardArgs,
  parseStat,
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
    'DFD_MEM MemTotal:       1000 kB',
    'DFD_MEM MemAvailable:    250 kB',
    'DFD_LOAD 1.00 0.50 0.25 2/100 123',
    'DFD_UPTIME 3600.50',
    'DFD_GPU 0, NVIDIA GeForce RTX 3090, 60, 1000, 24000, 55',
    'DFD_END'
  ], null);
  assert.equal(first.metrics.cpuPercent, null);
  assert.equal(first.metrics.cores, 16);
  assert.equal(first.metrics.memory.percent, 75);
  assert.equal(first.metrics.memory.usedBytes, 750 * 1024);
  assert.deepEqual(first.metrics.load, [1, 0.5, 0.25]);
  assert.equal(first.metrics.gpus[0].name, 'NVIDIA GeForce RTX 3090');
  assert.equal(first.metrics.gpus[0].memoryTotalBytes, 24000 * 1024 ** 2);
  assert.equal(first.metrics.supported, true);

  const second = parseMetricsBlock([
    'DFD_BEGIN 1700000003',
    'DFD_CPU cpu 200 0 200 1600 0 0 0 0'
  ], first.cpu);
  assert.ok(Math.abs(second.metrics.cpuPercent - 20) < 1e-9);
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
});
