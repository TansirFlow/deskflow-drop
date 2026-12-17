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
  dragTitle: $('#dragTitle'),
  dragTarget: $('#dragTarget'),
  localName: $('#localName'),
  remoteName: $('#remoteName'),
  remoteAction: $('#remoteAction'),
  remoteHint: $('#remoteHint'),
  remoteSurface: $('.remote-surface'),
  receivePath: $('#receivePath'),
  transferList: $('#transferList'),
  transferCount: $('#transferCount'),
  toastRegion: $('#toastRegion'),
  pageTabs: document.querySelectorAll('.page-tab'),
  addSshHostButton: $('#addSshHostButton'),
  sshEmptyAddButton: $('#sshEmptyAddButton'),
  exportSshConfigButton: $('#exportSshConfigButton'),
  importSshConfigButton: $('#importSshConfigButton'),
  sshRefreshSelect: $('#sshRefreshSelect'),
  sshAvailability: $('#sshAvailability'),
  sshHostList: $('#sshHostList'),
  sshEmpty: $('#sshEmpty'),
  sshDetailContent: $('#sshDetailContent'),
  sshHostAddress: $('#sshHostAddress'),
  sshHostName: $('#sshHostName'),
  sshConnectButton: $('#sshConnectButton'),
  sshEditHostButton: $('#sshEditHostButton'),
  sshDeleteHostButton: $('#sshDeleteHostButton'),
  tempThemeButton: $('#tempThemeButton'),
  sshHostError: $('#sshHostError'),
  sshResetHostKeyButton: $('#sshResetHostKeyButton'),
  sshStatusDot: $('#sshStatusDot'),
  sshStatusText: $('#sshStatusText'),
  sshHostMeta: $('#sshHostMeta'),
  sshLoadRing: $('#sshLoadRing'),
  sshLoadDetail: $('#sshLoadDetail'),
  sshCpuCard: $('#sshCpuCard'),
  sshCpuRing: $('#sshCpuRing'),
  sshCpuTemp: $('#sshCpuTemp'),
  sshCpuDetail: $('#sshCpuDetail'),
  sshMemoryCard: $('#sshMemoryCard'),
  sshMemoryRing: $('#sshMemoryRing'),
  sshMemoryDetail: $('#sshMemoryDetail'),
  sshAlertsButton: $('#sshAlertsButton'),
  sshHistoryButton: $('#sshHistoryButton'),
  historyDialog: $('#historyDialog'),
  historyRanges: $('#historyRanges'),
  historyMeta: $('#historyMeta'),
  historyLegend: $('#historyLegend'),
  historyPercentChart: $('#historyPercentChart'),
  historyTempChart: $('#historyTempChart'),
  historyEmpty: $('#historyEmpty'),
  alertsDialog: $('#alertsDialog'),
  alertsForm: $('#alertsForm'),
  alertsEnabled: $('#alertsEnabled'),
  alertCpuEnabled: $('#alertCpuEnabled'),
  alertCpuThreshold: $('#alertCpuThreshold'),
  alertCpuDuration: $('#alertCpuDuration'),
  alertMemoryEnabled: $('#alertMemoryEnabled'),
  alertMemoryThreshold: $('#alertMemoryThreshold'),
  alertMemoryDuration: $('#alertMemoryDuration'),
  alertDiskEnabled: $('#alertDiskEnabled'),
  alertDiskThreshold: $('#alertDiskThreshold'),
  alertDiskDuration: $('#alertDiskDuration'),
  alertTempEnabled: $('#alertTempEnabled'),
  alertTempThreshold: $('#alertTempThreshold'),
  alertTempDuration: $('#alertTempDuration'),
  alertOfflineEnabled: $('#alertOfflineEnabled'),
  alertOfflineDuration: $('#alertOfflineDuration'),
  alertSystemChannel: $('#alertSystemChannel'),
  alertWebhookEnabled: $('#alertWebhookEnabled'),
  alertWebhookUrl: $('#alertWebhookUrl'),
  alertSmtpEnabled: $('#alertSmtpEnabled'),
  alertSmtpHost: $('#alertSmtpHost'),
  alertSmtpPort: $('#alertSmtpPort'),
  alertSmtpSecure: $('#alertSmtpSecure'),
  alertSmtpUser: $('#alertSmtpUser'),
  alertSmtpPassword: $('#alertSmtpPassword'),
  alertSmtpFrom: $('#alertSmtpFrom'),
  alertSmtpTo: $('#alertSmtpTo'),
  alertsError: $('#alertsError'),
  alertsTestStatus: $('#alertsTestStatus'),
  testAlertsButton: $('#testAlertsButton'),
  saveAlertsButton: $('#saveAlertsButton'),
  sshDiskCard: $('#sshDiskCard'),
  sshDiskRing: $('#sshDiskRing'),
  sshDiskDetail: $('#sshDiskDetail'),
  diskDialog: $('#diskDialog'),
  diskMeta: $('#diskMeta'),
  diskList: $('#diskList'),
  diskViewButtons: document.querySelectorAll('[data-disk-view]'),
  memoryDialog: $('#memoryDialog'),
  memoryDialogMeta: $('#memoryDialogMeta'),
  memoryDimmList: $('#memoryDimmList'),
  memoryControllerList: $('#memoryControllerList'),
  cpuDialog: $('#cpuDialog'),
  cpuLoadSummary: $('#cpuLoadSummary'),
  cpuModelCard: $('#cpuModelCard'),
  cpuModelName: $('#cpuModelName'),
  cpuDialogMeta: $('#cpuDialogMeta'),
  cpuCoreList: $('#cpuCoreList'),
  cpuProcList: $('#cpuProcList'),
  sshGpuCard: $('#sshGpuCard'),
  sshGpuValue: $('#sshGpuValue'),
  sshGpuColumnsSelect: $('#sshGpuColumnsSelect'),
  sshGpuGrid: $('#sshGpuGrid'),
  sshMetricNote: $('#sshMetricNote'),
  sshForwardCount: $('#sshForwardCount'),
  addSshForwardButton: $('#addSshForwardButton'),
  quickForwardPort: $('#quickForwardPort'),
  quickForwardButton: $('#quickForwardButton'),
  tempThemeDialog: $('#tempThemeDialog'),
  tempWarnAt: $('#tempWarnAt'),
  tempDangerAt: $('#tempDangerAt'),
  tempNormalColor: $('#tempNormalColor'),
  tempWarnColor: $('#tempWarnColor'),
  tempDangerColor: $('#tempDangerColor'),
  tempThemeError: $('#tempThemeError'),
  tempThemeSaveButton: $('#tempThemeSaveButton'),
  sshForwardList: $('#sshForwardList'),
  sshHostDialog: $('#sshHostDialog'),
  sshHostForm: $('#sshHostForm'),
  sshHostDialogTitle: $('#sshHostDialogTitle'),
  sshHostDialogKicker: $('#sshHostDialogKicker'),
  sshHostNameInput: $('#sshHostNameInput'),
  sshHostAddressInput: $('#sshHostAddressInput'),
  sshHostPortInput: $('#sshHostPortInput'),
  sshHostUserInput: $('#sshHostUserInput'),
  sshHostJumpInput: $('#sshHostJumpInput'),
  sshHostGpuUserInput: $('#sshHostGpuUserInput'),
  sshHostAutoConnect: $('#sshHostAutoConnect'),
  sshAuthType: $('#sshAuthType'),
  sshKeyField: $('#sshKeyField'),
  sshKeyPathInput: $('#sshKeyPathInput'),
  chooseSshKeyButton: $('#chooseSshKeyButton'),
  sshHostFormError: $('#sshHostFormError'),
  sshTestButton: $('#sshTestButton'),
  sshHostSubmit: $('#sshHostSubmit'),
  sshForwardDialog: $('#sshForwardDialog'),
  sshForwardForm: $('#sshForwardForm'),
  sshForwardDialogTitle: $('#sshForwardDialogTitle'),
  sshForwardDialogKicker: $('#sshForwardDialogKicker'),
  sshForwardNameInput: $('#sshForwardNameInput'),
  sshForwardDirection: $('#sshForwardDirection'),
  sshForwardHint: $('#sshForwardHint'),
  sshForwardBindHost: $('#sshForwardBindHost'),
  sshForwardBindPort: $('#sshForwardBindPort'),
  sshForwardTargetHost: $('#sshForwardTargetHost'),
  sshForwardTargetPort: $('#sshForwardTargetPort'),
  sshForwardAutoStart: $('#sshForwardAutoStart'),
  sshForwardFormError: $('#sshForwardFormError'),
  sshForwardSubmit: $('#sshForwardSubmit'),
  sshHostKeyDialog: $('#sshHostKeyDialog'),
  sshHostKeyTitle: $('#sshHostKeyTitle'),
  sshHostKeyIntro: $('#sshHostKeyIntro'),
  sshHostKeyTarget: $('#sshHostKeyTarget'),
  sshHostKeyJumpRow: $('#sshHostKeyJumpRow'),
  sshHostKeyJump: $('#sshHostKeyJump'),
  sshHostKeyFingerprint: $('#sshHostKeyFingerprint'),
  sshHostKeyError: $('#sshHostKeyError'),
  sshHostKeyResetButton: $('#sshHostKeyResetButton'),
  gpuProcessDialog: $('#gpuProcessDialog'),
  gpuProcessTitle: $('#gpuProcessTitle'),
  gpuProcessMeta: $('#gpuProcessMeta'),
  gpuProcessList: $('#gpuProcessList'),
  appVersion: $('#appVersion'),
  updateStatusText: $('#updateStatusText'),
  checkUpdatesButton: $('#checkUpdatesButton'),
  webMonitorStatus: $('#webMonitorStatus'),
  webMonitorUrls: $('#webMonitorUrls'),
  webMonitorToggle: $('#webMonitorToggle'),
  updateProgressTrack: $('#updateProgressTrack'),
  updateProgressFill: $('#updateProgressFill'),
  updateActions: $('#updateActions'),
  installUpdateButton: $('#installUpdateButton'),
  openReleaseButton: $('#openReleaseButton'),
  updateProxySelect: $('#updateProxySelect'),
  updateProxyInput: $('#updateProxyInput'),
  saveUpdateProxyButton: $('#saveUpdateProxyButton'),
  updateProxyHint: $('#updateProxyHint'),
  notesInput: $('#notesInput'),
  notesStatus: $('#notesStatus'),
  notesMeta: $('#notesMeta'),
  copyNotesButton: $('#copyNotesButton'),
  clearNotesButton: $('#clearNotesButton')
};

let state = {
  info: { name: '这台电脑', platform: 'unknown' },
  pairingCode: '',
  receiveDir: '',
  peers: [],
  connectedPeer: null,
  connecting: false,
  transfers: [],
  sshAvailable: false,
  sshRefreshSeconds: 3,
  sshHosts: [],
  sshForwards: [],
  appVersion: '',
  update: null,
  web: { enabled: false, configured: false, port: 18765, urls: [], error: '' },
  alerts: null,
  history: { retentionDays: 7 },
  gpuColumns: 0,
  tempTheme: { warnAt: 65, dangerAt: 80, normal: '#21a179', warn: '#f2994a', danger: '#e05a54' }
};
let dragDepth = 0;
let manualMode = false;
let selectedPeerId = '';
let sshSelectedId = '';
let sshHostDragActive = false;
let cpuDetailMetrics = null;
let cpuDetailHostId = '';
let sshEditingId = '';
let sshForwardEditingId = '';
let sshHostKeySelectedId = '';
let lastUpdateStatus = '';
let lastUpdateSignature = '';
let lastSyncedProxy = null;
let diskViewMode = 'mounts';
let manualUpdateCheck = false;
let initialStateLoaded = false;
let notesSaveTimer = null;
let notesLoaded = false;
let gpuProcessIndex = null;
let notesDirty = false;
let notesPendingSave = false;
const hostKeyPrompted = new Map();
const previousStatuses = new Map();
const transferSpeeds = new Map();
const transferRows = new Map();
const gpuCards = new Map();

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
  els.dragTitle.textContent = connected ? '松开，立即发送' : '先连接设备再发送';
  els.dragTarget.textContent = connected ? `发送到 ${peerName}` : '松开后将弹出设备连接窗口';
  els.receivePath.textContent = state.receiveDir || '尚未设置';
  els.receivePath.title = state.receiveDir || '';
  els.ownPairingCode.textContent = maskCode(state.pairingCode);
  els.connectSubmit.textContent = state.connecting ? '正在连接…' : connected ? '重新连接' : '连接并开始传输';
  els.connectSubmit.disabled = state.connecting;
  els.connectSubmit.setAttribute('aria-busy', String(state.connecting));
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
    radio.disabled = manualMode;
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

function smoothedSpeed(transfer) {
  const current = Number(transfer.transferred) || 0;
  const now = Date.now();
  const sample = transferSpeeds.get(transfer.id);
  const startedAt = transfer.transferStartedAt || transfer.startedAt || now;
  const elapsedTotal = Math.max((now - startedAt) / 1000, 0.1);
  const avgSpeed = current / elapsedTotal;
  if (!sample) {
    transferSpeeds.set(transfer.id, { bytes: current, at: now, ema: avgSpeed });
    return avgSpeed;
  }
  const dt = (now - sample.at) / 1000;
  if (dt >= 0.25 && current >= sample.bytes) {
    const instant = (current - sample.bytes) / dt;
    sample.ema = sample.ema > 0 ? sample.ema * 0.65 + instant * 0.35 : instant;
    sample.bytes = current;
    sample.at = now;
  }
  return sample.ema > 0 ? sample.ema : avgSpeed;
}

function transferDetails(transfer) {
  const total = Number(transfer.size) || 0;
  const current = Number(transfer.transferred) || 0;
  if (transfer.status === 'queued') {
    return { message: '排队等待发送…', numbers: total ? formatBytes(total) : '' };
  }
  if (transfer.status === 'complete') {
    return {
      message: transfer.direction === 'received' ? '已接收，可拖到 Finder 或资源管理器' : '已送达对方接收目录',
      numbers: formatBytes(total || current)
    };
  }
  if (transfer.status === 'failed') {
    return { message: transfer.error || '传输失败', numbers: total ? formatBytes(total) : '' };
  }
  const speed = smoothedSpeed(transfer);
  const percent = progressFor(transfer);
  const eta = speed > 0 && total > current ? (total - current) / speed : Infinity;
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
  row.dataset.status = transfer.status;
  row.dataset.direction = transfer.direction;
  row.dataset.name = transfer.name || '';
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

  let fill = null;
  if (['sending', 'receiving'].includes(transfer.status)) {
    const track = document.createElement('div');
    track.className = 'progress-track';
    fill = document.createElement('div');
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
    locate.addEventListener('click', () => {
      api.reveal(transfer.id).catch((error) => toast(error.message, 'error'));
    });
    actions.append(grip, locate);
  } else if (['queued', 'sending', 'receiving'].includes(transfer.status)) {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'row-button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      api.cancel(transfer.id).catch((error) => toast(error.message, 'error'));
    });
    actions.append(cancel);
  } else if (transfer.status === 'complete') {
    const done = document.createElement('span');
    done.className = 'direction-badge received';
    done.textContent = '完成';
    actions.append(done);
  }
  row.append(icon, main, actions);
  row._refs = { message, numbers, fill };

  row.addEventListener('dragstart', (event) => {
    if (!row.draggable) return event.preventDefault();
    event.preventDefault();
    const started = api.dragOut([transfer.id]);
    if (!started) toast('文件已被移动或删除，无法拖出', 'error');
  });
  return row;
}

function updateTransferRow(row, transfer) {
  const info = transferDetails(transfer);
  const refs = row._refs;
  if (refs.message.textContent !== info.message) {
    refs.message.textContent = info.message;
    refs.message.title = info.message;
  }
  if (refs.numbers.textContent !== info.numbers) {
    refs.numbers.textContent = info.numbers;
  }
  if (refs.fill) {
    refs.fill.style.width = `${progressFor(transfer)}%`;
  }
}

function renderTransfers() {
  const transfers = state.transfers.filter((item) => item.status && item.name);
  els.transferCount.textContent = transfers.length ? `${transfers.length} 个文件` : '还没有文件';
  if (!transfers.length) {
    transferRows.clear();
    if (!els.transferList.querySelector('.empty-state')) {
      els.transferList.replaceChildren();
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12m-4-4 4 4 4-4M5 19h14"></path></svg>';
      const copy = document.createElement('span');
      copy.textContent = '发送或接收的文件会出现在这里';
      empty.append(copy);
      els.transferList.append(empty);
    }
    return;
  }
  const empty = els.transferList.querySelector('.empty-state');
  if (empty) empty.remove();

  const seen = new Set();
  let cursor = els.transferList.firstElementChild;
  for (const transfer of transfers) {
    seen.add(transfer.id);
    let row = transferRows.get(transfer.id);
    const needsRebuild = !row
      || row.dataset.status !== transfer.status
      || row.dataset.direction !== transfer.direction
      || row.dataset.name !== (transfer.name || '');
    if (needsRebuild) {
      const fresh = createTransferRow(transfer);
      if (row && row.parentNode === els.transferList) {
        row.replaceWith(fresh);
        if (cursor === row) cursor = fresh;
      }
      row = fresh;
      transferRows.set(transfer.id, row);
    } else {
      updateTransferRow(row, transfer);
    }
    if (cursor !== row) {
      els.transferList.insertBefore(row, cursor);
    } else {
      cursor = cursor.nextElementSibling;
    }
  }
  for (const [id, row] of transferRows) {
    if (!seen.has(id)) {
      row.remove();
      transferRows.delete(id);
    }
  }
}

function renderState() {
  setConnectionUi();
  renderWebMonitor();
  if (els.connectionDialog.open) renderPeers();
  renderTransfers();
  const activeIds = new Set();
  for (const transfer of state.transfers) {
    activeIds.add(transfer.id);
    const previous = previousStatuses.get(transfer.id);
    const shouldToast = (previous && previous !== transfer.status) || (!previous && initialStateLoaded);
    if (shouldToast && transfer.status === 'complete') {
      toast(transfer.direction === 'received' ? `已接收：${transfer.name}` : `已送达：${transfer.name}`, 'success');
    }
    if (shouldToast && transfer.status === 'failed' && transfer.name) {
      toast(`${transfer.name}：${transfer.error || '传输失败'}`, 'error');
    }
    if (!['sending', 'receiving'].includes(transfer.status)) transferSpeeds.delete(transfer.id);
    previousStatuses.set(transfer.id, transfer.status);
  }
  for (const id of previousStatuses.keys()) {
    if (!activeIds.has(id)) {
      previousStatuses.delete(id);
      transferSpeeds.delete(id);
    }
  }
}

function setPage(page) {
  document.body.dataset.page = page;
  try { localStorage.setItem('dfd.page', page); } catch {}
  for (const tab of els.pageTabs) {
    tab.classList.toggle('is-active', tab.dataset.pageTarget === page);
  }
  const caption = document.querySelector('.titlebar-caption');
  if (caption) {
    caption.textContent = page === 'ssh' ? '远程主机管理' : page === 'notes' ? '快捷记事本' : '局域网文件投递';
  }
  if (page === 'ssh') renderSsh();
  if (page === 'notes') setTimeout(() => els.notesInput.focus(), 50);
}

function selectedSshHost() {
  return state.sshHosts.find((host) => host.id === sshSelectedId) || null;
}

function closeHostDetailDialogs() {
  if (els.cpuDialog.open) els.cpuDialog.close();
  if (els.memoryDialog.open) els.memoryDialog.close();
}

function sshStatusLabel(status) {
  return { offline: '未连接', connecting: '连接中', online: '在线', error: '失败' }[status] || status;
}

function renderSsh() {
  syncSshRefreshSelect();
  renderSshHosts();
  renderSshDetail();
}

function syncSshRefreshSelect() {
  const seconds = Number(state.sshRefreshSeconds) || 3;
  if (els.sshRefreshSelect.value !== String(seconds)) {
    els.sshRefreshSelect.value = String(seconds);
  }
}

function sshHostDomIds() {
  if (!els.sshHostList) return [];
  return [...els.sshHostList.querySelectorAll('.ssh-host-item')].map((node) => node.dataset.id).filter(Boolean);
}

function bindSshHostReorder(item) {
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let originalOrder = [];
  let suppressClickTimer = null;

  const releaseCapture = (activePointer) => {
    if (activePointer !== null && item.hasPointerCapture?.(activePointer)) {
      try { item.releasePointerCapture(activePointer); } catch {}
    }
  };

  const finish = async (commit) => {
    if (pointerId === null) return;
    const activePointer = pointerId;
    pointerId = null;
    releaseCapture(activePointer);
    if (!dragging) return;
    dragging = false;
    item.classList.remove('is-dragging');
    els.sshHostList.classList.remove('is-sorting');
    document.body.classList.remove('is-sorting-ssh-host');
    const ids = sshHostDomIds();
    const changed = ids.length === originalOrder.length && ids.some((id, index) => id !== originalOrder[index]);
    if (!commit || !changed) {
      sshHostDragActive = false;
      renderSshHosts();
      return;
    }
    const blockClick = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', blockClick, true);
    clearTimeout(suppressClickTimer);
    suppressClickTimer = setTimeout(() => window.removeEventListener('click', blockClick, true), 80);
    try {
      await api.reorderSshHosts(ids);
      const byId = new Map(state.sshHosts.map((host) => [host.id, host]));
      state.sshHosts = ids.map((id) => byId.get(id)).filter(Boolean);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      sshHostDragActive = false;
    }
    renderSsh();
  };

  item.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.isPrimary === false || pointerId !== null) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    dragging = false;
    originalOrder = sshHostDomIds();
    try { item.setPointerCapture(pointerId); } catch {}
  });

  item.addEventListener('pointermove', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    if (!dragging) {
      if (Math.abs(event.clientY - startY) < 6 && Math.abs(event.clientX - startX) < 6) return;
      dragging = true;
      sshHostDragActive = true;
      item.classList.add('is-dragging');
      els.sshHostList.classList.add('is-sorting');
      document.body.classList.add('is-sorting-ssh-host');
    }
    event.preventDefault();
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.ssh-host-item');
    if (!under || under === item || !els.sshHostList.contains(under)) return;
    const rect = under.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    if (after) els.sshHostList.insertBefore(item, under.nextSibling);
    else els.sshHostList.insertBefore(item, under);
  });

  item.addEventListener('pointerup', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    finish(true);
  });
  item.addEventListener('pointercancel', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    finish(false);
  });
  item.addEventListener('lostpointercapture', (event) => {
    if (pointerId !== null && event.pointerId === pointerId && dragging) finish(true);
  });
}

function renderSshHosts() {
  if (!els.sshHostList || sshHostDragActive) return;
  els.sshAvailability.hidden = state.sshAvailable;
  if (!state.sshAvailable) {
    els.sshAvailability.textContent = '未找到 ssh 命令。macOS 通常自带；Windows 请在“设置 → 应用 → 可选功能”中安装 OpenSSH 客户端。';
  }
  if (!state.sshHosts.some((host) => host.id === sshSelectedId)) {
    sshSelectedId = state.sshHosts[0]?.id || '';
  }
  els.sshHostList.replaceChildren();
  if (!state.sshHosts.length) {
    const empty = document.createElement('div');
    empty.className = 'ssh-host-empty';
    empty.textContent = '还没有主机，点击「添加」开始。';
    els.sshHostList.append(empty);
    return;
  }
  for (const host of state.sshHosts) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `ssh-host-item${host.id === sshSelectedId ? ' is-active' : ''}`;
    item.dataset.id = host.id;
    const dot = document.createElement('span');
    dot.className = `status-dot ${host.status}`;
    const copy = document.createElement('span');
    copy.className = 'ssh-host-copy';
    const name = document.createElement('strong');
    name.textContent = host.name;
    const address = document.createElement('small');
    address.textContent = `${host.username ? `${host.username}@` : ''}${host.host}:${host.port}`;
    copy.append(name, address);
    const composite = compositeLoad(host.metrics);
    const load = document.createElement('span');
    load.className = 'ssh-host-load';
    if (composite === null) {
      load.textContent = '—';
    } else {
      load.textContent = `${Math.round(composite)}%`;
      load.style.color = ringTextColor(composite);
      load.title = `综合负载 ${Math.round(composite)}%`;
    }
    const status = document.createElement('span');
    status.className = 'ssh-host-status';
    status.textContent = sshStatusLabel(host.status);
    const grip = document.createElement('span');
    grip.className = 'ssh-drag-grip';
    grip.textContent = '⋮⋮';
    grip.title = '拖动排序';
    item.append(dot, copy, load, status, grip);
    item.addEventListener('click', () => {
      if (host.id !== sshSelectedId) closeHostDetailDialogs();
      sshSelectedId = host.id;
      try { localStorage.setItem('dfd.sshHost', host.id); } catch {}
      renderSsh();
    });
    grip.addEventListener('click', (event) => event.stopPropagation());
    bindSshHostReorder(item);
    els.sshHostList.append(item);
  }
}

function renderSshDetail() {
  if (!els.sshDetailContent) return;
  const host = selectedSshHost();
  if (!host) {
    els.sshEmpty.hidden = false;
    els.sshDetailContent.hidden = true;
    return;
  }
  els.sshEmpty.hidden = true;
  els.sshDetailContent.hidden = false;
  els.sshHostName.textContent = host.name;
  els.sshHostAddress.textContent = `${host.username ? `${host.username}@` : ''}${host.host}:${host.port}`;
  updateSshStatus(host);
  updateMetricCards(host.metrics);
  renderSshForwards(host);
}

function updateSshStatus(host) {
  els.sshStatusDot.className = `status-dot ${host.status}`;
  els.sshStatusText.textContent = sshStatusLabel(host.status);
  const auth = host.authType === 'agent' ? 'ssh-agent' : '私钥认证';
  const via = host.jump ? ` · 跳板 ${host.jump}` : '';
  const auto = host.autoConnect ? ' · 启动自动连接' : '';
  const refreshSeconds = Math.max(1, Math.min(60, Number(state.sshRefreshSeconds) || 3));
  els.sshHostMeta.textContent = `${host.status === 'online' ? `${auth} · 每 ${refreshSeconds} 秒刷新` : auth}${via}${auto}`;
  els.sshHostError.textContent = host.error || '';
  els.sshHostError.classList.toggle('is-visible', Boolean(host.error));
  const hostKeyError = host.errorInfo?.type === 'hostkey' || /(指纹|IDENTIFICATION|Host key)/i.test(host.error || '');
  els.sshResetHostKeyButton.hidden = !hostKeyError;
  els.sshConnectButton.textContent = host.status === 'online' ? '断开连接' : host.status === 'connecting' ? '取消连接' : '连接';
  els.sshConnectButton.disabled = !state.sshAvailable && !['online', 'connecting'].includes(host.status);
  els.sshConnectButton.title = state.sshAvailable ? '' : '未找到 ssh 命令';
  els.addSshForwardButton.disabled = false;
  els.quickForwardButton.disabled = host.status !== 'online';
  els.quickForwardPort.disabled = host.status !== 'online';
}

function hexToRgba(hex, alpha) {
  const text = String(hex || '').replace('#', '');
  if (text.length !== 6) return 'transparent';
  const value = Number.parseInt(text, 16);
  if (!Number.isFinite(value)) return 'transparent';
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function tempColorFor(value) {
  if (!Number.isFinite(value)) return null;
  const theme = state.tempTheme || {};
  const dangerAt = Number(theme.dangerAt) || 80;
  const warnAt = Number(theme.warnAt) || 65;
  if (value >= dangerAt) return theme.danger || '#e05a54';
  if (value >= warnAt) return theme.warn || '#f2994a';
  return theme.normal || '#21a179';
}

function paintTempPill(element, value) {
  const color = tempColorFor(value);
  if (!color) {
    element.style.color = '';
    element.style.background = '';
    return;
  }
  element.style.color = color;
  element.style.background = hexToRgba(color, 0.14);
}

function openTempThemeDialog() {
  const theme = state.tempTheme || {};
  els.tempWarnAt.value = theme.warnAt ?? 65;
  els.tempDangerAt.value = theme.dangerAt ?? 80;
  els.tempNormalColor.value = theme.normal || '#21a179';
  els.tempWarnColor.value = theme.warn || '#f2994a';
  els.tempDangerColor.value = theme.danger || '#e05a54';
  els.tempThemeError.textContent = '';
  els.tempThemeDialog.showModal();
}

function compositeLoad(metrics) {
  if (!metrics) return null;
  const parts = [];
  if (Number.isFinite(metrics.cpuPercent)) parts.push(metrics.cpuPercent);
  if (metrics.memory && Number.isFinite(metrics.memory.percent)) parts.push(metrics.memory.percent);
  const disks = metrics.disks || [];
  if (disks.length) parts.push(Math.max(...disks.map((disk) => disk.percent || 0)));
  if (!parts.length) return null;
  return parts.reduce((sum, value) => sum + value, 0) / parts.length;
}

const RING_REFS = new WeakMap();
const RING_STOPS = [
  [0, [42, 190, 145]],
  [35, [96, 200, 120]],
  [55, [163, 208, 90]],
  [75, [234, 179, 60]],
  [90, [236, 128, 82]],
  [100, [229, 83, 88]]
];

function ringRgb(percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  let from = RING_STOPS[0];
  let to = RING_STOPS[RING_STOPS.length - 1];
  for (let index = 0; index < RING_STOPS.length - 1; index += 1) {
    if (value >= RING_STOPS[index][0] && value <= RING_STOPS[index + 1][0]) {
      from = RING_STOPS[index];
      to = RING_STOPS[index + 1];
      break;
    }
  }
  const span = to[0] - from[0] || 1;
  const ratio = (value - from[0]) / span;
  return from[1].map((channel, index) => Math.round(channel + (to[1][index] - channel) * ratio));
}

function ringColor(percent) {
  return `rgb(${ringRgb(percent).join(', ')})`;
}

function ringTextColor(percent) {
  const [r, g, b] = ringRgb(percent).map((channel) => channel / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / delta + 2) / 6;
    else hue = ((r - g) / delta + 4) / 6;
  }
  return `hsl(${Math.round(hue * 360)}, ${Math.round(Math.min(saturation, 0.6) * 100)}%, 40%)`;
}

function ensureRing(container, size) {
  const existing = RING_REFS.get(container);
  if (existing) return existing;
  const stroke = size >= 60 ? 9 : 4;
  const radius = (size - stroke) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * radius;
  const namespace = 'http://www.w3.org/2000/svg';
  container.classList.add('ring');
  container.style.width = `${size}px`;
  container.style.height = `${size}px`;
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  const track = document.createElementNS(namespace, 'circle');
  track.setAttribute('cx', String(center));
  track.setAttribute('cy', String(center));
  track.setAttribute('r', String(radius));
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', '#e1edf1');
  track.setAttribute('stroke-width', String(stroke));
  const value = document.createElementNS(namespace, 'circle');
  value.setAttribute('cx', String(center));
  value.setAttribute('cy', String(center));
  value.setAttribute('r', String(radius));
  value.setAttribute('fill', 'none');
  value.setAttribute('stroke-width', String(stroke));
  value.setAttribute('stroke-linecap', 'round');
  value.setAttribute('stroke-dasharray', String(circumference));
  value.setAttribute('stroke-dashoffset', String(circumference));
  value.setAttribute('transform', `rotate(-90 ${center} ${center})`);
  svg.append(track, value);
  const text = document.createElement('span');
  text.className = 'ring-text';
  const valueText = document.createElement('span');
  valueText.className = 'ring-value';
  const labelText = document.createElement('span');
  labelText.className = 'ring-label';
  labelText.hidden = true;
  text.append(valueText, labelText);
  container.append(svg, text);
  const refs = { value, text, valueText, labelText, circumference };
  RING_REFS.set(container, refs);
  return refs;
}

function updateRing(container, percent, options = {}) {
  if (!container) return;
  const size = options.size || 96;
  const refs = ensureRing(container, size);
  const has = Number.isFinite(percent);
  const value = has ? Math.max(0, Math.min(100, percent)) : 0;
  refs.value.setAttribute('stroke-dashoffset', String(refs.circumference * (1 - value / 100)));
  const color = has ? ringColor(value) : '#aabdc8';
  refs.value.setAttribute('stroke', color);
  refs.valueText.textContent = has ? `${Math.round(value)}%` : '—';
  refs.valueText.style.color = has ? color : '';
  const label = String(options.label || '');
  refs.labelText.textContent = label;
  refs.labelText.hidden = !label;
  container.classList.toggle('ring-labeled', Boolean(label));
  container.title = options.title || '';
}

function updateMetricCards(metrics) {
  const supported = !metrics || metrics.supported !== false;
  const cpu = metrics?.cpuPercent;
  const memory = metrics?.memory;
  const disks = metrics?.disks || [];
  const diskMax = disks.length ? Math.max(...disks.map((disk) => disk.percent || 0)) : null;

  const composite = compositeLoad(metrics);
  updateRing(els.sshLoadRing, composite, {
    size: 108,
    label: '负载',
    title: metrics
      ? `综合负载 ${composite === null ? '—' : `${Math.round(composite)}%`}\nCPU ${Number.isFinite(cpu) ? `${cpu.toFixed(0)}%` : '—'} · 内存 ${memory ? `${memory.percent.toFixed(0)}%` : '—'} · 硬盘 ${diskMax === null ? '—' : `${Math.round(diskMax)}%`}`
      : ''
  });
  const loadStatus = composite === null
    ? '暂无数据'
    : composite < 50 ? '运行流畅' : composite < 80 ? '运行繁忙' : '负载较高';
  els.sshLoadDetail.textContent = !metrics
    ? '连接后显示实时指标'
    : supported ? loadStatus : '当前仅支持 Linux 指标';

  updateRing(els.sshCpuRing, Number.isFinite(cpu) ? cpu : null, {
    size: 108,
    label: 'CPU',
    title: Number.isFinite(cpu)
      ? `CPU 使用率 ${cpu.toFixed(0)}%${metrics?.cpuModel ? `\n${metrics.cpuModel}` : ''}`
      : ''
  });
  const cpuTemp = metrics?.cpuTemperatureC;
  els.sshCpuTemp.hidden = !Number.isFinite(cpuTemp);
  if (Number.isFinite(cpuTemp)) els.sshCpuTemp.textContent = `${cpuTemp}°C`;
  paintTempPill(els.sshCpuTemp, cpuTemp);
  const loadValues = metrics?.load || [];
  const load1 = loadValues[0];
  const coreCount = metrics?.cores || (metrics?.cpus?.length || 0);
  els.sshCpuDetail.textContent = !metrics
    ? '连接后显示实时指标'
    : supported
      ? (Number.isFinite(load1) && coreCount ? `(${load1.toFixed(2)} / ${coreCount}) 核` : coreCount ? `${coreCount} 核` : '—')
      : '当前仅支持 Linux 指标';
  els.sshCpuDetail.title = loadValues.length ? `1/5/15 分钟负载：${loadValues.map((value) => value.toFixed(2)).join(' / ')}` : '';

  updateRing(els.sshMemoryRing, memory && Number.isFinite(memory.percent) ? memory.percent : null, {
    size: 108,
    label: '内存',
    title: memory ? `内存 ${memory.percent.toFixed(0)}%` : ''
  });
  els.sshMemoryDetail.textContent = memory
    ? `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}`
    : '连接后显示实时指标';

  const maxDisk = disks.reduce((best, disk) => (!best || (disk.percent || 0) > (best.percent || 0) ? disk : best), null);
  updateRing(els.sshDiskRing, diskMax, {
    size: 108,
    label: maxDisk ? maxDisk.mount : '硬盘',
    title: disks.length ? disks.map((disk) => `${disk.mount} ${Math.round(disk.percent)}%`).join('\n') : ''
  });
  els.sshDiskDetail.textContent = maxDisk
    ? `${formatBytes(maxDisk.usedBytes)} / ${formatBytes(maxDisk.totalBytes)} · ${disks.length} 块`
    : metrics ? '没有检测到硬盘信息' : '连接后显示实时指标';

  const gpus = metrics?.gpus || [];
  els.sshGpuCard.hidden = gpus.length === 0;
  els.sshGpuValue.textContent = gpus.length ? `${gpus.length} 卡` : '—';
  applyGpuColumns();
  renderGpuGrid(gpus);
  els.sshMetricNote.hidden = !metrics || supported;
  if (metrics && !supported) els.sshMetricNote.textContent = '当前仅支持 Linux 主机的 /proc 指标。';
  if (els.gpuProcessDialog.open) renderGpuProcesses();
  if (els.diskDialog.open) renderDiskDetails();
}

function openCpuDialog() {
  const host = selectedSshHost();
  if (!host) return;
  if (!els.cpuDialog.open) els.cpuDialog.showModal();
  cpuDetailMetrics = null;
  cpuDetailHostId = host.id;
  renderCpuDetails(null);
  els.cpuDialogMeta.textContent = `${host.name || ''} · 正在采样 CPU 与进程…`;
  window.deskflow.startSshCpuDetails(host.id).catch((error) => {
    if (els.cpuDialog.open && cpuDetailHostId === host.id) {
      els.cpuDialogMeta.textContent = `${host.name || ''} · 读取失败：${error?.message || error}`;
    }
  });
}

function handleCpuDetail(payload) {
  if (!payload || !payload.hostId || !els.cpuDialog.open) return;
  const host = selectedSshHost();
  if (payload.hostId !== cpuDetailHostId || payload.hostId !== host?.id) return;
  if (payload.error) {
    els.cpuDialogMeta.textContent = `${host?.name || ''} · 读取失败：${payload.error}`;
    return;
  }
  if (!payload.metrics) return;
  cpuDetailMetrics = payload.metrics;
  renderCpuDetails(cpuDetailMetrics);
}

function renderCpuDetails(detailMetrics) {
  if (!els.cpuCoreList) return;
  const host = selectedSshHost();
  const ready = Boolean(detailMetrics || cpuDetailMetrics);
  const metrics = detailMetrics || cpuDetailMetrics || host?.metrics || null;
  const load = metrics?.load || [];
  els.cpuLoadSummary.replaceChildren();
  const tiles = [
    ['1 分钟负载', load[0]],
    ['5 分钟负载', load[1]],
    ['15 分钟负载', load[2]]
  ];
  for (const [label, value] of tiles) {
    const tile = document.createElement('div');
    tile.className = 'cpu-load-tile';
    const name = document.createElement('span');
    name.textContent = label;
    const number = document.createElement('strong');
    number.textContent = Number.isFinite(value) ? value.toFixed(2) : '—';
    tile.append(name, number);
    els.cpuLoadSummary.append(tile);
  }
  const cpus = metrics?.cpus || [];
  const tempText = Number.isFinite(metrics?.cpuTemperatureC) ? `${metrics.cpuTemperatureC}°C` : '—';
  const cpuModel = String(metrics?.cpuModel || '').trim();
  if (els.cpuModelCard) {
    els.cpuModelCard.hidden = !cpuModel;
    if (cpuModel) els.cpuModelName.textContent = cpuModel;
  }
  els.cpuDialogMeta.textContent = metrics
    ? `${host?.name || ''} · ${metrics.cores || cpus.length || '—'} 个逻辑核心 · 温度 ${tempText}`
    : '请先连接主机';
  renderCpuProcesses(metrics, ready);
  els.cpuCoreList.replaceChildren();
  if (!cpus.length) {
    const empty = document.createElement('div');
    empty.className = 'disk-empty';
    empty.textContent = ready ? '没有检测到每个核心的数据' : '正在读取核心与进程数据…';
    els.cpuCoreList.append(empty);
    return;
  }
  const byPackage = new Map();
  for (const cpu of cpus) {
    const key = cpu.package === null || cpu.package === undefined ? 0 : cpu.package;
    if (!byPackage.has(key)) byPackage.set(key, []);
    byPackage.get(key).push(cpu);
  }
  const packages = [...byPackage.keys()].sort((a, b) => a - b);
  for (const packageId of packages) {
    const title = document.createElement('div');
    title.className = 'cpu-group-title';
    title.textContent = packages.length > 1 ? `CPU ${packageId}` : '核心负载';
    els.cpuCoreList.append(title);
    const grid = document.createElement('div');
    grid.className = 'cpu-core-grid';
    for (const cpu of byPackage.get(packageId)) {
      const percent = Number.isFinite(cpu.percent) ? cpu.percent : null;
      const cell = document.createElement('div');
      cell.className = 'cpu-core';
      const head = document.createElement('div');
      head.className = 'cpu-core-head';
      const label = document.createElement('span');
      label.textContent = `核心 ${cpu.index}`;
      const value = document.createElement('b');
      value.textContent = percent === null ? '—' : `${percent.toFixed(0)}%`;
      head.append(label, value);
      const track = document.createElement('div');
      track.className = 'cpu-core-track';
      const fill = document.createElement('div');
      fill.className = 'cpu-core-fill';
      if (percent !== null) {
        fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
        fill.style.background = ringColor(percent);
      }
      track.append(fill);
      cell.append(head, track);
      grid.append(cell);
    }
    els.cpuCoreList.append(grid);
  }
}

function renderCpuProcesses(metrics, ready = true) {
  if (!els.cpuProcList) return;
  const scrollTop = els.cpuProcList.scrollTop;
  els.cpuProcList.replaceChildren();
  const processes = [...(metrics?.topProcesses || [])]
    .sort((a, b) => (Number(b.cpuPercent) || 0) - (Number(a.cpuPercent) || 0));
  if (!processes.length) {
    const empty = document.createElement('div');
    empty.className = 'disk-empty';
    empty.textContent = ready ? '没有获取到进程占用数据' : '正在读取进程数据…';
    els.cpuProcList.append(empty);
    return;
  }
  const head = document.createElement('div');
  head.className = 'cpu-proc-row cpu-proc-head';
  for (const text of ['CPU', 'PID', '账户', '内存', '命令']) {
    const cell = document.createElement('span');
    cell.textContent = text;
    head.append(cell);
  }
  els.cpuProcList.append(head);
  for (const proc of processes) {
    const row = document.createElement('div');
    row.className = 'cpu-proc-row';
    const cpu = document.createElement('b');
    cpu.className = 'cpu-proc-cpu';
    const dot = document.createElement('i');
    dot.className = 'cpu-proc-dot';
    const cpuPercent = Number(proc.cpuPercent) || 0;
    dot.style.background = ringColor(cpuPercent);
    cpu.append(dot, document.createTextNode(`${cpuPercent.toFixed(1)}%`));
    const pid = document.createElement('span');
    pid.className = 'cpu-proc-pid';
    pid.textContent = proc.pid ?? '—';
    const user = document.createElement('span');
    user.className = 'cpu-proc-user';
    user.textContent = proc.user || '—';
    const mem = document.createElement('span');
    mem.className = 'cpu-proc-mem';
    mem.textContent = `${(Number(proc.memPercent) || 0).toFixed(1)}%`;
    const cmd = document.createElement('span');
    cmd.className = 'cpu-proc-cmd';
    cmd.textContent = proc.cmd || '—';
    cmd.title = proc.cmd || '';
    row.append(cpu, pid, user, mem, cmd);
    els.cpuProcList.append(row);
  }
  els.cpuProcList.scrollTop = scrollTop;
}

let memoryDetailsSeq = 0;

function memoryEmptyState(text) {
  const node = document.createElement('div');
  node.className = 'disk-empty';
  node.textContent = text;
  return node;
}

async function openMemoryDialog() {
  const host = selectedSshHost();
  if (!host) return;
  if (!els.memoryDialog.open) els.memoryDialog.showModal();
  const seq = ++memoryDetailsSeq;
  els.memoryDialogMeta.textContent = `${host.name || ''} · 正在读取内存条信息…`;
  els.memoryDimmList.replaceChildren(memoryEmptyState('读取中…'));
  els.memoryControllerList.replaceChildren();
  try {
    const details = await window.deskflow.sshMemoryDetails(host.id);
    if (seq !== memoryDetailsSeq || !els.memoryDialog.open) return;
    renderMemoryDetails(host, details);
  } catch (error) {
    if (seq !== memoryDetailsSeq || !els.memoryDialog.open) return;
    els.memoryDialogMeta.textContent = `${host.name || ''} · 读取失败`;
    els.memoryDimmList.replaceChildren(memoryEmptyState(error?.message || '读取失败'));
  }
}

function renderMemoryDetails(host, details) {
  const dimms = details?.dimms || [];
  const total = dimms.reduce((sum, dimm) => sum + (dimm.sizeBytes || 0), 0);
  const sourceLabel = details?.source === 'dmi' ? 'SMBIOS' : details?.source === 'edac' ? 'EDAC' : '';
  els.memoryDialogMeta.textContent = dimms.length
    ? `${host?.name || ''} · 共 ${dimms.length} 条 / ${formatBytes(total)}${sourceLabel ? ` · 来源 ${sourceLabel}` : ''}`
    : `${host?.name || ''} · 未检测到内存条信息`;
  els.memoryDimmList.replaceChildren();
  if (!dimms.length) {
    els.memoryDimmList.append(memoryEmptyState('该主机没有暴露内存条信息'));
  } else {
    const head = document.createElement('div');
    head.className = 'memory-row memory-head';
    for (const text of ['插槽', '容量', '类型', '频率', '厂商 / 型号', 'ECC']) {
      const cell = document.createElement('span');
      cell.textContent = text;
      head.append(cell);
    }
    els.memoryDimmList.append(head);
    for (const dimm of dimms) {
      const row = document.createElement('div');
      row.className = 'memory-row';
      const slot = document.createElement('span');
      slot.className = 'memory-slot';
      slot.textContent = dimm.locator || '—';
      slot.title = [dimm.locator, dimm.bank].filter(Boolean).join(' · ');
      const size = document.createElement('b');
      size.className = 'memory-size';
      size.textContent = formatBytes(dimm.sizeBytes || 0);
      const type = document.createElement('span');
      type.className = 'memory-type';
      type.textContent = dimm.type || '—';
      const speed = document.createElement('span');
      speed.className = 'memory-speed';
      speed.textContent = dimm.speed || '—';
      const vendor = document.createElement('span');
      vendor.className = 'memory-vendor';
      const vendorText = [dimm.manufacturer, dimm.partNumber]
        .filter((part) => part && !/^unknown$/i.test(part))
        .join(' ');
      vendor.textContent = vendorText || '—';
      vendor.title = vendorText;
      const ecc = document.createElement('span');
      ecc.className = 'memory-ecc';
      if (dimm.ecc === true) {
        ecc.textContent = 'ECC';
      } else if (dimm.ecc === false) {
        ecc.textContent = '非 ECC';
        ecc.classList.add('off');
      } else {
        ecc.textContent = '—';
        ecc.classList.add('off');
      }
      if (Number.isFinite(dimm.correctable) || Number.isFinite(dimm.uncorrectable)) {
        ecc.title = `CE ${Number.isFinite(dimm.correctable) ? dimm.correctable : '—'} / UE ${Number.isFinite(dimm.uncorrectable) ? dimm.uncorrectable : '—'}`;
      }
      row.append(slot, size, type, speed, vendor, ecc);
      els.memoryDimmList.append(row);
    }
  }
  els.memoryControllerList.replaceChildren();
  for (const controller of details?.controllers || []) {
    const chip = document.createElement('span');
    chip.className = 'memory-controller';
    chip.textContent = `${controller.controller} · CE ${Number.isFinite(controller.correctable) ? controller.correctable : '—'} / UE ${Number.isFinite(controller.uncorrectable) ? controller.uncorrectable : '—'}`;
    chip.title = 'CE 为可纠正的 ECC 错误，UE 为不可纠正错误';
    if ((controller.correctable || 0) > 0 || (controller.uncorrectable || 0) > 0) chip.classList.add('has-errors');
    els.memoryControllerList.append(chip);
  }
}

let historyHours = 1;
let historyRequestId = 0;

function setAlertRule(prefix, rule) {
  const enabled = els[`alert${prefix}Enabled`];
  if (enabled) enabled.checked = Boolean(rule && rule.enabled);
  const threshold = els[`alert${prefix}Threshold`];
  if (threshold) threshold.value = rule && Number.isFinite(rule.threshold) ? rule.threshold : '';
  const duration = els[`alert${prefix}Duration`];
  if (duration) duration.value = rule && Number.isFinite(rule.durationMinutes) ? rule.durationMinutes : '';
}

function openAlertsDialog() {
  const alerts = state.alerts || {};
  const rules = alerts.rules || {};
  const channels = alerts.channels || {};
  els.alertsError.textContent = '';
  els.alertsTestStatus.hidden = true;
  els.alertsEnabled.checked = Boolean(alerts.enabled);
  setAlertRule('Cpu', rules.cpu);
  setAlertRule('Memory', rules.memory);
  setAlertRule('Disk', rules.disk);
  setAlertRule('Temp', rules.temperature);
  setAlertRule('Offline', rules.offline);
  els.alertSystemChannel.checked = channels.system !== false;
  els.alertWebhookEnabled.checked = Boolean(channels.webhook?.enabled);
  els.alertWebhookUrl.value = channels.webhook?.url || '';
  els.alertSmtpEnabled.checked = Boolean(channels.smtp?.enabled);
  els.alertSmtpHost.value = channels.smtp?.host || '';
  els.alertSmtpPort.value = channels.smtp?.port || 465;
  els.alertSmtpSecure.value = channels.smtp?.secure === false ? 'false' : 'true';
  els.alertSmtpUser.value = channels.smtp?.user || '';
  els.alertSmtpPassword.value = channels.smtp?.password || '';
  els.alertSmtpFrom.value = channels.smtp?.from || '';
  els.alertSmtpTo.value = channels.smtp?.to || '';
  els.alertsDialog.showModal();
}

function alertsPayload() {
  return {
    enabled: els.alertsEnabled.checked,
    rules: {
      cpu: {
        enabled: els.alertCpuEnabled.checked,
        threshold: Number(els.alertCpuThreshold.value),
        durationMinutes: Number(els.alertCpuDuration.value)
      },
      memory: {
        enabled: els.alertMemoryEnabled.checked,
        threshold: Number(els.alertMemoryThreshold.value),
        durationMinutes: Number(els.alertMemoryDuration.value)
      },
      disk: {
        enabled: els.alertDiskEnabled.checked,
        threshold: Number(els.alertDiskThreshold.value),
        durationMinutes: Number(els.alertDiskDuration.value)
      },
      temperature: {
        enabled: els.alertTempEnabled.checked,
        threshold: Number(els.alertTempThreshold.value),
        durationMinutes: Number(els.alertTempDuration.value)
      },
      offline: {
        enabled: els.alertOfflineEnabled.checked,
        durationMinutes: Number(els.alertOfflineDuration.value)
      }
    },
    channels: {
      system: els.alertSystemChannel.checked,
      webhook: {
        enabled: els.alertWebhookEnabled.checked,
        url: els.alertWebhookUrl.value.trim()
      },
      smtp: {
        enabled: els.alertSmtpEnabled.checked,
        host: els.alertSmtpHost.value.trim(),
        port: Number(els.alertSmtpPort.value),
        secure: els.alertSmtpSecure.value === 'true',
        user: els.alertSmtpUser.value.trim(),
        password: els.alertSmtpPassword.value,
        from: els.alertSmtpFrom.value.trim(),
        to: els.alertSmtpTo.value.trim()
      }
    }
  };
}

async function saveAlertsForm() {
  els.alertsError.textContent = '';
  els.saveAlertsButton.disabled = true;
  try {
    const alerts = await api.saveAlerts(alertsPayload());
    state.alerts = alerts;
    els.alertsDialog.close();
    toast(alerts.enabled ? '告警已保存并启用' : '告警设置已保存', 'success');
  } catch (error) {
    els.alertsError.textContent = error.message;
  } finally {
    els.saveAlertsButton.disabled = false;
  }
}

async function testAlerts() {
  els.alertsError.textContent = '';
  els.alertsTestStatus.hidden = true;
  els.testAlertsButton.disabled = true;
  try {
    const result = await api.testAlerts(alertsPayload());
    const labels = { system: '系统通知', webhook: 'Webhook', smtp: '邮件' };
    const parts = Object.entries(result || {})
      .filter(([, status]) => !status.skipped)
      .map(([name, status]) => `${labels[name] || name}：${status.ok ? '成功' : `失败（${status.error}）`}`);
    els.alertsTestStatus.textContent = parts.length ? parts.join(' · ') : '没有启用的通知渠道';
    els.alertsTestStatus.hidden = false;
  } catch (error) {
    els.alertsError.textContent = error.message;
  } finally {
    els.testAlertsButton.disabled = false;
  }
}

function openHistoryDialog() {
  const host = selectedSshHost();
  if (!host) return;
  historyHours = 1;
  historyRequestId += 1;
  els.historyMeta.textContent = '读取中…';
  els.historyEmpty.hidden = true;
  els.historyPercentChart.replaceChildren();
  els.historyTempChart.replaceChildren();
  els.historyLegend.replaceChildren();
  syncHistoryRanges();
  if (!els.historyDialog.open) els.historyDialog.showModal();
  loadHistory();
}

function syncHistoryRanges() {
  for (const button of els.historyRanges.querySelectorAll('button')) {
    button.classList.toggle('active', Number(button.dataset.hours) === historyHours);
  }
}

async function loadHistory() {
  const host = selectedSshHost();
  if (!host || !els.historyDialog.open) return;
  const request = ++historyRequestId;
  els.historyMeta.textContent = '读取中…';
  try {
    const data = await api.getHistory({ hostId: host.id, hours: historyHours });
    if (request !== historyRequestId || !els.historyDialog.open) return;
    renderHistory(host, data);
  } catch (error) {
    if (request !== historyRequestId) return;
    els.historyMeta.textContent = `读取失败：${error.message}`;
  }
}

const HISTORY_SERIES = [
  { key: 'cpu', label: 'CPU', color: '#2e7cf6', unit: '%' },
  { key: 'mem', label: '内存', color: '#21a179', unit: '%' },
  { key: 'disk', label: '磁盘', color: '#d9a514', unit: '%' },
  { key: 'gpu', label: 'GPU', color: '#f2994a', unit: '%' },
  { key: 'temp', label: '温度', color: '#e05a54', unit: '°C' }
];

function renderHistory(host, data) {
  const buckets = data?.buckets || [];
  const rangeLabel = { 1: '1 小时', 6: '6 小时', 24: '24 小时', 168: '7 天' }[historyHours] || `${historyHours} 小时`;
  els.historyMeta.textContent = buckets.length
    ? `${host.name || ''} · ${buckets.length} 个 1 分钟采样点 · 最近 ${rangeLabel}`
    : `${host.name || ''} · 最近 ${rangeLabel}`;
  els.historyPercentChart.replaceChildren();
  els.historyTempChart.replaceChildren();
  els.historyLegend.replaceChildren();
  if (!buckets.length) {
    els.historyEmpty.hidden = false;
    return;
  }
  els.historyEmpty.hidden = true;
  const end = Date.now();
  const start = end - historyHours * 60 * 60 * 1000;
  const percentSeries = HISTORY_SERIES.filter((item) => item.unit === '%' && buckets.some((bucket) => Number.isFinite(bucket[item.key])));
  const tempSeries = HISTORY_SERIES.filter((item) => item.key === 'temp' && buckets.some((bucket) => Number.isFinite(bucket.temp)));
  for (const item of [...percentSeries, ...tempSeries]) {
    const chip = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.background = item.color;
    chip.append(swatch, document.createTextNode(item.label));
    els.historyLegend.append(chip);
  }
  if (percentSeries.length) {
    drawHistoryChart(els.historyPercentChart, buckets, percentSeries, {
      start, end, min: 0, max: 100, ticks: [0, 50, 100], suffix: '%'
    });
  }
  if (tempSeries.length) {
    const values = buckets.map((bucket) => bucket.temp).filter(Number.isFinite);
    const min = Math.max(0, Math.floor((Math.min(...values) - 10) / 10) * 10);
    const max = Math.max(min + 40, Math.ceil((Math.max(...values) + 10) / 10) * 10);
    drawHistoryChart(els.historyTempChart, buckets, tempSeries, {
      start, end, min, max, ticks: [min, Math.round((min + max) / 2), max], suffix: '°C'
    });
  }
}

function drawHistoryChart(container, buckets, series, options) {
  const width = 760;
  const height = 190;
  const padding = { left: 44, right: 14, top: 12, bottom: 24 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const span = Math.max(1, options.end - options.start);
  const x = (t) => padding.left + ((t - options.start) / span) * innerWidth;
  const y = (value) => padding.top + (1 - (value - options.min) / Math.max(1, options.max - options.min)) * innerHeight;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  const add = (tag, attrs, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    svg.append(node);
    return node;
  };
  for (const tick of options.ticks) {
    const ty = y(tick);
    add('line', { x1: padding.left, y1: ty, x2: width - padding.right, y2: ty, stroke: '#e1edf1', 'stroke-width': 1 });
    add('text', { x: padding.left - 6, y: ty + 3, 'text-anchor': 'end', 'font-size': 8, fill: '#6b8490' }, `${Math.round(tick)}${options.suffix}`);
  }
  for (const [ratio, anchor] of [[0, 'start'], [0.5, 'middle'], [1, 'end']]) {
    const t = options.start + span * ratio;
    const xPos = padding.left + innerWidth * ratio + (anchor === 'start' ? 2 : anchor === 'end' ? -2 : 0);
    add('text', { x: xPos, y: height - 6, 'text-anchor': anchor, 'font-size': 8, fill: '#6b8490' }, formatHistoryTime(t, span));
  }
  for (const item of series) {
    let path = '';
    let pen = false;
    let last = null;
    for (const bucket of buckets) {
      const value = bucket[item.key];
      if (!Number.isFinite(value)) {
        pen = false;
        continue;
      }
      const px = x(bucket.t);
      const py = y(value);
      path += `${pen ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)} `;
      pen = true;
      last = { x: px, y: py };
    }
    if (!path) continue;
    add('path', {
      d: path.trim(),
      fill: 'none',
      stroke: item.color,
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    });
    if (last) add('circle', { cx: last.x.toFixed(1), cy: last.y.toFixed(1), r: 2.6, fill: item.color });
  }
  container.append(svg);
}

function formatHistoryTime(timestamp, span) {
  const date = new Date(timestamp);
  if (span <= 24 * 60 * 60 * 1000) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:00`;
}

function createGpuCard(gpu) {
  const item = document.createElement('div');
  item.className = 'gpu-item';
  const head = document.createElement('div');
  head.className = 'gpu-head';
  const name = document.createElement('strong');
  const temperature = document.createElement('span');
  temperature.className = 'gpu-temp';
  head.append(name, temperature);
  const utilRow = gpuMetricRow('核心', 0, '—', 'gpu');
  const memRow = gpuMetricRow('显存', 0, '—', 'memory');
  const powerRow = gpuMetricRow('功率', 0, '—', 'power');
  item.append(head, utilRow.row, memRow.row, powerRow.row);
  item._refs = {
    name,
    temperature,
    utilFill: utilRow.fill,
    utilValue: utilRow.value,
    memFill: memRow.fill,
    memValue: memRow.value,
    powerRow: powerRow.row,
    powerFill: powerRow.fill,
    powerValue: powerRow.value
  };
  item.title = '点击查看该显卡的进程';
  item.addEventListener('click', () => openGpuProcessDialog(gpu.index));
  updateGpuCard(item, gpu);
  return item;
}

function processAccount(host, proc) {
  const raw = proc.user || '—';
  const pattern = host?.gpuUserPattern;
  if (!pattern) return { label: raw, title: '' };
  try {
    const match = new RegExp(pattern).exec(proc.cwd || '');
    if (match) {
      const derived = String(match[1] || match[0] || '').trim();
      if (derived) {
        return {
          label: raw && raw !== derived ? `${derived}（${raw}）` : derived,
          title: `系统用户：${raw}\n匹配目录：${proc.cwd || ''}`
        };
      }
    }
  } catch {}
  return { label: raw, title: proc.cwd ? `目录：${proc.cwd}` : '' };
}

function openDiskDialog() {
  if (!selectedSshHost()) return;
  if (!els.diskDialog.open) els.diskDialog.showModal();
  renderDiskDetails();
}

function renderDiskDetails() {
  const host = selectedSshHost();
  const disks = host?.metrics?.disks || [];
  const physicalDisks = host?.metrics?.physicalDisks || [];
  const mode = diskViewMode === 'physical' ? 'physical' : 'mounts';
  for (const button of els.diskViewButtons || []) {
    const active = button.dataset.diskView === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  els.diskMeta.textContent = host
    ? mode === 'physical'
      ? physicalDisks.length ? `${host.name} · ${physicalDisks.length} 块物理硬盘` : `${host.name} · 没有检测到物理硬盘信息`
      : disks.length ? `${host.name} · ${disks.length} 个挂载点` : `${host.name} · 没有检测到硬盘信息`
    : '';
  els.diskList.replaceChildren();
  if (mode === 'physical') {
    if (!physicalDisks.length) {
      const empty = document.createElement('div');
      empty.className = 'disk-empty';
      empty.textContent = host ? '没有检测到物理硬盘信息（或主机未连接）' : '请先选择主机';
      els.diskList.append(empty);
      return;
    }
    for (const disk of physicalDisks) {
      const row = document.createElement('div');
      row.className = 'disk-row physical-disk-row';
      const pathCell = document.createElement('div');
      pathCell.className = 'disk-path';
      const model = document.createElement('strong');
      model.textContent = disk.model || '未知型号';
      model.title = model.textContent;
      const meta = document.createElement('span');
      const parts = [`/dev/${disk.name || '—'}`];
      if (disk.transport) parts.push(String(disk.transport).toUpperCase());
      if (disk.rotational === true) parts.push('HDD');
      else if (disk.rotational === false) parts.push('SSD');
      if (disk.serial) parts.push(`SN ${disk.serial}`);
      meta.textContent = parts.join(' · ');
      meta.title = meta.textContent;
      pathCell.append(model, meta);
      const usage = document.createElement('div');
      usage.className = 'disk-usage';
      usage.textContent = formatBytes(disk.sizeBytes || 0);
      const detail = document.createElement('small');
      detail.textContent = '总容量';
      usage.append(detail);
      row.append(pathCell, usage);
      els.diskList.append(row);
    }
    return;
  }
  if (!disks.length) {
    const empty = document.createElement('div');
    empty.className = 'disk-empty';
    empty.textContent = host ? '没有检测到硬盘信息（或主机未连接）' : '请先选择主机';
    els.diskList.append(empty);
    return;
  }
  for (const disk of disks) {
    const row = document.createElement('div');
    row.className = 'disk-row';
    const pathCell = document.createElement('div');
    pathCell.className = 'disk-path';
    const mount = document.createElement('strong');
    mount.textContent = disk.mount;
    mount.title = disk.mount;
    const meta = document.createElement('span');
    meta.textContent = `${disk.filesystem} · ${disk.type}`;
    meta.title = meta.textContent;
    pathCell.append(mount, meta);
    const track = document.createElement('div');
    track.className = 'disk-track';
    const fill = document.createElement('div');
    fill.className = 'disk-fill';
    fill.style.width = `${Math.max(0, Math.min(100, disk.percent || 0))}%`;
    fill.style.background = ringColor(disk.percent || 0);
    track.append(fill);
    const usage = document.createElement('div');
    usage.className = 'disk-usage';
    usage.textContent = `${Math.round(disk.percent || 0)}%`;
    const detail = document.createElement('small');
    detail.textContent = `${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`;
    usage.append(detail);
    row.append(pathCell, track, usage);
    els.diskList.append(row);
  }
}

function openGpuProcessDialog(index) {
  gpuProcessIndex = index;
  if (!els.gpuProcessDialog.open) els.gpuProcessDialog.showModal();
  renderGpuProcesses();
}

function renderGpuProcesses() {
  if (!els.gpuProcessList) return;
  const host = selectedSshHost();
  const metrics = host?.metrics;
  const gpu = (metrics?.gpus || []).find((item) => item.index === gpuProcessIndex);
  els.gpuProcessTitle.textContent = gpu ? `GPU ${gpu.index} · ${gpu.name}` : 'GPU 进程';
  const processes = (metrics?.processes || [])
    .filter((proc) => proc.gpuIndex === gpuProcessIndex)
    .sort((a, b) => (b.memoryBytes || 0) - (a.memoryBytes || 0));
  els.gpuProcessMeta.textContent = gpu
    ? `${processes.length} 个进程 · 显存 ${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}`
    : '';
  els.gpuProcessList.replaceChildren();
  if (!processes.length) {
    const empty = document.createElement('div');
    empty.className = 'gpu-process-empty';
    empty.textContent = gpu ? '该显卡当前没有计算进程' : '请先连接主机并等待指标刷新';
    els.gpuProcessList.append(empty);
    return;
  }
  const header = document.createElement('div');
  header.className = 'gpu-process-head';
  for (const text of ['PID', '账户', '显存', '计算核心', '进程 / 目录']) {
    const cell = document.createElement('span');
    cell.textContent = text;
    if (text === '计算核心') cell.title = '该进程的 GPU 计算单元（SM）占用率，— 表示当前无法采样';
    header.append(cell);
  }
  els.gpuProcessList.append(header);
  for (const proc of processes) {
    const row = document.createElement('div');
    row.className = 'gpu-process-row';
    const pid = document.createElement('code');
    pid.textContent = String(proc.pid);
    const account = processAccount(host, proc);
    const user = document.createElement('span');
    user.textContent = account.label;
    if (account.title) user.title = account.title;
    const memory = document.createElement('span');
    memory.textContent = formatBytes(proc.memoryBytes || 0);
    const sm = document.createElement('span');
    sm.className = 'gpu-process-sm';
    sm.textContent = Number.isFinite(proc.smUtilization) ? `${Math.round(proc.smUtilization)}%` : '—';
    sm.title = '该进程的 GPU 计算单元（SM）占用率，— 表示当前无法采样';
    const detail = document.createElement('div');
    detail.className = 'gpu-process-name';
    const name = document.createElement('strong');
    name.textContent = proc.name || proc.cmd || `PID ${proc.pid}`;
    name.title = proc.cmd || proc.name || '';
    const cwd = document.createElement('span');
    cwd.textContent = proc.cwd || '（目录不可见）';
    cwd.title = proc.cwd || '';
    detail.append(name, cwd);
    row.append(pid, user, memory, sm, detail);
    els.gpuProcessList.append(row);
  }
}

function updateGpuCard(item, gpu) {
  const refs = item._refs;
  if (refs.name.textContent !== gpu.name) {
    refs.name.textContent = gpu.name;
    refs.name.title = gpu.name;
  }
  refs.temperature.textContent = Number.isFinite(gpu.temperature) ? `${gpu.temperature}°C` : '—';
  paintTempPill(refs.temperature, gpu.temperature);
  const hasUtil = Number.isFinite(gpu.utilization);
  const utilPercent = hasUtil ? Math.max(0, Math.min(100, gpu.utilization)) : 0;
  refs.utilFill.style.width = `${utilPercent}%`;
  const utilText = hasUtil ? `${gpu.utilization.toFixed(0)}%` : '—';
  refs.utilValue.textContent = utilText;
  refs.utilValue.title = utilText;

  const hasMem = gpu.memoryTotalBytes > 0;
  const memPercent = hasMem ? Math.max(0, Math.min(100, gpu.memoryUsedBytes / gpu.memoryTotalBytes * 100)) : 0;
  refs.memFill.style.width = `${memPercent}%`;
  const memText = hasMem ? `${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}` : '—';
  refs.memValue.textContent = memText;
  refs.memValue.title = memText;

  const hasPower = Number.isFinite(gpu.powerDrawW) || Number.isFinite(gpu.powerLimitW);
  refs.powerRow.hidden = !hasPower;
  if (hasPower) {
    const draw = Number.isFinite(gpu.powerDrawW) ? gpu.powerDrawW : null;
    const limit = Number.isFinite(gpu.powerLimitW) ? gpu.powerLimitW : null;
    const powerPercent = draw !== null && limit > 0 ? Math.min(100, draw / limit * 100) : 0;
    refs.powerFill.style.width = `${powerPercent}%`;
    const powerText = `${draw === null ? '—' : `${draw.toFixed(0)}W`} / ${limit === null ? '—' : `${limit.toFixed(0)}W`}`;
    refs.powerValue.textContent = powerText;
    refs.powerValue.title = `实时功率 ${draw === null ? '—' : `${draw.toFixed(0)}W`} · 上限 ${limit === null ? '—' : `${limit.toFixed(0)}W`}`;
  }
}

function renderGpuGrid(gpus) {
  if (!gpus.length) {
    gpuCards.clear();
    els.sshGpuGrid.replaceChildren();
    return;
  }
  const keys = gpus.map((gpu) => String(gpu.index));
  const sameLayout = keys.length === gpuCards.size && keys.every((key) => gpuCards.has(key));
  if (!sameLayout) {
    gpuCards.clear();
    els.sshGpuGrid.replaceChildren();
    for (const gpu of gpus) {
      const card = createGpuCard(gpu);
      gpuCards.set(String(gpu.index), card);
      els.sshGpuGrid.append(card);
    }
    return;
  }
  for (const gpu of gpus) {
    updateGpuCard(gpuCards.get(String(gpu.index)), gpu);
  }
}

function applyGpuColumns() {
  const columns = Number(state.gpuColumns) || 0;
  els.sshGpuGrid.style.gridTemplateColumns = columns ? `repeat(${columns}, minmax(0, 1fr))` : '';
  if (els.sshGpuColumnsSelect.value !== String(columns)) {
    els.sshGpuColumnsSelect.value = String(columns);
  }
}

function gpuMetricRow(label, percent, valueText, variant) {
  const row = document.createElement('div');
  row.className = 'gpu-row';
  const name = document.createElement('span');
  name.className = 'gpu-label';
  name.textContent = label;
  const track = document.createElement('div');
  track.className = 'metric-track';
  const fill = document.createElement('div');
  fill.className = `metric-fill ${variant}`;
  fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  track.append(fill);
  const value = document.createElement('span');
  value.className = 'gpu-value';
  value.textContent = valueText;
  value.title = valueText;
  row.append(name, track, value);
  return { row, fill, value };
}

function renderSshForwards(host) {
  const rules = state.sshForwards.filter((rule) => rule.hostId === host.id);
  els.sshForwardCount.textContent = rules.length ? `${rules.length} 条规则` : '还没有规则';
  els.sshForwardList.replaceChildren();
  if (!rules.length) {
    const empty = document.createElement('div');
    empty.className = 'ssh-forward-empty';
    empty.textContent = '还没有转发规则。可以添加本地 -L 或远程 -R 转发。';
    els.sshForwardList.append(empty);
    return;
  }
  const statusNames = { running: '运行中', starting: '启动中…', error: '失败', stopped: '未启动' };
  for (const rule of rules) {
    const row = document.createElement('article');
    row.className = `ssh-forward-row${rule.status === 'error' ? ' is-error' : ''}`;
    const main = document.createElement('div');
    main.className = 'ssh-forward-main';
    const title = document.createElement('div');
    title.className = 'ssh-forward-title';
    const name = document.createElement('strong');
    name.textContent = rule.name;
    const badge = document.createElement('span');
    badge.className = `direction-badge ${rule.direction === 'local' ? 'received' : ''}`;
    badge.textContent = rule.direction === 'local' ? '-L' : '-R';
    title.append(name, badge);
    const mapping = document.createElement('div');
    mapping.className = 'ssh-forward-mapping';
    mapping.textContent = `${rule.bindHost}:${rule.bindPort} → ${rule.targetHost}:${rule.targetPort}`;
    main.append(title, mapping);
    if (rule.error) {
      const error = document.createElement('div');
      error.className = 'ssh-forward-error';
      error.textContent = rule.error;
      main.append(error);
    }

    const actions = document.createElement('div');
    actions.className = 'ssh-forward-actions';
    const status = document.createElement('span');
    status.className = `ssh-forward-status ${rule.status}`;
    status.textContent = statusNames[rule.status] || rule.status;
    const active = ['running', 'starting'].includes(rule.status);
    const localHost = ['0.0.0.0', '::', '[::]'].includes(rule.bindHost) ? '127.0.0.1' : rule.bindHost;
    const localAddress = `${localHost}:${rule.bindPort}`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'row-button';
    toggle.textContent = active ? '停止' : '启动';
    toggle.disabled = !active && host.status !== 'online';
    toggle.addEventListener('click', async () => {
      try {
        if (active) await api.stopSshForward(rule.id);
        else await api.startSshForward(rule.id);
      } catch (error) { toast(error.message, 'error'); }
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'text-button';
    edit.textContent = '编辑';
    edit.addEventListener('click', () => openSshForwardDialog(rule));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button danger-text';
    remove.textContent = '删除';
    remove.addEventListener('click', async () => {
      if (!confirm(`删除转发规则「${rule.name}」？`)) return;
      try {
        await api.deleteSshForward(rule.id);
        toast('转发规则已删除');
      } catch (error) { toast(error.message, 'error'); }
    });
    if (rule.direction === 'local') {
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'row-button';
      copy.textContent = '复制';
      copy.title = `复制 ${localAddress}`;
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(localAddress);
          toast(`已复制 ${localAddress}`, 'success');
        } catch {
          toast('无法访问剪贴板', 'error');
        }
      });
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'row-button';
      open.textContent = '打开';
      open.title = `在浏览器打开 http://${localAddress}`;
      open.disabled = !active;
      open.addEventListener('click', () => {
        api.openLocalUrl(`http://${localAddress}`).catch((error) => toast(error.message, 'error'));
      });
      actions.append(status, copy, open, toggle, edit, remove);
    } else {
      actions.append(status, toggle, edit, remove);
    }
    row.append(main, actions);
    els.sshForwardList.append(row);
  }
}

function updateSshMetrics() {
  const host = selectedSshHost();
  if (!host) return;
  updateSshStatus(host);
  updateMetricCards(host.metrics);
}

function hostKeySignature(host) {
  const info = host.errorInfo || {};
  return `${info.changedHost || ''}|${(info.fingerprints || []).join(',')}`;
}

function maybePromptHostKey() {
  for (const host of state.sshHosts) {
    if (host.status !== 'error' || host.errorInfo?.type !== 'hostkey') {
      if (host.status !== 'error') hostKeyPrompted.delete(host.id);
      continue;
    }
    const signature = hostKeySignature(host);
    if (hostKeyPrompted.get(host.id) === signature) continue;
    hostKeyPrompted.set(host.id, signature);
    openHostKeyDialog(host);
    return;
  }
}

function openHostKeyDialog(host) {
  if (!host) return;
  sshHostKeySelectedId = host.id;
  const info = host.errorInfo || {};
  const role = info.changedRole;
  els.sshHostKeyTitle.textContent = role === 'jump' ? '跳板机指纹发生变化' : '主机指纹发生变化';
  const target = `${host.username ? `${host.username}@` : ''}${host.host}:${host.port}`;
  els.sshHostKeyTarget.textContent = target;
  els.sshHostKeyJumpRow.hidden = !host.jump;
  els.sshHostKeyJump.textContent = host.jump || '—';
  const fingerprints = Array.isArray(info.fingerprints) ? info.fingerprints : [];
  els.sshHostKeyFingerprint.textContent = fingerprints.length ? fingerprints.join('\n') : '未知（请先确认服务器身份）';
  els.sshHostKeyIntro.textContent = role === 'jump'
    ? `无法验证跳板机 ${host.jump} 的身份：它当前使用的主机密钥与上次记录的不一致。`
    : role === 'target'
      ? `无法验证 ${target} 的身份：服务器当前使用的主机密钥与上次记录的不一致。`
      : `无法验证 ${target} 的身份：目标主机或跳板机的主机密钥与上次记录的不一致。`;
  els.sshHostKeyError.textContent = '';
  els.sshHostKeyResetButton.disabled = false;
  if (!els.sshHostKeyDialog.open) els.sshHostKeyDialog.showModal();
}

function renderWebMonitor() {
  if (!els.webMonitorToggle) return;
  const web = state.web || {};
  const enabled = Boolean(web.enabled);
  els.webMonitorToggle.textContent = enabled ? '关闭' : '开启';
  if (enabled) {
    const urls = web.urls || [];
    els.webMonitorStatus.textContent = urls.length
      ? '局域网内用浏览器打开下面的地址，只读查看主机监控。'
      : '服务已开启，但还没有检测到局域网地址。';
    els.webMonitorUrls.hidden = false;
    els.webMonitorUrls.textContent = urls.join('  ·  ');
  } else {
    els.webMonitorStatus.textContent = web.error
      ? `启动失败：${web.error}`
      : '未开启。开启后局域网内可直接用浏览器只读查看监控。';
    els.webMonitorUrls.hidden = true;
    els.webMonitorUrls.textContent = '';
  }
}

function renderUpdateState() {
  if (!els.updateStatusText) return;
  const info = state.update;
  const current = state.appVersion || info?.currentVersion || '';
  els.appVersion.textContent = current ? `v${current}` : '—';
  const platform = document.body.dataset.platform || 'darwin';
  const status = info?.status || 'idle';
  let text = '更新检查会在后台自动进行。';
  if (status === 'checking') text = '正在检查更新…';
  else if (status === 'up-to-date') text = `已是最新版本（v${current || info.version}）。`;
  else if (status === 'available') text = `发现新版本 v${info.version}，即将开始下载…`;
  else if (status === 'downloading') {
    const total = info.totalBytes ? formatBytes(info.totalBytes) : '未知大小';
    const speed = info.speed ? ` · ${formatBytes(info.speed)}/s` : '';
    text = `正在下载 v${info.version}… ${info.progress || 0}%（${formatBytes(info.downloadedBytes)} / ${total}${speed}）`;
  } else if (status === 'ready') {
    const verified = info.verified ? '，SHA-256 已校验' : '';
    const action = platform === 'win32'
      ? '点击「打开安装包」会在资源管理器中选中安装包并退出应用，双击安装包即可完成更新'
      : platform === 'darwin'
        ? '点击「打开安装包」会打开安装包并退出应用，把 DeskFlow Drop 拖进「应用程序」完成更新'
        : '点击「打开安装包」打开文件所在位置';
    text = `新版本 v${info.version} 已下载${verified}；${action}。`;
  } else if (status === 'error') {
    text = info.error || '检查更新失败';
  }
  els.updateStatusText.textContent = text;
  const busy = status === 'checking' || status === 'downloading';
  els.checkUpdatesButton.disabled = busy;
  els.checkUpdatesButton.setAttribute('aria-busy', String(busy));
  els.updateProgressTrack.hidden = status !== 'downloading';
  els.updateProgressFill.style.width = `${Math.max(0, Math.min(100, info?.progress || 0))}%`;
  const ready = status === 'ready';
  els.installUpdateButton.hidden = !ready;
  els.installUpdateButton.textContent = platform === 'linux' ? '打开所在位置' : '打开安装包';
  els.openReleaseButton.hidden = !info?.releaseUrl;
  els.updateActions.hidden = !ready && !info?.releaseUrl;
  syncUpdateProxyControls();
}

function syncUpdateProxyControls(force = false) {
  const proxy = state.update?.proxy || '';
  if (!force && (proxy === lastSyncedProxy || document.activeElement === els.updateProxyInput)) return;
  lastSyncedProxy = proxy;
  if (proxy === 'direct') {
    els.updateProxySelect.value = 'direct';
    els.updateProxyInput.hidden = true;
    els.saveUpdateProxyButton.hidden = true;
    els.updateProxyHint.hidden = true;
  } else if (proxy) {
    els.updateProxySelect.value = 'custom';
    els.updateProxyInput.value = proxy;
    els.updateProxyInput.hidden = false;
    els.saveUpdateProxyButton.hidden = false;
    els.updateProxyHint.hidden = false;
  } else {
    els.updateProxySelect.value = '';
    els.updateProxyInput.hidden = true;
    els.saveUpdateProxyButton.hidden = true;
    els.updateProxyHint.hidden = true;
  }
}

function applyUpdate(update) {
  if (!update) return;
  const signature = JSON.stringify(update);
  if (signature === lastUpdateSignature) return;
  lastUpdateSignature = signature;
  state.update = update;
  renderUpdateState();
  let toastedError = false;
  if (manualUpdateCheck && update.status !== 'checking') {
    manualUpdateCheck = false;
    if (update.status === 'up-to-date') {
      toast(`已是最新版本 v${update.version || update.currentVersion}`, 'success');
    } else if (update.status === 'error') {
      toast(update.error || '检查更新失败', 'error');
      toastedError = true;
    }
  }
  if (update.status !== lastUpdateStatus) {
    if (update.status === 'ready') toast(`新版本 v${update.version} 已下载，可在「使用帮助」中安装`, 'success');
    if (update.status === 'error' && update.version && !toastedError) toast(update.error || '更新失败', 'error');
    lastUpdateStatus = update.status;
  }
}

function updateNotesMeta() {
  const value = els.notesInput.value;
  const lines = value ? value.split('\n').length : 0;
  els.notesMeta.textContent = `${value.length} 字符 · ${lines} 行`;
}

function loadNotes() {
  if (!api || !api.getNotes) return;
  api.getNotes().then((text) => {
    if (notesLoaded || notesDirty) return;
    notesLoaded = true;
    els.notesInput.value = typeof text === 'string' ? text : '';
    updateNotesMeta();
  }).catch(() => {});
}

async function flushNotesSave() {
  if (!notesPendingSave || !api?.saveNotes) return;
  clearTimeout(notesSaveTimer);
  notesSaveTimer = null;
  notesPendingSave = false;
  try {
    await api.saveNotes(els.notesInput.value);
    els.notesStatus.textContent = '已保存';
  } catch (error) {
    els.notesStatus.textContent = '保存失败';
    toast(error.message, 'error');
  }
}

function queueNotesSave(delay = 500) {
  notesDirty = true;
  notesPendingSave = true;
  clearTimeout(notesSaveTimer);
  els.notesStatus.textContent = '保存中…';
  notesSaveTimer = setTimeout(() => { flushNotesSave(); }, delay);
}

function syncSshAuthUi() {
  els.sshKeyField.hidden = els.sshAuthType.value !== 'key';
}

async function quickAddForward() {
  const host = selectedSshHost();
  if (!host) return;
  const port = Number(els.quickForwardPort.value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    toast('请输入 1–65535 的端口', 'error');
    els.quickForwardPort.focus();
    return;
  }
  els.quickForwardButton.disabled = true;
  try {
    const result = await api.quickSshForward({ hostId: host.id, port });
    els.quickForwardPort.value = '';
    toast(`已启动：本机 127.0.0.1:${result.localPort} → 服务器 127.0.0.1:${result.serverPort}`, 'success');
    renderSsh();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    els.quickForwardButton.disabled = false;
  }
}

function openSshHostDialog(host = null) {
  sshEditingId = host?.id || '';
  els.sshHostDialogTitle.textContent = host ? '编辑 SSH 主机' : 'SSH 主机';
  els.sshHostDialogKicker.textContent = host ? '更新连接信息' : '添加远程主机';
  els.sshHostFormError.textContent = '';
  els.sshHostFormError.classList.remove('is-success');
  els.sshHostNameInput.value = host?.name || '';
  els.sshHostAddressInput.value = host?.host || '';
  els.sshHostPortInput.value = host?.port || 22;
  els.sshHostUserInput.value = host?.username || '';
  els.sshHostJumpInput.value = host?.jump || '';
  els.sshHostGpuUserInput.value = host?.gpuUserPattern || '';
  els.sshHostAutoConnect.checked = Boolean(host?.autoConnect);
  els.sshAuthType.value = host?.authType || 'key';
  els.sshKeyPathInput.value = host?.keyPath || '~/.ssh/id_ed25519';
  els.sshHostSubmit.textContent = host ? '保存修改' : '保存主机';
  els.sshTestButton.disabled = !state.sshAvailable;
  els.sshTestButton.title = state.sshAvailable ? '' : '未找到 ssh 命令';
  syncSshAuthUi();
  els.sshHostDialog.showModal();
  setTimeout(() => els.sshHostAddressInput.focus(), 50);
}

function sshHostPayload() {
  return {
    id: sshEditingId || undefined,
    name: els.sshHostNameInput.value.trim(),
    host: els.sshHostAddressInput.value.trim(),
    port: Number(els.sshHostPortInput.value),
    username: els.sshHostUserInput.value.trim(),
    jump: els.sshHostJumpInput.value.trim(),
    gpuUserPattern: els.sshHostGpuUserInput.value.trim(),
    autoConnect: els.sshHostAutoConnect.checked,
    authType: els.sshAuthType.value,
    keyPath: els.sshKeyPathInput.value.trim()
  };
}

function updateSshForwardHint() {
  const direction = els.sshForwardDirection.value;
  const bindHost = els.sshForwardBindHost.value.trim() || '127.0.0.1';
  const bindPort = els.sshForwardBindPort.value || '端口';
  const targetHost = els.sshForwardTargetHost.value.trim() || '127.0.0.1';
  const targetPort = els.sshForwardTargetPort.value || '端口';
  els.sshForwardHint.textContent = direction === 'local'
    ? `本机 ${bindHost}:${bindPort} → 远端 ${targetHost}:${targetPort}`
    : `远端 ${bindHost}:${bindPort} → 本机 ${targetHost}:${targetPort}`;
}

function openSshForwardDialog(rule = null) {
  const host = selectedSshHost();
  if (!host) return;
  sshForwardEditingId = rule?.id || '';
  els.sshForwardDialogTitle.textContent = rule ? '编辑转发' : '添加转发';
  els.sshForwardDialogKicker.textContent = host.name;
  els.sshForwardFormError.textContent = '';
  els.sshForwardNameInput.value = rule?.name || '';
  els.sshForwardDirection.value = rule?.direction || 'local';
  els.sshForwardBindHost.value = rule?.bindHost || '127.0.0.1';
  els.sshForwardBindPort.value = rule?.bindPort || 8888;
  els.sshForwardTargetHost.value = rule?.targetHost || '127.0.0.1';
  els.sshForwardTargetPort.value = rule?.targetPort || 6006;
  els.sshForwardAutoStart.checked = Boolean(rule?.autoStart);
  els.sshForwardSubmit.textContent = rule ? '保存修改' : '保存规则';
  updateSshForwardHint();
  els.sshForwardDialog.showModal();
  setTimeout(() => els.sshForwardBindPort.focus(), 50);
}

function sshForwardPayload() {
  return {
    id: sshForwardEditingId || undefined,
    hostId: selectedSshHost()?.id,
    name: els.sshForwardNameInput.value.trim(),
    direction: els.sshForwardDirection.value,
    bindHost: els.sshForwardBindHost.value.trim(),
    bindPort: Number(els.sshForwardBindPort.value),
    targetHost: els.sshForwardTargetHost.value.trim(),
    targetPort: Number(els.sshForwardTargetPort.value),
    autoStart: els.sshForwardAutoStart.checked
  };
}

function applySshUpdate(payload) {
  if (!payload || typeof payload !== 'object') return;
  state.sshAvailable = Boolean(payload.available);
  if (payload.refreshSeconds) state.sshRefreshSeconds = payload.refreshSeconds;
  state.sshHosts = Array.isArray(payload.hosts) ? payload.hosts : [];
  state.sshForwards = Array.isArray(payload.forwards) ? payload.forwards : [];
  syncSshRefreshSelect();
  renderSshHosts();
  maybePromptHostKey();
  if (document.body.dataset.page !== 'ssh') return;
  if (payload.reason === 'metrics') updateSshMetrics();
  else renderSshDetail();
}

function openConnectionDialog() {
  els.connectionError.textContent = '';
  els.connectionDialog.showModal();
  renderPeers();
  if (api?.refreshPeers) api.refreshPeers().catch(() => {});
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
  for (const tab of els.pageTabs) {
    tab.addEventListener('click', () => setPage(tab.dataset.pageTarget));
  }
  $('#minimizeButton').addEventListener('click', () => api.minimize());
  $('#maximizeButton').addEventListener('click', () => api.maximize());
  $('#closeButton').addEventListener('click', () => api.close());
  els.addSshHostButton.addEventListener('click', () => openSshHostDialog());
  els.sshEmptyAddButton.addEventListener('click', () => openSshHostDialog());
  els.exportSshConfigButton.addEventListener('click', async () => {
    try {
      const result = await api.exportSshConfig();
      if (!result) return;
      toast(`已导出 ${result.hosts} 台主机、${result.forwards} 条转发规则`, 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
  els.importSshConfigButton.addEventListener('click', async () => {
    try {
      const result = await api.importSshConfig();
      if (!result) return;
      const skipped = result.skippedHosts + result.skippedForwards;
      toast(`已导入 ${result.hosts} 台主机、${result.forwards} 条规则${skipped ? `，跳过重复 ${skipped} 项` : ''}`, 'success');
      renderSsh();
    } catch (error) { toast(error.message, 'error'); }
  });
  els.sshRefreshSelect.addEventListener('change', async () => {
    try {
      await api.setSshRefresh(Number(els.sshRefreshSelect.value));
      toast(`SSH 刷新频率已设为 ${els.sshRefreshSelect.value} 秒`, 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
  els.sshAuthType.addEventListener('change', syncSshAuthUi);
  els.chooseSshKeyButton.addEventListener('click', async () => {
    try {
      const file = await api.chooseSshKey();
      if (file) {
        els.sshKeyPathInput.value = file;
        els.sshAuthType.value = 'key';
        syncSshAuthUi();
      }
    } catch (error) { toast(error.message, 'error'); }
  });
  els.sshHostForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.sshHostSubmit.disabled) return;
    els.sshHostFormError.classList.remove('is-success');
    els.sshHostFormError.textContent = '';
    const editing = Boolean(sshEditingId);
    els.sshHostSubmit.disabled = true;
    els.sshHostSubmit.setAttribute('aria-busy', 'true');
    try {
      const host = await api.saveSshHost(sshHostPayload());
      if (host.id !== sshSelectedId) closeHostDetailDialogs();
      sshSelectedId = host.id;
      els.sshHostDialog.close();
      toast(editing ? '主机已更新' : '主机已添加', 'success');
      renderSsh();
    } catch (error) {
      els.sshHostFormError.textContent = error.message;
    } finally {
      els.sshHostSubmit.disabled = false;
      els.sshHostSubmit.removeAttribute('aria-busy');
    }
  });
  els.sshTestButton.addEventListener('click', async () => {
    const original = els.sshTestButton.textContent;
    els.sshTestButton.disabled = true;
    els.sshTestButton.setAttribute('aria-busy', 'true');
    els.sshTestButton.textContent = '测试中…';
    els.sshHostFormError.classList.remove('is-success');
    els.sshHostFormError.textContent = '';
    try {
      const result = await api.testSshHost(sshHostPayload());
      els.sshHostFormError.textContent = `连接成功：${result.output.replace('DFD_OK', '').trim() || 'SSH 可用'}`;
      els.sshHostFormError.classList.add('is-success');
    } catch (error) {
      els.sshHostFormError.textContent = error.message;
    } finally {
      els.sshTestButton.disabled = false;
      els.sshTestButton.removeAttribute('aria-busy');
      els.sshTestButton.textContent = original;
    }
  });
  els.sshConnectButton.addEventListener('click', async () => {
    const host = selectedSshHost();
    if (!host) return;
    try {
      if (host.status === 'online' || host.status === 'connecting') await api.disconnectSsh(host.id);
      else {
        hostKeyPrompted.delete(host.id);
        await api.connectSsh(host.id);
      }
    } catch (error) { toast(error.message, 'error'); }
  });
  els.sshEditHostButton.addEventListener('click', () => {
    const host = selectedSshHost();
    if (host) openSshHostDialog(host);
  });
  els.sshDeleteHostButton.addEventListener('click', async () => {
    const host = selectedSshHost();
    if (!host || !confirm(`删除 SSH 主机「${host.name}」及其转发规则？`)) return;
    try {
      await api.deleteSshHost(host.id);
      closeHostDetailDialogs();
      sshSelectedId = '';
      toast('主机已删除');
      renderSsh();
    } catch (error) { toast(error.message, 'error'); }
  });
  els.sshResetHostKeyButton.addEventListener('click', () => {
    const host = selectedSshHost();
    if (!host) return;
    hostKeyPrompted.delete(host.id);
    openHostKeyDialog(host);
  });
  els.sshHostKeyResetButton.addEventListener('click', async () => {
    const host = state.sshHosts.find((item) => item.id === sshHostKeySelectedId);
    if (!host) {
      els.sshHostKeyDialog.close();
      return;
    }
    els.sshHostKeyResetButton.disabled = true;
    els.sshHostKeyError.textContent = '';
    try {
      await api.resetSshHostKey(host.id);
      hostKeyPrompted.delete(host.id);
      els.sshHostKeyDialog.close();
      toast('指纹已重置，正在重新连接…', 'success');
      await api.connectSsh(host.id);
    } catch (error) {
      els.sshHostKeyError.textContent = error.message;
    } finally {
      els.sshHostKeyResetButton.disabled = false;
    }
  });
  els.checkUpdatesButton.addEventListener('click', async () => {
    manualUpdateCheck = true;
    try {
      const info = await api.checkUpdates();
      applyUpdate(info);
    } catch (error) {
      manualUpdateCheck = false;
      toast(error.message, 'error');
    }
  });
  els.installUpdateButton.addEventListener('click', async () => {
    try {
      const result = await api.installUpdate();
      if (result.action === 'opened') {
        const text = document.body.dataset.platform === 'win32'
          ? '已打开安装包位置，应用即将退出，请双击安装包完成更新'
          : '已打开安装包，应用即将退出，请把 DeskFlow Drop 拖进「应用程序」完成更新';
        toast(text, 'success');
      } else if (result.action === 'revealed') {
        toast('已打开下载位置', 'success');
      }
    } catch (error) { toast(error.message, 'error'); }
  });
  els.openReleaseButton.addEventListener('click', () => {
    const url = state.update?.releaseUrl;
    if (!url) return;
    api.openExternal(url).catch((error) => toast(error.message, 'error'));
  });
  els.updateProxySelect.addEventListener('change', async () => {
    const value = els.updateProxySelect.value;
    if (value === 'custom') {
      els.updateProxyInput.hidden = false;
      els.saveUpdateProxyButton.hidden = false;
      els.updateProxyHint.hidden = false;
      els.updateProxyInput.focus();
      return;
    }
    try {
      await api.saveUpdateProxy(value === 'direct' ? 'direct' : '');
      els.updateProxyInput.hidden = true;
      els.saveUpdateProxyButton.hidden = true;
      els.updateProxyHint.hidden = true;
      toast(value === 'direct' ? '下载代理：直连' : '下载代理：跟随系统', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  els.saveUpdateProxyButton.addEventListener('click', async () => {
    const value = els.updateProxyInput.value.trim();
    if (!value) {
      toast('请输入代理地址，例如 http://127.0.0.1:10808', 'error');
      els.updateProxyInput.focus();
      return;
    }
    try {
      await api.saveUpdateProxy(value);
      toast('代理已保存，下次检查更新生效', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  els.notesInput.addEventListener('input', () => {
    updateNotesMeta();
    queueNotesSave();
  });
  els.notesInput.addEventListener('blur', () => { flushNotesSave(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushNotesSave();
  });
  window.addEventListener('beforeunload', () => { flushNotesSave(); });
  els.copyNotesButton.addEventListener('click', async () => {
    if (!els.notesInput.value) return toast('记事本还是空的');
    try {
      await navigator.clipboard.writeText(els.notesInput.value);
      toast('已复制到剪贴板', 'success');
    } catch {
      toast('无法访问剪贴板，请手动选择复制', 'error');
    }
  });
  els.clearNotesButton.addEventListener('click', () => {
    if (!els.notesInput.value || !confirm('清空记事本全部内容？')) return;
    els.notesInput.value = '';
    updateNotesMeta();
    queueNotesSave(0);
  });
  els.addSshForwardButton.addEventListener('click', () => openSshForwardDialog());
  els.quickForwardButton.addEventListener('click', quickAddForward);
  els.quickForwardPort.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      quickAddForward();
    }
  });
  els.tempThemeButton.addEventListener('click', openTempThemeDialog);
  els.tempThemeSaveButton.addEventListener('click', async () => {
    const warnAt = Number(els.tempWarnAt.value);
    const dangerAt = Number(els.tempDangerAt.value);
    if (!Number.isFinite(warnAt) || !Number.isFinite(dangerAt) || warnAt >= dangerAt) {
      els.tempThemeError.textContent = '请填写阈值，并确保偏高阈值小于危险阈值';
      return;
    }
    els.tempThemeSaveButton.disabled = true;
    try {
      const theme = await api.saveTempTheme({
        warnAt,
        dangerAt,
        normal: els.tempNormalColor.value,
        warn: els.tempWarnColor.value,
        danger: els.tempDangerColor.value
      });
      state.tempTheme = theme;
      els.tempThemeDialog.close();
      updateSshMetrics();
      toast('温度配色已保存', 'success');
    } catch (error) {
      els.tempThemeError.textContent = error.message;
    } finally {
      els.tempThemeSaveButton.disabled = false;
    }
  });
  els.sshGpuColumnsSelect.addEventListener('change', async () => {
    const columns = Number(els.sshGpuColumnsSelect.value) || 0;
    state.gpuColumns = columns;
    applyGpuColumns();
    try {
      await api.saveGpuColumns(columns);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  for (const button of els.diskViewButtons || []) {
    button.addEventListener('click', () => {
      const view = button.dataset.diskView === 'physical' ? 'physical' : 'mounts';
      if (diskViewMode === view) return;
      diskViewMode = view;
      renderDiskDetails();
    });
  }
  els.sshDiskCard.addEventListener('click', openDiskDialog);
  els.sshDiskCard.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openDiskDialog();
    }
  });
  els.sshCpuCard.addEventListener('click', openCpuDialog);
  els.sshCpuCard.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openCpuDialog();
    }
  });
  els.sshMemoryCard.addEventListener('click', openMemoryDialog);
  els.sshMemoryCard.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openMemoryDialog();
    }
  });
  els.sshAlertsButton.addEventListener('click', openAlertsDialog);
  els.sshHistoryButton.addEventListener('click', openHistoryDialog);
  els.alertsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    saveAlertsForm();
  });
  els.testAlertsButton.addEventListener('click', testAlerts);
  els.historyRanges.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-hours]');
    if (!button) return;
    const hours = Number(button.dataset.hours);
    if (![1, 6, 24, 168].includes(hours) || hours === historyHours) return;
    historyHours = hours;
    syncHistoryRanges();
    loadHistory();
  });
  els.cpuDialog.addEventListener('close', () => {
    if (!cpuDetailHostId) return;
    const hostId = cpuDetailHostId;
    cpuDetailHostId = '';
    cpuDetailMetrics = null;
    window.deskflow.stopSshCpuDetails(hostId).catch(() => {});
  });
  els.sshForwardDirection.addEventListener('change', updateSshForwardHint);
  for (const input of [els.sshForwardBindHost, els.sshForwardBindPort, els.sshForwardTargetHost, els.sshForwardTargetPort]) {
    input.addEventListener('input', updateSshForwardHint);
  }
  els.sshForwardForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.sshForwardSubmit.disabled) return;
    els.sshForwardFormError.textContent = '';
    const editing = Boolean(sshForwardEditingId);
    els.sshForwardSubmit.disabled = true;
    els.sshForwardSubmit.setAttribute('aria-busy', 'true');
    try {
      await api.saveSshForward(sshForwardPayload());
      els.sshForwardDialog.close();
      toast(editing ? '转发规则已更新' : '转发规则已添加', 'success');
      renderSsh();
    } catch (error) {
      els.sshForwardFormError.textContent = error.message;
    } finally {
      els.sshForwardSubmit.disabled = false;
      els.sshForwardSubmit.removeAttribute('aria-busy');
    }
  });
  $('#changeFolderButton').addEventListener('click', async () => {
    try {
      const folder = await api.chooseFolder();
      if (folder) toast(`接收位置已更改：${folder}`, 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
  $('#openReceiveFolderButton').addEventListener('click', async () => {
    try {
      await api.openReceiveFolder();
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
    if (!event.dataTransfer?.types?.includes('Files')) return;
    dragDepth += 1;
    els.dropzone.classList.add('is-dragging');
  });
  els.dropzone.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.dataTransfer.dropEffect = 'copy';
  });
  els.dropzone.addEventListener('dragleave', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.dropzone.classList.remove('is-dragging');
  });
  els.dropzone.addEventListener('drop', (event) => {
    dragDepth = 0;
    els.dropzone.classList.remove('is-dragging');
    const paths = [...(event.dataTransfer?.files || [])].map((file) => api.pathForFile(file)).filter(Boolean);
    sendPaths(paths);
  });
  window.addEventListener('blur', () => {
    dragDepth = 0;
    els.dropzone.classList.remove('is-dragging');
  });
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    els.dropzone.classList.remove('is-dragging');
  });

  els.connectionForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.connectionError.textContent = '';
    const peerId = manualMode ? '' : selectedPeerId;
    const manualHost = manualMode ? els.manualHost.value.trim() : '';
    if (manualMode && !manualHost) {
      els.connectionError.textContent = '请输入对方的 IP 地址或主机名';
      els.manualHost.focus();
      return;
    }
    if (!manualMode && !peerId) {
      els.connectionError.textContent = '请选择一台设备，或手动填写 IP 地址';
      return;
    }
    try {
      const peer = await api.connect({
        peerId,
        code: els.remoteCode.value,
        manualHost,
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
  $('#helpButton').addEventListener('click', () => {
    syncUpdateProxyControls(true);
    renderWebMonitor();
    $('#helpDialog').showModal();
  });
  els.webMonitorToggle.addEventListener('click', async () => {
    const enable = !(state.web && state.web.enabled);
    els.webMonitorToggle.disabled = true;
    try {
      const web = await api.setWebMonitor(enable);
      state.web = web;
      renderWebMonitor();
      if (web.enabled) {
        const url = (web.urls || [])[0] || `http://本机IP:${web.port}`;
        toast(`Web 监控已开启：${url}`, 'success');
      } else {
        toast('Web 监控已关闭');
      }
    } catch (error) {
      toast(`操作失败：${error.message}`, 'error');
      renderWebMonitor();
    } finally {
      els.webMonitorToggle.disabled = false;
    }
  });
  $('#helpDialog').addEventListener('close', () => syncUpdateProxyControls(true));
  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => document.getElementById(button.dataset.close).close());
  });
  document.querySelectorAll('dialog').forEach((dialog) => {
    if (dialog.hasAttribute('data-no-backdrop-close')) return;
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
  try {
    const savedPage = localStorage.getItem('dfd.page');
    if (savedPage && savedPage !== 'transfer' && ['ssh', 'notes'].includes(savedPage)) {
      setPage(savedPage);
    }
  } catch {}
  renderState();
  if (!api) {
    toast('请在 Electron 桌面应用中使用此工具', 'error');
    return;
  }
  try {
    state = await api.getState();
    document.body.dataset.platform = state.info.platform;
    selectedPeerId = state.connectedPeer?.peerId || '';
    try {
      const savedHost = localStorage.getItem('dfd.sshHost');
      if (savedHost && state.sshHosts.some((host) => host.id === savedHost)) {
        sshSelectedId = savedHost;
      }
    } catch {}
    renderState();
    initialStateLoaded = true;
    renderUpdateState();
    if (state.update) applyUpdate(state.update);
    if (document.body.dataset.page === 'ssh') renderSsh();
    api.onState((next) => {
      state = next;
      if (!els.connectionDialog.open) selectedPeerId = next.connectedPeer?.peerId || selectedPeerId;
      renderState();
      if (state.update) applyUpdate(state.update);
    });
    if (api.onSshUpdate) api.onSshUpdate(applySshUpdate);
    if (api.onSshCpuDetail) api.onSshCpuDetail(handleCpuDetail);
    if (api.onUpdate) api.onUpdate(applyUpdate);
    loadNotes();
  } catch (error) {
    toast(`读取应用状态失败：${error.message}`, 'error');
  }
}

start();

window.addEventListener('dfd-tauri-drag', (event) => {
  const detail = event.detail || {};
  if (document.body.dataset.page !== 'transfer') return;
  if (detail.type === 'enter' || detail.type === 'over') {
    els.dropzone.classList.add('is-dragging');
  } else if (detail.type === 'leave') {
    els.dropzone.classList.remove('is-dragging');
  } else if (detail.type === 'drop') {
    els.dropzone.classList.remove('is-dragging');
    const paths = (detail.paths || []).filter((item) => typeof item === 'string');
    if (paths.length) sendPaths(paths);
  }
});
