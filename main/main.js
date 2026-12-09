'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ConfigStore } = require('./config');
const { NetworkService } = require('./network');
const { SshManager } = require('./ssh');

const DATA_DIR = process.env.DESKFLOW_DATA_DIR || path.join(app.getPath('userData'));
app.setPath('userData', DATA_DIR);

let window;
let store;
let network;
let ssh;
let connectedPeer = null;
let connecting = false;
const transfers = new Map();

function snapshot() {
  return {
    info: store.publicInfo,
    pairingCode: store.config.pairingCode,
    receiveDir: store.config.receiveDir,
    peers: network?.peerList || [],
    connectedPeer,
    connecting,
    transfers: [...transfers.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 60),
    sshAvailable: ssh?.available || false,
    sshHosts: ssh?.listHosts() || [],
    sshForwards: ssh?.listForwards() || []
  };
}

function pushState() {
  if (window && !window.isDestroyed()) window.webContents.send('state', snapshot());
}

function upsertTransfer(update) {
  const previous = transfers.get(update.id) || {};
  const next = { ...previous, ...update };
  if (update.direction === 'received') next.savedPath = update.savedPath || previous.savedPath;
  if (update.direction === 'sent') delete next.savedPath;
  transfers.set(update.id, next);
  pushState();
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 840,
    minHeight: 660,
    title: 'DeskFlow Drop',
    icon: process.platform === 'darwin' ? undefined : path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#edf2f5',
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#edf2f5',
      symbolColor: '#193347',
      height: 42
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => { window = null; });
  window.on('close', async (event) => {
    const active = [...transfers.values()].some((item) => item.status === 'sending' || item.status === 'receiving');
    if (!active) return;
    event.preventDefault();
    const answer = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: ['继续传输', '仍然退出'],
      defaultId: 0,
      cancelId: 0,
      message: '还有文件正在传输',
      detail: '现在退出会中断传输。未接收完整的临时文件会自动清理。'
    });
    if (answer.response === 1) {
      transfers.clear();
      window.destroy();
    }
  });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  documentReady();
}

async function documentReady() {
  window.webContents.on('did-finish-load', pushState);
}

function registerIpc() {
  ipcMain.handle('state:get', () => snapshot());
  ipcMain.handle('app:minimize', () => window?.minimize());
  ipcMain.handle('app:close', () => window?.close());
  ipcMain.handle('peers:refresh', () => {
    network.emit('peers', network.peerList);
    return network.peerList;
  });
  ipcMain.handle('connection:connect', async (_event, payload) => {
    if (connecting) throw new Error('正在连接，请稍候');
    const peers = network.peerList;
    let peer = peers.find((item) => item.peerId === payload?.peerId);
    if (!peer && payload?.manualHost) {
      const port = Number(payload.manualPort || store.config.httpPort);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1–65535');
      peer = { peerId: `manual-${payload.manualHost}`, name: payload.manualHost, host: payload.manualHost, port, platform: 'unknown' };
    }
    if (!peer) throw new Error('没有找到这台设备，请手动填写 IP 地址');
    connecting = true;
    pushState();
    try {
      connectedPeer = await network.connect(peer, payload?.code);
      connecting = false;
      pushState();
      return connectedPeer;
    } catch (error) {
      connecting = false;
      connectedPeer = null;
      pushState();
      throw error;
    }
  });
  ipcMain.handle('connection:disconnect', () => {
    connectedPeer = null;
    connecting = false;
    store.update({ pairing: null });
    pushState();
  });
  ipcMain.handle('files:choose', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '选择要发送的文件',
      properties: ['openFile', 'multiSelections']
    });
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle('folder:choose', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '选择接收文件保存位置',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const receiveDir = result.filePaths[0];
    await fs.mkdir(receiveDir, { recursive: true });
    await fs.access(receiveDir, fs.constants.W_OK);
    store.update({ receiveDir });
    pushState();
    return receiveDir;
  });
  ipcMain.handle('folder:reveal', async (_event, filePath) => {
    const transfer = transfers.get(filePath);
    if (!transfer?.savedPath) return;
    shell.showItemInFolder(transfer.savedPath);
  });
  ipcMain.handle('files:send', async (_event, paths) => {
    if (!Array.isArray(paths) || !paths.length || paths.some((item) => typeof item !== 'string')) {
      throw new Error('没有收到可发送的文件');
    }
    if (!connectedPeer) throw new Error('请先连接另一台电脑');
    const accepted = [];
    for (const file of paths) {
      try {
        const stats = await fs.stat(file);
        if (!stats.isFile()) continue;
        accepted.push(file);
      } catch {}
    }
    if (!accepted.length) throw new Error('文件夹请先在本地压缩后再发送');
    network.sendFiles(connectedPeer, accepted).catch(() => {});
    return accepted.length;
  });
  ipcMain.handle('transfer:cancel', (_event, id) => {
    const transfer = transfers.get(id);
    if (transfer?.status === 'sending') {
      if (!network.cancelUpload(id)) upsertTransfer({ id, status: 'failed', error: '已取消发送' });
    } else if (transfer?.status === 'receiving') {
      upsertTransfer({ id, status: 'failed', error: '接收不能单独取消，请关闭发送端连接' });
    }
  });
  ipcMain.handle('ssh:host:save', (_event, payload) => ssh.saveHost(payload));
  ipcMain.handle('ssh:host:delete', (_event, hostId) => ssh.deleteHost(hostId));
  ipcMain.handle('ssh:connect', (_event, hostId) => ssh.connect(hostId));
  ipcMain.handle('ssh:disconnect', (_event, hostId) => ssh.disconnect(hostId));
  ipcMain.handle('ssh:test', (_event, payload) => ssh.testHost(payload));
  ipcMain.handle('ssh:key:choose', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '选择 SSH 私钥',
      defaultPath: path.join(os.homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles']
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  ipcMain.handle('ssh:forward:save', (_event, payload) => ssh.saveForward(payload));
  ipcMain.handle('ssh:forward:delete', (_event, ruleId) => ssh.deleteForward(ruleId));
  ipcMain.handle('ssh:forward:start', (_event, ruleId) => ssh.startForward(ruleId));
  ipcMain.handle('ssh:forward:stop', (_event, ruleId) => ssh.stopForward(ruleId));
  ipcMain.handle('ssh:known-hosts:reset', (_event, hostId) => ssh.resetKnownHost(hostId));
  ipcMain.on('transfers:drag-out', (event, ids) => {
    if (!Array.isArray(ids)) return event.returnValue = false;
    const items = ids.map((id) => transfers.get(id)).filter((item) => item?.status === 'complete' && item.direction === 'received' && item.savedPath).map((item) => ({ file: item.savedPath }));
    if (!items.length || !window || window.isDestroyed()) return event.returnValue = false;
    window.webContents.startDrag({ items });
    event.returnValue = true;
  });
}

app.on('ready', async () => {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  store = new ConfigStore(DATA_DIR);
  ssh = new SshManager(store);
  ssh.on('update', (payload) => {
    if (window && !window.isDestroyed()) window.webContents.send('ssh:update', payload);
  });
  await ssh.start();
  network = new NetworkService(store);
  network.on('listening', pushState);
  network.on('peers', pushState);
  network.on('connecting', () => { connecting = true; pushState(); });
  network.on('connected', (peer) => { connectedPeer = peer; connecting = false; pushState(); });
  network.on('disconnected', (error) => { connecting = false; pushState(); });
  network.on('start', (item) => upsertTransfer({ ...item, status: item.direction === 'sent' ? 'sending' : 'receiving' }));
  network.on('progress', (item) => {
    const previous = transfers.get(item.id);
    upsertTransfer({ ...item, status: item.direction === 'sent' ? 'sending' : 'receiving', size: previous?.size || item.size });
  });
  network.on('complete', (item) => upsertTransfer({ ...item, status: 'complete', error: '' }));
  network.on('failed', (item) => upsertTransfer({ ...item, status: 'failed', error: item.error || '传输失败' }));

  registerIpc();
  createWindow();
  try {
    await network.start();
    pushState();
    if (store.config.pairing) {
      const saved = store.config.pairing;
      connecting = true;
      network.connect(saved, saved.code).then((peer) => {
        connectedPeer = peer;
        connecting = false;
        pushState();
      }).catch(() => {
        connecting = false;
        pushState();
      });
    }
  } catch (error) {
    dialog.showErrorBox('无法启动传输服务', `${error.message}\n\n请检查 47821/47822 端口是否被其他程序占用。`);
    app.quit();
  }
});

app.on('second-instance', () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { ssh?.stopAll(); network?.stop(); });
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
