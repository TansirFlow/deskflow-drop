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
  parseMetricsBlock
} = require('../main/ssh-metrics');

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

test('buildMonitorArgs emits -J for a jump host', () => {
  const host = validateHostInput({ host: 'target', authType: 'agent', jump: 'me@bastion.example.com:2222' });
  assert.equal(host.jump, 'me@bastion.example.com:2222');
  const args = buildMonitorArgs(host, '/tmp/known_hosts');
  assert.equal(args[args.indexOf('-J') + 1], 'me@bastion.example.com:2222');
  assert.equal(host.jump, 'me@bastion.example.com:2222');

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
    username: 'tansor',
    authType: 'key',
    keyPath: KEY_FILE
  });
  assert.equal(keyHost.name, 'tansor@192.168.1.20');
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
