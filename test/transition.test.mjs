// 2.1 验收：六态转移覆盖到「新状态或拒绝原因」，任何输入都不返回 undefined。

import test from 'node:test';
import assert from 'node:assert/strict';

import { transition, checkTransition, PLUGIN_TRANSITIONS, transitionsFor } from '../lib/core/transition.mjs';

const BASE = { format: 1, state: 'ready', round: 0, owner: null, session: null, baseline: '0123456789abcdef', reason: null, updated: null, extras: {} };

function model(state, extra = {}) {
  return { ...BASE, state, ...extra };
}

test('六态的合法出口：每条都给出新状态', () => {
  const legal = [
    ['ready', 'running'],
    ['ready', 'blocked'],
    ['running', 'worked'],
    ['running', 'blocked'],
    ['worked', 'closing'],
    ['worked', 'done'],
    ['worked', 'ready'],
    ['worked', 'blocked'],
    ['closing', 'ready'],
    ['closing', 'done'],
    ['closing', 'blocked'],
    ['blocked', 'ready'],
  ];
  for (const [from, to] of legal) {
    const result = transition(model(from), { to });
    assert.equal(result.ok, true, `${from} → ${to} 应当合法：${result.message}`);
    assert.equal(result.block.state, to);
    assert.equal(result.block.round, 0);
    assert.ok(result.block.updated, 'updated 要写');
  }
});

test('越权与不存在的出口：拒绝并给原因（不返回 undefined）', () => {
  const illegal = [
    ['ready', 'worked'],
    ['ready', 'done'],
    ['running', 'done'],
    ['running', 'closing'],
    ['worked', 'running'],
    ['closing', 'running'],
    ['blocked', 'running'],
    ['done', 'ready'],
    ['done', 'blocked'],
  ];
  for (const [from, to] of illegal) {
    const result = transition(model(from), { to });
    assert.ok(result, `${from} → ${to} 返回了 undefined`);
    assert.equal(result.ok, false, `${from} → ${to} 不该合法`);
    assert.ok(result.message.length > 0);
    assert.equal(typeof result.exitCode, 'number');
  }
});

test('done 只进不出：从 done 出发一条出口都没有', () => {
  assert.deepEqual(PLUGIN_TRANSITIONS.done, []);
  for (const to of ['ready', 'running', 'worked', 'closing', 'blocked']) {
    assert.equal(transition(model('done'), { to }).ok, false);
  }
});

test('done 要看清单：还有未勾项就拒', () => {
  const result = transition(model('worked'), { to: 'done' }, { remaining: 3 });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 2);
  assert.match(result.message, /done 要求清单未勾为 0/);
  assert.equal(transition(model('worked'), { to: 'done' }, { remaining: 0 }).ok, true);
});

test('人这一侧 closing 不能直接到 done；插件这一侧可以', () => {
  const human = transition(model('closing'), { to: 'done', actor: 'human' });
  assert.equal(human.ok, false);
  assert.match(human.message, /不是合法转移/);
  assert.match(human.message, /closing/);
  assert.equal(transitionsFor('human').closing.includes('done'), false);
  assert.equal(transition(model('closing'), { to: 'done', actor: 'plugin' }).ok, true);
});

test('自造状态与空模型：退出码 1，不给新状态', () => {
  assert.equal(transition(model('ready'), { to: 'in-progress' }).exitCode, 1);
  assert.equal(transition(null, { to: 'ready' }).exitCode, 1);
  assert.equal(checkTransition(null, 'ready').ok, false);
  assert.equal(checkTransition('ready', 'nonsense').ok, false);
});

test('stopAfter：写收尾三态清掉，写中间三态原样保留', () => {
  const withStop = (state) => model(state, { extras: { stopAfter: '1' } });
  for (const [from, to] of [
    ['closing', 'ready'],
    ['worked', 'done'],
    ['worked', 'blocked'],
  ]) {
    const result = transition(withStop(from), { to });
    assert.equal(result.ok, true, result.message);
    assert.equal('stopAfter' in result.block.extras, false, `写 ${to} 要清掉 stopAfter`);
  }
  for (const [from, to] of [
    ['ready', 'running'],
    ['running', 'worked'],
    ['worked', 'closing'],
  ]) {
    const result = transition(withStop(from), { to });
    assert.equal(result.ok, true, result.message);
    assert.equal(result.block.extras.stopAfter, '1', `写 ${to} 要保留 stopAfter`);
  }
});

test('写法细节：写 running 刷 baseline、离开 blocked 清 reason、extras 保留', () => {
  const running = transition(model('ready', { extras: { idle: 1 } }), { to: 'running', baseline: 'fedcba9876543210' });
  assert.equal(running.block.baseline, 'fedcba9876543210');
  assert.deepEqual(running.block.extras, { idle: 1 });

  const cleared = transition(model('blocked', { reason: 'gate-failed' }), { to: 'ready' });
  assert.equal(cleared.block.reason, null);

  const blocked = transition(model('worked'), { to: 'blocked', reason: 'false-done' });
  assert.equal(blocked.block.reason, 'false-done');

  const merged = transition(model('closing'), { to: 'ready', extras: { idle: 2, prevDone: 5 } });
  assert.deepEqual(merged.block.extras, { idle: 2, prevDone: 5 });
});
