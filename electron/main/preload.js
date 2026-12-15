'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('deskflow', {
  getState: () => ipcRenderer.invoke('state:get'),
  minimize: () => ipcRenderer.invoke('app:minimize'),
  maximize: () => ipcRenderer.invoke('app:maximize'),
  close: () => ipcRenderer.invoke('app:close'),
  refreshPeers: () => ipcRenderer.invoke('peers:refresh'),
  connect: (payload) => ipcRenderer.invoke('connection:connect', payload),
  disconnect: () => ipcRenderer.invoke('connection:disconnect'),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  openReceiveFolder: () => ipcRenderer.invoke('folder:open-receive'),
  chooseFiles: () => ipcRenderer.invoke('files:choose'),
  reveal: (transferId) => ipcRenderer.invoke('folder:reveal', transferId),
  sendFiles: (paths) => ipcRenderer.invoke('files:send', paths),
  cancel: (transferId) => ipcRenderer.invoke('transfer:cancel', transferId),
  saveSshHost: (payload) => ipcRenderer.invoke('ssh:host:save', payload),
  deleteSshHost: (hostId) => ipcRenderer.invoke('ssh:host:delete', hostId),
  connectSsh: (hostId) => ipcRenderer.invoke('ssh:connect', hostId),
  disconnectSsh: (hostId) => ipcRenderer.invoke('ssh:disconnect', hostId),
  testSshHost: (payload) => ipcRenderer.invoke('ssh:test', payload),
  sshMemoryDetails: (hostId) => ipcRenderer.invoke('ssh:memory:details', hostId),
  startSshCpuDetails: (hostId) => ipcRenderer.invoke('ssh:cpu-detail:start', hostId),
  stopSshCpuDetails: (hostId) => ipcRenderer.invoke('ssh:cpu-detail:stop', hostId),
  setWebMonitor: (enabled) => ipcRenderer.invoke('web-monitor:set', enabled),
  getHistory: (payload) => ipcRenderer.invoke('history:get', payload),
  saveAlerts: (payload) => ipcRenderer.invoke('alerts:save', payload),
  testAlerts: (payload) => ipcRenderer.invoke('alerts:test', payload),
  chooseSshKey: () => ipcRenderer.invoke('ssh:key:choose'),
  saveSshForward: (payload) => ipcRenderer.invoke('ssh:forward:save', payload),
  deleteSshForward: (ruleId) => ipcRenderer.invoke('ssh:forward:delete', ruleId),
  startSshForward: (ruleId) => ipcRenderer.invoke('ssh:forward:start', ruleId),
  stopSshForward: (ruleId) => ipcRenderer.invoke('ssh:forward:stop', ruleId),
  quickSshForward: (payload) => ipcRenderer.invoke('ssh:forward:quick', payload),
  saveTempTheme: (value) => ipcRenderer.invoke('temp:theme:save', value),
  openLocalUrl: (url) => ipcRenderer.invoke('shell:open-url', url),
  resetSshHostKey: (hostId) => ipcRenderer.invoke('ssh:known-hosts:reset', hostId),
  reorderSshHosts: (order) => ipcRenderer.invoke('ssh:host:reorder', order),
  setSshRefresh: (value) => ipcRenderer.invoke('ssh:refresh:set', value),
  exportSshConfig: () => ipcRenderer.invoke('ssh:config:export'),
  importSshConfig: () => ipcRenderer.invoke('ssh:config:import'),
  saveGpuColumns: (value) => ipcRenderer.invoke('gpu:columns:save', value),
  getNotes: () => ipcRenderer.invoke('notes:get'),
  saveNotes: (text) => ipcRenderer.invoke('notes:save', text),
  checkUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  saveUpdateProxy: (value) => ipcRenderer.invoke('update:proxy:save', value),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  dragOut: (ids) => ipcRenderer.sendSync('transfers:drag-out', ids),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  },
  onSshUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:update', listener);
    return () => ipcRenderer.removeListener('ssh:update', listener);
  },
  onSshCpuDetail: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('ssh:cpu-detail', listener);
    return () => ipcRenderer.removeListener('ssh:cpu-detail', listener);
  },
  onUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  }
});
