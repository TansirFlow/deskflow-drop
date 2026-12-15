'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { makePairingCode } = require('../common/utils');
const { defaultAlertSettings, normalizeAlertSettings } = require('./alerts');

const APP_ID = 'deskflow-drop';

function defaultConfig(dataDir) {
  return {
    peerId: crypto.randomUUID(),
    name: os.hostname(),
    platform: process.platform,
    pairingCode: makePairingCode(),
    receiveDir: path.join(os.homedir(), 'Downloads', 'DeskFlow Drop'),
    httpPort: 47822,
    udpPort: 47821,
    pairing: null,
    notes: '',
    updateProxy: '',
    gpuColumns: 0,
    tempTheme: {
      warnAt: 65,
      dangerAt: 80,
      normal: '#21a179',
      warn: '#f2994a',
      danger: '#e05a54'
    },
    sshHosts: [],
    sshForwards: [],
    webMonitorEnabled: false,
    alerts: defaultAlertSettings()
  };
}

class ConfigStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'config.json');
    fs.mkdirSync(dataDir, { recursive: true });
    const { config, needsSave } = this.load();
    this.config = config;
    const fallbackReceiveDir = path.join(os.homedir(), 'Downloads', 'DeskFlow Drop');
    try {
      fs.mkdirSync(this.config.receiveDir, { recursive: true });
    } catch {
      this.config.receiveDir = fallbackReceiveDir;
      fs.mkdirSync(this.config.receiveDir, { recursive: true });
      this.persist();
      return;
    }
    if (needsSave) this.persist();
  }

  load() {
    const defaults = defaultConfig(this.dataDir);
    try {
      const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
        throw Object.assign(new Error('Invalid config shape'), { code: 'EINVAL' });
      }
      const merged = { ...defaults, ...saved };
      let repaired = !saved.peerId || !saved.pairingCode;
      if (typeof merged.peerId !== 'string' || !merged.peerId.trim()) {
        merged.peerId = defaults.peerId;
        repaired = true;
      }
      if (typeof merged.pairingCode !== 'string' || !/^[A-F0-9]{20}$/i.test(merged.pairingCode.trim())) {
        merged.pairingCode = defaults.pairingCode;
        repaired = true;
      } else if (merged.pairingCode !== merged.pairingCode.trim().toUpperCase()) {
        merged.pairingCode = merged.pairingCode.trim().toUpperCase();
        repaired = true;
      }
      if (typeof merged.receiveDir !== 'string' || !merged.receiveDir.trim()) {
        merged.receiveDir = defaults.receiveDir;
        repaired = true;
      }
      if (!Number.isInteger(merged.httpPort) || merged.httpPort < 0 || merged.httpPort > 65535) {
        merged.httpPort = defaults.httpPort;
        repaired = true;
      }
      if (!Number.isInteger(merged.udpPort) || merged.udpPort < 0 || merged.udpPort > 65535) {
        merged.udpPort = defaults.udpPort;
        repaired = true;
      }
      if (!Array.isArray(merged.sshHosts)) {
        merged.sshHosts = [];
        repaired = true;
      }
      if (!Array.isArray(merged.sshForwards)) {
        merged.sshForwards = [];
        repaired = true;
      }
      if (typeof merged.notes !== 'string') {
        merged.notes = '';
        repaired = true;
      }
      if (typeof merged.updateProxy !== 'string') {
        merged.updateProxy = '';
        repaired = true;
      }
      if (typeof merged.webMonitorEnabled !== 'boolean') {
        merged.webMonitorEnabled = false;
        repaired = true;
      }
      merged.alerts = normalizeAlertSettings(merged.alerts);
      return { config: merged, needsSave: repaired };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const backup = `${this.filePath}.broken-${Date.now()}`;
        try { fs.renameSync(this.filePath, backup); } catch {}
      }
      return { config: defaults, needsSave: true };
    }
  }

  persist() {
    const temporary = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const serialized = JSON.stringify(this.config, null, 2);
    try {
      fs.writeFileSync(temporary, serialized, { mode: 0o600 });
      try {
        fs.renameSync(temporary, this.filePath);
      } catch (error) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        fs.writeFileSync(this.filePath, serialized, { mode: 0o600 });
        try { fs.rmSync(temporary, { force: true }); } catch {}
      }
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); } catch {}
      throw error;
    }
  }

  update(patch) {
    this.config = { ...this.config, ...patch };
    this.persist();
    return this.config;
  }

  get publicInfo() {
    return {
      app: APP_ID,
      protocol: 1,
      peerId: this.config.peerId,
      name: this.config.name,
      platform: this.config.platform,
      httpPort: this.config.httpPort
    };
  }
}

module.exports = { ConfigStore, APP_ID };
