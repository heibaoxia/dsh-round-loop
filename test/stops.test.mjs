// 4.3 验收：四条停止条件各一个用例，写 blocked 且原因文本不同。
// 本轮加「本轮结束后停」：跑着三态只排停，ready 立刻停，收尾那一刻才写 blocked(human-stop)。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

import { reasonText } from '../lib/core/reasons.mjs';
import { parseRecords } from '../lib/core/record.mjs';
import { makeDoc, makeRunner, saveConfig, inspect, setMtime, stampState, tempDir } from './runner-helpers.mjs';
import { readText } from '../lib/fsutil.mjs';

const TEMPLATES = { open: '推进 {{doc}} 第 {{round}} 轮', close: '收尾 {{doc}}', settleSeconds: 0 };

function runningDoc(dir, { wait = null, stopAfter = null } = {}) {
  const docPath = makeDoc(dir, 'running.md', {
    state: 'running',
    round: 2,
    items: ['- [ ] 一', '- [ ] 二'],
    baseline: '1111111111111111',
    progressBaseline: '1/2',
    archiveHash: '2222222222222222',
  });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = 2;
    model.owner = 'test-host';
    model.session = 'session-live';
    model.baseline = '1111111111111111';
    model.progressBaseline = '1/2';
    model.archiveHash = '2222222222222222';
    if (wait) model.extras.wait = wait;
    if (stopAfter) model.extras.stopAfter = stopAfter;
  });
  return docPath;
}

/** 某个结构小节里的行（「逐字不变」比较用）。 */
function sectionLines(doc, name) {
  const section = doc.sections[name];
  if (!section.present) return [];
  return doc.lines.slice(section.startIndex, section.endIndex).map((line) => line.text);
}

test('跑着的时候排停：状态、轮号、两个基线、轮次记录都不动，只多一行 stopAfter', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const before = inspect(docPath);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.stop(docPath);
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /排上了/);

    const after = inspect(docPath);
    assert.equal(after.state, 'running', '跑着的时候按停不许改状态');
    assert.equal(after.block.extras.stopAfter, '1');
    assert.equal(after.block.extras.active, before.block.extras.active, '轮号不动');
    assert.equal(after.block.progressBaseline, '1/2', '进展基线不许被刷新');
    assert.equal(after.block.archiveHash, '2222222222222222', '归档哈希不许被刷新');
    assert.equal(after.block.baseline, '1111111111111111', '清单指纹不许被刷新');
    assert.equal(after.block.session, 'session-live', '会话不许删');
    assert.equal(parseRecords(after.doc).length, parseRecords(before.doc).length, '不许追加轮次记录');
    assert.equal(calls.cancel.length, 0, '不许取消这一轮');
  } finally {
    workspace.cleanup();
  }
});

test('worked 还在等外部事件：排停与清 wait 一次写入，这一轮直接进收尾', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir, { wait: 'node wait.mjs' });
    stampState(docPath, (model) => {
      model.state = 'worked';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.stop(docPath);
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /不再等外部事件/);

    const after = inspect(docPath);
    assert.equal(after.state, 'worked', '状态仍是 worked');
    assert.equal(after.block.extras.stopAfter, '1');
    assert.equal(after.block.extras.wait, undefined, 'wait 要在同一次写入里清掉');
  } finally {
    workspace.cleanup();
  }
});

test('ready：没有正在跑的轮次，立刻写 blocked(human-stop) 并追加一行', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.stop(docPath);
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /已经停住/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-stop');
    assert.equal(after.block.round, 2, '轮号不动（没有正在跑的轮次）');
    assert.match(readText(docPath), /卡住（人叫停）/);
    assert.equal(parseRecords(after.doc).length, 2, '夹具一行 + 停住一行');
  } finally {
    workspace.cleanup();
  }
});

test('blocked / done / 已经排过停：只回话，文件一个字节都不写', async () => {
  const workspace = tempDir();
  try {
    const blockedPath = makeDoc(workspace.dir, 'blocked.md', { state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一'] });
    const donePath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 1, items: [] });
    const scheduledPath = runningDoc(workspace.dir, { stopAfter: '1' });
    saveConfig(workspace.configDir, blockedPath, TEMPLATES);
    saveConfig(workspace.configDir, donePath, TEMPLATES);
    saveConfig(workspace.configDir, scheduledPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });

    const before = [blockedPath, donePath, scheduledPath].map((file) => readText(file));
    const blocked = await runner.stop(blockedPath);
    assert.match(blocked.text, /已经停着/);
    const done = await runner.stop(donePath);
    assert.match(done.text, /已经 done/);
    const scheduled = await runner.stop(scheduledPath);
    assert.match(scheduled.text, /已经排上了/);
    assert.deepEqual([blockedPath, donePath, scheduledPath].map((file) => readText(file)), before);
  } finally {
    workspace.cleanup();
  }
});

test('CAS 输掉：重读一次，按新状态改成排停', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
    const running = makeDoc(workspace.dir, 'running.md', {
      state: 'running',
      round: 2,
      items: ['- [ ] 一', '- [ ] 二'],
      owner: 'test-host',
    });
    const runningText = readText(running);
    fs.unlinkSync(running);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    // 竞争写入者：先占住写锁，等 stop 在锁上等着时把文档改成 running（像另一个 Host 开了这一轮）。
    const lock = `${docPath}.round-loop.lock`;
    const script = [
      "const fs = require('fs');",
      `fs.writeFileSync(${JSON.stringify(lock)}, '999\\n');`,
      'setTimeout(() => {',
      `  fs.writeFileSync(${JSON.stringify(docPath)}, ${JSON.stringify(runningText)});`,
      `  fs.unlinkSync(${JSON.stringify(lock)});`,
      '}, 1000);',
    ].join('');
    const helper = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    const helperDone = new Promise((resolve) => helper.on('close', resolve));
    for (let index = 0; index < 200 && !fs.existsSync(lock); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const result = await runner.stop(docPath);
    await helperDone;

    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /排上了/);
    const after = inspect(docPath);
    assert.equal(after.state, 'running', '第一次 CAS 输了，第二次按新状态排停');
    assert.equal(after.block.extras.stopAfter, '1');
    assert.equal(calls.cancel.length, 0);
  } finally {
    workspace.cleanup();
  }
});

test('强制停：跑着三态立刻 blocked(human-force-stop)，清绑定、清单与正文一字不改、会话不动', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const before = inspect(docPath);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.stop(docPath, { force: true });
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /强制停住了/);
    assert.match(result.text, /被放弃/);
    assert.match(result.text, /没有.*取消/);
    assert.match(result.text, /新会话重跑这一轮/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-force-stop');
    assert.ok(!after.block.session, 'session 要在同一次写入里清掉');
    assert.equal(after.block.round, before.block.round, 'round 不加：这一轮没算收完');
    assert.equal(after.block.extras.active, '3', '被放弃的轮号留在 active');
    assert.equal(after.block.baseline, '1111111111111111', '清单指纹不许动');
    assert.equal(after.block.progressBaseline, '1/2', '进展基线不许动');
    assert.equal(after.block.archiveHash, '2222222222222222', '归档哈希不许动');
    for (const name of ['目标', '清单', '已归档']) {
      assert.deepEqual(sectionLines(after.doc, name), sectionLines(before.doc, name), name + ' 要逐字不变');
    }
    const records = parseRecords(after.doc);
    assert.equal(records.length, parseRecords(before.doc).length + 1, '只多一行记录');
    const line = records[0].text;
    assert.match(line, /第 3 轮/);
    assert.match(line, /人强制停止/);
    assert.match(line, /running/, '记录要写清写入前的状态');
    assert.match(line, /session-live/, '记录要留旧会话 id');
    assert.equal(calls.cancel.length, 0, '不许取消会话');
    assert.equal(calls.prompt.length, 0, '不许给会话发消息');
  } finally {
    workspace.cleanup();
  }
});

test('强制停：ready 走软停的立刻停（human-stop）；blocked / done 只回话、不写盘', async () => {
  const workspace = tempDir();
  try {
    const readyPath = makeDoc(workspace.dir, 'ready.md', { state: 'ready', round: 2, items: ['- [ ] 一'] });
    const blockedPath = makeDoc(workspace.dir, 'blocked.md', { state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一'] });
    const donePath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 1, items: [] });
    saveConfig(workspace.configDir, readyPath, TEMPLATES);
    saveConfig(workspace.configDir, blockedPath, TEMPLATES);
    saveConfig(workspace.configDir, donePath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });

    const stopped = await runner.stop(readyPath, { force: true });
    assert.equal(stopped.ok, true, stopped.text);
    assert.match(stopped.text, /已经停住/);
    const readyAfter = inspect(readyPath);
    assert.equal(readyAfter.state, 'blocked');
    assert.equal(readyAfter.block.reason, 'human-stop', 'ready 没有可放弃的轮次，仍走软停');
    assert.equal(readyAfter.block.round, 2, '轮号不动');
    assert.equal(parseRecords(readyAfter.doc).length, 2, '夹具一行 + 停住一行');

    const before = [blockedPath, donePath].map((file) => readText(file));
    const blocked = await runner.stop(blockedPath, { force: true });
    assert.match(blocked.text, /已经停着/);
    const done = await runner.stop(donePath, { force: true });
    assert.match(done.text, /已经 done/);
    assert.deepEqual([blockedPath, donePath].map((file) => readText(file)), before, 'blocked / done 一个字节都不写');
  } finally {
    workspace.cleanup();
  }
});

test('强制停：已经排过停、还在等外部事件，也能立刻停住并清掉 wait / stopAfter / activeSince', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir, { wait: 'node wait.mjs', stopAfter: '1' });
    stampState(docPath, (model) => {
      model.extras.activeSince = '2026-11-30T00:00:00.000Z';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.stop(docPath, { force: true });
    assert.equal(result.ok, true, result.text);
    assert.match(result.text, /强制停住了/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-force-stop');
    assert.equal(after.block.extras.stopAfter, undefined, '排过停也要停住，并清掉 stopAfter');
    assert.equal(after.block.extras.wait, undefined);
    assert.equal(after.block.extras.activeSince, undefined);
    assert.equal(after.block.extras.active, '3');
    assert.equal(calls.cancel.length, 0);
    assert.equal(calls.prompt.length, 0);
  } finally {
    workspace.cleanup();
  }
});

test('强制停 CAS 输掉：重读一次，按新状态停住', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
    const running = makeDoc(workspace.dir, 'running.md', {
      state: 'running',
      round: 2,
      items: ['- [ ] 一', '- [ ] 二'],
      owner: 'test-host',
    });
    const runningText = readText(running);
    fs.unlinkSync(running);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    // 竞争写入者：先占住写锁，等 stop 在锁上等着时把文档改成 running（像另一个 Host 开了这一轮）。
    const lock = docPath + '.round-loop.lock';
    const script = [
      "const fs = require('fs');",
      'fs.writeFileSync(' + JSON.stringify(lock) + ", '999\\n');",
      'setTimeout(() => {',
      '  fs.writeFileSync(' + JSON.stringify(docPath) + ', ' + JSON.stringify(runningText) + ');',
      '  fs.unlinkSync(' + JSON.stringify(lock) + ');',
      '}, 1000);',
    ].join('');
    const helper = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    const helperDone = new Promise((resolve) => helper.on('close', resolve));
    for (let index = 0; index < 200 && !fs.existsSync(lock); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const result = await runner.stop(docPath, { force: true });
    await helperDone;

    assert.equal(result.ok, true, result.text);
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked', '第一次 CAS 输了，第二次按新状态强制停住');
    assert.equal(after.block.reason, 'human-force-stop');
    assert.equal(calls.cancel.length, 0);
  } finally {
    workspace.cleanup();
  }
});

test('强制停之后不自己起来：连跑两拍不动；被放弃的会话写回 worked 也只落 blocked(no-session)', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'running',
      round: 2,
      items: ['- [x] 一', '- [ ] 二', '- [ ] 三'],
      baseline: '1111111111111111',
      progressBaseline: '1/3',
    });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 2;
      model.owner = 'test-host';
      model.session = 'session-doomed';
      model.baseline = '1111111111111111';
      model.progressBaseline = '1/3';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const stopped = await runner.stop(docPath, { force: true });
    assert.equal(stopped.ok, true, stopped.text);

    for (const _ of [1, 2]) {
      const tick = await runner.tickOne(docPath);
      assert.equal(tick.action, 'noop', JSON.stringify(tick));
    }
    assert.equal(calls.create.length, 0, '强制停之后不许再建会话');
    assert.equal(calls.prompt.length, 0, '强制停之后不许再发消息');
    assert.equal(inspect(docPath).state, 'blocked');

    // 模拟被放弃的会话还在写文档：勾一项宣示「有进展」，再写 worked。
    const text = readText(docPath).replace('- [ ] 二', '- [x] 二');
    fs.writeFileSync(docPath, text, 'utf8');
    stampState(docPath, (model) => {
      model.state = 'worked';
    });

    const after = await runner.tickOne(docPath);
    assert.equal(after.action, 'blocked', JSON.stringify(after));
    assert.equal(after.reason, 'no-session');
    assert.equal(calls.create.length, 0, '没有会话就不该再开下一轮');
    assert.equal(calls.prompt.length, 0, '没有会话就不该发收尾句');
    assert.equal(inspect(docPath).state, 'blocked');
  } finally {
    workspace.cleanup();
  }
});

test('轮数上限：blocked(max-rounds)，不自动加轮', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 20, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { ...TEMPLATES, maxRounds: 20 });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(calls.create.length, 0, '到上限不该再开对话');
    const after = inspect(docPath);
    assert.equal(after.block.reason, 'max-rounds');
    assert.equal(after.block.round, 20, '不许悄悄加轮');
  } finally {
    workspace.cleanup();
  }
});

test('连续两轮空转：blocked(idle-rounds)', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 4, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'ready';
      model.round = 4;
      model.extras.idle = '2';
      model.extras.prevDone = '1';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked');
    assert.equal(inspect(docPath).block.reason, 'idle-rounds');
  } finally {
    workspace.cleanup();
  }
});

test('单轮超时：blocked(round-timeout)', async () => {
  const workspace = tempDir();
  try {
    const docPath = runningDoc(workspace.dir);
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    setMtime(docPath, Date.now() - 7 * 60 * 60 * 1000);
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(inspect(docPath).block.reason, 'round-timeout');
  } finally {
    workspace.cleanup();
  }
});

test('五条原因文本互不相同（含强制停）', () => {
  const texts = ['human-stop', 'human-force-stop', 'max-rounds', 'idle-rounds', 'round-timeout'].map(reasonText);
  assert.equal(new Set(texts).size, 5, texts.join(' / '));
  for (const text of texts) assert.ok(text.length > 0);
});
