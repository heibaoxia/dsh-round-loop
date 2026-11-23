// 2.2 验收：decide 六态各一个用例，且每个分支都给出 kind。

import test from 'node:test';
import assert from 'node:assert/strict';

import { decide, DEFAULT_SETTINGS, DECIDE_KINDS } from '../lib/core/decide.mjs';

function view(state, extra = {}) {
  return {
    state,
    round: 0,
    owner: 'host-a',
    session: 'session-1',
    baseline: 'aaaaaaaaaaaaaaaa',
    reason: null,
    hash: 'bbbbbbbbbbbbbbbb',
    total: 5,
    done: 2,
    remaining: 3,
    extras: {},
    idleMs: 0,
    ...extra,
  };
}

const NOW = Date.parse('2026-11-21T12:00:00Z');

test('ready → open；并给出第几轮', () => {
  const decision = decide(view('ready', { round: 3 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'open');
  assert.match(decision.why, /第 4 轮/);
});

test('running → wait；没超时就不动它', () => {
  const decision = decide(view('running', { idleMs: 60_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'wait');
});

test('worked 安静够了 → closing', () => {
  const decision = decide(view('worked', { idleMs: 61_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'closing');
});

test('worked 还不够安静 → wait', () => {
  assert.equal(decide(view('worked', { idleMs: 10_000 }), NOW, DEFAULT_SETTINGS).kind, 'wait');
});

test('closing 安静够了 → judge', () => {
  assert.equal(decide(view('closing', { idleMs: 60_000 }), NOW, DEFAULT_SETTINGS).kind, 'judge');
});

test('done → noop，不再开对话', () => {
  const decision = decide(view('done'), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'noop');
});

test('blocked → noop，停住之后不自己起来', () => {
  const decision = decide(view('blocked', { reason: 'human-stop' }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'noop');
});

test('worked 但清单哈希没动 → block(false-done)，不重试', () => {
  const decision = decide(view('worked', { idleMs: 60_000, baseline: 'samehash0000000a', hash: 'samehash0000000a' }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'false-done');
});

test('四条停止条件各有不同的 reason', () => {
  const max = decide(view('ready', { round: 20 }), NOW, { ...DEFAULT_SETTINGS, maxRounds: 20 });
  assert.equal(max.reason, 'max-rounds');

  const idle = decide(view('ready', { extras: { idle: 2 } }), NOW, DEFAULT_SETTINGS);
  assert.equal(idle.reason, 'idle-rounds');

  const timeout = decide(view('running', { idleMs: 361 * 60_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(timeout.reason, 'round-timeout');

  const writeFail = decide(view('ready', { writeFailedForMs: 61_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(writeFail.reason, 'write-fail');
  assert.notEqual(max.text, idle.text);
  assert.notEqual(idle.text, timeout.text);
});

test('每个分支的 kind 都在枚举里', () => {
  const cases = [
    view('ready'),
    view('running'),
    view('worked', { idleMs: 61_000 }),
    view('closing', { idleMs: 61_000 }),
    view('done'),
    view('blocked'),
    view('worked', { baseline: 'x', hash: 'x' }),
    view('ready', { round: 99 }),
  ];
  for (const entry of cases) {
    assert.ok(DECIDE_KINDS.includes(decide(entry, NOW, DEFAULT_SETTINGS).kind), `kind 不在枚举里：${entry.state}`);
  }
});
test('worked 但两个累计量都没增加 → block(false-done)，哈希变了也一样', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      baseline: 'aaaaaaaaaaaaaaaa',
      hash: 'bbbbbbbbbbbbbbbb',
      progressBaseline: '2/5',
      completedTotal: 2,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'false-done');
  assert.match(decision.detail, /都没增加/);
});

test('worked 且完成项增加 → 安静够了就收尾', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '2/5',
      completedTotal: 3,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'closing');
});

test('worked 且只新增未勾细化项 → 也算进展，安静够了就收尾', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '2/5',
      completedTotal: 2,
      planTotal: 6,
      total: 4,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'closing');
});

test('worked 但累计量回退 → block(progress-regression)', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '3/5',
      completedTotal: 2,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'progress-regression');
});

test('worked 且活跃清单为空：没有进展可判，安静够了就交给收尾判定', () => {
  const decision = decide(view('worked', { idleMs: 61_000, total: 0, done: 0, remaining: 0 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'closing');
});
