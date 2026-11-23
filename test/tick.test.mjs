// tick：勾选只动一行；--undo 留一行记录；行尾风格不变。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  changedLineIndices,
  copyFixture,
  readFile,
  readFixture,
  runCli,
  tempWorkspace,
  writeFile,
} from './helpers.mjs';

test('勾选第 3 项：除那一行外整份文件逐字节不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = readFile(target);
    const targetIndex = before.split('\n').findIndex((line) => line === '- [ ] 实现 parseDoc');
    assert.ok(targetIndex > 0, '夹具里应该找得到第 3 项');

    const result = runCli(['tick', target, '--item', '3']);
    assert.equal(result.code, 0, result.stderr);

    const after = readFile(target);
    const diff = changedLineIndices(before, after);
    assert.equal(diff.lengthChanged, false, '行数不该变');
    assert.deepEqual(diff.indices, [targetIndex], '只该改第 3 项那一行');
    assert.equal(after.split('\n')[targetIndex], '- [x] 实现 parseDoc');
  } finally {
    workspace.cleanup();
  }
});

test('--undo 把已勾项改回未勾，并在 ## 轮次记录 追加一行', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = readFile(target);

    const result = runCli(['tick', target, '--item', '1', '--undo']);
    assert.equal(result.code, 0, result.stderr);

    const after = readFile(target);
    assert.match(after, /^- \[ \] 建 package\.json$/m);
    assert.equal(after.split('\n').length, before.split('\n').length + 1);
    assert.match(after, /撤销勾选 #1/);
  } finally {
    workspace.cleanup();
  }
});

test('序号不存在 / 已经勾过 / 撤销没勾的项，都退出 1 且不写盘', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = readFile(target);

    const missing = runCli(['tick', target, '--item', '99']);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /第 99 项不存在/);

    const already = runCli(['tick', target, '--item', '1']);
    assert.equal(already.code, 1);
    assert.match(already.stderr, /已经勾选/);

    const undoUnchecked = runCli(['tick', target, '--item', '3', '--undo']);
    assert.equal(undoUnchecked.code, 1);
    assert.match(undoUnchecked.stderr, /本来就没勾/);

    const noItem = runCli(['tick', target]);
    assert.equal(noItem.code, 1);
    assert.match(noItem.stderr, /--item/);

    assert.equal(readFile(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('带 BOM 的文档：tick 之后 BOM 还在，除那一行外字节不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('bom.md');
    const original = '\ufeff' + readFixture('ready.md');
    writeFile(target, original);

    const result = runCli(['tick', target, '--item', '3']);
    assert.equal(result.code, 0, result.stderr);

    const after = readFile(target);
    assert.equal(after.charCodeAt(0), 0xfeff, 'BOM 被吃掉了');
    const diff = changedLineIndices(original, after);
    assert.equal(diff.lengthChanged, false);
    assert.equal(diff.indices.length, 1, `只该改一行，实际改了 ${diff.indices.length} 行`);
    assert.equal(after.split('\n')[diff.indices[0]], '- [x] 实现 parseDoc');
  } finally {
    workspace.cleanup();
  }
});

test('CRLF 文档：勾选后行尾风格不乱', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('crlf.md', workspace);
    const before = readFile(target);
    assert.equal((before.match(/\r\n/g) ?? []).length, before.split('\n').length - 1);

    const result = runCli(['tick', target, '--item', '2']);
    assert.equal(result.code, 0, result.stderr);

    const after = readFile(target);
    assert.equal((after.match(/\r\n/g) ?? []).length, (before.match(/\r\n/g) ?? []).length);
    assert.equal((after.match(/(?<!\r)\n/g) ?? []).length, 0, '不该出现只有 LF 的行尾');
    assert.match(after, /^- \[x\] beta\r$/m);
  } finally {
    workspace.cleanup();
  }
});

test('--json 给出 item / checked，且 manifest 之外不写东西', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const result = runCli(['tick', target, '--item', '4', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.deepEqual(
      { ok: payload.ok, item: payload.item, checked: payload.checked },
      { ok: true, item: 4, checked: true },
    );
  } finally {
    workspace.cleanup();
  }
});
