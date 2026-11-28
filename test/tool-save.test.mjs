// 1.1 验收：save 写配置不改状态；四条拒绝路径都要留下「配置文件没动」的证据。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { apply } from '../lib/index.js';
import { configFile, fakeHost, inspect, loadConfig, makeDoc, saveConfig, stampState, tempDir, writeDoc } from './runner-helpers.mjs';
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

function blockedDoc(workspace) {
  return makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一', '- [ ] 二'] });
}

function runningDoc(workspace) {
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = 2;
    model.owner = 'test-host';
    model.session = 'session-live';
  });
  return docPath;
}

test('save：写配置不改状态、不改文档字节', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = blockedDoc(workspace);
    const before = fileFootprint(docPath);
    const result = await tool.execute({
      action: 'save',
      doc: docPath,
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '把结果写回 {{doc}}',
      granularity: '一次一项',
      maxRounds: 5,
      waitTimeoutMinutes: 30,
      preset: 'preset-a',
      provider: 'deepseek',
      model: 'deepseek-chat',
      effort: 'high',
    });
    assert.match(result.text, /已保存/);
    assert.match(result.text, /开场句：推进 \{\{doc\}\} 第 \{\{round\}\} 轮/);
    assert.match(result.text, /收尾句：把结果写回 \{\{doc\}\}/);

    // 文档一个字节都没动，状态也没变。
    assert.equal(inspect(docPath).state, 'blocked');
    assert.deepEqual(fileFootprint(docPath), before);

    const config = loadConfig(workspace.configDir, docPath).config;
    assert.equal(config.open, '推进 {{doc}} 第 {{round}} 轮');
    assert.equal(config.close, '把结果写回 {{doc}}');
    assert.equal(config.granularity, '一次一项');
    assert.equal(config.maxRounds, 5);
    assert.equal(config.waitTimeoutMinutes, 30);
    assert.equal(config.preset, 'preset-a');
    assert.equal(config.provider, 'deepseek');
    assert.equal(config.model, 'deepseek-chat');
    assert.equal(config.effort, 'high');
    assert.equal(config.gate, '', 'save 不能配终验命令');
  });
});

test('save：两句模板缺一句就拒绝，配置文件一个字节都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = blockedDoc(workspace);
    const file = configFile(workspace.configDir, docPath);

    // 还没有配置文件：拒绝之后也不许凭空建一份。
    const refused = await tool.execute({ action: 'save', doc: docPath, open: '推进 {{doc}}' });
    assert.match(refused.text, /没保存/);
    assert.match(refused.text, /缺收尾句模板/);
    assert.equal(fs.existsSync(file), false, '拒绝时不许写配置文件');

    // 已有配置文件：拒绝之后内容原样。
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', maxRounds: 7 });
    const before = readFile(file);
    const blank = await tool.execute({ action: 'save', doc: docPath, open: '   ' });
    assert.match(blank.text, /缺开场句模板/);
    assert.equal(readFile(file), before);
  });
});

test('save：正在跑时拒绝，配置文件与文档都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', maxRounds: 5 });
    const file = configFile(workspace.configDir, docPath);
    const beforeConfig = readFile(file);
    const beforeDoc = fileFootprint(docPath);

    const result = await tool.execute({ action: 'save', doc: docPath, maxRounds: 9 });
    assert.match(result.text, /没保存/);
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /先 stop/);
    assert.equal(readFile(file), beforeConfig);
    assert.deepEqual(fileFootprint(docPath), beforeDoc);
  });
});

test('save 传 schedule 被忽略，并说明只能由人在面板里配', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = blockedDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const before = loadConfig(workspace.configDir, docPath);
    const result = await tool.execute({
      action: 'save',
      doc: docPath,
      schedule: { enabled: false },
    });
    assert.match(result.text, /已保存/);
    assert.match(result.text, /工作时间表（schedule）只能由人在面板里配置/);
    const after = loadConfig(workspace.configDir, docPath);
    assert.equal(after.config.open, before.config.open);
    assert.equal('schedule' in after.config, false, '计划配置里没有时间表这个字段');
  });
});

test('save：文档不合法就拒绝（没有状态块 / check 没过）', async () => {
  await withTool(async ({ tool, workspace }) => {
    const plain = writeDoc(workspace.dir, 'plain.md', '# 计划\n\n没有状态块。\n');
    const plainBefore = fileFootprint(plain);
    const noBlock = await tool.execute({ action: 'save', doc: plain, open: '推进', close: '收尾' });
    assert.match(noBlock.text, /还没有状态块/);
    assert.equal(fs.existsSync(configFile(workspace.configDir, plain)), false);
    assert.deepEqual(fileFootprint(plain), plainBefore);

    // done 但清单还有未勾项：格式没问题，证据不成立（check 退出码 2）。
    const bad = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 1, items: ['- [ ] 一'] });
    const badBefore = fileFootprint(bad);
    const failed = await tool.execute({ action: 'save', doc: bad, open: '推进', close: '收尾' });
    assert.match(failed.text, /check 没过/);
    assert.match(failed.text, /退出码 2/);
    assert.equal(fs.existsSync(configFile(workspace.configDir, bad)), false);
    assert.deepEqual(fileFootprint(bad), badBefore);
  });
});
