'use strict';

const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs/promises');
const os = require('node:os');
const { _electron } = require('playwright-core');

const root = path.join(__dirname, '..');
const executablePath = process.env.DESKFLOW_APP_PATH || path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
const artifacts = path.join(root, '.artifacts');

(async () => {
  await fs.mkdir(artifacts, { recursive: true });
  const runtime = path.join(root, '.runtime', 'smoke');
  await fs.rm(runtime, { recursive: true, force: true });
  await fs.mkdir(runtime, { recursive: true });
  await fs.writeFile(path.join(runtime, 'config.json'), JSON.stringify({
    pairingCode: 'ABCDEF0123456789ABCD',
    httpPort: 0,
    udpPort: 0
  }), 'utf8');
  const fakeBin = path.join(runtime, 'fake-bin');
  await fs.mkdir(fakeBin, { recursive: true });
  const fakeSsh = path.join(fakeBin, 'ssh');
  await fs.writeFile(fakeSsh, [
    '#!/bin/sh',
    'args="$*"',
    'case "$args" in',
    '  *"-V"*) echo "OpenSSH_9.9p1" >&2; exit 0 ;;',
    '  *"-p 1 "*) echo "ssh: connect to host 127.0.0.1 port 1: Connection refused" >&2; exit 255 ;;',
    '  *badkey.local*)',
    '    echo "@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@" >&2',
    '    echo "@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @" >&2',
    '    echo "The fingerprint for the ED25519 key sent by the remote host is" >&2',
    '    echo "SHA256:SmokeFingerprint0000000000000000000000000000000000." >&2',
    '    echo "Host key verification failed." >&2',
    '    exit 255 ;;',
    '  *"-N "*) sleep 600; exit 0 ;;',
    '  *DFD_OK*) echo "DFD_OK Linux"; exit 0 ;;',
    '  *DFD_MEMINFO*)',
    '    echo "DFD_MEMINFO"',
    '    echo "DFD_DMI # dmidecode 3.5"',
    '    echo "DFD_DMI "',
    '    echo "DFD_DMI Handle 0x000A, DMI type 17, 92 bytes"',
    '    echo "DFD_DMI Memory Device"',
    '    echo "DFD_DMI Total Width: 72 bits"',
    '    echo "DFD_DMI Data Width: 64 bits"',
    '    echo "DFD_DMI Size: 32 GB"',
    '    echo "DFD_DMI Locator: DIMM_A1"',
    '    echo "DFD_DMI Bank Locator: NODE 0"',
    '    echo "DFD_DMI Type: DDR4"',
    '    echo "DFD_DMI Speed: 3200 MT/s"',
    '    echo "DFD_DMI Manufacturer: Samsung"',
    '    echo "DFD_DMI Part Number: M393A4K40DB3-CWE"',
    '    echo "DFD_DMI Rank: 2"',
    '    echo "DFD_DMI "',
    '    echo "DFD_DMI Memory Device"',
    '    echo "DFD_DMI Total Width: 72 bits"',
    '    echo "DFD_DMI Data Width: 64 bits"',
    '    echo "DFD_DMI Size: 16 GB"',
    '    echo "DFD_DMI Locator: DIMM_A2"',
    '    echo "DFD_DMI Type: DDR4"',
    '    echo "DFD_DMI Speed: 3200 MT/s"',
    '    echo "DFD_DMI Manufacturer: SK hynix"',
    '    echo "DFD_DMI Part Number: HMA82GR7CJR8N-XN"',
    '    echo "DFD_DMI "',
    '    echo "DFD_DMIEND"',
    "    printf 'DFD_EDACMC mc0\\t0\\t0\\n'",
    "    printf 'DFD_EDAC mc0\\tCPU_SrcID#0_MC#0_Chan#0_DIMM#0\\t32768\\t0\\t0\\n'",
    '    echo "DFD_MEMEND"',
    '    exit 0 ;;',
    '  *"DFD_CPUDETAIL snapshot"*)',
    '    n=0',
    '    for _ in 1 2; do',
    '      n=$((n+1))',
    '      printf "DFD_BEGIN %s\\n" "$(date +%s)"',
    '      echo "DFD_SYS Linux|fake-host|8"',
    '      echo "DFD_CPU cpu $((n*100)) 0 $((n*100)) $((n*800)) 0 0 0 0"',
    '      echo "DFD_CPUS cpu0 $((n*100)) 0 0 $((n*100)) 0 0 0 0"',
    '      echo "DFD_CPUS cpu1 $((n*10)) 0 0 $((n*90)) 0 0 0 0"',
    '      echo "DFD_CPUTOP 0|0|0"',
    '      echo "DFD_CPUTOP 1|0|1"',
    '      echo "DFD_LOAD 1.00 0.50 0.25 1/100 1"',
    '      echo "DFD_TEMP x86_pkg_temp|61000"',
    '      echo "DFD_PS 6002 alice 12.3 1.2 /usr/bin/code --new-window"',
    '      echo "DFD_PS 6001 root 85.5 12.5 python train.py --gpu 0"',
    '      echo "DFD_END"',
    '    done',
    '    exit 0 ;;',
    '  *DFD_CPUDETAIL*)',
    '    n=0',
    '    while :; do',
    '      n=$((n+1))',
    '      printf "DFD_BEGIN %s\\n" "$(date +%s)"',
    '      echo "DFD_SYS Linux|fake-host|8"',
    '      echo "DFD_CPU cpu $((n*100)) 0 $((n*100)) $((n*800)) 0 0 0 0"',
    '      echo "DFD_CPUS cpu0 $((n*100)) 0 0 $((n*100)) 0 0 0 0"',
    '      echo "DFD_CPUS cpu1 $((n*10)) 0 0 $((n*90)) 0 0 0 0"',
    '      echo "DFD_CPUTOP 0|0|0"',
    '      echo "DFD_CPUTOP 1|0|1"',
    '      echo "DFD_LOAD 1.00 0.50 0.25 1/100 1"',
    '      echo "DFD_TEMP x86_pkg_temp|61000"',
    '      echo "DFD_PS 6002 alice 12.3 1.2 /usr/bin/code --new-window"',
    '      echo "DFD_PS 6001 root 85.5 12.5 python train.py --gpu 0"',
    '      echo "DFD_END"',
    '      sleep 0.5',
    '    done ;;',
    '  *DFD_BEGIN*)',
    '    n=0',
    '    while :; do',
    '      n=$((n+1))',
    '      printf "DFD_BEGIN %s\\n" "$(date +%s)"',
    '      echo "DFD_SYS Linux|fake-host|8"',
    '      echo "DFD_CPU cpu $((n*100)) 0 $((n*100)) $((n*800)) 0 0 0 0"',
    '      echo "DFD_MEM MemTotal: 1000 kB"',
    '      echo "DFD_MEM MemAvailable: 250 kB"',
    '      echo "DFD_LOAD 1.00 0.50 0.25 1/100 1"',
    '      echo "DFD_UPTIME 100.0"',
    '      echo "DFD_TEMP acpitz|42000"',
    '      echo "DFD_TEMP x86_pkg_temp|61000"',
    "      printf 'DFD_DISK /dev/sda1\\text4\\t1000000\\t450000\\t550000\\t45%%\\t/\\n'",
    "      printf 'DFD_DISK /dev/sdb1\\txfs\\t2000000\\t1600000\\t400000\\t80%%\\t/data\\n'",
    '      echo "DFD_GPU 0, GPU-fake-0001, 42, 1024, 8192, 50, 150, 350, Fake GPU"',
    "      printf 'DFD_PROC 4242\\tGPU-fake-0001\\t1024\\tpython train.py\\troot\\t/home/alice/robot\\tpython train.py --gpu 0\\n'",
    '      echo "DFD_END"',
    '      sleep 0.5',
    '    done ;;',
    'esac',
    'exit 0'
  ].join('\n'), { mode: 0o755 });
  const app = await _electron.launch({
    executablePath,
    args: process.env.DESKFLOW_APP_PATH ? [] : [root],
    env: { ...process.env, DESKFLOW_DATA_DIR: runtime, DESKFLOW_WEB_PORT: '18766', PATH: `${fakeBin}:${process.env.PATH}` },
    timeout: 30000
  });
  const mainErrors = [];
  app.process().stderr?.on('data', (chunk) => {
    const text = String(chunk);
    // macOS logs harmless CapsLock-keyboard chatter to any GUI app's stderr.
    if (/TSM AdjustCapsLockLEDForKeyTransitionHandling|_ISSetPhysicalKeyboardCapsLockLED|IMKCFRunLoopWakeUpReliable/.test(text)) return;
    mainErrors.push(text);
  });
  try {
    const page = await app.firstWindow();
    console.log('STEP window');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.waitForSelector('#pageTitle');
    await page.waitForFunction(() => window.deskflow && document.querySelector('#ownPairingCode').textContent.includes(' '));
    const initial = await page.evaluate(() => window.deskflow.getState());
    if (!initial.pairingCode || !initial.receiveDir) throw new Error('应用状态未正确初始化');
    const receiveUi = await page.evaluate(() => ({
      hasOpen: Boolean(document.querySelector('#openReceiveFolderButton')),
      receivePath: document.querySelector('#receivePath').textContent
    }));
    if (!receiveUi.hasOpen || !receiveUi.receivePath) throw new Error(`接收位置区域不完整：${JSON.stringify(receiveUi)}`);
    console.log('STEP state');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-main.png') });

    await page.evaluate(() => document.querySelector('#connectionButton').click());
    await page.waitForSelector('#connectionDialog[open]');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-connect.png') });
    const modal = await page.evaluate(() => ({
      open: document.querySelector('#connectionDialog').open,
      codeLength: document.querySelector('#ownPairingCode').textContent.replace(/\s/g, '').length,
      peerText: document.querySelector('#peerList').textContent
    }));
    if (!modal.open || modal.codeLength !== 20) throw new Error('配对弹窗状态不正确');
    await page.mouse.click(8, 8);
    await page.waitForTimeout(250);
    if (!(await page.evaluate(() => document.querySelector('#connectionDialog').open))) {
      throw new Error('表单弹窗不应因点击遮罩而关闭');
    }
    await page.evaluate(() => document.querySelector('[data-close="connectionDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#connectionDialog').open);
    console.log('STEP connection dialog');

    await page.evaluate(() => document.querySelector('#helpButton').click());
    await page.waitForSelector('#helpDialog[open]');
    const updateCard = await page.evaluate(() => ({
      version: document.querySelector('#appVersion').textContent,
      status: document.querySelector('#updateStatusText').textContent,
      hasCheck: Boolean(document.querySelector('#checkUpdatesButton')),
      proxyMode: document.querySelector('#updateProxySelect').value
    }));
    if (!/^v\d/.test(updateCard.version) || !updateCard.hasCheck || updateCard.proxyMode !== '') {
      throw new Error(`帮助弹窗缺少版本与更新信息：${JSON.stringify(updateCard)}`);
    }
    await page.selectOption('#updateProxySelect', 'custom');
    await page.fill('#updateProxyInput', 'http://127.0.0.1:10808');
    await page.click('#saveUpdateProxyButton');
    await page.waitForFunction(async () => (await window.deskflow.getState()).update?.proxy === 'http://127.0.0.1:10808');
    await page.selectOption('#updateProxySelect', '');
    await page.waitForFunction(async () => ((await window.deskflow.getState()).update?.proxy || '') === '');
    await page.mouse.click(8, 8);
    await page.waitForFunction(() => !document.querySelector('#helpDialog').open);
    console.log('STEP help dialog');

    await page.evaluate(() => document.querySelector('[data-page-target="notes"]').click());
    await page.waitForFunction(() => document.body.dataset.page === 'notes');
    await page.fill('#notesInput', '第一条备忘\n第二条备忘');
    await page.waitForTimeout(900);
    const notesState = await page.evaluate(async () => ({
      page: document.body.dataset.page,
      saved: await window.deskflow.getNotes(),
      meta: document.querySelector('#notesMeta').textContent,
      status: document.querySelector('#notesStatus').textContent
    }));
    if (!notesState.saved.startsWith('第一条备忘\n第二条备忘')) {
      throw new Error(`记事本未自动保存：${JSON.stringify(notesState)}`);
    }
    if (notesState.status !== '已保存' || !notesState.meta.includes('2 行')) {
      throw new Error(`记事本状态不正确：${JSON.stringify(notesState)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-notes.png') });
    console.log('STEP notes');

    await page.evaluate(() => document.querySelector('[data-page-target="ssh"]').click());
    await page.waitForFunction(() => document.body.dataset.page === 'ssh');
    console.log('STEP ssh page');
    const sshView = await page.evaluate(() => ({
      page: document.body.dataset.page,
      available: document.querySelector('#sshAvailability').hidden,
      hasAddButton: Boolean(document.querySelector('#addSshHostButton'))
    }));
    if (sshView.page !== 'ssh' || !sshView.hasAddButton) throw new Error('SSH 页面未正确显示');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-ssh.png') });

    await page.evaluate(() => document.querySelector('#addSshHostButton').click());
    await page.waitForSelector('#sshHostDialog[open]');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-ssh-host.png') });
    const sshDialog = await page.evaluate(() => ({
      open: document.querySelector('#sshHostDialog').open,
      hasAddress: Boolean(document.querySelector('#sshHostAddressInput')),
      hasJump: Boolean(document.querySelector('#sshHostJumpInput')),
      authType: document.querySelector('#sshAuthType').value
    }));
    if (!sshDialog.open || !sshDialog.hasAddress || !sshDialog.hasJump || sshDialog.authType !== 'key') {
      throw new Error('SSH 主机弹窗状态不正确');
    }
    await page.evaluate(() => document.querySelector('[data-close="sshHostDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#sshHostDialog').open);
    console.log('STEP ssh dialog');

    await page.click('#addSshHostButton');
    await page.waitForSelector('#sshHostDialog[open]');
    await page.fill('#sshHostNameInput', 'Smoke Host');
    await page.fill('#sshHostAddressInput', '127.0.0.1');
    await page.fill('#sshHostPortInput', '1');
    await page.fill('#sshHostJumpInput', 'bastion.local:2222');
    await page.check('#sshHostAutoConnect');
    await page.fill('#sshKeyPathInput', path.join(os.homedir(), '.ssh', 'id_ed25519'));
    await page.evaluate(() => document.querySelector('#sshHostForm').requestSubmit());
    await page.waitForTimeout(700);
    const hostSaveState = await page.evaluate(() => ({
      name: document.querySelector('#sshHostName').textContent,
      error: document.querySelector('#sshHostFormError').textContent,
      dialogOpen: document.querySelector('#sshHostDialog').open,
      hosts: document.querySelectorAll('.ssh-host-item').length
    }));
    if (hostSaveState.name !== 'Smoke Host') throw new Error(`保存 SSH 主机失败：${JSON.stringify(hostSaveState)}`);
    console.log('STEP host saved');
    const savedHost = await page.evaluate(() => ({
      rows: document.querySelectorAll('.ssh-host-item').length,
      detail: document.querySelector('#sshHostAddress').textContent,
      meta: document.querySelector('#sshHostMeta').textContent
    }));
    if (!savedHost.meta.includes('bastion.local:2222') || !savedHost.meta.includes('启动自动连接')) {
      throw new Error(`跳板机/自动连接信息未显示：${savedHost.meta}`);
    }

    await page.click('#addSshForwardButton');
    await page.waitForSelector('#sshForwardDialog[open]');
    await page.fill('#sshForwardBindPort', '18888');
    await page.fill('#sshForwardTargetPort', '22');
    await page.evaluate(() => document.querySelector('#sshForwardForm').requestSubmit());
    await page.waitForFunction(() => document.querySelectorAll('.ssh-forward-row').length === 1);
    await page.waitForFunction(() => !document.querySelector('#sshForwardDialog').open);
    console.log('STEP forward saved');
    const forwardText = await page.evaluate(() => document.querySelector('.ssh-forward-row').textContent);

    await page.click('#sshConnectButton');
    console.log('STEP connect clicked');
    await page.waitForFunction(() => document.querySelector('#sshStatusText').textContent === '失败', null, { timeout: 15000 });
    console.log('STEP connect failed shown');
    const connectionError = await page.evaluate(() => document.querySelector('#sshHostError').textContent);
    if (!connectionError) throw new Error('SSH 连接失败时没有显示错误信息');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-ssh-error.png') });

    await page.click('#addSshHostButton');
    await page.waitForSelector('#sshHostDialog[open]');
    await page.fill('#sshHostNameInput', 'Bad Key');
    await page.fill('#sshHostAddressInput', 'badkey.local');
    await page.fill('#sshHostPortInput', '22');
    await page.selectOption('#sshAuthType', 'agent');
    await page.evaluate(() => document.querySelector('#sshHostForm').requestSubmit());
    await page.waitForFunction(() => [...document.querySelectorAll('.ssh-host-item')].some((item) => item.textContent.includes('Bad Key')));
    await page.click('.ssh-host-item:has-text("Bad Key")');
    await page.click('#sshConnectButton');
    await page.waitForSelector('#sshHostKeyDialog[open]', { timeout: 15000 });
    const hostKeyDialog = await page.evaluate(() => ({
      title: document.querySelector('#sshHostKeyTitle').textContent,
      target: document.querySelector('#sshHostKeyTarget').textContent,
      fingerprint: document.querySelector('#sshHostKeyFingerprint').textContent
    }));
    if (!hostKeyDialog.title.includes('指纹') || !hostKeyDialog.fingerprint.includes('SHA256:')) {
      throw new Error(`指纹弹窗内容不正确：${JSON.stringify(hostKeyDialog)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-ssh-hostkey.png') });
    await page.mouse.click(8, 8);
    await page.waitForTimeout(250);
    if (!(await page.evaluate(() => document.querySelector('#sshHostKeyDialog').open))) {
      throw new Error('指纹弹窗不应因点击遮罩而关闭');
    }
    await page.evaluate(() => document.querySelector('[data-close="sshHostKeyDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#sshHostKeyDialog').open);
    console.log('STEP host key dialog');

    await page.click('#addSshHostButton');
    await page.waitForSelector('#sshHostDialog[open]');
    await page.fill('#sshHostNameInput', 'Fake Metrics');
    await page.fill('#sshHostAddressInput', 'fake.local');
    await page.fill('#sshHostPortInput', '22');
    await page.fill('#sshHostUserInput', 'demo');
    await page.fill('#sshHostGpuUserInput', '^/home/([^/]+)/');
    await page.selectOption('#sshAuthType', 'agent');
    await page.evaluate(() => document.querySelector('#sshHostForm').requestSubmit());
    await page.waitForFunction(() => [...document.querySelectorAll('.ssh-host-item')].some((item) => item.textContent.includes('Fake Metrics')));
    await page.click('.ssh-host-item:has-text("Fake Metrics")');
    await page.click('#sshConnectButton');
    await page.waitForFunction(() => document.querySelector('#sshStatusText').textContent === '在线', null, { timeout: 15000 });
    await page.waitForFunction(() => {
      const text = document.querySelector('#sshCpuRing .ring-value')?.textContent || '';
      return text !== '—' && text !== '';
    }, null, { timeout: 15000 });
    const metrics = await page.evaluate(() => ({
      cpu: document.querySelector('#sshCpuRing .ring-value').textContent,
      memory: document.querySelector('#sshMemoryRing .ring-value').textContent,
      load: document.querySelector('#sshLoadRing .ring-value').textContent,
      disk: document.querySelector('#sshDiskRing .ring-value').textContent,
      diskLabel: document.querySelector('#sshDiskRing .ring-label').textContent,
      diskDetail: document.querySelector('#sshDiskDetail').textContent,
      cpuDetail: document.querySelector('#sshCpuDetail').textContent,
      ringWidth: getComputedStyle(document.querySelector('#sshCpuRing')).width,
      cpuTempInRing: Boolean(document.querySelector('#sshCpuRing > #sshCpuTemp')),
      memoryDetail: document.querySelector('#sshMemoryDetail').textContent,
      gpus: document.querySelectorAll('.gpu-item').length,
      gpuName: document.querySelector('.gpu-item strong')?.textContent,
      gpuRows: document.querySelectorAll('.gpu-row').length,
      gpuLabels: [...document.querySelectorAll('.gpu-label')].map((item) => item.textContent),
      gpuValues: [...document.querySelectorAll('.gpu-value')].map((item) => item.textContent),
      cpuTemp: document.querySelector('#sshCpuTemp').textContent,
      cpuTempHidden: document.querySelector('#sshCpuTemp').hidden,
      status: document.querySelector('#sshStatusText').textContent
    }));
    if (metrics.gpuRows !== 3 || !metrics.gpuValues[0].endsWith('%') || !metrics.gpuValues[1].includes('/')) {
      throw new Error(`GPU 进度行未正确渲染：${JSON.stringify(metrics)}`);
    }
    if (metrics.gpuLabels[0] !== '核心' || metrics.gpuLabels[1] !== '显存' || metrics.gpuLabels[2] !== '功率') {
      throw new Error(`GPU 标签不正确：${JSON.stringify(metrics.gpuLabels)}`);
    }
    if (!metrics.gpuValues[2].includes('150W') || !metrics.gpuValues[2].includes('350W')) {
      throw new Error(`GPU 功率显示不正确：${metrics.gpuValues[2]}`);
    }
    if (metrics.cpu !== '20%' || metrics.memory !== '75%' || metrics.disk !== '80%' || metrics.load !== '58%') {
      throw new Error(`指标圆环数值不正确：${JSON.stringify(metrics)}`);
    }
    if (!metrics.diskDetail.includes('2 块') || metrics.diskLabel !== '/data') {
      throw new Error(`硬盘摘要不正确：${JSON.stringify({ detail: metrics.diskDetail, label: metrics.diskLabel })}`);
    }
    if (metrics.ringWidth !== '108px' || !metrics.cpuTempInRing) {
      throw new Error(`圆环尺寸或温度位置不正确：${JSON.stringify({ width: metrics.ringWidth, tempInRing: metrics.cpuTempInRing })}`);
    }
    if (metrics.cpuTempHidden || metrics.cpuTemp !== '61°C') {
      throw new Error(`CPU 温度未正确显示：${JSON.stringify(metrics)}`);
    }
    if (metrics.cpuDetail !== '(1.00 / 8) 核') {
      throw new Error(`CPU 摘要文字不正确：${metrics.cpuDetail}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-ssh-metrics.png') });

    await page.click('#sshCpuCard');
    await page.waitForSelector('#cpuDialog[open]');
    await page.waitForFunction(() => [...document.querySelectorAll('.cpu-core')].some((node) => node.textContent.includes('%'))
      && document.querySelectorAll('.cpu-proc-cmd').length === 2);
    const cpuDialog = await page.evaluate(() => ({
      loads: [...document.querySelectorAll('.cpu-load-tile strong')].map((node) => node.textContent),
      meta: document.querySelector('#cpuDialogMeta').textContent,
      cores: [...document.querySelectorAll('.cpu-core')].map((node) => node.textContent),
      procs: [...document.querySelectorAll('#cpuProcList .cpu-proc-row:not(.cpu-proc-head)')].map((node) => node.textContent)
    }));
    if (JSON.stringify(cpuDialog.loads) !== JSON.stringify(['1.00', '0.50', '0.25'])) {
      throw new Error(`CPU 负载详情不正确：${JSON.stringify(cpuDialog.loads)}`);
    }
    if (!cpuDialog.cores.some((text) => text.includes('核心 0') && text.includes('50%'))
      || !cpuDialog.cores.some((text) => text.includes('核心 1') && text.includes('10%'))) {
      throw new Error(`每核心负载不正确：${JSON.stringify(cpuDialog.cores)}`);
    }
    if (cpuDialog.procs.length !== 2
      || !cpuDialog.procs[0].includes('85.5%') || !cpuDialog.procs[0].includes('root') || !cpuDialog.procs[0].includes('python train.py')
      || !cpuDialog.procs[1].includes('12.3%') || !cpuDialog.procs[1].includes('alice')) {
      throw new Error(`进程占用列表未按 CPU 降序：${JSON.stringify(cpuDialog.procs)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-cpu-details.png') });
    await page.evaluate(() => document.querySelector('[data-close="cpuDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#cpuDialog').open);
    console.log('STEP cpu details');

    await page.click('#sshHistoryButton');
    await page.waitForSelector('#historyDialog[open]');
    await page.waitForFunction(() => document.querySelector('#historyPercentChart svg') || !document.querySelector('#historyEmpty').hidden);
    const historyState = await page.evaluate(() => ({
      meta: document.querySelector('#historyMeta').textContent,
      hasChart: Boolean(document.querySelector('#historyPercentChart svg')),
      activeRange: document.querySelector('#historyRanges button.active')?.dataset.hours
    }));
    if (!historyState.hasChart || !historyState.meta.includes('Fake Metrics') || historyState.activeRange !== '1') {
      throw new Error(`历史详情不正确：${JSON.stringify(historyState)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-history.png') });
    await page.click('#historyRanges button[data-hours="24"]');
    await page.waitForFunction(() => document.querySelector('#historyRanges button.active')?.dataset.hours === '24');
    await page.evaluate(() => document.querySelector('[data-close="historyDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#historyDialog').open);
    console.log('STEP history details');

    await page.click('#sshAlertsButton');
    await page.waitForSelector('#alertsDialog[open]');
    const alertDefaults = await page.evaluate(() => ({
      threshold: document.querySelector('#alertCpuThreshold').value,
      duration: document.querySelector('#alertCpuDuration').value,
      enabled: document.querySelector('#alertsEnabled').checked
    }));
    if (alertDefaults.threshold !== '90' || alertDefaults.duration !== '5' || alertDefaults.enabled) {
      throw new Error(`告警默认值不正确：${JSON.stringify(alertDefaults)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-alerts.png') });
    await page.check('#alertsEnabled');
    await page.click('#saveAlertsButton');
    await page.waitForFunction(async () => Boolean((await window.deskflow.getState()).alerts?.enabled));
    await page.click('#sshAlertsButton');
    await page.waitForSelector('#alertsDialog[open]');
    await page.uncheck('#alertsEnabled');
    await page.click('#saveAlertsButton');
    await page.waitForFunction(async () => !(await window.deskflow.getState()).alerts?.enabled);
    console.log('STEP alerts settings');

    await page.click('#sshMemoryCard');
    await page.waitForSelector('#memoryDialog[open]');
    await page.waitForFunction(() => document.querySelectorAll('.memory-row:not(.memory-head)').length >= 2);
    const memoryDialog = await page.evaluate(() => ({
      meta: document.querySelector('#memoryDialogMeta').textContent,
      rows: [...document.querySelectorAll('.memory-row:not(.memory-head)')].map((node) => node.textContent),
      controllers: [...document.querySelectorAll('.memory-controller')].map((node) => node.textContent)
    }));
    if (!memoryDialog.meta.includes('2 条') || !memoryDialog.meta.includes('48 GB') || !memoryDialog.meta.includes('SMBIOS')) {
      throw new Error(`内存条汇总不正确：${JSON.stringify(memoryDialog.meta)}`);
    }
    if (!memoryDialog.rows.some((text) => text.includes('DIMM_A1') && text.includes('32 GB') && text.includes('Samsung') && text.includes('ECC'))
      || !memoryDialog.rows.some((text) => text.includes('DIMM_A2') && text.includes('16 GB') && text.includes('SK hynix'))) {
      throw new Error(`内存条列表不正确：${JSON.stringify(memoryDialog.rows)}`);
    }
    if (!memoryDialog.controllers.some((text) => text.includes('mc0') && text.includes('CE 0') && text.includes('UE 0'))) {
      throw new Error(`ECC 控制器信息不正确：${JSON.stringify(memoryDialog.controllers)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-memory-details.png') });
    await page.evaluate(() => document.querySelector('[data-close="memoryDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#memoryDialog').open);
    console.log('STEP memory details');

    await page.click('#sshDiskCard');
    await page.waitForSelector('#diskDialog[open]');
    const diskRows = await page.evaluate(() => [...document.querySelectorAll('.disk-row')].map((row) => row.textContent));
    if (diskRows.length !== 2 || !diskRows.some((text) => text.includes('/data') && text.includes('80%'))) {
      throw new Error(`硬盘详情不正确：${JSON.stringify(diskRows)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-disks.png') });
    await page.evaluate(() => document.querySelector('[data-close="diskDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#diskDialog').open);
    console.log('STEP disks');

    const hostListUi = await page.evaluate(() => ({
      loads: [...document.querySelectorAll('.ssh-host-item .ssh-host-load')].map((node) => node.textContent),
      grips: document.querySelectorAll('.ssh-drag-grip[draggable="true"]').length
    }));
    if (hostListUi.loads.length !== 3 || hostListUi.grips !== 3 || !hostListUi.loads.some((text) => /^\d+%$/.test(text))) {
      throw new Error(`主机列表负载/拖动把手缺失：${JSON.stringify(hostListUi)}`);
    }
    await page.click('.ssh-host-item:has-text("Smoke Host") strong');
    await page.waitForFunction(() => document.querySelector('#sshHostName').textContent === 'Smoke Host');
    await page.click('.ssh-host-item:has-text("Fake Metrics") strong');
    await page.waitForFunction(() => document.querySelector('#sshHostName').textContent === 'Fake Metrics');
    console.log('STEP host list click');

    const sshTools = await page.evaluate(() => ({
      exportButton: Boolean(document.querySelector('#exportSshConfigButton')),
      importButton: Boolean(document.querySelector('#importSshConfigButton')),
      refresh: Boolean(document.querySelector('#sshRefreshSelect'))
    }));
    if (!sshTools.exportButton || !sshTools.importButton || !sshTools.refresh) {
      throw new Error(`SSH 工具按钮缺失：${JSON.stringify(sshTools)}`);
    }
    await page.selectOption('#sshRefreshSelect', '10');
    await page.waitForFunction(async () => (await window.deskflow.getState()).sshRefreshSeconds === 10);
    await page.selectOption('#sshRefreshSelect', '3');
    await page.waitForFunction(async () => (await window.deskflow.getState()).sshRefreshSeconds === 3);
    await page.waitForFunction(() => document.querySelector('#sshStatusText').textContent === '在线', null, { timeout: 15000 });
    console.log('STEP ssh settings');

    await page.click('.gpu-item');
    await page.waitForSelector('#gpuProcessDialog[open]');
    const gpuProcess = await page.evaluate(() => ({
      title: document.querySelector('#gpuProcessTitle').textContent,
      meta: document.querySelector('#gpuProcessMeta').textContent,
      rows: [...document.querySelectorAll('.gpu-process-row')].map((row) => row.textContent)
    }));
    if (!gpuProcess.rows.some((text) => text.includes('alice（root）') && text.includes('python train.py') && text.includes('/home/alice/robot'))) {
      throw new Error(`GPU 进程弹窗内容不正确：${JSON.stringify(gpuProcess)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-gpu-processes.png') });
    await page.evaluate(() => document.querySelector('[data-close="gpuProcessDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#gpuProcessDialog').open);
    console.log('STEP gpu processes');

    await page.click('#tempThemeButton');
    await page.waitForSelector('#tempThemeDialog[open]');
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-temp-theme.png') });
    await page.fill('#tempWarnAt', '10');
    await page.fill('#tempDangerAt', '20');
    await page.fill('#tempDangerColor', '#ff0000');
    await page.click('#tempThemeSaveButton');
    await page.waitForFunction(async () => (await window.deskflow.getState()).tempTheme?.danger === '#ff0000');
    const tempColor = await page.evaluate(() => getComputedStyle(document.querySelector('#sshCpuTemp')).color);
    if (tempColor !== 'rgb(255, 0, 0)') throw new Error(`温度颜色未按阈值生效：${tempColor}`);
    console.log('STEP temp theme');

    const blocker = net.createServer();
    await new Promise((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen({ port: 48123, host: '127.0.0.1' }, resolve);
    });
    await page.fill('#quickForwardPort', '48123');
    await page.click('#quickForwardButton');
    await page.waitForFunction(async () => {
      const state = await window.deskflow.getState();
      return state.sshForwards.some((rule) => rule.targetPort === 48123);
    }, null, { timeout: 10000 });
    const quickRule = await page.evaluate(async () => (await window.deskflow.getState()).sshForwards.find((rule) => rule.targetPort === 48123));
    if (!quickRule || quickRule.bindPort <= 48123) {
      throw new Error(`本机端口被占用时未递增：${JSON.stringify(quickRule)}`);
    }
    await new Promise((resolve) => blocker.close(resolve));
    await page.waitForFunction(async () => {
      const state = await window.deskflow.getState();
      return state.sshForwards.some((rule) => rule.targetPort === 48123 && rule.status === 'running');
    }, null, { timeout: 15000 });
    const quickRow = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.ssh-forward-row')];
      const row = rows.find((item) => item.textContent.includes('127.0.0.1:48123'));
      return row ? { text: row.textContent, buttons: [...row.querySelectorAll('button')].map((b) => b.textContent) } : null;
    });
    if (!quickRow || !quickRow.buttons.includes('复制') || !quickRow.buttons.includes('打开')) {
      throw new Error(`快速转发行不完整：${JSON.stringify(quickRow)}`);
    }
    await page.screenshot({ path: path.join(artifacts, 'deskflow-drop-quick-forward.png') });
    console.log('STEP quick forward');

    await page.selectOption('#sshGpuColumnsSelect', '3');
    await page.waitForFunction(async () => (await window.deskflow.getState()).gpuColumns === 3);
    const gpuColumnCount = await page.evaluate(() => getComputedStyle(document.querySelector('#sshGpuGrid')).gridTemplateColumns.split(' ').length);
    if (gpuColumnCount !== 3) throw new Error(`GPU 每行数量未生效：${gpuColumnCount}`);
    await page.selectOption('#sshGpuColumnsSelect', '0');
    await page.waitForFunction(async () => ((await window.deskflow.getState()).gpuColumns || 0) === 0);
    console.log('STEP gpu columns');

    const webHostId = await page.evaluate(async () => (await window.deskflow.getState()).sshHosts.find((host) => host.name === 'Fake Metrics')?.id || '');
    await page.click('#helpButton');
    await page.waitForSelector('#helpDialog[open]');
    await page.click('#webMonitorToggle');
    await page.waitForFunction(async () => Boolean((await window.deskflow.getState()).web?.enabled)
      && document.querySelector('#webMonitorToggle').textContent === '关闭');
    await page.waitForTimeout(400);
    const webUi = await page.evaluate(async () => ({
      toggle: document.querySelector('#webMonitorToggle').textContent,
      status: document.querySelector('#webMonitorStatus').textContent,
      web: (await window.deskflow.getState()).web
    }));
    if (webUi.toggle !== '关闭' || !webUi.status) {
      throw new Error(`Web 监控开关状态不正确：${JSON.stringify(webUi)}`);
    }
    const webState = await (await fetch('http://127.0.0.1:18766/api/state')).json();
    if (!webState.hosts.some((host) => host.name === 'Fake Metrics' && host.metrics)) {
      throw new Error(`Web 状态缺少主机指标：${JSON.stringify(webState).slice(0, 300)}`);
    }
    if (webState.hosts.some((host) => 'keyPath' in host || 'username' in host || 'jump' in host)) {
      throw new Error('Web 状态泄露了 SSH 凭据');
    }
    const webPage = await (await fetch('http://127.0.0.1:18766/')).text();
    if (!webPage.includes('局域网监控')) throw new Error('Web 首页未正确返回');
    const webMemory = await (await fetch(`http://127.0.0.1:18766/api/memory?hostId=${encodeURIComponent(webHostId)}`)).json();
    if (webMemory.source !== 'dmi' || webMemory.dimms.length !== 2) {
      throw new Error(`Web 内存接口不正确：${JSON.stringify(webMemory).slice(0, 200)}`);
    }
    const webCpu = await (await fetch(`http://127.0.0.1:18766/api/cpu?hostId=${encodeURIComponent(webHostId)}`)).json();
    if ((webCpu.cpus || []).length !== 2 || (webCpu.topProcesses || []).length !== 2) {
      throw new Error(`Web CPU 接口不正确：${JSON.stringify(webCpu).slice(0, 200)}`);
    }
    const webHistory = await (await fetch(`http://127.0.0.1:18766/api/history?hostId=${encodeURIComponent(webHostId)}&hours=1`)).json();
    if (!Array.isArray(webHistory.buckets) || !webHistory.buckets.length) {
      throw new Error(`Web 历史接口没有数据：${JSON.stringify(webHistory).slice(0, 200)}`);
    }
    const webWrite = await fetch('http://127.0.0.1:18766/api/state', { method: 'POST' });
    if (webWrite.status !== 405) throw new Error(`Web 接口未拒绝写请求：${webWrite.status}`);
    await page.click('#webMonitorToggle');
    await page.waitForFunction(async () => !(await window.deskflow.getState()).web?.enabled
      && document.querySelector('#webMonitorToggle').textContent === '开启');
    await page.evaluate(() => document.querySelector('#helpDialog').close());
    console.log('STEP web monitor');

    const hostIds = await page.evaluate(async () => (await window.deskflow.getState()).sshHosts.map((host) => host.id));
    const reversed = [...hostIds].reverse();
    await page.evaluate((order) => window.deskflow.reorderSshHosts(order), reversed);
    await page.waitForFunction((firstId) => document.querySelector('.ssh-host-item')?.dataset.id === firstId, reversed[0]);
    const orderNow = await page.evaluate(() => [...document.querySelectorAll('.ssh-host-item')].map((node) => node.dataset.id));
    if (JSON.stringify(orderNow) !== JSON.stringify(reversed)) {
      throw new Error(`主机排序未生效：${JSON.stringify(orderNow)}`);
    }
    await page.evaluate((order) => window.deskflow.reorderSshHosts(order), hostIds);
    await page.waitForFunction((firstId) => document.querySelector('.ssh-host-item')?.dataset.id === firstId, hostIds[0]);
    console.log('STEP host reorder');

    if (errors.length) throw new Error(`渲染进程错误：${errors.join(' | ')}`);
    if (mainErrors.length) throw new Error(`主进程错误：${mainErrors.join(' | ')}`);

    await page.evaluate(() => window.deskflow.minimize());
    await page.waitForTimeout(600);
    const windowAfterMinimize = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return win ? { visible: win.isVisible(), destroyed: win.isDestroyed() } : null;
    });
    if (!windowAfterMinimize || windowAfterMinimize.visible || windowAfterMinimize.destroyed) {
      throw new Error(`最小化未收起窗口：${JSON.stringify(windowAfterMinimize)}`);
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());

    await page.evaluate(() => window.deskflow.close());
    await page.waitForTimeout(600);
    const windowAfterClose = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return win ? { visible: win.isVisible(), destroyed: win.isDestroyed() } : null;
    });
    if (!windowAfterClose || windowAfterClose.visible || windowAfterClose.destroyed) {
      throw new Error(`关闭未收起窗口：${JSON.stringify(windowAfterClose)}`);
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    console.log('STEP tray behaviour');
    console.log(JSON.stringify({ ok: true, platform: initial.info.platform, peers: initial.peers.length, modal, updateCard, notesState, sshView, sshDialog, savedHost, forwardText, connectionError, hostKeyDialog, metrics, windowAfterMinimize, windowAfterClose, errors }, null, 2));
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
