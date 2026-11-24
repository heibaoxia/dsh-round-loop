// check 的细节判定：第三态标记进 suspect、归档区带勾选框、archiveHash 不一致。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { taskDoc } from './helpers.mjs';

test('- [~] 第三态：不算已勾、退出 0、suspect 带行号与原因', () => {
  const text = taskDoc({ items: ['- [x] 一', '- [~] 二', '- [ ] 三'] });
  const doc = parseDocument(text);
  const check = checkDocument(doc);
  assert.equal(check.exitCode, 0, JSON.stringify(check.problems));
  assert.equal(doc.counts.done, 1, '第三态不许被当成完成项');
  assert.equal(doc.counts.total, 2, '第三态也不计入活跃项数');
  const suspect = check.suspects.find((entry) => entry.code === 'UNKNOWN_MARKER');
  assert.ok(suspect);
  assert.equal(suspect.lineNumber, text.split('\n').indexOf('- [~] 二') + 1);
  assert.match(suspect.text, /- \[~\] 二/);
  assert.match(suspect.message, /不是二态清单标记/);
});

test('归档区里带勾选框：退出 1，指出行号', () => {
  const text = taskDoc({ items: ['- [ ] 一'], archive: ['- [x] 旧项'] });
  const check = checkDocument(parseDocument(text));
  assert.equal(check.exitCode, 1);
  const problem = check.problems.find((entry) => entry.code === 'ARCHIVE_HAS_CHECKBOX');
  assert.ok(problem);
  assert.match(problem.message, /第 \d+ 行/);
  assert.match(problem.message, /不带勾选框/);
});

test('archiveHash 与归档区不一致：退出 1', () => {
  const text = taskDoc({ items: ['- [ ] 一'], archive: ['- 旧项'], archiveHash: '0123456789abcdef' });
  const check = checkDocument(parseDocument(text));
  assert.equal(check.exitCode, 1);
  assert.ok(check.problems.some((problem) => problem.code === 'ARCHIVE_HASH_MISMATCH'));
});

test('归档区里的条目不带勾选框时，archiveHash 对得上就通过', () => {
  const base = parseDocument(taskDoc({ items: ['- [ ] 一'], archive: ['- 旧项'] }));
  const text = taskDoc({ items: ['- [ ] 一'], archive: ['- 旧项'], archiveHash: base.archiveHash });
  assert.equal(checkDocument(parseDocument(text)).exitCode, 0);
});

test('v1 文档里出现 - [~]：suspect 照报，但整体仍按旧格式退出 1', () => {
  const doc = parseDocument(taskDoc({ format: 1, items: ['- [x] 一', '- [~] 二'] }));
  const check = checkDocument(doc);
  assert.equal(check.exitCode, 1);
  assert.ok(check.problems.some((problem) => problem.code === 'FORMAT_NOT_CURRENT'));
  assert.ok(check.suspects.length > 0);
  assert.equal(doc.counts.done, 1);
});
