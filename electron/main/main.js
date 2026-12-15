'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { pathToFileURL } = require('node:url');
const { ConfigStore } = require('./config');
const { NetworkService } = require('./network');
const { SshManager } = require('./ssh');
const { Updater, normalizeProxy } = require('./updater');
const { normalizeTempTheme } = require('./ssh-metrics');
const { WebMonitorServer, DEFAULT_WEB_PORT } = require('./web-server');
const { MetricHistory, DEFAULT_RETENTION_MS } = require('./history');
const { AlertEngine, normalizeAlertSettings } = require('./alerts');
const { AlertNotifier } = require('./notifier');

const DATA_DIR = process.env.DESKFLOW_DATA_DIR || path.join(app.getPath('userData'));
app.setPath('userData', DATA_DIR);
const WEB_PORT = Number.isInteger(Number(process.env.DESKFLOW_WEB_PORT)) && Number(process.env.DESKFLOW_WEB_PORT) > 0
  ? Number(process.env.DESKFLOW_WEB_PORT)
  : DEFAULT_WEB_PORT;

let window;
let tray = null;
let dragIcon = null;
let quitting = false;
let closePromptOpen = false;
let trayHintShown = false;
let store;
let network;
let ssh;
let updater;
let webMonitor;
let history;
let alertEngine;
let notifier;
let connectedPeer = null;
let connecting = false;
const transfers = new Map();
const sendQueue = [];
let drainingQueue = false;
const MAX_STORED_TRANSFERS = 200;

function snapshot() {
  return {
    info: store.publicInfo,
    pairingCode: store.config.pairingCode,
    receiveDir: store.config.receiveDir,
    peers: network?.peerList || [],
    connectedPeer,
    connecting,
    transfers: [...transfers.values()].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)).slice(0, 60),
    appVersion: app.getVersion(),
    update: updater?.snapshot() || null,
    gpuColumns: Number(store.config.gpuColumns) || 0,
    tempTheme: normalizeTempTheme(store.config.tempTheme),
    sshAvailable: ssh?.available || false,
    sshRefreshSeconds: ssh?.refreshSeconds || 3,
    sshHosts: ssh?.listHosts() || [],
    sshForwards: ssh?.listForwards() || [],
    web: {
      enabled: Boolean(webMonitor?.running),
      configured: Boolean(store.config.webMonitorEnabled),
      port: webMonitor?.port || WEB_PORT,
      urls: webMonitor?.urls || [],
      error: webMonitor?.error || ''
    },
    alerts: normalizeAlertSettings(store.config.alerts),
    history: { retentionDays: Math.round(DEFAULT_RETENTION_MS / (24 * 60 * 60 * 1000)) }
  };
}

function pushState() {
  if (window && !window.isDestroyed()) window.webContents.send('state', snapshot());
}

function getDragIcon() {
  if (dragIcon) return dragIcon;
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  const image = nativeImage.createFromPath(iconPath);
  dragIcon = image.isEmpty() ? image : image.resize({ width: 32, height: 32 });
  return dragIcon;
}

function pruneTransfers() {
  if (transfers.size <= MAX_STORED_TRANSFERS) return;
  const entries = [...transfers.entries()].sort((a, b) => (b[1].startedAt || 0) - (a[1].startedAt || 0));
  const keep = new Set();
  for (const [id, item] of entries) {
    if (['queued', 'sending', 'receiving'].includes(item.status) || keep.size < MAX_STORED_TRANSFERS) {
      keep.add(id);
    }
  }
  for (const id of transfers.keys()) {
    if (!keep.has(id)) transfers.delete(id);
  }
}

function upsertTransfer(update) {
  const previous = transfers.get(update.id) || {};
  const next = {
    ...previous,
    ...update,
    startedAt: previous.startedAt || update.startedAt || Date.now()
  };
  if (update.transferStartedAt) next.transferStartedAt = update.transferStartedAt;
  if (next.direction === 'received') next.savedPath = update.savedPath || previous.savedPath;
  if (next.direction === 'sent') delete next.savedPath;
  transfers.set(update.id, next);
  pruneTransfers();
  pushState();
}

async function drainSendQueue() {
  if (drainingQueue) return;
  drainingQueue = true;
  try {
    while (sendQueue.length > 0 && !quitting) {
      const item = sendQueue.shift();
      if (!item || item.cancelled) continue;
      if (!connectedPeer || connectedPeer.peerId !== item.peer.peerId) {
        upsertTransfer({ id: item.id, direction: 'sent', name: item.name, size: item.size, status: 'failed', error: '连接已断开' });
        continue;
      }
      try {
        await network.sendOne(item.peer, item.file, { id: item.id, startedAt: item.startedAt });
      } catch {
        // sendOne already emitted 'failed' for this transfer; continue with remaining queued files.
      }
    }
  } finally {
    drainingQueue = false;
  }
}

function createWindow() {
  window = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 840,
    minHeight: 660,
    title: 'DeskFlow Drop',
    icon: process.platform === 'darwin' ? undefined : path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: '#eef5f7',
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
  const indexFileUrl = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== indexFileUrl) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.on('closed', () => { window = null; });
  window.on('minimize', () => { if (!quitting) hideToTray(); });
  window.on('close', async (event) => {
    if (quitting) return;
    event.preventDefault();
    const active = [...transfers.values()].some((item) => ['queued', 'sending', 'receiving'].includes(item.status));
    if (!active) {
      hideToTray();
      return;
    }
    if (closePromptOpen) return;
    closePromptOpen = true;
    try {
      const answer = await dialog.showMessageBox(window, {
        type: 'warning',
        buttons: ['继续传输', '仍然退出'],
        defaultId: 0,
        cancelId: 0,
        message: '还有文件正在传输',
        detail: '现在退出会中断传输。未接收完整的临时文件会自动清理。'
      });
      if (answer.response === 1) {
        sendQueue.length = 0;
        transfers.clear();
        quitting = true;
        app.quit();
      }
    } finally {
      closePromptOpen = false;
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
  try {
    await fs.access(info.filePath);
  } catch {
    throw new Error('安装包文件不存在，请重新检查更新');
  }
  const quitSoon = () => {
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, 800);
  };
  if (process.platform === 'win32') {
    // Hand installation to the user: reveal the installer in Explorer and quit so
    // nothing is locked. Double-clicking the one-click installer finishes the update.
    shell.showItemInFolder(info.filePath);
    quitSoon();
    return { action: 'opened' };
  }
  if (process.platform === 'darwin') {
    const error = await shell.openPath(info.filePath);
    if (error) throw new Error(error);
    quitSoon();
    return { action: 'opened' };
  }
  shell.showItemInFolder(info.filePath);
  return { action: 'revealed' };
}

function probePortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      try { server.close(); } catch {}
      resolve(value);
    };
    server.once('error', () => done(false));
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => done(true));
  });
}

async function quickForward(hostId, port) {
  const host = ssh?.hosts.find((item) => item.id === hostId);
  if (!host) throw new Error('主机不存在');
  if (ssh.hostState(hostId).status !== 'online') throw new Error('请先连接该主机');
  const serverPort = Number(port);
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) throw new Error('端口必须是 1–65535');
  const used = new Set(
    ssh.forwardsList
      .filter((rule) => ['127.0.0.1', 'localhost'].includes(rule.bindHost))
      .map((rule) => rule.bindPort)
  );
  let localPort = serverPort;
  for (let attempt = 0; attempt < 200 && localPort <= 65535; attempt += 1, localPort += 1) {
    if (used.has(localPort)) continue;
    if (await probePortFree(localPort)) break;
  }
  if (localPort > 65535) throw new Error('没有找到可用的本地端口');
  const saved = ssh.saveForward({
    hostId,
    name: `快速转发 ${serverPort}`,
    direction: 'local',
    bindHost: '127.0.0.1',
    bindPort: localPort,
    targetHost: '127.0.0.1',
    targetPort: serverPort,
    autoStart: false
  });
  try {
    ssh.startForward(saved.id);
  } catch (error) {
    try { ssh.deleteForward(saved.id); } catch {}
    throw error;
  }
  return { id: saved.id, localPort, serverPort };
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
    const peers = network.discover();
    pushState();
    return peers;
  });
  ipcMain.handle('connection:connect', async (_event, payload) => {
    if (connecting) throw new Error('正在连接，请稍候');
    const peers = network.peerList;
    let peer = peers.find((item) => item.peerId === payload?.peerId)
      || (connectedPeer && connectedPeer.peerId === payload?.peerId ? connectedPeer : null);
    if (!peer && payload?.manualHost) {
      const host = String(payload.manualHost).trim();
      const port = Number(payload.manualPort || store.config.httpPort);
      if (!host) throw new Error('请输入对方的 IP 地址或主机名');
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1–65535');
      peer = { peerId: `manual-${host}`, name: host, host, port, platform: 'unknown' };
    }
    if (!peer) throw new Error('没有找到这台设备，请手动填写 IP 地址');
    const previousPeer = connectedPeer;
    try {
      const nextPeer = await network.connect(peer, payload?.code);
      return nextPeer;
    } catch (error) {
      if (previousPeer && previousPeer.peerId !== peer.peerId && store.config.pairing?.peerId === previousPeer.peerId) {
        connectedPeer = previousPeer;
        pushState();
      } else if (previousPeer && previousPeer.peerId === peer.peerId) {
        connectedPeer = null;
        pushState();
      }
      throw error;
    }
  });
  ipcMain.handle('connection:disconnect', () => {
    connectedPeer = null;
    connecting = false;
    network.cancelAllUploads('连接已断开');
    for (const item of sendQueue) {
      item.cancelled = true;
      upsertTransfer({ id: item.id, status: 'failed', error: '连接已断开' });
    }
    sendQueue.length = 0;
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
    await fs.access(receiveDir, fsSync.constants.W_OK);
    store.update({ receiveDir });
    pushState();
    return receiveDir;
  });
  ipcMain.handle('folder:open-receive', async () => {
    const receiveDir = store.config.receiveDir;
    await fs.mkdir(receiveDir, { recursive: true });
    const error = await shell.openPath(receiveDir);
    if (error) throw new Error(error);
    return true;
  });
  ipcMain.handle('folder:reveal', async (_event, transferId) => {
    const transfer = transfers.get(transferId);
    if (!transfer?.savedPath) return false;
    if (!fsSync.existsSync(transfer.savedPath)) {
      throw new Error('文件已被移动或删除');
    }
    shell.showItemInFolder(transfer.savedPath);
    return true;
  });
  ipcMain.handle('files:send', async (_event, paths) => {
    if (!Array.isArray(paths) || !paths.length || paths.some((item) => typeof item !== 'string')) {
      throw new Error('没有收到可发送的文件');
    }
    if (!connectedPeer || !store.config.pairing?.code) throw new Error('请先连接另一台电脑');
    const peerSnapshot = { ...connectedPeer, code: store.config.pairing.code };
    const accepted = [];
    for (const file of paths) {
      try {
        const stats = await fs.stat(file);
        if (!stats.isFile()) continue;
        accepted.push({ file, size: stats.size });
      } catch {}
    }
    if (!accepted.length) throw new Error('文件夹请先在本地压缩后再发送');
    const baseTime = Date.now();
    accepted.forEach(({ file, size }, index) => {
      const id = crypto.randomUUID();
      const name = path.basename(file);
      const startedAt = baseTime + index;
      const entry = { id, peer: peerSnapshot, file, name, size, startedAt, cancelled: false };
      sendQueue.push(entry);
      upsertTransfer({ id, direction: 'sent', name, size, transferred: 0, startedAt, status: 'queued' });
    });
    drainSendQueue().catch(() => {});
    return accepted.length;
  });
  ipcMain.handle('transfer:cancel', (_event, id) => {
    const transfer = transfers.get(id);
    if (transfer?.status === 'queued') {
      const idx = sendQueue.findIndex((item) => item.id === id);
      if (idx >= 0) {
        sendQueue[idx].cancelled = true;
        sendQueue.splice(idx, 1);
      }
      upsertTransfer({ id, status: 'failed', error: '已取消发送' });
    } else if (transfer?.status === 'sending') {
      if (!network.cancelUpload(id)) upsertTransfer({ id, status: 'failed', error: '已取消发送' });
    } else if (transfer?.status === 'receiving') {
      if (!network.cancelDownload(id)) upsertTransfer({ id, status: 'failed', error: '已取消接收' });
    }
  });
  ipcMain.handle('ssh:host:save', (_event, payload) => ssh.saveHost(payload));
  ipcMain.handle('ssh:host:delete', (_event, hostId) => {
    const result = ssh.deleteHost(hostId);
    history?.removeHost(hostId);
    alertEngine?.reset(hostId);
    return result;
  });
  ipcMain.handle('ssh:connect', (_event, hostId) => ssh.connect(hostId));
  ipcMain.handle('ssh:disconnect', (_event, hostId) => ssh.disconnect(hostId));
  ipcMain.handle('ssh:test', (_event, payload) => ssh.testHost(payload));
  ipcMain.handle('ssh:memory:details', (_event, hostId) => ssh.memoryDetails(hostId));
  ipcMain.handle('ssh:cpu-detail:start', (_event, hostId) => ssh.startCpuDetails(hostId));
  ipcMain.handle('ssh:cpu-detail:stop', (_event, hostId) => ssh.stopCpuDetails(hostId));
  ipcMain.handle('web-monitor:set', async (_event, enabled) => {
    if (enabled) {
      await webMonitor.start();
      store.update({ webMonitorEnabled: true });
    } else {
      store.update({ webMonitorEnabled: false });
      webMonitor.stop();
    }
    pushState();
    return {
      enabled: webMonitor.running,
      configured: Boolean(store.config.webMonitorEnabled),
      port: webMonitor.port,
      urls: webMonitor.urls,
      error: webMonitor.error
    };
  });
  ipcMain.handle('history:get', (_event, payload) => {
    const hostId = String(payload?.hostId || '');
    if (!ssh.listHosts().some((host) => host.id === hostId)) throw new Error('主机不存在');
    const hours = Math.min(168, Math.max(1, Number(payload?.hours) || 24));
    return {
      hours,
      retentionDays: Math.round(DEFAULT_RETENTION_MS / (24 * 60 * 60 * 1000)),
      buckets: history.series(hostId, Date.now() - hours * 60 * 60 * 1000)
    };
  });
  ipcMain.handle('alerts:save', (_event, payload) => {
    const alerts = normalizeAlertSettings(payload);
    store.update({ alerts });
    pushState();
    return alerts;
  });
  ipcMain.handle('alerts:test', (_event, payload) => {
    const settings = normalizeAlertSettings(payload);
    return notifier.send({
      type: 'test',
      host: { name: os.hostname(), address: '' },
      timestamp: new Date().toISOString()
    }, settings);
  });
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
  ipcMain.handle('ssh:forward:quick', (_event, payload) => quickForward(payload?.hostId, payload?.port));
  ipcMain.handle('temp:theme:save', (_event, value) => {
    const theme = normalizeTempTheme(value);
    store.update({ tempTheme: theme });
    pushState();
    return theme;
  });
  ipcMain.handle('shell:open-url', async (_event, url) => {
    let parsed;
    try {
      parsed = new URL(String(url || ''));
    } catch {
      throw new Error('链接无效');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('只支持打开 http/https 链接');
    await shell.openExternal(parsed.href);
    return true;
  });
  ipcMain.handle('ssh:known-hosts:reset', (_event, hostId) => ssh.resetKnownHost(hostId));
  ipcMain.handle('ssh:host:reorder', (_event, order) => ssh.reorderHosts(order));
  ipcMain.handle('ssh:refresh:set', (_event, value) => ssh.setRefreshInterval(value));
  ipcMain.handle('ssh:config:export', async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(window, {
      title: '导出 SSH 配置',
      defaultPath: path.join(app.getPath('downloads'), `deskflow-drop-ssh-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const data = ssh.exportConfig();
    await fs.writeFile(result.filePath, JSON.stringify(data, null, 2), 'utf8');
    return { path: result.filePath, hosts: data.hosts.length, forwards: data.forwards.length };
  });
  ipcMain.handle('ssh:config:import', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '导入 SSH 配置',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    let payload;
    try {
      payload = JSON.parse(await fs.readFile(filePath, 'utf8'));
    } catch {
      throw new Error('无法读取配置文件，请确认是有效的 JSON');
    }
    const summary = ssh.importConfig(payload);
    return { path: filePath, ...summary };
  });
  ipcMain.handle('gpu:columns:save', (_event, value) => {
    const columns = Number(value);
    if (![0, 1, 2, 3, 4].includes(columns)) throw new Error('每行显卡数量无效');
    store.update({ gpuColumns: columns });
    pushState();
    return columns;
  });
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
    const text = String(value ?? '').trim().replace(/\/+$/, '');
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
    const files = ids
      .map((id) => transfers.get(id))
      .filter((item) => item?.status === 'complete' && item.direction === 'received' && item.savedPath && fsSync.existsSync(item.savedPath))
      .map((item) => item.savedPath);
    if (!files.length || !window || window.isDestroyed()) return event.returnValue = false;
    const icon = getDragIcon();
    window.webContents.startDrag({
      ...(files.length === 1 ? { file: files[0] } : { files }),
      icon
    });
    event.returnValue = true;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.on('ready', async () => {
  if (!gotLock) return;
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
  history = new MetricHistory({ filePath: path.join(DATA_DIR, 'metrics-history.json') });
  history.pruneHosts((store.config.sshHosts || []).map((host) => host.id));
  notifier = new AlertNotifier({ getSettings: () => store.config.alerts });
  alertEngine = new AlertEngine({
    getSettings: () => store.config.alerts,
    notify: (event) => {
      notifier.send(event).catch((error) => console.error('Alert notification failed:', error.message));
    }
  });
  ssh = new SshManager(store);
  ssh.on('update', (payload) => {
    if (payload.reason === 'metrics') {
      for (const host of payload.hosts || []) history.record(host.id, host.name, host.metrics);
      alertEngine.evaluate(payload.hosts || []);
    }
    if (window && !window.isDestroyed()) window.webContents.send('ssh:update', payload);
  });
  ssh.on('cpu-detail', (payload) => {
    if (window && !window.isDestroyed()) window.webContents.send('ssh:cpu-detail', payload);
  });
  await ssh.start();
  webMonitor = new WebMonitorServer({
    port: WEB_PORT,
    staticDir: path.join(__dirname, '..', 'web'),
    getState: snapshot,
    getMemory: (hostId) => ssh.memoryDetails(hostId),
    getCpu: (hostId) => ssh.cpuDetails(hostId),
    getHistory: (hostId, hours) => {
      if (!ssh.listHosts().some((host) => host.id === hostId)) throw new Error('主机不存在');
      return {
        hours,
        retentionDays: Math.round(DEFAULT_RETENTION_MS / (24 * 60 * 60 * 1000)),
        buckets: history.series(hostId, Date.now() - hours * 60 * 60 * 1000)
      };
    }
  });
  if (store.config.webMonitorEnabled) {
    webMonitor.start().catch((error) => {
      console.error('Web monitor failed to start:', error.message);
    });
  }
  network = new NetworkService(store);
  network.on('listening', pushState);
  network.on('peers', pushState);
  network.on('connecting', () => { connecting = true; pushState(); });
  network.on('connected', (peer) => { connectedPeer = peer; connecting = false; pushState(); });
  network.on('paired', (peer) => { connectedPeer = peer; pushState(); });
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
    if (store.config.pairing && store.config.pairing.host && store.config.pairing.code) {
      const saved = store.config.pairing;
      network.connect(saved, saved.code).catch(() => {});
    }
  } catch (error) {
    dialog.showErrorBox('无法启动传输服务', `${error.message}\n\n请检查 47821/47822 端口是否被其他程序占用。`);
    app.quit();
  }
});

app.on('second-instance', () => showWindow());

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; updater?.stop(); webMonitor?.stop(); history?.flush(); ssh?.stopAll(); network?.stop(); });
app.on('activate', () => showWindow());
