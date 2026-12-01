// 面板测试公用件：不装 DOM 的假 React + 按索引喂 state 的渲染器。
//
// 面板是 React 组件，这里不装 DOM：用一个按顺序喂 state 的假 React 渲染整棵元素树，
// 再从渲染出来的文本 / 按钮 / POST 载荷里断言。Host 给的快照是唯一真相，面板不另推一份。
//
// 组件状态顺序（与 lib/client.js 顶部注释一致，改那边就要同步这里）：
//   1 snapshot   2 busy        3 error           4 message        5 revision
//   6 dialog     7 pickPath    8 pickCheck       9 pickCopy      10 settingsView
//   11 settingsError 12 draftEdit 13 sessionEdit 14 confirmDiscard 15 templateId 16 templateName
//   17 scheduleEdit 18 forceStop 19 rerun

import assert from 'node:assert/strict';

export const STATE_ORDER = [
  'snapshot',
  'busy',
  'error',
  'message',
  'revision',
  'dialog',
  'pickPath',
  'pickCheck',
  'pickCopy',
  'settingsView',
  'settingsError',
  'draftEdit',
  'sessionEdit',
  'confirmDiscard',
  'templateId',
  'templateName',
  'scheduleEdit',
  'forceStop',
  'rerun',
];

export const WORKSPACE = 'F:/docs';
export const PLAN_PATH = 'F:/docs/round-loop/plan.md';

/** runner.snapshot() 的产物：面板只负责画这些字段。 */
export function makeSnapshot(overrides = {}) {
  // 显式传 monitor: undefined 表示「这份快照没有 monitor」（老 Host），不能拿默认值顶上。
  const monitor = 'monitor' in overrides ? overrides.monitor : makeMonitor();
  return {
    ok: true,
    hostId: 'test-host',
    configDir: 'F:/home/.dsh/round-loop',
    doc: PLAN_PATH,
    id: 'plan-doc-id',
    configFile: 'F:/home/.dsh/round-loop/plans/plan-doc-id.json',
    configExists: true,
    config: {
      open: '开场 {{doc}}',
      close: '收尾 {{doc}}',
      granularity: '一次一项',
      gate: '',
      maxRounds: 20,
      preset: 'fast',
      provider: 'prov-a',
      model: 'model-1',
      effort: 'high',
      settingsSaved: true,
      settingsFrom: 'plan',
      templateId: '',
      templateName: '',
      workspace: '',
    },
    hasBlock: true,
    format: 2,
    needsCopy: false,
    state: 'blocked',
    round: 2,
    roundRaw: 1,
    owner: '',
    foreign: false,
    foreignNote: '',
    session: 'session-1',
    monitor,
    baseline: '',
    reason: 'human-stop',
    reasonText: '人叫停',
    updated: '2026-11-26T08:00:00.000Z',
    total: 5,
    done: 2,
    remaining: 3,
    // 新 Host 的清单字段：条目与三个计数同源（2 已勾 / 5 条）。老 Host 用 checklist: undefined 模拟。
    checklist: [
      { number: 1, checked: true, text: '写清单' },
      { number: 2, checked: false, text: '画卡片' },
      { number: 3, checked: true, text: '跑测试' },
      { number: 4, checked: false, text: '写 README' },
      { number: 5, checked: false, text: '看真机' },
    ],
    archive: { total: 0, items: [] },
    archivedTotal: 0,
    completedTotal: 2,
    planTotal: 5,
    hash: '0123456789abcdef',
    progressBaseline: '',
    archiveHash: '',
    extras: {},
    records: [],
    note: null,
    gateConfigured: false,
    next: '点「恢复」接着跑。',
    ...overrides,
    monitor,
  };
}

/** Host 侧 monitorFor() 的产物：文档阶段 + 会话被动状态 + 对齐结果。 */
export function makeMonitor({
  round = 2,
  state = 'blocked',
  docStage = { code: state, text: '已阻塞' },
  status = 'inactive',
  label = '未活动',
  detail = '当前没有活动 Agent',
  alignment = { code: 'normal', text: '对齐正常', hint: '', attention: false },
  sampledAt = '2026-11-26T08:00:00.000Z',
} = {}) {
  return {
    round,
    docState: state,
    docStage,
    sessionId: 'session-1',
    session: {
      status,
      label,
      detail,
      running: status === 'active',
      pendingInput: [],
      queueCount: 0,
      error: '',
      sampleAt: sampledAt ? Date.parse(sampledAt) : 0,
      sampledAt,
    },
    alignment,
    sampledAt,
  };
}

/** 已加载的一份计划（/plan 载荷里的 plan）。 */
export function makePlan(overrides = {}) {
  const snapshot = overrides.snapshot === undefined ? makeSnapshot() : overrides.snapshot;
  return {
    state: 'loaded',
    path: PLAN_PATH,
    dir: 'F:/docs/round-loop',
    archive: 'F:/docs/round-loop/archive',
    exists: true,
    readable: true,
    reason: '',
    message: '',
    backup: '',
    source: 'F:/docs/source.md',
    formattedAt: '2026-11-26T07:00:00.000Z',
    snapshot,
    config: snapshot?.config ?? null,
    ...overrides,
  };
}

/** /plan 载荷。 */
export function makePayload(overrides = {}) {
  return {
    ok: true,
    root: WORKSPACE,
    rootFrom: 'session',
    workspaceName: 'Docs',
    dialogAvailable: true,
    plan: makePlan(),
    ...overrides,
  };
}

export const PANEL_DEFAULTS = {
  snapshot: makePayload(),
  busy: false,
  error: '',
  message: '',
  revision: 0,
  dialog: '',
  pickPath: '',
  pickCheck: null,
  pickCopy: null,
  settingsView: null,
  settingsError: '',
  draftEdit: null,
  sessionEdit: null,
  confirmDiscard: false,
  templateId: '',
  templateName: '',
  scheduleEdit: null,
  forceStop: false,
  rerun: false,
};

export function stateValues(overrides = {}) {
  const merged = { ...PANEL_DEFAULTS, ...overrides };
  return STATE_ORDER.map((key) => merged[key]);
}

export function fakeRequireWithState(values) {
  let index = 0;
  return (name) => {
    if (name !== 'react') throw new Error('没有这个模块：' + name);
    return {
      createElement: (type, props, ...children) => {
        // 函数组件就地调用，等价于 React 渲染它；标签之类的包装组件才看得见。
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

export function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return textOf(node.children);
}

export function collect(node, predicate, out = []) {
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

/** 渲染一次面板；返回元素树、文本、按钮与全部节点。 */
export function renderPanel(client, overrides = {}, { sessionId = 'session-1' } = {}) {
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
  assert.equal(typeof slots.component, 'function', '面板 body 没注册上');
  const tree = slots.component({ sessionId, actions: {} });
  return {
    tree,
    text: textOf(tree),
    buttons: collect(tree, (node) => node.type === 'button'),
    inputs: collect(tree, (node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea'),
    nodes: collect(tree, () => true),
  };
}

/** 找按钮：按可见文字包含。找不到就把页面文本带进断言，方便定位。 */
export function buttonByText(rendered, label) {
  const found = rendered.buttons.find((entry) => textOf(entry.children).includes(label));
  assert.ok(found, '找不到按钮：' + label + '（页面文本：' + String(rendered.text).slice(0, 400) + '）');
  return found;
}

/**
 * 假 fetch：按 URL 分发，记下每次调用的 url 与 body。
 * @param {(call: {url: string, body: any}) => any} payloadFor - 返回这一条请求的 JSON 载荷。
 */
export function stubFetch(payloadFor) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const raw = options && options.body ? String(options.body) : '';
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    const call = { url: String(url), body, method: String(options?.method || 'GET') };
    calls.push(call);
    const payload = typeof payloadFor === 'function' ? payloadFor(call) : payloadFor;
    return { ok: true, status: 200, json: async () => payload };
  };
  return {
    calls,
    restore() {
      if (previous === undefined) delete globalThis.fetch;
      else globalThis.fetch = previous;
    },
  };
}

/** 只返回某个 POST 动作的那些调用。 */
export function actionCalls(calls) {
  return calls.filter((call) => String(call.url).endsWith('/action'));
}

/**
 * 会真的存 state 的假 React：点按钮 → setter 写值 → 重新渲染。
 *
 * 只跑组件体，不跑 effect：Esc、打开时聚焦、关闭回焦这些是「真机」项，
 * 这里验的是「点哪一个按钮会发出什么请求、界面跟着变成什么样」。
 */
export function createLivePanel(client, overrides = {}, { sessionId = 'session-1' } = {}) {
  const values = stateValues(overrides);
  let cursor = 0;
  let component = null;
  const require = (name) => {
    if (name !== 'react') throw new Error('没有这个模块：' + name);
    return {
      createElement: (type, props, ...children) => {
        if (typeof type === 'function') return type({ ...(props || {}), children });
        return { type, props: props || {}, children };
      },
      useState: (initial) => {
        const index = cursor;
        cursor += 1;
        if (index >= values.length) values[index] = typeof initial === 'function' ? initial() : initial;
        const set = (next) => {
          values[index] = typeof next === 'function' ? next(values[index]) : next;
        };
        return [values[index], set];
      },
      useEffect: () => {},
      useCallback: (fn) => fn,
    };
  };

  const plugin = client.createPlugin(require);
  plugin.apply({
    slots: {
      inject(name, callback) {
        callback();
        return () => {};
      },
      register(options, registered) {
        component = registered;
        return () => {};
      },
    },
    sidebarRightTabs: { register: () => () => {} },
    effect(run) {
      run();
    },
  });
  assert.equal(typeof component, 'function', '面板 body 没注册上');

  const view = () => {
    cursor = 0;
    const tree = component({ sessionId, actions: {} });
    return {
      tree,
      text: textOf(tree),
      buttons: collect(tree, (node) => node.type === 'button'),
      inputs: collect(tree, (node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea'),
      nodes: collect(tree, () => true),
    };
  };

  return {
    view,
    /** 点一个按钮（异步处理也等它跑完），返回点完之后的样子。 */
    async click(label) {
      const button = buttonByText(view(), label);
      await button.props.onClick?.();
      // 处理函数里可能有未 return 的异步链（例如先 setLoading 再 await fetch）：等一轮事件循环再取新树。
      await new Promise((resolve) => setImmediate(resolve));
      return view();
    },
    /** 点遮罩：等价于点最外层那个 fixed 遮罩。 */
    async clickOverlay() {
      const overlay = collect(view().tree, (node) => node.props?.style?.position === 'fixed')[0];
      assert.ok(overlay, '没有找到遮罩');
      await overlay.props.onClick?.();
      return view();
    },
  };
}
