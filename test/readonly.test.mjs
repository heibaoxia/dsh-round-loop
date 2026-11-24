// 只读命令真的只读：status / check 前后比对文件哈希与 mtime。

import test from 'node:test';
import assert from 'node:assert/strict';

import { copyFixture, fileFootprint, runCli, taskDoc, tempWorkspace, writeFile } from './helpers.mjs';

test('status / check 不改盘（哈希与 mtime 都不变）', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('current.md');
    writeFile(target, taskDoc({ items: ['- [x] 一', '- [ ] 二'] }));
    const before = fileFootprint(target);

    const status = runCli(['status', target]);
    assert.equal(status.code, 0);
    assert.deepEqual(fileFootprint(target), before);

    const check = runCli(['check', target]);
    assert.equal(check.code, 0);
    assert.deepEqual(fileFootprint(target), before);

    const statusJson = runCli(['status', target, '--json']);
    assert.equal(statusJson.code, 0);
    assert.deepEqual(fileFootprint(target), before);

    const checkJson = runCli(['check', target, '--json']);
    assert.equal(checkJson.code, 0);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('check 失败时也不改盘', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('mismatch.md', workspace);
    const before = fileFootprint(target);
    const result = runCli(['check', target]);
    assert.equal(result.code, 2);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});
