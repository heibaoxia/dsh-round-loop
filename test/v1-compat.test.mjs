// v1 存量文档：不升级也能 check / status / state / 开轮；check 不改字节。
//
// 验收任务 7.2。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { copyFixture, fileFootprint, readFile, readFixture, runCli, tempWorkspace } from './helpers.mjs';
import { makeRunner, saveConfig, tempDir } from './runner-helpers.mjs';

test('v1 夹具：check 退出 0，提醒升级，文件字节与 mtime 都不动', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = fileFootprint(target);
    const result = runCli(['check', target]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /adopt 升级到 format: 2/);
    assert.deepEqual(fileFootprint(target), before);

    const doc = parseDocument(readFile(target));
    assert.equal(doc.format, 1);
    assert.equal(checkDocument(doc).exitCode, 0);
  } finally {
    workspace.cleanup();
  }
});

test('v1 文档：status 正常，state --set ready 也能写', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const status = runCli(['status', target, '--json']);
    assert.equal(status.code, 0, status.stderr);
    const payload = JSON.parse(status.stdout);
    assert.equal(payload.format, 1);
    assert.equal(payload.total, 5);
    assert.equal(payload.archivedTotal, 0);

    assert.equal(runCli(['state', target, '--expect', 'ready', '--set', 'blocked', '--reason', '等人']).code, 0);
    assert.equal(runCli(['state', target, '--expect', 'blocked', '--set', 'ready']).code, 0);
    assert.equal(parseDocument(readFile(target)).block.state, 'ready');
  } finally {
    workspace.cleanup();
  }
});

test('v1 文档：runner 能开轮，状态块补上进度字段但格式号不变', async () => {
  const workspace = tempDir();
  try {
    const docPath = workspace.path('plan.md');
    fs.writeFileSync(docPath, readFixture('ready.md'), 'utf8');
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'opened', JSON.stringify(result));

    const doc = parseDocument(readFile(docPath));
    assert.equal(doc.format, 1, '不升级也能跑：格式号仍是 1');
    assert.equal(doc.block.state, 'running');
    assert.match(doc.block.progressBaseline, /^\d+\/\d+$/);
    assert.match(doc.block.archiveHash, /^[0-9a-f]{16}$/);
    assert.equal(checkDocument(doc).exitCode, 0);
  } finally {
    workspace.cleanup();
  }
});
test('format 动作也能把 v1 原地升级，状态不变、check 通过', async () => {
  const workspace = tempDir();
  try {
    const docPath = workspace.path('plan.md');
    fs.writeFileSync(docPath, readFixture('ready.md'), 'utf8');
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.format(docPath, {});
    assert.equal(result.ok, true, result.text);
    assert.equal(result.written, true);
    assert.deepEqual(result.insertedSections, ['已归档']);

    const doc = parseDocument(readFile(docPath));
    assert.equal(doc.format, 2);
    assert.equal(doc.block.state, 'ready', '升级不改状态');
    assert.equal(doc.progress.archivedTotal, 0);
    assert.equal(checkDocument(doc).exitCode, 0);
    assert.match(result.text, /format: 1 → 2 原地升级/);
  } finally {
    workspace.cleanup();
  }
});
