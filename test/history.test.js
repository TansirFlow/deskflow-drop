'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MetricHistory } = require('../main/history');

function sample(timestamp, cpu, mem, disk, temp) {
  return {
    timestamp,
    cpuPercent: cpu,
    memory: { percent: mem },
    disks: [{ percent: disk }],
    cpuTemperatureC: temp,
    gpus: [{ utilization: 20 }]
  };
}

test('MetricHistory averages samples inside one minute and filters by range', () => {
  const history = new MetricHistory({ filePath: '' });
  const base = Date.UTC(2026, 0, 1, 12, 0, 30);
  history.record('h1', 'Box', sample(1, 10, 50, 70, 40), base);
  history.record('h1', 'Box', sample(2, 30, 60, 80, 50), base + 20000);
  const series = history.series('h1', base - 60000);
  assert.equal(series.length, 1);
  assert.equal(series[0].cpu, 20);
  assert.equal(series[0].mem, 55);
  assert.equal(series[0].disk, 75);
  assert.equal(series[0].temp, 45);
  assert.equal(series[0].gpu, 20);

  history.record('h1', 'Box', sample(2, 90, 90, 90, 90), base + 30000);
  assert.equal(history.series('h1', 0)[0].cpu, 20);

  history.record('h1', 'Box', sample(3, 40, 70, 90, 60), base + 60000);
  const all = history.series('h1', 0);
  assert.equal(all.length, 2);
  assert.equal(all[1].cpu, 40);
  assert.equal(history.series('h1', base - 60000).length, 2);
  assert.equal(history.series('h1', base + 25000).length, 1);
});

test('MetricHistory persists, reloads and removes hosts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dfd-history-'));
  const file = path.join(dir, 'history.json');
  const history = new MetricHistory({ filePath: file });
  history.record('h1', 'Box', sample(1, 10, 20, 30, 40), Date.now());
  history.flush();
  const reloaded = new MetricHistory({ filePath: file });
  const series = reloaded.series('h1', 0);
  assert.equal(series.length, 1);
  assert.equal(series[0].cpu, 10);
  reloaded.removeHost('h1');
  assert.equal(reloaded.series('h1', 0).length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
