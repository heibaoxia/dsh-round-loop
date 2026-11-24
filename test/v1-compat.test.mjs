// v1 存量文档：只作为迁移输入。
//
//   ① check 退出 1，说明只接受 format: 2，文件一个字节都不动；
//   ② status 仍能读、state 仍能写（迁移输入不是坏文件）；
//   ③ runner 不开轮、不写盘；旧文件保持原样；
//   ④ CLI / 工具的 format 仍能把 v1 原地升级成 v2（迁移路径保留）。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { copyFixture, fileFootprint, readFile, readFixture, runCli, tempWorkspace } from './helpers.mjs';
import { makeRunner, saveConfig, tempDir } from './runner-helpers.mjs';

test('v1 夹具：check 退出 1，说明只接受 format: 2，文件字节与 mtime 都不动', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = fileFootprint(target);
    const result = runCli(['check', target]);
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, /format: 1/);
    assert.match(result.stderr, /只接受 format: 2/);
    assert.deepEqual(fileFootprint(target), before);

    const doc = parseDocument(readFile(target));
    assert.equal(doc.format, 1);
    const checked = checkDocument(doc);
    assert.equal(checked.exitCode, 1);
    assert.ok(checked.problems.some((problem) => problem.code === 'FORMAT_NOT_CURRENT'));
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

test('v1 文档：runner 不开轮，一个字节都不写', async () => {
  const workspace = tempDir();
  try {
    const docPath = workspace.path('plan.md');
    fs.writeFileSync(docPath, readFixture('ready.md'), 'utf8');
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const before = fileFootprint(docPath);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'noop', JSON.stringify(result));
    assert.equal(result.reason, 'format-outdated');
    assert.equal(calls.create.length, 0, '旧文档不许开对话');
    assert.equal(calls.prompt.length, 0);

    const doc = parseDocument(readFile(docPath));
    assert.equal(doc.format, 1, '不升级也不改写源文件');
    assert.equal(doc.block.state, 'ready');
    assert.deepEqual(fileFootprint(docPath), before, '源文件字节与 mtime 都不动');

    // start 也明确拒绝，并指向「格式化副本」。
    const started = await runner.start(docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    assert.equal(started.ok, false);
    assert.match(started.text, /format: 2/);
    assert.match(started.text, /格式化副本|adopt/);
  } finally {
    workspace.cleanup();
  }
});

test('format 动作仍能把 v1 原地升级，状态不变、check 通过', async () => {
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
