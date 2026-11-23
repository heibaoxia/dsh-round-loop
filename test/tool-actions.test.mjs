// 5.3 验收：stop / resume / tell / peek，含两条拒绝路径。

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';
import { fakeHost, inspect, makeDoc, saveConfig, stampState, tempDir, writeDoc } from './runner-helpers.mjs';
import { fileFootprint, readFile } from './helpers.mjs';

async function withTool(run) {
  const workspace = tempDir();
  const host = fakeHost();
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  try {
    await run({ tool: host.toolDefs[0], workspace, host });
  } finally {
    dispose();
    workspace.cleanup();
  }
}

function runningDoc(workspace, { session = 'session-live', round = 2 } = {}) {
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round, items: ['- [ ] 一', '- [ ] 二'] });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = round;
    model.owner = 'test-host';
    model.session = session;
  });
  return docPath;
}

test('stop：写 blocked(human-stop)，不删会话', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'stop', doc: docPath });
    assert.match(result.text, /停了/);
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-stop');
    assert.equal(after.block.session, 'session-live');
  });
});

test('resume：只从 blocked 生效；对 running 调要拒绝', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const refused = await tool.execute({ action: 'resume', doc: docPath });
    assert.match(refused.text, /现在就在跑/);
    assert.equal(inspect(docPath).state, 'running');

    await tool.execute({ action: 'stop', doc: docPath });
    const resumed = await tool.execute({ action: 'resume', doc: docPath });
    assert.match(resumed.text, /恢复了/);
    const after = inspect(docPath);
    assert.equal(after.state, 'ready');
    assert.equal(after.block.reason, null);
  });
});

test('tell：session 为空时说清楚，不新开会话顶替', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 3, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'tell', doc: docPath, text: '顺带看一眼 lint' });
    assert.match(result.text, /这一轮已经结束了/);
    assert.equal(host.calls.create.length, 0);
    assert.equal(host.calls.prompt.length, 0);
  });
});

test('tell：有 session 时只发给那个会话', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'tell', doc: docPath, text: '顺带看一眼 lint' });
    assert.match(result.text, /送到了/);
    assert.equal(host.calls.prompt.length, 1);
    assert.equal(host.calls.prompt[0].sessionId, 'session-live');
    assert.equal(host.calls.prompt[0].content[0].text, '顺带看一眼 lint');
  });
});

test('peek：只读，不发任何消息', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'peek', doc: docPath });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /清单 0\/2/);
    assert.equal(host.calls.prompt.length, 0);
    assert.equal(host.calls.create.length, 0);
  });
});

test('status：说清第几轮、状态、清单、卡住原因', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    await tool.execute({ action: 'stop', doc: docPath });
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /人叫停/);
    assert.match(result.text, /清单 0\/2/);
    assert.match(result.text, /下一步/);
  });
});

// ---------- format（本次 change 新增） ----------

test('format：Agent 给的清单直接落盘，状态 blocked，返回条数与 check 结果', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有任何勾选项。\n');
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      items: [
        { text: '建 package.json', checked: true },
        { text: '实现 adopt', checked: false },
        { text: '写 README', checked: false },
      ],
    });
    assert.match(result.text, /已洗/);
    assert.match(result.text, /收到清单 3 条，其中 1 条已勾/);
    assert.match(result.text, /check：通过/);
    assert.match(result.text, /状态写成 blocked/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.total, 3);
    assert.equal(after.done, 1);
  });
});

test('format：dryRun 只预演，文档字节与 mtime 都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文。\n');
    const before = fileFootprint(docPath);
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      dryRun: true,
      items: [{ text: '一', checked: false }],
    });
    assert.match(result.text, /预演/);
    assert.match(result.text, /dryRun：文档字节与 mtime 都没动/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('format：缺清单时返回规则要点，不抛异常、不写盘', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'format', doc: docPath });
    assert.equal(typeof result.text, 'string');
    assert.match(result.text, /需要一份清单/);
    assert.match(result.text, /清单由你给/);
    assert.match(result.text, /勾选要有证据/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('format：文档已有清单时，调用方给的被忽略并说清条数', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'blocked',
      round: 1,
      items: ['- [x] 甲', '- [ ] 乙', '- [ ] 丙', '- [ ] 丁', '- [ ] 戊'],
    });
    const original = readFile(docPath);
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      items: Array.from({ length: 9 }, (_, index) => ({ text: `调用方 ${index + 1}`, checked: false })),
    });
    assert.match(result.text, /调用方给的 9 条被忽略/);
    assert.equal(readFile(docPath), original, '原有清单一个字节都不改');
  });
});

test('format：running 时拒绝，文档与轮次都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'format', doc: docPath, items: [{ text: '一', checked: false }] });
    assert.match(result.text, /没洗/);
    assert.match(result.text, /状态 running/);
    assert.equal(inspect(docPath).state, 'running');
    assert.deepEqual(fileFootprint(docPath), before);
  });
});
