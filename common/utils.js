'use strict';

const path = require('node:path');

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\s*\.|$)/i;
const MAX_FILENAME_BYTES = 180;

function truncateUtf8(text, maxBytes) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let result = '';
  let bytes = 0;
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (bytes + charBytes > maxBytes) break;
    result += char;
    bytes += charBytes;
  }
  return result;
}

function safeFilename(input) {
  let name = String(input || 'download').normalize('NFC');
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_');
  name = name.replace(/^[\s.]+|[\s.]+$/g, '');
  if (!name) name = 'download';
  if (WINDOWS_RESERVED.test(name)) name = `_${name}`;
  if (Buffer.byteLength(name, 'utf8') > MAX_FILENAME_BYTES) {
    const rawExt = path.extname(name);
    const extension = rawExt && Buffer.byteLength(rawExt, 'utf8') <= 24 ? rawExt : '';
    const stemLimit = Math.max(1, MAX_FILENAME_BYTES - Buffer.byteLength(extension, 'utf8'));
    const stem = truncateUtf8(name.slice(0, name.length - rawExt.length), stemLimit).replace(/[\s.]+$/g, '');
    name = `${stem || 'download'}${extension}`;
    if (WINDOWS_RESERVED.test(name)) name = `_${name}`;
  }
  return name;
}

function isPathInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatSpeed(bytesPerSecond) {
  return `${formatBytes(bytesPerSecond)}/s`;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `${Math.ceil(seconds)} 秒`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)} 分钟`;
  return `${Math.ceil(seconds / 3600)} 小时`;
}

function makePairingCode() {
  return require('node:crypto').randomBytes(10).toString('hex').toUpperCase();
}

function maskPairingCode(code) {
  if (!code) return '';
  const value = String(code).replace(/[^a-z0-9]/gi, '').toUpperCase();
  return value.match(/.{1,4}/g)?.join(' ') || value;
}

if (typeof module !== 'undefined') {
  module.exports = { safeFilename, isPathInside, formatBytes, formatSpeed, formatTime, makePairingCode, maskPairingCode };
}
