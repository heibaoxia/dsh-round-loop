// 7.1 验收：两个假 Host 同一拍对同一份 ready 文档推进，只有一个成功，
// 另一个只读并给出「正在别处跑」的提示。

import test from 'node:test';
import assert from 'node:assert/strict';

import { makeDoc, makeRunner, saveConfig, inspect, stampState, tempDir } from './runner-helpers.mjs';

test('两个 Host 同时看到 ready：只有一个建会话', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const a = makeRunner({ configDir: workspace.configDir, hostId: 'host-a' });
    const b = makeRunner({ configDir: workspace.configDir, hostId: 'host-b' });

    const results = await Promise.all([a.runner.tickOne(docPath), b.runner.tickOne(docPath)]);
    const opened = results.filter((entry) => entry.action === 'opened');
    const lost = results.filter((entry) => entry.action === 'cas-lost');
    assert.equal(opened.length, 1, JSON.stringify(results));
    assert.equal(lost.length, 1, JSON.stringify(results));
    assert.equal(a.calls.create.length + b.calls.create.length, 1, '只许建一个会话');

    const after = inspect(docPath);
    assert.equal(after.state, 'running');
    assert.ok(['host-a', 'host-b'].includes(after.block.owner));
    assert.equal(after.block.session, 'session-1');
  } finally {
    workspace.cleanup();
  }
});

test('别的 Host 正在跑：只读，并说清「正在别处跑」', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round: 1, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 1;
      model.owner = 'host-other:999';
      model.session = 'session-other';
    });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const { runner, calls } = makeRunner({ configDir: workspace.configDir, hostId: 'host-me' });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait');
    assert.equal(calls.create.length, 0, '别人在跑就不许再建会话');
    assert.equal(calls.prompt.length, 0);

    const snapshot = runner.snapshot(docPath);
    assert.equal(snapshot.foreign, true);
    assert.match(snapshot.foreignNote, /正在别处跑/);
    assert.match(snapshot.foreignNote, /host-other:999/);
    // 别的 Host 写的东西一个字节都没被改。
    assert.equal(inspect(docPath).block.owner, 'host-other:999');
  } finally {
    workspace.cleanup();
  }
});

test('自己正在跑：不显示「别处跑」', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round: 1, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 1;
      model.owner = 'host-me';
      model.session = 'session-me';
    });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir, hostId: 'host-me' });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait');
    assert.equal(calls.create.length, 0);
    assert.equal(runner.snapshot(docPath).foreign, false);
  } finally {
    workspace.cleanup();
  }
});
