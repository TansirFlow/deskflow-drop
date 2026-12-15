'use strict';

// Bridges the existing Electron renderer API to Tauri commands while the
// backend is ported. Unimplemented methods reject with a clear message.

const tauri = window.__TAURI__;
const invoke = tauri?.core?.invoke;

function platform() {
  const agent = navigator.userAgent;
  if (agent.includes('Mac')) return 'darwin';
  if (agent.includes('Win')) return 'win32';
  return 'linux';
}

function currentWindow() {
  return tauri?.window?.getCurrentWindow?.();
}

function listen(name, callback) {
  if (!tauri?.event?.listen) return () => {};
  let unlisten = null;
  tauri.event.listen(name, (event) => callback(event.payload)).then((fn) => { unlisten = fn; });
  return () => { if (unlisten) unlisten(); };
}

const implementations = {
  getState: () => invoke('app_state'),
  getNotes: () => invoke('notes_get'),
  saveNotes: (text) => invoke('notes_save', { text }),
  saveSshHost: (payload) => invoke('ssh_host_save', { payload }),
  deleteSshHost: (hostId) => invoke('ssh_host_delete', { hostId }),
  connectSsh: (hostId) => invoke('ssh_connect', { hostId }),
  disconnectSsh: (hostId) => invoke('ssh_disconnect', { hostId }),
  testSshHost: (payload) => invoke('ssh_test', { payload }),
  sshMemoryDetails: (hostId) => invoke('ssh_memory_details', { hostId }),
  startSshCpuDetails: (hostId) => invoke('ssh_cpu_details_start', { hostId }),
  stopSshCpuDetails: (hostId) => invoke('ssh_cpu_details_stop', { hostId }),
  saveSshForward: (payload) => invoke('ssh_forward_save', { payload }),
  deleteSshForward: (ruleId) => invoke('ssh_forward_delete', { ruleId }),
  startSshForward: (ruleId) => invoke('ssh_forward_start', { ruleId }),
  stopSshForward: (ruleId) => invoke('ssh_forward_stop', { ruleId }),
  quickSshForward: (payload) => invoke('quick_ssh_forward', { payload }),
  reorderSshHosts: (order) => invoke('ssh_host_reorder', { order }),
  setSshRefresh: (value) => invoke('ssh_refresh_set', { value }),
  resetSshHostKey: (hostId) => invoke('ssh_known_hosts_reset', { hostId }),
  exportSshConfig: () => invoke('ssh_config_export'),
  importSshConfig: (payload) => invoke('ssh_config_import', { payload }),
  saveTempTheme: (value) => invoke('temp_theme_save', { value }),
  saveGpuColumns: (value) => invoke('gpu_columns_save', { value }),
  saveAlerts: (payload) => invoke('alerts_save', { payload }),
  testAlerts: (payload) => invoke('alerts_test', { payload }),
  getHistory: (payload) => invoke('history_get', { payload }),
  setWebMonitor: (enabled) => invoke('web_monitor_set', { enabled }),
  checkUpdates: () => invoke('update_check'),
  installUpdate: () => invoke('update_install'),
  saveUpdateProxy: (value) => invoke('update_proxy_save', { value }),
  chooseSshKey: () => invoke('ssh_key_choose'),
  chooseFiles: () => invoke('files_choose'),
  chooseFolder: () => invoke('folder_choose'),
  openReceiveFolder: () => invoke('open_receive_folder'),
  openLocalUrl: (url) => invoke('shell_open_url', { url }),
  openExternal: (url) => invoke('app_open_external', { url }),
  minimize: () => invoke('window_hide'),
  maximize: () => invoke('window_toggle_maximize'),
  close: () => invoke('window_close'),
  onState: (callback) => {
    const first = listen('state', callback);
    const second = listen('network-changed', async () => {
      try { callback(await invoke('app_state')); } catch {}
    });
    return () => { first(); second(); };
  },
  refreshPeers: () => invoke('peers_refresh'),
  connect: (payload) => invoke('connection_connect', { payload }),
  disconnect: () => invoke('connection_disconnect'),
  sendFiles: (paths) => invoke('files_send', { paths }),
  cancel: (id) => invoke('transfer_cancel', { id }),
  reveal: (id) => invoke('folder_reveal', { id }),
  pathForFile: () => '',
  dragOut: (ids) => {
    const id = Array.isArray(ids) ? ids[0] : '';
    if (id) invoke('folder_reveal', { id }).catch(() => {});
    return true;
  },
  onSshUpdate: (callback) => listen('ssh-update', callback),
  onSshCpuDetail: (callback) => listen('cpu-detail', callback),
  onUpdate: (callback) => listen('update-state', callback)
};

window.deskflow = new Proxy(implementations, {
  get(target, property) {
    if (property in target) return target[property];
    return () => Promise.reject(new Error(`Tauri 迁移中，尚未实现：${String(property)}`));
  }
});

document.documentElement.dataset.platform = platform();

function forwardDrag(type) {
  return (event) => {
    const payload = event?.payload || {};
    window.dispatchEvent(new CustomEvent('dfd-tauri-drag', {
      detail: { type, paths: Array.isArray(payload.paths) ? payload.paths : [] }
    }));
  };
}

if (tauri?.event?.listen) {
  tauri.event.listen('tauri://drag-enter', forwardDrag('enter'));
  tauri.event.listen('tauri://drag-over', forwardDrag('over'));
  tauri.event.listen('tauri://drag-leave', forwardDrag('leave'));
  tauri.event.listen('tauri://drag-drop', forwardDrag('drop'));
}
