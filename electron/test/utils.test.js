'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { safeFilename, isPathInside, formatBytes, formatTime, maskPairingCode, makePairingCode } = require('../common/utils');

test('safeFilename removes path traversal and Windows-invalid characters', () => {
  assert.equal(safeFilename('../../secret.txt'), '_.._secret.txt');
  assert.equal(safeFilename('a/b\\c:d*e?f"g<h>i|j.txt'), 'a_b_c_d_e_f_g_h_i_j.txt');
  assert.equal(safeFilename('   '), 'download');
  assert.equal(safeFilename('CON.txt'), '_CON.txt');
  assert.equal(safeFilename('normal.tar.gz'), 'normal.tar.gz');
});

test('safeFilename trims unsafe trailing dots and spaces', () => {
  assert.equal(safeFilename('report. '), 'report');
  assert.equal(safeFilename('.hidden'), 'hidden');
  assert.equal(safeFilename('CON .txt'), '_CON .txt');
});

test('safeFilename enforces UTF-8 byte length limits for CJK and emoji filenames', () => {
  const longCjk = `${'中'.repeat(120)}.pdf`;
  const cleaned = safeFilename(longCjk);
  assert.ok(Buffer.byteLength(cleaned, 'utf8') <= 180);
  assert.ok(cleaned.endsWith('.pdf'));

  const longEmoji = `${'🚀'.repeat(80)}.png`;
  const cleanedEmoji = safeFilename(longEmoji);
  assert.ok(Buffer.byteLength(cleanedEmoji, 'utf8') <= 180);
  assert.ok(cleanedEmoji.endsWith('.png'));
  assert.equal(cleanedEmoji.includes('\uFFFD'), false);
});

test('isPathInside rejects sibling prefixes and parent traversal', () => {
  const parent = path.resolve('/tmp/downloads');
  assert.equal(isPathInside(parent, path.join(parent, 'a.txt')), true);
  assert.equal(isPathInside(parent, path.join(parent, 'folder', 'a.txt')), true);
  assert.equal(isPathInside(parent, path.resolve('/tmp/downloads-other/a.txt')), false);
  assert.equal(isPathInside(parent, path.resolve('/tmp/downloads/../secret')), false);
});

test('formatting helpers produce compact readable output', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(10 * 1024), '10 KB');
  assert.equal(formatTime(12.2), '13 秒');
  assert.equal(formatTime(120), '2 分钟');
  assert.equal(maskPairingCode('ABCDEFGHIJKLMNOPQRST'), 'ABCD EFGH IJKL MNOP QRST');
});

test('pairing codes are unique 20-character hexadecimal strings', () => {
  const codes = new Set(Array.from({ length: 100 }, makePairingCode));
  assert.equal(codes.size, 100);
  for (const code of codes) assert.match(code, /^[A-F0-9]{20}$/);
});
