// 3.1–3.4 / 4.1–4.3 验收（面板侧）：两个弹窗的行为与载荷。
//
// 面板是 React 组件，这里不装 DOM：
//   · createLivePanel 会真的存 state：点按钮 → 重新渲染，能验「关弹窗要先确认」这类连锁反应；
//   · 请求用假 fetch 记下 url 与 body，只断言发出去的东西。
// Esc、打开时聚焦、关闭回焦是「真机」项（任务 3.1 / 4.3 的验证口径写的是真机），这里不假装跑过。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PLAN_PATH,
  buttonByText,
  createLivePanel,
  makeMonitor,
  makePayload,
  makePlan,
  makeSnapshot,
  renderPanel,
  stubFetch,
  textOf,
} from './panel-harness.mjs';
import { openingPrefix } from '../lib/runner.mjs';

let plugin = null;
async function loadClient() {
  if (!plugin) {
    await import('../lib/client.js');
    plugin = globalThis.__ROUND_LOOP_CLIENT__;
  }
  return plugin;
}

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
    doc: PLAN_PATH,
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
  modelInfo: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'low', error: '' },
};

function loadedPayload() {
  return makePayload();
}

function emptyPayload() {
  return makePayload({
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
  });
}

// ---------- 4.1 弹窗字段与单次保存 ----------

test('主屏没有设置表单；点「新对话设置」才出现四个下拉、两句话与一个保存按钮', async () => {
  const client = await loadClient();
  const main = renderPanel(client, { snapshot: loadedPayload(), settingsView: SETTINGS_VIEW });
  for (const label of ['对话模式', '运营商', '思考强度', '开场句', '收尾句']) {
    assert.equal(main.text.includes(label), false, '首屏不该常驻设置表单：' + label);
  }
  const open = buttonByText(main, '新对话设置');
  assert.notEqual(open.props.disabled, true, '有计划时「新对话设置」可用');

  const dialog = renderPanel(client, { snapshot: loadedPayload(), dialog: 'settings', settingsView: SETTINGS_VIEW });
  for (const label of ['对话模式', '运营商', '模型', '思考强度', '开场句', '收尾句', '更多', '保存']) {
    assert.ok(dialog.text.includes(label), '弹窗里应当有「' + label + '」；实际：' + dialog.text.slice(0, 400));
  }
  // 次级设置收进「更多」折叠。
  for (const label of ['颗粒度', '终验命令', '轮数上限']) {
    assert.ok(dialog.text.includes(label), '更多里要有：' + label);
  }
  // 名单来自宿主目录。
  assert.ok(dialog.text.includes('快速'));
  assert.ok(dialog.text.includes('坏模式（不可用：缺依赖）'));
  assert.ok(dialog.text.includes('运营商 A'));
  assert.ok(dialog.text.includes('模型 1'));
  assert.ok(dialog.text.includes('低'));
  // 四项预填的是这份计划真正会用的值。
  const selects = dialog.nodes.filter((node) => node.type === 'select');
  assert.equal(selects[0].props.value, 'fast');
  assert.equal(selects[1].props.value, 'prov-a');
  assert.equal(selects[2].props.value, 'model-1');
  assert.equal(selects[3].props.value, 'high');
  // 只有一个「保存」按钮，不再有「保存任务指令 / 保存次级设置」。
  assert.equal(dialog.buttons.filter((entry) => textOf(entry.children).includes('保存')).length, 1);
  assert.equal(dialog.text.includes('保存任务指令'), false);
  assert.equal(dialog.text.includes('保存次级设置'), false);
});

test('一次保存：任务指令与会话设置同一条 POST，落点是 plan.md', async () => {
  const client = await loadClient();
  const panel = createLivePanel(client, {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: SETTINGS_VIEW,
    draftEdit: { open: '新的开场 {{doc}}' },
  });
  const stub = stubFetch({ ok: true, text: '会话设置已保存到 F:/home/.dsh/round-loop/settings.json；任务指令已保存到 F:/config/plan.json' });
  try {
    const after = await panel.click('保存');
    const calls = stub.calls.filter((call) => String(call.url).endsWith('/action'));
    assert.equal(calls.length, 1, '一个保存按钮只发一条请求');
    assert.equal(calls[0].body.action, 'save');
    assert.equal(calls[0].body.doc, PLAN_PATH);
    assert.deepEqual(Object.keys(calls[0].body.config).sort(), [
      'close',
      'gate',
      'granularity',
      'maxRounds',
      'open',
      'waitTimeoutMinutes',
    ]);
    assert.equal(calls[0].body.config.open, '新的开场 {{doc}}');
    assert.deepEqual(calls[0].body.session, { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' });
    assert.equal('root' in calls[0].body, false, '落点由 Host 解析');
    // 保存成功后弹窗关掉，监控窗口留在原处。
    assert.equal(after.text.includes('开场句'), false, '保存后弹窗关掉');
    assert.ok(after.text.includes('第 2 轮'));
  } finally {
    stub.restore();
  }
});

test('没有计划：按钮禁用并说明原因，点了什么都不会发', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client, { snapshot: emptyPayload() });
  const settings = buttonByText(rendered, '新对话设置');
  assert.equal(settings.props.disabled, true);
  assert.match(rendered.text, /先选择文档/);
  assert.match(String(settings.props.title), /先点「选择文档」/);

  const panel = createLivePanel(client, { snapshot: emptyPayload() });
  const stub = stubFetch({ ok: true });
  try {
    await panel.click('新对话设置');
    assert.equal(stub.calls.length, 0, '禁用的按钮不该发任何请求');
    assert.equal(panel.view().text.includes('开场句'), false, '也打不开弹窗');
  } finally {
    stub.restore();
  }
});

// ---------- 4.3 未保存改动 ----------

test('有未保存改动时关闭要先确认：改一句 → 关闭 → 放弃改动并关闭', async () => {
  const client = await loadClient();
  const panel = createLivePanel(client, {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: SETTINGS_VIEW,
    draftEdit: { open: '改了一句还没保存' },
  });

  const asked = await panel.click('关闭');
  assert.ok(asked.text.includes('有未保存的改动'), '要先问一句；实际：' + asked.text.slice(0, 300));
  assert.ok(asked.text.includes('放弃改动并关闭'));
  assert.ok(asked.text.includes('继续编辑'));
  assert.ok(asked.text.includes('开场句'), '问的时候弹窗还开着');

  const closed = await panel.click('放弃改动并关闭');
  assert.equal(closed.text.includes('开场句'), false, '确认之后才关');
  assert.ok(closed.text.includes('新对话设置'));
});

test('没有改动时关闭不问，直接关', async () => {
  const client = await loadClient();
  const panel = createLivePanel(client, { snapshot: loadedPayload(), dialog: 'settings', settingsView: SETTINGS_VIEW });
  const closed = await panel.click('关闭');
  assert.equal(closed.text.includes('开场句'), false);
  assert.equal(closed.text.includes('有未保存的改动'), false);
});

test('点遮罩也能关；未保存时同样先问', async () => {
  const client = await loadClient();
  const clean = createLivePanel(client, { snapshot: loadedPayload(), dialog: 'settings', settingsView: SETTINGS_VIEW });
  const closed = await clean.clickOverlay();
  assert.equal(closed.text.includes('开场句'), false, '点遮罩关掉弹窗');

  const dirty = createLivePanel(client, {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: SETTINGS_VIEW,
    sessionEdit: { preset: 'broken' },
  });
  const asked = await dirty.clickOverlay();
  assert.ok(asked.text.includes('有未保存的改动'));
});

test('dirtyOf：只有真的和基线不一样才算未保存', async () => {
  const client = await loadClient();
  const config = { open: 'A', close: 'B', granularity: 'C', gate: 'D', maxRounds: 20 };
  const session = { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' };
  assert.equal(client.dirtyOf({ draftEdit: null, sessionEdit: null, config, session }), false);
  assert.equal(client.dirtyOf({ draftEdit: {}, sessionEdit: {}, config, session }), false);
  assert.equal(client.dirtyOf({ draftEdit: { open: 'A' }, sessionEdit: null, config, session }), false, '写成同一个值不算改');
  assert.equal(client.dirtyOf({ draftEdit: { open: 'A2' }, sessionEdit: null, config, session }), true);
  assert.equal(client.dirtyOf({ draftEdit: null, sessionEdit: { model: 'model-2' }, config, session }), true);
  assert.equal(client.dirtyOf({ draftEdit: { maxRounds: '7' }, sessionEdit: null, config, session }), true);
});

// ---------- 模板（保留原有能力，挂在「更多」里） ----------

test('模板：存为模板 / 套用 / 设为默认 / 删除各自发对载荷', async () => {
  const client = await loadClient();
  const base = {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: SETTINGS_VIEW,
    templateId: 't1',
    templateName: '常用',
  };

  const stub = stubFetch({ ok: true, text: '好' });
  try {
    await createLivePanel(client, base).click('存为模板');
    assert.equal(stub.calls[0].body.action, 'save-template');
    assert.equal(stub.calls[0].body.name, '常用');
    assert.deepEqual(stub.calls[0].body.session, { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' });

    stub.calls.length = 0;
    await createLivePanel(client, base).click('套用');
    assert.equal(stub.calls[0].body.action, 'save');
    assert.equal(stub.calls[0].body.templateId, 't1');
    assert.equal('session' in stub.calls[0].body, false);

    stub.calls.length = 0;
    await createLivePanel(client, base).click('设为默认');
    assert.equal(stub.calls[0].body.action, 'set-default-template');
    assert.equal(stub.calls[0].body.id, 't1');

    stub.calls.length = 0;
    await createLivePanel(client, base).click('删除');
    assert.equal(stub.calls[0].body.action, 'delete-template');
    assert.equal(stub.calls[0].body.id, 't1');
  } finally {
    stub.restore();
  }
});

// ---------- 3.1–3.2 选择文档弹窗 ----------

test('选择文档弹窗：路径框 + 浏览… + 检验；没有原生对话框时浏览禁用并说明', async () => {
  const client = await loadClient();
  const withDialog = renderPanel(client, { dialog: 'pick' });
  for (const label of ['选择文档', '浏览…', '检验', '关闭']) {
    assert.ok(withDialog.text.includes(label), '弹窗里应当有「' + label + '」');
  }
  const pathInput = withDialog.nodes.find((node) => node.props?.['data-rl-focus'] && node.type === 'input');
  assert.ok(pathInput, '要有绝对路径输入框');
  assert.equal(pathInput.props.value, '');

  const noNative = renderPanel(client, { dialog: 'pick', snapshot: makePayload({ dialogAvailable: false }) });
  const browse = noNative.buttons.find((entry) => textOf(entry.children).includes('浏览…'));
  assert.equal(browse.props.disabled, true, '拿不到原生对话框就禁用「浏览…」');
  assert.match(noNative.text, /在路径框里手填绝对路径/);
});

test('点遮罩关掉选择文档弹窗，计划状态不变', async () => {
  const client = await loadClient();
  const panel = createLivePanel(client, { dialog: 'pick', snapshot: loadedPayload() });
  const closed = await panel.clickOverlay();
  assert.equal(closed.text.includes('浏览…'), false, '弹窗关掉');
  assert.ok(closed.text.includes('第 2 轮'), '监控窗口还在原处');
});

test('校验通过：格式符合 → 「加载这份文档」发 load-plan；校验不过只给格式化入口', async () => {
  const client = await loadClient();
  const doc = 'F:/docs/legacy.md';

  const passed = renderPanel(client, {
    dialog: 'pick',
    pickPath: doc,
    pickCheck: { phase: 'done', doc, passed: true, state: 'ready', problems: [], warnings: [], next: '要开跑就点「开始」。' },
  });
  assert.ok(passed.text.includes('格式符合，可以使用'));
  assert.equal(passed.text.includes('加载这份文档'), true);
  assert.equal(passed.buttons.some((entry) => textOf(entry.children).includes('格式化')), false, '通过就不再提格式化');

  const stub = stubFetch({ ok: true, message: '已加载这份计划。' });
  try {
    const panel = createLivePanel(client, {
      dialog: 'pick',
      pickPath: doc,
      pickCheck: { phase: 'done', doc, passed: true, state: 'ready', problems: [], warnings: [], next: '' },
    });
    const after = await panel.click('加载这份文档');
    const calls = stub.calls.filter((call) => String(call.url).endsWith('/action'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.action, 'load-plan');
    assert.equal(calls[0].body.doc, doc);
    assert.equal(calls[0].body.sessionId, 'session-1', '工作区由 Host 按会话解析');
    assert.equal(after.text.includes('浏览…'), false, '加载成功后弹窗关掉');
  } finally {
    stub.restore();
  }

  const failed = renderPanel(client, {
    dialog: 'pick',
    pickPath: doc,
    pickCheck: {
      phase: 'done',
      doc,
      passed: false,
      state: '',
      problems: [{ code: 'FORMAT_NOT_CURRENT', exitCode: 1, message: '只接受 format: 2' }],
      warnings: [],
      next: '用「格式化」生成一份 v2 副本。',
    },
  });
  assert.ok(failed.text.includes('格式不符合，需要格式化'));
  assert.ok(failed.text.includes('只接受 format: 2'));
  assert.ok(failed.text.includes('下一步：用「格式化」生成一份 v2 副本。'));
  assert.equal(failed.buttons.some((entry) => textOf(entry.children).includes('加载这份文档')), false, '没过校验不许加载');
  assert.ok(failed.buttons.some((entry) => textOf(entry.children).includes('格式化')));
});

test('正在跑的文档：格式化禁用并说明原因，按钮还渲染着', async () => {
  const client = await loadClient();
  const doc = 'F:/docs/running.md';
  const rendered = renderPanel(client, {
    dialog: 'pick',
    pickPath: doc,
    pickCheck: {
      phase: 'done',
      doc,
      passed: false,
      state: 'running',
      problems: [{ code: 'FORMAT_NOT_CURRENT', exitCode: 1, message: '只接受 format: 2' }],
      warnings: [],
      next: '',
    },
  });
  assert.ok(rendered.text.includes('这份文档正在跑（running）'));
  const formatButton = rendered.buttons.find((entry) => textOf(entry.children).includes('格式化'));
  assert.ok(formatButton, '按钮要渲染出来，只是禁用');
  assert.equal(formatButton.props.disabled, true);
});

// ---------- 3.4 弹窗里的格式化流程 ----------

test('格式化：需要清单 → 预览 → 确认生成 → 复检通过即已加载（没有第二次「加载这份文档」）', async () => {
  const client = await loadClient();
  const source = 'F:/docs/legacy.md';
  const panel = createLivePanel(client, {
    dialog: 'pick',
    pickPath: source,
    pickCheck: { phase: 'done', doc: source, passed: false, state: '', problems: [], warnings: [], next: '' },
    pickCopy: { phase: 'need-items', source, text: '需要一份清单', itemsText: '- [ ] 一件事' },
  });

  const stub = stubFetch((call) => {
    const body = call.body || {};
    if (body.action === 'format-copy' && body.dryRun) {
      return {
        ok: true,
        dryRun: true,
        target: 'F:/docs/round-loop/plan.md',
        sourceHash: 'hash-1',
        canUse: true,
        check: { ok: true, exitCode: 0, problems: [], warnings: [] },
        text: '预演（没有写盘）：' + source,
      };
    }
    if (body.action === 'format-copy') {
      return {
        ok: true,
        written: true,
        target: 'F:/docs/round-loop/plan.md',
        canUse: true,
        archived: 'F:/docs/round-loop/archive/2026-11-27T06-00-00-000Z-plan.md',
        check: { ok: true, exitCode: 0, problems: [], warnings: [] },
        text: '已写入计划：F:/docs/round-loop/plan.md',
      };
    }
    return { ok: true, message: '已加载这份计划。' };
  });
  try {
    const preview = await panel.click('用这份清单预览');
    const previewCall = stub.calls[0];
    assert.equal(previewCall.body.action, 'format-copy');
    assert.equal(previewCall.body.dryRun, true);
    assert.equal(previewCall.body.root, 'F:/docs', '落点跟着 Host 解析出来的工作区');
    assert.deepEqual(previewCall.body.items, [{ text: '一件事', checked: false }]);
    assert.ok(preview.text.includes('目标：F:/docs/round-loop/plan.md'), '预览要写出落点');
    assert.equal(preview.text.includes('同目录'), false);

    const done = await panel.click('确认生成');
    const writeCall = stub.calls[1];
    assert.equal(writeCall.body.action, 'format-copy');
    assert.equal(writeCall.body.dryRun, undefined, '确认落盘不再带 dryRun');
    assert.equal(writeCall.body.expectSourceHash, 'hash-1', '确认时带预览指纹');
    assert.equal(done.text.includes('浏览…'), false, '复检通过就直接关掉弹窗');
    assert.ok(done.text.includes('已格式化并加载：F:/docs/round-loop/plan.md'), '状态区要说明这份副本已经加载');
    assert.ok(done.text.includes('检查通过'));
    assert.ok(done.text.includes('旧计划归档到 F:/docs/round-loop/archive/'), '归档路径也要写进状态区');
    assert.equal(done.text.includes('加载这份文档'), false, '副本已经在计划位，不要再要第二次点击');
    assert.equal(done.buttons.some((entry) => textOf(entry.children).includes('加载这份文档')), false);
    assert.equal(stub.calls.filter((call) => call.body?.action === 'load-plan').length, 0, '不再发 load-plan');
    assert.equal(stub.calls.length, 2, '预览 + 写入，就这两条');
  } finally {
    stub.restore();
  }
});

test('格式化写入成功但复检没过：弹窗留着、逐条列问题、不给第二次加载', async () => {
  const client = await loadClient();
  const source = 'F:/docs/legacy.md';
  const backup = 'F:/docs/round-loop/archive/2026-11-27T06-00-00-000Z-plan.md';
  const panel = createLivePanel(client, {
    dialog: 'pick',
    pickPath: source,
    pickCheck: { phase: 'done', doc: source, passed: false, state: '', problems: [], warnings: [], next: '' },
    pickCopy: {
      phase: 'preview',
      source,
      items: [],
      target: 'F:/docs/round-loop/plan.md',
      sourceHash: 'hash-1',
      canUse: true,
      check: { ok: true },
    },
  });

  const stub = stubFetch(() => ({
    ok: false,
    written: true,
    reason: 'unreadable',
    target: 'F:/docs/round-loop/plan.md',
    backup,
    canUse: false,
    check: {
      ok: false,
      exitCode: 1,
      problems: [{ code: 'FORMAT_NOT_CURRENT', exitCode: 1, message: '只接受 format: 2' }],
      warnings: [],
    },
    text: '这份计划读不了：F:/docs/round-loop/plan.md（退出码 1）：只接受 format: 2',
  }));
  try {
    const after = await panel.click('确认生成');
    assert.ok(after.text.includes('浏览…'), '复检没过要保留弹窗');
    assert.ok(after.text.includes('副本校验没过，先按问题修。'));
    assert.ok(after.text.includes('只接受 format: 2'), 'done 卡片要逐条列出 check 的问题');
    assert.ok(after.text.includes('最近一份备份：' + backup), '要给出回滚用的备份');
    assert.equal(after.text.includes('已格式化并加载'), false, '读不了的副本不算已加载');
    assert.equal(after.text.includes('加载这份文档'), false, '这条路径不自动加载');
    assert.equal(stub.calls.filter((call) => call.body?.action === 'load-plan').length, 0);
  } finally {
    stub.restore();
  }
});

test('当前计划正在跑：换计划（格式化 / 加载）都禁用并说明原因；加载计划本身只是确认，不禁用', async () => {
  const client = await loadClient();
  const running = makePayload({
    plan: makePlan({
      snapshot: makeSnapshot({ state: 'running', round: 2, monitor: makeMonitor({ state: 'running', docStage: { code: 'running', text: '进行中' } }) }),
    }),
  });
  const other = 'F:/docs/other.md';

  const formatView = renderPanel(client, {
    snapshot: running,
    dialog: 'pick',
    pickPath: other,
    pickCheck: { phase: 'done', doc: other, passed: false, state: '', problems: [], warnings: [], next: '' },
  });
  assert.ok(formatView.text.includes('当前计划正在跑着（running）'), '要说清为什么禁用');
  const formatButton = buttonByText(formatView, '格式化');
  assert.equal(formatButton.props.disabled, true);
  assert.match(String(formatButton.props.title), /先停再洗/);

  const loadView = renderPanel(client, {
    snapshot: running,
    dialog: 'pick',
    pickPath: other,
    pickCheck: { phase: 'done', doc: other, passed: true, state: '', problems: [], warnings: [], next: '' },
  });
  assert.equal(buttonByText(loadView, '加载这份文档').props.disabled, true, '换一份进来会挪走正在跑的计划');

  const selfView = renderPanel(client, {
    snapshot: running,
    dialog: 'pick',
    pickPath: PLAN_PATH,
    pickCheck: { phase: 'done', doc: PLAN_PATH, passed: true, state: '', problems: [], warnings: [], next: '' },
  });
  assert.notEqual(buttonByText(selfView, '加载这份文档').props.disabled, true, '计划自己就是计划位：只是确认，一个字节都不写');
});

test('没有解析出工作区：格式化与加载都禁用并说明原因，绕过点也不发请求', async () => {
  const client = await loadClient();
  const noRoot = makePayload({ root: '', workspaceName: '' });
  const doc = 'F:/docs/legacy.md';
  const checkDone = (passed) => ({ phase: 'done', doc, passed, state: '', problems: [], warnings: [], next: '' });

  const formatView = renderPanel(client, { snapshot: noRoot, dialog: 'pick', pickPath: doc, pickCheck: checkDone(false) });
  assert.match(formatView.text, /还没有解析出工作区：先在左边打开一个对话/);
  const formatButton = buttonByText(formatView, '格式化');
  assert.equal(formatButton.props.disabled, true, '没有工作区就不许格式化');
  assert.match(String(formatButton.props.title), /还没有解析出工作区/);

  const loadView = renderPanel(client, { snapshot: noRoot, dialog: 'pick', pickPath: doc, pickCheck: checkDone(true) });
  const loadButton = buttonByText(loadView, '加载这份文档');
  assert.equal(loadButton.props.disabled, true, '没有工作区就不许加载');
  assert.match(String(loadButton.props.title), /还没有解析出工作区/);

  const stub = stubFetch({ ok: true });
  try {
    const formatPanel = createLivePanel(client, {
      snapshot: noRoot,
      dialog: 'pick',
      pickPath: doc,
      pickCheck: checkDone(false),
    });
    const formatAfter = await formatPanel.click('格式化');
    assert.equal(stub.calls.length, 0, '没有工作区就不发 format-copy（不许按源文档目录猜落点）');
    assert.match(formatAfter.text, /还没有解析出工作区：先在左边打开一个对话/);

    const confirmPanel = createLivePanel(client, {
      snapshot: noRoot,
      dialog: 'pick',
      pickPath: doc,
      pickCheck: checkDone(false),
      pickCopy: {
        phase: 'preview',
        source: doc,
        items: [],
        target: PLAN_PATH,
        sourceHash: 'hash-1',
        canUse: true,
        check: { ok: true },
      },
    });
    const confirmAfter = await confirmPanel.click('确认生成');
    assert.equal(stub.calls.length, 0, '确认这一步也一样：没有根就不写盘');
    assert.match(confirmAfter.text, /还没有解析出工作区/);
  } finally {
    stub.restore();
  }
});

test('设置还没读到：保存禁用并说明，免得把四项会话设置写空', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client, { snapshot: loadedPayload(), dialog: 'settings' });
  const save = buttonByText(rendered, '保存');
  assert.equal(save.props.disabled, true);
  assert.match(String(save.props.title), /正在读这份计划的设置/);
  assert.ok(rendered.text.includes('正在读这份计划的设置'), '不能只把原因藏在 title 里');

  // 就算被绕过点一下，也不发请求、还给出原因。
  const panel = createLivePanel(client, { snapshot: loadedPayload(), dialog: 'settings' });
  const stub = stubFetch({ ok: true });
  try {
    await panel.click('保存');
    assert.equal(stub.calls.length, 0, '没读到设置就不许写盘');
    assert.ok(panel.view().text.includes('现在保存会把四项会话设置写空'));
  } finally {
    stub.restore();
  }
});
// ---------- 开场句上方的只读前缀提示 ----------

test('开场句上方有只读提示：写明会自动加这份路径与本轮约定，且不随输入变化', async () => {
  const client = await loadClient();
  const dialog = renderPanel(client, { snapshot: loadedPayload(), dialog: 'settings', settingsView: SETTINGS_VIEW });
  const hint = dialog.nodes.find((node) => node.props?.['data-rl-open-prefix']);
  assert.ok(hint, '弹窗里要有一段前缀提示；实际：' + dialog.text.slice(0, 400));
  assert.equal(hint.type, 'div', '只读文字：不是 input / textarea');
  assert.equal('value' in hint.props, false, '只读提示没有 value，不参与保存');
  const hintText = textOf(hint.children);
  assert.ok(hintText.includes(PLAN_PATH), '提示要写出当前计划的真实路径：' + hintText);
  assert.match(hintText, /自动/);
  assert.match(hintText, /本轮约定/);

  // 两处各维护文本，这里钉住同一套说法（Host 加的与面板说的不能对不上）。
  const prefix = openingPrefix(PLAN_PATH, { rendered: '' });
  for (const anchor of ['本轮约定', 'wait', '轮询']) {
    assert.ok(hintText.includes(anchor), '提示里要有：' + anchor);
    assert.ok(prefix.includes(anchor), '开场前缀里也要有：' + anchor);
  }

  // 改了开场句，提示还是同一段（它说的是插件会加什么，不是草稿）。
  const edited = renderPanel(client, {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: SETTINGS_VIEW,
    draftEdit: { open: '完全不同的开场句' },
  });
  const editedHint = edited.nodes.find((node) => node.props?.['data-rl-open-prefix']);
  assert.equal(textOf(editedHint.children), hintText, '提示不随输入变化');
});

test('没有计划时不渲染前缀提示', async () => {
  const client = await loadClient();
  const dialog = renderPanel(client, {
    snapshot: loadedPayload(),
    dialog: 'settings',
    settingsView: { ...SETTINGS_VIEW, plan: null },
  });
  assert.ok(dialog.text.includes('新对话设置'), '弹窗本身还在');
  assert.equal(dialog.text.includes('本轮约定'), false, '没有计划就没有前缀提示');
  assert.equal(dialog.nodes.some((node) => node.props?.['data-rl-open-prefix']), false);
});
