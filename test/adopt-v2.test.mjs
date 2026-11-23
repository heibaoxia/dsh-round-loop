// adopt 的 v2 产出与 v1 原地升级：只改格式号、只插空的 ## 已归档。

import test from 'node:test';
import assert from 'node:assert/strict';

import { adoptDocument } from '../lib/core/adopt.mjs';
import { parseDocument, SECTION_NAMES_V2 } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { copyFixture, readFile, readFixture, runCli, taskDoc, tempWorkspace } from './helpers.mjs';

const T0 = new Date('2026-11-21T08:00:00Z');
const V1 = taskDoc({ format: 1, items: ['- [x] 一', '- [x] 二', '- [ ] 三'], state: 'blocked', round: 2 });

function upgrade(text) {
  return adoptDocument(text, { now: T0 });
}

test('v1 → v2：格式号改成 2，只在 ## 清单 之后插入空的 ## 已归档，其余逐字节不变', () => {
  const expected = V1.replace('format: 1', 'format: 2').replace('## 轮次记录', '## 已归档\n\n## 轮次记录');
  const result = upgrade(V1);
  assert.equal(result.ok, true);
  assert.equal(result.upgraded, true);
  assert.equal(result.content, expected);
  assert.deepEqual(result.insertedSections, ['已归档']);
});

test('升级不替人归档已有 [x]：3 条清单原样留在活跃清单里', () => {
  const result = upgrade(V1);
  const doc = parseDocument(result.content);
  assert.equal(doc.format, 2);
  assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [x] 一', '- [x] 二', '- [ ] 三']);
  assert.equal(doc.progress.archivedTotal, 0, '升级不许移动任何条目');
  assert.equal(doc.counts.done, 2);
});

test('升级保留 ## 轮次记录 与其它正文，一个字都不改', () => {
  const result = upgrade(V1);
  assert.match(result.content, /- 2026-11-21 15:00 夹具/);
  const doc = parseDocument(result.content);
  assert.equal(doc.sections['轮次记录'].present, true);
  assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
});

test('升级幂等：第二次一个字节都不改', () => {
  const once = upgrade(V1).content;
  const twice = upgrade(once);
  assert.equal(twice.ok, true);
  assert.equal(twice.content, once);
  assert.equal(twice.changed, false);
  assert.equal(parseDocument(once).sections['已归档'].present, true);
});

test('升级不生成 ## 下一步，也不重复插入已归档', () => {
  const result = upgrade(V1);
  assert.doesNotMatch(result.content, /## 下一步/);
  assert.equal(result.content.split('## 已归档').length - 1, 1);
});

test('v1 带 ## 下一步：不自动升级，交给人先删掉那一节', () => {
  const v1 = V1.replace('## 轮次记录', '## 下一步\n\n- 下一件事\n\n## 轮次记录');
  const result = upgrade(v1);
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.format, 1);
  assert.match(result.notes.join('\n'), /先删掉这一节/);
  assert.equal(parseDocument(result.content).format, 1);
});

test('新文档一律生成 v2 五段，顺序固定，check 通过', () => {
  const result = adoptDocument(readFixture('plain.md'), { now: T0 });
  assert.equal(result.exitCode, 0);
  const doc = parseDocument(result.content);
  assert.equal(doc.format, 2);
  assert.deepEqual(
    SECTION_NAMES_V2.map((name) => doc.sections[name].headingIndex),
    [...SECTION_NAMES_V2.map((name) => doc.sections[name].headingIndex)].sort((a, b) => a - b),
  );
  for (const name of SECTION_NAMES_V2) assert.equal(doc.sections[name].present, true, `缺 ${name}`);
  assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
  assert.match(result.content, /^<!-- round-loop\nformat: 2\n/);
});

test('滚动升级后的文档能直接跑 v2 校验：status 的累计量对得上', () => {
  const doc = parseDocument(upgrade(V1).content);
  assert.equal(doc.progress.completedTotal, 2);
  assert.equal(doc.progress.planTotal, 3);
});
test('CLI adopt 升级 v1 fixture：与期望文件逐字节相同', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('v1-four-sections.md', workspace);
    const result = runCli(['adopt', target]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(readFile(target), readFixture('v1-four-sections.upgraded.md'));
  } finally {
    workspace.cleanup();
  }
});
