// 4.3 验收（面板侧）：新对话设置从宿主目录联动、模板与计划设置都能保存，任务指令常驻可见。
//
// 面板是 React 组件，这里不装 DOM：
//   · 用一个按顺序喂 state 的假 React 渲染出整棵元素树；
//   · 点按钮就是直接调它的 onClick，再检查发出去的 POST 载荷；
//   · 名单/标签/顺序都从渲染出来的文本里断言。

import test from 'node:test';
import assert from 'node:assert/strict';

const DOC = 'F:/docs/plan.md';

const ROW = {
  doc: DOC,
  name: 'plan.md',
  rel: 'plan.md',
  docId: 'abc',
  ok: true,
  state: 'blocked',
  format: 2,
  needsCopy: false,
  round: 3,
  done: 1,
  total: 4,
  remaining: 3,
  reason: 'human-stop',
  reasonText: '人叫停',
  next: '点「恢复」接着跑。',
  session: 'session-1',
  updated: '2026-11-24T08:00:00.000Z',
  foreign: false,
  gateConfigured: false,
  canFormat: true,
  canCopy: true,
  formatBlockedReason: '',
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
};

const SETTINGS_VIEW = {
  ok: true,
  file: 'F:/home/.dsh/round-loop/settings.json',
  exists: true,
  error: '',
  templates: [
    { id: 't1', name: '默认套', settings: { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' } },
  ],
  defaultTemplateId: 't1',
  plan: {
    doc: DOC,
    session: { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' },
    from: 'plan',
    template: null,
    settingsSaved: true,
    templateId: '',
    templateSnapshot: null,
  },
  catalogs: {
    presets: [{ id: 'fast', name: '快速' }, { id: 'broken', name: '坏模式', broken: '缺依赖' }],
    presetError: '',
    providers: [
      { id: 'prov-a', name: '运营商 A', models: [{ id: 'model-1', name: '模型 1' }] },
      { id: 'prov-b', name: '运营商 B', models: [{ id: 'model-2', name: '模型 2' }] },
    ],
    providerError: '',
  },
  modelInfo: {
    efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }],
    defaultEffort: 'low',
    error: '',
  },
};

const defaults = {
  selection: { root: '', doc: DOC },
  workspaces: [{ id: 'ws', path: 'F:/docs', title: 'Docs' }],
  list: { root: 'F:/docs', rootFrom: 'session', rows: [ROW], others: [] },
  draft: { open: '开场 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: '', maxRounds: 20 },
  sessionDraft: { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' },
  settingsView: SETTINGS_VIEW,
  settingsError: '',
  templateId: 't1',
  templateName: '常用',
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
        // 函数组件在这里就地调用，等价于 React 渲染它；标签之类的包装组件才看得见。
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

function stubFetch(payloadFor) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const body = options && options.body ? JSON.parse(String(options.body)) : null;
    const call = { url: String(url), body };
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

function button(text, buttons, label) {
  const found = buttons.find((entry) => textOf(entry.children).includes(label));
  assert.ok(found, '找不到按钮：' + label + '（页面文本：' + text.slice(0, 300) + '）');
  return found;
}

test('渲染：信息层级、常驻开场/收尾句、宿主目录联动、当前计划来源', async () => {
  const { text } = await render();
  for (const label of [
    '工作区',
    '文档路径',
    '文档 1',
    '新对话设置',
    '任务指令',
    '开场句',
    '收尾句',
    '次级设置',
    '对话模式',
    '运营商',
    '模型',
    '思考强度',
    '保存为这份计划',
    '套用到这份计划',
    '保存为模板',
    '开始',
    '停',
    '恢复',
    '检验',
    '格式化副本',
  ]) {
    assert.ok(text.includes(label), '面板上应当有「' + label + '」；实际文本：' + text.slice(0, 400));
  }
  assert.ok(text.indexOf('工作区') < text.indexOf('文档路径'));
  assert.ok(text.indexOf('文档路径') < text.indexOf('文档 1'));
  assert.ok(text.indexOf('文档 1') < text.indexOf('新对话设置'));
  assert.ok(text.indexOf('新对话设置') < text.indexOf('任务指令'));
  // 宿主目录：模式、运营商、模型与强度都渲染成选项。
  assert.ok(text.includes('快速'));
  assert.ok(text.includes('坏模式（不可用：缺依赖）'));
  assert.ok(text.includes('运营商 A'));
  assert.ok(text.includes('模型 1'));
  assert.ok(text.includes('低'));
  // 计划来源。
  assert.ok(text.includes('这份计划保存的'));
  assert.ok(text.includes('默认套（默认）'));
});

test('开始：只提交任务指令，不顺手改写会话设置', async () => {
  const { buttons } = await render();
  const stub = stubFetch({ ok: true, text: '已挂上' });
  try {
    await button('', buttons, '开始').props.onClick();
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].url, '/round-loop/api/action');
    assert.equal(stub.calls[0].body.action, 'start');
    assert.equal(stub.calls[0].body.doc, DOC);
    assert.deepEqual(Object.keys(stub.calls[0].body.config).sort(), ['close', 'gate', 'granularity', 'maxRounds', 'open']);
    assert.equal('preset' in stub.calls[0].body.config, false);
    assert.equal('model' in stub.calls[0].body.config, false);
  } finally {
    stub.restore();
  }
});

test('保存为这份计划：POST 里带 session 四项；套用模板带 templateId', async () => {
  const first = await render();
  const stub = stubFetch({ ok: true, text: '已保存', config: ROW.config });
  try {
    await button(first.text, first.buttons, '保存为这份计划').props.onClick();
    assert.equal(stub.calls[0].body.action, 'save');
    assert.deepEqual(stub.calls[0].body.session, {
      preset: 'fast',
      provider: 'prov-a',
      model: 'model-1',
      effort: 'high',
    });
  } finally {
    stub.restore();
  }

  const second = await render();
  const stub2 = stubFetch({ ok: true, text: '已套用', config: ROW.config });
  try {
    await button(second.text, second.buttons, '套用到这份计划').props.onClick();
    assert.equal(stub2.calls[0].body.action, 'save');
    assert.equal(stub2.calls[0].body.templateId, 't1');
    assert.equal('session' in stub2.calls[0].body, false);
  } finally {
    stub2.restore();
  }
});

test('模板管理：保存当前设置为模板、设为默认、删除', async () => {
  const saved = await render({ templateName: '常用' });
  const stub = stubFetch({
    ok: true,
    template: { id: 'tpl-new', name: '常用' },
    settings: { templates: [{ id: 'tpl-new', name: '常用', settings: {} }], defaultTemplateId: '' },
  });
  try {
    await button(saved.text, saved.buttons, '保存为模板').props.onClick();
    assert.equal(stub.calls[0].body.action, 'save-template');
    assert.equal(stub.calls[0].body.name, '常用');
    assert.deepEqual(stub.calls[0].body.session, {
      preset: 'fast',
      provider: 'prov-a',
      model: 'model-1',
      effort: 'high',
    });
  } finally {
    stub.restore();
  }

  const chosen = await render();
  const stub2 = stubFetch({
    ok: true,
    settings: { templates: SETTINGS_VIEW.templates, defaultTemplateId: 't1' },
  });
  try {
    await button(chosen.text, chosen.buttons, '设为默认').props.onClick();
    assert.equal(stub2.calls[0].body.action, 'set-default-template');
    assert.equal(stub2.calls[0].body.id, 't1');
  } finally {
    stub2.restore();
  }

  const removed = await render();
  const stub3 = stubFetch({
    ok: true,
    removed: true,
    settings: { templates: [], defaultTemplateId: '' },
  });
  try {
    await button(removed.text, removed.buttons, '删除').props.onClick();
    assert.equal(stub3.calls[0].body.action, 'delete-template');
    assert.equal(stub3.calls[0].body.id, 't1');
  } finally {
    stub3.restore();
  }
});

test('校验与副本：检验只读；格式化副本带上工作区、先 preview，确认时带预览指纹', async () => {
  const checked = await render();
  const stub = stubFetch({ ok: true, passed: true, text: '检验通过', problems: [], warnings: [] });
  try {
    await button(checked.text, checked.buttons, '检验').props.onClick();
    assert.equal(stub.calls[0].body.action, 'check');
    assert.equal(stub.calls[0].body.doc, DOC);
  } finally {
    stub.restore();
  }

  const copied = await render();
  const stub2 = stubFetch({
    ok: true,
    dryRun: true,
    target: 'F:/docs/round-loop/plan.md',
    sourceHash: 'hash-1',
    canUse: true,
    check: { ok: true, exitCode: 0, problems: [], warnings: [] },
    text: '预演',
  });
  try {
    await button(copied.text, copied.buttons, '格式化副本').props.onClick();
    assert.equal(stub2.calls[0].body.action, 'format-copy');
    assert.equal(stub2.calls[0].body.dryRun, true);
    assert.equal(stub2.calls[0].body.doc, DOC);
    assert.equal(stub2.calls[0].body.root, 'F:/docs', '落点跟着面板解析出来的工作区走');
  } finally {
    stub2.restore();
  }

  // 预览卡：先显示落点、再等确认；确认时带源文件指纹与同一个工作区。
  const preview = await render({
    copy: {
      phase: 'preview',
      source: DOC,
      items: [{ text: '一件事' }],
      target: 'F:/docs/round-loop/plan.md',
      sourceHash: 'hash-1',
      canUse: true,
      check: { ok: true, exitCode: 0, problems: [], warnings: [] },
      text: '预演（没有写盘）',
    },
  });
  assert.ok(preview.text.includes('目标：F:/docs/round-loop/plan.md'), '预览要写出落点');
  assert.equal(preview.text.includes('同目录'), false, '落点不再是源文件同目录');
  const stub3 = stubFetch({
    ok: true,
    written: true,
    registered: true,
    target: 'F:/docs/round-loop/plan.md',
    check: { ok: true, exitCode: 0, problems: [], warnings: [] },
    text: '已写入计划',
  });
  try {
    await button(preview.text, preview.buttons, '确认生成副本').props.onClick();
    assert.equal(stub3.calls[0].body.action, 'format-copy');
    assert.equal(stub3.calls[0].body.root, 'F:/docs');
    assert.equal(stub3.calls[0].body.expectSourceHash, 'hash-1');
    assert.equal(stub3.calls[0].body.dryRun, undefined, '确认落盘不再带 dryRun');
  } finally {
    stub3.restore();
  }
});

test('路径校验通过后才出现「使用此文档」，注册走 register', async () => {
  const doc = 'F:/docs/new.md';
  const { text, buttons } = await render({
    selection: { root: '', doc: '' },
    list: { root: 'F:/docs', rootFrom: 'session', rows: [], others: [] },
    draft: null,
    sessionDraft: null,
    pathDraft: doc,
    pathCheck: { phase: 'done', doc, passed: true, problems: [], warnings: [], next: '要开跑就点「开始」。' },
  });
  assert.ok(text.includes('格式符合，可以使用'));
  assert.ok(text.includes('使用此文档'));

  const stub = stubFetch({ ok: true, registered: true, text: '已使用' });
  try {
    await button(text, buttons, '使用此文档').props.onClick();
    assert.equal(stub.calls[0].body.action, 'register');
    assert.equal(stub.calls[0].body.doc, doc);
  } finally {
    stub.restore();
  }
});

test('路径校验失败：逐条列问题，源文档不会被登记', async () => {
  const doc = 'F:/docs/bad.md';
  const { text, buttons } = await render({
    selection: { root: '', doc: '' },
    list: { root: 'F:/docs', rootFrom: 'session', rows: [], others: [] },
    draft: null,
    sessionDraft: null,
    pathDraft: doc,
    pathCheck: {
      phase: 'done',
      doc,
      passed: false,
      problems: [{ code: 'FORMAT_NOT_CURRENT', exitCode: 1, message: '只接受 format: 2' }],
      warnings: [],
      next: '用「格式化副本」生成 v2。',
    },
  });
  assert.ok(text.includes('格式不符合，需要格式化'));
  assert.ok(text.includes('只接受 format: 2'));
  assert.ok(text.includes('格式化副本'));
  const registerButton = buttons.find((entry) => textOf(entry.children).includes('使用此文档'));
  assert.equal(registerButton, undefined);
});
test('路径校验发现文档正在跑：格式化副本禁用并说明原因', async () => {
  const doc = 'F:/docs/running.md';
  const { text, buttons } = await render({
    selection: { root: '', doc: '' },
    list: { root: 'F:/docs', rootFrom: 'session', rows: [], others: [] },
    draft: null,
    sessionDraft: null,
    pathDraft: doc,
    pathCheck: {
      phase: 'done',
      doc,
      passed: false,
      state: 'running',
      problems: [{ code: 'FORMAT_NOT_CURRENT', exitCode: 1, message: '只接受 format: 2' }],
      warnings: [],
      next: '',
    },
  });
  assert.ok(text.includes('这份文档正在跑（running）'));
  const copyButton = buttons.find((entry) => textOf(entry.children).includes('格式化副本'));
  assert.ok(copyButton, '按钮要渲染出来，只是禁用');
  assert.equal(copyButton.props.disabled, true);
});
test('重新校验：重新发起只读 check，仍然不登记', async () => {
  const doc = 'F:/docs/recheck.md';
  const { text, buttons } = await render({
    selection: { root: '', doc: '' },
    list: { root: 'F:/docs', rootFrom: 'session', rows: [], others: [] },
    draft: null,
    sessionDraft: null,
    pathDraft: doc,
    pathCheck: { phase: 'done', doc, passed: true, state: 'ready', problems: [], warnings: [], next: '' },
  });
  const stub = stubFetch({ ok: true, passed: true, state: 'ready', text: '通过', problems: [], warnings: [] });
  try {
    await button(text, buttons, '重新校验').props.onClick();
    assert.equal(stub.calls[0].body.action, 'check');
    assert.equal(stub.calls[0].body.doc, doc);
    assert.equal(stub.calls.length, 1);
  } finally {
    stub.restore();
  }
});
