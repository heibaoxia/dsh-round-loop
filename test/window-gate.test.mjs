// 4.1–4.3 验收：runner 每拍算窗口、窗口外不开轮、窗口结束不打断、start / snapshot 回显窗口。
//
// 时间全是固定时钟（now / clock 注入）：窗口边界要能复现，不能靠运行到点。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { writeSchedule } from '../lib/config-store.mjs';
import { inspect, makeDoc, makeRunner, saveConfig, setMtime, stampState, tempDir } from './runner-helpers.mjs';

const WINDOWS = Object.freeze({
  enabled: true,
  workday: ['12:00-13:50', '18:00-23:30'],
  weekend: [],
  holiday: ['00:00-24:00'],
  holidayDates: [],
});

/** 2026-12-02 是周三：上班日。 */
function fixedClock(hhmm) {
  const ms = new Date(`2026-12-02T${hhmm}:00`).getTime();
  return { ms, now: () => ms, clock: () => new Date(ms) };
}

function setup(options = {}) {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', options.doc ?? { state: 'ready', round: 0, items: ['- [ ] 一', '- [ ] 二'] });
  saveConfig(workspace.configDir, docPath, {
    open: '推进 {{doc}}',
    close: '收尾 {{doc}}',
    settleSeconds: 0,
    ...(options.config ?? {}),
  });
  if (options.schedule !== null) writeSchedule(options.schedule ?? WINDOWS, { dir: workspace.configDir });
  const clock = fixedClock(options.at ?? '15:00');
  setMtime(docPath, clock.ms);
  const bundle = makeRunner({ configDir: workspace.configDir, now: clock.now, clock: clock.clock });
  return { workspace, docPath, clock, ...bundle };
}

test('窗口外读到 ready：不写 running、不建会话、文档字节不变', async () => {
  const context = setup({ at: '15:00' });
  try {
    const before = fs.readFileSync(context.docPath);
    const result = await context.runner.tickOne(context.docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(context.calls.create.length, 0, '窗口外 MUST NOT 建会话');
    assert.equal(context.calls.prompt.length, 0);
    assert.equal(fs.readFileSync(context.docPath).equals(before), true, '文档一个字节都不许动');
    assert.equal(inspect(context.docPath).state, 'ready');
  } finally {
    context.workspace.cleanup();
  }
});

test('窗口内读到 ready：照旧开第 N 轮', async () => {
  const context = setup({ at: '12:00' });
  try {
    const result = await context.runner.tickOne(context.docPath);
    assert.equal(result.action, 'opened', JSON.stringify(result));
    assert.equal(result.round, 1);
    assert.equal(context.calls.create.length, 1);
    assert.equal(inspect(context.docPath).state, 'running');
  } finally {
    context.workspace.cleanup();
  }
});

test('snapshot 多发一份窗口摘要', async () => {
  const context = setup({ at: '15:00' });
  try {
    const snap = context.runner.snapshot(context.docPath);
    assert.equal(snap.ok, true);
    assert.equal(snap.window.configured, true);
    assert.equal(snap.window.open, false);
    assert.equal(snap.window.dayType, 'workday');
    assert.equal(snap.window.nextBoundary.label, '18:00');
    assert.equal(snap.window.error, '');
  } finally {
    context.workspace.cleanup();
  }
});

test('窗口结束不打断 running：状态、会话、状态块字节都不变', async () => {
  const context = setup({ at: '13:50', doc: { state: 'running', round: 2, items: ['- [ ] 一'] } });
  try {
    stampState(context.docPath, (model) => {
      model.state = 'running';
      model.round = 2;
      model.session = 'session-live';
      model.owner = 'test-host';
      model.extras.active = '3';
      model.extras.activeSince = new Date(context.clock.ms - 20 * 60_000).toISOString();
    });
    setMtime(context.docPath, context.clock.ms);
    const before = fs.readFileSync(context.docPath);

    const result = await context.runner.tickOne(context.docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(fs.readFileSync(context.docPath).equals(before), true, '窗口结束 MUST NOT 改状态块');
    assert.deepEqual(context.calls.cancel, [], '窗口结束 MUST NOT 取消会话');
    assert.equal(inspect(context.docPath).block.extras.stopAfter, undefined, '窗口结束 MUST NOT 写 stopAfter');
    assert.equal(Boolean(inspect(context.docPath).block.reason), false, '窗口结束 MUST NOT 写 blocked');
  } finally {
    context.workspace.cleanup();
  }
});

test('窗口结束后的 worked 照常收尾；收完是 ready 且仍在窗口外，下一拍不开', async () => {
  const context = setup({ at: '13:55', doc: { state: 'worked', round: 1, items: ['- [x] 一', '- [ ] 二'] } });
  try {
    stampState(context.docPath, (model) => {
      model.state = 'worked';
      model.round = 1;
      model.session = 'session-done';
      model.owner = 'test-host';
      model.extras.active = '2';
      model.extras.activeSince = new Date(context.clock.ms - 50 * 60_000).toISOString();
    });
    setMtime(context.docPath, context.clock.ms);

    const closing = await context.runner.tickOne(context.docPath);
    assert.equal(closing.action, 'closing', JSON.stringify(closing));
    assert.equal(context.calls.prompt.length, 1, '收尾句照常发');
    assert.match(context.calls.prompt[0].content[0].text, /收尾/);

    const judged = await context.runner.tickOne(context.docPath);
    assert.equal(judged.action, 'ready', JSON.stringify(judged));
    const after = inspect(context.docPath);
    assert.equal(after.state, 'ready');
    assert.equal(Boolean(after.block.reason), false, '收尾不是停住');
    assert.equal(after.block.extras.stopAfter, undefined);

    const attempted = await context.runner.tickOne(context.docPath);
    assert.equal(attempted.action, 'wait', JSON.stringify(attempted));
    assert.equal(context.calls.create.length, 0, '窗口外不开下一轮');
  } finally {
    context.workspace.cleanup();
  }
});

test('窗口开始时 blocked 不会自动恢复', async () => {
  const context = setup({ at: '12:00', doc: { state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一'] } });
  try {
    const before = fs.readFileSync(context.docPath);
    const result = await context.runner.tickOne(context.docPath);
    assert.equal(result.action, 'noop', JSON.stringify(result));
    assert.equal(fs.readFileSync(context.docPath).equals(before), true);
    assert.equal(inspect(context.docPath).state, 'blocked');
  } finally {
    context.workspace.cleanup();
  }
});

test('start：窗口外说清几点自动开跑，窗口内文案不变', async () => {
  const outside = setup({ at: '15:00' });
  try {
    const result = await outside.runner.start(outside.docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    assert.equal(result.ok, true);
    assert.match(result.text, /现在窗口外，18:00 自动开跑/);
    assert.doesNotMatch(result.text.slice(result.text.indexOf('现在窗口外')), /下一拍自动开跑/);
    assert.equal(outside.calls.create.length, 0, 'start 只是挂上，不建会话');
  } finally {
    outside.workspace.cleanup();
  }

  const inside = setup({ at: '12:30' });
  try {
    const result = await inside.runner.start(inside.docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    assert.equal(result.ok, true);
    assert.match(result.text, /下一拍自动开跑/);
    assert.doesNotMatch(result.text, /窗口外/);
  } finally {
    inside.workspace.cleanup();
  }
});

test('settingsView 带时间表原文与摘要；没有计划也能取', async () => {
  const context = setup({ at: '15:00' });
  try {
    const view = context.runner.settingsView('');
    assert.deepEqual(view.schedule, WINDOWS);
    assert.equal(view.scheduleView.open, false);
    assert.equal(view.scheduleView.nextBoundary.label, '18:00');
    assert.equal(view.plan, null);
  } finally {
    context.workspace.cleanup();
  }
});
