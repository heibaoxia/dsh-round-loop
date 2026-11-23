// 3.1 / 3.2 验收：runner.format 的 dryRun、持锁原子写、状态白名单与缺清单兜底。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { FORMAT_RULES_SUMMARY } from '../lib/format-rules.mjs';
import { fileFootprint, readFile } from './helpers.mjs';
import { makeDoc, makeRunner, tempDir, writeDoc } from './runner-helpers.mjs';

const ITEMS = [
  { text: '建 package.json', checked: true },
  { text: '实现 adopt', checked: false },
  { text: '写 README', checked: false },
];

async function withRunner(run) {
  const workspace = tempDir();
  const { runner } = makeRunner({ configDir: workspace.configDir });
  try {
    await run({ runner, workspace });
  } finally {
    workspace.cleanup();
  }
}

test('dryRun：不写盘，字节与 mtime 都不动，返回将要插入的行数', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文。\n');
    const before = fileFootprint(docPath);

    const result = await runner.format(docPath, { items: ITEMS, dryRun: true });
    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.equal(result.written, false);
    assert.equal(result.changed, true);
    assert.ok(result.insertedLines > 0, 'dryRun 要说清将要插入多少行');
    assert.match(result.text, /预演/);
    assert.match(result.text, /将插入 \d 个小节/);
    assert.match(result.text, /收到清单 3 条，其中 1 条已勾/);
    assert.deepEqual(fileFootprint(docPath), before, 'dryRun 不许碰文件（连 mtime 都不动）');
  });
});

test('真写：清单落盘、check 退出 0、状态 blocked；再跑一次一个字节不变', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文。\n');
    const result = await runner.format(docPath, { items: ITEMS });
    assert.equal(result.ok, true);
    assert.equal(result.written, true);
    assert.equal(result.check.ok, true);
    assert.equal(result.check.exitCode, 0);
    assert.match(result.text, /已洗/);
    assert.match(result.text, /check：通过/);

    const doc = parseDocument(readFile(docPath));
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.counts.total, 3);
    assert.equal(doc.counts.done, 1);
    assert.equal(checkDocument(doc).exitCode, 0);

    const after = fileFootprint(docPath);
    const second = await runner.format(docPath, { items: ITEMS });
    assert.equal(second.ok, true);
    assert.equal(second.written, false, '已经是目标格式就不再写盘');
    assert.equal(second.state, 'blocked');
    assert.deepEqual(fileFootprint(docPath), after);
  });
});

test('文档已有清单：调用方给的被忽略，返回文本说清几条', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const items = ['- [x] 甲', '- [ ] 乙', '- [ ] 丙', '- [ ] 丁', '- [ ] 戊'];
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 1, items });
    const before = readFile(docPath);
    const provided = Array.from({ length: 9 }, (_, index) => ({ text: `调用方 ${index + 1}`, checked: false }));

    const result = await runner.format(docPath, { items: provided });
    assert.equal(result.ok, true);
    assert.equal(result.ignoredItems, 9);
    assert.equal(result.source.from, 'section');
    assert.match(result.text, /调用方给的 9 条被忽略：文档 ## 清单 里已经有 5 条/);
    assert.equal(readFile(docPath), before, '已有的清单一个字节都不改');
  });
});

test('状态白名单：running / worked / closing 拒绝，文档字节不变', async () => {
  await withRunner(async ({ runner, workspace }) => {
    for (const state of ['running', 'worked', 'closing']) {
      const docPath = makeDoc(workspace.dir, `${state}.md`, { state, round: 2, items: ['- [ ] 一'] });
      const before = fileFootprint(docPath);
      const result = await runner.format(docPath, { items: [{ text: '一', checked: false }] });
      assert.equal(result.ok, false, `${state} 必须拒绝`);
      assert.equal(result.refused, true);
      assert.equal(result.reason, 'state-busy');
      assert.equal(result.state, state);
      assert.match(result.text, /没洗/);
      assert.match(result.text, new RegExp(state));
      assert.deepEqual(fileFootprint(docPath), before, `${state} 拒绝时不许动文件`);
    }
  });
});

test('done 允许格式化，且状态不动', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 3, items: [] });
    const before = fileFootprint(docPath);
    const result = await runner.format(docPath);
    assert.equal(result.ok, true);
    assert.equal(result.written, false);
    assert.equal(result.state, 'done');
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('缺清单：不抛异常、不写盘，返回规则摘要', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(docPath);
    const result = await runner.format(docPath);
    assert.equal(result.ok, false);
    assert.equal(result.refused, true);
    assert.equal(result.reason, 'need-items');
    assert.equal(result.exitCode, 3);
    assert.match(result.text, /需要一份清单/);
    assert.ok(result.text.includes(FORMAT_RULES_SUMMARY), '返回里要有规则摘要');
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('缺清单但文档里有星号清单：suspect 的行号也一起返回', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n* [ ] 星号一项\n* [x] 星号两项\n');
    const result = await runner.format(docPath);
    assert.equal(result.exitCode, 3);
    assert.deepEqual(result.suspect.map((row) => row.line), [3, 4]);
    assert.match(result.text, /第 3 行/);
    assert.match(result.text, /第 4 行/);
  });
});

test('调用方清单有空条目：整份拒绝，文档字节不变', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文。\n');
    const before = fileFootprint(docPath);
    const result = await runner.format(docPath, { items: [{ text: '一' }, { text: '   ' }] });
    assert.equal(result.ok, false);
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /第 2 条清单是空的/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});
