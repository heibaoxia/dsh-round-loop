// 2.1 / 2.2 验收：load 把文档放进计划位（新计划、换计划留备份、源文件不动、不合法拒绝、同一份文档），
// 返回文本里必须能看到最终路径与备份路径。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { apply } from '../lib/index.js';
import { fakeHost, makeDoc, tempDir, writeDoc } from './runner-helpers.mjs';
import { fileFootprint, readFile } from './helpers.mjs';

async function withTool(run) {
  const workspace = tempDir();
  const host = fakeHost();
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  try {
    await run({ tool: host.toolDefs[0], workspace });
  } finally {
    dispose();
    workspace.cleanup();
  }
}

function planOf(root) {
  return path.join(root, 'round-loop', 'plan.md');
}

function archiveOf(root) {
  return path.join(root, 'round-loop', 'archive');
}

function backups(root) {
  try {
    return fs.readdirSync(archiveOf(root)).filter((name) => /-plan\.md$/.test(name));
  } catch {
    return [];
  }
}

test('load：新计划落进 <工作区>/round-loop/plan.md，源文件字节不变', async () => {
  await withTool(async ({ tool, workspace }) => {
    const source = makeDoc(workspace.dir, 'source.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const sourceBefore = fileFootprint(source);
    const root = path.join(workspace.dir, 'target');

    const result = await tool.execute({ action: 'load', doc: source, workspace: root });
    assert.match(result.text, /已加载：/);
    assert.ok(result.text.includes(planOf(root)), '返回里要带最终路径');

    assert.equal(readFile(planOf(root)), readFile(source));
    assert.deepEqual(fileFootprint(source), sourceBefore, '源文件一个字节都不动');
    assert.equal(backups(root).length, 0, '第一份计划没有旧的可备份');
  });
});

test('load：换一份新计划时旧计划进 archive/，返回里带备份路径', async () => {
  await withTool(async ({ tool, workspace }) => {
    const root = path.join(workspace.dir, 'target');
    const first = makeDoc(workspace.dir, 'first.md', { state: 'blocked', round: 0, items: ['- [ ] 甲'] });
    const second = makeDoc(workspace.dir, 'second.md', { state: 'blocked', round: 0, items: ['- [ ] 乙'] });
    const firstText = readFile(first);
    const secondText = readFile(second);

    const loaded = await tool.execute({ action: 'load', doc: first, workspace: root });
    assert.match(loaded.text, /已加载：/);

    const replaced = await tool.execute({ action: 'load', doc: second, workspace: root });
    assert.match(replaced.text, /已加载：/);
    assert.match(replaced.text, /上一份计划已备份：/);
    assert.equal(readFile(planOf(root)), secondText, '新内容写进 plan.md');

    const names = backups(root);
    assert.equal(names.length, 1, '旧计划要进 archive/');
    const backupPath = path.join(archiveOf(root), names[0]);
    assert.ok(replaced.text.includes(backupPath), '返回里要带备份路径');
    assert.equal(readFile(backupPath), firstText, '备份是旧计划原文');
    assert.equal(readFile(first), firstText, '源文件不动');
    assert.equal(readFile(second), secondText, '源文件不动');
  });
});

test('load：不给 workspace 就落在文档所在工作区的根', async () => {
  await withTool(async ({ tool, workspace }) => {
    const source = makeDoc(workspace.dir, 'source.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const result = await tool.execute({ action: 'load', doc: source });
    assert.match(result.text, /已加载：/);
    assert.ok(result.text.includes(planOf(workspace.dir)), '缺省工作区是文档所在目录');
    assert.equal(readFile(planOf(workspace.dir)), readFile(source));
  });
});

test('load：文档不合法就拒绝，逐条给问题，计划位一个字节都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const root = path.join(workspace.dir, 'target');
    const good = makeDoc(workspace.dir, 'good.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    await tool.execute({ action: 'load', doc: good, workspace: root });
    const planBefore = fileFootprint(planOf(root));
    const archiveBefore = backups(root).length;

    const plain = writeDoc(workspace.dir, 'plain.md', '# 随便一份文档\n\n没有状态块，也没分小节。\n');
    const result = await tool.execute({ action: 'load', doc: plain, workspace: root });
    assert.match(result.text, /没加载：check 没过/);
    assert.match(result.text, /- /, '要逐条列出问题');
    assert.match(result.text, /下一步：/);

    assert.deepEqual(fileFootprint(planOf(root)), planBefore, '计划位一个字节都不动');
    assert.equal(backups(root).length, archiveBefore, '不许因为拒绝而多出备份');
  });
});

test('load：源就是计划本身时回「已经是这份计划」，一个字节都不写', async () => {
  await withTool(async ({ tool, workspace }) => {
    const root = path.join(workspace.dir, 'target');
    const source = makeDoc(workspace.dir, 'source.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    await tool.execute({ action: 'load', doc: source, workspace: root });
    const before = fileFootprint(planOf(root));

    const againDoc = await tool.execute({ action: 'load', doc: planOf(root), workspace: root });
    assert.match(againDoc.text, /已经是这份计划/);
    assert.deepEqual(fileFootprint(planOf(root)), before, '同一份文档不重写、不动 mtime');
    assert.equal(backups(root).length, 0, '不该为同一份文档留备份');
  });
});

test('load：没给路径 / 路径不存在时说清楚，不抛异常', async () => {
  await withTool(async ({ tool, workspace }) => {
    const missing = await tool.execute({ action: 'load', doc: workspace.path('nope.md') });
    assert.match(missing.text, /这个路径下没有文件/);
    const empty = await tool.execute({ action: 'load', doc: '' });
    assert.match(empty.text, /没给文档路径|这个路径下没有文件/);
  });
});
