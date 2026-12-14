'use strict';

function clampNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function cleanText(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function defaultAlertSettings() {
  return {
    enabled: false,
    rules: {
      cpu: { enabled: true, threshold: 90, durationMinutes: 5 },
      memory: { enabled: true, threshold: 90, durationMinutes: 5 },
      disk: { enabled: true, threshold: 95, durationMinutes: 10 },
      temperature: { enabled: true, threshold: 90, durationMinutes: 1 },
      offline: { enabled: true, durationMinutes: 2 }
    },
    channels: {
      system: true,
      webhook: { enabled: false, url: '' },
      smtp: { enabled: false, host: '', port: 465, secure: true, user: '', password: '', from: '', to: '' }
    }
  };
}

function normalizeAlertSettings(input) {
  const defaults = defaultAlertSettings();
  const raw = input && typeof input === 'object' ? input : {};
  const rawRules = raw.rules && typeof raw.rules === 'object' ? raw.rules : {};
  const rawChannels = raw.channels && typeof raw.channels === 'object' ? raw.channels : {};
  const rawWebhook = rawChannels.webhook && typeof rawChannels.webhook === 'object' ? rawChannels.webhook : {};
  const rawSmtp = rawChannels.smtp && typeof rawChannels.smtp === 'object' ? rawChannels.smtp : {};
  const url = cleanText(rawWebhook.url, 2048);
  return {
    enabled: raw.enabled === true,
    rules: {
      cpu: {
        enabled: rawRules.cpu?.enabled !== false,
        threshold: clampNumber(rawRules.cpu?.threshold, defaults.rules.cpu.threshold, 1, 100),
        durationMinutes: clampNumber(rawRules.cpu?.durationMinutes, defaults.rules.cpu.durationMinutes, 0, 1440)
      },
      memory: {
        enabled: rawRules.memory?.enabled !== false,
        threshold: clampNumber(rawRules.memory?.threshold, defaults.rules.memory.threshold, 1, 100),
        durationMinutes: clampNumber(rawRules.memory?.durationMinutes, defaults.rules.memory.durationMinutes, 0, 1440)
      },
      disk: {
        enabled: rawRules.disk?.enabled !== false,
        threshold: clampNumber(rawRules.disk?.threshold, defaults.rules.disk.threshold, 1, 100),
        durationMinutes: clampNumber(rawRules.disk?.durationMinutes, defaults.rules.disk.durationMinutes, 0, 1440)
      },
      temperature: {
        enabled: rawRules.temperature?.enabled !== false,
        threshold: clampNumber(rawRules.temperature?.threshold, defaults.rules.temperature.threshold, 1, 150),
        durationMinutes: clampNumber(rawRules.temperature?.durationMinutes, defaults.rules.temperature.durationMinutes, 0, 1440)
      },
      offline: {
        enabled: rawRules.offline?.enabled !== false,
        durationMinutes: clampNumber(rawRules.offline?.durationMinutes, defaults.rules.offline.durationMinutes, 1, 1440)
      }
    },
    channels: {
      system: rawChannels.system !== false,
      webhook: {
        enabled: rawWebhook.enabled === true,
        url: /^https?:\/\//i.test(url) ? url : ''
      },
      smtp: {
        enabled: rawSmtp.enabled === true,
        host: cleanText(rawSmtp.host, 255),
        port: clampNumber(rawSmtp.port, defaults.channels.smtp.port, 1, 65535),
        secure: rawSmtp.secure !== false,
        user: cleanText(rawSmtp.user, 256),
        password: String(rawSmtp.password == null ? '' : rawSmtp.password).slice(0, 512),
        from: cleanText(rawSmtp.from, 256),
        to: cleanText(rawSmtp.to, 512)
      }
    }
  };
}

function maxDiskPercent(metrics) {
  const disks = metrics?.disks || [];
  if (!disks.length) return null;
  return Math.max(...disks.map((disk) => (Number.isFinite(disk.percent) ? disk.percent : 0)));
}

const RULE_DEFS = [
  { key: 'cpu', label: 'CPU 使用率', unit: '%', thresholded: true, metric: (metrics) => metrics?.cpuPercent },
  { key: 'memory', label: '内存使用率', unit: '%', thresholded: true, metric: (metrics) => metrics?.memory?.percent },
  { key: 'disk', label: '磁盘使用率', unit: '%', thresholded: true, metric: maxDiskPercent },
  { key: 'temperature', label: 'CPU 温度', unit: '°C', thresholded: true, metric: (metrics) => metrics?.cpuTemperatureC },
  { key: 'offline', label: '离线', unit: '', thresholded: false, offline: true }
];

function publicHost(host) {
  return {
    id: host.id,
    name: host.name || host.host,
    address: `${host.host}:${host.port}`
  };
}

function evaluateCondition(def, rule, host) {
  if (def.offline) {
    if (!host.autoConnect) return { condition: false, value: null };
    return { condition: host.status !== 'online', value: null };
  }
  if (host.status !== 'online' || !host.metrics) return { condition: false, value: null };
  const value = def.metric(host.metrics);
  if (!Number.isFinite(value)) return { condition: false, value: null };
  return { condition: value >= rule.threshold, value };
}

class AlertEngine {
  constructor(options = {}) {
    this.getSettings = options.getSettings || (() => defaultAlertSettings());
    this.notify = options.notify || (() => {});
    this.now = options.now || Date.now;
    this.states = new Map();
  }

  evaluate(hosts) {
    const settings = normalizeAlertSettings(
      typeof this.getSettings === 'function' ? this.getSettings() : this.getSettings
    );
    const now = this.now();
    for (const host of hosts || []) {
      for (const def of RULE_DEFS) {
        const rule = settings.rules[def.key];
        const key = `${host.id}:${def.key}`;
        let state = this.states.get(key);
        if (!state) {
          state = { since: null, active: false };
          this.states.set(key, state);
        }
        if (!settings.enabled || !rule.enabled) {
          state.since = null;
          state.active = false;
          continue;
        }
        const evaluation = evaluateCondition(def, rule, host);
        if (!evaluation.condition) {
          state.since = null;
          state.active = false;
          continue;
        }
        if (state.since === null) state.since = now;
        if (!state.active && now - state.since >= rule.durationMinutes * 60 * 1000) {
          state.active = true;
          this.notify({
            type: 'alert',
            host: publicHost(host),
            rule: def.key,
            label: def.label,
            value: evaluation.value,
            unit: def.unit,
            threshold: def.thresholded ? rule.threshold : null,
            durationMinutes: rule.durationMinutes,
            timestamp: new Date(now).toISOString()
          });
        }
      }
    }
  }

  reset(hostId) {
    for (const key of [...this.states.keys()]) {
      if (key.startsWith(`${hostId}:`)) this.states.delete(key);
    }
  }
}

function formatAlert(event) {
  if (event.type === 'test') {
    return {
      title: 'DeskFlow Drop 测试通知',
      body: '通知渠道配置正常，告警会按规则发送。',
      message: '测试通知'
    };
  }
  const name = event.host?.name || event.host?.address || '主机';
  const detail = event.rule === 'offline'
    ? `主机已离线超过 ${event.durationMinutes} 分钟`
    : `${event.label} ${Math.round(event.value * 10) / 10}${event.unit}（阈值 ${event.threshold}${event.unit}）`;
  const address = event.host?.address ? ` · ${event.host.address}` : '';
  return {
    title: `DeskFlow Drop 告警 · ${name}`,
    body: `${detail}${address}`,
    message: `${name}：${detail}`
  };
}

module.exports = {
  defaultAlertSettings,
  normalizeAlertSettings,
  AlertEngine,
  formatAlert,
  RULE_DEFS
};
