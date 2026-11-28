// runner 收尾事务：自动归档、一次原子写、假完成不归档、gate 前后并发安全。
//
// 验收任务 4.3 / 4.4。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import {
  inspect,
  makeDoc,
  makeReadOnly,
  makeRunner,
  saveConfig,
  stampState,
  tempDir,
} from './runner-helpers.mjs';
import { readText } from '../lib/fsutil.mjs';

const NODE = `"${process.execPath}"`;
const TEMPLATES = { open: '推进 {{doc}} 第 {{round}} 轮', close: '收尾 {{doc}}', settleSeconds: 0 };

function readDoc(docPath) {
  return parseDocument(readText(docPath));
}

function recordLines(doc) {
  const section = doc.sections['轮次记录'];
  if (!section?.present) return [];
  const lines = [];
  for (let index = section.startIndex; index < section.endIndex; index += 1) {
    if (doc.lines[index].text.trim().startsWith('- ')) lines.push(doc.lines[index].text);
  }
  return lines;
}

function start(workspace, docPath, settings = {}) {
  saveConfig(workspace.configDir, docPath, { ...TEMPLATES, ...settings });
  return makeRunner({ configDir: workspace.configDir });
}

async function openRound(runner, docPath) {
  const result = await runner.tickOne(docPath);
  assert.equal(result.action, 'opened', JSON.stringify(result));
  return result;
}

function agentEdits(docPath, edits) {
  let text = readText(docPath);
  for (const [from, to] of edits) {
    assert.ok(text.includes(from), `夹具里没有这一行：${from}`);
    text = text.replace(from, to);
  }
  fs.writeFileSync(docPath, text, 'utf8');
  stampState(docPath, (model) => {
    model.state = 'worked';
  });
}

async function finishRound(runner, docPath) {
  assert.equal((await runner.tickOne(docPath)).action, 'closing', 'worked 安静后应先发收尾句');
  return runner.tickOne(docPath);
}

test('中间轮：把本轮全部已勾项移进 ## 已归档，状态回到 ready，写一次原子事务', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [x] 二', '- [ ] 三', '- [ ] 四', '- [ ] 五'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);
    assert.equal(readDoc(docPath).block.progressBaseline, '2/5', '开轮时写入本轮进度基线');

    agentEdits(docPath, [
      ['- [ ] 三', '- [x] 三'],
      ['- [ ] 四', '- [x] 四'],
    ]);
    const result = await finishRound(runner, docPath);
    assert.equal(result.action, 'ready', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'ready');
    assert.equal(doc.block.round, 1);
    assert.equal(doc.block.session, null, '收尾要清掉会话');
    assert.equal(doc.block.extras.active, undefined);
    assert.equal(doc.block.extras.activeSince, undefined);

    assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [ ] 五']);
    assert.deepEqual(doc.archive.items.map((item) => item.raw), ['- 一', '- 二', '- 三', '- 四']);
    assert.equal(doc.progress.archivedTotal, 4);
    assert.equal(doc.progress.completedTotal, 4);
    assert.equal(doc.progress.planTotal, 5);
    assert.equal(doc.block.progressBaseline, '4/5');
    assert.equal(doc.block.archiveHash, doc.archiveHash);
    assert.equal(doc.block.baseline, doc.hash);
    assert.match(recordLines(doc).at(-1), /第 1 轮 · 清单 4\/5 .*归档 4 项 .*→ ready/);
    assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
  } finally {
    workspace.cleanup();
  }
});

test('最后一轮：归档后活跃清单清空 → done，进度基线清掉', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);
    agentEdits(docPath, [['- [ ] 二', '- [x] 二']]);
    const result = await finishRound(runner, docPath);
    assert.equal(result.action, 'done', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'done');
    assert.equal(doc.block.session, null);
    assert.equal(doc.checklist.items.length, 0);
    assert.equal(doc.progress.archivedTotal, 2);
    assert.equal(doc.block.progressBaseline, null);
    assert.match(recordLines(doc).at(-1), /归档 2 项 .*→ done/);
    assert.equal(checkDocument(doc).exitCode, 0);
  } finally {
    workspace.cleanup();
  }
});

test('排了停：这一轮照常归档，收尾那一刻写 blocked(human-stop)，轮号记成这一轮', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [x] 二', '- [ ] 三', '- [ ] 四'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);
    agentEdits(docPath, [['- [ ] 三', '- [x] 三']]);

    const stopped = await runner.stop(docPath);
    assert.equal(stopped.ok, true, stopped.text);
    assert.equal(readDoc(docPath).block.extras.stopAfter, '1');

    const result = await finishRound(runner, docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.block.reason, 'human-stop');
    assert.equal(doc.block.round, 1, '这一轮确实收完了，轮号要记上（恢复后不许重跑同一个轮号）');
    assert.equal(doc.block.extras.stopAfter, undefined, '收尾事务 MUST 清掉 stopAfter');
    assert.equal(doc.block.session, null);
    assert.deepEqual(doc.checklist.items.map((item) => item.raw), ['- [ ] 四']);
    assert.deepEqual(doc.archive.items.map((item) => item.raw), ['- 一', '- 二', '- 三']);
    const records = recordLines(doc);
    assert.match(records.at(-1), /第 1 轮 .*卡住（人叫停） .*归档 3 项/);
    assert.equal(records.filter((line) => /第 1 轮/.test(line)).length, 1, '轮次记录只许一行');
    assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
  } finally {
    workspace.cleanup();
  }
});

test('排了停但这一轮做完 / 假完成：原因保留更具体的那一个，stopAfter 被忽略', async () => {
  const workspace = tempDir();
  try {
    // ① 清单清空 → done：没有下一轮可挡。
    const donePath = makeDoc(workspace.dir, 'done.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner } = start(workspace, donePath);
    await openRound(runner, donePath);
    agentEdits(donePath, [['- [ ] 二', '- [x] 二']]);
    await runner.stop(donePath);
    const done = await finishRound(runner, donePath);
    assert.equal(done.action, 'done', JSON.stringify(done));
    const doneDoc = readDoc(donePath);
    assert.equal(doneDoc.block.state, 'done');
    assert.equal(doneDoc.block.extras.stopAfter, undefined);
    assert.match(recordLines(doneDoc).at(-1), /→ done/);
    assert.doesNotMatch(recordLines(doneDoc).at(-1), /人叫停/);

    // ② 这一轮清单一行没动 → false-done 比「人叫停」更具体。
    const falsePath = makeDoc(workspace.dir, 'false.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner: second } = start(workspace, falsePath);
    await openRound(second, falsePath);
    agentEdits(falsePath, [['- [ ] 二', '- [ ] 二（换个说法）']]);
    await second.stop(falsePath);
    assert.equal(readDoc(falsePath).block.extras.stopAfter, '1');
    assert.equal((await second.tickOne(falsePath)).action, 'blocked');
    const falseDoc = readDoc(falsePath);
    assert.equal(falseDoc.block.reason, 'false-done', '排停不许把更具体的原因改成 human-stop');
    assert.equal(falseDoc.block.extras.stopAfter, undefined);
    assert.doesNotMatch(recordLines(falseDoc).at(-1), /人叫停/);
  } finally {
    workspace.cleanup();
  }
});

test('终验失败：已归档项保留，状态写 blocked，不写 done', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'closing',
      round: 0,
      items: ['- [x] 一'],
    });
    stampState(docPath, (model) => {
      model.state = 'closing';
      model.session = 'session-1';
      model.baseline = '0000000000000000';
      model.progressBaseline = '0/1';
    });
    const { runner } = start(workspace, docPath, { gate: `${NODE} -e "process.exit(3)"` });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.block.reason, 'gate-failed');
    assert.equal(doc.archive.items.length, 1, '终验没过也要保留归档结果');
    assert.equal(doc.checklist.items.length, 0);
    assert.match(recordLines(doc).at(-1), /归档 1 项/);
    assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
  } finally {
    workspace.cleanup();
  }
});

test('没有勾任何项、只追加未勾细化项：算进展，ready 但不归档', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [ ] 一', '- [ ] 二'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);
    agentEdits(docPath, [['- [ ] 二', '- [ ] 二\n- [ ] 一.1（细化）']]);
    const result = await finishRound(runner, docPath);
    assert.equal(result.action, 'ready', JSON.stringify(result));
    const doc = readDoc(docPath);
    assert.equal(doc.progress.archivedTotal, 0);
    assert.equal(doc.checklist.items.length, 3);
    assert.equal(doc.block.progressBaseline, '0/3');
    assert.doesNotMatch(recordLines(doc).at(-1), /归档/);
  } finally {
    workspace.cleanup();
  }
});

test('只改条目文字、只改正文：两个累计量没变 → blocked(false-done)，不归档', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);
    agentEdits(docPath, [
      ['- [ ] 二', '- [ ] 二（换个说法）'],
      ['- 测试夹具。', '- 测试夹具（改过的正文）。'],
    ]);
    // worked 一安静就被拦下（不必等收尾句）：两个累计量没增加。
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    const doc = readDoc(docPath);
    assert.equal(doc.block.reason, 'false-done');
    assert.equal(doc.progress.archivedTotal, 0, '假完成不许归档');
    assert.equal(doc.checklist.items.length, 2);
    assert.doesNotMatch(recordLines(doc).at(-1), /归档/);
  } finally {
    workspace.cleanup();
  }
});

test('终验运行期间文档被改（归档哈希变了）：收尾事务不写盘，下一拍重判', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'closing',
      round: 0,
      items: ['- [x] 一'],
    });
    stampState(docPath, (model) => {
      model.state = 'closing';
      model.session = 'session-1';
      model.baseline = '0000000000000000';
      model.progressBaseline = '0/1';
    });
    const script =
      `const fs=require('fs');const p='${docPath.replaceAll('\\', '/')}';` +
      `fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('## 已归档', '## 已归档\\n- 并发条目'));`;
    const { runner } = start(workspace, docPath, { gate: `${NODE} -e "${script}"` });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'cas-lost', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'closing', '并发修改后不许推进状态');
    assert.ok(doc.archive.items.some((item) => item.text === '- 并发条目'), '别人的修改要留着');
    assert.equal(doc.checklist.items.length, 1, '活跃清单不许被移走');
    assert.equal(doc.archive.items.filter((item) => item.text === '- 一').length, 0);
    assert.doesNotMatch(recordLines(doc).at(-1), /第 1 轮/);
  } finally {
    workspace.cleanup();
  }
});

test('写不进文档：收尾事务原地不动，不留下「条目移走、状态没推进」的半成品', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'closing',
      round: 0,
      items: ['- [x] 一', '- [x] 二'],
    });
    stampState(docPath, (model) => {
      model.state = 'closing';
      model.session = 'session-1';
      model.baseline = '0000000000000000';
      model.progressBaseline = '0/2';
    });
    const { runner } = start(workspace, docPath);
    const before = readText(docPath);
    const restore = makeReadOnly(docPath);
    try {
      const result = await runner.tickOne(docPath);
      assert.equal(result.action, 'write-failed', JSON.stringify(result));
      assert.equal(readText(docPath), before, '写不进去时文件和归档都要原样');
      assert.equal(inspect(docPath).state, 'closing');
      assert.equal(runner.snapshot(docPath).note?.code, 'write-fail');
    } finally {
      restore();
    }
  } finally {
    workspace.cleanup();
  }
});

test('收尾事务清掉 wait：等外部条件满足后才收尾，下一轮状态块里没有它', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner } = start(workspace, docPath);
    await openRound(runner, docPath);

    // 执行方写完 worked，并在状态块里声明一条「已经满足」的外部等待。
    agentEdits(docPath, [['- [ ] 二', '- [x] 二']]);
    stampState(docPath, (model) => {
      model.extras = { ...model.extras, wait: `${NODE} -e "process.exit(0)"` };
    });
    assert.equal(readDoc(docPath).block.extras.wait.startsWith(NODE), true, 'wait 先真的写进了状态块');

    // 条件满足了才发收尾句，下一拍收尾事务把 wait 一起清掉。
    assert.equal((await runner.tickOne(docPath)).action, 'closing');
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'done', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'done');
    assert.equal(doc.block.extras.wait, undefined, '收尾事务 MUST 清掉 wait');
    assert.equal(checkDocument(doc).exitCode, 0, JSON.stringify(checkDocument(doc).problems));
  } finally {
    workspace.cleanup();
  }
});

test('Host 重启：新 runner 从文档里的 progressBaseline 接着判，不依赖内存计数', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    const { runner: first } = start(workspace, docPath);
    await openRound(first, docPath);
    assert.equal(readDoc(docPath).block.progressBaseline, '1/2');

    agentEdits(docPath, [['- [ ] 二', '- [x] 二']]);
    // 进程重启：换一个全新的 runner（内存里没有上一拍的任何计数），只读同一份文档。
    const { runner: second } = makeRunner({ configDir: workspace.configDir });
    assert.equal((await second.tickOne(docPath)).action, 'closing');
    const result = await second.tickOne(docPath);
    assert.equal(result.action, 'done', JSON.stringify(result));

    const doc = readDoc(docPath);
    assert.equal(doc.block.state, 'done');
    assert.equal(doc.archive.items.length, 2);
  } finally {
    workspace.cleanup();
  }
});
