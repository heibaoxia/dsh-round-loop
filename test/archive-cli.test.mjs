// CLI archive：状态白名单、dry-run、无勾项不写盘、CAS、JSON 字段、累计量不变。
//
// 验收任务 5.2。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { CLI, fileFootprint, readFile, runCli, taskDoc, tempWorkspace, writeFile } from './helpers.mjs';

const DONE_ITEMS = ['- [x] 一', '- [x] 二', '- [x] 三', '- [ ] 四', '- [ ] 五'];

function seed(workspace, options = {}) {
  const target = workspace.path(options.name ?? 'plan.md');
  writeFile(target, taskDoc({ state: 'ready', round: 2, items: DONE_ITEMS, ...options }));
  return target;
}

test('state 是 running / worked / closing 时拒绝，文件一个字节不变', () => {
  const workspace = tempWorkspace();
  try {
    for (const state of ['running', 'worked', 'closing']) {
      const target = seed(workspace, { name: `${state}.md`, state });
      const before = fileFootprint(target);
      const result = runCli(['archive', target]);
      assert.equal(result.code, 1, `${state} 应该被拒`);
      assert.match(result.stderr, /正在跑/);
      assert.deepEqual(fileFootprint(target), before);
    }
  } finally {
    workspace.cleanup();
  }
});

test('没有已勾项：退出 0 且不写盘（不追加空归档行、不追加轮次记录）', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('none.md');
    writeFile(target, taskDoc({ state: 'ready', items: ['- [ ] 一', '- [ ] 二'] }));
    const before = fileFootprint(target);
    const result = runCli(['archive', target]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /没有可归档的项/);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('--dry-run 只报告会移动哪些行，哈希与 mtime 都不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = seed(workspace);
    const before = fileFootprint(target);
    const result = runCli(['archive', target, '--dry-run', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.moved, 3);
    assert.deepEqual(payload.movedItems, ['一', '二', '三']);
    assert.equal(payload.remaining, 2);
    assert.equal(payload.archivedTotal, 3);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('维护归档：移走已勾项、追加事件、更新 archiveHash，累计量不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = seed(workspace);
    const before = parseDocument(readFile(target));
    const result = runCli(['archive', target, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.moved, 3);
    assert.equal(payload.archivedTotal, 3);
    assert.equal(payload.remaining, 2);
    assert.equal(payload.completedTotal, before.progress.completedTotal);
    assert.equal(payload.planTotal, before.progress.planTotal);
    assert.equal(payload.round, 2);

    const after = parseDocument(readFile(target));
    assert.deepEqual(after.checklist.items.map((item) => item.raw), ['- [ ] 四', '- [ ] 五']);
    assert.deepEqual(after.archive.items.map((item) => item.raw), ['- 一', '- 二', '- 三']);
    assert.equal(after.block.state, 'ready', '维护归档不改状态');
    assert.equal(after.block.archiveHash, after.archiveHash);
    assert.equal(after.block.baseline, after.hash);
    assert.equal(after.progress.completedTotal, before.progress.completedTotal);
    assert.match(readFile(target), /维护归档：把 3 项已勾条目移入 ## 已归档/);
    assert.equal(checkDocument(after).exitCode, 0, JSON.stringify(checkDocument(after).problems));
  } finally {
    workspace.cleanup();
  }
});

test('format: 1 文档：拒绝，不擅自改格式', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('v1.md');
    writeFile(target, taskDoc({ format: 1, state: 'ready', items: DONE_ITEMS }));
    const before = fileFootprint(target);
    const result = runCli(['archive', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /format: 1/);
    assert.match(result.stderr, /adopt/);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('读完之后文档被别的进程改过：退出 4，不覆盖别人的修改', async () => {
  const workspace = tempWorkspace();
  try {
    const target = seed(workspace);
    const lock = `${target}.round-loop.lock`;
    const edited = readFile(target).replace('- [ ] 四', '- [ ] 四（别人改的）');
    const script = [
      "const fs = require('fs');",
      `fs.writeFileSync(${JSON.stringify(lock)}, '999\\n');`,
      'setTimeout(() => {',
      `  fs.writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(edited)});`,
      `  fs.unlinkSync(${JSON.stringify(lock)});`,
      '}, 1200);',
    ].join('');

    const helper = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    const helperDone = new Promise((resolve) => helper.on('close', resolve));
    // 等锁文件真的出现，确保 CLI 的「第一次读」发生在修改之前、拿锁时被挡住。
    for (let index = 0; index < 200 && !fs.existsSync(lock); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const result = runCli(['archive', target]);
    await helperDone;

    assert.equal(result.code, 4, result.stderr);
    assert.match(result.stderr, /并发冲突/);
    assert.equal(readFile(target), edited, '不许覆盖另一进程的修改');
    assert.match(readFile(target), /四（别人改的）/);
  } finally {
    workspace.cleanup();
  }
});

test('--json 失败也只有一个 JSON 对象', () => {
  const workspace = tempWorkspace();
  try {
    const target = seed(workspace, { state: 'running' });
    const result = runCli(['archive', target, '--json']);
    assert.equal(result.code, 1);
    assert.equal(result.stdout.trim().split('\n').length, 1);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.exitCode, 1);
    assert.match(payload.error, /正在跑/);
  } finally {
    workspace.cleanup();
  }
});
