'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AlertEngine, normalizeAlertSettings, formatAlert } = require('../main/alerts');

function host(overrides = {}) {
  return {
    id: 'h1',
    name: 'Box',
    host: '10.0.0.5',
    port: 22,
    status: 'online',
    autoConnect: true,
    metrics: { cpuPercent: 95, memory: { percent: 10 }, disks: [{ percent: 10 }], cpuTemperatureC: 40 },
    ...overrides
  };
}

function settings(patch) {
  const base = normalizeAlertSettings({
    enabled: true,
    rules: {
      cpu: { enabled: false },
      memory: { enabled: false },
      disk: { enabled: false },
      temperature: { enabled: false },
      offline: { enabled: false }
    }
  });
  return normalizeAlertSettings({
    ...base,
    ...patch,
    rules: { ...base.rules, ...(patch.rules || {}) },
    channels: { ...base.channels, ...(patch.channels || {}) }
  });
}

test('AlertEngine triggers once per episode after the duration', () => {
  let now = 0;
  const events = [];
  const config = settings({ rules: { cpu: { enabled: true, threshold: 90, durationMinutes: 1 } } });
  const engine = new AlertEngine({
    getSettings: () => config,
    notify: (event) => events.push(event),
    now: () => now
  });
  const box = host();
  engine.evaluate([box]);
  now = 30 * 1000;
  engine.evaluate([box]);
  assert.equal(events.length, 0);
  now = 60 * 1000;
  engine.evaluate([box]);
  assert.equal(events.length, 1);
  assert.equal(events[0].rule, 'cpu');
  assert.equal(events[0].value, 95);
  assert.equal(events[0].threshold, 90);
  assert.equal(events[0].host.address, '10.0.0.5:22');

  now = 120 * 1000;
  engine.evaluate([box]);
  assert.equal(events.length, 1);

  box.metrics.cpuPercent = 10;
  engine.evaluate([box]);
  box.metrics.cpuPercent = 95;
  engine.evaluate([box]);
  now = 180 * 1000;
  engine.evaluate([box]);
  assert.equal(events.length, 2);
});

test('AlertEngine ignores disabled alerts and requires autoConnect for offline', () => {
  const config = settings({
    rules: {
      cpu: { enabled: true, threshold: 90, durationMinutes: 0 },
      offline: { enabled: true, durationMinutes: 1 }
    }
  });
  let now = 0;
  const events = [];
  const engine = new AlertEngine({ getSettings: () => config, notify: (event) => events.push(event), now: () => now });
  engine.evaluate([host({ autoConnect: false, status: 'error', metrics: null })]);
  now = 120000;
  engine.evaluate([host({ autoConnect: false, status: 'error', metrics: null })]);
  assert.equal(events.length, 0);

  engine.evaluate([host({ autoConnect: true, status: 'error', metrics: null })]);
  now = 180000;
  engine.evaluate([host({ autoConnect: true, status: 'error', metrics: null })]);
  assert.equal(events.length, 1);
  assert.equal(events[0].rule, 'offline');

  const disabled = settings({ enabled: false, rules: { cpu: { enabled: true, threshold: 1, durationMinutes: 0 } } });
  const silent = new AlertEngine({ getSettings: () => disabled, notify: (event) => events.push(event), now: () => now });
  silent.evaluate([host()]);
  assert.equal(events.length, 1);
});

test('normalizeAlertSettings clamps values and formatAlert builds messages', () => {
  const config = normalizeAlertSettings({
    enabled: true,
    rules: {
      cpu: { enabled: false, threshold: 500, durationMinutes: -5 },
      temperature: { threshold: 10, durationMinutes: 9999 }
    },
    channels: {
      webhook: { enabled: true, url: 'ftp://example.com' },
      smtp: { enabled: true, port: 99999, to: ' ops@example.com ' }
    }
  });
  assert.equal(config.rules.cpu.enabled, false);
  assert.equal(config.rules.cpu.threshold, 100);
  assert.equal(config.rules.cpu.durationMinutes, 0);
  assert.equal(config.rules.temperature.threshold, 10);
  assert.equal(config.rules.temperature.durationMinutes, 1440);
  assert.equal(config.channels.webhook.url, '');
  assert.equal(config.channels.smtp.port, 65535);
  assert.equal(config.channels.smtp.to, 'ops@example.com');

  const alert = formatAlert({
    type: 'alert',
    host: { name: 'Box', address: '10.0.0.5:22' },
    rule: 'cpu',
    label: 'CPU 使用率',
    value: 95.4,
    unit: '%',
    threshold: 90,
    durationMinutes: 5
  });
  assert.ok(alert.title.includes('Box'));
  assert.ok(alert.body.includes('CPU 使用率 95.4%'));
  const offline = formatAlert({ type: 'alert', host: { name: 'Box' }, rule: 'offline', durationMinutes: 2 });
  assert.ok(offline.body.includes('离线超过 2 分钟'));
});
