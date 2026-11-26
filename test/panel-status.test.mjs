// 2.1 验收（面板侧）：文档列表行与当前文档详情分别显示文档阶段、会话阶段和对齐结果。
//
// 面板是 React 组件，这里不装 DOM：用按顺序喂 state 的假 React 渲染整棵元素树，
// 再从渲染出来的文本里断言。Host 给的 monitor 视图是唯一真相，面板不另推一份。

import test from 'node:test';
import assert from 'node:assert/strict';

const DOC = 'F:/docs/plan.md';
const DOC2 = 'F:/docs/other.md';

const BASE_CONFIG = {
  open: '开场 {{doc}}',
  close: '收尾 {{doc}}',
  granularity: '一次一项',
  gate: '',
  maxRounds: 20,
  preset: '',
  provider: '',
  model: '',
  effort: '',
  settingsSaved: false,
  settingsFrom: 'none',
  templateId: '',
  templateName: '',
  workspace: '',
};

/** Host 侧 monitorOf() 的产物：这里按真实字段造，面板只负责画。 */
function monitorFixture({
  state = 'running',
  round = 1,
  sessionId = 'session-live',
  status = 'active',
  label = '运行中',
  detail = '正在执行',
  alignment = { code: 'normal', text: '对齐正常', hint: '', attention: false },
  docStage = { code: state, text: '进行中' },
  sampledAt = '2026-11-25T08:00:00.000Z',
} = {}) {
  return {
    round,
    docState: state,
    docStage,
    sessionId: sessionId,
    session: { status, label, detail, running: status === 'active', pendingInput: [], queueCount: 0, error: '', sampleAt: sampledAt ? Date.parse(sampledAt) : 0, sampledAt },
    alignment,
    sampledAt,
  };
}

function rowFixture(overrides = {}) {
  return {
    doc: DOC,
    name: 'plan.md',
    rel: 'plan.md',
    docId: 'abc',
    ok: true,
    state: 'running',
    format: 2,
    needsCopy: false,
    round: 1,
    done: 0,
    total: 2,
    remaining: 2,
    reason: '',
    reasonText: '',
    next: '',
    session: 'session-live',
    updated: '2026-11-25T08:00:00.000Z',
    foreign: false,
    gateConfigured: true,
    canFormat: false,
    canCopy: false,
    formatBlockedReason: '状态 running：格式化会把状态重新写成 blocked，等于把这一轮停掉；先停再洗。',
    config: { ...BASE_CONFIG },
    monitor: monitorFixture(),
    ...overrides,
  };
}

const defaults = {
  selection: { root: '', doc: DOC },
  workspaces: [{ id: 'ws', path: 'F:/docs', title: 'Docs', hasDocs: true }],
  list: { root: 'F:/docs', rootFrom: 'session', rows: [rowFixture()], others: [] },
  draft: { open: '开场 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: '', maxRounds: 20 },
  sessionDraft: { preset: '', provider: '', model: '', effort: '' },
  settingsView: null,
  settingsError: '',
  templateId: '',
  templateName: '',
  pathDraft: '',
  pathCheck: null,
  copy: null,
  check: null,
  busy: false,
  error: '',
  message: '',
  revision: 0,
};

function fakeRequireWithState(values) {
  let index = 0;
  return (name) => {
    if (name !== 'react') throw new Error('没有这个模块：' + name);
    return {
      createElement: (type, props, ...children) => {
        if (typeof type === 'function') return type({ ...(props || {}), children });
        return { type, props: props || {}, children };
      },
      useState: (initial) => {
        const value = index < values.length ? values[index] : typeof initial === 'function' ? initial() : initial;
        index += 1;
        return [value, () => {}];
      },
      useEffect: () => {},
      useCallback: (fn) => fn,
    };
  };
}

function stateValues(overrides = {}) {
  const merged = { ...defaults, ...overrides };
  return [
    merged.selection,
    merged.workspaces,
    merged.list,
    merged.draft,
    merged.sessionDraft,
    merged.settingsView,
    merged.settingsError,
    merged.templateId,
    merged.templateName,
    merged.pathDraft,
    merged.pathCheck,
    merged.copy,
    merged.check,
    merged.busy,
    merged.error,
    merged.message,
    merged.revision,
  ];
}

let plugin = null;
async function loadPanel() {
  if (!plugin) {
    await import('../lib/client.js');
    plugin = globalThis.__ROUND_LOOP_CLIENT__;
  }
  return plugin;
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.children);
}

function collect(node, predicate, out = []) {
  if (node === null || node === undefined || node === false) return out;
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, out);
    return out;
  }
  if (typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  collect(node.children, predicate, out);
  return out;
}

async function render(overrides = {}) {
  const client = await loadPanel();
  const factory = client.createPlugin(fakeRequireWithState(stateValues(overrides)));
  const slots = {
    inject(name, callback) {
      callback();
      return () => {};
    },
    register(options, component) {
      slots.component = component;
      return () => {};
    },
  };
  factory.apply({
    slots,
    sidebarRightTabs: { register: () => () => {} },
    effect(run) {
      run();
    },
  });
  const tree = slots.component({ sessionId: 'session-1', actions: {} });
  return { tree, text: textOf(tree), buttons: collect(tree, (node) => node.type === 'button') };
}

/** 最小同时包含这些词的那棵子树文本：用来只看「当前轮对照」卡，不混进列表行。 */
function smallestTextContaining(tree, ...needles) {
  const nodes = collect(tree, (node) => needles.every((needle) => textOf(node).includes(needle)));
  if (nodes.length === 0) return '';
  return nodes.map(textOf).sort((left, right) => left.length - right.length)[0];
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

test('格式化副本预览：卡片给出落点 round-loop/plan.md，不再说「同目录」', async () => {
  const { text } = await render({
    copy: {
      phase: 'preview',
      source: DOC,
      items: [],
      target: 'F:/docs/round-loop/plan.md',
      sourceHash: 'hash-1',
      canUse: true,
      check: { ok: true, exitCode: 0, problems: [], warnings: [] },
      text: '预演（没有写盘）：F:/docs/plan-v1.md',
    },
  });
  assert.ok(text.includes('目标：F:/docs/round-loop/plan.md'), '预览卡要写出落点');
  assert.equal(text.includes('同目录'), false, '落点不再是源文件同目录');
});

test('运行中：详情卡同时给出文档阶段、会话阶段和对齐结果', async () => {
  const { tree, text } = await render();
  assert.ok(text.includes('当前轮对照'), '详情卡要有当前轮对照；实际：' + text.slice(0, 400));
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '文档阶段'), '进行中');
  assert.equal(valueOf(rows, '对应会话'), '运行中（正在执行）');
  assert.equal(valueOf(rows, '对齐结果'), '对齐正常');
  assert.ok(text.includes('会话采样：2026-11-25T08:00:00.000Z'), '要显示采样时间');
  // 正常运行不出现「未对齐」「未活动」这类噪音。
  assert.equal(text.includes('未对齐'), false);
  assert.equal(text.includes('未活动'), false);
});

test('等待 Subagent / 待输入：仍是运行中，只多一个细节', async () => {
  const { tree } = await render({
    list: {
      root: 'F:/docs',
      rootFrom: 'session',
      rows: [rowFixture({ monitor: monitorFixture({ detail: '等待输入' }) })],
      others: [],
    },
  });
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '对应会话'), '运行中（等待输入）');
  assert.equal(valueOf(rows, '对齐结果'), '对齐正常');
});

test('未对齐：会话未活动只提示，不出现自动处置按钮', async () => {
  const monitor = monitorFixture({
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
  const { tree, text, buttons } = await render({
    list: { root: 'F:/docs', rootFrom: 'session', rows: [rowFixture({ monitor })], others: [] },
  });
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '对应会话'), '未活动（当前没有活动 Agent（不等于会话永久停止））');
  assert.equal(valueOf(rows, '对齐结果'), '文档与会话未对齐');
  assert.ok(text.includes('插件不会自动改文档'), '要说明不纠偏');
  const alignmentRow = rows.find((row) => row.label === '对齐结果');
  assert.equal(alignmentRow.style.color, 'var(--dsw-alias-state-error, #d95050)', '未对齐用高对比色');
  const labels = buttons.map((button) => textOf(button.children));
  for (const label of ['开始', '停', '恢复', '检验', '格式化副本']) {
    assert.ok(labels.some((entry) => entry.includes(label)), '既有动作要保留：' + label);
  }
  for (const banned of ['重试', '纠偏', '自动恢复', '跳过']) {
    assert.equal(labels.some((entry) => entry.includes(banned)), false, '不许新增自动处置入口：' + banned);
  }
});

test('收尾后等待下一轮：旧会话不挂在第 N 轮下面', async () => {
  const monitor = monitorFixture({
    state: 'ready',
    round: 2,
    sessionId: '',
    status: 'none',
    label: '无当前会话',
    detail: '这一轮没有绑定会话',
    docStage: { code: 'ready', text: '等待下一轮' },
    alignment: { code: 'waiting', text: '等待下一轮', hint: '上一轮已收尾，等待第 2 轮开始。', attention: false },
    sampledAt: '',
  });
  const { tree, text } = await render({
    list: {
      root: 'F:/docs',
      rootFrom: 'session',
      rows: [rowFixture({ state: 'ready', round: 3, session: '', monitor })],
      others: [],
    },
  });
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '文档阶段'), '等待下一轮');
  assert.equal(valueOf(rows, '对应会话'), '无当前会话（这一轮没有绑定会话）');
  assert.equal(valueOf(rows, '对齐结果'), '等待下一轮');
  assert.ok(text.includes('上一轮已收尾，等待第 2 轮开始。'));
});

test('正在创建本轮会话：短暂没有会话不算未对齐', async () => {
  const monitor = monitorFixture({
    status: 'none',
    sessionId: '',
    label: '无当前会话',
    detail: '这一轮没有绑定会话',
    alignment: { code: 'creating', text: '正在创建本轮会话', hint: '正在创建第 1 轮会话，短暂没有会话是正常的。', attention: false },
  });
  const { tree } = await render({
    list: { root: 'F:/docs', rootFrom: 'session', rows: [rowFixture({ monitor })], others: [] },
  });
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '对齐结果'), '正在创建本轮会话');
});

test('已完成与已阻塞：终态各自可读，阻塞保留既有原因', async () => {
  const done = await render({
    list: {
      root: 'F:/docs',
      rootFrom: 'session',
      rows: [
        rowFixture({
          state: 'done',
          round: 5,
          session: '',
          monitor: monitorFixture({
            state: 'done',
            round: 5,
            sessionId: '',
            status: 'none',
            label: '无当前会话',
            detail: '这一轮没有绑定会话',
            docStage: { code: 'done', text: '已完成' },
            alignment: { code: 'done', text: '已完成', hint: '文档已完成，不再开对话。', attention: false },
            sampledAt: '',
          }),
        }),
      ],
      others: [],
    },
  });
  const doneRows = monitorRows(done.tree);
  assert.equal(valueOf(doneRows, '文档阶段'), '已完成');
  assert.equal(valueOf(doneRows, '对齐结果'), '已完成');
  assert.equal(done.text.includes('运行中'), false, 'done 不显示运行中的会话');

  const blocked = await render({
    list: {
      root: 'F:/docs',
      rootFrom: 'session',
      rows: [
        rowFixture({
          state: 'blocked',
          round: 2,
          reason: 'human-stop',
          reasonText: '人叫停',
          next: '点「恢复」接着跑。',
          monitor: monitorFixture({
            state: 'blocked',
            round: 2,
            docStage: { code: 'blocked', text: '已阻塞' },
            alignment: { code: 'blocked', text: '已阻塞', hint: '', attention: false },
          }),
        }),
      ],
      others: [],
    },
  });
  const blockedRows = monitorRows(blocked.tree);
  assert.equal(valueOf(blockedRows, '文档阶段'), '已阻塞');
  assert.equal(valueOf(blockedRows, '对应会话'), '运行中（正在执行）', '阻塞也要独立显示会话状态');
  assert.ok(blocked.text.includes('卡住原因：人叫停'), '保留既有阻塞原因');
  assert.ok(blocked.text.includes('点「恢复」接着跑。'));
});

test('会话状态未知：显示「未知」，不显示「已停止」也不显示「运行中」', async () => {
  const monitor = monitorFixture({
    status: 'unknown',
    label: '会话状态未知',
    detail: '读不到会话状态（boom）',
    alignment: { code: 'unknown', text: '会话状态未知', hint: '读不到第 1 轮会话的状态；未知不等于停止，下一拍会重新读。', attention: true },
    sampledAt: '',
  });
  const { tree, text } = await render({
    list: { root: 'F:/docs', rootFrom: 'session', rows: [rowFixture({ monitor })], others: [] },
  });
  const rows = monitorRows(tree);
  assert.equal(valueOf(rows, '对应会话'), '会话状态未知（读不到会话状态（boom））');
  assert.equal(valueOf(rows, '对齐结果'), '会话状态未知');
  assert.equal(text.includes('已停止'), false);
  assert.equal(text.includes('运行中'), false);
});

test('列表行：每行都有轮号、文档阶段、会话阶段和对齐摘要', async () => {
  const normal = rowFixture();
  const mismatched = rowFixture({
    doc: DOC2,
    name: 'other.md',
    rel: 'other.md',
    round: 2,
    monitor: monitorFixture({
      round: 2,
      status: 'inactive',
      label: '未活动',
      detail: '当前没有活动 Agent（不等于会话永久停止）',
      alignment: { code: 'mismatch', text: '文档与会话未对齐', hint: '', attention: true },
    }),
  });
  const { tree } = await render({
    list: { root: 'F:/docs', rootFrom: 'session', rows: [normal, mismatched], others: [] },
  });
  const items = collect(tree, (node) => node.type === 'li');
  assert.equal(items.length, 2);
  const texts = items.map(textOf);
  assert.ok(texts[0].includes('第 1 轮') && texts[0].includes('运行中') && texts[0].includes('对齐正常'), texts[0]);
  assert.ok(
    texts[1].includes('第 2 轮') && texts[1].includes('未活动') && texts[1].includes('文档与会话未对齐'),
    texts[1],
  );
});

test('切换文档：详情只用当前选中那份的对照', async () => {
  const first = rowFixture({ round: 1 });
  const second = rowFixture({
    doc: DOC2,
    name: 'other.md',
    rel: 'other.md',
    round: 3,
    monitor: monitorFixture({
      round: 3,
      status: 'inactive',
      label: '未活动',
      detail: '当前没有活动 Agent（不等于会话永久停止）',
      alignment: { code: 'mismatch', text: '文档与会话未对齐', hint: '', attention: true },
    }),
  });
  const { tree } = await render({
    selection: { root: '', doc: DOC2 },
    list: { root: 'F:/docs', rootFrom: 'session', rows: [first, second], others: [] },
  });
  const card = smallestTextContaining(tree, '当前轮对照', '文档阶段');
  assert.ok(card.includes('第 3 轮'), card);
  assert.equal(card.includes('第 1 轮'), false, '不许沿用上一份文档的对照');
  assert.ok(card.includes('文档与会话未对齐'));
});

test('旧 Host 没有 monitor 字段：不画对照卡，也不抛', async () => {
  const legacy = rowFixture({ monitor: undefined });
  const { tree, text } = await render({
    list: { root: 'F:/docs', rootFrom: 'session', rows: [legacy], others: [] },
  });
  assert.equal(text.includes('当前轮对照'), false);
  assert.ok(text.includes('第 1 轮'), '原有轮号还在');
  assert.ok(monitorRows(tree).length === 0);
});
