// 4.3 验收：四条停止条件各一个用例，写 blocked 且原因文本不同。

import test from 'node:test';
import assert from 'node:assert/strict';

import { reasonText } from '../lib/core/reasons.mjs';
import { makeDoc, makeRunner, saveConfig, inspect, setMtime, stampState, tempDir } from './runner-helpers.mjs';
import { readText } from '../lib/fsutil.mjs';

const TEMPLATES = { open: '推进 {{doc}} 第 {{round}} 轮', close: '收尾 {{doc}}', settleSeconds: 0 };

function runningDoc(dir) {
  const docPath = makeDoc(dir, 'running.md', { state: 'running', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = 2;
    model.owner = 'test-host';
    model.session = 'session-live';
    model.baseline = '0000000000000000';
  });
  return docPath;
}

test('人停：blocked(human-stop)，会话与轮次记录都留着', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.stop(docPath);
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /人叫停/);
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-stop');
    assert.equal(after.block.session, 'session-live', '会话不许删');
    assert.match(readText(docPath), /卡住（人叫停）/);
  } finally {
    workspace.cleanup();
  }
});

test('轮数上限：blocked(max-rounds)，不自动加轮', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 20, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { ...TEMPLATES, maxRounds: 20 });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(calls.create.length, 0, '到上限不该再开对话');
    const after = inspect(docPath);
    assert.equal(after.block.reason, 'max-rounds');
    assert.equal(after.block.round, 20, '不许悄悄加轮');
  } finally {
    workspace.cleanup();
  }
});

test('连续两轮空转：blocked(idle-rounds)', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 4, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'ready';
      model.round = 4;
      model.extras.idle = '2';
      model.extras.prevDone = '1';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked');
    assert.equal(inspect(docPath).block.reason, 'idle-rounds');
  } finally {
    workspace.cleanup();
  }
});

test('单轮超时：blocked(round-timeout)', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    setMtime(docPath, Date.now() - 7 * 60 * 60 * 1000);
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(inspect(docPath).block.reason, 'round-timeout');
  } finally {
    workspace.cleanup();
  }
});

test('四条原因文本互不相同', () => {
  const texts = ['human-stop', 'max-rounds', 'idle-rounds', 'round-timeout'].map(reasonText);
  assert.equal(new Set(texts).size, 4, texts.join(' / '));
  for (const text of texts) assert.ok(text.length > 0);
});
