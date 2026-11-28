// 5.2 验收：start 的四条前置校验 + 幂等，五个用例。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { apply } from '../lib/index.js';
import { fakeHost, inspect, makeDoc, saveConfig, stampState, tempDir, configFile } from './runner-helpers.mjs';

async function withTool(run) {
  const workspace = tempDir();
  const host = fakeHost();
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  try {
    const tool = host.toolDefs[0];
    await run({ tool, workspace, host });
  } finally {
    dispose();
    workspace.cleanup();
  }
}

test('没 adopt：拒绝，且文档一个字节不变', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = workspace.path('plain.md');
    fs.writeFileSync(docPath, '# 随便一份文档\n\n没有状态块。\n', 'utf8');
    const before = fs.readFileSync(docPath);
    const result = await tool.execute({ action: 'start', doc: docPath });
    assert.match(result.text, /还没有状态块/);
    assert.match(result.text, /round-loop adopt/);
    assert.equal(fs.readFileSync(docPath).equals(before), true);
  });
});

test('check 不过：拒绝，并说明差哪一条', async () => {
  await withTool(async ({ tool, workspace }) => {
    // done 但清单还有未勾项：格式没问题，证据不成立（check 退出码 2）。
    const docPath = makeDoc(workspace.dir, 'mismatch.md', { state: 'done', round: 1, items: ['- [ ] 一'] });
    const result = await tool.execute({ action: 'start', doc: docPath, open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    assert.match(result.text, /check 没过/);
    assert.equal(inspect(docPath).state, 'done', '拒绝时不许改状态');
  });
});

test('没模板：拒绝，说明缺的是开场句', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const result = await tool.execute({ action: 'start', doc: docPath });
    assert.match(result.text, /缺开场句模板/);
    assert.equal(inspect(docPath).state, 'blocked');
  });
});

test('已经在跑：返回当前轮号与状态，不再建会话', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round: 2, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 2;
      model.session = 'session-live';
    });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'start', doc: docPath });
    assert.match(result.text, /已经在跑/);
    assert.match(result.text, /第 3 轮/);
    assert.equal(host.calls.create.length, 0);
  });
});

test('正常开跑：配置落到 ~/.dsh/round-loop 形态的目录，文档回到 ready', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一', '- [ ] 二'] });
    const result = await tool.execute({
      action: 'start',
      doc: docPath,
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '收尾 {{doc}}',
      granularity: '一次一项',
      gate: 'exit 0',
      maxRounds: 5,
    });
    assert.match(result.text, /已挂上/);
    const after = inspect(docPath);
    assert.equal(after.state, 'ready');
    assert.equal(after.block.reason, null, '开跑要把旧理由清掉');

    const file = configFile(workspace.configDir, docPath);
    assert.ok(fs.existsSync(file), '配置文件要写出来');
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(config.open, '推进 {{doc}} 第 {{round}} 轮');
    assert.equal(config.gate, '', 'Agent 不能通过 start 设置终验命令');
    assert.equal(config.maxRounds, 5);
    assert.equal(config.doc, docPath);
  });
});

test('start 传 gate 不能覆盖人已配置的终验命令', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      gate: 'node --version',
    });
    const result = await tool.execute({
      action: 'start',
      doc: docPath,
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      gate: 'exit 0',
    });
    assert.match(result.text, /已挂上/);
    const config = JSON.parse(fs.readFileSync(configFile(workspace.configDir, docPath), 'utf8'));
    assert.equal(config.gate, 'node --version', '人配置的终验命令必须原样保留');
  });
});

test('start 传 schedule 被忽略，并说明只能由人在面板里配', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({
      action: 'start',
      doc: docPath,
      schedule: { enabled: true, workday: ['00:00-24:00'], weekend: [], holiday: [], holidayDates: [] },
    });
    assert.match(result.text, /已挂上/);
    assert.match(result.text, /工作时间表（schedule）只能由人在面板里配置/);
    assert.match(result.text, /被忽略/);
    const settingsFile = path.join(workspace.configDir, 'settings.json');
    assert.equal(fs.existsSync(settingsFile), false, '工具动作不许写工作时间表');
  });
});

test('没模板：拒绝时配置文件一个字节都不写（不留半份配置）', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const file = configFile(workspace.configDir, docPath);

    // 还没有配置文件：被拒绝之后也不许凭空建一份。
    const first = await tool.execute({ action: 'start', doc: docPath, close: '收尾 {{doc}}' });
    assert.match(first.text, /缺开场句模板/);
    assert.equal(fs.existsSync(file), false, '拒绝时不许写配置文件');
    assert.equal(inspect(docPath).state, 'blocked');

    // 已有配置文件：被拒绝之后内容原样。
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}' });
    const before = fs.readFileSync(file, 'utf8');
    const second = await tool.execute({ action: 'start', doc: docPath });
    assert.match(second.text, /缺收尾句模板/);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.equal(inspect(docPath).state, 'blocked');
  });
});

