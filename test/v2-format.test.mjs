// format: 2 五段结构：顺序、缺段、重复、下一步、v1 兼容、插件字段。
//
// 验收任务 1.1 / 1.2：解析与格式检查同时支持 v1 / v2；v2 固定五段。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument, SECTION_NAMES_V2 } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { taskDoc } from './helpers.mjs';

function docOf(options) {
  return parseDocument(taskDoc(options));
}

function codes(check) {
  return check.problems.map((problem) => problem.code);
}

test('五段齐全：check 退出 0，status 能给出活跃计数与归档计数', () => {
  const doc = docOf({
    items: ['- [x] 一', '- [x] 二', '- [ ] 三'],
    archive: ['- 零', '- 负一'],
  });
  assert.equal(doc.format, 2);
  assert.deepEqual(doc.required, SECTION_NAMES_V2);
  for (const name of SECTION_NAMES_V2) assert.equal(doc.sections[name].present, true, `缺小节 ${name}`);
  const check = checkDocument(doc);
  assert.equal(check.exitCode, 0, JSON.stringify(check.problems));
  assert.equal(doc.counts.total, 3);
  assert.equal(doc.counts.done, 2);
  assert.equal(doc.progress.archivedTotal, 2);
  assert.equal(doc.progress.completedTotal, 4);
  assert.equal(doc.progress.planTotal, 5);
});

test('v2 缺 ## 已归档：退出 1，指出缺哪一节', () => {
  const text = taskDoc({ items: ['- [ ] 一'] })
    .replace('## 已归档\n\n', '');
  const check = checkDocument(parseDocument(text));
  assert.equal(check.exitCode, 1);
  assert.equal(codes(check).includes('SECTION_MISSING'), true);
  assert.match(check.problems.map((p) => p.message).join('\n'), /缺少小节 ## 已归档/);
});

test('v2 小节乱序（已归档 在 轮次记录 之后）：退出 1', () => {
  const lines = taskDoc({ items: ['- [ ] 一'], archive: [] }).split('\n');
  const archiveStart = lines.indexOf('## 已归档');
  const archiveBlock = lines.splice(archiveStart, 2); // ## 已归档 + 空行
  lines.push(...archiveBlock);
  const check = checkDocument(parseDocument(lines.join('\n')));
  assert.equal(check.exitCode, 1);
  assert.equal(codes(check).includes('SECTION_ORDER'), true);
});

test('v2 重复 ## 清单：退出 1，指出重复行号', () => {
  const text = taskDoc({ items: ['- [ ] 一'] }).replace(
    '## 轮次记录',
    '## 清单\n\n- [ ] 重复段\n\n## 轮次记录',
  );
  const check = checkDocument(parseDocument(text));
  assert.equal(check.exitCode, 1);
  const duplicate = check.problems.find((problem) => problem.code === 'SECTION_DUPLICATE');
  assert.ok(duplicate);
  assert.match(duplicate.message, /## 清单 出现了 2 次/);
});

test('v2 保留下一步：退出 1，带行号', () => {
  const text = taskDoc({ items: ['- [ ] 一'] }).replace('## 轮次记录', '## 下一步\n\n- 去干下一件事\n\n## 轮次记录');
  const check = checkDocument(parseDocument(text));
  assert.equal(check.exitCode, 1);
  const problem = check.problems.find((entry) => entry.code === 'NEXT_STEP_NOT_ALLOWED');
  assert.ok(problem);
  assert.match(problem.message, /不再支持 ## 下一步/);
  assert.match(problem.message, /第 \d+ 行/);
});

test('format: 1 四段：退出 1，说明只接受 format: 2（旧文档只做迁移输入）', () => {
  const check = checkDocument(parseDocument(taskDoc({ format: 1, items: ['- [ ] 一'] })));
  assert.equal(check.exitCode, 1, JSON.stringify(check.problems));
  const problem = check.problems.find((entry) => entry.code === 'FORMAT_NOT_CURRENT');
  assert.ok(problem, '要指出格式不是当前格式');
  assert.match(problem.message, /format: 1/);
  assert.match(problem.message, /只接受 format: 2/);
});

test('progressBaseline：合法的「整数/整数」通过；坏格式退出 1', () => {
  assert.equal(checkDocument(docOf({ items: ['- [ ] 一'], progressBaseline: '3/8' })).exitCode, 0);

  for (const bad of ['abc', '3', '3/8/9', '-1/2', '3.5/8']) {
    const check = checkDocument(docOf({ items: ['- [ ] 一'], progressBaseline: bad }));
    assert.equal(check.exitCode, 1, `progressBaseline: ${bad} 应该被拒`);
    assert.ok(check.problems.some((problem) => problem.code === 'PROGRESS_BASELINE_MALFORMED'));
  }
});

test('archiveHash：16 位小写十六进制通过；坏格式退出 1', () => {
  const doc = docOf({ items: ['- [ ] 一'], archive: ['- 旧项'] });
  const good = parseDocument(taskDoc({ items: ['- [ ] 一'], archive: ['- 旧项'], archiveHash: doc.archiveHash }));
  assert.equal(checkDocument(good).exitCode, 0);

  const bad = docOf({ items: ['- [ ] 一'], archive: ['- 旧项'], archiveHash: 'NOT-A-HASH' });
  const check = checkDocument(bad);
  assert.equal(check.exitCode, 1);
  assert.ok(check.problems.some((problem) => problem.code === 'ARCHIVE_HASH_MALFORMED'));
});

test('没有插件字段的旧 v2 文档仍然可读', () => {
  const doc = docOf({ items: ['- [ ] 一'] });
  assert.equal(doc.block.progressBaseline, null);
  assert.equal(doc.block.archiveHash, null);
  assert.equal(checkDocument(doc).exitCode, 0);
});
