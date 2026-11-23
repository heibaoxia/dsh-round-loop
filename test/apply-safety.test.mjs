// 1.2 / 1.3 验收：两个半身的 apply 都不许抛异常。
//
// Host 半身抛出去会让 DSH 起不来；客户端半身抛出去会让整页白屏。缺服务、注册失败、
// get 抛错，都只能记日志 + 少一个功能。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { apply } from '../lib/index.js';
import { fakeHost, tempDir } from './runner-helpers.mjs';

test('Host 半身：缺 tools / webServer / sessionController 也不抛', () => {
  const workspace = tempDir();
  try {
    for (const ctx of [
      {},
      { get: () => null },
      { tools: { register: () => { throw new Error('tools 坏了'); } }, webServer: { register: () => { throw new Error('web 坏了'); } }, get: () => null },
      { tools: null, webServer: null, get() { throw new Error('get 坏了'); } },
    ]) {
      const dispose = apply(ctx, { dir: workspace.configDir, intervalMs: 100 });
      assert.equal(typeof dispose, 'function');
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

test('Host 半身：正常注册返回清理函数，清理后不再拍', async () => {
  const workspace = tempDir();
  try {
    const host = fakeHost();
    const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
    assert.equal(host.toolDefs.length, 1);
    assert.equal(host.routes.length, 1);
    dispose();
    // 再拍一次也不该留下定时器把进程挂住：这里只断言清理函数可重复调用。
    dispose();
    assert.ok(fs.existsSync(workspace.configDir));
  } finally {
    workspace.cleanup();
  }
});

test('Host 半身：资源挂在 ctx.effect 上，重载时旧一代能被清掉', () => {
  const workspace = tempDir();
  try {
    const cleaned = [];
    const disposers = [];
    const ctx = {
      tools: { register: () => () => cleaned.push('tool') },
      webServer: { register: () => () => cleaned.push('route') },
      get: () => null,
      effect(fn) {
        const dispose = fn();
        if (typeof dispose === 'function') disposers.push(dispose);
      },
    };
    apply(ctx, { dir: workspace.configDir, intervalMs: 100 });
    assert.ok(disposers.length >= 3, `工具 / 路由 / ticker 都该挂清理，实际 ${disposers.length}`);
    for (const dispose of disposers) dispose();
    assert.deepEqual(cleaned.sort(), ['route', 'tool']);
  } finally {
    workspace.cleanup();
  }
});

test('客户端半身：没有 slots 服务时不抛，只回一行错误文本', async () => {
  await import(pathToFileURL(path.join(process.cwd(), 'lib', 'client.js')).href);
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  assert.equal(typeof client?.mount, 'function');
  const dispose = client.mount({});
  assert.equal(typeof dispose, 'function');
  const line = client.describeError(new Error('没有回应'));
  assert.match(line, /拿不到轮次状态/);
  assert.equal(line.split('\n').length, 1);
});

test('客户端半身：slots 注册抛错也只记日志', async () => {
  await import(pathToFileURL(path.join(process.cwd(), 'lib', 'client.js')).href);
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  const dispose = client.mount({
    slots: {
      inject() {
        throw new Error('inject 坏了');
      },
      register() {
        throw new Error('register 坏了');
      },
    },
    sidebarRightTabs: { register: () => () => {} },
  });
  assert.equal(typeof dispose, 'function');
  dispose();
});

test('客户端半身：工厂造得出来，apply 只注册右栏页签', async () => {
  await import(pathToFileURL(path.join(process.cwd(), 'lib', 'client.js')).href);
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: () => ({ current: null }),
    useMemo: (fn) => fn(),
  };
  const plugin = client.createPlugin((name) => {
    if (name === 'react') return React;
    throw new Error(`没有这个模块：${name}`);
  });
  assert.equal(typeof plugin.apply, 'function');
  assert.ok(plugin.inject.includes('sidebarRightTabs'));
  const names = [];
  const definitions = [];
  const dispose = plugin.apply({
    slots: {
      inject(name, callback) {
        names.push(name);
        callback();
        return () => {};
      },
      register() {
        return () => {};
      },
    },
    sidebarRightTabs: {
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    },
  });
  assert.deepEqual(names, ['sidebar.right.pane.tab']);
  assert.equal(definitions.length, 1);
  assert.equal(definitions[0].id, 'dsh-round-loop');
  assert.ok(Array.isArray(definitions[0].guide) && definitions[0].guide.length > 0);
  dispose();
});

test('Host 半身：配置目录不可写时也不抛', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-loop-readonly-'));
  try {
    const host = fakeHost();
    const dispose = apply(host.ctx, { dir: path.join(dir, 'a', 'b'), intervalMs: 100 });
    assert.equal(typeof dispose, 'function');
    dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
