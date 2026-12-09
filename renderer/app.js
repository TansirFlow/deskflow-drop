'use strict';

const api = window.deskflow;
const $ = (selector) => document.querySelector(selector);
const els = {
  connectionButton: $('#connectionButton'),
  connectionButtonText: $('#connectionButtonText'),
  connectionDialog: $('#connectionDialog'),
  connectionForm: $('#connectionForm'),
  connectionError: $('#connectionError'),
  connectSubmit: $('#connectSubmit'),
  disconnectButton: $('#disconnectButton'),
  ownPairingCode: $('#ownPairingCode'),
  remoteCode: $('#remoteCode'),
  peerList: $('#peerList'),
  manualToggle: $('#manualToggle'),
  manualFields: $('#manualFields'),
  manualHost: $('#manualHost'),
  manualPort: $('#manualPort'),
  dropzone: $('#dropzone'),
  dragTarget: $('#dragTarget'),
  localName: $('#localName'),
  remoteName: $('#remoteName'),
  remoteAction: $('#remoteAction'),
  remoteHint: $('#remoteHint'),
  remoteSurface: $('.remote-surface'),
  receivePath: $('#receivePath'),
  transferList: $('#transferList'),
  transferCount: $('#transferCount'),
  toastRegion: $('#toastRegion')
};

let state = {
  info: { name: '这台电脑', platform: 'unknown' },
  pairingCode: '',
  receiveDir: '',
  peers: [],
  connectedPeer: null,
  connecting: false,
  transfers: []
};
let dragDepth = 0;
let manualMode = false;
let selectedPeerId = '';
const previousStatuses = new Map();

const platformNames = { darwin: 'macOS', win32: 'Windows', linux: 'Linux', unknown: '局域网设备' };

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatRate(bytesPerSecond) {
  return `${formatBytes(bytesPerSecond)}/s`;
}

function formatRemaining(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `剩余 ${Math.ceil(seconds)} 秒`;
  if (seconds < 3600) return `剩余 ${Math.ceil(seconds / 60)} 分钟`;
  return `剩余 ${Math.ceil(seconds / 3600)} 小时`;
}

function maskCode(code) {
  return String(code || '').match(/.{1,4}/g)?.join(' ') || '————————';
}

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  els.toastRegion.append(node);
  setTimeout(() => node.remove(), type === 'error' ? 5200 : 3400);
}

function iconFor(filename) {
  const extension = String(filename).split('.').pop()?.toLowerCase() || '';
  let path = '<path d="M7 3h7l4 4v14H7z"></path><path d="M14 3v5h5"></path>';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg'].includes(extension)) {
    path = '<rect x="4" y="5" width="16" height="15" rx="2"></rect><circle cx="9" cy="10" r="1.5"></circle><path d="m5 18 5-5 3 3 2-2 4 4"></path>';
  } else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension)) {
    path = '<path d="M7 4h10v17H7z"></path><path d="M10 8h4m-4 4h4m-4 4h4"></path>';
  } else if (['mp4', 'mov', 'mkv', 'avi', 'webm'].includes(extension)) {
    path = '<rect x="3" y="6" width="18" height="13" rx="2"></rect><path d="m10 10 5 3-5 3z"></path>';
  } else if (['mp3', 'wav', 'flac', 'aac', 'm4a'].includes(extension)) {
    path = '<path d="M9 17V6l10-2v11"></path><circle cx="6.5" cy="17.5" r="2.5"></circle><circle cx="16.5" cy="15.5" r="2.5"></circle>';
  } else if (['pdf', 'doc', 'docx', 'txt', 'md', 'ppt', 'pptx', 'xls', 'xlsx'].includes(extension)) {
    path = '<path d="M7 3h7l4 4v14H7z"></path><path d="M14 3v5h5M10 12h6m-6 4h6"></path>';
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

function setConnectionUi() {
  const connected = Boolean(state.connectedPeer);
  const peerName = state.connectedPeer?.name || '';
  els.connectionButton.classList.toggle('is-connected', connected);
  els.connectionButton.classList.toggle('is-connecting', state.connecting);
  els.connectionButtonText.textContent = state.connecting ? '正在连接…' : connected ? `已连接 · ${peerName}` : '连接设备';
  els.dropzone.classList.toggle('is-connected', connected);
  els.remoteSurface.classList.toggle('is-ready', connected);
  els.localName.textContent = `${state.info.name || '这台电脑'} · ${platformNames[state.info.platform] || '这台电脑'}`;
  els.remoteName.textContent = connected ? `${peerName} · ${platformNames[state.connectedPeer.platform] || '局域网设备'}` : state.connecting ? '正在建立连接' : '等待连接';
  els.remoteAction.textContent = connected ? '松开文件，即刻送达' : state.connecting ? '正在验证配对码…' : '先连接另一台电脑';
  els.remoteHint.textContent = connected ? '对方会自动保存到接收位置' : '设备会在局域网内自动出现';
  els.dragTarget.textContent = connected ? `发送到 ${peerName}` : '连接后即可发送';
  els.receivePath.textContent = state.receiveDir || '尚未设置';
  els.receivePath.title = state.receiveDir || '';
  els.ownPairingCode.textContent = maskCode(state.pairingCode);
  els.connectSubmit.textContent = state.connecting ? '正在连接…' : connected ? '重新连接' : '连接并开始传输';
  els.connectSubmit.disabled = state.connecting;
  els.disconnectButton.hidden = !connected;
}

function renderPeers() {
  const peers = [...state.peers];
  if (state.connectedPeer && !peers.some((peer) => peer.peerId === state.connectedPeer.peerId)) {
    peers.unshift(state.connectedPeer);
  }
  if (!peers.some((peer) => peer.peerId === selectedPeerId)) {
    selectedPeerId = peers[0]?.peerId || '';
  }
  els.peerList.replaceChildren();
  if (!peers.length) {
    const empty = document.createElement('div');
    empty.className = 'no-peers';
    empty.textContent = '还没有发现其他设备。请确认两台电脑都打开了 DeskFlow Drop，并连接在同一个局域网。';
    els.peerList.append(empty);
    return;
  }
  for (const peer of peers) {
    const label = document.createElement('label');
    label.className = 'peer-option';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'peer';
    radio.value = peer.peerId;
    radio.checked = peer.peerId === selectedPeerId;
    radio.addEventListener('change', () => {
      selectedPeerId = peer.peerId;
      manualMode = false;
      syncManualMode();
    });
    const copy = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = peer.name;
    const detail = document.createElement('small');
    detail.textContent = `${platformNames[peer.platform] || '局域网设备'} · ${peer.host}:${peer.port}`;
    copy.append(name, detail);
    label.append(radio, copy);
    els.peerList.append(label);
  }
}

function syncManualMode() {
  els.manualFields.hidden = !manualMode;
  els.manualToggle.textContent = manualMode ? '收起手动填写' : '没有看到设备？手动填写 IP';
  els.peerList.querySelectorAll('input').forEach((input) => { input.disabled = manualMode; });
}

function progressFor(transfer) {
  const total = Number(transfer.size) || 0;
  const current = Number(transfer.transferred) || 0;
  if (transfer.status === 'complete') return 100;
  if (!total) return 0;
  return Math.max(0, Math.min(100, current / total * 100));
}

function transferDetails(transfer) {
  const total = Number(transfer.size) || 0;
  const current = Number(transfer.transferred) || 0;
  if (transfer.status === 'complete') {
    return {
      message: transfer.direction === 'received' ? '已接收，可拖到 Finder 或资源管理器' : '已送达对方接收目录',
      numbers: formatBytes(total || current)
    };
  }
  if (transfer.status === 'failed') {
    return { message: transfer.error || '传输失败', numbers: total ? formatBytes(total) : '' };
  }
  const elapsed = Math.max((Date.now() - (transfer.startedAt || Date.now())) / 1000, 0.1);
  const speed = current / elapsed;
  const percent = progressFor(transfer);
  const eta = speed > 0 ? (total - current) / speed : Infinity;
  return {
    message: `${transfer.direction === 'sent' ? '正在发送' : '正在接收'} · ${percent.toFixed(0)}%${formatRemaining(eta) ? ` · ${formatRemaining(eta)}` : ''}`,
    numbers: total ? `${formatBytes(current)} / ${formatBytes(total)} · ${formatRate(speed)}` : formatBytes(current)
  };
}

function createTransferRow(transfer) {
  const row = document.createElement('article');
  const isReceived = transfer.direction === 'received';
  row.className = `transfer-row${transfer.status === 'failed' ? ' is-failed' : ''}`;
  row.dataset.id = transfer.id;
  row.draggable = isReceived && transfer.status === 'complete';

  const icon = document.createElement('div');
  icon.className = 'file-icon';
  icon.innerHTML = iconFor(transfer.name);

  const main = document.createElement('div');
  main.className = 'transfer-main';
  const titleRow = document.createElement('div');
  titleRow.className = 'transfer-title-row';
  const name = document.createElement('span');
  name.className = 'transfer-name';
  name.textContent = transfer.name || '未命名文件';
  name.title = transfer.name || '';
  const badge = document.createElement('span');
  badge.className = `direction-badge ${isReceived ? 'received' : ''}`;
  badge.textContent = isReceived ? '接收' : '发送';
  titleRow.append(name, badge);
  const detail = document.createElement('div');
  detail.className = 'transfer-detail';
  const message = document.createElement('span');
  message.className = 'transfer-message';
  const numbers = document.createElement('span');
  numbers.className = 'transfer-numbers';
  const info = transferDetails(transfer);
  message.textContent = info.message;
  message.title = info.message;
  numbers.textContent = info.numbers;
  detail.append(message, numbers);
  main.append(titleRow, detail);

  if (['sending', 'receiving'].includes(transfer.status)) {
    const track = document.createElement('div');
    track.className = 'progress-track';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${progressFor(transfer)}%`;
    track.append(fill);
    main.append(track);
  }

  const actions = document.createElement('div');
  actions.className = 'transfer-actions';
  if (transfer.status === 'complete' && isReceived) {
    const grip = document.createElement('span');
    grip.className = 'drag-grip';
    grip.setAttribute('aria-hidden', 'true');
    grip.textContent = '⠿';
    const locate = document.createElement('button');
    locate.type = 'button';
    locate.className = 'row-button';
    locate.textContent = '定位';
    locate.addEventListener('click', () => api.reveal(transfer.id));
    actions.append(grip, locate);
  } else if (transfer.status === 'sending') {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'row-button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => api.cancel(transfer.id));
    actions.append(cancel);
  } else if (transfer.status === 'complete') {
    const done = document.createElement('span');
    done.className = 'direction-badge received';
    done.textContent = '完成';
    actions.append(done);
  }
  row.append(icon, main, actions);

  row.addEventListener('dragstart', (event) => {
    if (!row.draggable) return event.preventDefault();
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('application/x-deskflow-transfer', transfer.id);
    const started = api.dragOut([transfer.id]);
    if (!started) event.preventDefault();
  });
  return row;
}

function renderTransfers() {
  const transfers = state.transfers.filter((item) => item.status && item.name);
  els.transferCount.textContent = transfers.length ? `${transfers.length} 个文件` : '还没有文件';
  els.transferList.replaceChildren();
  if (!transfers.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12m-4-4 4 4 4-4M5 19h14"></path></svg>';
    const copy = document.createElement('span');
    copy.textContent = '发送或接收的文件会出现在这里';
    empty.append(copy);
    els.transferList.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const transfer of transfers) fragment.append(createTransferRow(transfer));
  els.transferList.append(fragment);
}

function renderState() {
  setConnectionUi();
  if (els.connectionDialog.open) renderPeers();
  renderTransfers();
  for (const transfer of state.transfers) {
    const previous = previousStatuses.get(transfer.id);
    if (previous && previous !== transfer.status && transfer.status === 'complete') {
      toast(transfer.direction === 'received' ? `已接收：${transfer.name}` : `已送达：${transfer.name}`, 'success');
    }
    if (previous && previous !== transfer.status && transfer.status === 'failed' && transfer.name) {
      toast(`${transfer.name}：${transfer.error || '传输失败'}`, 'error');
    }
    previousStatuses.set(transfer.id, transfer.status);
  }
}

function openConnectionDialog() {
  els.connectionError.textContent = '';
  els.connectionDialog.showModal();
  renderPeers();
  setTimeout(() => els.remoteCode.focus(), 50);
}

async function sendPaths(paths) {
  if (!paths?.length) return;
  if (!state.connectedPeer) {
    openConnectionDialog();
    toast('先连接另一台电脑，再发送文件');
    return;
  }
  try {
    const count = await api.sendFiles(paths);
    toast(`已加入发送队列：${count} 个文件`);
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function chooseAndSend() {
  if (!state.connectedPeer) return openConnectionDialog();
  try {
    const files = await api.chooseFiles();
    await sendPaths(files);
  } catch (error) {
    toast(error.message, 'error');
  }
}

function bindEvents() {
  els.connectionButton.addEventListener('click', openConnectionDialog);
  $('#minimizeButton').addEventListener('click', () => api.minimize());
  $('#closeButton').addEventListener('click', () => api.close());
  $('#changeFolderButton').addEventListener('click', async () => {
    try {
      const folder = await api.chooseFolder();
      if (folder) toast(`接收位置已更改：${folder}`, 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
  $('#chooseFilesButton').addEventListener('click', chooseAndSend);
  els.dropzone.addEventListener('click', chooseAndSend);
  els.dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseAndSend();
    }
  });

  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    els.dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
  }
  els.dropzone.addEventListener('dragenter', (event) => {
    dragDepth += 1;
    if (event.dataTransfer.types.includes('Files')) els.dropzone.classList.add('is-dragging');
  });
  els.dropzone.addEventListener('dragover', (event) => {
    event.dataTransfer.dropEffect = state.connectedPeer ? 'copy' : 'none';
  });
  els.dropzone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.dropzone.classList.remove('is-dragging');
  });
  els.dropzone.addEventListener('drop', (event) => {
    dragDepth = 0;
    els.dropzone.classList.remove('is-dragging');
    const paths = [...event.dataTransfer.files].map((file) => api.pathForFile(file)).filter(Boolean);
    sendPaths(paths);
  });
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());

  els.connectionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.connectionError.textContent = '';
    const peerId = manualMode ? '' : selectedPeerId;
    if (!manualMode && !peerId) {
      els.connectionError.textContent = '请选择一台设备，或手动填写 IP 地址';
      return;
    }
    try {
      const peer = await api.connect({
        peerId,
        code: els.remoteCode.value,
        manualHost: manualMode ? els.manualHost.value.trim() : '',
        manualPort: manualMode ? Number(els.manualPort.value) : undefined
      });
      els.connectionDialog.close();
      els.remoteCode.value = '';
      toast(`已连接 ${peer.name}，可以开始传文件了`, 'success');
    } catch (error) {
      els.connectionError.textContent = error.message;
    }
  });
  els.disconnectButton.addEventListener('click', async () => {
    await api.disconnect();
    state.connectedPeer = null;
    els.connectionDialog.close();
    renderState();
    toast('已断开连接');
  });
  els.manualToggle.addEventListener('click', () => {
    manualMode = !manualMode;
    syncManualMode();
    if (manualMode) setTimeout(() => els.manualHost.focus(), 0);
  });
  $('#refreshPeersButton').addEventListener('click', async () => {
    try {
      const peers = await api.refreshPeers();
      state.peers = peers;
      renderPeers();
      toast(peers.length ? `发现 ${peers.length} 台设备` : '暂未发现设备，请确认对方已打开应用');
    } catch (error) { toast(error.message, 'error'); }
  });
  $('#copyCodeButton').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.pairingCode);
      $('#copyCodeButton').textContent = '已复制';
      setTimeout(() => { $('#copyCodeButton').textContent = '复制'; }, 1600);
    } catch {
      toast('无法访问剪贴板，请手动选择配对码复制', 'error');
    }
  });
  $('#helpButton').addEventListener('click', () => $('#helpDialog').showModal());
  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => document.getElementById(button.dataset.close).close());
  });
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  });
}

async function start() {
  document.body.dataset.platform = state.info.platform;
  bindEvents();
  renderState();
  if (!api) {
    toast('请在 Electron 桌面应用中使用此工具', 'error');
    return;
  }
  try {
    state = await api.getState();
    document.body.dataset.platform = state.info.platform;
    selectedPeerId = state.connectedPeer?.peerId || '';
    renderState();
    api.onState((next) => {
      state = next;
      if (!els.connectionDialog.open) selectedPeerId = next.connectedPeer?.peerId || selectedPeerId;
      renderState();
    });
  } catch (error) {
    toast(`读取应用状态失败：${error.message}`, 'error');
  }
}

start();
