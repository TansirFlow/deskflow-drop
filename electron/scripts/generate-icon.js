'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { spawnSync } = require('node:child_process');
const { app, BrowserWindow } = require('electron');
const pngToIcoModule = require('png-to-ico');
const pngToIco = pngToIcoModule.default || pngToIcoModule;

const root = path.join(__dirname, '..');
const build = path.join(root, 'build');
const pngPath = path.join(build, 'icon.png');

app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock.hide();
  await fs.mkdir(build, { recursive: true });
  const window = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    webPreferences: { backgroundThrottling: false }
  });
  await window.loadFile(path.join(__dirname, 'icon.html'));
  const image = await window.webContents.capturePage();
  await fs.writeFile(pngPath, image.toPNG());
  await fs.writeFile(path.join(build, 'icon.ico'), await pngToIco(pngPath));
  if (process.platform === 'darwin') {
    const iconset = path.join(build, 'icon.iconset');
    await fs.rm(iconset, { recursive: true, force: true });
    await fs.mkdir(iconset, { recursive: true });
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const pixels = size * scale;
        const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
        const result = spawnSync('sips', ['-z', String(pixels), String(pixels), pngPath, '--out', path.join(iconset, name)], { encoding: 'utf8' });
        if (result.status !== 0) throw new Error(result.stderr || '无法缩放图标');
      }
    }
    const result = spawnSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(build, 'icon.icns')], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || '无法生成 icns 图标');
    await fs.rm(iconset, { recursive: true, force: true });
  }
  window.destroy();
  console.log('Generated build/icon.png and build/icon.ico');
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
