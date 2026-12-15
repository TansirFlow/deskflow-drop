'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const release = path.join(root, 'release');
const sourceApp = path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app');
const targetApp = path.join(release, 'DeskFlow Drop.app');
const staging = path.join(release, 'dmg-root');
const dmg = path.join(release, `DeskFlow-Drop-${pkg.version}-${process.arch}.dmg`);
const APP_ENTRIES = ['main', 'renderer', 'common', 'web', 'build', 'package.json'];

async function copyProductionDependencies(appDir) {
  const result = spawnSync('npm', ['ls', '--omit=dev', '--parseable', '--all'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || 'npm ls 无法列出生产依赖');
  const rootPrefix = `${path.resolve(root)}${path.sep}`;
  const copied = new Set();
  for (const line of String(result.stdout || '').split('\n')) {
    const packagePath = line.trim();
    if (!packagePath || !packagePath.startsWith(rootPrefix)) continue;
    const relative = path.relative(root, packagePath);
    if (!relative || relative.startsWith('..')) continue;
    const top = relative.split(path.sep)[0];
    if (APP_ENTRIES.includes(top) || copied.has(relative)) continue;
    copied.add(relative);
    await fs.cp(packagePath, path.join(appDir, relative), { recursive: true });
  }
  return copied.size;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `${command} failed`);
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('此脚本仅用于 macOS');
  await fs.rm(release, { recursive: true, force: true });
  await fs.mkdir(release, { recursive: true });
  await fs.cp(sourceApp, targetApp, { recursive: true, verbatimSymlinks: true });

  const resources = path.join(targetApp, 'Contents', 'Resources');
  await fs.rm(path.join(resources, 'default_app.asar'), { force: true });
  await fs.rm(path.join(resources, 'app'), { recursive: true, force: true });
  const appDir = path.join(resources, 'app');
  await fs.mkdir(appDir, { recursive: true });
  for (const entry of APP_ENTRIES) {
    await fs.cp(path.join(root, entry), path.join(appDir, entry), { recursive: true });
  }
  await copyProductionDependencies(appDir);
  await fs.copyFile(path.join(root, 'build', 'icon.icns'), path.join(resources, 'icon.icns'));
  await fs.rm(path.join(resources, 'electron.icns'), { force: true });

  const plist = path.join(targetApp, 'Contents', 'Info.plist');
  run('plutil', ['-remove', 'ElectronAsarIntegrity', plist]);
  const values = {
    CFBundleDisplayName: 'DeskFlow Drop',
    CFBundleName: 'DeskFlow Drop',
    CFBundleIdentifier: 'com.deskflow.drop',
    CFBundleShortVersionString: pkg.version,
    CFBundleVersion: pkg.version,
    CFBundleIconFile: 'icon.icns',
    LSApplicationCategoryType: 'public.app-category.utilities'
  };
  for (const [key, value] of Object.entries(values)) run('plutil', ['-replace', key, '-string', value, plist]);

  run('codesign', ['--force', '--deep', '--sign', '-', targetApp]);
  await fs.mkdir(staging, { recursive: true });
  await fs.cp(targetApp, path.join(staging, 'DeskFlow Drop.app'), { recursive: true, verbatimSymlinks: true });
  await fs.symlink('/Applications', path.join(staging, 'Applications'));
  run('hdiutil', ['create', '-volname', 'DeskFlow Drop', '-srcfolder', staging, '-ov', '-format', 'UDZO', dmg]);
  await fs.rm(staging, { recursive: true, force: true });
  console.log(dmg);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { APP_ENTRIES, copyProductionDependencies };
