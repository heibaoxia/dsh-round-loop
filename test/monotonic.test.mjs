// 单调约束（check --prev）：条目身份、归档转移、两个累计量。
//
// 判据在 lib/core/progress.mjs 的 checkProgress：把活跃清单与归档区当成一个条目多重集。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkProgress } from '../lib/core/progress.mjs';
import { taskDoc } from './helpers.mjs';

function doc(options) {
  return parseDocument(taskDoc(options));
}

const base = {
  items: ['- [x] 一', '- [ ] 二', '- [ ] 三', '- [ ] 四'],
};

test('勾数前进：没有违规（退出码 0）', () => {
  const prev = doc(base);
  const next = doc({ items: ['- [x] 一', '- [x] 二', '- [ ] 三', '- [ ] 四'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.problems, []);
});

test('未勾项整条消失：退出码 2，并指出消失的是哪两项', () => {
  const prev = doc(base);
  const next = doc({ items: ['- [x] 一', '- [ ] 二'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 2);
  assert.ok(result.problems.some((problem) => problem.code === 'OPEN_ITEM_DISAPPEARED'));
  const message = result.problems.map((problem) => problem.message).join('\n');
  assert.match(message, /三/);
  assert.match(message, /四/);
});

test('往清单末尾追加：没有违规（退出码 0）', () => {
  const prev = doc(base);
  const next = doc({ items: [...base.items, '- [ ] 五（新加的）'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 0);
  assert.equal(next.checklist.items.length, prev.checklist.items.length + 1);
});

test('--allow-remove 放行删项：退出码 0', () => {
  const prev = doc(base);
  const next = doc({ items: ['- [x] 一', '- [ ] 二'] });
  const result = checkProgress(prev, next, { allowRemove: true });
  assert.equal(result.exitCode, 0);
});

test('累计完成回退：退出码 2（PROGRESS_REGRESSION）', () => {
  const prev = doc({ items: ['- [x] 一', '- [x] 二', '- [ ] 三'] });
  const next = doc({ items: ['- [x] 一', '- [ ] 二', '- [ ] 三'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 2);
  assert.ok(result.problems.some((problem) => problem.code === 'PROGRESS_REGRESSION'));
  assert.match(result.problems.map((problem) => problem.message).join('\n'), /累计完成从 2 回退到 1/);
});

test('两条同文的未勾项被删掉一条：也要报（按条数比，不是按文本去重）', () => {
  const prev = doc({ items: ['- [x] 一', '- [ ] 重复项', '- [ ] 重复项'] });
  const next = doc({ items: ['- [x] 一', '- [ ] 重复项'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 2);
  assert.ok(result.problems.some((problem) => problem.code === 'OPEN_ITEM_DISAPPEARED'));
  assert.match(result.problems.map((problem) => problem.message).join('\n'), /重复项/);
});

test('同文未勾项一条不少时不算消失', () => {
  const prev = doc({ items: ['- [ ] 重复项', '- [ ] 重复项'] });
  const next = doc({ items: ['- [ ] 重复项', '- [ ] 重复项'] });
  assert.equal(checkProgress(prev, next).exitCode, 0);
});

test('归档转移合法：已勾项进归档区，两个累计量不变', () => {
  // 归档是「从活跃队列移出」，不是新完成：completedTotal / planTotal 都保持不变。
  const prev = doc({ items: ['- [x] 一', '- [x] 二', '- [x] 三', '- [ ] 四', '- [ ] 五'], archive: [] });
  const next = doc({ items: ['- [ ] 四', '- [ ] 五'], archive: ['- 一', '- 二', '- 三'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 0);
  assert.equal(next.progress.completedTotal, prev.progress.completedTotal);
  assert.equal(next.progress.planTotal, prev.progress.planTotal);
});

test('归档条目被替换：退出码 2（ARCHIVE_ITEM_REPLACED）', () => {
  const prev = doc({ items: ['- [ ] 四'], archive: ['- 实现导出'] });
  const next = doc({ items: ['- [ ] 四'], archive: ['- 处理导出'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 2);
  assert.ok(result.problems.some((problem) => problem.code === 'ARCHIVE_ITEM_REPLACED'));
  assert.match(result.problems.map((problem) => problem.message).join('\n'), /实现导出/);
});

test('新增已勾条目：退出码 2（NEW_CHECKED_ITEM）', () => {
  const prev = doc({ items: ['- [x] 一'] });
  const next = doc({ items: ['- [x] 一', '- [x] 二（新加的）'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 2);
  assert.ok(result.problems.some((problem) => problem.code === 'NEW_CHECKED_ITEM'));
  assert.match(result.problems.map((problem) => problem.message).join('\n'), /二（新加的）/);
});

test('新增未勾细化项：退出码 0，planTotal 加一', () => {
  const prev = doc({ items: ['- [ ] 一', '- [ ] 二'] });
  const next = doc({ items: ['- [ ] 一', '- [ ] 二', '- [ ] 一.1（细化）'] });
  const result = checkProgress(prev, next);
  assert.equal(result.exitCode, 0);
  assert.equal(next.progress.planTotal, prev.progress.planTotal + 1);
});
