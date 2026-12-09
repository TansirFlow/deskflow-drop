'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('deskflow', {
  getState: () => ipcRenderer.invoke('state:get'),
  minimize: () => ipcRenderer.invoke('app:minimize'),
  close: () => ipcRenderer.invoke('app:close'),
  refreshPeers: () => ipcRenderer.invoke('peers:refresh'),
  connect: (payload) => ipcRenderer.invoke('connection:connect', payload),
  disconnect: () => ipcRenderer.invoke('connection:disconnect'),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  chooseFiles: () => ipcRenderer.invoke('files:choose'),
  reveal: (transferId) => ipcRenderer.invoke('folder:reveal', transferId),
  sendFiles: (paths) => ipcRenderer.invoke('files:send', paths),
  cancel: (transferId) => ipcRenderer.invoke('transfer:cancel', transferId),
  dragOut: (ids) => ipcRenderer.sendSync('transfers:drag-out', ids),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state', listener);
    return () => ipcRenderer.removeListener('state', listener);
  }
});
