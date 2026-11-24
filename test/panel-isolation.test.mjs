// 6.3 验收：面板坏了不影响 runner —— 路由注册失败、请求处理失败、客户端注册失败，
// ticker 都照常按文档推进。
//
// 外加右栏迁移的三条无头用例（本轮 change 的验收口径）：
//   ① 客户端只注册 sidebar.right.pane.tab（key 是本插件 id），不再注册 main 与 sidebar.panellist；
//   ② 宿主没有右栏页签注册表时，apply 不抛、返回清理函数；
//   ③ 槽被占（register 抛）时，apply 不抛、返回清理函数。

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';
import { fakeHost, fakeReq, fakeRes, inspect, makeDoc, saveConfig, tempDir } from './runner-helpers.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- 客户端测试用的假环境 ----------

/** 一个够 createPlugin 跑起来的 React：默认不渲染；render 模式会造出一棵可数的元素树。 */
function fakeRequire(options = {}) {
  return (name) => {
    if (name !== 'react') throw new Error(`没有这个模块：${name}`);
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

function fakeWindow() {
  const store = new Map();
  const loaded = [];
  return {
    loaded,
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded.push(entry);
        },
      },
      localStorage: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
      },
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
async function loadClientWithFakeWindow() {
  const fake = fakeWindow();
  const previous = globalThis.window;
  globalThis.window = fake.window;
  try {
    clientLoads += 1;
    // 每次换一个查询串：Node 按 URL 缓存模块，否则第二次加载拿不到新的工厂。
    await import(`../lib/client.js?fake-window=${clientLoads}`);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
  return fake;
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

test('无 DOM 渲染一遍面板：空状态不抛，留路径校验入口，顺序是工作区 → 文档 → 设置', async () => {
  const fake = await loadClientWithFakeWindow();
  const plugin = fake.loaded[0].factory(fakeRequire({ render: true }));
  const slots = recordingSlots();
  const tabs = recordingTabs();
  plugin.apply({
    slots,
    sidebarRightTabs: tabs,
    effect(run) {
      run();
    },
  });
  const Body = slots.registrations[0].component;
  assert.equal(typeof Body, 'function');

  const textOf = (node) => {
    if (node === null || node === undefined || node === false) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return textOf(node.children);
  };
  const tree = Body({ sessionId: 'session-nobody', actions: { close() {} } });
  const text = textOf(tree);
  assert.match(text, /轮次循环/);
  assert.match(text, /工作区/);
  assert.match(text, /文档路径/, '空工作区要有绝对路径校验入口');
  assert.match(text, /跟着当前对话/);
  assert.match(text, /还没有已登记的轮次文档|还没有解析出工作区/);
  assert.match(text, /新对话设置/);
  assert.doesNotMatch(text, /直接粘一个目录路径/, '不再提供任意目录路径入口');
  // 信息层级：工作区 → 文档路径 → 文档列表 → 新对话设置。
  assert.ok(text.indexOf('工作区') < text.indexOf('文档路径'));
  assert.ok(text.indexOf('文档路径') < text.indexOf('文档 0'));
  assert.ok(text.indexOf('文档 0') < text.indexOf('新对话设置'));
});

test('旧键 dsh-round-loop:doc 首次打开就升级成 panel.v1.<sessionId>', async () => {
  const fake = fakeWindow();
  fake.window.localStorage.setItem('dsh-round-loop:doc', 'F:/docs/old.md');
  const previous = globalThis.window;
  globalThis.window = fake.window;
  try {
    await import('../lib/client.js');
    const client = globalThis.__ROUND_LOOP_CLIENT__;
    assert.equal(client.selectionKey('session-9'), 'dsh.round-loop.panel.v1.session-9');

    const selection = client.initialSelection('session-9');
    assert.equal(selection.doc, 'F:/docs/old.md', '选中项来自旧键');
    assert.equal(selection.root, '');
    const upgraded = JSON.parse(fake.window.localStorage.getItem('dsh.round-loop.panel.v1.session-9'));
    assert.equal(upgraded.doc, 'F:/docs/old.md');
    assert.equal(fake.window.localStorage.getItem('dsh-round-loop:doc'), 'F:/docs/old.md', '旧键读完不删，留作兜底');

    // 已经升级过的会话：以后只认新键。
    assert.equal(client.initialSelection('session-9').doc, 'F:/docs/old.md');
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('宿主没有右栏页签注册表：apply 不抛，返回清理函数，也不注册任何槽', async () => {
  await import('../lib/client.js');
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  assert.ok(client, '客户端模块要给测试留后门');
  const slots = recordingSlots();
  const dispose = client.mount({ slots });
  assert.equal(typeof dispose, 'function');
  assert.equal(slots.injected.length, 0);
  dispose();
});

test('客户端注册失败：apply 不抛，面板只是不出现', async () => {
  await import('../lib/client.js');
  const client = globalThis.__ROUND_LOOP_CLIENT__;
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
test('选区清理：登记过的工作区保留；旧版任意目录路径回到「跟随当前对话」', async () => {
  await import('../lib/client.js');
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  const workspaces = [{ id: 'ws-a', path: 'F:/repo/a' }];

  assert.deepEqual(client.sanitizeSelection({ root: 'F:/repo/a', doc: 'F:/repo/a/plan.md' }, workspaces), {
    root: 'F:/repo/a',
    doc: 'F:/repo/a/plan.md',
  });
  assert.deepEqual(client.sanitizeSelection({ root: 'F:\\repo\\a\\', doc: 'x' }, workspaces), {
    root: 'F:/repo/a',
    doc: 'x',
  });
  assert.deepEqual(client.sanitizeSelection({ root: 'F:/somewhere/else', doc: 'x' }, workspaces), {
    root: '',
    doc: 'x',
  });
  assert.deepEqual(client.sanitizeSelection({ root: '', doc: 'x' }, workspaces), { root: '', doc: 'x' });
  assert.equal(client.samePath('F:\\repo\\a', 'f:/repo/a/'), true);
});

test('设置载荷：任务指令与会话设置分开打包', async () => {
  await import('../lib/client.js');
  const client = globalThis.__ROUND_LOOP_CLIENT__;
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
  });
  assert.deepEqual(client.sessionOf(config), { preset: 'fast', provider: 'p', model: 'm', effort: 'high' });
  assert.deepEqual(client.sessionOf({}), { preset: '', provider: '', model: '', effort: '' });
});
test('窄栏布局：没有固定宽度或 nowrap，字段都能折成一列', async () => {
  const fake = await loadClientWithFakeWindow();
  const plugin = fake.loaded[0].factory(fakeRequire({ render: true }));
  const slots = recordingSlots();
  plugin.apply({
    slots,
    sidebarRightTabs: recordingTabs(),
    effect(run) {
      run();
    },
  });
  const tree = slots.registrations[0].component({ sessionId: 'session-narrow', actions: {} });
  const nodes = [];
  const walk = (node) => {
    if (node === null || node === undefined || node === false) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== 'object') return;
    nodes.push(node);
    walk(node.children);
  };
  walk(tree);
  for (const node of nodes) {
    const style = node.props?.style;
    if (!style) continue;
    assert.notEqual(style.whiteSpace, 'nowrap', '窄栏里不许出现 nowrap');
    for (const key of ['width', 'minWidth']) {
      const value = style[key];
      if (typeof value === 'number') assert.ok(value <= 240, key + ' 太宽：' + value);
    }
  }
  assert.ok(nodes.some((node) => node.props?.style?.overflow === 'auto'), '整页纵向滚动而不是横向铺开');
});
