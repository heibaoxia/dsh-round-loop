// 1.1 验收：会话状态归一化与文档/会话对齐判定的完整矩阵。
//
// 纯函数，不起 DSH：假样本直接喂进去。矩阵按设计文档的对照表来：
//   none / active / inactive / unknown 四种会话状态 × running / worked / closing / ready / done / blocked。
// 主判据只有 active：running、pendingInput、queue 都只能改细节文案，不能把活动会话判成停止。

import test from 'node:test';
import assert from 'node:assert/strict';

import fs from 'node:fs';

import {
  alignmentOf,
  docStageOf,
  monitorOf,
  normalizeSession,
  sessionDetail,
  SESSION_STATUS,
} from '../lib/core/session-monitor.mjs';
import { parseDocument } from '../lib/core/doc.mjs';
import { inspect, makeDoc, makeRunner, saveConfig, stampState, tempDir } from './runner-helpers.mjs';

const activeSample = (extra = {}) => ({
  ok: true,
  at: Date.UTC(2026, 10, 25, 8, 0, 0),
  state: { active: true, running: false, queue: null, pendingInput: [], ...extra },
});

const inactiveSample = () => ({
  ok: true,
  at: Date.UTC(2026, 10, 25, 8, 0, 0),
  state: { active: false, running: false, queue: null, pendingInput: [] },
});

test('归一化：还没采样 → unknown，不是停止', () => {
  for (const sample of [null, undefined]) {
    const session = normalizeSession(sample);
    assert.equal(session.status, SESSION_STATUS.UNKNOWN);
    assert.equal(session.detail, '正在读取会话状态');
    assert.equal(session.sampleAt, 0);
  }
});

test('归一化：active 是主判据，running 只做细节', () => {
  const running = normalizeSession(activeSample({ running: true }));
  assert.equal(running.status, SESSION_STATUS.ACTIVE);
  assert.equal(running.detail, '正在执行');

  // 等 Subagent：running 已经是 false，但 active 还是 true —— 仍然是运行中。
  const subagent = normalizeSession(activeSample({ running: false }));
  assert.equal(subagent.status, SESSION_STATUS.ACTIVE);
  assert.notEqual(subagent.detail, '当前没有活动 Agent（不等于会话永久停止）');
  assert.equal(subagent.detail, '活动但空闲');
});

test('归一化：待输入、排队消息都不否定活动状态', () => {
  const question = normalizeSession(activeSample({ pendingInput: ['question'] }));
  assert.equal(question.status, SESSION_STATUS.ACTIVE);
  assert.equal(question.detail, '等待输入');

  const approval = normalizeSession(activeSample({ pendingInput: ['approval'] }));
  assert.equal(approval.status, SESSION_STATUS.ACTIVE);
  assert.equal(approval.detail, '等待审批');

  const queued = normalizeSession(
    activeSample({ queue: [{ id: 'q1', placement: 'queued', content: [] }] }),
  );
  assert.equal(queued.status, SESSION_STATUS.ACTIVE);
  assert.equal(queued.queueCount, 1);
  assert.equal(queued.detail, '有排队消息');

  // 既在跑又有待处理输入：活动状态不变，细节按待输入说。
  const both = normalizeSession(activeSample({ running: true, pendingInput: ['question'] }));
  assert.equal(both.status, SESSION_STATUS.ACTIVE);
  assert.equal(both.detail, '等待输入');
});

test('归一化：active: false → inactive（未活动，不是已停止）', () => {
  const session = normalizeSession(inactiveSample());
  assert.equal(session.status, SESSION_STATUS.INACTIVE);
  assert.equal(session.detail, '当前没有活动 Agent（不等于会话永久停止）');
  assert.ok(!session.detail.includes('已停止'));
});

test('归一化：读失败 → unknown，明确 not-found → inactive', () => {
  const failed = normalizeSession({ ok: false, at: 1, code: 'session/timeout', error: '读会话状态超过 1000 毫秒' });
  assert.equal(failed.status, SESSION_STATUS.UNKNOWN);
  assert.match(failed.detail, /读不到会话状态/);

  const missing = normalizeSession({ ok: false, at: 1, code: 'session/not-found', error: 'session "x" not found' });
  assert.equal(missing.status, SESSION_STATUS.INACTIVE);

  const empty = normalizeSession({ ok: true, at: 1, state: null });
  assert.equal(empty.status, SESSION_STATUS.UNKNOWN);

  const unknown = normalizeSession({ ok: false, at: 1, code: '', error: '' });
  assert.equal(unknown.status, SESSION_STATUS.UNKNOWN);
});

test('文档阶段文案：六态各有各的名字', () => {
  assert.equal(docStageOf('ready').text, '等待下一轮');
  assert.equal(docStageOf('running').text, '进行中');
  assert.equal(docStageOf('worked').text, '等待静默');
  assert.equal(docStageOf('closing').text, '收尾处理中');
  assert.equal(docStageOf('done').text, '已完成');
  assert.equal(docStageOf('blocked').text, '已阻塞');
  assert.equal(docStageOf('').text, '没有状态块');
  assert.equal(docStageOf('weird').text, 'weird');
});

test('对齐：running 的三条分支（没会话 / 活动 / 未活动）', () => {
  const creating = alignmentOf({ state: 'running', round: 1, sessionId: '', session: { status: 'none' } });
  assert.equal(creating.code, 'creating');
  assert.equal(creating.text, '正在创建本轮会话');
  assert.equal(creating.attention, false);
  assert.match(creating.hint, /第 1 轮/);

  const normal = alignmentOf({ state: 'running', round: 1, sessionId: 's1', session: { status: 'active' } });
  assert.equal(normal.code, 'normal');
  assert.equal(normal.text, '对齐正常');
  assert.equal(normal.attention, false);

  const mismatch = alignmentOf({ state: 'running', round: 2, sessionId: 's1', session: { status: 'inactive' } });
  assert.equal(mismatch.code, 'mismatch');
  assert.equal(mismatch.text, '文档与会话未对齐');
  assert.equal(mismatch.attention, true);
  assert.match(mismatch.hint, /不会自动处理/);
  assert.match(mismatch.hint, /重跑这一轮/);
});

test('对齐：running + 会话状态未知 → 未知，不等于停止', () => {
  const result = alignmentOf({ state: 'running', round: 1, sessionId: 's1', session: { status: 'unknown' } });
  assert.equal(result.code, 'unknown');
  assert.equal(result.text, '会话状态未知');
  assert.equal(result.attention, true);
  assert.match(result.hint, /未知不等于停止/);
});

test('对齐：worked / closing 会话不活动也只算等收尾，不算未对齐', () => {
  for (const state of ['worked', 'closing']) {
    const result = alignmentOf({ state, round: 1, sessionId: 's1', session: { status: 'inactive' } });
    assert.equal(result.code, 'settling', state);
    assert.equal(result.attention, false);
    assert.match(result.hint, /等待静默 \/ 收尾处理中/);
  }
});

test('对齐：ready / done / blocked 三个非运行阶段', () => {
  const waiting = alignmentOf({ state: 'ready', round: 3, sessionId: '', session: { status: 'none' } });
  assert.equal(waiting.code, 'waiting');
  assert.equal(waiting.text, '等待下一轮');
  assert.match(waiting.hint, /等待第 3 轮开始/);

  const done = alignmentOf({ state: 'done', round: 5, sessionId: '', session: { status: 'none' } });
  assert.equal(done.code, 'done');
  assert.equal(done.text, '已完成');

  const blocked = alignmentOf({ state: 'blocked', round: 2, sessionId: 's9', session: { status: 'active' } });
  assert.equal(blocked.code, 'blocked');
  assert.equal(blocked.text, '已阻塞');
  assert.equal(blocked.attention, false);
});

test('视图：ready 不把旧会话挂到下一轮', () => {
  const monitor = monitorOf({
    state: 'ready',
    round: 2,
    sessionId: 'old-session',
    sample: activeSample(),
  });
  assert.equal(monitor.docStage.text, '等待下一轮');
  assert.equal(monitor.sessionId, '');
  assert.equal(monitor.session.status, SESSION_STATUS.NONE);
  assert.equal(monitor.session.label, '无当前会话');
  assert.equal(monitor.alignment.code, 'waiting');
});

test('视图：done 不显示运行中的会话', () => {
  const monitor = monitorOf({ state: 'done', round: 5, sessionId: 'old-session', sample: activeSample() });
  assert.equal(monitor.alignment.code, 'done');
  assert.equal(monitor.session.label, '无当前会话');
  assert.equal(monitor.sampledAt, '');
});

test('视图：blocked 同时保留阻塞阶段与会话状态', () => {
  const monitor = monitorOf({ state: 'blocked', round: 2, sessionId: 's1', sample: activeSample({ running: true }) });
  assert.equal(monitor.docStage.text, '已阻塞');
  assert.equal(monitor.session.status, SESSION_STATUS.ACTIVE);
  assert.equal(monitor.session.label, '运行中');
  assert.equal(monitor.session.detail, '正在执行');
  assert.equal(monitor.alignment.text, '已阻塞');
});

test('视图：运行中的完整对照（轮号 / 文档阶段 / 会话阶段 / 对齐 / 采样时间）', () => {
  const monitor = monitorOf({
    state: 'running',
    round: 4,
    sessionId: 'session-1',
    sample: activeSample({ running: true }),
  });
  assert.equal(monitor.round, 4);
  assert.equal(monitor.docState, 'running');
  assert.equal(monitor.docStage.text, '进行中');
  assert.equal(monitor.sessionId, 'session-1');
  assert.equal(monitor.session.label, '运行中');
  assert.equal(monitor.session.detail, '正在执行');
  assert.equal(monitor.alignment.text, '对齐正常');
  assert.equal(monitor.sampledAt, '2026-11-25T08:00:00.000Z');
});

test('视图：未对齐是可见的，但没有任何处置入口', () => {
  const monitor = monitorOf({ state: 'running', round: 1, sessionId: 's1', sample: inactiveSample() });
  assert.equal(monitor.session.label, '未活动');
  assert.equal(monitor.alignment.text, '文档与会话未对齐');
  assert.equal(monitor.alignment.attention, true);
  // 视图里只有展示字段：没有状态、没有动作、没有重试。
  assert.deepEqual(
    Object.keys(monitor).sort(),
    ['alignment', 'docStage', 'docState', 'round', 'sampledAt', 'session', 'sessionId'],
  );
});

test('视图：未知样本只显示未知，不显示停止', () => {
  const monitor = monitorOf({ state: 'running', round: 1, sessionId: 's1', sample: null });
  assert.equal(monitor.session.label, '会话状态未知');
  assert.equal(monitor.alignment.text, '会话状态未知');
  assert.notEqual(monitor.session.label, '已停止');
});

test('细节文案：没有会话时不说「运行中」也不说「已停止」', () => {
  assert.equal(sessionDetail({ status: 'none' }), '这一轮没有绑定会话');
  assert.equal(sessionDetail({ status: 'unknown' }), '正在读取会话状态');
  assert.equal(sessionDetail({ status: 'unknown', error: 'boom' }), '读不到会话状态（boom）');
});

// ---------- runner：ticker 里的被动采样 ----------

/** 一份 running 文档：状态块里绑一个会话，面板要读的就是它。 */
function runningScenario(options = {}) {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', {
    state: 'running',
    round: 0,
    items: ['- [ ] 一'],
  });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = 0;
    model.session = options.session ?? 'session-live';
    model.owner = null;
  });
  saveConfig(workspace.configDir, docPath, {});
  return { workspace, docPath };
}

test('ticker 采样：用内容里的 session 读被动状态，只生成对照视图', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const before = fs.readFileSync(docPath);
    const { runner, calls } = makeRunner({
      configDir: workspace.configDir,
      controller: { state: { cursor: 7, active: true, running: true, queue: [], pendingInput: [] } },
    });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait');
    assert.deepEqual(calls.state[0], { sessionId: 'session-live' }, '读的是文档当前绑定的那个会话');
    assert.equal(calls.create.length, 0, '采样不许开对话');
    assert.equal(calls.prompt.length, 0, '采样不许发消息');
    assert.equal(fs.readFileSync(docPath).equals(before), true, '采样一个字节都不许写');
    assert.equal(inspect(docPath).state, 'running', '采样不许改进度');

    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.round, 1);
    assert.equal(monitor.docStage.text, '进行中');
    assert.equal(monitor.sessionId, 'session-live');
    assert.equal(monitor.session.status, SESSION_STATUS.ACTIVE);
    assert.equal(monitor.session.detail, '正在执行');
    assert.equal(monitor.alignment.text, '对齐正常');
    assert.ok(monitor.sampledAt, '要有采样时间');
  } finally {
    workspace.cleanup();
  }
});

test('ticker 采样：宿主说会话不存在 → inactive + 未对齐，文档不改', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const before = fs.readFileSync(docPath);
    const { runner } = makeRunner({
      configDir: workspace.configDir,
      controller: { stateError: 'session "session-live" not found', stateErrorCode: 'session/not-found' },
    });
    await runner.tickOne(docPath);

    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.session.status, SESSION_STATUS.INACTIVE);
    assert.equal(monitor.session.label, '未活动');
    assert.equal(monitor.alignment.code, 'mismatch');
    assert.equal(monitor.alignment.attention, true);
    assert.equal(fs.readFileSync(docPath).equals(before), true, '未对齐只提示，不改文档');
    assert.equal(inspect(docPath).state, 'running');
  } finally {
    workspace.cleanup();
  }
});

test('ticker 采样：读失败只生成 unknown，不写状态、不重试', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const before = fs.readFileSync(docPath);
    const { runner, calls } = makeRunner({
      configDir: workspace.configDir,
      controller: { stateError: 'boom' },
    });
    const first = await runner.tickOne(docPath);
    assert.equal(first.action, 'wait');
    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.session.status, SESSION_STATUS.UNKNOWN);
    assert.equal(monitor.alignment.text, '会话状态未知');
    assert.equal(calls.state.length, 1);
    assert.equal(calls.create.length, 0);
    assert.equal(calls.prompt.length, 0);
    assert.equal(fs.readFileSync(docPath).equals(before), true);
  } finally {
    workspace.cleanup();
  }
});

test('ticker 采样：读超时也是 unknown，未知不等于停止', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const { runner } = makeRunner({
      configDir: workspace.configDir,
      sessionSampleTimeoutMs: 10,
      controller: {
        stateDelay: 300,
        state: { cursor: 1, active: true, running: true, queue: [], pendingInput: [] },
      },
    });
    await runner.tickOne(docPath);

    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.session.status, SESSION_STATUS.UNKNOWN);
    assert.equal(monitor.session.label, '会话状态未知');
    assert.match(monitor.session.detail, /读不到会话状态/);
    assert.equal(inspect(docPath).state, 'running');
  } finally {
    workspace.cleanup();
  }
});

test('ticker 采样：宿主没有 sessionController.state → unknown，不抛', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const { runner } = makeRunner({
      configDir: workspace.configDir,
      controllerBundle: { controller: { async create() {}, async prompt() {} }, calls: {} },
    });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait');
    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.session.status, SESSION_STATUS.UNKNOWN);
    assert.match(monitor.session.detail, /sessionController\.state/);
    assert.equal(inspect(docPath).state, 'running');
  } finally {
    workspace.cleanup();
  }
});

test('绑定依据：会话换了就不再沿用旧样本', async () => {
  const { workspace, docPath } = runningScenario();
  try {
    const { runner, calls } = makeRunner({
      configDir: workspace.configDir,
      controller: { state: { active: true, running: true, queue: null, pendingInput: [] } },
    });
    await runner.tickOne(docPath);
    assert.equal(runner.snapshot(docPath).monitor.session.status, SESSION_STATUS.ACTIVE);

    // 文档换绑到另一个会话：旧样本不许冒充新一轮的会话。
    stampState(docPath, (model) => {
      model.session = 'session-next';
    });
    const stale = runner.snapshot(docPath).monitor;
    assert.equal(stale.sessionId, 'session-next');
    assert.equal(stale.session.status, SESSION_STATUS.UNKNOWN);

    await runner.tickOne(docPath);
    assert.equal(calls.state.at(-1).sessionId, 'session-next');
    assert.equal(runner.snapshot(docPath).monitor.session.status, SESSION_STATUS.ACTIVE);
  } finally {
    workspace.cleanup();
  }
});

test('ready / done 不采样也不绑定旧会话', async () => {
  const workspace = tempDir();
  try {
    const readyPath = makeDoc(workspace.dir, 'ready.md', { state: 'ready', round: 2, items: ['- [ ] 一'] });
    stampState(readyPath, (model) => {
      model.state = 'ready';
      model.round = 2;
      model.session = 'old-session';
    });
    const donePath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 2, items: ['- [x] 一'] });
    stampState(donePath, (model) => {
      model.state = 'done';
      model.round = 2;
      model.session = 'old-session';
    });
    saveConfig(workspace.configDir, readyPath, {});
    saveConfig(workspace.configDir, donePath, {});
    const { runner, calls } = makeRunner({
      configDir: workspace.configDir,
      controller: { state: { active: true, running: true, queue: null, pendingInput: [] } },
    });

    await runner.tickOne(donePath);

    const doneMonitor = runner.snapshot(donePath).monitor;
    assert.equal(doneMonitor.session.status, SESSION_STATUS.NONE);
    assert.equal(doneMonitor.session.label, '无当前会话');
    assert.equal(doneMonitor.alignment.code, 'done');
    assert.equal(doneMonitor.sessionId, '');
    assert.equal(calls.state.length, 0, 'done 不去读会话');

    // ready 不进 tickOne（那会真的开一轮）：直接问采样器，同样不许去读旧会话。
    const readyDoc = parseDocument(fs.readFileSync(readyPath, 'utf8'));
    await runner._internal.sampleSession(readyPath, readyDoc);
    assert.equal(calls.state.length, 0, 'ready 也不去读旧会话');

    const readyMonitor = runner.snapshot(readyPath).monitor;
    assert.equal(readyMonitor.session.status, SESSION_STATUS.NONE);
    assert.equal(readyMonitor.alignment.code, 'waiting');
    assert.equal(readyMonitor.sessionId, '');
  } finally {
    workspace.cleanup();
  }
});

test('worked + 会话未活动：只显示等收尾，不算未对齐', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'worked.md', { state: 'worked', round: 1, items: ['- [x] 一', '- [ ] 二'] });
    stampState(docPath, (model) => {
      model.state = 'worked';
      model.round = 1;
      model.session = 'session-live';
      model.baseline = 'ffffffffffffffff';
    });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', settleSeconds: 60 });
    const { runner } = makeRunner({
      configDir: workspace.configDir,
      controller: { state: { active: false, running: false, queue: null, pendingInput: [] } },
    });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    const monitor = runner.snapshot(docPath).monitor;
    assert.equal(monitor.docStage.text, '等待静默');
    assert.equal(monitor.session.label, '未活动');
    assert.equal(monitor.alignment.code, 'settling');
    assert.equal(monitor.alignment.attention, false);
    assert.equal(inspect(docPath).state, 'worked');
  } finally {
    workspace.cleanup();
  }
});
