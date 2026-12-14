'use strict';

const $ = (selector) => document.querySelector(selector);

const els = {
  liveDot: $('#liveDot'),
  updatedAt: $('#updatedAt'),
  hostCount: $('#hostCount'),
  hostList: $('#hostList'),
  hostEmpty: $('#hostEmpty'),
  placeholder: $('#placeholder'),
  detail: $('#detail'),
  hostAddress: $('#hostAddress'),
  hostName: $('#hostName'),
  statusDot: $('#statusDot'),
  statusText: $('#statusText'),
  hostMeta: $('#hostMeta'),
  ringCards: $('#ringCards'),
  gpuCard: $('#gpuCard'),
  gpuMeta: $('#gpuMeta'),
  gpuGrid: $('#gpuGrid'),
  gpuDialog: $('#gpuDialog'),
  gpuDialogTitle: $('#gpuDialogTitle'),
  gpuProcessMeta: $('#gpuProcessMeta'),
  gpuProcessList: $('#gpuProcessList'),
  forwardCount: $('#forwardCount'),
  forwardList: $('#forwardList'),
  cpuDialog: $('#cpuDialog'),
  cpuLoads: $('#cpuLoads'),
  cpuMeta: $('#cpuMeta'),
  cpuCores: $('#cpuCores'),
  cpuProcs: $('#cpuProcs'),
  refreshCpuButton: $('#refreshCpuButton'),
  memoryDialog: $('#memoryDialog'),
  memoryMeta: $('#memoryMeta'),
  memoryList: $('#memoryList'),
  memoryControllers: $('#memoryControllers'),
  diskDialog: $('#diskDialog'),
  diskMeta: $('#diskMeta'),
  diskList: $('#diskList')
};

let state = { hosts: [], forwards: [], sshRefreshSeconds: 3, tempTheme: null };
let selectedId = '';
let refreshTimer = null;
let cpuHostId = '';
let cpuRequestId = 0;
let memoryHostId = '';
let memoryRequestId = 0;

const STATUS_LABELS = { offline: '未连接', connecting: '连接中', online: '在线', error: '失败' };
const RING_STOPS = [
  [0, [42, 190, 145]],
  [35, [96, 200, 120]],
  [55, [163, 208, 90]],
  [75, [234, 179, 60]],
  [90, [236, 128, 82]],
  [100, [229, 83, 88]]
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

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

function tempColor(value) {
  const theme = state.tempTheme || {};
  const warnAt = Number.isFinite(theme.warnAt) ? theme.warnAt : 65;
  const dangerAt = Number.isFinite(theme.dangerAt) ? theme.dangerAt : 80;
  if (value >= dangerAt) return theme.danger || '#e05a54';
  if (value >= warnAt) return theme.warn || '#f2994a';
  return theme.normal || '#21a179';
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

function loadCaption(percent) {
  if (percent === null) return '等待数据';
  if (percent < 50) return '运行流畅';
  if (percent < 80) return '运行繁忙';
  return '负载较高';
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = await response.json();
      if (body && body.error) message = body.error;
    } catch {}
    throw new Error(message);
  }
  return response.json();
}

function scheduleNext(delay) {
  clearTimeout(refreshTimer);
  const seconds = Math.max(2, Number(state.sshRefreshSeconds) || 3);
  refreshTimer = setTimeout(refreshState, delay || seconds * 1000);
}

async function refreshState() {
  try {
    state = await fetchJson('/api/state');
    els.liveDot.classList.remove('off');
    els.updatedAt.textContent = `更新于 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
    if (!state.hosts.some((host) => host.id === selectedId)) {
      selectedId = state.hosts[0]?.id || '';
    }
    renderHosts();
    renderSelected();
    scheduleNext();
  } catch (error) {
    els.liveDot.classList.add('off');
    els.updatedAt.textContent = `连接中断：${error.message}`;
    scheduleNext(5000);
  }
}

function renderHosts() {
  els.hostCount.textContent = state.hosts.length ? `${state.hosts.length} 台` : '';
  els.hostList.replaceChildren();
  for (const host of state.hosts) {
    const button = el('button', `host${host.id === selectedId ? ' active' : ''}`);
    button.type = 'button';
    const composite = compositeLoad(host.metrics);
    const load = el('span', 'host-load', composite === null ? '—' : `${Math.round(composite)}%`);
    if (composite !== null) load.style.color = ringTextColor(composite);
    button.append(
      el('span', `dot ${host.status || ''}`),
      el('span', 'host-name', host.name || host.host),
      load,
      el('span', 'host-address', `${host.host}:${host.port}`)
    );
    button.addEventListener('click', () => {
      selectedId = host.id;
      renderHosts();
      renderSelected();
    });
    els.hostList.append(button);
  }
  els.hostEmpty.hidden = state.hosts.length > 0;
}

function renderSelected() {
  const host = state.hosts.find((item) => item.id === selectedId);
  els.detail.hidden = !host;
  els.placeholder.hidden = Boolean(host);
  if (!host) return;
  els.hostAddress.textContent = `SSH · ${host.host}:${host.port}`;
  els.hostName.textContent = host.name || host.host;
  els.statusDot.className = `dot ${host.status || ''}`;
  els.statusText.textContent = STATUS_LABELS[host.status] || host.status || '未连接';
  els.hostMeta.textContent = host.status === 'online'
    ? `每 ${state.sshRefreshSeconds || 3} 秒刷新 · 只读`
    : (host.error || '等待连接');
  renderRings(host);
  renderGpu(host.metrics);
  renderForwards(host.id);
}

function makeRing({ label, percent, caption, temp, onClick }) {
  const item = el('div', 'ring-item');
  const ring = el('div', 'ring');
  const has = Number.isFinite(percent);
  const value = has ? Math.max(0, Math.min(100, percent)) : 0;
  ring.style.setProperty('--p', String(Math.round(value)));
  ring.style.setProperty('--c', has ? ringColor(value) : '#aabdc8');
  const body = el('div', 'ring-body');
  const number = el('span', 'ring-value', has ? `${Math.round(value)}%` : '—');
  if (has) number.style.color = ringColor(value);
  body.append(number, el('span', 'ring-label', label));
  ring.append(body);
  if (Number.isFinite(temp)) {
    const pill = el('span', 'ring-temp', `${temp}°C`);
    pill.style.color = tempColor(temp);
    ring.append(pill);
  }
  item.append(ring);
  if (caption) item.append(el('div', 'ring-caption', caption));
  if (onClick) {
    item.classList.add('clickable');
    ring.addEventListener('click', onClick);
  }
  return item;
}

function renderRings(host) {
  const metrics = host.metrics;
  const disks = metrics?.disks || [];
  const maxDisk = disks.length
    ? disks.reduce((best, disk) => ((disk.percent || 0) > (best.percent || 0) ? disk : best), disks[0])
    : null;
  const memory = metrics?.memory;
  const composite = compositeLoad(metrics);
  const load = metrics?.load || [];
  const coreCount = metrics?.cores || 0;
  els.ringCards.replaceChildren(
    makeRing({
      label: '负载',
      percent: composite,
      caption: loadCaption(composite)
    }),
    makeRing({
      label: 'CPU',
      percent: Number.isFinite(metrics?.cpuPercent) ? metrics.cpuPercent : null,
      caption: Number.isFinite(load[0]) && coreCount ? `(${load[0].toFixed(2)} / ${coreCount}) 核` : '等待数据',
      temp: metrics?.cpuTemperatureC,
      onClick: openCpu
    }),
    makeRing({
      label: '内存',
      percent: memory && Number.isFinite(memory.percent) ? memory.percent : null,
      caption: memory ? `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}` : '等待数据',
      onClick: openMemory
    }),
    makeRing({
      label: maxDisk ? maxDisk.mount : '硬盘',
      percent: maxDisk ? maxDisk.percent : null,
      caption: maxDisk ? `${formatBytes(maxDisk.usedBytes)} / ${formatBytes(maxDisk.totalBytes)} · ${disks.length} 块` : '等待数据',
      onClick: openDisk
    })
  );
}

function renderGpu(metrics) {
  const gpus = metrics?.gpus || [];
  els.gpuCard.hidden = gpus.length === 0;
  els.gpuMeta.textContent = gpus.length ? `${gpus.length} 卡` : '';
  els.gpuGrid.replaceChildren();
  for (const gpu of gpus) {
    const card = el('div', 'gpu');
    const head = el('div', 'gpu-head');
    const temp = el('span', 'gpu-temp', Number.isFinite(gpu.temperature) ? `${gpu.temperature}°C` : '—');
    if (Number.isFinite(gpu.temperature)) temp.style.color = tempColor(gpu.temperature);
    head.append(el('span', 'gpu-name', gpu.name || `GPU ${gpu.index}`), temp);
    card.append(head);
    card.append(
      gpuRow('核心', Number.isFinite(gpu.utilization) ? gpu.utilization : null, Number.isFinite(gpu.utilization) ? `${gpu.utilization.toFixed(0)}%` : '—', 'var(--orange)'),
      gpuRow(
        '显存',
        gpu.memoryTotalBytes > 0 ? gpu.memoryUsedBytes / gpu.memoryTotalBytes * 100 : null,
        gpu.memoryTotalBytes > 0 ? `${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}` : '—',
        'var(--green)'
      )
    );
    card.addEventListener('click', () => openGpu(gpu));
    els.gpuGrid.append(card);
  }
}

function openGpu(gpu) {
  const host = state.hosts.find((item) => item.id === selectedId);
  if (!host) return;
  const processes = (host.metrics?.processes || []).filter((process) => process.gpuIndex === gpu.index);
  const used = processes.reduce((sum, process) => sum + (process.memoryBytes || 0), 0);
  els.gpuDialogTitle.textContent = `GPU ${gpu.index} · ${gpu.name || ''}`;
  els.gpuProcessMeta.textContent = processes.length
    ? `${processes.length} 个进程 · 显存 ${formatBytes(used)} / ${formatBytes(gpu.memoryTotalBytes || 0)}`
    : '该显卡上没有正在运行的计算进程';
  els.gpuProcessList.replaceChildren();
  if (!processes.length) {
    els.gpuProcessList.append(el('div', 'empty-note', '没有正在使用该显卡的进程'));
  } else {
    const head = el('div', 'gpu-process gpu-process-head');
    for (const text of ['PID', '账户', '显存', '进程 / 目录']) head.append(el('span', '', text));
    els.gpuProcessList.append(head);
    for (const process of processes) {
      const name = el('div', 'gpu-process-name');
      name.append(
        el('strong', '', process.name || process.cmd || `PID ${process.pid}`),
        el('span', '', process.cwd || process.cmd || '')
      );
      const row = el('div', 'gpu-process');
      row.append(
        el('span', '', String(process.pid ?? '—')),
        el('span', '', process.user || '—'),
        el('span', '', formatBytes(process.memoryBytes || 0)),
        name
      );
      els.gpuProcessList.append(row);
    }
  }
  openDialog(els.gpuDialog);
}

function gpuRow(label, percent, text, color) {
  const row = el('div', 'gpu-row');
  const track = el('div', 'track');
  const fill = el('div', 'fill');
  fill.style.background = color;
  fill.style.width = `${Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0}%`;
  track.append(fill);
  row.append(el('span', 'gpu-label', label), track, el('span', 'gpu-value', text));
  return row;
}

function renderForwards(hostId) {
  const rules = state.forwards.filter((rule) => rule.hostId === hostId);
  els.forwardCount.textContent = rules.length ? `${rules.length} 条` : '';
  els.forwardList.replaceChildren();
  if (!rules.length) {
    els.forwardList.append(el('div', 'empty-row', '没有转发规则'));
    return;
  }
  for (const rule of rules) {
    const row = el('div', 'forward');
    const main = el('div');
    main.append(el('div', 'forward-name', rule.name || (rule.direction === 'local' ? '本地转发' : '远程转发')));
    const route = rule.direction === 'local'
      ? `本机 ${rule.bindHost}:${rule.bindPort} → 远端 ${rule.targetHost}:${rule.targetPort}`
      : `远端 ${rule.bindHost}:${rule.bindPort} → 本机 ${rule.targetHost}:${rule.targetPort}`;
    main.append(el('div', 'forward-route', route));
    const status = rule.status === 'running' ? '运行中' : rule.status === 'error' ? '失败' : '已停止';
    row.append(main, el('span', `forward-state${rule.status === 'running' ? ' running' : ''}`, status));
    els.forwardList.append(row);
  }
}

function openDialog(dialog) {
  if (!dialog.open) dialog.showModal();
}

async function openCpu() {
  const host = state.hosts.find((item) => item.id === selectedId);
  if (!host) return;
  cpuHostId = host.id;
  openDialog(els.cpuDialog);
  els.cpuLoads.replaceChildren();
  els.cpuCores.replaceChildren(el('div', 'empty-note', '正在读取核心与进程数据…'));
  els.cpuProcs.replaceChildren();
  els.cpuMeta.textContent = `${host.name || ''} · 正在采样 CPU 与进程…`;
  await loadCpu();
}

async function loadCpu() {
  const host = state.hosts.find((item) => item.id === cpuHostId);
  if (!host || !els.cpuDialog.open) return;
  const request = ++cpuRequestId;
  els.cpuMeta.textContent = `${host.name || ''} · 正在采样 CPU 与进程…`;
  try {
    const metrics = await fetchJson(`/api/cpu?hostId=${encodeURIComponent(host.id)}`);
    if (request !== cpuRequestId || !els.cpuDialog.open) return;
    renderCpu(host, metrics);
  } catch (error) {
    if (request !== cpuRequestId) return;
    els.cpuMeta.textContent = `${host.name || ''} · 读取失败：${error.message}`;
    els.cpuCores.replaceChildren(el('div', 'empty-note', '未能读取 CPU 详情'));
  }
}

function renderCpu(host, metrics) {
  els.cpuLoads.replaceChildren();
  const load = metrics?.load || [];
  for (const [label, value] of [['1 分钟负载', load[0]], ['5 分钟负载', load[1]], ['15 分钟负载', load[2]]]) {
    const tile = el('div', 'load-tile');
    tile.append(el('span', '', label), el('strong', '', Number.isFinite(value) ? value.toFixed(2) : '—'));
    els.cpuLoads.append(tile);
  }
  const cpus = metrics?.cpus || [];
  const temp = Number.isFinite(metrics?.cpuTemperatureC) ? `${metrics.cpuTemperatureC}°C` : '—';
  els.cpuMeta.textContent = `${host.name || ''} · ${metrics?.cores || cpus.length || '—'} 个逻辑核心 · 温度 ${temp}`;
  els.cpuCores.replaceChildren();
  const byPackage = new Map();
  for (const cpu of cpus) {
    const key = cpu.package === null || cpu.package === undefined ? 0 : cpu.package;
    if (!byPackage.has(key)) byPackage.set(key, []);
    byPackage.get(key).push(cpu);
  }
  for (const packageId of [...byPackage.keys()].sort((a, b) => a - b)) {
    if (byPackage.size > 1) {
      els.cpuCores.append(el('div', 'core-title', `CPU ${packageId}`));
    }
    const grid = el('div', 'core-grid');
    for (const cpu of byPackage.get(packageId)) {
      const percent = Number.isFinite(cpu.percent) ? cpu.percent : null;
      const cell = el('div', 'core');
      const head = el('div', 'core-head');
      head.append(el('span', '', `核心 ${cpu.index}`), el('b', '', percent === null ? '—' : `${percent.toFixed(0)}%`));
      const track = el('div', 'track');
      const fill = el('div', 'fill');
      fill.style.width = `${percent === null ? 0 : Math.max(0, Math.min(100, percent))}%`;
      fill.style.background = percent === null ? 'var(--line-strong)' : ringColor(percent);
      track.append(fill);
      cell.append(head, track);
      grid.append(cell);
    }
    els.cpuCores.append(grid);
  }
  if (!byPackage.size) els.cpuCores.append(el('div', 'empty-note', '没有检测到每个核心的数据'));

  els.cpuProcs.replaceChildren();
  const processes = [...(metrics?.topProcesses || [])]
    .sort((a, b) => (Number(b.cpuPercent) || 0) - (Number(a.cpuPercent) || 0));
  if (!processes.length) {
    els.cpuProcs.append(el('div', 'empty-note', '没有获取到进程占用数据'));
    return;
  }
  const head = el('div', 'proc proc-head');
  for (const text of ['CPU', 'PID', '账户', '内存', '命令']) head.append(el('span', '', text));
  els.cpuProcs.append(head);
  for (const process of processes) {
    const row = el('div', 'proc');
    const cpuPercent = Number(process.cpuPercent) || 0;
    const cpuCell = el('b', 'proc-cpu');
    const dot = el('i', 'proc-dot');
    dot.style.background = ringColor(cpuPercent);
    cpuCell.append(dot, document.createTextNode(`${cpuPercent.toFixed(1)}%`));
    row.append(
      cpuCell,
      el('span', 'proc-pid', String(process.pid ?? '—')),
      el('span', 'proc-user', process.user || '—'),
      el('span', 'proc-mem', `${(Number(process.memPercent) || 0).toFixed(1)}%`),
      el('span', 'proc-cmd', process.cmd || '—')
    );
    els.cpuProcs.append(row);
  }
}

async function openMemory() {
  const host = state.hosts.find((item) => item.id === selectedId);
  if (!host) return;
  memoryHostId = host.id;
  openDialog(els.memoryDialog);
  els.memoryMeta.textContent = `${host.name || ''} · 正在读取内存条信息…`;
  els.memoryList.replaceChildren(el('div', 'empty-note', '读取中…'));
  els.memoryControllers.replaceChildren();
  await loadMemory();
}

async function loadMemory() {
  const host = state.hosts.find((item) => item.id === memoryHostId);
  if (!host || !els.memoryDialog.open) return;
  const request = ++memoryRequestId;
  try {
    const details = await fetchJson(`/api/memory?hostId=${encodeURIComponent(host.id)}`);
    if (request !== memoryRequestId || !els.memoryDialog.open) return;
    renderMemory(host, details);
  } catch (error) {
    if (request !== memoryRequestId) return;
    els.memoryMeta.textContent = `${host.name || ''} · 读取失败：${error.message}`;
    els.memoryList.replaceChildren(el('div', 'empty-note', '未能读取内存条信息'));
  }
}

function renderMemory(host, details) {
  const dimms = details?.dimms || [];
  const total = dimms.reduce((sum, dimm) => sum + (dimm.sizeBytes || 0), 0);
  const source = details?.source === 'dmi' ? 'SMBIOS' : details?.source === 'edac' ? 'EDAC' : '';
  els.memoryMeta.textContent = dimms.length
    ? `${host.name || ''} · 共 ${dimms.length} 条 / ${formatBytes(total)}${source ? ` · 来源 ${source}` : ''}`
    : `${host.name || ''} · 未检测到内存条信息`;
  els.memoryList.replaceChildren();
  if (!dimms.length) {
    els.memoryList.append(el('div', 'empty-note', '该主机没有暴露内存条信息'));
  } else {
    const head = el('div', 'memory-row memory-head');
    for (const text of ['插槽', '容量', '类型', '频率', '厂商 / 型号', 'ECC']) head.append(el('span', '', text));
    els.memoryList.append(head);
    for (const dimm of dimms) {
      const row = el('div', 'memory-row');
      const slot = el('span', 'memory-slot', dimm.locator || '—');
      slot.title = [dimm.locator, dimm.bank].filter(Boolean).join(' · ');
      const vendor = [dimm.manufacturer, dimm.partNumber].filter((part) => part && !/^unknown$/i.test(part)).join(' ');
      const vendorCell = el('span', 'memory-vendor', vendor || '—');
      vendorCell.title = vendor;
      const ecc = el('span', 'memory-ecc', dimm.ecc === true ? 'ECC' : dimm.ecc === false ? '非 ECC' : '—');
      row.append(
        slot,
        el('b', 'memory-size', formatBytes(dimm.sizeBytes || 0)),
        el('span', 'memory-type', dimm.type || '—'),
        el('span', 'memory-speed', dimm.speed || '—'),
        vendorCell,
        ecc
      );
      els.memoryList.append(row);
    }
  }
  els.memoryControllers.replaceChildren();
  for (const controller of details?.controllers || []) {
    const chip = el('span', 'controller');
    chip.textContent = `${controller.controller} · CE ${Number.isFinite(controller.correctable) ? controller.correctable : '—'} / UE ${Number.isFinite(controller.uncorrectable) ? controller.uncorrectable : '—'}`;
    if ((controller.correctable || 0) > 0 || (controller.uncorrectable || 0) > 0) chip.classList.add('bad');
    els.memoryControllers.append(chip);
  }
}

function openDisk() {
  const host = state.hosts.find((item) => item.id === selectedId);
  if (!host) return;
  openDialog(els.diskDialog);
  const metrics = host.metrics;
  const disks = metrics?.disks || [];
  els.diskMeta.textContent = disks.length
    ? `${host.name || ''} · ${disks.length} 块硬盘`
    : `${host.name || ''} · 未检测到硬盘信息`;
  els.diskList.replaceChildren();
  if (!disks.length) {
    els.diskList.append(el('div', 'empty-note', '连接后显示硬盘详情'));
    return;
  }
  const sorted = [...disks].sort((a, b) => (b.percent || 0) - (a.percent || 0));
  for (const disk of sorted) {
    const card = el('div', 'disk');
    const head = el('div', 'disk-head');
    head.append(
      el('span', 'disk-mount', disk.mount || disk.filesystem || '—'),
      el('span', 'disk-meta', `${Number.isFinite(disk.percent) ? disk.percent.toFixed(0) : '—'}%`)
    );
    const track = el('div', 'track');
    const fill = el('div', 'fill');
    fill.style.width = `${Number.isFinite(disk.percent) ? Math.max(0, Math.min(100, disk.percent)) : 0}%`;
    fill.style.background = Number.isFinite(disk.percent) ? ringColor(disk.percent) : 'var(--line-strong)';
    track.append(fill);
    card.append(
      head,
      track,
      el('div', 'disk-sub', `${[disk.filesystem, disk.type].filter(Boolean).join(' · ')} — ${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`)
    );
    els.diskList.append(card);
  }
}

function bindDialogClose() {
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => {
      const dialog = document.getElementById(button.dataset.close);
      if (dialog) dialog.close();
    });
  }
  els.cpuDialog.addEventListener('close', () => { cpuRequestId += 1; });
  els.memoryDialog.addEventListener('close', () => { memoryRequestId += 1; });
}

els.refreshCpuButton.addEventListener('click', loadCpu);
bindDialogClose();
refreshState();
