// 6.1 验收：前缀路由 + /state /action /events 三条子路由；SSE 不提前结束响应。
//
// 右栏这一版又加了三条路由（/workspaces、/docs、?root= 的 /events），连同两个新动作
// （check 只读、format 的 dryRun）一起在这里验收。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { apply } from '../lib/index.js';
import { groupConfigs, normalizePath } from '../lib/config-store.mjs';
import {
  fakeHost,
  fakeReq,
  fakeRes,
  makeDoc,
  saveConfig,
  setMtime,
  tempDir,
  writeDoc,
} from './runner-helpers.mjs';
import { readFixture, stateBlock } from './helpers.mjs';

async function setup() {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一', '- [x] 二'] });
  const host = fakeHost();
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  const route = host.routes[0];
  return {
    workspace,
    docPath,
    host,
    route,
    close() {
      dispose();
      workspace.cleanup();
    },
  };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now();
  for (;;) {
    if (predicate()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('注册的是 prefix 路由，路径固定', async () => {
  const context = await setup();
  try {
    assert.equal(context.route.kind, 'prefix');
    assert.equal(context.route.path, '/round-loop/api');
    assert.equal(typeof context.route.handler, 'function');
  } finally {
    context.close();
  }
});

test('/state：读文档与配置，返回 JSON', async () => {
  const context = await setup();
  try {
    saveConfig(context.workspace.configDir, context.docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', gate: 'exit 0' });
    const req = fakeReq({ url: `/round-loop/api/state?doc=${encodeURIComponent(context.docPath)}` });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    assert.equal(res.statusCode, 200);
    const payload = res.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.state, 'ready');
    assert.equal(payload.total, 2);
    assert.equal(payload.done, 1);
    assert.equal(payload.round, 3);
    assert.equal(payload.gateConfigured, true);
    assert.equal(payload.config.open, '推进 {{doc}}');
    assert.ok(Array.isArray(payload.records));
  } finally {
    context.close();
  }
});

test('/action save：只写配置，不碰任务文档', async () => {
  const context = await setup();
  try {
    const before = fs.readFileSync(context.docPath);
    const req = fakeReq({
      url: '/round-loop/api/action',
      method: 'POST',
      body: {
        action: 'save',
        doc: context.docPath,
        config: { open: '推进 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: 'exit 0', maxRounds: 7 },
      },
    });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    assert.equal(res.statusCode, 200);
    const payload = res.json();
    assert.equal(payload.ok, true);
    assert.match(payload.text, /配置已保存/);
    assert.equal(fs.readFileSync(context.docPath).equals(before), true, '配置不许落进文档');
    assert.equal(payload.config.maxRounds, 7);
  } finally {
    context.close();
  }
});

test('/action stop 与 resume：等价于工具动作', async () => {
  const context = await setup();
  try {
    saveConfig(context.workspace.configDir, context.docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const stop = fakeReq({
      url: '/round-loop/api/action',
      method: 'POST',
      body: { action: 'stop', doc: context.docPath },
    });
    const stopRes = fakeRes();
    context.route.handler(stop, stopRes);
    assert.equal(await waitFor(() => stopRes.ended), true);
    assert.equal(stopRes.json().snapshot.state, 'blocked');

    const resume = fakeReq({
      url: '/round-loop/api/action',
      method: 'POST',
      body: { action: 'resume', doc: context.docPath },
    });
    const resumeRes = fakeRes();
    context.route.handler(resume, resumeRes);
    assert.equal(await waitFor(() => resumeRes.ended), true);
    assert.equal(resumeRes.json().snapshot.state, 'ready');
  } finally {
    context.close();
  }
});

test('/events：SSE 头正确，先推一帧，响应不提前结束', async () => {
  const context = await setup();
  try {
    const req = fakeReq({ url: `/round-loop/api/events?doc=${encodeURIComponent(context.docPath)}` });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.chunks.length >= 2), true);
    assert.match(res.headers['content-type'], /text\/event-stream/);
    assert.match(res.body(), /retry: 3000/);
    assert.match(res.body(), /data: \{/);
    assert.equal(res.ended, false, 'SSE 不许提前 end');
    req.emit('close');
  } finally {
    context.close();
  }
});

test('不认识的路由：404，不抛', async () => {
  const context = await setup();
  try {
    const req = fakeReq({ url: '/round-loop/api/nope' });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    assert.equal(res.statusCode, 404);
  } finally {
    context.close();
  }
});

test('坏的 JSON 请求：500，不把异常抛给上层', async () => {
  const context = await setup();
  try {
    const req = fakeReq({ url: '/round-loop/api/action', method: 'POST', body: '{not json' });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    assert.equal(res.statusCode, 500);
  } finally {
    context.close();
  }
});

test('client-log：永远回 200，这条路径自己不能成为故障源', async () => {
  const context = await setup();
  try {
    const req = fakeReq({ url: '/round-loop/api/client-log', method: 'POST', body: { text: 'boom' } });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    assert.equal(res.statusCode, 200);
  } finally {
    context.close();
  }
});

// ---------- 右栏版：工作区、文档列表、检查与格式化 ----------

function query(params) {
  return Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? '')}`)
    .join('&');
}

async function request(route, url, body) {
  const req = fakeReq({ url, method: body === undefined ? 'GET' : 'POST', body });
  const res = fakeRes();
  route.handler(req, res);
  const done = await waitFor(() => res.ended, 3000);
  return { done, status: res.statusCode, body: res.ended ? res.json() : null };
}

/**
 * 四个目录的现场：
 *   ws-a/          两份文档（一份停住、一份在跑）
 *   ws-a/nested/   一份文档（更长前缀，归它自己）
 *   ws-b/          一份 done
 *   ws-c/          空工作区（会话在它里面，但一份文档都没有）
 *   outside/       不属于任何工作区的「其它」
 */
async function panelSetup() {
  const base = tempDir('round-loop-panel-');
  const roots = {
    a: path.join(base.dir, 'ws-a'),
    nested: path.join(base.dir, 'ws-a', 'nested'),
    b: path.join(base.dir, 'ws-b'),
    c: path.join(base.dir, 'ws-c'),
    outside: path.join(base.dir, 'outside'),
  };
  for (const dir of Object.values(roots)) fs.mkdirSync(dir, { recursive: true });
  const configDir = path.join(base.dir, 'config');
  const docs = {
    a1: makeDoc(roots.a, 'a1.md', { state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一', '- [x] 二'] }),
    a2: makeDoc(roots.a, 'a2.md', { state: 'running', round: 2, items: ['- [ ] 三'] }),
    deep: makeDoc(roots.nested, 'deep.md', { state: 'ready', round: 0, items: ['- [ ] 深'] }),
    b1: makeDoc(roots.b, 'b1.md', { state: 'done', round: 5, items: ['- [x] 四'] }),
    loose: makeDoc(roots.outside, 'loose.md', { state: 'ready', round: 1, items: ['- [ ] 五'] }),
  };
  for (const docPath of Object.values(docs)) saveConfig(configDir, docPath, {});

  const workspaces = [
    { id: 'ws-a', title: '工作区 A', path: roots.a },
    { id: 'ws-nested', title: 'A 里的小工作区', path: roots.nested },
    { id: 'ws-b', title: '工作区 B', path: roots.b },
    { id: 'ws-c', title: '工作区 C', path: roots.c },
  ];
  const sessions = new Map([
    ['s-a', { id: 's-a', header: { cwd: roots.a } }],
    ['s-c', { id: 's-c', header: { cwd: roots.c } }],
  ]);
  const host = fakeHost({ workspaces, sessions });
  const dispose = apply(host.ctx, { dir: configDir, intervalMs: 5000 });
  return {
    base,
    roots,
    docs,
    configDir,
    host,
    route: host.routes[0],
    close() {
      dispose();
      base.cleanup();
    },
  };
}

test('/workspaces：列出登记过的工作区，标出有文档 / 在跑 / 当前对话', async () => {
  const context = await panelSetup();
  try {
    const result = await request(context.route, `/round-loop/api/workspaces?${query({ sessionId: 's-a' })}`);
    assert.equal(result.done, true);
    assert.equal(result.status, 200);
    const rows = result.body.workspaces;
    assert.equal(rows.length, 4);

    const a = rows.find((row) => row.id === 'ws-a');
    assert.equal(a.path, normalizePath(context.roots.a));
    assert.equal(a.title, '工作区 A');
    assert.equal(a.hasDocs, true, 'ws-a 里有文档');
    assert.equal(a.running, true, 'ws-a 里有一份在跑');
    assert.equal(a.current, true, '当前会话就在 ws-a');

    const b = rows.find((row) => row.id === 'ws-b');
    assert.equal(b.hasDocs, true);
    assert.equal(b.running, false);
    assert.equal(b.current, false);

    const c = rows.find((row) => row.id === 'ws-c');
    assert.equal(c.hasDocs, false, '空工作区要标出来');
    assert.equal(c.current, false);
  } finally {
    context.close();
  }
});

test('/docs：工作区解析三级回退（面板选的 > 会话所在 > 上次打开的）', async () => {
  const context = await panelSetup();
  try {
    // ① 面板选的：带了 root 就用它，哪怕当前会话在别的目录。
    const picked = await request(
      context.route,
      `/round-loop/api/docs?${query({ root: context.roots.b, sessionId: 's-a' })}`,
    );
    assert.equal(picked.done, true);
    assert.equal(picked.body.rootFrom, 'panel');
    assert.equal(picked.body.root, normalizePath(context.roots.b));
    assert.deepEqual(picked.body.rows.map((row) => row.rel), ['b1.md']);

    // ② 会话所在：没给 root，会话在 ws-a，且 ws-a 里有文档。
    const followed = await request(context.route, `/round-loop/api/docs?${query({ sessionId: 's-a' })}`);
    assert.equal(followed.body.rootFrom, 'session');
    assert.equal(followed.body.root, normalizePath(context.roots.a));
    assert.deepEqual(followed.body.rows.map((row) => row.rel), ['a1.md', 'a2.md']);
    const blocked = followed.body.rows.find((row) => row.rel === 'a1.md');
    assert.equal(blocked.round, 1);
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.reasonText, '人叫停');
    assert.equal(blocked.canFormat, true);
    assert.equal(blocked.done, 1);
    assert.equal(blocked.total, 2);
    const running = followed.body.rows.find((row) => row.rel === 'a2.md');
    assert.equal(running.state, 'running');
    assert.equal(running.canFormat, false, '跑着的文档不能洗');
    assert.match(running.formatBlockedReason, /running/);

    // ③ 上次打开的：会话在 ws-c，但 ws-c 里一份文档都没有 → 落到上一次打开的 ws-a。
    const fallenBack = await request(context.route, `/round-loop/api/docs?${query({ sessionId: 's-c' })}`);
    assert.equal(fallenBack.body.rootFrom, 'last');
    assert.equal(fallenBack.body.root, normalizePath(context.roots.a));
    assert.equal(fallenBack.body.rows.length, 2, '不能因为当前工作区空就显示空列表');
  } finally {
    context.close();
  }
});

test('文档归组：最长前缀获胜，匹配不到的进「其它」', async () => {
  const context = await panelSetup();
  try {
    const entries = [
      { id: 'a1', config: { doc: context.docs.a1 } },
      { id: 'a2', config: { doc: context.docs.a2 } },
      { id: 'deep', config: { doc: context.docs.deep } },
      { id: 'b1', config: { doc: context.docs.b1 } },
      { id: 'loose', config: { doc: context.docs.loose } },
    ];
    const workspaces = [
      { id: 'ws-a', title: 'A', path: context.roots.a },
      { id: 'ws-nested', title: 'A nested', path: context.roots.nested },
      { id: 'ws-b', title: 'B', path: context.roots.b },
    ];
    const grouped = groupConfigs(entries, workspaces);
    const byId = Object.fromEntries(grouped.groups.map((group) => [group.id, group.entries.map((entry) => entry.id)]));

    assert.deepEqual(byId['ws-a'], ['a1', 'a2'], 'ws-a 只拿自己那两份');
    assert.deepEqual(byId['ws-nested'], ['deep'], '更长前缀获胜：nested 拿到 deep');
    assert.deepEqual(byId['ws-b'], ['b1']);
    assert.deepEqual(grouped.others.map((entry) => entry.id), ['loose'], '不属于任何工作区的进「其它」');

    // 面板上也是同一套：ws-a 的列表不含 nested 里的 deep，deep 在自己的工作区里带相对路径。
    const a = await request(context.route, `/round-loop/api/docs?${query({ root: context.roots.a })}`);
    assert.deepEqual(a.body.rows.map((row) => row.rel), ['a1.md', 'a2.md']);
    assert.deepEqual(a.body.others.map((row) => row.rel), ['loose.md']);

    const nested = await request(context.route, `/round-loop/api/docs?${query({ root: context.roots.nested })}`);
    assert.equal(nested.body.rootFrom, 'panel');
    assert.deepEqual(nested.body.rows.map((row) => row.rel), ['deep.md']);
    assert.deepEqual(nested.body.others.map((row) => row.rel), ['loose.md']);
  } finally {
    context.close();
  }
});

test('/events?root=：每 2 秒推一帧 { root, rootFrom, rows }，帧是合法 JSON', async () => {
  const context = await panelSetup();
  try {
    const req = fakeReq({
      url: `/round-loop/api/events?${query({ root: context.roots.a, sessionId: 's-a' })}`,
    });
    const res = fakeRes();
    context.route.handler(req, res);

    const framesOf = () =>
      res
        .body()
        .split('\n\n')
        .map((chunk) => chunk.replace(/^data: /, '').trim())
        .filter((chunk) => chunk.startsWith('{'))
        .map((chunk) => JSON.parse(chunk));

    assert.equal(await waitFor(() => framesOf().length >= 2, 3500), true, '至少两帧');
    const frames = framesOf();
    assert.match(res.headers['content-type'], /text\/event-stream/);
    assert.equal(res.ended, false, 'SSE 不许提前 end');
    for (const frame of frames.slice(0, 2)) {
      assert.equal(frame.ok, true);
      assert.equal(frame.root, normalizePath(context.roots.a));
      assert.equal(frame.rootFrom, 'panel');
      assert.equal(Array.isArray(frame.rows), true);
      assert.equal(frame.rows.length, 2, 'ws-a 正好两份文档');
      assert.deepEqual(frame.rows.map((row) => row.rel), ['a1.md', 'a2.md']);
    }
    req.emit('close');
  } finally {
    context.close();
  }
});

test('/action check：只读，逐条列出问题，mtime 不变', async () => {
  const context = await panelSetup();
  try {
    // 缺 ## 清单，也缺状态块之外的两节之一：check 应该逐条报出来。
    const bad = writeDoc(
      context.roots.a,
      'bad.md',
      [stateBlock(), '', '## 目标', '', '- 一份坏文档。', '', '## 轮次记录', '', '- 2026-11-22 夹具', ''].join('\n'),
    );
    saveConfig(context.configDir, bad, {});
    const before = fs.readFileSync(bad);
    const mtime = fs.statSync(bad).mtimeMs;

    const result = await request(context.route, '/round-loop/api/action', { action: 'check', doc: bad });
    assert.equal(result.done, true);
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true, 'check 本身跑成功了');
    assert.equal(result.body.passed, false);
    assert.equal(result.body.exitCode, 1);
    assert.ok(Array.isArray(result.body.problems));
    assert.equal(
      result.body.problems.some((problem) => /缺少小节 ## 清单/.test(problem.message)),
      true,
      '缺哪节要逐条说清',
    );
    assert.ok(result.body.next, '要说下一步');
    assert.equal(result.body.readOnly, true);

    // 只读：字节与 mtime 都不许动。
    assert.equal(fs.readFileSync(bad).equals(before), true, 'check 不许改文档');
    assert.equal(fs.statSync(bad).mtimeMs, mtime, 'check 不许碰 mtime');

    // 合法的文档：通过 0，同样只读。
    const goodMtime = fs.statSync(context.docs.a1).mtimeMs;
    const goodBefore = fs.readFileSync(context.docs.a1);
    const good = await request(context.route, '/round-loop/api/action', { action: 'check', doc: context.docs.a1 });
    assert.equal(good.body.passed, true);
    assert.equal(good.body.problems.length, 0);
    assert.equal(fs.readFileSync(context.docs.a1).equals(goodBefore), true);
    assert.equal(fs.statSync(context.docs.a1).mtimeMs, goodMtime);
  } finally {
    context.close();
  }
});

test('/action format dryRun：字节与 mtime 都不变', async () => {
  const context = await panelSetup();
  try {
    const plain = writeDoc(context.roots.a, 'plain.md', readFixture('plain.md'));
    saveConfig(context.configDir, plain, {});
    setMtime(plain, 1_700_000_000_000);
    const before = fs.readFileSync(plain);
    const mtime = fs.statSync(plain).mtimeMs;

    const result = await request(context.route, '/round-loop/api/action', {
      action: 'format',
      doc: plain,
      dryRun: true,
      items: [{ text: '一件事', checked: false }],
    });
    assert.equal(result.done, true);
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.equal(result.body.dryRun, true);
    assert.match(result.body.text, /预演（没有写盘）/);
    assert.equal(result.body.written, false);

    assert.equal(fs.readFileSync(plain).equals(before), true, 'dryRun 不许改字节');
    assert.equal(fs.statSync(plain).mtimeMs, mtime, 'dryRun 不许碰 mtime');
  } finally {
    context.close();
  }
});
