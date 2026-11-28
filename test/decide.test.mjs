// 2.2 验收：decide 六态各一个用例，且每个分支都给出 kind。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  decide,
  DEFAULT_SETTINGS,
  DECIDE_KINDS,
  classifyWait,
  waitViewOf,
} from '../lib/core/decide.mjs';
import { reasonText, nextStepFor } from '../lib/core/reasons.mjs';

function view(state, extra = {}) {
  return {
    state,
    round: 0,
    owner: 'host-a',
    session: 'session-1',
    baseline: 'aaaaaaaaaaaaaaaa',
    reason: null,
    hash: 'bbbbbbbbbbbbbbbb',
    total: 5,
    done: 2,
    remaining: 3,
    extras: {},
    idleMs: 0,
    ...extra,
  };
}

const NOW = Date.parse('2026-11-21T12:00:00Z');

test('ready → open；并给出第几轮', () => {
  const decision = decide(view('ready', { round: 3 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'open');
  assert.match(decision.why, /第 4 轮/);
});

test('running → wait；没超时就不动它', () => {
  const decision = decide(view('running', { idleMs: 60_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'wait');
});

test('worked 安静够了 → closing', () => {
  const decision = decide(view('worked', { idleMs: 61_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'closing');
});

test('worked 还不够安静 → wait', () => {
  assert.equal(decide(view('worked', { idleMs: 10_000 }), NOW, DEFAULT_SETTINGS).kind, 'wait');
});

test('worked 刚写完、清单还没落盘：先 wait，不判假完成', () => {
  // 事故复现：state 已是 worked，但「派发」条目 2.9 秒后才写；
  // 这段时间文档刚改过、会话还在跑，不能把中间态当终态。
  const decision = decide(
    view('worked', {
      idleMs: 700,
      progressBaseline: '4/10',
      completedTotal: 4,
      planTotal: 10,
      total: 6,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'wait');
  assert.equal(decision.reason, undefined);
});

test('closing 安静够了 → judge', () => {
  assert.equal(decide(view('closing', { idleMs: 60_000 }), NOW, DEFAULT_SETTINGS).kind, 'judge');
});

test('done → noop，不再开对话', () => {
  const decision = decide(view('done'), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'noop');
});

test('blocked → noop，停住之后不自己起来', () => {
  const decision = decide(view('blocked', { reason: 'human-stop' }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'noop');
});

test('worked 但清单哈希没动 → block(false-done)，不重试', () => {
  const decision = decide(view('worked', { idleMs: 60_000, baseline: 'samehash0000000a', hash: 'samehash0000000a' }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'false-done');
});

test('四条停止条件各有不同的 reason', () => {
  const max = decide(view('ready', { round: 20 }), NOW, { ...DEFAULT_SETTINGS, maxRounds: 20 });
  assert.equal(max.reason, 'max-rounds');

  const idle = decide(view('ready', { extras: { idle: 2 } }), NOW, DEFAULT_SETTINGS);
  assert.equal(idle.reason, 'idle-rounds');

  const timeout = decide(view('running', { idleMs: 361 * 60_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(timeout.reason, 'round-timeout');

  const writeFail = decide(view('ready', { writeFailedForMs: 61_000 }), NOW, DEFAULT_SETTINGS);
  assert.equal(writeFail.reason, 'write-fail');
  assert.notEqual(max.text, idle.text);
  assert.notEqual(idle.text, timeout.text);
});

test('每个分支的 kind 都在枚举里', () => {
  const cases = [
    view('ready'),
    view('running'),
    view('worked', { idleMs: 61_000 }),
    view('closing', { idleMs: 61_000 }),
    view('done'),
    view('blocked'),
    view('worked', { baseline: 'x', hash: 'x' }),
    view('ready', { round: 99 }),
  ];
  for (const entry of cases) {
    assert.ok(DECIDE_KINDS.includes(decide(entry, NOW, DEFAULT_SETTINGS).kind), `kind 不在枚举里：${entry.state}`);
  }
});
test('worked 但两个累计量都没增加 → block(false-done)，哈希变了也一样', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      baseline: 'aaaaaaaaaaaaaaaa',
      hash: 'bbbbbbbbbbbbbbbb',
      progressBaseline: '2/5',
      completedTotal: 2,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'false-done');
  assert.match(decision.detail, /都没增加/);
});

test('worked 且完成项增加 → 安静够了就收尾', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '2/5',
      completedTotal: 3,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'closing');
});

test('worked 且只新增未勾细化项 → 也算进展，安静够了就收尾', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '2/5',
      completedTotal: 2,
      planTotal: 6,
      total: 4,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'closing');
});

test('worked 但累计量回退 → block(progress-regression)', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '3/5',
      completedTotal: 2,
      planTotal: 5,
      total: 3,
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'progress-regression');
});

test('worked 且活跃清单为空：没有进展可判，安静够了就交给收尾判定', () => {
  const decision = decide(view('worked', { idleMs: 61_000, total: 0, done: 0, remaining: 0 }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'closing');
});

// ---------- 外部等待（任务 1.1 / 1.2） ----------

/** 一份「会满足 / 还在等 / 坏了 / 等太久」的等待视图。 */
function waitView(extra = {}) {
  return {
    configured: true,
    ok: false,
    broken: false,
    state: 'waiting',
    command: 'node tools/wait-pipeline.mjs',
    waitedMs: 0,
    since: 0,
    lastCode: 1,
    lastAt: 0,
    timedOut: false,
    lastLines: [],
    detail: '',
    ...extra,
  };
}

test('等外部条件没满足：不发收尾句（kind=wait），哪怕文档已经安静很久', () => {
  const decision = decide(view('worked', { idleMs: 61_000, wait: waitView({ waitedMs: 120_000 }) }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'wait');
  assert.match(decision.why, /等外部条件/);
});

test('等满足但清单没动：仍判假完成，不因为等了就放行', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      progressBaseline: '2/5',
      completedTotal: 2,
      planTotal: 5,
      total: 3,
      wait: waitView({ ok: true, state: 'satisfied', lastCode: 0 }),
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'false-done');
});

test('等满足且清单有进展：照旧走静默窗，安静够了才收尾', () => {
  const satisfied = waitView({ ok: true, state: 'satisfied', lastCode: 0 });
  const quiet = decide(view('worked', { idleMs: 61_000, wait: satisfied }), NOW, DEFAULT_SETTINGS);
  assert.equal(quiet.kind, 'closing');
  const moving = decide(view('worked', { idleMs: 10_000, wait: satisfied }), NOW, DEFAULT_SETTINGS);
  assert.equal(moving.kind, 'wait');
});

test('等超过 waitTimeoutMinutes：block(wait-timeout)', () => {
  const decision = decide(
    view('worked', { idleMs: 61_000, wait: waitView({ waitedMs: 721 * 60_000 }) }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'wait-timeout');
  assert.match(decision.detail, /721 分钟/);
  // 超时上限可配：等 2 分钟就不算超
  const notYet = decide(view('worked', { wait: waitView({ waitedMs: 2 * 60_000 }) }), NOW, {
    ...DEFAULT_SETTINGS,
    waitTimeoutMinutes: 5,
  });
  assert.equal(notYet.kind, 'wait');
});

test('条件坏了：block(wait-broken)，详情带退出码与最后几行输出', () => {
  const decision = decide(
    view('worked', {
      idleMs: 61_000,
      wait: waitView({
        broken: true,
        state: 'broken',
        lastCode: 127,
        detail: '外部等待条件坏了：退出码 127；最后几行输出：boom',
      }),
    }),
    NOW,
    DEFAULT_SETTINGS,
  );
  assert.equal(decision.kind, 'block');
  assert.equal(decision.reason, 'wait-broken');
  assert.match(decision.detail, /127/);
  assert.match(decision.detail, /boom/);
});

test('两条新停止条件的理由文案都不是空串', () => {
  assert.notEqual(reasonText('wait-broken').trim(), '');
  assert.notEqual(reasonText('wait-timeout').trim(), '');
  assert.notEqual(reasonText('wait-broken'), 'wait-broken', '要有中文说法，不是把码回显');
  assert.notEqual(nextStepFor('wait-broken'), nextStepFor('wait-timeout'));
  assert.match(nextStepFor('wait-broken'), /跳过等待/);
});

test('退出码三档（纯函数）：0 满足、1 还在等、其他 / 起不来 / 超时都算坏', () => {
  assert.equal(classifyWait({ configured: true, code: 0 }).state, 'satisfied');
  assert.equal(classifyWait({ configured: true, code: 1 }).state, 'waiting');
  for (const code of [2, 127, 9009, null, undefined]) {
    const verdict = classifyWait({ configured: true, code });
    assert.equal(verdict.state, 'broken', '退出码 ' + String(code) + ' 要算坏');
    assert.equal(verdict.ok, false);
    assert.equal(verdict.broken, true);
  }
  assert.equal(classifyWait({ configured: true, timedOut: true }).state, 'broken');
  assert.equal(classifyWait({ configured: true, missing: true }).state, 'broken');
  // 没有配置就等于不等
  assert.equal(classifyWait({ configured: false }).state, 'satisfied');
});

test('等待视图（纯函数）：命令换了旧结论不算数，坏条件带退出码与最后几行', () => {
  const record = {
    command: 'node wait.mjs',
    since: 1_000,
    ok: false,
    broken: true,
    timedOut: false,
    lastCode: 127,
    lastAt: 5_000,
    lastLines: ['boom', 'bang'],
  };
  const view2 = waitViewOf({ command: 'node wait.mjs', record, nowMs: 61_000 });
  assert.equal(view2.configured, true);
  assert.equal(view2.state, 'broken');
  assert.equal(view2.ok, false);
  assert.equal(view2.waitedMs, 60_000);
  assert.equal(view2.lastCode, 127);
  assert.match(view2.detail, /退出码 127/);
  assert.match(view2.detail, /boom \/ bang/);

  const other = waitViewOf({ command: 'node other.mjs', record, nowMs: 61_000 });
  assert.equal(other.state, 'waiting', '换了一条命令：旧的坏结论不许冒充新结论');
  assert.equal(other.lastCode, null);
  assert.equal(other.waitedMs, 0);

  const none = waitViewOf({ command: '', record, nowMs: 61_000 });
  assert.equal(none.configured, false);
  assert.equal(none.ok, true);
});

// ---------- 工作时间窗口（任务 3.1 / 3.2） ----------

/** 一份判好的窗口视图：在窗口内 / 窗口外两种。 */
function windowView(extra = {}) {
  return {
    configured: true,
    open: false,
    dayType: 'workday',
    allDay: false,
    current: null,
    nextBoundary: { at: '2026-11-21T18:00:00', label: '18:00', kind: 'open' },
    error: '',
    ...extra,
  };
}

test('ready 且窗口外 → wait，不写盘、不开轮', () => {
  const decision = decide(view('ready', { round: 3, window: windowView() }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'wait');
  assert.match(decision.why, /窗口外/);
  assert.match(decision.why, /18:00/);
  assert.equal(decision.reason, undefined, '窗口外不是停止条件，不带 blocked 原因');
});

test('ready 且窗口内 → 照旧 open', () => {
  const decision = decide(view('ready', { round: 3, window: windowView({ open: true }) }), NOW, DEFAULT_SETTINGS);
  assert.equal(decision.kind, 'open');
  assert.match(decision.why, /第 4 轮/);
});

test('没有 window 字段 / 没有配置：照旧 open（老调用方不受影响）', () => {
  assert.equal(decide(view('ready'), NOW, DEFAULT_SETTINGS).kind, 'open');
  assert.equal(
    decide(view('ready', { window: { configured: false, open: false } }), NOW, DEFAULT_SETTINGS).kind,
    'open',
    'configured: false 表示不限制，哪怕 open 是假值',
  );
});

test('窗口外到了轮数上限 / 连续空转：仍回 block，不因为窗口外拖着', () => {
  const max = decide(view('ready', { round: 20, window: windowView() }), NOW, { ...DEFAULT_SETTINGS, maxRounds: 20 });
  assert.equal(max.kind, 'block');
  assert.equal(max.reason, 'max-rounds');

  const idle = decide(view('ready', { extras: { idle: 2 }, window: windowView() }), NOW, DEFAULT_SETTINGS);
  assert.equal(idle.kind, 'block');
  assert.equal(idle.reason, 'idle-rounds');
});

test('窗口外不影响 blocked / done / running / worked', () => {
  assert.equal(decide(view('blocked', { window: windowView() }), NOW, DEFAULT_SETTINGS).kind, 'noop');
  assert.equal(decide(view('done', { window: windowView() }), NOW, DEFAULT_SETTINGS).kind, 'noop');
  assert.equal(decide(view('running', { window: windowView() }), NOW, DEFAULT_SETTINGS).kind, 'wait');
  assert.equal(
    decide(view('worked', { idleMs: 61_000, window: windowView() }), NOW, DEFAULT_SETTINGS).kind,
    'closing',
    '窗口结束不打断收尾',
  );
});


