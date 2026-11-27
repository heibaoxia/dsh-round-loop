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

const MAIN_LABELS = ['开始', '停', '恢复'];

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

/** 主按钮位：只有这三个字之一算「主按钮」。 */
function mainButtons(rendered) {
  return rendered.buttons.filter((entry) => MAIN_LABELS.includes(textOf(entry.children).trim()));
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

// ---------- 三态 ----------

test('已加载：第几轮、状态、清单进度、卡住原因都在首屏，主按钮只有「恢复」', async () => {
  const rendered = await render({ snapshot: planWith() });
  assert.match(rendered.text, /第 2 轮/);
  assert.match(rendered.text, /停住了/);
  assert.match(rendered.text, /清单 2\/5，剩 3/);
  assert.match(rendered.text, /卡住原因：人叫停/);
  assert.match(rendered.text, /点「恢复」接着跑。/);
  assert.match(rendered.text, /Docs/, '钉住行要有工作区名');
  assert.match(rendered.text, new RegExp(PLAN_PATH.replace(/\//g, '\\/')), '监控窗口要写出计划路径');

  const main = mainButtons(rendered);
  assert.equal(main.length, 1, '同一时刻只许有一个主按钮');
  assert.equal(textOf(main[0].children).trim(), '恢复');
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
  assert.equal(mainButtons(rendered).length, 0, '空状态没有主按钮');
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
  assert.equal(mainButtons(rendered).length, 0, '读不了时不显示主按钮');
  assert.ok(rendered.buttons.some((entry) => textOf(entry.children).includes('选择文档')));
});

// ---------- 主按钮按状态只出现一个 ----------

test('每个状态只出现一个主按钮：ready 开始 / 跑着停 / blocked 恢复 / done 没有', async () => {
  const cases = [
    { state: 'ready', label: '开始' },
    { state: 'running', label: '停' },
    { state: 'worked', label: '停' },
    { state: 'closing', label: '停' },
    { state: 'blocked', label: '恢复' },
    { state: 'done', label: null },
  ];
  for (const entry of cases) {
    const rendered = await render({ snapshot: planWith({ state: entry.state }) });
    const main = mainButtons(rendered);
    if (entry.label === null) {
      assert.equal(main.length, 0, 'done 不该有主按钮');
      assert.match(rendered.text, /这一份做完了，不再开对话。/);
      continue;
    }
    assert.equal(main.length, 1, entry.state + ' 只该有一个主按钮');
    assert.equal(textOf(main[0].children).trim(), entry.label, entry.state + ' 的主按钮是 ' + entry.label);
    // 另外两个不该以禁用形态摊在界面上。
    for (const other of MAIN_LABELS.filter((label) => label !== entry.label)) {
      assert.equal(
        rendered.buttons.some((button) => textOf(button.children).trim() === other),
        false,
        entry.state + ' 不该同时出现「' + other + '」',
      );
    }
  }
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

test('未对齐：只提示，不出现自动处置按钮', async () => {
  const monitor = makeMonitor({
    state: 'running',
    status: 'inactive',
    label: '未活动',
    detail: '当前没有活动 Agent（不等于会话永久停止）',
    alignment: {
      code: 'mismatch',
      text: '文档与会话未对齐',
      hint: '文档仍绑定第 1 轮，请查看文档和会话；插件不会自动改文档、重开会话或重试。',
      attention: true,
    },
  });
  const rendered = await render({ snapshot: planWith({ state: 'running', monitor }) });
  const rows = monitorRows(rendered.tree);
  assert.equal(valueOf(rows, '对应会话'), '未活动（当前没有活动 Agent（不等于会话永久停止））');
  assert.equal(valueOf(rows, '对齐结果'), '文档与会话未对齐');
  assert.ok(rendered.text.includes('插件不会自动改文档'), '要说明不纠偏');
  const alignmentRow = rows.find((row) => row.label === '对齐结果');
  assert.equal(alignmentRow.style.color, 'var(--dsw-alias-state-error-primary)', '未对齐用高对比色');
  const labels = rendered.buttons.map((entry) => textOf(entry.children));
  for (const banned of ['重试', '纠偏', '自动恢复', '跳过']) {
    assert.equal(labels.some((entry) => entry.includes(banned)), false, '不许新增自动处置入口：' + banned);
  }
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
  // 主按钮还是「停」：等待块不改主按钮。
  const main = mainButtons(rendered);
  assert.equal(main.length, 1);
  assert.equal(textOf(main[0].children).trim(), '停');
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

