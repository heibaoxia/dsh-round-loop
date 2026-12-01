// 6.3 验收：面板坏了不影响 runner —— 路由注册失败、请求处理失败、客户端注册失败，
// ticker 都照常按文档推进。
//
// 外加这一轮的面板验收口径：
//   ① 客户端只注册 sidebar.right.pane.tab（key 是本插件 id），不再注册 main 与 sidebar.panellist；
//   ② 没有「文档列表」也没有「按会话记住的选择」：旧键读一次就清，渲染路径里没有它；
//   ③ 外层是「钉住行 + 可滚状态区」两层，滚动只发生在状态区；
//   ④ 工作区只显示不切换（没有下拉），面板不往 Host 带 root；
//   ⑤ 宿主没有右栏页签注册表 / 槽被占 / 路由坏了：apply 都不抛，ticker 照跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';
import { fakeHost, fakeReq, fakeRes, inspect, makeDoc, saveConfig, tempDir } from './runner-helpers.mjs';
import { buttonByText, makePayload, renderPanel, stubFetch } from './panel-harness.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- 客户端测试用的假环境 ----------

function fakeLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (index) => Array.from(map.keys())[index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(String(key), String(value)),
    removeItem: (key) => map.delete(key),
    keys: () => Array.from(map.keys()),
  };
}

/** 一个够 createPlugin 跑起来的 React：默认不渲染；render 模式会造出一棵可数的元素树。 */
function fakeRequire(options = {}) {
  return (name) => {
    if (name !== 'react') throw new Error('没有这个模块：' + name);
    return {
      createElement: options.render
        ? (type, props, ...children) => ({ type, props: props || {}, children })
        : () => null,
      useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useEffect: () => {},
      useCallback: (fn) => fn,
    };
  };
}

function fakeWindow(initialStore = {}) {
  const loaded = [];
  const store = fakeLocalStorage(initialStore);
  return {
    loaded,
    localStorage: store,
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded.push(entry);
        },
      },
      localStorage: store,
    },
  };
}

function recordingSlots() {
  const state = { injected: [], registrations: [], injectDisposed: 0, registerDisposed: 0 };
  return {
    get injected() {
      return state.injected;
    },
    get registrations() {
      return state.registrations;
    },
    get injectDisposed() {
      return state.injectDisposed;
    },
    get registerDisposed() {
      return state.registerDisposed;
    },
    inject(name, callback) {
      state.injected.push(name);
      callback();
      return () => {
        state.injectDisposed += 1;
      };
    },
    register(options, component) {
      state.registrations.push({ options, component });
      return () => {
        state.registerDisposed += 1;
      };
    },
  };
}

function recordingTabs() {
  const definitions = [];
  return {
    definitions,
    register(definition) {
      definitions.push(definition);
      return () => {};
    },
  };
}

/** 用假 window 重新加载一份客户端模块，拿到它挂进模块表的工厂。 */
let clientLoads = 0;
async function loadClientWithFakeWindow(initialStore = {}) {
  const fake = fakeWindow(initialStore);
  const previous = globalThis.window;
  globalThis.window = fake.window;
  try {
    clientLoads += 1;
    // 每次换一个查询串：Node 按 URL 缓存模块，否则第二次加载拿不到新的工厂。
    await import('../lib/client.js?fake-window=' + clientLoads);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
  return fake;
}

/** 直接拿已加载的客户端半身（纯函数导出）。 */
async function loadClient() {
  await import('../lib/client.js');
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  assert.ok(client, '客户端模块要给测试留后门');
  return client;
}

// ---------- 右栏迁移的无头用例 ----------

test('客户端只注册右栏页签：sidebar.right.pane.tab，key 是本插件 id', async () => {
  const fake = await loadClientWithFakeWindow();
  assert.equal(fake.loaded.length, 1, '模块表里只该挂一个工厂');
  const entry = fake.loaded[0];
  assert.equal(entry.id, 'dsh-round-loop');
  assert.equal(typeof entry.factory, 'function');

  const plugin = entry.factory(fakeRequire());
  assert.ok(plugin.inject.includes('slots'));
  assert.ok(plugin.inject.includes('sidebarRightTabs'));

  const slots = recordingSlots();
  const tabs = recordingTabs();
  const effects = [];
  const dispose = plugin.apply({
    slots,
    sidebarRightTabs: tabs,
    effect(run) {
      const value = run();
      if (typeof value === 'function') effects.push(value);
    },
  });
  assert.equal(typeof dispose, 'function', 'apply 必须返回清理函数');

  // ① 页签类型：id / kind / title / 指南卡片。
  assert.equal(tabs.definitions.length, 1);
  const definition = tabs.definitions[0];
  assert.equal(definition.id, 'dsh-round-loop');
  assert.equal(typeof definition.kind, 'string');
  assert.ok(definition.kind.length > 0);
  assert.equal(typeof definition.title, 'function');
  assert.equal(definition.title('sidebar://round-loop'), '轮次循环');
  assert.ok(Array.isArray(definition.guide) && definition.guide.length > 0, '指南卡片是唯一入口');
  assert.equal(definition.guide[0].title(), '轮次循环');
  assert.equal(typeof definition.guide[0].description, 'function');

  // ② body 只进右栏的 keyed 槽，key 是类型 id；旧的两个座位不再注册。
  assert.deepEqual(slots.injected, ['sidebar.right.pane.tab']);
  assert.equal(slots.injected.includes('main'), false, '不再注册中央整页');
  assert.equal(slots.injected.includes('sidebar.panellist'), false, '不再注册左栏图标');
  assert.equal(slots.registrations.length, 1);
  assert.equal(slots.registrations[0].options.name, 'sidebar.right.pane.tab');
  assert.equal(slots.registrations[0].options.key, 'dsh-round-loop');
  assert.equal(typeof slots.registrations[0].component, 'function');

  // ③ inject 收到 (sessionId, actions)，组件 props 直接拿到会话。
  const props = slots.registrations[0].options.inject('session-7', { close() {} });
  assert.equal(props.sessionId, 'session-7');
  assert.equal(typeof props.actions.close, 'function');

  assert.equal(effects.length, 2, '类型与 body 各一条 effect');
  dispose();
});

test('没有文档列表，也没有按会话记住的选择：旧键读一次就清，导出里不留选择函数', async () => {
  const fake = fakeWindow({
    'dsh-round-loop:doc': 'F:/docs/old.md',
    'dsh.round-loop.panel.v1.session-9': '{"root":"F:/a","doc":"F:/a/a.md"}',
    'unrelated:key': 'keep-me',
  });
  const previous = globalThis.window;
  globalThis.window = fake.window;
  try {
    await import('../lib/client.js');
    const client = globalThis.__ROUND_LOOP_CLIENT__;
    for (const removed of ['selectionKey', 'initialSelection', 'sanitizeSelection', 'LEGACY_DOC_KEY']) {
      assert.equal(removed in client, false, '选择记忆已删除，不该还导出 ' + removed);
    }
    assert.equal(client.clearLegacySelection(), 2, '两把旧键都要清掉');
    assert.deepEqual(fake.localStorage.keys(), ['unrelated:key'], '只清自己的键，别人的不动');
    assert.equal(client.clearLegacySelection(), 0, '再清一次没有可清的了');
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('空状态：钉住一行 + 状态区，只给选择文档入口，新对话设置禁用并说明原因', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client, {
    snapshot: makePayload({
      plan: {
        state: 'empty',
        path: 'F:/docs/round-loop/plan.md',
        dir: 'F:/docs/round-loop',
        archive: 'F:/docs/round-loop/archive',
        exists: false,
        readable: false,
        reason: 'missing',
        message: '没有计划：F:/docs/round-loop/plan.md 还不存在。',
        backup: '',
        source: '',
        formattedAt: '',
        snapshot: null,
        config: null,
      },
    }),
  });

  assert.match(rendered.text, /轮次循环/);
  assert.match(rendered.text, /Docs/, '钉住行要有工作区名');
  assert.match(rendered.text, /还没有加载进文档/);
  assert.match(rendered.text, /选择文档/);
  // 没有计划时这一份按钮禁用，并把原因写在旁边（不能只靠 title）。
  const settings = buttonByText(rendered, '新对话设置');
  assert.equal(settings.props.disabled, true);
  assert.match(rendered.text, /先选择文档/);
  assert.match(String(settings.props.title), /先点「选择文档」/);
  // 空状态没有动作按钮（开始 / 下一轮停止 / 强制停止 / 重跑这一轮 一个都不出现）。
  const labels = rendered.buttons.map((entry) => String(entry.children?.[0] ?? '').trim());
  for (const label of ['开始', '下一轮停止', '强制停止', '重跑这一轮']) {
    assert.equal(labels.includes(label), false, '空状态不该有动作按钮：' + label);
  }
  // 没有文档列表：一条 li 都没有。
  assert.equal(rendered.nodes.filter((node) => node.type === 'li').length, 0);
});

test('外层两层：钉住行不随滚动，滚动只发生在状态区', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client);
  const page = rendered.tree;
  assert.equal(page.props.style.display, 'flex');
  assert.equal(page.props.style.flexDirection, 'column');
  assert.equal(page.props.style.overflow, 'hidden', '整页不滚，滚动交给状态区');

  const pinned = page.children[0];
  assert.equal(pinned.props['data-rl-pinned'], '1');
  assert.equal(pinned.props.style.flex, '0 0 auto', '钉住行固定高度，不参与伸缩');
  assert.match(String(pinned.props.style.borderBottom), /border-l1/, '钉住行用宿主的边框 token');

  const status = page.children[1];
  assert.equal(status.props['data-rl-status'], '1');
  assert.equal(status.props.style.flex, 1);
  assert.equal(status.props.style.overflowY, 'auto', '状态区自己滚');
  assert.equal(status.props.style.overflowX, 'hidden', '窄栏不出现横向滚动');
});

test('工作区只显示不切换：没有下拉，面板请求不带 root', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client);
  const selects = rendered.nodes.filter((node) => node.type === 'select');
  assert.equal(selects.length, 0, '主界面上一个下拉都不该有（设置都在弹窗里）');
  assert.equal(rendered.text.includes('跟着当前对话'), false, '不再有工作区切换');

  // 打开新对话设置、点保存：请求里只带 doc，不带 root / 工作区。
  const withDialog = renderPanel(client, {
    dialog: 'settings',
    // 读到设置之后才允许保存（见 client.js 的 settingsReady）：这里给一份最小视图。
    settingsView: { ok: true, templates: [], defaultTemplateId: '', plan: { session: {}, from: 'none' }, catalogs: {}, modelInfo: null },
  });
  assert.ok(withDialog.text.includes('新对话设置'));
  const stub = stubFetch({ ok: true, text: '已保存' });
  try {
    const save = buttonByText(withDialog, '保存');
    await save.props.onClick();
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].url, '/round-loop/api/action');
    assert.equal(stub.calls[0].body.action, 'save');
    assert.equal(stub.calls[0].body.doc, 'F:/docs/round-loop/plan.md');
    assert.equal('root' in stub.calls[0].body, false, '落点由 Host 解析，面板不指定');
  } finally {
    stub.restore();
  }
});

test('宿主没有右栏页签注册表：apply 不抛，返回清理函数，也不注册任何槽', async () => {
  const client = await loadClient();
  const slots = recordingSlots();
  const dispose = client.mount({ slots });
  assert.equal(typeof dispose, 'function');
  assert.equal(slots.injected.length, 0);
  dispose();
});

test('客户端注册失败：apply 不抛，面板只是不出现', async () => {
  const client = await loadClient();
  const slots = {
    inject(name, callback) {
      callback();
      return () => {};
    },
    register() {
      throw new Error('slot 被占了');
    },
  };
  const tabs = { register: () => () => {} };
  const dispose = client.mount({ slots, sidebarRightTabs: tabs });
  assert.equal(typeof dispose, 'function');
  dispose();
});

// ---------- 面板坏了不影响跑 ----------

test('面板路由注册失败：ticker 照常开轮', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const host = fakeHost({ webError: true });
    const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
    try {
      for (let index = 0; index < 20 && inspect(docPath).state !== 'running'; index += 1) await sleep(25);
      assert.equal(inspect(docPath).state, 'running');
      assert.equal(host.calls.prompt.length, 1);
    } finally {
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

test('面板请求抛错：回 500，轮次继续按文档推进', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const host = fakeHost();
    const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
    try {
      const route = host.routes[0];
      for (let index = 0; index < 20 && inspect(docPath).state !== 'running'; index += 1) await sleep(25);
      assert.equal(inspect(docPath).state, 'running');

      const req = fakeReq({ url: '/round-loop/api/action', method: 'POST', body: '{壞掉的 json' });
      const res = fakeRes();
      route.handler(req, res);
      for (let index = 0; index < 50 && !res.ended; index += 1) await sleep(10);
      assert.equal(res.statusCode, 500);

      // 面板这一下没有把状态改坏。
      assert.equal(inspect(docPath).state, 'running');
      assert.equal(inspect(docPath).block.session, 'session-1');
    } finally {
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

test('设置载荷：任务指令与会话设置分开打包', async () => {
  const client = await loadClient();
  const config = {
    open: '开场',
    close: '收尾',
    granularity: '一次一项',
    gate: 'pnpm test',
    maxRounds: 7,
    preset: 'fast',
    provider: 'p',
    model: 'm',
    effort: 'high',
  };
  assert.deepEqual(client.planConfigOf(config), {
    open: '开场',
    close: '收尾',
    granularity: '一次一项',
    gate: 'pnpm test',
    maxRounds: 7,
    // 等待超时也走这一份载荷：没写就是默认 720 分钟。
    waitTimeoutMinutes: 720,
  });
  assert.deepEqual(client.sessionOf(config), { preset: 'fast', provider: 'p', model: 'm', effort: 'high' });
  assert.deepEqual(client.sessionOf({}), { preset: '', provider: '', model: '', effort: '' });
});

test('窄栏布局：没有固定宽度把内容撑出横向滚动，长名字自己截断', async () => {
  const client = await loadClient();
  const rendered = renderPanel(client, {
    snapshot: makePayload({ workspaceName: '一个名字特别特别特别长的工作区，长到必须截断才能塞进右栏' }),
  });
  for (const node of rendered.nodes) {
    const style = node.props?.style;
    if (!style) continue;
    assert.notEqual(style.overflowX, 'auto', '页面里不许出现横向滚动容器');
    for (const key of ['width', 'minWidth']) {
      const value = style[key];
      if (typeof value === 'number' && node.props?.position !== 'fixed') {
        assert.ok(value <= 240, key + ' 太宽：' + value);
      }
    }
    if (style.whiteSpace === 'nowrap') {
      assert.equal(node.type, 'span', '只有徽标/工作区名允许 nowrap');
    }
  }
  const workspace = rendered.nodes.find((node) => node.props?.['data-rl-workspace']);
  assert.ok(workspace, '钉住行里要有工作区名');
  assert.equal(workspace.props.style.textOverflow, 'ellipsis');
  assert.equal(workspace.props.style.overflow, 'hidden');
});
