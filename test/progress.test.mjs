// 两个累计量决定本轮有没有进展：completedTotal / planTotal。
//
// 验收任务 2.2：完成已有项、新增未勾细化项算进展；只改文字、计数回退不算。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import {
  progressOf,
  judgeProgress,
  parseProgressBaseline,
  formatProgressBaseline,
} from '../lib/core/progress.mjs';
import { taskDoc } from './helpers.mjs';

function doc(options) {
  return parseDocument(taskDoc(options));
}

test('progressOf：归档项 + 活跃已勾 / 归档项 + 活跃全部', () => {
  const value = progressOf(doc({ items: ['- [x] 一', '- [ ] 二'], archive: ['- 旧一', '- 旧二'] }));
  assert.deepEqual(value, {
    archivedTotal: 2,
    activeTotal: 2,
    activeDone: 1,
    remaining: 1,
    completedTotal: 3,
    planTotal: 4,
  });
});

test('基线格式：completed/plan 双向可读', () => {
  assert.deepEqual(parseProgressBaseline('3/8'), { completed: 3, plan: 8 });
  assert.equal(parseProgressBaseline('abc'), null);
  assert.equal(parseProgressBaseline(null), null);
  assert.equal(formatProgressBaseline({ completedTotal: 3, planTotal: 8 }), '3/8');
});

test('完成已有项：completedTotal 增加 → 有进展', () => {
  const judgement = judgeProgress({ completedTotal: 4, planTotal: 8 }, { completed: 3, plan: 8 });
  assert.equal(judgement.ok, true);
  assert.equal(judgement.known, true);
  assert.match(judgement.detail, /完成项 3 → 4/);
});

test('新增未勾细化项：只有 planTotal 增加 → 也算进展', () => {
  const judgement = judgeProgress({ completedTotal: 3, planTotal: 9 }, { completed: 3, plan: 8 });
  assert.equal(judgement.ok, true);
  assert.match(judgement.detail, /新增了未勾细化项/);
});

test('只改正文 / 只改条目文字：两个累计量都没变 → false-done（哈希变了也一样）', () => {
  const judgement = judgeProgress({ completedTotal: 3, planTotal: 8 }, { completed: 3, plan: 8 }, { hashUnchanged: false });
  assert.equal(judgement.ok, false);
  assert.equal(judgement.reason, 'false-done');
  assert.match(judgement.detail, /都没增加/);
});

test('计数回退 → progress-regression', () => {
  const completed = judgeProgress({ completedTotal: 2, planTotal: 8 }, { completed: 3, plan: 8 });
  assert.equal(completed.reason, 'progress-regression');
  const plan = judgeProgress({ completedTotal: 3, planTotal: 7 }, { completed: 3, plan: 8 });
  assert.equal(plan.reason, 'progress-regression');
});

test('没有基线（v1 文档）：哈希没动判假完成，哈希动了按旧口径放行', () => {
  const unchanged = judgeProgress({ completedTotal: 0, planTotal: 2 }, null, { hashUnchanged: true });
  assert.equal(unchanged.known, false);
  assert.equal(unchanged.ok, false);
  assert.equal(unchanged.reason, 'false-done');

  const changed = judgeProgress({ completedTotal: 0, planTotal: 2 }, null, { hashUnchanged: false });
  assert.equal(changed.known, false);
  assert.equal(changed.ok, true);
  assert.match(changed.detail, /没有进度基线/);
});
