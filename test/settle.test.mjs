// 3.2 验收：三个用例 —— 一直有回合 / 回合结束后文档还在变 / 两者都沉默。

import test from 'node:test';
import assert from 'node:assert/strict';

import { idleMsOf, isQuiet, quietSince } from '../lib/core/settle.mjs';
import { createRunner } from '../lib/runner.mjs';
import { fakeController, fakeSession, inspect, makeDoc, saveConfig, stampState, tempDir, setMtime } from './runner-helpers.mjs';

test('纯函数：两个输入取晚的那个', () => {
  assert.equal(quietSince(100, 300), 300);
  assert.equal(quietSince(300, 100), 300);
  assert.equal(idleMsOf({ mtimeMs: 1000, lastEventAt: 0, nowMs: 11_000 }), 10_000);
  assert.equal(idleMsOf({ mtimeMs: 1000, lastEventAt: 9000, nowMs: 11_000 }), 2000);
  assert.equal(isQuiet({ mtimeMs: 0, lastEventAt: 0, nowMs: 60_000, settleSeconds: 60 }), true);
  assert.equal(isQuiet({ mtimeMs: 30_000, lastEventAt: 0, nowMs: 60_000, settleSeconds: 60 }), false);
});

function scenario() {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'worked', round: 1, items: ['- [x] 一', '- [ ] 二'] });
  stampState(docPath, (model) => {
    model.state = 'worked';
    model.round = 1;
    model.session = 'session-live';
    model.baseline = '0000000000000000';
  });
  saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', settleSeconds: 60 });
  return { workspace, docPath };
}

test('一直有回合：不发收尾句', async () => {
  const { workspace, docPath } = scenario();
  try {
    let now = Date.now();
    const session = fakeSession(0);
    const bundle = fakeController();
    const runner = createRunner({
      hostId: 'test-host',
      configDir: workspace.configDir,
      getController: () => bundle.controller,
      getSession: () => session,
      now: () => now,
      clock: () => new Date(now),
    });

    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    session.bump();
    now += 70_000;
    // 会话又冒了一个回合：虽然已经过了静默窗，也要重算。
    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    assert.equal(bundle.calls.prompt.length, 0);
    assert.equal(inspect(docPath).state, 'worked');
  } finally {
    workspace.cleanup();
  }
});

test('回合结束了、但文档还在变：不发收尾句', async () => {
  const { workspace, docPath } = scenario();
  try {
    let now = Date.now();
    const session = fakeSession(3);
    const bundle = fakeController();
    const runner = createRunner({
      hostId: 'test-host',
      configDir: workspace.configDir,
      getController: () => bundle.controller,
      getSession: () => session,
      now: () => now,
      clock: () => new Date(now),
    });

    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    session.bump();
    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    now += 70_000;
    // 回合结束后文档又被改了一次：mtime 就是现在，仍然等。
    setMtime(docPath, now);
    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    assert.equal(bundle.calls.prompt.length, 0);
  } finally {
    workspace.cleanup();
  }
});

test('两者都沉默：发收尾句', async () => {
  const { workspace, docPath } = scenario();
  try {
    let now = Date.now();
    const session = fakeSession(5);
    const bundle = fakeController();
    const runner = createRunner({
      hostId: 'test-host',
      configDir: workspace.configDir,
      getController: () => bundle.controller,
      getSession: () => session,
      now: () => now,
      clock: () => new Date(now),
    });

    assert.equal((await runner.tickOne(docPath)).action, 'wait');
    now += 61_000;
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'closing', JSON.stringify(result));
    assert.equal(bundle.calls.prompt.length, 1);
    assert.ok(bundle.calls.prompt[0].content[0].text.includes('收尾'));
    assert.equal(inspect(docPath).state, 'closing');
  } finally {
    workspace.cleanup();
  }
});
