// 2.1–2.3 验收（面板侧）：单计划监控窗口的三态、每个状态只给一个主按钮、
// 「当前轮对照」在监控窗口里（文档阶段 / 对应会话 / 对齐结果 三行）。
//
// 面板是 React 组件，这里不装 DOM：用按索引喂 state 的假 React 渲染整棵元素树，再从文本里断言。
// Host 给的快照是唯一真相，面板不另推一份。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  actionCalls,
  collect,
  createLivePanel,
  makeMonitor,
  makePayload,
  makePlan,
  makeSnapshot,
  renderPanel,
  stubFetch,
  textOf,
} from './panel-harness.mjs';

const PLAN_PATH = 'F:/docs/round-loop/plan.md';
const BACKUP = 'F:/docs/round-loop/archive/2026-11-26T07-00-00-000Z-plan.md';

const ACTION_LABELS = ['下一轮停止', '强制停止', '重跑这一轮'];

let plugin = null;
async function loadPanel() {
  if (!plugin) {
    await import('../lib/client.js');
    plugin = globalThis.__ROUND_LOOP_CLIENT__;
  }
  return plugin;
}

async function render(overrides = {}) {
  return renderPanel(await loadPanel(), overrides);
}

/** 按可见文字找一个按钮（面板上的动作按钮文字是固定的）。 */
function buttonOf(rendered, label) {
  return rendered.buttons.find((entry) => textOf(entry.children).trim() === label);
}

/** 三个动作按钮，按固定顺序返回存在的那些。 */
function actionButtons(rendered) {
  return ACTION_LABELS.map((label) => buttonOf(rendered, label)).filter(Boolean);
}

/** 这个按钮现在能不能点。 */
function enabledOf(rendered, label) {
  return buttonOf(rendered, label)?.props?.disabled === false;
}

/** 对照卡里的三行：标签 → 值。 */
function monitorRows(tree) {
  const rows = [];
  collect(tree, (node) => {
    if (node.type !== 'div' || !Array.isArray(node.children)) return false;
    const kids = node.children.filter(Boolean);
    if (kids.length !== 2) return false;
    const [labelNode, valueNode] = kids;
    if (!labelNode || !valueNode || labelNode.type !== 'span' || valueNode.type !== 'span') return false;
    const label = textOf(labelNode);
    if (!['文档阶段', '对应会话', '对齐结果'].includes(label)) return false;
    rows.push({ label, value: textOf(valueNode), style: valueNode.props?.style });
    return false;
  });
  return rows;
}

const valueOf = (rows, label) => rows.find((row) => row.label === label)?.value;

function planWith(snapshotOverrides = {}, planOverrides = {}) {
  return makePayload({ plan: makePlan({ snapshot: makeSnapshot(snapshotOverrides), ...planOverrides }) });
}

// ---------- 清单块的取节点工具 ----------

/** 清单块：带 data-rl-checklist="1" 的那个节点。 */
function checklistBlock(rendered) {
  return rendered.nodes.find((node) => node.props?.['data-rl-checklist'] === '1') ?? null;
}

function checklistRows(rendered) {
  const block = checklistBlock(rendered);
  return block ? collect(block, (node) => node.type === 'li') : [];
}

/** 不在 <details> 里的行：默认可见的那几条。 */
function visibleRows(rendered) {
  const block = checklistBlock(rendered);
  if (!block) return [];
  const folded = new Set();
  for (const details of collect(block, (node) => node.type === 'details')) {
    for (const row of collect(details, (node) => node.type === 'li')) folded.add(row);
  }
  return collect(block, (node) => node.type === 'li').filter((row) => !folded.has(row));
}

const rowTexts = (rows) => rows.map((row) => textOf(row));
const doneRows = (rendered) => checklistRows(rendered).filter((row) => row.props?.className === 'rl-done');
const todoRows = (rendered) => checklistRows(rendered).filter((row) => row.props?.className === 'rl-todo');

// ---------- 三态 ----------

test('已加载：第几轮、状态、清单进度、卡住原因都在首屏，停住时只有「重跑这一轮」可点', async () => {
  const rendered = await render({ snapshot: planWith() });
  assert.match(rendered.text, /第 2 轮/);
  assert.match(rendered.text, /停住了/);
  assert.match(rendered.text, /清单 2\/5，剩 3/);
  assert.match(rendered.text, /卡住原因：人叫停/);
  assert.match(rendered.text, /点「重跑这一轮」接着跑。/);
  assert.match(rendered.text, /Docs/, '钉住行要有工作区名');
  assert.match(rendered.text, new RegExp(PLAN_PATH.replace(/\//g, '\\/')), '监控窗口要写出计划路径');

  assert.deepEqual(
    actionButtons(rendered).map((entry) => textOf(entry.children).trim()),
    ACTION_LABELS,
    '停住时三个动作都在',
  );
  assert.equal(enabledOf(rendered, '下一轮停止'), false);
  assert.equal(enabledOf(rendered, '强制停止'), false);
  assert.equal(enabledOf(rendered, '重跑这一轮'), true, '停住时重跑可点');
});

test('空：还没有加载进文档，只给选择文档入口，没有主按钮', async () => {
  const rendered = await render({
    snapshot: makePayload({
      plan: {
        state: 'empty',
        path: PLAN_PATH,
        dir: 'F:/docs/round-loop',
        archive: 'F:/docs/round-loop/archive',
        exists: false,
        readable: false,
        reason: 'missing',
        message: '没有计划：' + PLAN_PATH + ' 还不存在。',
        backup: '',
        source: '',
        formattedAt: '',
        snapshot: null,
        config: null,
      },
    }),
  });
  assert.match(rendered.text, /还没有加载进文档/);
  assert.ok(rendered.buttons.some((entry) => textOf(entry.children).includes('选择文档')));
  assert.equal(
    rendered.nodes.some((node) => node.props?.['data-rl-actions'] === '1'),
    false,
    '空状态没有动作行',
  );
  assert.equal(rendered.text.includes('当前轮对照'), false);
});

test('读不了：给出原因与最近一份备份路径，不显示主按钮', async () => {
  const message =
    '这份计划读不了：' +
    PLAN_PATH +
    '（退出码 1）：缺少小节 ## 清单\n最近一份备份：' +
    BACKUP +
    '（要回滚就把它改回 plan.md）';
  const rendered = await render({
    snapshot: makePayload({
      plan: {
        state: 'unreadable',
        path: PLAN_PATH,
        dir: 'F:/docs/round-loop',
        archive: 'F:/docs/round-loop/archive',
        exists: true,
        readable: false,
        reason: 'unreadable',
        message,
        backup: BACKUP,
        source: '',
        formattedAt: '',
        snapshot: null,
        config: null,
      },
    }),
  });
  assert.match(rendered.text, /这份计划读不了/);
  assert.match(rendered.text, /缺少小节 ## 清单/);
  assert.ok(rendered.text.includes(BACKUP), '要写出最近一份备份的路径');
  assert.equal(rendered.text.split(BACKUP).length - 1, 1, '备份路径只出现一次，别重复');
  assert.equal(
    rendered.nodes.some((node) => node.props?.['data-rl-actions'] === '1'),
    false,
    '读不了时不显示动作行',
  );
  assert.ok(rendered.buttons.some((entry) => textOf(entry.children).includes('选择文档')));
});

// ---------- 三个动作同一档 ----------

test('动作行：ready 只有开始；跑着三态三个按钮、停两个可用；停住只有重跑可用；done 没有', async () => {
  const ready = await render({ snapshot: planWith({ state: 'ready' }) });
  assert.ok(buttonOf(ready, '开始'), 'ready 要有开始');
  for (const label of ACTION_LABELS) assert.equal(buttonOf(ready, label), undefined, 'ready 不出现动作行：' + label);

  for (const state of ['running', 'worked', 'closing']) {
    const rendered = await render({ snapshot: planWith({ state, stopAfter: false }) });
    assert.deepEqual(
      actionButtons(rendered).map((entry) => textOf(entry.children).trim()),
      ACTION_LABELS,
      state + ' 三个动作都要在：' + ACTION_LABELS.join(' / '),
    );
    assert.equal(enabledOf(rendered, '下一轮停止'), true, state + ' 下一轮停止可点');
    assert.equal(enabledOf(rendered, '强制停止'), true, state + ' 强制停止可点');
    assert.equal(enabledOf(rendered, '重跑这一轮'), false, state + ' 还在跑，重跑必须禁用');
  }

  const blocked = await render({ snapshot: planWith({ state: 'blocked' }) });
  assert.deepEqual(
    actionButtons(blocked).map((entry) => textOf(entry.children).trim()),
    ACTION_LABELS,
    '停住时三个动作也要在',
  );
  assert.equal(enabledOf(blocked, '下一轮停止'), false, '停住时下一轮停止不可点');
  assert.equal(enabledOf(blocked, '强制停止'), false, '停住时强制停止不可点');
  assert.equal(enabledOf(blocked, '重跑这一轮'), true, '停住且会话没在跑，重跑可点');

  const done = await render({ snapshot: planWith({ state: 'done' }) });
  for (const label of [...ACTION_LABELS, '开始']) {
    assert.equal(buttonOf(done, label), undefined, 'done 不该有：' + label);
  }
  assert.match(done.text, /这一份做完了，不再开对话。/);
});

// ---------- 「下一轮停止」= 本轮结束后停 ----------

test('跑着三态：动作行下面有一行说明，排上之后文案变了、下一轮停止禁用', async () => {
  for (const state of ['running', 'worked', 'closing']) {
    const pending = await render({
      snapshot: planWith({ state, reason: null, reasonText: '', next: '', stopAfter: false }),
    });
    const hint = pending.nodes.find((node) => node.props?.['data-rl-actions-hint'] === '1');
    assert.ok(hint, state + ' 要有动作说明行');
    assert.equal(textOf(hint), '下一轮停止：这一轮收完再停；强制停止：立刻停住，这一轮作废');
    assert.equal(enabledOf(pending, '下一轮停止'), true);

    const scheduled = await render({
      snapshot: planWith({ state, reason: null, reasonText: '', next: '', stopAfter: true }),
    });
    const scheduledHint = scheduled.nodes.find((node) => node.props?.['data-rl-actions-hint'] === '1');
    assert.ok(scheduledHint, state + ' 排上之后还要有说明行');
    assert.equal(textOf(scheduledHint), '已排：这一轮收完就停，不再开下一轮');
    assert.equal(enabledOf(scheduled, '下一轮停止'), false, '已经排上，不重复点');
    assert.equal(enabledOf(scheduled, '强制停止'), true, '排了软停也可以强制停');
  }
});

test('ready / done 不显示动作行；blocked 显示重跑说明', async () => {
  for (const state of ['ready', 'done']) {
    const rendered = await render({ snapshot: planWith({ state, stopAfter: true }) });
    assert.equal(
      rendered.nodes.some((node) => node.props?.['data-rl-actions'] === '1'),
      false,
      state + ' 不该有动作行',
    );
  }
  const blocked = await render({ snapshot: planWith({ state: 'blocked', round: 1 }) });
  const hint = blocked.nodes.find((node) => node.props?.['data-rl-actions-hint'] === '1');
  assert.ok(hint, '停住时要有动作说明行');
  assert.equal(textOf(hint), '重跑这一轮：用新会话重跑第 1 轮；被放弃的一轮不归档、不占轮号');
});

// ---------- 「强制停止」= 放弃这一轮 ----------

test('跑着三态：强制停止和下一轮停止同一档、三个按钮等宽；停住时强制停止禁用', async () => {
  for (const state of ['running', 'worked', 'closing']) {
    const rendered = await render({ snapshot: planWith({ state, reason: null, reasonText: '', next: '' }) });
    const entry = buttonOf(rendered, '强制停止');
    assert.ok(entry, state + ' 要有强制停止按钮');
    assert.equal(enabledOf(rendered, '强制停止'), true, state + ' 强制停止可点');
    for (const button of actionButtons(rendered)) {
      assert.equal(button.props.style.flex, '1 1 0', '三个按钮等宽');
      assert.equal(button.props.style.fontSize, 12, '三个按钮同一档字号');
    }
  }
  for (const state of ['blocked', 'ready', 'done']) {
    const rendered = await render({ snapshot: planWith({ state }) });
    assert.equal(enabledOf(rendered, '强制停止'), false, state + ' 强制停止不可点');
  }
});

test('点「强制停止」先展开确认：取消不发请求，确认后请求带 force: true 并显示结果', async () => {
  const client = await loadPanel();
  const stub = stubFetch({ ok: true, text: '第 3 轮：强制停住了——这一轮被放弃。' });
  try {
    const panel = createLivePanel(client, {
      snapshot: planWith({ state: 'running', reason: null, reasonText: '', next: '' }),
    });

    const opened = await panel.click('强制停止');
    assert.ok(
      opened.text.includes('这一轮不等收尾，已勾项不会归档，会话不会被停掉'),
      '确认行要写清三件事',
    );
    assert.equal(actionCalls(stub.calls).length, 0, '只点开确认不发请求');

    const cancelled = await panel.click('取消');
    assert.equal(actionCalls(stub.calls).length, 0, '取消一个请求都不发');
    assert.equal(cancelled.text.includes('确认强制停止'), false, '取消后确认行收起');

    await panel.click('强制停止');
    const confirmed = await panel.click('确认强制停止');
    const calls = actionCalls(stub.calls);
    assert.equal(calls.length, 1, '确认只发一条请求');
    assert.deepEqual(calls[0].body, { action: 'stop', doc: PLAN_PATH, force: true });
    assert.ok(confirmed.text.includes('强制停住了'), '把服务端原文显示出来');
  } finally {
    stub.restore();
  }
});

test('面板没有「取消这一轮」「打断」这类入口', async () => {
  const rendered = await render({ snapshot: planWith({ state: 'running' }) });
  const labels = rendered.buttons.map((entry) => textOf(entry.children));
  for (const banned of ['取消这一轮', '打断', '取消本轮', '停止会话']) {
    assert.equal(labels.some((label) => label.includes(banned)), false, '不许出现入口：' + banned);
  }
  assert.equal(actionButtons(rendered).length, 3, '三个动作同在');
});

// ---------- 当前轮对照 ----------

test('运行中：监控窗口同时给出文档阶段、会话阶段和对齐结果', async () => {
  const monitor = makeMonitor({
    round: 1,
    state: 'running',
    docStage: { code: 'running', text: '进行中' },
    status: 'active',
    label: '运行中',
    detail: '正在执行',
    alignment: { code: 'normal', text: '对齐正常', hint: '', attention: false },
  });
  const rendered = await render({ snapshot: planWith({ state: 'running', round: 1, monitor }) });
  assert.ok(rendered.text.includes('当前轮对照'), '监控窗口要有当前轮对照');
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '文档阶段'), '进行中');
  assert.equal(valueOf(rows, '对应会话'), '运行中（正在执行）');
  assert.equal(valueOf(rows, '对齐结果'), '对齐正常');
  assert.ok(rendered.text.includes('会话采样：2026-11-26T08:00:00.000Z'), '要显示采样时间');
  assert.equal(rendered.text.includes('未对齐'), false);
  assert.equal(rendered.text.includes('未活动'), false);
});

test('等待输入只做细节，不改活动结论', async () => {
  const monitor = makeMonitor({
    state: 'running',
    status: 'active',
    label: '运行中',
    detail: '等待输入',
    docStage: { code: 'running', text: '进行中' },
  });
  const rendered = await render({ snapshot: planWith({ state: 'running', monitor }) });
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '对应会话'), '运行中（等待输入）');
  assert.equal(valueOf(rows, '对齐结果'), '对齐正常');
});

test('未对齐：只提示，不自动处置；还在跑时重跑保持禁用', async () => {
  const monitor = makeMonitor({
    state: 'running',
    status: 'inactive',
    label: '未活动',
    detail: '当前没有活动 Agent（不等于会话永久停止）',
    alignment: {
      code: 'mismatch',
      text: '文档与会话未对齐',
      hint: '文档仍绑定第 1 轮，这一轮不会自己收尾：先点「强制停止」停住，再点「重跑这一轮」用新会话重开；插件不会自动处理。',
      attention: true,
    },
  });
  const rendered = await render({ snapshot: planWith({ state: 'running', monitor }) });
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '对应会话'), '未活动（当前没有活动 Agent（不等于会话永久停止））');
  assert.equal(valueOf(rows, '对齐结果'), '文档与会话未对齐');
  assert.ok(rendered.text.includes('插件不会自动处理'), '要说明不自动纠偏');
  assert.ok(rendered.text.includes('先点「强制停止」'), '要给出两步手动出路');
  assert.equal(enabledOf(rendered, '重跑这一轮'), false, 'running 期间重跑不可点');
  assert.equal(enabledOf(rendered, '强制停止'), true, '强制停止可点');
  const alignmentRow = rows.find((row) => row.label === '对齐结果');
  assert.equal(alignmentRow.style.color, 'var(--dsw-alias-state-error-primary)', '未对齐用高对比色');
  const labels = rendered.buttons.map((entry) => textOf(entry.children));
  for (const banned of ['重试', '纠偏', '自动恢复', '跳过']) {
    assert.equal(labels.some((entry) => entry.includes(banned)), false, '不许新增自动处置入口：' + banned);
  }
});

// ---------- 停法在首行一眼可见 ----------

test('停法徽标：blocked 带原因，排了软停显示「已排本轮后停」', async () => {
  const stopped = await render({ snapshot: planWith({ state: 'blocked', reason: 'human-stop', reasonText: '人叫停' }) });
  assert.ok(stopped.text.includes('停住了'));
  assert.ok(
    stopped.nodes.some((node) => node.props?.['data-rl-stop-kind'] === '1' && textOf(node) === '人叫停'),
    '软停停住时首行要有「人叫停」',
  );

  const forced = await render({
    snapshot: planWith({
      state: 'blocked',
      reason: 'human-force-stop',
      reasonText: '人强制停止',
      next: '这一轮被放弃了。',
      round: 1,
    }),
  });
  assert.ok(
    forced.nodes.some((node) => node.props?.['data-rl-stop-kind'] === '1' && textOf(node) === '人强制停止'),
    '强制停停住时首行要有「人强制停止」',
  );

  const queued = await render({ snapshot: planWith({ state: 'running', stopAfter: true }) });
  assert.ok(
    queued.nodes.some((node) => node.props?.['data-rl-stop-queued'] === '1' && textOf(node) === '已排本轮后停'),
    '排了软停要显示在首行',
  );

  const plain = await render({ snapshot: planWith({ state: 'running', stopAfter: false }) });
  assert.equal(
    plain.nodes.some((node) => node.props?.['data-rl-stop-queued'] === '1'),
    false,
    '没排软停不显示',
  );
});

// ---------- 停住之后重跑这一轮 ----------

test('停住之后「重跑这一轮」可点，点它发的仍是 resume', async () => {
  const client = await loadPanel();
  const stub = stubFetch({ ok: true, text: '重跑了：第 1 轮，下一拍开跑。' });
  try {
    const panel = createLivePanel(client, {
      snapshot: planWith({
        state: 'blocked',
        reason: 'human-force-stop',
        reasonText: '人强制停止',
        next: '这一轮被放弃了：没归档、没加轮号。想接着跑就点「重跑这一轮」，会用新会话重跑这一轮。',
        round: 1,
      }),
    });
    const view = panel.view();
    assert.equal(enabledOf(view, '重跑这一轮'), true);
    assert.ok(view.text.includes('用新会话重跑第 1 轮'), '说明行要写清是第 1 轮');
    assert.ok(view.text.includes('不归档、不占轮号'), '写清被放弃的一轮不归档');

    await panel.click('重跑这一轮');
    const calls = actionCalls(stub.calls);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body, { action: 'resume', doc: PLAN_PATH });
    assert.ok(panel.view().text.includes('重跑了'));
  } finally {
    stub.restore();
  }
});

// ---------- 重跑的可用条件 ----------

test('「重跑这一轮」只在停住、且会话没在跑时可用', async () => {
  const cases = [
    ['running', 'inactive', false, 'running 还在跑'],
    ['worked', 'inactive', false, 'worked 还没收尾'],
    ['closing', 'inactive', false, 'closing 还没收尾'],
    ['blocked', 'none', true, '停住且没有会话'],
    ['blocked', 'inactive', true, '停住且会话未活动'],
    ['blocked', 'active', false, '停住但会话还在跑'],
    ['blocked', 'unknown', false, '读不到会话是否停了'],
  ];
  for (const [state, status, expected, why] of cases) {
    const monitor = makeMonitor({ state, status, label: status, detail: '' });
    const rendered = await render({ snapshot: planWith({ state, monitor }) });
    assert.equal(enabledOf(rendered, '重跑这一轮'), expected, why);
  }

  const ready = await render({ snapshot: planWith({ state: 'ready' }) });
  assert.equal(buttonOf(ready, '重跑这一轮'), undefined, 'ready 没有动作行');

  const active = await render({
    snapshot: planWith({ state: 'blocked', monitor: makeMonitor({ state: 'blocked', status: 'active' }) }),
  });
  const hint = active.nodes.find((node) => node.props?.['data-rl-actions-hint'] === '1');
  assert.ok(hint);
  assert.match(textOf(hint), /会话还在运行/, '会话还在跑时要说清为什么点不了');
});

test('收尾后等待下一轮：旧会话不挂在第 N 轮下面', async () => {
  const monitor = makeMonitor({
    round: 2,
    state: 'ready',
    docStage: { code: 'ready', text: '等待下一轮' },
    status: 'none',
    label: '无当前会话',
    detail: '这一轮没有绑定会话',
    alignment: { code: 'waiting', text: '等待下一轮', hint: '上一轮已收尾，等待第 2 轮开始。', attention: false },
    sampledAt: '',
  });
  const rendered = await render({ snapshot: planWith({ state: 'ready', round: 3, session: '', monitor }) });
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '文档阶段'), '等待下一轮');
  assert.equal(valueOf(rows, '对应会话'), '无当前会话（这一轮没有绑定会话）');
  assert.equal(valueOf(rows, '对齐结果'), '等待下一轮');
  assert.ok(rendered.text.includes('上一轮已收尾，等待第 2 轮开始。'));
});

test('会话状态未知：显示「未知」，不显示「已停止」也不显示「运行中」', async () => {
  const monitor = makeMonitor({
    state: 'blocked',
    status: 'unknown',
    label: '会话状态未知',
    detail: '读不到会话状态（boom）',
    docStage: { code: 'blocked', text: '已阻塞' },
    alignment: { code: 'unknown', text: '会话状态未知', hint: '读不到第 1 轮会话的状态；未知不等于停止，下一拍会重新读。', attention: true },
    sampledAt: '',
  });
  const rendered = await render({ snapshot: planWith({ monitor }) });
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '对应会话'), '会话状态未知（读不到会话状态（boom））');
  assert.equal(valueOf(rows, '对齐结果'), '会话状态未知');
  assert.equal(rendered.text.includes('已停止'), false);
  assert.equal(rendered.text.includes('运行中'), false);
});

test('旧 Host 没有 monitor 字段：不画对照卡，也不抛', async () => {
  const rendered = await render({ snapshot: planWith({ monitor: undefined }) });
  assert.equal(rendered.text.includes('当前轮对照'), false);
  assert.ok(rendered.text.includes('第 2 轮'), '原有轮号还在');
  assert.equal(monitorRows(rendered.tree).length, 0);
});

// ---------- 等待块（任务 6.1 / 6.2） ----------

/** runner.snapshot() 里的 wait 视图。 */
function makeWait(overrides = {}) {
  return {
    configured: true,
    ok: false,
    broken: false,
    state: 'waiting',
    command: 'node tools/wait-pipeline.mjs',
    waitedMs: 12 * 60_000,
    since: 0,
    lastCode: 1,
    lastAt: Date.parse('2026-11-26T08:00:00Z'),
    timedOut: false,
    lastLines: [],
    detail: '',
    ...overrides,
  };
}

test('等待块：命令原文、已等时长、上次退出码都在，「还在等」写在块里', async () => {
  const rendered = await render({ snapshot: planWith({ state: 'worked', wait: makeWait() }) });
  assert.ok(rendered.text.includes('等待外部条件'), '有 wait 就要有这一块');
  assert.ok(rendered.text.includes('node tools/wait-pipeline.mjs'), '命令原文要照出来');
  assert.ok(rendered.text.includes('已等 12 分钟'), '已等多久要写清');
  assert.ok(rendered.text.includes('退出码 1'), '上次退出码');
  assert.ok(rendered.text.includes('还在等'));
  assert.equal(rendered.text.includes('条件坏了'), false);
  // 动作行还是跑着三态那三个：等待块不改动作行。
  assert.deepEqual(
    actionButtons(rendered).map((entry) => textOf(entry.children).trim()),
    ACTION_LABELS,
  );
  assert.equal(enabledOf(rendered, '下一轮停止'), true);
});

test('等待块三态：已满足 / 条件坏了（带最后几行输出）', async () => {
  const satisfied = await render({
    snapshot: planWith({ state: 'worked', wait: makeWait({ ok: true, state: 'satisfied', lastCode: 0 }) }),
  });
  assert.ok(satisfied.text.includes('已满足'));

  const broken = await render({
    snapshot: planWith({
      state: 'blocked',
      reason: 'wait-broken',
      reasonText: '外部等待条件坏了',
      wait: makeWait({ state: 'broken', broken: true, lastCode: 127, lastLines: ['boom: 没有这个工具'] }),
    }),
  });
  assert.ok(broken.text.includes('条件坏了'));
  assert.ok(broken.text.includes('退出码 127'));
  assert.ok(broken.text.includes('boom: 没有这个工具'), '最后几行输出要照出来');
});

test('没有 wait 或不在这一轮：不渲染等待块', async () => {
  const none = await render({ snapshot: planWith({ state: 'worked', wait: undefined }) });
  assert.equal(none.text.includes('等待外部条件'), false);

  // running：状态块里就算有 wait 也不执行，面板不画这一块。
  const running = await render({ snapshot: planWith({ state: 'running', wait: makeWait() }) });
  assert.equal(running.text.includes('等待外部条件'), false);

  // blocked 但停住的原因不是等待：也不画（不然会显示成「还在等」，可其实什么都没在等）。
  const blocked = await render({
    snapshot: planWith({ state: 'blocked', reason: 'human-stop', reasonText: '人叫停', wait: makeWait() }),
  });
  assert.equal(blocked.text.includes('等待外部条件'), false);
});

test('点「跳过等待」发 skip-wait 并刷新；失败时显示服务端原文', async () => {
  const client = await loadPanel();

  const doneStub = stubFetch({ ok: true, text: '已跳过等待（node tools/wait-pipeline.mjs）：状态还是 worked，安静 60 秒后照常发收尾句。' });
  try {
    const panel = createLivePanel(client, { snapshot: planWith({ state: 'worked', wait: makeWait() }) });
    const after = await panel.click('跳过等待');
    const calls = actionCalls(doneStub.calls);
    assert.equal(calls.length, 1, '点一次只发一条请求');
    assert.equal(calls[0].body.action, 'skip-wait');
    assert.equal(calls[0].body.doc, PLAN_PATH);
    assert.ok(after.text.includes('已跳过等待'), '成功就把服务端那句话显示出来');
  } finally {
    doneStub.restore();
  }

  const failStub = stubFetch({ ok: false, text: '这一轮没有声明 wait，不用跳过；状态块一个字节都没动。' });
  try {
    const panel = createLivePanel(client, { snapshot: planWith({ state: 'worked', wait: makeWait() }) });
    const after = await panel.click('跳过等待');
    assert.equal(actionCalls(failStub.calls).length, 1);
    assert.ok(after.text.includes('没有声明 wait'), '失败时把服务端原文照出来');
    assert.ok(after.text.includes('一个字节都没动'));
  } finally {
    failStub.restore();
  }
});


// ---------- 清单块（任务 2.1–2.5 / 3.1–3.3） ----------

test('清单：已完成在上、待做在下，勾选符与两段顺序都对', async () => {
  const rendered = await render({
    snapshot: planWith({
      checklist: [
        { number: 1, checked: true, text: '甲已勾' },
        { number: 2, checked: false, text: '乙待做' },
        { number: 3, checked: true, text: '丙已勾' },
        { number: 4, checked: false, text: '丁待做' },
      ],
      archive: { total: 2, items: ['归档一', '归档二'] },
      total: 4,
      done: 2,
      remaining: 2,
      archivedTotal: 2,
      completedTotal: 4,
      planTotal: 6,
    }),
  });
  assert.ok(checklistBlock(rendered), '有清单字段就要画清单块');

  // 已完成 = 活跃清单里已勾的（文档顺序）+ 归档倒序（最近的在前）。
  assert.deepEqual(
    rowTexts(doneRows(rendered)).map((text) => text.replace('✓', '')),
    ['甲已勾', '丙已勾', '归档二', '归档一'],
    '已完成内部顺序',
  );
  // 待做按文档顺序列全。
  assert.deepEqual(
    rowTexts(todoRows(rendered)).map((text) => text.replace('○', '')),
    ['乙待做', '丁待做'],
    '待做内部顺序',
  );
  for (const row of doneRows(rendered)) assert.ok(textOf(row).startsWith('✓'), '已完成带勾选符');
  for (const row of todoRows(rendered)) assert.ok(textOf(row).startsWith('○'), '待做带空心圆');

  const text = String(rendered.text);
  assert.ok(text.indexOf('甲已勾') < text.indexOf('丙已勾'), '已勾项按文档顺序排');
  assert.ok(text.indexOf('甲已勾') < text.indexOf('乙待做'), '已完成段整体在待做段之前');
  assert.ok(text.indexOf('归档二') < text.indexOf('归档一'), '归档按归档顺序倒序接在后面');
});

test('清单块排在动作行之后；空段不画，活跃清单为空时给一行说明', async () => {
  const rendered = await render({ snapshot: planWith() });
  const block = checklistBlock(rendered);
  assert.ok(block);
  const actions = rendered.nodes.find((node) => node.props?.['data-rl-actions'] === '1');
  assert.ok(actions, 'blocked 有动作行');
  const nodes = rendered.nodes;
  assert.ok(nodes.indexOf(actions) >= 0 && nodes.indexOf(actions) < nodes.indexOf(block), '动作行在清单块之前');

  // 只有待做：不画一个只有标题的「已完成」空段。
  const onlyTodo = await render({
    snapshot: planWith({
      checklist: [{ number: 1, checked: false, text: '只有待做' }],
      total: 1,
      done: 0,
      remaining: 1,
      archivedTotal: 0,
      completedTotal: 0,
      planTotal: 1,
    }),
  });
  assert.ok(onlyTodo.text.includes('只有待做'));
  assert.equal(onlyTodo.text.includes('已完成'), false, '没有已完成条目就不画完成段');

  // 只有已完成：不画一个只有标题的「待做」空段。
  const onlyDone = await render({
    snapshot: planWith({
      checklist: [{ number: 1, checked: true, text: '只有已完成' }],
      archive: { total: 0, items: [] },
      total: 1,
      done: 1,
      remaining: 0,
      archivedTotal: 0,
      completedTotal: 1,
      planTotal: 1,
    }),
  });
  assert.ok(onlyDone.text.includes('只有已完成'));
  assert.equal(onlyDone.text.includes('待做'), false, '没有待做条目就不画待做段');

  // 活跃清单整体为空：一行说明，不画两个空段。
  const empty = await render({
    snapshot: planWith({
      checklist: [],
      archive: { total: 0, items: [] },
      total: 0,
      done: 0,
      remaining: 0,
      archivedTotal: 0,
      completedTotal: 0,
      planTotal: 0,
    }),
  });
  assert.ok(empty.text.includes('活跃清单是空的'), '空清单要有一行说明');
  assert.equal(empty.text.includes('已完成'), false);
  assert.equal(empty.text.includes('待做'), false);
});

test('已完成超过 5 条：默认只画最近 5 条，入口带总数，展开后 12 条全在，待做不折叠', async () => {
  // 归档 1 最旧、12 最新；已完成按倒序 = 12 → 1。
  const archived = Array.from({ length: 12 }, (_, index) => '归档' + (index + 1));
  const rendered = await render({
    snapshot: planWith({
      checklist: [{ number: 1, checked: false, text: '还差一件' }],
      archive: { total: archived.length, items: archived },
      total: 1,
      done: 0,
      remaining: 1,
      archivedTotal: 12,
      completedTotal: 12,
      planTotal: 13,
    }),
  });

  assert.equal(doneRows(rendered).length, 12, '全部 12 条都在树里（展开后可见）');
  assert.deepEqual(
    rowTexts(visibleRows(rendered).filter((row) => row.props?.className === 'rl-done')).map((text) => text.replace('✓', '')),
    ['归档12', '归档11', '归档10', '归档9', '归档8'],
    '默认只画最近 5 条',
  );
  assert.equal(
    visibleRows(rendered).filter((row) => row.props?.className === 'rl-done').length,
    5,
    '默认子项数为 5',
  );

  const details = collect(checklistBlock(rendered), (node) => node.type === 'details');
  assert.equal(details.length, 1, '折叠入口是一个 <details>');
  assert.ok(textOf(details[0]).includes('展开全部（共 12 条）'), '入口要同时写动作与总数');

  const todo = todoRows(rendered);
  assert.equal(todo.length, 1, '待做段不折叠');
  assert.equal(rowTexts(todo)[0], '○还差一件');
});

test('清单只读：没有勾选框与输入框，点行不发请求', async () => {
  const stub = stubFetch({ ok: true });
  try {
    const rendered = await render({ snapshot: planWith() });
    const block = checklistBlock(rendered);
    assert.ok(block);
    const controls = collect(block, (node) => ['input', 'select', 'textarea', 'button'].includes(node.type));
    assert.equal(controls.length, 0, '清单块里不许出现可编辑 / 可提交控件');
    for (const row of checklistRows(rendered)) {
      assert.equal(row.props?.onClick, undefined, '点行不挂处理器');
      assert.equal(row.props?.contentEditable, undefined, '行不可编辑');
    }
    assert.equal(stub.calls.length, 0, '渲染清单不发任何请求');
  } finally {
    stub.restore();
  }
});

test('老 Host 没有 checklist / archive：退回只画徽标', async () => {
  const rendered = await render({ snapshot: planWith({ checklist: undefined, archive: undefined }) });
  assert.equal(checklistBlock(rendered), null, '没有清单字段就不画清单块');
  assert.match(rendered.text, /清单 2\/5，剩 3/, '徽标照旧');
  assert.equal(doneRows(rendered).length, 0);
});

test('清单内联 <style>：落定 keyframes 不超过 1 秒，两段 className 各自正确', async () => {
  const rendered = await render({ snapshot: planWith() });
  const styles = collect(checklistBlock(rendered), (node) => node.type === 'style');
  assert.equal(styles.length, 1, '清单块自带一段 <style>');
  const css = textOf(styles[0]);
  assert.match(css, /@keyframes\s+rl-settle/);
  const durations = [...css.matchAll(/(\d*\.?\d+)s\b/g)].map((match) => Number(match[1]));
  assert.ok(durations.length > 0, '要写动画时长');
  assert.ok(
    durations.every((value) => value > 0 && value <= 1),
    '落定动效不超过 1 秒：' + durations.join(', '),
  );
  for (const row of doneRows(rendered)) assert.equal(row.props?.className, 'rl-done');
  for (const row of todoRows(rendered)) assert.equal(row.props?.className, 'rl-todo');
});

test('prefers-reduced-motion: reduce 下不播动效，仍靠勾选符与删除线区分', async () => {
  const rendered = await render({ snapshot: planWith() });
  const css = textOf(collect(checklistBlock(rendered), (node) => node.type === 'style')[0]);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, '要有这条 media query');
  const reduced = css.slice(css.search(/@media/));
  assert.match(reduced, /animation:\s*none/, '减少动态效果时把动画关掉');

  for (const row of doneRows(rendered)) {
    assert.equal(row.props?.style?.textDecoration, 'line-through', '已完成仍靠删除线区分');
    assert.ok(textOf(row).startsWith('✓'));
  }
  for (const row of todoRows(rendered)) {
    assert.notEqual(row.props?.style?.textDecoration, 'line-through');
    assert.ok(textOf(row).startsWith('○'));
  }
});

test('同一份快照连渲染两次：已完成行 className 一致（DOM 复用、不重放）', async () => {
  const snapshot = planWith();
  const first = await render({ snapshot });
  const second = await render({ snapshot });
  assert.deepEqual(
    checklistRows(second).map((row) => row.props?.className),
    checklistRows(first).map((row) => row.props?.className),
    'className 不变，React 复用节点，落定动效不会重播',
  );
  assert.deepEqual(rowTexts(checklistRows(second)), rowTexts(checklistRows(first)));
});
