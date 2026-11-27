// 跳过等待验收（任务 4.1）：清字段、轮次记录留一行、正文其他字节不变、事后照常收尾。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseDocument, blockRange } from '../lib/core/doc.mjs';
import { makeDoc, makeRunner, saveConfig, stampState, tempDir } from './runner-helpers.mjs';

const NODE = `"${process.execPath}"`;
const TEMPLATES = { open: '推进 {{doc}}', close: '收尾 {{doc}}', settleSeconds: 0 };
const WAIT = 'node tools/wait-pipeline.mjs';

function setup() {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', {
    state: 'ready',
    round: 1,
    items: ['- [x] 一', '- [ ] 二'],
  });
  saveConfig(workspace.configDir, docPath, TEMPLATES);
  const built = makeRunner({ configDir: workspace.configDir });
  return { workspace, docPath, runner: built.runner, calls: built.calls };
}

function arm(docPath, command = WAIT) {
  stampState(docPath, (model) => {
    model.state = 'worked';
    model.session = 'session-1';
    model.extras = { ...model.extras, wait: command };
  });
}

/** 去掉状态块之后的正文：用来断言「除状态块与新增的那一行外，一个字节都没动」。 */
function bodyText(text) {
  const doc = parseDocument(text);
  const range = blockRange(doc);
  return text.slice(0, range.start) + text.slice(range.end);
}

test('跳过等待：清掉 wait、轮次记录留一行、正文其他字节不变，之后照常收尾', async () => {
  const ctx = setup();
  try {
    arm(ctx.docPath);
    const before = fs.readFileSync(ctx.docPath, 'utf8');
    const result = await ctx.runner.skipWait(ctx.docPath);
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /已跳过等待/);

    const after = fs.readFileSync(ctx.docPath, 'utf8');
    const doc = parseDocument(after);
    assert.equal(doc.block.state, 'worked', '跳过不是停住：状态还是 worked');
    assert.equal(doc.block.extras.wait, undefined, 'wait 必须被清掉');
    assert.match(after, /人跳过等待：node tools\/wait-pipeline\.mjs/);

    // 除状态块与新增的那一行外，正文逐行不变。
    const beforeLines = bodyText(before).split('\n');
    const afterLines = bodyText(after).split('\n');
    assert.equal(afterLines.length, beforeLines.length + 1, '只多一行轮次记录');
    const added = afterLines.findIndex((line, index) => line !== beforeLines[index]);
    assert.ok(added >= 0, '要能定位新增的那一行');
    assert.match(afterLines[added], /人跳过等待/);
    assert.deepEqual(
      afterLines.filter((_, index) => index !== added),
      beforeLines,
      '其余字节逐行不变',
    );

    // 面板上这一块没了：不再有等待条件。
    const snap = ctx.runner.snapshot(ctx.docPath);
    assert.equal(snap.wait.configured, false);
    assert.equal(snap.state, 'worked');

    // 静默窗过后照常收尾：先发收尾句，下一拍走收尾事务。
    assert.equal((await ctx.runner.tickOne(ctx.docPath)).action, 'closing');
    assert.ok(ctx.calls.prompt.some((call) => String(call.content[0].text).includes('收尾')));
    const closed = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(closed.action, 'ready', JSON.stringify(closed));
    assert.equal(parseDocument(fs.readFileSync(ctx.docPath, 'utf8')).block.extras.wait, undefined);
  } finally {
    ctx.workspace.cleanup();
  }
});

test('不是 worked / 没有 wait：只回说明，一个字节都不写', async () => {
  const ctx = setup();
  try {
    // ready：没有正在进行的等待。
    let before = fs.readFileSync(ctx.docPath, 'utf8');
    let result = await ctx.runner.skipWait(ctx.docPath);
    assert.equal(result.ok, false);
    assert.match(result.text, /一个字节都没动/);
    assert.equal(fs.readFileSync(ctx.docPath, 'utf8'), before);

    // worked 但没声明 wait。
    arm(ctx.docPath, '');
    before = fs.readFileSync(ctx.docPath, 'utf8');
    result = await ctx.runner.skipWait(ctx.docPath);
    assert.equal(result.ok, false);
    assert.match(result.text, /没有声明 wait/);
    assert.equal(fs.readFileSync(ctx.docPath, 'utf8'), before);
  } finally {
    ctx.workspace.cleanup();
  }
});

test('跳过之后探针不再跑：这条命令一次都没被执行', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 1 });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const runner = makeRunner({ configDir: workspace.configDir }).runner;
    const script = `const fs=require('fs');fs.appendFileSync('wait-count.txt','x');process.exit(1);`;
    arm(docPath, `${NODE} -e "${script}"`);

    const result = await runner.skipWait(docPath);
    assert.equal(result.ok, true, result.text);

    // 注意：跳过是一步就完成的，探针根本没机会跑 —— 所以这里计数文件不存在。
    assert.equal(fs.existsSync(path.join(workspace.dir, 'wait-count.txt')), false);
    await runner.tickOne(docPath);
    assert.equal(fs.existsSync(path.join(workspace.dir, 'wait-count.txt')), false);
  } finally {
    workspace.cleanup();
  }
});

test('文档没有状态块：回说明，不写盘', async () => {
  const workspace = tempDir();
  try {
    const docPath = path.join(workspace.dir, 'plain.md');
    fs.writeFileSync(docPath, '# 没有状态块\n\n## 清单\n\n- [ ] 一\n', 'utf8');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const runner = makeRunner({ configDir: workspace.configDir }).runner;
    const before = fs.readFileSync(docPath, 'utf8');
    const result = await runner.skipWait(docPath);
    assert.equal(result.ok, false);
    assert.match(result.text, /没有状态块/);
    assert.equal(fs.readFileSync(docPath, 'utf8'), before);
  } finally {
    workspace.cleanup();
  }
});
