// 1.1–1.5 验收：一个工作区一个插件目录、一份计划。
//
// 五条要覆盖的规矩：
//   ① 落点固定 <工作区>/round-loop/plan.md；只认这一份，别的 md 不算计划；
//   ② 覆盖前先把旧的一份改名进 archive/，改名成功才写新的；
//   ③ 备份失败就什么都不写，plan.md 一个字节都不动；
//   ④ plan.json 记来源与时间，缺了也照样读得出计划；
//   ⑤ 写后回读自检，不过就报「读不了」并给出最近一份备份的路径。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { latestBackup, planPaths, readPlan, workspaceRootOf, writePlan } from '../lib/plan-store.mjs';
import { taskDoc } from './helpers.mjs';
import { tempDir } from './runner-helpers.mjs';

const PLAN_TEXT = taskDoc({ state: 'ready', round: 0, items: ['- [x] 一', '- [ ] 二'] });
const OTHER_TEXT = taskDoc({ state: 'ready', round: 0, items: ['- [ ] 三'] });
const SOURCE_A = path.join('F:', 'docs', 'plan-v1.md');
const SOURCE_B = path.join('F:', 'docs', 'plan-v2.md');

function withWorkspace(run) {
  const workspace = tempDir('round-loop-store-');
  try {
    return run(workspace);
  } finally {
    workspace.cleanup();
  }
}

test('固定路径：<工作区>/round-loop/plan.md、archive/、plan.json', () => {
  withWorkspace((workspace) => {
    const paths = planPaths(workspace.dir);
    assert.equal(paths.workspace, path.resolve(workspace.dir));
    assert.equal(paths.plan, path.join(workspace.dir, 'round-loop', 'plan.md'));
    assert.equal(paths.archive, path.join(workspace.dir, 'round-loop', 'archive'));
    assert.equal(paths.meta, path.join(workspace.dir, 'round-loop', 'plan.json'));
  });
});

test('会话工作区：计划回工作区根，别的文档回自己的目录', () => {
  withWorkspace((workspace) => {
    const plan = planPaths(workspace.dir);
    assert.equal(workspaceRootOf(plan.plan), path.resolve(workspace.dir), '新会话开在工作区里，不是 round-loop/ 里');
    assert.equal(workspaceRootOf(path.join(workspace.dir, 'docs', 'x.md')), path.join(workspace.dir, 'docs'));
  });
});

test('只认 plan.md：round-loop 里只有别的 md 时报告「没有计划」，不去别处找', () => {
  withWorkspace((workspace) => {
    const dir = path.join(workspace.dir, 'round-loop');
    fs.mkdirSync(path.join(dir, 'archive'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'notes.md'), '# 笔记\n\n不是计划。\n', 'utf8');

    const read = readPlan(workspace.dir);
    assert.equal(read.ok, false);
    assert.equal(read.exists, false);
    assert.equal(read.reason, 'missing');
    assert.match(read.message, /没有计划/);
    assert.equal(fs.existsSync(path.join(dir, 'plan.md')), false, '没有自己造一份 plan.md');
    assert.equal(fs.existsSync(path.join(workspace.dir, 'plan.md')), false, '也没有在根目录造');
  });
});

test('写入：落在 round-loop/plan.md，plan.json 记来源与时间，读回来是同一份', () => {
  withWorkspace((workspace) => {
    const at = new Date('2026-11-26T03:00:00.000Z');
    const result = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A, now: at });
    assert.equal(result.ok, true);
    assert.equal(result.written, true);
    assert.equal(result.plan, path.join(workspace.dir, 'round-loop', 'plan.md'));
    assert.equal(result.archived, '', '第一份没有旧的要归档');
    assert.equal(fs.readFileSync(result.plan, 'utf8'), PLAN_TEXT);

    const meta = JSON.parse(fs.readFileSync(result.meta, 'utf8'));
    assert.equal(meta.source, SOURCE_A);
    assert.equal(meta.formattedAt, at.toISOString());

    const read = readPlan(workspace.dir);
    assert.equal(read.ok, true);
    assert.equal(read.exists, true);
    assert.equal(read.content, PLAN_TEXT);
    assert.equal(read.source, SOURCE_A);
    assert.equal(read.formattedAt, at.toISOString());
    assert.equal(read.doc.block.state, 'ready');
    assert.equal(read.check.ok, true);
    assert.equal(read.backup, '');
  });
});

test('覆盖前归档：旧 plan.md 原样进 archive/，新的写进 plan.md', () => {
  withWorkspace((workspace) => {
    const first = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A, now: new Date('2026-11-26T03:00:00.000Z') });
    assert.equal(first.ok, true);

    const second = writePlan(workspace.dir, OTHER_TEXT, { source: SOURCE_B, now: new Date('2026-11-26T03:01:00.000Z') });
    assert.equal(second.ok, true);
    assert.match(second.archived, /round-loop[\\/]archive[\\/].*-plan\.md$/);
    assert.equal(fs.readFileSync(second.archived, 'utf8'), PLAN_TEXT, '备份内容等于替换前的 plan.md');
    assert.equal(fs.readFileSync(second.plan, 'utf8'), OTHER_TEXT, '新的写进 plan.md');
    assert.equal(latestBackup(path.join(workspace.dir, 'round-loop', 'archive')), second.archived);
    assert.equal(fs.existsSync(first.plan), true, 'plan.md 还在，只是一份新的');

    const read = readPlan(workspace.dir);
    assert.equal(read.source, SOURCE_B, '来源跟着更新');
    assert.equal(read.formattedAt, '2026-11-26T03:01:00.000Z');
    assert.equal(read.backup, second.archived);
  });
});

test('同一毫秒连续替换：备份名撞不上，两份旧的都在', () => {
  withWorkspace((workspace) => {
    const at = new Date('2026-11-26T03:00:00.000Z');
    writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A, now: at });
    const second = writePlan(workspace.dir, OTHER_TEXT, { source: SOURCE_B, now: at });
    const third = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A, now: at });
    assert.equal(second.ok, true);
    assert.equal(third.ok, true);
    assert.notEqual(second.archived, third.archived);

    const names = fs.readdirSync(path.join(workspace.dir, 'round-loop', 'archive')).sort();
    assert.equal(names.length, 2);
    assert.equal(fs.readFileSync(third.archived, 'utf8'), OTHER_TEXT, '最近一份备份是刚刚替换掉的那份');
  });
});

test('备份失败：plan.md 一个字节都不动，返回失败原因', () => {
  withWorkspace((workspace) => {
    writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A });
    const planFile = path.join(workspace.dir, 'round-loop', 'plan.md');
    const before = fs.readFileSync(planFile);

    // archive 的位置被一个同名文件占住：归档目录建不出来，等于「备份不了」。
    const archivePath = path.join(workspace.dir, 'round-loop', 'archive');
    fs.rmSync(archivePath, { recursive: true, force: true });
    fs.writeFileSync(archivePath, '这不是目录', 'utf8');

    const result = writePlan(workspace.dir, OTHER_TEXT, { source: SOURCE_B });
    assert.equal(result.ok, false);
    assert.equal(result.written, false);
    assert.equal(result.reason, 'archive-failed');
    assert.ok(result.error, '要说清失败原因');
    assert.match(result.message, /一个字节都没动/);
    assert.equal(fs.readFileSync(planFile).equals(before), true, 'plan.md 字节不变');
    assert.equal(fs.readFileSync(planFile, 'utf8'), PLAN_TEXT);
  });
});

test('plan.json 缺失：照常读出计划，只是不显示来源', () => {
  withWorkspace((workspace) => {
    const written = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A });
    fs.rmSync(written.meta);

    const read = readPlan(workspace.dir);
    assert.equal(read.ok, true);
    assert.equal(read.exists, true);
    assert.equal(read.content, PLAN_TEXT);
    assert.equal(read.source, '');
    assert.equal(read.formattedAt, '');
    assert.equal(read.metaError, '');
  });
});

test('plan.json 坏掉：不影响读计划，只报来源读不到', () => {
  withWorkspace((workspace) => {
    const written = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A });
    fs.writeFileSync(written.meta, '{ 不是 JSON', 'utf8');

    const read = readPlan(workspace.dir);
    assert.equal(read.ok, true);
    assert.equal(read.source, '');
    assert.match(read.metaError, /JSON/);
  });
});

test('写后自检不过：报「读不了」，不把它当可用，带最近一份备份的路径', () => {
  withWorkspace((workspace) => {
    const first = writePlan(workspace.dir, PLAN_TEXT, { source: SOURCE_A });
    assert.equal(first.ok, true);

    const bad = '# 计划\n\n没有状态块，也没有小节。\n';
    const result = writePlan(workspace.dir, bad, { source: SOURCE_B });
    assert.equal(result.ok, false);
    assert.equal(result.written, true, '内容确实写进去了');
    assert.equal(result.reason, 'unreadable');
    assert.equal(result.check.ok, false);
    assert.equal(result.backup, result.archived, '给出的就是刚刚归档的上一份');
    assert.notEqual(result.backup, '');
    assert.equal(fs.readFileSync(result.backup, 'utf8'), PLAN_TEXT);
    assert.match(result.message, /读不了/);
    assert.equal(fs.readFileSync(result.plan, 'utf8'), bad);

    const read = readPlan(workspace.dir);
    assert.equal(read.ok, false);
    assert.equal(read.exists, true);
    assert.equal(read.reason, 'unreadable');
    assert.equal(read.backup, result.backup);
    assert.match(read.message, /读不了/);
  });
});
