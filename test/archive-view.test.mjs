// ## 已归档 是插件维护的历史投影：不计活跃进度，单独算 archivedTotal 与哈希。
//
// 验收任务 2.1：status 分开返回活跃计数与归档计数，两个哈希各算各的。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import { statusOf, formatStatus } from '../lib/core/status.mjs';
import { runCli, taskDoc, tempWorkspace, writeFile } from './helpers.mjs';

const ARCHIVE = Array.from({ length: 10 }, (_, index) => `- 归档项 ${index + 1}`);

function sample() {
  return parseDocument(
    taskDoc({
      items: ['- [x] 一', '- [x] 二', '- [x] 三', '- [ ] 四', '- [ ] 五'],
      archive: ARCHIVE,
    }),
  );
}

test('5 条活跃（3 勾）+ 10 条归档：活跃计数与归档计数不混', () => {
  const doc = sample();
  assert.equal(doc.counts.total, 5);
  assert.equal(doc.counts.done, 3);
  assert.equal(doc.counts.remaining, 2);
  assert.equal(doc.progress.archivedTotal, 10);
  assert.equal(doc.progress.completedTotal, 13);
  assert.equal(doc.progress.planTotal, 15);
});

test('status 对象与文本都分开写活跃清单与归档项', () => {
  const status = statusOf(sample());
  assert.equal(status.total, 5);
  assert.equal(status.archivedTotal, 10);
  assert.equal(status.completedTotal, 13);
  assert.equal(status.planTotal, 15);
  assert.match(status.archiveHash, /^[0-9a-f]{16}$/);

  const text = formatStatus(status);
  assert.match(text, /^total: 5$/m);
  assert.match(text, /^archived: 10$/m);
  assert.match(text, /^completedTotal: 13$/m);
  assert.match(text, /^planTotal: 15$/m);
});

test('status --json 带 archivedTotal / completedTotal / planTotal / 两个哈希', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, taskDoc({ items: ['- [x] 一', '- [ ] 二'], archive: ARCHIVE }));
    const result = runCli(['status', target, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.total, 2);
    assert.equal(payload.done, 1);
    assert.equal(payload.remaining, 1);
    assert.equal(payload.archivedTotal, 10);
    assert.equal(payload.completedTotal, 11);
    assert.equal(payload.planTotal, 12);
    assert.match(payload.hash, /^[0-9a-f]{16}$/);
    assert.match(payload.archiveHash, /^[0-9a-f]{16}$/);
    assert.equal(payload.progressBaseline, null);
    assert.equal(payload.format, 2);
  } finally {
    workspace.cleanup();
  }
});

test('活跃清单哈希只由活跃行决定；归档哈希只由归档行决定', () => {
  const base = taskDoc({ items: ['- [x] 一', '- [ ] 二'], archive: ['- 旧一'] });
  const changedArchive = taskDoc({ items: ['- [x] 一', '- [ ] 二'], archive: ['- 旧一', '- 旧二'] });
  const changedActive = taskDoc({ items: ['- [x] 一', '- [x] 二'], archive: ['- 旧一'] });

  const a = parseDocument(base);
  const b = parseDocument(changedArchive);
  const c = parseDocument(changedActive);

  assert.equal(a.hash, b.hash, '归档变化不该改变活跃清单哈希');
  assert.notEqual(a.archiveHash, b.archiveHash);
  assert.notEqual(a.hash, c.hash);
  assert.equal(a.archiveHash, c.archiveHash, '勾选变化不该改变归档哈希');
});

test('归档行不计入活跃清单：正文与归档里的「已完成」数字都不算', () => {
  const doc = sample();
  assert.equal(doc.checklist.items.length, 5);
  assert.equal(doc.archive.items.length, 10);
  assert.equal(doc.hash, parseDocument(taskDoc({ items: ['- [x] 一', '- [x] 二', '- [x] 三', '- [ ] 四', '- [ ] 五'], archive: [] })).hash);
});
