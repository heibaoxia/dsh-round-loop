// 原子写：改名之前失败，原文件不变、不留孤儿临时文件。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { listTemporaryFiles, writeFileAtomic } from '../lib/fsutil.mjs';
import { readFile, tempWorkspace, writeFile } from './helpers.mjs';

test('改名之前抛错：原文件内容不变，目录里没有残留临时文件', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('doc.md');
    writeFile(target, '原文件内容\n');

    assert.throws(
      () =>
        writeFileAtomic(target, '新内容\n', {
          beforeRename: () => {
            throw new Error('模拟：写到一半进程被打断');
          },
        }),
      /模拟/,
    );

    assert.equal(readFile(target), '原文件内容\n');
    assert.deepEqual(listTemporaryFiles(workspace.dir), []);
  } finally {
    workspace.cleanup();
  }
});

test('成功路径：内容换掉，临时文件不留在目录里', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('doc.md');
    writeFile(target, '旧\n');

    let seenDirectory = null;
    writeFileAtomic(target, '新\n', {
      beforeRename: (temporaryPath) => {
        seenDirectory = path.dirname(temporaryPath);
        assert.equal(fs.existsSync(temporaryPath), true, '改名之前临时文件应该已经写好');
        assert.equal(readFile(temporaryPath), '新\n');
      },
    });

    assert.equal(seenDirectory, workspace.dir, '临时文件必须和原文件同目录');
    assert.equal(readFile(target), '新\n');
    assert.deepEqual(listTemporaryFiles(workspace.dir), []);
  } finally {
    workspace.cleanup();
  }
});

test('写一个不存在的目录：抛错，不留半截文件', () => {
  const workspace = tempWorkspace();
  try {
    const target = path.join(workspace.dir, 'nope', 'doc.md');
    assert.throws(() => writeFileAtomic(target, 'x'), /ENOENT/);
    assert.deepEqual(listTemporaryFiles(workspace.dir), []);
  } finally {
    workspace.cleanup();
  }
});
