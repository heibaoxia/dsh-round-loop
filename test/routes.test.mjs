// 6.1 验收：前缀路由 + /state /action /events 三条子路由；SSE 不提前结束响应。
//
// 右栏这一版又加了三条路由（/workspaces、/docs、?root= 的 /events），连同两个新动作
// （check 只读、format 的 dryRun）一起在这里验收。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { apply } from '../lib/index.js';
import {
  configFileFor,
  groupConfigs,
  normalizePath,
  readSettings,
  settingsFileFor,
} from '../lib/config-store.mjs';
import { planPaths } from '../lib/plan-store.mjs';
import {
  fakeHost,
  fakeReq,
  fakeRes,
  loadConfig,
  makeDoc,
  saveConfig,
  setMtime,
  stampState,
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
    // 新面板里登记是独立一步；save 只改已登记文档的设置。
    saveConfig(context.workspace.configDir, context.docPath, {});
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
    assert.match(payload.text, /任务指令已保存/);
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
    assert.equal(stopRes.json().snapshot.stopAfter, false, '停住之后没有排停可显示');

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


test('/action stop 对跑着的计划：只排本轮结束后停，快照发 stopAfter', async () => {
  const context = await setup();
  try {
    const runningPath = makeDoc(context.workspace.dir, 'running.md', {
      state: 'running',
      round: 1,
      items: ['- [ ] 一'],
    });
    stampState(runningPath, (model) => {
      model.state = 'running';
      model.round = 1;
      model.owner = 'test-host';
      model.session = 'session-live';
    });
    saveConfig(context.workspace.configDir, runningPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const req = fakeReq({
      url: '/round-loop/api/action',
      method: 'POST',
      body: { action: 'stop', doc: runningPath },
    });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    const payload = res.json();
    assert.equal(payload.ok, true, payload.text);
    assert.equal(payload.snapshot.state, 'running');
    assert.equal(payload.snapshot.stopAfter, true);
    assert.equal(payload.snapshot.session, 'session-live');
  } finally {
    context.close();
  }
});

test('/action stop 带 force：立刻写 blocked(human-force-stop)，快照没有排停、没有会话', async () => {
  const context = await setup();
  try {
    const runningPath = makeDoc(context.workspace.dir, 'forced.md', {
      state: 'running',
      round: 2,
      items: ['- [ ] 一'],
    });
    stampState(runningPath, (model) => {
      model.state = 'running';
      model.round = 2;
      model.owner = 'test-host';
      model.session = 'session-live';
    });
    saveConfig(context.workspace.configDir, runningPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const req = fakeReq({
      url: '/round-loop/api/action',
      method: 'POST',
      body: { action: 'stop', doc: runningPath, force: true },
    });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.ended), true);
    const payload = res.json();
    assert.equal(payload.ok, true, payload.text);
    assert.equal(payload.snapshot.state, 'blocked');
    assert.equal(payload.snapshot.reason, 'human-force-stop');
    assert.equal(payload.snapshot.stopAfter, false, '强制停不排停');
    assert.ok(!payload.snapshot.session, '快照里没有会话');
    assert.equal(payload.snapshot.round, 3, '面板要说清被放弃的是第 3 轮');
    assert.equal(payload.snapshot.reasonText, '人强制停止');
  } finally {
    context.close();
  }
});

test('/action skip-wait：清掉这一轮的 wait；已经不在等时只回说明、不写盘', async () => {
  const context = await setup();
  try {
    saveConfig(context.workspace.configDir, context.docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    stampState(context.docPath, (model) => {
      model.state = 'worked';
      model.session = 'session-1';
      model.extras = { ...model.extras, wait: 'node tools/wait-pipeline.mjs' };
    });

    const skipped = await request(context.route, '/round-loop/api/action', {
      action: 'skip-wait',
      doc: context.docPath,
    });
    assert.equal(skipped.status, 200);
    assert.equal(skipped.body.ok, true, skipped.body.text);
    assert.match(skipped.body.text, /已跳过等待/);
    assert.equal(skipped.body.snapshot.state, 'worked', '跳过不是停住');
    assert.equal(skipped.body.snapshot.wait.configured, false);
    assert.equal(skipped.body.snapshot.extras.wait, undefined, 'wait 字段必须被清掉');

    // 没有 wait 了：只回说明，文件一个字节都不动。
    const before = fs.readFileSync(context.docPath);
    const again = await request(context.route, '/round-loop/api/action', {
      action: 'skip-wait',
      doc: context.docPath,
    });
    assert.equal(again.body.ok, false);
    assert.match(again.body.text, /没有声明 wait/);
    assert.equal(fs.readFileSync(context.docPath).equals(before), true);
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

test('/docs：工作区解析只认「面板选的已登记工作区 > 当前会话所在」，不回退', async () => {
  const context = await panelSetup();
  try {
    // ① 面板选的已登记工作区：带了 root 就用它，哪怕当前会话在别的目录。
    const picked = await request(
      context.route,
      `/round-loop/api/docs?${query({ root: context.roots.b, sessionId: 's-a' })}`,
    );
    assert.equal(picked.done, true);
    assert.equal(picked.body.rootFrom, 'panel');
    assert.equal(picked.body.root, normalizePath(context.roots.b));
    assert.deepEqual(picked.body.rows.map((row) => row.rel), ['b1.md']);

    // ② 跟随当前对话：没给 root，会话在 ws-a。
    const followed = await request(context.route, `/round-loop/api/docs?${query({ sessionId: 's-a' })}`);
    assert.equal(followed.body.rootFrom, 'session');
    assert.equal(followed.body.root, normalizePath(context.roots.a));
    assert.deepEqual(followed.body.rows.map((row) => row.rel), ['a1.md', 'a2.md']);
    const blocked = followed.body.rows.find((row) => row.rel === 'a1.md');
    assert.equal(blocked.round, 1);
    assert.equal(blocked.state, 'blocked');
    assert.equal(blocked.reasonText, '人叫停');
    assert.equal(blocked.canFormat, true);
    assert.equal(blocked.canCopy, true);
    assert.equal(blocked.done, 1);
    assert.equal(blocked.total, 2);
    const running = followed.body.rows.find((row) => row.rel === 'a2.md');
    assert.equal(running.state, 'running');
    assert.equal(running.canFormat, false, '跑着的文档不能洗');
    assert.match(running.formatBlockedReason, /running/);

    // ③ 当前工作区没有文档：留在原工作区显示空列表，绝不跳到上次打开的 ws-a。
    const empty = await request(context.route, `/round-loop/api/docs?${query({ sessionId: 's-c' })}`);
    assert.equal(empty.body.rootFrom, 'session');
    assert.equal(empty.body.root, normalizePath(context.roots.c));
    assert.deepEqual(empty.body.rows, [], '空工作区就是空列表');

    // ④ 未登记的目录（旧版面板粘进来的路径）：不认，回到当前会话的工作区。
    const legacy = await request(
      context.route,
      `/round-loop/api/docs?${query({ root: context.roots.outside, sessionId: 's-a' })}`,
    );
    assert.equal(legacy.body.rootFrom, 'session');
    assert.equal(legacy.body.root, normalizePath(context.roots.a));

    // ⑤ 没有会话、也没有工作区：空状态，不是任何历史路径。
    const none = await request(context.route, '/round-loop/api/docs');
    assert.equal(none.body.rootFrom, 'none');
    assert.equal(none.body.root, '');
    assert.deepEqual(none.body.rows, []);
  } finally {
    context.close();
  }
});

test('/state /docs /events：都返回同一份当前轮对照（文档阶段 + 会话阶段 + 对齐结果）', async () => {
  const workspace = tempDir('round-loop-monitor-');
  const docPath = makeDoc(workspace.dir, 'live.md', { state: 'running', round: 0, items: ['- [ ] 一'] });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = 0;
    model.session = 'session-live';
    model.owner = null;
  });
  saveConfig(workspace.configDir, docPath, {});
  const host = fakeHost({
    workspaces: [{ id: 'ws-live', title: '工作区', path: workspace.dir }],
    controller: { state: { cursor: 4, active: true, running: false, queue: null, pendingInput: ['question'] } },
  });
  // 50 毫秒一拍，让 ticker 在测试里真的采到一次会话状态。
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
  const route = host.routes[0];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const before = fs.readFileSync(docPath);
    let body = null;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const result = await request(route, `/round-loop/api/state?doc=${encodeURIComponent(docPath)}`);
      body = result.body;
      if (body?.monitor?.session?.status === 'active') break;
      await sleep(100);
    }
    assert.ok(body, '/state 要在 3 秒内回应');
    assert.equal(body.monitor.session.status, 'active', '要在 6 秒内采到一次会话状态');
    assert.equal(body.monitor.round, 1);
    assert.equal(body.monitor.docStage.text, '进行中');
    assert.equal(body.monitor.sessionId, 'session-live');
    assert.equal(body.monitor.session.status, 'active');
    assert.equal(body.monitor.session.label, '运行中');
    assert.equal(body.monitor.session.detail, '等待输入', '待输入只做细节，不改活动结论');
    assert.equal(body.monitor.alignment.text, '对齐正常');
    assert.equal(body.monitor.alignment.attention, false);
    assert.ok(body.monitor.sampledAt, '要带采样时间');
    assert.equal(fs.readFileSync(docPath).equals(before), true, '监测一个字节都不许写文档');

    // 列表行与详情用同一份视图。
    const docs = await request(
      route,
      `/round-loop/api/docs?${query({ root: workspace.dir, sessionId: 'session-looker' })}`,
    );
    assert.equal(docs.body.rows.length, 1);
    const row = docs.body.rows[0];
    assert.equal(row.monitor.round, 1);
    assert.equal(row.monitor.session.label, '运行中');
    assert.equal(row.monitor.alignment.text, '对齐正常');

    // SSE 推的也是同一份快照。
    const sseReq = fakeReq({ url: `/round-loop/api/events?doc=${encodeURIComponent(docPath)}` });
    const sseRes = fakeRes();
    route.handler(sseReq, sseRes);
    assert.equal(await waitFor(() => sseRes.chunks.length >= 2), true);
    const frame = sseRes
      .body()
      .split('\n\n')
      .map((chunk) => chunk.replace(/^data: /, '').trim())
      .filter((chunk) => chunk.startsWith('{'))
      .map((chunk) => JSON.parse(chunk))[0];
    assert.equal(frame.ok, true);
    assert.equal(frame.monitor.round, 1);
    assert.equal(frame.monitor.session.label, '运行中');
    assert.equal(frame.monitor.alignment.code, 'normal');
    sseReq.emit('close');
  } finally {
    dispose();
    workspace.cleanup();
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
test('/action format-copy：落在 round-loop/plan.md；预览不写，确认后覆盖前归档并自动登记', async () => {
  const context = await panelSetup();
  try {
    const docs = path.join(context.roots.a, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const source = writeDoc(docs, 'legacy.md', readFixture('plain.md'));
    const plan = planPaths(context.roots.a);
    const before = fs.readFileSync(source);
    const mtime = fs.statSync(source).mtimeMs;
    const items = [{ text: '一件事', checked: false }];

    const preview = await request(context.route, '/round-loop/api/action', {
      action: 'format-copy',
      doc: source,
      root: context.roots.a,
      dryRun: true,
      items,
    });
    assert.equal(preview.done, true);
    assert.equal(preview.body.ok, true, preview.body.text);
    assert.equal(preview.body.dryRun, true);
    assert.equal(preview.body.target, plan.plan, '落点是工作区的 round-loop/plan.md');
    assert.match(preview.body.text, /round-loop[\\/]plan\.md/);
    assert.equal(fs.existsSync(plan.plan), false, '预览不写计划');
    assert.equal(loadConfig(context.configDir, plan.plan).exists, false, '预览不登记');

    const written = await request(context.route, '/round-loop/api/action', {
      action: 'format-copy',
      doc: source,
      root: context.roots.a,
      items,
      expectSourceHash: preview.body.sourceHash,
    });
    assert.equal(written.done, true);
    assert.equal(written.body.ok, true, written.body.text);
    assert.equal(written.body.written, true);
    assert.equal(written.body.canUse, true);
    assert.equal(written.body.target, plan.plan);
    assert.equal(written.body.archived, '', '第一份没有旧的要归档');
    assert.equal(written.body.registered, true, '格式化成功后自动登记');
    assert.equal(fs.existsSync(plan.plan), true);
    assert.equal(fs.readFileSync(source).equals(before), true, '源文件字节不变');
    assert.equal(fs.statSync(source).mtimeMs, mtime, '源文件 mtime 不变');
    assert.equal(loadConfig(context.configDir, plan.plan).exists, true, '配置写在固定路径上');
    assert.equal(fs.existsSync(path.join(docs, 'legacy.round-loop.md')), false, '不再生成同目录副本');

    // 现有面板列表能看到它，并且能开始这一轮（设置沿用这份计划的配置）。
    const listed = await request(context.route, `/round-loop/api/docs?${query({ root: context.roots.a })}`);
    const row = listed.body.rows.find((entry) => entry.doc === plan.plan);
    assert.ok(row, '列表里要有 round-loop/plan.md');
    assert.equal(row.rel, 'round-loop/plan.md');
    const started = await request(context.route, '/round-loop/api/action', {
      action: 'start',
      doc: plan.plan,
      config: { open: '推进 {{doc}}', close: '收尾 {{doc}}' },
    });
    assert.equal(started.body.ok, true, started.body.text);
    assert.equal(started.body.snapshot.state, 'ready');

    // 换一份源文档再洗：旧计划先归档（内容不变），新内容写进 plan.md，设置沿用。
    const oldPlan = fs.readFileSync(plan.plan, 'utf8');
    const second = writeDoc(docs, 'legacy2.md', '# 另一份计划\n\n- [ ] 换一份\n');
    const beforeSecond = fs.readFileSync(second);
    const secondPreview = await request(context.route, '/round-loop/api/action', {
      action: 'format-copy',
      doc: second,
      root: context.roots.a,
      dryRun: true,
      items: [{ text: '换一份' }],
    });
    assert.equal(secondPreview.body.targetExists, true);
    const replaced = await request(context.route, '/round-loop/api/action', {
      action: 'format-copy',
      doc: second,
      root: context.roots.a,
      items: [{ text: '换一份' }],
      expectSourceHash: secondPreview.body.sourceHash,
    });
    assert.equal(replaced.body.ok, true, replaced.body.text);
    assert.notEqual(replaced.body.archived, '');
    assert.equal(fs.readFileSync(replaced.body.archived, 'utf8'), oldPlan, '旧计划原样进 archive/');
    assert.match(fs.readFileSync(plan.plan, 'utf8'), /换一份/);
    assert.equal(fs.readFileSync(second).equals(beforeSecond), true, '第二份源文件也不动');
    assert.equal(loadConfig(context.configDir, plan.plan).config.open, '推进 {{doc}}', '换计划不清设置');
  } finally {
    context.close();
  }
});

test('只读校验与登记分开：不存在 / 读不到 / v1 / 格式错都不写配置，通过后才登记', async () => {
  const context = await panelSetup();
  try {
    const missing = path.join(context.roots.a, 'no-such.md');
    const unreadable = path.join(context.roots.a, 'a-directory.md');
    fs.mkdirSync(unreadable, { recursive: true });
    const legacy = writeDoc(context.roots.a, 'legacy-v1.md', readFixture('ready.md'));
    const malformed = writeDoc(context.roots.a, 'malformed.md', '# 计划\n\n没有状态块，也没有小节。\n');
    const good = makeDoc(context.roots.a, 'good.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });

    for (const [label, docPath] of [
      ['不存在', missing],
      ['读不到', unreadable],
      ['v1', legacy],
      ['格式错', malformed],
    ]) {
      const result = await request(context.route, '/round-loop/api/action', { action: 'check', doc: docPath });
      assert.equal(result.done, true);
      assert.equal(result.body.passed, false, `${label} 的 check 不该通过`);
      assert.equal(result.body.readOnly, true);
      assert.equal(loadConfig(context.configDir, docPath).exists, false, `${label}：check 不许登记`);

      const register = await request(context.route, '/round-loop/api/action', { action: 'register', doc: docPath });
      assert.equal(register.body.ok, false, `${label} 不许登记`);
      assert.equal(register.body.registered, false);
      assert.equal(loadConfig(context.configDir, docPath).exists, false, `${label}：register 失败不写配置`);
    }

    const pass = await request(context.route, '/round-loop/api/action', { action: 'check', doc: good });
    assert.equal(pass.body.passed, true);
    assert.equal(loadConfig(context.configDir, good).exists, false, '校验通过也不等于登记');

    const saveBeforeRegister = await request(context.route, '/round-loop/api/action', {
      action: 'save',
      doc: good,
      config: { open: '开场', close: '收尾' },
    });
    assert.equal(saveBeforeRegister.body.ok, false, '保存设置不能顺带登记');
    assert.equal(loadConfig(context.configDir, good).exists, false);

    const registered = await request(context.route, '/round-loop/api/action', { action: 'register', doc: good });
    assert.equal(registered.done, true);
    assert.equal(registered.body.ok, true, registered.body.text);
    assert.equal(registered.body.registered, true);
    assert.equal(loadConfig(context.configDir, good).exists, true, '显式登记才写配置');
    assert.equal(registered.body.snapshot.state, 'ready');
  } finally {
    context.close();
  }
});
test('浏览工作区只改文档范围：切到 W2 后启动 W1 的文档，新会话仍用计划配置或文档目录', async () => {
  const workspace = tempDir('round-loop-scope-');
  try {
    const rootA = path.join(workspace.dir, 'ws-a');
    const rootB = path.join(workspace.dir, 'ws-b');
    const planWorkspace = path.join(workspace.dir, 'plan-workspace');
    for (const dir of [rootA, rootB, planWorkspace]) fs.mkdirSync(dir, { recursive: true });
    const configDir = path.join(workspace.dir, 'config');

    const docWithWorkspace = makeDoc(rootA, 'with-ws.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const docWithoutWorkspace = makeDoc(rootA, 'no-ws.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(configDir, docWithWorkspace, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      workspace: planWorkspace,
    });
    saveConfig(configDir, docWithoutWorkspace, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });

    const workspaces = [
      { id: 'ws-a', title: 'A', path: rootA },
      { id: 'ws-b', title: 'B', path: rootB },
    ];
    const created = [];
    const workspaceRegistry = {
      async list() {
        return workspaces;
      },
      async create(target, title) {
        created.push(target);
        return { id: `ws-created-${created.length}`, path: target, title };
      },
    };
    const host = fakeHost({
      workspaces,
      workspaceRegistry,
      sessions: new Map([['s-a', { id: 's-a', header: { cwd: rootA } }]]),
    });
    const dispose = apply(host.ctx, { dir: configDir, intervalMs: 50 });
    try {
      const route = host.routes[0];
      // 面板先切到 W2（只是浏览范围）。
      const browsing = await request(route, `/round-loop/api/docs?${query({ root: rootB, sessionId: 's-a' })}`);
      assert.equal(browsing.body.root, normalizePath(rootB));
      assert.equal(loadConfig(configDir, docWithWorkspace).config.workspace, planWorkspace, '切工作区不写计划配置');

      const started = await request(route, '/round-loop/api/action', {
        action: 'start',
        doc: docWithWorkspace,
        config: { open: '推进 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: '', maxRounds: 20 },
      });
      assert.equal(started.body.ok, true, started.body.text);
      for (let index = 0; index < 100 && created.length === 0; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(created.length, 1, '下一拍应该开一轮');
      assert.equal(created[0], planWorkspace, '新会话用计划配置的工作区，不是面板正在浏览的 W2');
      assert.equal(loadConfig(configDir, docWithWorkspace).config.workspace, planWorkspace, '开轮也不改写计划工作区');

      // 没配 workspace 的计划：用文档所在目录（ws-a），仍然不是 W2。
      const second = await request(route, '/round-loop/api/action', {
        action: 'start',
        doc: docWithoutWorkspace,
        config: { open: '推进 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: '', maxRounds: 20 },
      });
      assert.equal(second.body.ok, true, second.body.text);
      for (let index = 0; index < 100 && host.calls.create.length < 2; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(host.calls.create.length, 2);
      assert.equal(host.calls.create[1].workspaceId, 'ws-a', '没配 workspace 就用文档所在目录（ws-a），不是 W2');
    } finally {
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

// ---------- 单计划监控窗口：/plan、/plan/events、/dialog、load-plan ----------

/** 两个工作区、两个会话：面板的 /plan 只认会话所在的那一个。 */
async function planSetup(options = {}) {
  const base = tempDir('round-loop-plan-view-');
  const root = path.join(base.dir, 'ws');
  const otherRoot = path.join(base.dir, 'other');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(otherRoot, { recursive: true });
  const configDir = path.join(base.dir, 'config');
  const sessions = new Map([
    ['s-a', { id: 's-a', header: { cwd: root } }],
    ['s-other', { id: 's-other', header: { cwd: otherRoot } }],
  ]);
  const host = fakeHost({
    workspaces: [
      { id: 'ws-a', title: '工作区 A', path: root },
      { id: 'ws-other', title: '工作区 B', path: otherRoot },
    ],
    sessions,
    ...options,
  });
  const dispose = apply(host.ctx, { dir: configDir, intervalMs: 5000 });
  return {
    base,
    root,
    otherRoot,
    configDir,
    host,
    route: host.routes[0],
    docs: fs.mkdirSync(path.join(base.dir, 'docs'), { recursive: true }),
    close() {
      dispose();
      base.cleanup();
    },
  };
}

test('/plan：工作区跟着当前对话走；没有 plan.md 就是空状态，解析不出工作区又是另一种', async () => {
  const context = await planSetup();
  try {
    const a = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(a.status, 200);
    assert.equal(a.body.ok, true);
    assert.equal(a.body.root, normalizePath(context.root));
    assert.equal(a.body.rootFrom, 'session');
    assert.equal(a.body.workspaceName, '工作区 A');
    assert.equal(a.body.plan.state, 'empty', '没有 plan.md 是空状态，不是「读不了」');
    assert.equal(a.body.plan.exists, false);
    assert.equal(a.body.plan.path, planPaths(context.root).plan);
    assert.equal(a.body.plan.snapshot, null);
    assert.match(a.body.plan.message, /还不存在/);

    const other = await request(context.route, '/round-loop/api/plan?sessionId=s-other');
    assert.equal(other.body.root, normalizePath(context.otherRoot));
    assert.equal(other.body.workspaceName, '工作区 B');
    assert.equal(other.body.plan.state, 'empty', '另一个工作区没有跟着显示 A 的计划');

    const none = await request(context.route, '/round-loop/api/plan');
    assert.equal(none.body.rootFrom, 'none');
    assert.equal(none.body.plan.state, 'none');
    assert.match(none.body.plan.message, /还没有解析出工作区/);
  } finally {
    context.close();
  }
});

test('/action load-plan：把通过的文档原样放进 round-loop/plan.md，源文件字节与 mtime 都不动', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const source = makeDoc(docs, 'source.md', { state: 'ready', round: 0, items: ['- [ ] 一', '- [x] 二'] });
    const before = fs.readFileSync(source);
    const mtime = fs.statSync(source).mtimeMs;
    const plan = planPaths(context.root);

    const loaded = await request(context.route, '/round-loop/api/action', {
      action: 'load-plan',
      doc: source,
      sessionId: 's-a',
    });
    assert.equal(loaded.body.ok, true, loaded.body.message);
    assert.equal(loaded.body.target, plan.plan);
    assert.equal(loaded.body.written, true);
    assert.equal(loaded.body.registered, true);
    assert.equal(fs.readFileSync(plan.plan, 'utf8'), before.toString('utf8'), '内容原样搬进计划位');
    assert.equal(fs.readFileSync(source).equals(before), true, '源文件字节不变');
    assert.equal(fs.statSync(source).mtimeMs, mtime, '源文件 mtime 不变');
    assert.equal(loadConfig(context.configDir, plan.plan).exists, true, '加载后自动登记，设置按固定路径沿用');

    const view = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(view.body.plan.state, 'loaded');
    assert.equal(view.body.plan.snapshot.state, 'ready');
    assert.equal(view.body.plan.snapshot.done, 1);
    assert.equal(view.body.plan.snapshot.total, 2);
    assert.equal(view.body.plan.snapshot.round, 1);
    assert.equal(view.body.plan.source, source, '来源记在 plan.json 里');
  } finally {
    context.close();
  }
});

test('/action load-plan：源就是计划本身时只校验不写；读不了的文档一个字节都不搬', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const plan = planPaths(context.root);
    const source = makeDoc(docs, 'first.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    const first = await request(context.route, '/round-loop/api/action', { action: 'load-plan', doc: source, sessionId: 's-a' });
    assert.equal(first.body.ok, true, first.body.message);
    const written = fs.readFileSync(plan.plan, 'utf8');

    // 再加载一次「计划自己」：只是确认，不写盘、不归档。
    const again = await request(context.route, '/round-loop/api/action', {
      action: 'load-plan',
      doc: plan.plan,
      sessionId: 's-a',
    });
    assert.equal(again.body.ok, true, again.body.message);
    assert.equal(again.body.alreadyLoaded, true);
    assert.equal(again.body.written, false);
    assert.equal(again.body.archived, '');
    assert.equal(fs.readFileSync(plan.plan, 'utf8'), written);

    // 坏文档：拒绝，计划原样。
    const bad = writeDoc(docs, 'bad.md', ['# 什么也不是', '', '- 一行正文', ''].join('\n'));
    const refused = await request(context.route, '/round-loop/api/action', {
      action: 'load-plan',
      doc: bad,
      sessionId: 's-a',
    });
    assert.equal(refused.body.ok, false);
    assert.equal(refused.body.reason, 'invalid');
    assert.ok(Array.isArray(refused.body.check.problems));
    assert.equal(fs.readFileSync(plan.plan, 'utf8'), written, '计划没被换成坏文档');
  } finally {
    context.close();
  }
});

test('/plan：plan.md 坏了是「读不了」，给出原因与最近一份备份；换一份时旧的先归档', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const plan = planPaths(context.root);
    const first = makeDoc(docs, 'first.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    await request(context.route, '/round-loop/api/action', { action: 'load-plan', doc: first, sessionId: 's-a' });

    const broken = [stateBlock(), '', '## 目标', '', '- 是一份坏文档。', '', '## 轮次记录', '', '- 2026-11-26 夹具', ''].join('\n');
    fs.writeFileSync(plan.plan, broken, 'utf8');
    const unreadable = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(unreadable.body.plan.state, 'unreadable');
    assert.equal(unreadable.body.plan.readable, false);
    assert.match(unreadable.body.plan.message, /这份计划读不了/);
    assert.match(unreadable.body.plan.message, /缺少小节 ## 清单/);
    assert.match(unreadable.body.plan.message, /还没有备份可回滚/, '第一次坏掉时还没有可回滚的备份');
    assert.equal(unreadable.body.plan.snapshot, null, '读不了就没有轮次快照');

    const second = makeDoc(docs, 'second.md', { state: 'ready', round: 0, items: ['- [ ] 第二份'] });
    const replaced = await request(context.route, '/round-loop/api/action', {
      action: 'load-plan',
      doc: second,
      sessionId: 's-a',
    });
    assert.equal(replaced.body.ok, true, replaced.body.message);
    assert.notEqual(replaced.body.archived, '', '旧的一份先归档');
    assert.equal(fs.readFileSync(replaced.body.archived, 'utf8'), broken, '旧计划原样进 archive/');
    assert.match(fs.readFileSync(plan.plan, 'utf8'), /第二份/);

    // 再坏一次：这次「读不了」里要能指着最近一份备份。
    fs.writeFileSync(plan.plan, broken, 'utf8');
    const withBackup = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(withBackup.body.plan.state, 'unreadable');
    assert.ok(withBackup.body.plan.backup, '要报出最近一份备份的路径');
    assert.ok(String(withBackup.body.plan.message).includes(withBackup.body.plan.backup), '原因里要带着备份路径');
  } finally {
    context.close();
  }
});

test('/plan/events：先推一帧当前计划，响应不提前结束', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const source = makeDoc(docs, 'live.md', { state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一', '- [x] 二'] });
    await request(context.route, '/round-loop/api/action', { action: 'load-plan', doc: source, sessionId: 's-a' });

    const req = fakeReq({ url: '/round-loop/api/plan/events?sessionId=s-a' });
    const res = fakeRes();
    context.route.handler(req, res);
    assert.equal(await waitFor(() => res.chunks.length >= 2), true);
    assert.match(res.headers['content-type'], /text\/event-stream/);
    assert.match(res.body(), /retry: 3000/);

    const frame = res
      .body()
      .split('\n\n')
      .map((chunk) => chunk.replace(/^data: /, '').trim())
      .filter((chunk) => chunk.startsWith('{'))
      .map((chunk) => JSON.parse(chunk))[0];
    assert.equal(frame.ok, true);
    assert.equal(frame.workspaceName, '工作区 A');
    assert.equal(frame.plan.state, 'loaded');
    assert.equal(frame.plan.snapshot.state, 'blocked');
    assert.equal(frame.plan.snapshot.reasonText, '人叫停');
    assert.equal(res.ended, false, 'SSE 不许提前 end');
    req.emit('close');
  } finally {
    context.close();
  }
});

test('/dialog：宿主没有原生对话框时回「不可用」，面板据此禁用「浏览…」', async () => {
  const context = await planSetup();
  try {
    const info = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(info.body.dialogAvailable, false, '非 Electron 宿主没有原生对话框');

    const result = await request(context.route, '/round-loop/api/dialog', {});
    assert.equal(result.done, true);
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, false);
    assert.equal(result.body.available, false);
    assert.match(result.body.error, /手填绝对路径/);
  } finally {
    context.close();
  }
});

test('/dialog：有原生对话框时只列 .md，返回选中的绝对路径；取消就回空路径', async () => {
  const calls = [];
  const picked = ['F:/docs/picked.md'];
  const dialog = {
    async showOpenDialog(options) {
      calls.push(options);
      if (picked.length === 0) return { canceled: true, filePaths: [] };
      return { canceled: false, filePaths: [picked.pop()] };
    },
  };
  const context = await planSetup({ dialog });
  try {
    const info = await request(context.route, '/round-loop/api/plan?sessionId=s-a');
    assert.equal(info.body.dialogAvailable, true);

    const chosen = await request(context.route, '/round-loop/api/dialog', {});
    assert.equal(chosen.body.ok, true);
    assert.equal(chosen.body.canceled, false);
    assert.equal(chosen.body.path, 'F:/docs/picked.md');
    assert.deepEqual(calls[0].properties, ['openFile']);
    assert.deepEqual(calls[0].filters, [{ name: 'Markdown', extensions: ['md'] }], '只列 .md');

    const canceled = await request(context.route, '/round-loop/api/dialog', {});
    assert.equal(canceled.body.ok, true);
    assert.equal(canceled.body.canceled, true);
    assert.equal(canceled.body.path, '', '取消不返回路径，也不报错');
  } finally {
    context.close();
  }
});

test('/action save：一条请求同时写任务指令与会话设置，plan.md 一个字节都不动', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const source = makeDoc(docs, 'save.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    const plan = planPaths(context.root);
    await request(context.route, '/round-loop/api/action', { action: 'load-plan', doc: source, sessionId: 's-a' });
    const before = fs.readFileSync(plan.plan);

    const saved = await request(context.route, '/round-loop/api/action', {
      action: 'save',
      doc: plan.plan,
      config: { open: '推进 {{doc}}', close: '收尾 {{doc}}', granularity: '一次一项', gate: 'exit 0', maxRounds: 9 },
      session: { preset: 'fast', provider: '', model: '', effort: '' },
    });
    assert.equal(saved.body.ok, true, saved.body.text);
    assert.match(saved.body.text, /会话设置已保存/);
    assert.match(saved.body.text, /任务指令已保存/);
    assert.equal(saved.body.config.open, '推进 {{doc}}');
    assert.equal(saved.body.config.maxRounds, 9);
    assert.equal(saved.body.config.preset, 'fast');
    assert.equal(saved.body.config.settingsFrom, 'plan');
    assert.equal(fs.readFileSync(plan.plan).equals(before), true, '设置不许写进 plan.md');
  } finally {
    context.close();
  }
});

test('/action load-plan：当前计划正在跑时拒绝换计划，plan.md 一个字节都不动', async () => {
  const context = await planSetup();
  try {
    const docs = path.join(context.base.dir, 'docs');
    fs.mkdirSync(docs, { recursive: true });
    const plan = planPaths(context.root);
    const first = makeDoc(docs, 'first.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    await request(context.route, '/round-loop/api/action', { action: 'load-plan', doc: first, sessionId: 's-a' });
    stampState(plan.plan, (model) => {
      model.state = 'running';
      model.round = 1;
      model.session = 'session-live';
    });
    const before = fs.readFileSync(plan.plan);

    const second = makeDoc(docs, 'second.md', { state: 'ready', round: 0, items: ['- [ ] 二'] });
    const refused = await request(context.route, '/round-loop/api/action', {
      action: 'load-plan',
      doc: second,
      sessionId: 's-a',
    });
    assert.equal(refused.body.ok, false);
    assert.equal(refused.body.refused, true);
    assert.equal(refused.body.reason, 'plan-busy');
    assert.match(refused.body.message, /先 stop/);
    assert.equal(fs.readFileSync(plan.plan).equals(before), true, '正在跑的计划没被挪走');
    assert.deepEqual(fs.readdirSync(plan.archive), [], '没有归档出新的备份');
  } finally {
    context.close();
  }
});

// ---------- 全局工作时间表（任务 5.1） ----------

const ALL_DAY_SCHEDULE = Object.freeze({
  enabled: true,
  workday: ['00:00-24:00'],
  weekend: ['00:00-24:00'],
  holiday: ['00:00-24:00'],
  holidayDates: ['2027-01-01'],
});

test('/settings：工作时间表原样返回并给一份摘要；doc 为空也能取', async () => {
  const context = await setup();
  try {
    const empty = await request(context.route, '/round-loop/api/settings');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.schedule, null);
    assert.equal(empty.body.scheduleView.configured, false);
    assert.equal(empty.body.scheduleView.open, true);

    const saved = await request(context.route, '/round-loop/api/action', {
      action: 'save-schedule',
      schedule: ALL_DAY_SCHEDULE,
    });
    assert.equal(saved.body.ok, true);

    const loaded = await request(context.route, '/round-loop/api/settings');
    assert.equal(loaded.body.ok, true);
    assert.deepEqual(loaded.body.schedule, ALL_DAY_SCHEDULE, '原样交给面板编辑');
    assert.equal(loaded.body.scheduleView.configured, true);
    assert.equal(loaded.body.scheduleView.open, true);
    assert.equal(loaded.body.scheduleView.allDay, true);
  } finally {
    context.close();
  }
});

test('/action save-schedule：空 doc 保存成功，plan.md 与计划配置一个字节不变', async () => {
  const context = await setup();
  try {
    const docBefore = fs.readFileSync(context.docPath);
    const configFile = configFileFor(context.docPath, { dir: context.workspace.configDir });
    const configBefore = fs.existsSync(configFile) ? fs.readFileSync(configFile) : null;

    const saved = await request(context.route, '/round-loop/api/action', {
      action: 'save-schedule',
      schedule: { ...ALL_DAY_SCHEDULE, weekend: [], holiday: [] },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.match(saved.body.text, /工作时间表已保存/);
    assert.equal(saved.body.scheduleView.configured, true);
    assert.equal(fs.readFileSync(context.docPath).equals(docBefore), true, 'plan.md 字节不变');
    if (configBefore) assert.equal(fs.readFileSync(configFile).equals(configBefore), true, '计划配置不变');

    const stored = readSettings({ dir: context.workspace.configDir }).settings.schedule;
    assert.deepEqual(stored.weekend, []);
    assert.deepEqual(stored.workday, ['00:00-24:00']);
  } finally {
    context.close();
  }
});

test('/action save-schedule：坏窗口拒绝整次保存，指出第几行，settings.json 不变', async () => {
  const context = await setup();
  try {
    await request(context.route, '/round-loop/api/action', { action: 'save-schedule', schedule: ALL_DAY_SCHEDULE });
    const file = settingsFileFor({ dir: context.workspace.configDir });
    const before = fs.readFileSync(file, 'utf8');

    const refused = await request(context.route, '/round-loop/api/action', {
      action: 'save-schedule',
      schedule: { ...ALL_DAY_SCHEDULE, workday: ['00:00-24:00', '12:00-25:00'] },
    });
    assert.equal(refused.status, 200);
    assert.equal(refused.body.ok, false);
    assert.match(refused.body.error, /工作日第 2 行/);
    assert.deepEqual(refused.body.errors.map((entry) => entry.line), [2]);
    assert.equal(fs.readFileSync(file, 'utf8'), before, '被拒绝时文件不许动');
  } finally {
    context.close();
  }
});

test('保存会话模板不动工作时间表', async () => {
  const context = await setup();
  try {
    await request(context.route, '/round-loop/api/action', { action: 'save-schedule', schedule: ALL_DAY_SCHEDULE });
    const template = await request(context.route, '/round-loop/api/action', {
      action: 'save-template',
      name: '常用',
      session: { preset: 'fast', provider: '', model: '', effort: '' },
    });
    assert.equal(template.body.ok, true);
    assert.deepEqual(readSettings({ dir: context.workspace.configDir }).settings.schedule, ALL_DAY_SCHEDULE);
  } finally {
    context.close();
  }
});

