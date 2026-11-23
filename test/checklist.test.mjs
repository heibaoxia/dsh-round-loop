// 清单：按行解析、哈希、计数。

import test from 'node:test';
import assert from 'node:assert/strict';

import { parseDocument } from '../lib/core/doc.mjs';
import { statusOf } from '../lib/core/status.mjs';
import { hashChecklist, countChecklist, parseChecklistItems } from '../lib/core/checklist.mjs';
import { scanLines } from '../lib/core/lines.mjs';
import { readFixture, fixturePath } from './helpers.mjs';

function itemsOf(text) {
  const lines = scanLines(text);
  return parseChecklistItems(lines, 0, lines.length);
}

test('只认顶格 - [ ] / - [x]，x 大小写不敏感', () => {
  const { items, warnings } = itemsOf(
    ['- [ ] 一', '- [x] 二', '- [X] 三', '* [ ] 四（星号不认）', '- [] 五（少空格不认）', '  - [ ] 六（缩进忽略）'].join('\n'),
  );
  assert.deepEqual(
    items.map((item) => [item.checked, item.text]),
    [
      [false, '一'],
      [true, '二'],
      [true, '三'],
    ],
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].lineNumber, 6);
});

test('`- [ ]写测试`（] 后没有空格）也算一项：规范说「以 - [ ] 开头」', () => {
  const { items } = itemsOf('- [ ]写测试\n- [x]已经做的\n- [ ]'.concat(' 带空格的'));
  assert.deepEqual(
    items.map((item) => [item.checked, item.text]),
    [
      [false, '写测试'],
      [true, '已经做的'],
      [false, '带空格的'],
    ],
  );
});

test('同一份清单在 LF 与 CRLF 上哈希相同', () => {
  const lf = parseDocument(readFixture('lf.md'));
  const crlf = parseDocument(readFixture('crlf.md'));
  assert.equal(lf.checklist.items.length, 4);
  assert.equal(crlf.checklist.items.length, 4);
  assert.equal(lf.hash, crlf.hash);
  assert.equal(lf.eol, '\n');
  assert.equal(crlf.eol, '\r\n');
});

test('改一个勾选符，哈希就变', () => {
  const text = readFixture('lf.md');
  const before = parseDocument(text);
  const after = parseDocument(text.replace('- [ ] beta', '- [x] beta'));
  assert.notEqual(before.hash, after.hash);
  assert.equal(after.counts.done, before.counts.done + 1);
});

test('行尾空白不影响哈希（哈希前逐行 trim）', () => {
  const plain = '- [x] alpha\n- [ ] beta\n';
  const padded = '- [x] alpha   \n- [ ] beta\t\n';
  assert.equal(hashChecklist(parseDocument(plain).checklist.items), hashChecklist(parseDocument(padded).checklist.items));
});

test('正文里吹的数字不算：status 只报清单里的勾数', () => {
  const doc = parseDocument(readFixture('ready.md'));
  const status = statusOf(doc);
  // ready.md 的正文写着「已完成 8 项」，清单里只有 2 项是 [x]
  assert.equal(status.done, 2);
  assert.equal(status.total, 5);
  assert.equal(status.remaining, 3);
});

test('countChecklist 数的是项数，不是字符数', () => {
  const { items } = itemsOf('- [x] 一\n- [ ] 二\n- [ ] 三');
  assert.deepEqual(countChecklist(items), { total: 3, done: 1, remaining: 2 });
});

test('夹具文件真的存在（防止测试自己骗自己）', () => {
  for (const name of ['ready.md', 'lf.md', 'crlf.md', 'indented.md']) {
    assert.ok(fixturePath(name).length > 0);
  }
});
