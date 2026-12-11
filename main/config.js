'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { makePairingCode } = require('../common/utils');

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
    sshHosts: [],
    sshForwards: []
  };
}

class ConfigStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'config.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.config = this.load();
    fs.mkdirSync(this.config.receiveDir, { recursive: true });
  }

  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return { ...defaultConfig(this.dataDir), ...saved };
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const backup = `${this.filePath}.broken-${Date.now()}`;
        try { fs.renameSync(this.filePath, backup); } catch {}
      }
      return defaultConfig(this.dataDir);
    }
  }

  update(patch) {
    this.config = { ...this.config, ...patch };
    const temporary = `${this.filePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.config, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.filePath);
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
