// 6.1–6.3 验收：顶部「工作时间」入口、第三个弹窗、窗口外的按钮与说明行。
//
// 面板是 React 组件，这里不装 DOM：按索引喂 state 渲染整棵元素树，再点按钮看发出去的请求。
// 弹窗的 Esc / 打开聚焦 / 关闭回焦是「真机」项，这里验的是它们共用的那套开关逻辑
// （点遮罩 + 未保存改动先确认 + 焦点选择器在 closeNow 里）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  actionCalls,
  buttonByText,
  collect,
  createLivePanel,
  makePayload,
  makePlan,
  makeSnapshot,
  renderPanel,
  stubFetch,
  textOf,
} from './panel-harness.mjs';

const EMPTY_PLAN = {
  state: 'empty',
  path: 'F:/docs/round-loop/plan.md',
  dir: 'F:/docs/round-loop',
  archive: 'F:/docs/round-loop/archive',
  exists: false,
  readable: false,
  reason: 'missing',
  message: '这个工作区里还没有 round-loop/plan.md。',
  backup: '',
  source: '',
  formattedAt: '',
  snapshot: null,
  config: null,
};

const SCHEDULE = {
  enabled: true,
  workday: ['12:00-13:50', '18:00-23:30'],
  weekend: [],
  holiday: ['00:00-24:00'],
  holidayDates: ['2026-12-23'],
};

const OUTSIDE_VIEW = {
  configured: true,
  open: false,
  dayType: 'workday',
  allDay: false,
  current: null,
  nextBoundary: { at: '2026-12-02T18:00:00', label: '18:00', kind: 'open' },
  error: '',
};

const INSIDE_VIEW = {
  ...OUTSIDE_VIEW,
  open: true,
  current: { start: '12:00', end: '13:50', allDay: false },
  nextBoundary: { at: '2026-12-02T13:50:00', label: '13:50', kind: 'close' },
};

function scheduleSettings(overrides = {}) {
  return {
    ok: true,
    templates: [],
    defaultTemplateId: '',
    catalogs: { presets: [], providers: [], presetError: '', providerError: '' },
    modelInfo: null,
    plan: null,
    schedule: SCHEDULE,
    scheduleView: OUTSIDE_VIEW,
    ...overrides,
  };
}

let plugin = null;
async function loadPanel() {
  if (!plugin) {
    await import('../lib/client.js');
    plugin = globalThis.__ROUND_LOOP_CLIENT__;
  }
  return plugin;
}

const nodeWith = (rendered, key, value) => rendered.nodes.find((node) => node.props?.[key] === value) ?? null;
const dialogOpen = (rendered) => Boolean(nodeWith(rendered, 'data-rl-dialog', '1'));

// ---------- 6.1 入口与板子 ----------

test('顶部固定行有「工作时间」入口；没有计划也能点', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: makePayload({ plan: EMPTY_PLAN }),
  });
  const button = buttonByText(rendered, '工作时间');
  assert.equal(button.props.disabled, false, '没有计划时这个入口不许禁用');
  assert.equal(nodeWith(rendered, 'data-rl-open-schedule', '1'), button, '入口就是钉住行那个按钮');
});

test('工作时间板：开关、三块窗口输入、节假日日期与只读摘要都在', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    dialog: 'schedule',
    settingsView: scheduleSettings(),
  });
  assert.equal(dialogOpen(rendered), true);
  assert.match(rendered.text, /工作时间/);
  const enabled = nodeWith(rendered, 'data-rl-schedule', 'enabled');
  assert.equal(enabled.type, 'input');
  assert.equal(enabled.props.checked, true, '表里 enabled: true');
  for (const key of ['workday', 'weekend', 'holiday', 'holidayDates']) {
    const field = nodeWith(rendered, 'data-rl-schedule', key);
    assert.ok(field, '缺输入块：' + key);
    assert.equal(field.type, 'textarea', key + ' 要是一行一个的多行框');
  }
  assert.equal(nodeWith(rendered, 'data-rl-schedule', 'workday').props.value, '12:00-13:50\n18:00-23:30');
  assert.equal(nodeWith(rendered, 'data-rl-schedule', 'holidayDates').props.value, '2026-12-23');
  const summary = nodeWith(rendered, 'data-rl-schedule-summary', '1');
  assert.ok(summary, '缺只读摘要');
  const summaryText = textOf(summary);
  assert.match(summaryText, /今天算工作日/);
  assert.match(summaryText, /窗口外/);
  assert.match(summaryText, /下一个边界：18:00 开/);
});

test('工作时间板：老 Host 没有 schedule 字段时说清不支持', async () => {
  const legacy = { ok: true, templates: [], defaultTemplateId: '', catalogs: {}, modelInfo: null, plan: null };
  const rendered = await renderPanel(await loadPanel(), { dialog: 'schedule', settingsView: legacy });
  assert.match(rendered.text, /这个 Host 还不支持工作时间表/);
});

// ---------- 6.2 保存 ----------

test('保存走 save-schedule：不带 doc，成功后摘要用新表刷新', async () => {
  const panel = createLivePanel(await loadPanel(), { dialog: 'schedule', settingsView: scheduleSettings() });
  const stub = stubFetch((call) =>
    String(call.url).endsWith('/action')
      ? {
          ok: true,
          text: '工作时间表已保存（全局设置，所有计划共用；plan.md 没动）。',
          schedule: { ...SCHEDULE, weekend: ['00:00-24:00'] },
          scheduleView: { ...INSIDE_VIEW, allDay: false },
        }
      : scheduleSettings(),
  );
  try {
    await panel.view();
    const saved = await panel.click('保存');
    const calls = actionCalls(stub.calls).filter((call) => call.body?.action === 'save-schedule');
    assert.equal(calls.length, 1, '只发一次 save-schedule');
    assert.equal(calls[0].body.doc, undefined, '工作时间是全局的，不带 doc');
    // 面板把多行框原文交给 Host：窗口按行切、去空行、逐行校验都在 parseSchedule 里。
    assert.equal(calls[0].body.schedule.workday, '12:00-13:50\n18:00-23:30');
    assert.equal(calls[0].body.schedule.enabled, true);
    assert.match(calls[0].body.schedule.holidayDates, /2026-12-23/);

    assert.equal(dialogOpen(saved), true, '保存成功不关板子，接着改');
    assert.match(textOf(nodeWith(saved, 'data-rl-schedule-summary', '1')), /今天算工作日，在窗口内/);
    assert.match(saved.text, /已保存/);
  } finally {
    stub.restore();
  }
});

test('保存失败：指出第几行、板子不关、草稿不丢', async () => {
  const panel = createLivePanel(await loadPanel(), { dialog: 'schedule', settingsView: scheduleSettings() });
  const stub = stubFetch({
    ok: false,
    error: '工作时间表有错：工作日第 2 行：窗口里的时刻要写成 HH:MM（0:00–24:00），收到「12:00-25:00」',
    errors: [{ field: 'workday', line: 2, message: '…' }],
  });
  try {
    const before = panel.view();
    const workday = nodeWith(before, 'data-rl-schedule', 'workday');
    workday.props.onChange({ target: { value: '12:00-13:50\n12:00-25:00' } });

    const after = await panel.click('保存');
    assert.equal(dialogOpen(after), true, '失败时板子不许关');
    assert.match(after.text, /工作日第 2 行/);
    assert.equal(
      nodeWith(after, 'data-rl-schedule', 'workday').props.value,
      '12:00-13:50\n12:00-25:00',
      '草稿不丢',
    );
  } finally {
    stub.restore();
  }
});

test('工作时间有未保存改动：点遮罩先问一句，确认后才关', async () => {
  const panel = createLivePanel(await loadPanel(), { dialog: 'schedule', settingsView: scheduleSettings() });
  const visited = await panel.view();
  nodeWith(visited, 'data-rl-schedule', 'weekend').props.onChange({ target: { value: '00:00-24:00' } });

  const asked = await panel.clickOverlay();
  assert.equal(dialogOpen(asked), true, '有改动时点遮罩只问一句');
  assert.match(asked.text, /有未保存的改动/);

  const closed = await panel.click('放弃改动并关闭');
  assert.equal(dialogOpen(closed), false, '确认后才关');
});

test('工作时间没有改动：点遮罩直接关', async () => {
  const panel = createLivePanel(await loadPanel(), { dialog: 'schedule', settingsView: scheduleSettings() });
  await panel.view();
  const closed = await panel.clickOverlay();
  assert.equal(dialogOpen(closed), false);
});

// ---------- 6.3 主按钮位与说明行 ----------

const snapshotOf = (overrides) =>
  makePayload({ plan: makePlan({ snapshot: makeSnapshot(overrides) }) });

test('ready 且在窗口外：主按钮位换成「窗口外：18:00 自动开跑」，点不动', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'ready', round: 3, window: OUTSIDE_VIEW }),
  });
  assert.match(rendered.text, /窗口外：18:00 自动开跑/);
  assert.equal(
    rendered.buttons.some((entry) => textOf(entry.children).trim() === '开始'),
    false,
    '窗口外不许留一个可点的「开始」',
  );
});

test('ready 且在窗口内：还是「开始」', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'ready', round: 3, window: INSIDE_VIEW }),
  });
  assert.equal(rendered.buttons.some((entry) => textOf(entry.children).trim() === '开始'), true);
  assert.doesNotMatch(rendered.text, /窗口外：/);
});

test('running 且窗口已结束：说清这一轮照常收完，下一轮停止还在', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'running', round: 3, window: OUTSIDE_VIEW, stopAfter: false }),
  });
  assert.match(rendered.text, /窗口已结束：这一轮照常收完，下一轮等 18:00/);
  assert.equal(
    rendered.buttons.some((entry) => textOf(entry.children).trim() === '下一轮停止'),
    true,
  );
});

test('blocked：仍显示原因与重跑这一轮，不用窗口文案暗示会自动恢复', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'blocked', round: 2, reason: 'human-stop', window: OUTSIDE_VIEW }),
  });
  assert.match(rendered.text, /卡住原因：人叫停/);
  assert.equal(
    rendered.buttons.some((entry) => textOf(entry.children).trim() === '重跑这一轮'),
    true,
  );
  assert.doesNotMatch(rendered.text, /自动开跑|窗口已结束/);
});

test('ready 且时间表写坏：按窗口外显示，并把原因写在面板上', async () => {
  const broken = {
    ...OUTSIDE_VIEW,
    open: false,
    nextBoundary: null,
    error: '工作时间表有错：工作日第 1 行：窗口里的时刻要写成 HH:MM（0:00–24:00），收到「12:00-abc」',
  };
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'ready', round: 3, window: broken }),
  });
  assert.match(rendered.text, /窗口外：下一个窗口 自动开跑/);
  assert.match(rendered.text, /工作时间表有错，修好才会开/);
  assert.match(rendered.text, /工作日第 1 行/);
  assert.equal(
    rendered.buttons.some((entry) => textOf(entry.children).trim() === '开始'),
    false,
  );
});

test('老 Host 没有 window 字段：面板照旧，不报错', async () => {
  const rendered = await renderPanel(await loadPanel(), {
    snapshot: snapshotOf({ state: 'ready', round: 1, window: undefined }),
  });
  assert.equal(rendered.buttons.some((entry) => textOf(entry.children).trim() === '开始'), true);
  assert.doesNotMatch(rendered.text, /窗口外/);
});
