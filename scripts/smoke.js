'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { _electron } = require('playwright-core');

const root = path.join(__dirname, '..');
const executablePath = process.env.DESKFLOW_APP_PATH || path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
const artifacts = path.join(root, '.artifacts');

(async () => {
  await fs.mkdir(artifacts, { recursive: true });
  const runtime = path.join(root, '.runtime', 'smoke');
  await fs.mkdir(runtime, { recursive: true });
  const app = await _electron.launch({
    executablePath,
    args: process.env.DESKFLOW_APP_PATH ? [] : [root],
    env: { ...process.env, DESKFLOW_DATA_DIR: runtime },
    timeout: 30000
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.waitForSelector('#pageTitle');
    await page.waitForFunction(() => window.deskflow && document.querySelector('#ownPairingCode').textContent.includes(' '));
    const initial = await page.evaluate(() => window.deskflow.getState());
    if (!initial.pairingCode || !initial.receiveDir) throw new Error('应用状态未正确初始化');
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
    await page.evaluate(() => document.querySelector('[data-close="connectionDialog"]').click());
    await page.waitForFunction(() => !document.querySelector('#connectionDialog').open);
    if (errors.length) throw new Error(`渲染进程错误：${errors.join(' | ')}`);
    console.log(JSON.stringify({ ok: true, platform: initial.info.platform, peers: initial.peers.length, modal, errors }, null, 2));
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
