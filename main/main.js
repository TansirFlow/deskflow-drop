'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ConfigStore } = require('./config');
const { NetworkService } = require('./network');
const { SshManager } = require('./ssh');
const { Updater, normalizeProxy } = require('./updater');

const DATA_DIR = process.env.DESKFLOW_DATA_DIR || path.join(app.getPath('userData'));
app.setPath('userData', DATA_DIR);

let window;
let tray = null;
let quitting = false;
let trayHintShown = false;
let store;
let network;
let ssh;
let updater;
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
    appVersion: app.getVersion(),
    update: updater?.snapshot() || null,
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
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : { frame: false }),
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
  window.on('minimize', () => { if (!quitting) hideToTray(); });
  window.on('close', async (event) => {
    if (quitting) return;
    event.preventDefault();
    const active = [...transfers.values()].some((item) => item.status === 'sending' || item.status === 'receiving');
    if (!active) {
      hideToTray();
      return;
    }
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
      quitting = true;
      app.quit();
    }
  });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  documentReady();
}

async function documentReady() {
  window.webContents.on('did-finish-load', pushState);
}

function showWindow() {
  if (!window || window.isDestroyed()) {
    createWindow();
    return;
  }
  if (process.platform === 'darwin' && app.dock) app.dock.show();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function hideToTray() {
  if (!window || window.isDestroyed()) return;
  window.hide();
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  if (process.platform === 'win32' && tray && !trayHintShown) {
    trayHintShown = true;
    try {
      tray.displayBalloon({
        title: 'DeskFlow Drop 仍在运行',
        content: '窗口已收起到系统托盘。点击托盘图标重新打开，右键可退出。'
      });
    } catch {}
  }
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: '显示主界面', click: showWindow },
    { type: 'separator' },
    { label: '退出 DeskFlow Drop', click: () => { quitting = true; app.quit(); } }
  ]);
}

function createTray() {
  if (tray) return;
  let image = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png'));
  if (image.isEmpty()) return;
  image = image.resize(process.platform === 'darwin' ? { width: 18, height: 18 } : { width: 16, height: 16 });
  tray = new Tray(image);
  tray.setToolTip('DeskFlow Drop');
  tray.on('click', showWindow);
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
}

async function installUpdate() {
  const info = updater?.snapshot();
  if (!info || info.status !== 'ready' || !info.filePath) throw new Error('没有已下载的更新');
  if (process.platform === 'win32') {
    // NSIS one-click installer: run silently after this process exits, then it relaunches the app.
    const scriptPath = path.join(os.tmpdir(), `deskflow-drop-update-${info.version || 'latest'}.cmd`);
    const script = [
      '@echo off',
      ':wait',
      `tasklist /FI "PID eq ${process.pid}" 2>nul | find "${process.pid}" >nul`,
      'if not errorlevel 1 (',
      '  ping -n 2 127.0.0.1 >nul',
      '  goto wait',
      ')',
      `start "" "${info.filePath}" /S`,
      'del "%~f0"'
    ].join('\r\n');
    await fs.writeFile(scriptPath, script, 'utf8');
    spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    quitting = true;
    app.quit();
    return { action: 'installing' };
  }
  if (process.platform === 'darwin') {
    const error = await shell.openPath(info.filePath);
    if (error) throw new Error(error);
    return { action: 'opened' };
  }
  shell.showItemInFolder(info.filePath);
  return { action: 'revealed' };
}

function registerIpc() {
  ipcMain.handle('state:get', () => snapshot());
  ipcMain.handle('app:minimize', () => hideToTray());
  ipcMain.handle('app:maximize', () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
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
  ipcMain.handle('notes:get', () => String(store.config.notes || ''));
  ipcMain.handle('notes:save', (_event, text) => {
    if (typeof text !== 'string') throw new Error('记事本内容无效');
    if (text.length > 200000) throw new Error('记事本内容过长（上限 20 万字符）');
    store.update({ notes: text });
    return text.length;
  });
  ipcMain.handle('update:check', () => {
    updater.check().catch(() => {});
    return updater.snapshot();
  });
  ipcMain.handle('update:install', () => installUpdate());
  ipcMain.handle('update:proxy:save', (_event, value) => {
    const text = String(value ?? '').trim();
    normalizeProxy(text);
    store.update({ updateProxy: text });
    updater.setProxy(text);
    return text;
  });
  ipcMain.handle('app:open-external', (_event, url) => {
    const text = String(url || '');
    if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?/i.test(text)) throw new Error('不允许的链接');
    return shell.openExternal(text);
  });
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
  updater = new Updater({
    currentVersion: app.getVersion(),
    downloadDir: process.env.DESKFLOW_UPDATE_DIR || path.join(DATA_DIR, 'updates'),
    proxy: store.config.updateProxy || ''
  });
  updater.on('update', (payload) => {
    if (window && !window.isDestroyed()) window.webContents.send('update:state', payload);
  });
  if (app.isPackaged) updater.start();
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
  createTray();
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

app.on('second-instance', () => showWindow());

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; updater?.stop(); ssh?.stopAll(); network?.stop(); });
app.on('activate', () => showWindow());
