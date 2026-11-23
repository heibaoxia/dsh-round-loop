// 手动冒烟：不接 DSH，用假 ctx 把两个半身各跑一遍。
// 用法：node test/manual/host-smoke.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-loop-smoke-'));
const registered = { tools: [], routes: [] };

const fakeTools = { register(definition) { registered.tools.push(definition); return () => {}; } };
const fakeWeb = { register(entry) { registered.routes.push(entry); return () => {}; } };

const ctx = {
  tools: fakeTools,
  webServer: fakeWeb,
  logger: console,
  get() { return null; },
  effect(fn) { return fn(); },
};

const { apply } = await import('../../lib/index.js');
const dispose = apply(ctx, { dir, intervalMs: 100 });
await new Promise((resolve) => setTimeout(resolve, 250));
dispose();

console.log('tools:', registered.tools.map((tool) => tool.name));
console.log('routes:', registered.routes.map((route) => `${route.kind}:${route.path}`));
console.log('tool params:', Object.keys(registered.tools[0].parameters.properties).join(','));
console.log('description length:', registered.tools[0].description.length);

// 客户端半身：浏览器模块表不存在时要能安静加载，并把纯函数留给测试。
const clientModule = await import(pathToFileURL(path.join(import.meta.dirname, '..', '..', 'lib', 'client.js')).href);
const client = globalThis.__ROUND_LOOP_CLIENT__;
console.log('client exports:', Boolean(client?.mount), Boolean(client?.describeError));
console.log('describeError:', client.describeError(new Error('没有回应')));
const clientDispose = client.mount({
  slots: {
    inject(name, callback) {
      callback();
      return () => {};
    },
    register() {
      return () => {};
    },
  },
});
console.log('client mount did not throw; dispose is', typeof clientDispose);
console.log('client module import ok:', Boolean(clientModule));
fs.rmSync(dir, { recursive: true, force: true });
