// adopt：只插入不改写、复用已有清单、幂等、先看再写、写完停住。

import test from 'node:test';
import assert from 'node:assert/strict';

import { adoptDocument, ADOPT_REASON, GOAL_PLACEHOLDER } from '../lib/core/adopt.mjs';
import { parseDocument } from '../lib/core/doc.mjs';

import {
  copyFixture,
  fileFootprint,
  readFile,
  readFixture,
  runCli,
  taskDoc,
  tempWorkspace,
  writeFile,
} from './helpers.mjs';

test('800 行原文：adopt 之后每一行按原顺序逐字节出现', () => {
  const original = readFixture('big.md');
  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.content.endsWith(original), true, '原文必须整段沉在插入内容之后');
  assert.ok(result.content.length > original.length);
  assert.match(result.content, /^<!-- round-loop\n/);
});

test('复用已有清单：12 条原样进入 ## 清单，第 1 条在原第 40 行', () => {
  const original = readFixture('with-checklist.md');
  const sourceItems = original
    .split('\n')
    .filter((line) => /^- \[[ xX]\]/.test(line))
    .slice(0, 12);

  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.count, 12);
  assert.equal(result.source.startLine, 40);

  const doc = parseDocument(result.content);
  assert.equal(doc.checklist.items.length, 12);
  assert.deepEqual(doc.checklist.items.map((item) => item.raw), sourceItems);
  assert.equal(doc.block.baseline, result.hash);
});

test('两段不相邻清单：取第一段，并报出第二段所在行号', () => {
  const original = readFixture('two-blocks.md');
  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.count, 3);
  assert.equal(result.source.startLine, 5);
  const note = result.notes.join('\n');
  assert.match(note, /第 13~14 行/);
  assert.match(note, /2 条/);
  assert.equal(parseDocument(result.content).checklist.items.length, 3);
});

test('一条勾选项都没有：退出 3，不配清单，也不写盘', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('no-checklist.md', workspace);
    const before = fileFootprint(target);

    const result = runCli(['adopt', target]);
    assert.equal(result.code, 3);
    assert.match(result.stderr, /需要人给一份清单/);

    const dryRun = runCli(['adopt', target, '--dry-run']);
    assert.equal(dryRun.code, 3, '--dry-run 也不能自己编清单');
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('幂等：对已经 adopt 过的文档再跑一次，字节不变、退出 0', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('big.md', workspace);
    assert.equal(runCli(['adopt', target]).code, 0);
    const afterFirst = fileFootprint(target);

    const second = runCli(['adopt', target]);
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /一个字节都没改/);
    assert.deepEqual(fileFootprint(target), afterFirst);

    const core = adoptDocument(readFile(target), { now: new Date() });
    assert.equal(core.content, readFile(target), '核心函数也必须逐字节幂等');
  } finally {
    workspace.cleanup();
  }
});

test('--dry-run：只打印 diff，不写盘（mtime 都不动）', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('plain.md', workspace);
    const before = fileFootprint(target);

    const result = runCli(['adopt', target, '--dry-run']);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(fileFootprint(target), before);

    assert.match(result.stdout, /^--- /m);
    assert.match(result.stdout, /^@@ /m);
    assert.match(result.stdout, /state: blocked/);
    assert.match(result.stdout, new RegExp(`reason: ${ADOPT_REASON}`));
    assert.match(result.stdout, new RegExp(GOAL_PLACEHOLDER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally {
    workspace.cleanup();
  }
});

test('adopt 之后不会自己跑起来：状态是 blocked，理由是「adopt 完成，等人确认」', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('plain.md', workspace);
    const result = runCli(['adopt', target]);
    assert.equal(result.code, 0, result.stderr);

    const doc = parseDocument(readFile(target));
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.block.reason, ADOPT_REASON);

    const status = runCli(['status', target, '--json']);
    assert.equal(JSON.parse(status.stdout).state, 'blocked');

    const check = runCli(['check', target]);
    assert.equal(check.code, 0, check.stderr);
  } finally {
    workspace.cleanup();
  }
});

test('原有标题原样保留，不合并、不降级', () => {
  const original = readFixture('plain.md');
  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  for (const heading of ['## 背景', '## 待办']) {
    assert.equal(result.content.split(heading).length - 1, 1, `${heading} 应该正好出现一次`);
  }
  assert.equal(result.content.endsWith(original), true);
});

test('带 BOM 的原文：BOM 留在文件最前面，原文照样逐字节保留', () => {
  const original = `\ufeff# 带 BOM 的计划\n\n- [ ] 一\n- [x] 二\n`;
  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.content.charCodeAt(0), 0xfeff);
  assert.equal(result.content.endsWith(original.slice(1)), true);
  assert.equal(parseDocument(result.content).block.found, true);
});

test('CRLF 原文：插入的内容沿用它自己的行尾，不把整份文档改成 LF', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('crlf.md', workspace);
    const original = readFile(target);
    assert.equal(runCli(['adopt', target]).code, 0);

    const after = readFile(target);
    // 原文里已经有 ## 清单：只把缺的小节插在它们该在的位置，原文每一行按原顺序逐字节出现。
    const outputLines = after.split('\r\n');
    let cursor = 0;
    for (const line of original.split('\r\n')) {
      while (cursor < outputLines.length && outputLines[cursor] !== line) cursor += 1;
      assert.ok(cursor < outputLines.length, `原文这一行没有按顺序出现：${line}`);
      cursor += 1;
    }
    assert.equal((after.match(/(?<!\r)\n/g) ?? []).length, 0, '不该出现只有 LF 的行尾');
    assert.equal(parseDocument(after).eol, '\r\n');
  } finally {
    workspace.cleanup();
  }
});

test('已经是目标格式、但清单已清空（都勾完删光）：adopt 仍然退出 0 且字节不变', () => {
  const text = taskDoc({ state: 'done', round: 4, items: [] });
  const result = adoptDocument(text, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.content, text);
  assert.equal(result.changed, false);
});

test('空的 ## 清单 + 正文里有清单：把正文清单原样填进那一节，不退 3', () => {
  const original = [
    '# 半成品文档',
    '',
    '## 清单',
    '',
    '## 背景',
    '',
    '- [x] 甲',
    '- [ ] 乙',
    '',
  ].join('\n');
  const result = adoptDocument(original, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.from, 'section-fill');
  assert.equal(result.source.count, 2);

  const doc = parseDocument(result.content);
  assert.equal(doc.counts.total, 2);
  assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [x] 甲', '- [ ] 乙']);

  // 这一种是「插进原文已有的小节里」，所以原文不是后缀，但每一行仍按原顺序逐字节出现。
  const outputLines = result.content.split('\n');
  let cursor = 0;
  for (const line of original.split('\n')) {
    while (cursor < outputLines.length && outputLines[cursor] !== line) cursor += 1;
    assert.ok(cursor < outputLines.length, `原文这一行没有按顺序出现：${line}`);
    cursor += 1;
  }
  const headingIndex = outputLines.indexOf('## 清单');
  assert.deepEqual(outputLines.slice(headingIndex + 2, headingIndex + 4), ['- [x] 甲', '- [ ] 乙']);
});

test('状态块写坏了：只重写状态块，正文与清单一行不动', () => {
  const broken = [
    '<!-- round-loop',
    'format: 99',
    'state: ready',
    '-->',
    '',
    '## 目标',
    '',
    '- 目标。',
    '',
    '## 清单',
    '',
    '- [x] 甲',
    '- [ ] 乙',
    '',
    '## 轮次记录',
    '',
    '- 一条记录',
    '',
  ].join('\n');

  const result = adoptDocument(broken, { now: new Date('2026-11-21T08:00:00Z') });
  assert.equal(result.exitCode, 0);
  assert.equal(result.repairedBlock, true);
  assert.equal(result.wroteBlock, true);
  assert.match(result.content, /^<!-- round-loop\nformat: 2\nstate: blocked\n/);
  // 原有正文按原顺序逐字节保留；缺的 ## 已归档插在 ## 轮次记录 之前，不搬动任何已有行。
  const outputLines = result.content.split('\n');
  let cursor = 0;
  for (const line of broken.slice(broken.indexOf('## 目标')).split('\n')) {
    while (cursor < outputLines.length && outputLines[cursor] !== line) cursor += 1;
    assert.ok(cursor < outputLines.length, `原文这一行没有按顺序出现：${line}`);
    cursor += 1;
  }
  const doc = parseDocument(result.content);
  assert.equal(doc.block.state, 'blocked');
  assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [x] 甲', '- [ ] 乙']);
  assert.equal(doc.sections['已归档'].present, true);
  assert.equal(doc.progress.archivedTotal, 0);
});

test('CLI --json 给出 checklist 来源与插入的小节', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('with-checklist.md', workspace);
    const result = runCli(['adopt', target, '--dry-run', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.checklist.count, 12);
    assert.equal(payload.checklist.startLine, 40);
    assert.deepEqual(payload.insertedSections, ['目标', '清单', '已归档', '轮次记录']);
    assert.equal(payload.written, false);
    assert.ok(payload.diff.includes('state: blocked'));
  } finally {
    workspace.cleanup();
  }
});

// ---------- 调用方给清单（本次 change 新增） ----------

const T0 = new Date('2026-11-21T08:00:00Z');

test('清单优先级 ①：文档 ## 清单 已有条目时，调用方给的整份被忽略', () => {
  const text = taskDoc({ state: 'blocked', round: 2, items: ['- [x] 甲', '- [ ] 乙', '- [ ] 丙'] });
  const provided = Array.from({ length: 9 }, (_, index) => ({ text: `调用方 ${index + 1}`, checked: false }));

  const result = adoptDocument(text, { now: T0, items: provided });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.from, 'section');
  assert.equal(result.source.count, 3);
  assert.equal(result.ignoredItems, 9, 'ignoredItems 必须等于调用方给的条数');
  assert.equal(result.content, text, '已有清单的文档一个字节都不该改');
  assert.match(result.notes.join('\n'), /调用方给的 9 条被忽略/);
});

test('清单优先级 ②：正文里有清单时，调用方给的清单仍然优先', () => {
  const original = ['# 计划', '', '- [x] 正文里的甲', '- [ ] 正文里的乙', ''].join('\n');
  const provided = [
    { text: '调用方甲', checked: true },
    { text: '调用方乙', checked: false },
  ];
  const result = adoptDocument(original, { now: T0, items: provided });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.from, 'items');
  assert.equal(result.source.count, 2);
  assert.equal(result.ignoredItems, 0);
  assert.equal(result.provided.checked, 1);

  const doc = parseDocument(result.content);
  assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [x] 调用方甲', '- [ ] 调用方乙']);
  assert.equal(result.content.endsWith(original), true, '原文整段沉在插入内容之后，逐字节不变');
});

test('清单优先级 ③：调用方没给、正文也没有时，仍然是退出 3', () => {
  const result = adoptDocument('# 一份计划\n\n只有正文，没有任何勾选项。\n', { now: T0 });
  assert.equal(result.exitCode, 3);
  assert.match(result.message, /需要人给一份清单/);
  assert.deepEqual(result.suspect, []);
});

test('调用方清单落盘：顺序、文本、勾选原样，一行一项', () => {
  const original = '# 计划\n\n正文。\n';
  const result = adoptDocument(original, {
    now: T0,
    items: [
      { text: '建 package.json', checked: true },
      { text: '实现 adopt', checked: false },
      { text: '写 README', checked: false },
    ],
  });
  assert.equal(result.exitCode, 0);
  const lines = result.content.split('\n');
  const start = lines.indexOf('## 清单');
  assert.deepEqual(lines.slice(start + 2, start + 5), [
    '- [x] 建 package.json',
    '- [ ] 实现 adopt',
    '- [ ] 写 README',
  ]);
  assert.equal(parseDocument(result.content).counts.done, 1);
});

test('调用方清单：空条目整份拒绝（退出 1），文件一个字节不动', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    const original = '# 计划\n\n正文。\n';
    writeFile(target, original);
    const before = fileFootprint(target);
    writeFile(workspace.path('items.txt'), '- [ ] 一\n- [x]\n- [ ] 三\n');

    const result = runCli(['adopt', target, '--items', workspace.path('items.txt')]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /第 2 条清单是空的/);
    assert.deepEqual(fileFootprint(target), before);

    const core = adoptDocument(original, { now: T0, items: [{ text: '一' }, { text: '   ' }] });
    assert.equal(core.exitCode, 1);
    assert.equal(core.content, undefined, '整份拒绝时不产出任何内容');
  } finally {
    workspace.cleanup();
  }
});

test('调用方清单是空的（0 条）：退出 1，文件不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, '# 计划\n\n正文。\n');
    const before = fileFootprint(target);
    writeFile(workspace.path('items.txt'), '\n\n  \n');

    const result = runCli(['adopt', target, '--items', workspace.path('items.txt')]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /清单不能为空/);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('调用方清单文件读不到：退出 1，文档一个字节不改', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, '# 计划\n\n正文。\n');
    const before = fileFootprint(target);
    const result = runCli(['adopt', target, '--items', workspace.path('没有这个文件.txt')]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /读不到清单文件/);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('空的 ## 清单 + 调用方给的清单：原样填进那一节，其余字节不变', () => {
  const original = ['# 半成品', '', '## 清单', '', '## 背景', '', '正文一行。', ''].join('\n');
  const result = adoptDocument(original, {
    now: T0,
    items: Array.from({ length: 6 }, (_, index) => ({ text: `第 ${index + 1} 条`, checked: index < 2 })),
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.source.from, 'items');
  assert.equal(parseDocument(result.content).checklist.items.length, 6);

  const lines = result.content.split('\n');
  const heading = lines.indexOf('## 清单');
  assert.deepEqual(lines.slice(heading + 2, heading + 8), [
    '- [x] 第 1 条',
    '- [x] 第 2 条',
    '- [ ] 第 3 条',
    '- [ ] 第 4 条',
    '- [ ] 第 5 条',
    '- [ ] 第 6 条',
  ]);
  // 其余行按原顺序逐字节出现
  let cursor = 0;
  for (const line of original.split('\n')) {
    while (cursor < lines.length && lines[cursor] !== line) cursor += 1;
    assert.ok(cursor < lines.length, `原文这一行没有按顺序出现：${line}`);
    cursor += 1;
  }
});

test('调用方清单 + 已经是目标格式：第二次一个字节不变（幂等）', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, '# 计划\n\n正文。\n');
    writeFile(workspace.path('items.txt'), '[x] 一\n- [ ] 二\n三\n');

    assert.equal(runCli(['adopt', target, '--items', workspace.path('items.txt')]).code, 0);
    const afterFirst = fileFootprint(target);
    const firstText = readFile(target);
    assert.equal(parseDocument(firstText).counts.total, 3);
    assert.equal(parseDocument(firstText).counts.done, 1);

    const second = runCli(['adopt', target, '--items', workspace.path('items.txt')]);
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, /一个字节都没改/);
    assert.deepEqual(fileFootprint(target), afterFirst);
  } finally {
    workspace.cleanup();
  }
});

test('调用方清单 CLI --json：checklist.from=items、provided 计数、suspect 为空数组', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, '# 计划\n\n正文。\n');
    writeFile(workspace.path('items.txt'), '- [x] 一\n- [ ] 二\n');
    const result = runCli(['adopt', target, '--items', workspace.path('items.txt'), '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.checklist.from, 'items');
    assert.equal(payload.checklist.count, 2);
    assert.equal(payload.provided.count, 2);
    assert.equal(payload.provided.checked, 1);
    assert.equal(payload.ignoredItems, 0);
    assert.deepEqual(payload.suspect, []);
    assert.equal(payload.written, true);
  } finally {
    workspace.cleanup();
  }
});

// ---------- suspect：像清单但不会被算的行 ----------

test('suspect：星号清单逐行报行号与原因，且退出 3、一个字节不改', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, ['# 星号清单', '', '* [ ] 第一件事', '* [x] 第二件事', ''].join('\n'));
    const before = fileFootprint(target);

    const result = runCli(['adopt', target, '--dry-run']);
    assert.equal(result.code, 3);
    assert.match(result.stderr, /第 3 行看起来是清单但不会被算（列表符不是 -）/);
    assert.match(result.stderr, /第 4 行看起来是清单但不会被算（列表符不是 -）/);
    assert.match(result.stderr, /需要人给一份清单/);
    assert.deepEqual(fileFootprint(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('suspect：缩进子项、有序列表、表格勾选、缺空格的写法各给出行号与原因', () => {
  const text = [
    '# 各种像清单的写法', // 1
    '', // 2
    '- [ ] 顶格一项', // 3
    '  - [ ] 缩进子项', // 4
    '1. [ ] 有序列表', // 5
    '', // 6
    '| 编号 | 状态 |', // 7
    '| A-1 | [x] 已完成 |', // 8
    '', // 9
    '-[] 少了空格', // 10
    '', // 11
  ].join('\n');
  const result = adoptDocument(text, { now: T0 });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(
    result.suspect.map((row) => [row.line, row.reason]),
    [
      [4, '缩进子项，只认顶格'],
      [5, '有序列表不会被算'],
      [8, '表格里的勾选不会被算'],
      [10, '写法不对，只认顶格 - [ ] / - [x]'],
    ],
  );
  // 只报不改：正文的每一行都还在
  for (const line of text.split('\n')) assert.ok(result.content.includes(line), `行丢了：${line}`);
});

test('suspect：干净的文档给空数组', () => {
  const result = adoptDocument(readFixture('ready.md'), { now: T0 });
  assert.deepEqual(result.suspect, []);
});

test('suspect：adopt --json 里带 line / text / reason', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plan.md');
    writeFile(target, '# 计划\n\n* [ ] 星号一项\n');
    const payload = JSON.parse(runCli(['adopt', target, '--json']).stdout);
    assert.equal(payload.exitCode, 3);
    assert.equal(payload.ok, false);
    assert.equal(payload.suspect.length, 1);
    assert.equal(payload.suspect[0].line, 3);
    assert.equal(payload.suspect[0].text, '* [ ] 星号一项');
    assert.equal(payload.suspect[0].reason, '列表符不是 -');
  } finally {
    workspace.cleanup();
  }
});

test('调用方清单 + 文档已有清单：ignoredItems 计数进 --json', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    writeFile(workspace.path('items.txt'), '- [ ] 一\n- [ ] 二\n- [ ] 三\n');
    const payload = JSON.parse(runCli(['adopt', target, '--items', workspace.path('items.txt'), '--json']).stdout);
    assert.equal(payload.checklist.count, 5, 'ready.md 里已有的 5 条不变');
    assert.equal(payload.ignoredItems, 3);
    assert.equal(parseDocument(readFile(target)).counts.total, 5);
  } finally {
    workspace.cleanup();
  }
});
