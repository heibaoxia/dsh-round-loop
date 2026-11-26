// 1.2 验收：格式化副本 —— 预览只算不写、落在工作区的 round-loop/plan.md、
// 覆盖前归档、源文件并发变化检测、生成后复检与自动登记。
//
// 源文件是「只读输入」：这一整份测试里，任何一步之后源文件的字节与 mtime 都必须和最初一样。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { readConfig } from '../lib/config-store.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { parseDocument } from '../lib/core/doc.mjs';
import { planPaths } from '../lib/plan-store.mjs';
import { fileFootprint, readFile, readFixture, taskDoc } from './helpers.mjs';
import { makeDoc, makeRunner, tempDir, writeDoc } from './runner-helpers.mjs';

const ITEMS = [
  { text: '建 package.json', checked: true },
  { text: '实现 adopt', checked: false },
];

async function withRunner(run) {
  const workspace = tempDir();
  const { runner } = makeRunner({ configDir: workspace.configDir });
  try {
    await run({ runner, workspace, plan: planPaths(workspace.dir) });
  } finally {
    workspace.cleanup();
  }
}

/** 先在 plan 位置放一份合法的文档（模拟「已经有一份计划」）。 */
function seedPlan(plan, options = { state: 'ready', round: 0, items: ['- [ ] 旧的一'] }) {
  fs.mkdirSync(plan.dir, { recursive: true });
  return makeDoc(plan.dir, 'plan.md', options);
}

test('预览：只算不写，目标固定 <工作区>/round-loop/plan.md，源文件字节与 mtime 都不动', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    // 源文档在工作区的子目录里也一样：落点是工作区的 round-loop/，不是源文件旁边。
    const docs = path.join(workspace.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const source = writeDoc(docs, 'plan-v1.md', readFixture('plain.md'));
    const before = fileFootprint(source);

    const result = await runner.formatCopy(source, { items: ITEMS, dryRun: true, root: workspace.dir });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.dryRun, true);
    assert.equal(result.written, false);
    assert.equal(result.sourcePath, source);
    assert.equal(result.target, plan.plan);
    assert.equal(result.planPath, plan.plan);
    assert.equal(result.root, path.resolve(workspace.dir));
    assert.equal(result.targetExists, false);
    assert.equal(fs.existsSync(plan.plan), false, '预览一个字节都不写');
    assert.equal(fs.existsSync(plan.dir), false, '连计划目录都不建');
    assert.equal(result.check.ok, true);
    assert.equal(result.canUse, true);
    assert.match(result.text, /预演/);
    assert.match(result.text, /round-loop[\\/]plan\.md/);
    assert.match(result.text, /收到 2 条，其中 1 条已勾/);
    assert.deepEqual(fileFootprint(source), before, '源文件不许动（连 mtime 都不动）');
  });
});

test('确认生成：写 round-loop/plan.md，自动登记，源文件字节与 mtime 不变，不再生成同目录副本', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = writeDoc(workspace.dir, 'plan-v1.md', readFixture('plain.md'));
    const before = fileFootprint(source);
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true);

    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.written, true);
    assert.equal(result.target, plan.plan);
    assert.equal(result.archived, '', '第一份没有旧的要归档');
    assert.equal(fs.existsSync(plan.plan), true);
    assert.equal(result.check.ok, true);
    assert.equal(result.canUse, true);
    assert.equal(result.registered, true, '格式化成功后自动登记');
    assert.match(result.text, /已写入计划/);
    assert.match(result.text, /源文件：字节与 mtime 都没有动/);

    const copy = parseDocument(readFile(plan.plan));
    assert.equal(copy.format, 2);
    assert.equal(copy.block.state, 'blocked');
    assert.equal(copy.counts.total, 2);
    assert.equal(copy.counts.done, 1);
    assert.equal(checkDocument(copy).exitCode, 0);

    const meta = JSON.parse(readFile(plan.meta));
    assert.equal(meta.source, source);
    assert.ok(meta.formattedAt, 'plan.json 要记格式化时间');

    const saved = readConfig(plan.plan, { dir: workspace.configDir });
    assert.equal(saved.exists, true, '登记按固定路径写配置');
    assert.equal(saved.config.doc, plan.plan);

    assert.equal(fs.existsSync(path.join(workspace.dir, 'plan-v1.round-loop.md')), false, '不再生成同目录副本');
    assert.deepEqual(fileFootprint(source), before, '生成副本之后源文件仍然一个字节都不动');
  });
});

test('开跑时新会话挂在计划所在的工作区，不是 round-loop/ 子目录', async () => {
  const workspace = tempDir();
  const seen = [];
  const { runner, calls } = makeRunner({
    configDir: workspace.configDir,
    getWorkspace: async (target) => {
      seen.push(target);
      return { id: 'ws-root', path: target };
    },
  });
  try {
    const source = writeDoc(workspace.dir, 'plan-v1.md', readFixture('plain.md'));
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    const written = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(written.ok, true, written.text);

    const plan = planPaths(workspace.dir);
    const started = await runner.start(plan.plan, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    assert.equal(started.ok, true, started.text);
    await runner.tickAll();

    assert.equal(seen[0], path.resolve(workspace.dir), '工作区是文档所在的工作区，不是 round-loop/');
    assert.equal(calls.create.length, 1, '下一拍开一轮');
    assert.equal(calls.create[0].workspaceId, 'ws-root');
  } finally {
    workspace.cleanup();
  }
});

test('目标已存在：旧的先归档（内容不变），新内容写进 plan.md，源文件都原样', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const first = writeDoc(workspace.dir, 'doc-a.md', readFixture('plain.md'));
    const previewA = await runner.formatCopy(first, { items: ITEMS, dryRun: true });
    const a = await runner.formatCopy(first, { items: ITEMS, expectSourceHash: previewA.sourceHash });
    assert.equal(a.ok, true, a.text);
    const oldPlan = readFile(plan.plan);
    const firstCopy = fileFootprint(first);

    const second = writeDoc(workspace.dir, 'doc-b.md', '# 另一份计划\n\n- [ ] 换一份\n');
    const beforeSecond = fileFootprint(second);
    const previewB = await runner.formatCopy(second, { items: [{ text: '换一份' }], dryRun: true });
    assert.equal(previewB.ok, true, previewB.text);
    assert.equal(previewB.targetExists, true);
    assert.match(previewB.text, /覆盖前先归档/);

    const b = await runner.formatCopy(second, { items: [{ text: '换一份' }], expectSourceHash: previewB.sourceHash });
    assert.equal(b.ok, true, b.text);
    assert.notEqual(b.archived, '');
    assert.equal(readFile(b.archived), oldPlan, '归档内容与替换前一模一样');
    assert.match(readFile(plan.plan), /换一份/);
    assert.notEqual(readFile(plan.plan), oldPlan);
    assert.equal(b.registered, true);
    assert.equal(JSON.parse(readFile(plan.meta)).source, second, '来源跟着换成新的');

    assert.deepEqual(fileFootprint(first), firstCopy, '第一份源文件也没动');
    assert.deepEqual(fileFootprint(second), beforeSecond, '第二份源文件没动');
  });
});

test('源文件就是这份计划本身：拒绝，plan.md 一个字节都不动', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const planDoc = seedPlan(plan);
    const before = fileFootprint(planDoc);

    for (const dryRun of [true, false]) {
      const result = await runner.formatCopy(planDoc, { items: ITEMS, dryRun, root: workspace.dir });
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'source-is-plan');
      assert.match(result.text, /不会覆盖源文件/);
      assert.deepEqual(fileFootprint(planDoc), before, '拒绝时计划一个字节都不动');
    }
  });
});

test('要替换的那份计划正在跑：拒绝，计划与源文件都不动', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const planDoc = seedPlan(plan, { state: 'running', round: 1, items: ['- [ ] 一'] });
    const beforePlan = fileFootprint(planDoc);
    const source = writeDoc(workspace.dir, 'doc.md', readFixture('plain.md'));
    const beforeSource = fileFootprint(source);

    const result = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'plan-busy');
    assert.match(result.text, /running/);
    assert.deepEqual(fileFootprint(planDoc), beforePlan);
    assert.deepEqual(fileFootprint(source), beforeSource);
  });
});

test('备份失败：不写新的 plan.md，返回失败原因，源文件不变', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const first = writeDoc(workspace.dir, 'doc-a.md', readFixture('plain.md'));
    const previewA = await runner.formatCopy(first, { items: ITEMS, dryRun: true });
    const a = await runner.formatCopy(first, { items: ITEMS, expectSourceHash: previewA.sourceHash });
    assert.equal(a.ok, true, a.text);
    const beforePlan = fileFootprint(plan.plan);

    // archive 的位置被一个同名文件占住：备份落不了盘。
    const archivePath = path.join(plan.dir, 'archive');
    fs.rmSync(archivePath, { recursive: true, force: true });
    fs.writeFileSync(archivePath, '占位', 'utf8');

    const second = writeDoc(workspace.dir, 'doc-b.md', '# 另一份\n\n- [ ] 二\n');
    const beforeSecond = fileFootprint(second);
    const previewB = await runner.formatCopy(second, { items: [{ text: '二' }], dryRun: true });
    assert.equal(previewB.ok, true, previewB.text);

    const b = await runner.formatCopy(second, { items: [{ text: '二' }], expectSourceHash: previewB.sourceHash });
    assert.equal(b.ok, false);
    assert.equal(b.reason, 'archive-failed');
    assert.match(b.text, /一个字节都没动/);
    assert.deepEqual(fileFootprint(plan.plan), beforePlan, 'plan.md 字节不变');
    assert.deepEqual(fileFootprint(second), beforeSecond, '源文件不变');
  });
});

test('预览之后源文件被改：拒绝写入（source-changed），计划不出现', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = writeDoc(workspace.dir, 'plan-v1.md', readFixture('plain.md'));
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true);

    fs.writeFileSync(source, `${readFile(source)}\n后来又加了一行。\n`, 'utf8');
    const changed = fileFootprint(source);
    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'source-changed');
    assert.match(result.text, /预览之后被改过/);
    assert.equal(fs.existsSync(plan.plan), false, '拒绝时不写计划');
    assert.deepEqual(fileFootprint(source), changed, '拒绝时源文件也不动');
  });
});

test('没带预览指纹：拒绝写入，计划不出现', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = writeDoc(workspace.dir, 'plan-v1.md', readFixture('plain.md'));
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { items: ITEMS });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'stale-preview');
    assert.equal(fs.existsSync(plan.plan), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('缺清单：need-items，不写计划，返回规则摘要', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = writeDoc(workspace.dir, 'plan-v1.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { dryRun: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'need-items');
    assert.equal(result.exitCode, 3);
    assert.match(result.text, /需要一份清单/);
    assert.equal(fs.existsSync(plan.plan), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('源文件跑到一半不能洗：running / worked / closing 一律拒绝', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    for (const state of ['running', 'worked', 'closing']) {
      const source = makeDoc(workspace.dir, `${state}.md`, { state, round: 2, items: ['- [ ] 一'] });
      const before = fileFootprint(source);
      for (const dryRun of [true, false]) {
        const result = await runner.formatCopy(source, { items: [{ text: '一' }], dryRun });
        assert.equal(result.ok, false, `${state} 必须拒绝`);
        assert.equal(result.reason, 'state-busy');
        assert.match(result.text, new RegExp(state));
      }
      assert.equal(fs.existsSync(plan.plan), false);
      assert.deepEqual(fileFootprint(source), before);
    }
  });
});

test('v1 源文件：生成 v2 计划，源文件还是 format: 1 且一个字节不动', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = workspace.path('legacy.md');
    fs.writeFileSync(source, readFixture('ready.md'), 'utf8');
    const before = fileFootprint(source);
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.ok, true, preview.text);
    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, true, result.text);
    assert.equal(result.written, true);

    const copy = parseDocument(readFile(plan.plan));
    assert.equal(copy.format, 2);
    assert.equal(checkDocument(copy).exitCode, 0);
    const kept = parseDocument(readFile(source));
    assert.equal(kept.format, 1, '源文件仍是旧格式，留给迁移');
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('v1 带 ## 下一步：不硬转，拒绝并说明先删掉那一节', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const text = readFixture('ready.md').replace('## 轮次记录', '## 下一步\n\n- 下一件事\n\n## 轮次记录');
    const source = writeDoc(workspace.dir, 'legacy-next.md', text);
    const before = fileFootprint(source);
    const result = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'not-current');
    assert.match(result.text, /## 下一步/);
    assert.equal(fs.existsSync(plan.plan), false);
    assert.deepEqual(fileFootprint(source), before);
  });
});

test('预览之后 plan.md 被别人创建：按覆盖处理，别人的内容先进 archive/', async () => {
  await withRunner(async ({ runner, workspace, plan }) => {
    const source = writeDoc(workspace.dir, 'plan-v1.md', readFixture('plain.md'));
    const preview = await runner.formatCopy(source, { items: ITEMS, dryRun: true });
    assert.equal(preview.targetExists, false);

    fs.mkdirSync(plan.dir, { recursive: true });
    const other = taskDoc({ state: 'ready', round: 0, items: ['- [ ] 别人写的'] });
    fs.writeFileSync(plan.plan, other, 'utf8');

    const result = await runner.formatCopy(source, { items: ITEMS, expectSourceHash: preview.sourceHash });
    assert.equal(result.ok, true, result.text);
    assert.equal(fs.readFileSync(result.archived, 'utf8'), other, '抢先写下的内容没有被丢掉');
    assert.match(readFile(plan.plan), /建 package.json|实现 adopt/);
  });
});
