// 1.2 验收：格式化副本 —— 预览只算不写、同目录命名、源文件并发变化检测、
// 目标路径原子且不覆盖写入、生成后复检。
//
// 源文件是「只读输入」：这一整份测试里，任何一步之后源文件的字节与 mtime 都必须和最初一样。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { copyPathFor } from '../lib/core/copy.mjs';
import { fileFootprint, readFile, readFixture } from './helpers.mjs';
import { makeDoc, makeRunner, tempDir, writeDoc } from './runner-helpers.mjs';

const ITEMS = [
  { text: '建 package.json', checked: true },
  { text: '实现 adopt', checked: false },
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

test('预览：只算不写，目标名同目录 <stem>.round-loop.md，源文件字节与 mtime 都不动', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const before = fileFootprint(source);
    const target = copyPathFor(source);
    assert.equal(target, path.join(workspace.dir, 'plan.round-loop.md'));

    const result = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.dryRun, true);
    assert.equal(result.written, false);
    assert.equal(result.sourcePath, source);
    assert.equal(result.target, target);
    assert.equal(fs.existsSync(target), false, '预览一个字节都不写');
    assert.equal(result.check.ok, true);
    assert.equal(result.canUse, true);
    assert.match(result.text, /预演/);
    assert.match(result.text, /目标副本/);
    assert.match(result.text, /plan\.round-loop\.md/);
    assert.match(result.text, /收到 2 条，其中 1 条已勾/);
    assert.deepEqual(fileFootprint(source), before, '源文件不许动（连 mtime 都不动）');
  });
});

test('确认生成：写到同目录新文件，源文件字节与 mtime 不变，副本复检通过', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const before = fileFootprint(source);
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true);

    const result = await runner.formatCopy(source, {
      items: ITEMS,
      expectSourceHash: preview.sourceHash,
    });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.written, true);
    assert.equal(result.target, copyPathFor(source));
    assert.equal(fs.existsSync(result.target), true);
    assert.equal(result.check.ok, true);
    assert.equal(result.canUse, true);
    assert.match(result.text, /已生成副本/);
    assert.match(result.text, /源文件：字节与 mtime 都没有动/);

    const copy = parseDocument(readFile(result.target));
    assert.equal(copy.format, 2);
    assert.equal(copy.block.state, 'blocked');
    assert.equal(copy.counts.total, 2);
    assert.equal(copy.counts.done, 1);
    assert.equal(checkDocument(copy).exitCode, 0);

    assert.deepEqual(fileFootprint(source), before, '生成副本之后源文件仍然一个字节都不动');
  });
});

test('目标已存在：拒绝，不覆盖目标，也不动源文件', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const target = copyPathFor(source);
    fs.writeFileSync(target, '别人写的副本', 'utf8');
    const beforeSource = fileFootprint(source);
    const beforeTarget = fileFootprint(target);
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });

    const result = await runner.formatCopy(source, {
      items: ITEMS,
      expectSourceHash: preview.sourceHash,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'target-exists');
    assert.equal(result.target, target);
    assert.match(result.text, /已经存在/);
    assert.match(result.text, /不会覆盖/);
    assert.deepEqual(fileFootprint(target), beforeTarget, '目标字节不变');
    assert.deepEqual(fileFootprint(source), beforeSource, '源文件不变');
  });
});

test('预览之后源文件被改：拒绝写入（source-changed），目标不出现', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true);

    fs.writeFileSync(source, `${readFile(source)}\n后来又加了一行。\n`, 'utf8');
    const changed = fileFootprint(source);
    const result = await runner.formatCopy(source, {
      items: ITEMS,
      expectSourceHash: preview.sourceHash,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'source-changed');
    assert.match(result.text, /预览之后被改过/);
    assert.equal(fs.existsSync(copyPathFor(source)), false, '拒绝时不写目标文件');
    assert.deepEqual(fileFootprint(source), changed, '拒绝时源文件也不动');
  });
});

test('没带预览指纹：拒绝写入，目标不出现', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { items: ITEMS });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'stale-preview');
    assert.equal(fs.existsSync(copyPathFor(source)), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('缺清单：need-items，不写目标文件，返回规则摘要', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { dryRun: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'need-items');
    assert.equal(result.exitCode, 3);
    assert.match(result.text, /需要一份清单/);
    assert.equal(fs.existsSync(copyPathFor(source)), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('跑到一半不能洗：running / worked / closing 一律拒绝', async () => {
  await withRunner(async ({ runner, workspace }) => {
    for (const state of ['running', 'worked', 'closing']) {
      const source = makeDoc(workspace.dir, `${state}.md`, { state, round: 2, items: ['- [ ] 一'] });
      const before = fileFootprint(source);
      for (const dryRun of [true, false]) {
        const result = await runner.formatCopy(source, { items: [{ text: '一' }], dryRun });
        assert.equal(result.ok, false, `${state} 必须拒绝`);
        assert.equal(result.reason, 'state-busy');
        assert.match(result.text, new RegExp(state));
      }
      assert.equal(fs.existsSync(copyPathFor(source)), false);
      assert.deepEqual(fileFootprint(source), before);
    }
  });
});

test('v1 源文件：生成 v2 副本，源文件还是 format: 1 且一个字节不动', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = workspace.path('legacy.md');
    fs.writeFileSync(source, readFixture('ready.md'), 'utf8');
    const before = fileFootprint(source);
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true, preview.text);
    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.written, true);

    const copy = parseDocument(readFile(result.target));
    assert.equal(copy.format, 2);
    assert.equal(checkDocument(copy).exitCode, 0);
    const kept = parseDocument(readFile(source));
    assert.equal(kept.format, 1, '源文件仍是旧格式，留给迁移');
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('v1 带 ## 下一步：不硬转，拒绝并说明先删掉那一节', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const text = readFixture('ready.md').replace('## 轮次记录', '## 下一步\n\n- 下一件事\n\n## 轮次记录');
    const source = writeDoc(workspace.dir, 'legacy-next.md', text);
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'not-current');
    assert.match(result.text, /## 下一步/);
    assert.equal(fs.existsSync(copyPathFor(source)), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('预览之后目标被别人抢先创建：落盘拒绝，不覆盖别人的文件', async () => {
  await withRunner(async ({ runner, workspace }) => {
    const source = writeDoc(workspace.dir, 'plan.md', readFixture('plain.md'));
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    const target = copyPathFor(source);
    fs.writeFileSync(target, '抢先写下的副本', 'utf8');
    const beforeTarget = fileFootprint(target);

    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'target-exists');
    assert.match(result.text, /已经存在/);
    assert.deepEqual(fileFootprint(target), beforeTarget);
  });
});
