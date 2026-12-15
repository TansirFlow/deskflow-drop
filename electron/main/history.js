'use strict';

const fs = require('node:fs');

const MINUTE = 60 * 1000;
const DEFAULT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function round1(value) {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function addSample(bucket, key, value) {
  if (!Number.isFinite(value)) return;
  const count = (bucket.counts[key] || 0) + 1;
  bucket.counts[key] = count;
  const current = bucket[key];
  bucket[key] = current === null || current === undefined
    ? value
    : current + (value - current) / count;
}

function normalizeBucket(raw) {
  return {
    t: Number(raw.t),
    cpu: Number.isFinite(raw.cpu) ? raw.cpu : null,
    mem: Number.isFinite(raw.mem) ? raw.mem : null,
    disk: Number.isFinite(raw.disk) ? raw.disk : null,
    temp: Number.isFinite(raw.temp) ? raw.temp : null,
    gpu: Number.isFinite(raw.gpu) ? raw.gpu : null,
    counts: raw.counts && typeof raw.counts === 'object' ? { ...raw.counts } : {}
  };
}

class MetricHistory {
  constructor(options = {}) {
    this.filePath = options.filePath || '';
    this.retentionMs = options.retentionMs || DEFAULT_RETENTION_MS;
    this.hosts = new Map();
    this.lastSample = new Map();
    this.dirty = false;
    this.saveTimer = null;
    this.load();
  }

  load() {
    if (!this.filePath) return;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch {
      return;
    }
    const cutoff = Date.now() - this.retentionMs;
    for (const [hostId, entry] of Object.entries(parsed?.hosts || {})) {
      const buckets = new Map();
      for (const raw of entry.buckets || []) {
        const bucket = normalizeBucket(raw);
        if (Number.isFinite(bucket.t) && bucket.t >= cutoff) buckets.set(bucket.t, bucket);
      }
      if (buckets.size) {
        this.hosts.set(hostId, { name: entry.name || '', buckets });
      }
    }
  }

  record(hostId, name, metrics, now = Date.now()) {
    if (!hostId || !metrics) return;
    if (metrics.timestamp && this.lastSample.get(hostId) === metrics.timestamp) return;
    if (metrics.timestamp) this.lastSample.set(hostId, metrics.timestamp);
    let entry = this.hosts.get(hostId);
    if (!entry) {
      entry = { name: name || '', buckets: new Map() };
      this.hosts.set(hostId, entry);
    }
    if (name) entry.name = name;
    const t = Math.floor(now / MINUTE) * MINUTE;
    let bucket = entry.buckets.get(t);
    if (!bucket) {
      bucket = { t, cpu: null, mem: null, disk: null, temp: null, gpu: null, counts: {} };
      entry.buckets.set(t, bucket);
    }
    addSample(bucket, 'cpu', metrics.cpuPercent);
    addSample(bucket, 'mem', metrics.memory && metrics.memory.percent);
    const disks = metrics.disks || [];
    addSample(bucket, 'disk', disks.length ? Math.max(...disks.map((disk) => disk.percent || 0)) : null);
    addSample(bucket, 'temp', metrics.cpuTemperatureC);
    const gpus = metrics.gpus || [];
    addSample(bucket, 'gpu', gpus.length ? Math.max(...gpus.map((gpu) => (Number.isFinite(gpu.utilization) ? gpu.utilization : 0))) : null);
    this.prune(now);
    this.dirty = true;
    this.scheduleSave();
  }

  prune(now = Date.now()) {
    const cutoff = now - this.retentionMs;
    for (const [hostId, entry] of this.hosts) {
      for (const t of entry.buckets.keys()) {
        if (t < cutoff) entry.buckets.delete(t);
      }
      if (!entry.buckets.size) this.hosts.delete(hostId);
    }
  }

  pruneHosts(hostIds) {
    const keep = new Set(hostIds || []);
    for (const hostId of [...this.hosts.keys()]) {
      if (!keep.has(hostId)) this.hosts.delete(hostId);
    }
  }

  series(hostId, since) {
    const entry = this.hosts.get(hostId);
    if (!entry) return [];
    return [...entry.buckets.values()]
      .filter((bucket) => bucket.t >= since)
      .sort((a, b) => a.t - b.t)
      .map((bucket) => ({
        t: bucket.t,
        cpu: round1(bucket.cpu),
        mem: round1(bucket.mem),
        disk: round1(bucket.disk),
        temp: round1(bucket.temp),
        gpu: round1(bucket.gpu)
      }));
  }

  removeHost(hostId) {
    this.hosts.delete(hostId);
    this.lastSample.delete(hostId);
    this.dirty = true;
    this.scheduleSave();
  }

  scheduleSave() {
    if (!this.filePath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 60 * 1000);
    this.saveTimer.unref?.();
  }

  flush() {
    if (!this.filePath || !this.dirty) return;
    const payload = { version: 1, savedAt: Date.now(), hosts: {} };
    for (const [hostId, entry] of this.hosts) {
      payload.hosts[hostId] = {
        name: entry.name,
        buckets: [...entry.buckets.values()].sort((a, b) => a.t - b.t)
      };
    }
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(payload), { mode: 0o600 });
      fs.renameSync(temporary, this.filePath);
      this.dirty = false;
    } catch {
      try { fs.rmSync(temporary, { force: true }); } catch {}
    }
  }
}

module.exports = { MetricHistory, DEFAULT_RETENTION_MS };
