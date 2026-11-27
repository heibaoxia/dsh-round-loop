// 收尾判定：进展 / 假完成 / 回退 / 空转 / 终验 / done。
//
// closeRound 只算不写：输入是解析好的 v2 文档，输出是「写什么」。

import test from 'node:test';
import assert from 'node:assert/strict';

import { closeRound } from '../lib/core/close.mjs';
import { parseDocument } from '../lib/core/doc.mjs';
import { transition } from '../lib/core/transition.mjs';
import { taskDoc } from './helpers.mjs';

function doc(options = {}) {
  return parseDocument(taskDoc({ state: 'closing', round: 1, ...options }));
}

test('清单清空、没有终验 → done', () => {
  const verdict = closeRound(doc({ items: ['- [x] 一', '- [x] 二'], progressBaseline: '0/2' }));
  assert.equal(verdict.ok, true);
  assert.equal(verdict.to, 'done');
  assert.equal(verdict.closeTransaction, true);
  assert.equal(verdict.movedCount, 2);
});

test('还有未勾项、完成数增加 → ready，round 加一、清 session、下一次基线是归档后的累计量', () => {
  const verdict = closeRound(doc({ items: ['- [x] 一', '- [ ] 二', '- [ ] 三'], progressBaseline: '0/3' }));
  assert.equal(verdict.ok, true);
  assert.equal(verdict.to, 'ready');
  assert.equal(verdict.round, 2);
  assert.equal(verdict.session, '');
  assert.equal(verdict.movedCount, 1);
  assert.equal(verdict.progressBaseline, '1/3');
  assert.match(verdict.baseline, /^[0-9a-f]{16}$/);
  assert.equal(verdict.extras.prevCompleted, 1);
  // 归档后活跃清单只剩两条未勾：下一条基线是 1/3（1 条归档 + 2 条活跃）。
});

test('累计量没增加（清单哈希变了也没用）→ blocked(false-done)', () => {
  const verdict = closeRound(doc({ items: ['- [x] 一', '- [ ] 二'], progressBaseline: '1/2', baseline: 'ffffffffffffffff' }));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.to, 'blocked');
  assert.equal(verdict.reason, 'false-done');
  assert.equal(verdict.closeTransaction, false);
  assert.match(verdict.detail, /没有可追踪的进展/);
});

test('worked 但清单哈希没动、也没有进度基线 → blocked（假完成，旧文档）', () => {
  const verdict = closeRound(
    doc({ state: 'worked', items: ['- [x] 一', '- [ ] 二'], baseline: parseDocument(taskDoc({ items: ['- [x] 一', '- [ ] 二'] })).hash }),
  );
  assert.equal(verdict.to, 'blocked');
  assert.equal(verdict.reason, 'false-done');
});

test('累计量回退 → blocked(progress-regression)', () => {
  const verdict = closeRound(doc({ items: ['- [ ] 二'], progressBaseline: '3/4' }));
  assert.equal(verdict.to, 'blocked');
  assert.equal(verdict.reason, 'progress-regression');
});

test('归档后清单清空但终验没过 → blocked(gate-failed)，归档保留', () => {
  const verdict = closeRound(doc({ items: ['- [x] 一'], progressBaseline: '0/1' }), {
    gate: { configured: true, ok: false, code: 1, timedOut: false, lastLines: ['boom'] },
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.to, 'blocked');
  assert.equal(verdict.reason, 'gate-failed');
  assert.equal(verdict.closeTransaction, true, '终验失败也要归档，避免下一轮重做同一项');
  assert.equal(verdict.movedCount, 1);
  assert.match(verdict.detail, /退出码 1/);
});

test('终验超时 → blocked(gate-failed)', () => {
  const verdict = closeRound(doc({ items: ['- [x] 一'], progressBaseline: '0/1' }), {
    gate: { configured: true, ok: false, code: null, timedOut: true },
  });
  assert.equal(verdict.reason, 'gate-failed');
  assert.match(verdict.detail, /超时/);
});

test('没配终验不等于终验通过：它是「没有这条命令」', () => {
  assert.equal(closeRound(doc({ items: ['- [x] 一'], progressBaseline: '0/1' }), { gate: null }).to, 'done');
  assert.equal(
    closeRound(doc({ items: ['- [x] 一'], progressBaseline: '0/1' }), { gate: { configured: false, ok: true } }).to,
    'done',
  );
  // 还有未勾项时终验轮不到。
  assert.equal(closeRound(doc({ items: ['- [x] 一', '- [ ] 二'], progressBaseline: '0/2' }), { gate: null }).to, 'ready');
});

test('连续两轮两个累计量都没增加 → blocked（空转）', () => {
  const target = doc({ items: ['- [ ] 二'], archive: ['- 一'], progressBaseline: '0/2' });
  target.block.extras = { idle: 1, prevCompleted: 1, prevPlan: 2 };
  const verdict = closeRound(target);
  assert.equal(verdict.to, 'blocked');
  assert.equal(verdict.reason, 'idle-rounds');
  assert.equal(verdict.extras.idle, 2);
});

test('上一轮有前进就清零空转计数', () => {
  const target = doc({ items: ['- [ ] 三'], archive: ['- 一', '- 二'], progressBaseline: '0/3' });
  target.block.extras = { idle: 1, prevCompleted: 1, prevPlan: 3 };
  const verdict = closeRound(target);
  assert.equal(verdict.to, 'ready');
  assert.equal(verdict.extras.idle, 0);
  assert.equal(verdict.extras.prevCompleted, 2);
});

test('活跃清单本来就是空的：清单清空条件成立，直接 done', () => {
  const verdict = closeRound(doc({ items: [] }));
  assert.equal(verdict.to, 'done');
  assert.equal(verdict.movedCount, 0);
});

test('收尾事务写 ready / done 时清掉 wait，别的 extras 不动', () => {
  const model = {
    ...parseDocument(taskDoc({ state: 'worked', round: 1 })).block,
    extras: { wait: 'node tools/wait-pipeline.mjs', idle: 0 },
  };
  const ready = transition(model, { to: 'ready', actor: 'plugin' });
  assert.equal(ready.ok, true);
  assert.equal(ready.block.extras.wait, undefined, '下一轮从干净的状态块开始');
  assert.equal(ready.block.extras.idle, 0, '别顺手清掉别的字段');

  const done = transition(model, { to: 'done', actor: 'plugin' }, { remaining: 0 });
  assert.equal(done.ok, true);
  assert.equal(done.block.extras.wait, undefined);

  // 停住时不清：面板还要说清这一轮在等什么。
  const blocked = transition(model, { to: 'blocked', actor: 'plugin', reason: 'wait-broken' });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.block.extras.wait, 'node tools/wait-pipeline.mjs');
});

