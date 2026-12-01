// 工作时间冒烟（真时钟 + 真 ticker + 真路由 + 假 Host）：
//   node test/manual/work-schedule-smoke.mjs
//
// 桌面面板点一遍是人的事；这里把同一份判定链在活的 Host 半身上跑一遍，留下文字记录：
//   ① 窗口外保存后：状态仍是 ready、不建会话、面板主按钮位显示「窗口外：… 自动开跑」；
//   ② 窗口到点：ticker 自己开一轮（不需要人点）；
//   ③ 窗口结束时正在跑：状态、会话都不动；收尾后停在 ready，窗口外不再开；
//   ④ blocked 不因窗口开始自动恢复。
//
// 所有会话来自假 sessionController：不会真的建出 DSH 会话。

import fs from 'node:fs';
import path from 'node:path';

import { apply } from '../../lib/index.js';
import { parseDocument, blockRange } from '../../lib/core/doc.mjs';
import { readSettings, settingsFileFor, writeSchedule } from '../../lib/config-store.mjs';
import { fakeHost, fakeReq, fakeRes, inspect, makeDoc, saveConfig, stampState, tempDir } from '../runner-helpers.mjs';
import { renderPanel, textOf } from '../panel-harness.mjs';

// 面板半身：浏览器里由模块表加载，这里直接 import 一次，纯函数与组件都挂到 globalThis。
await import('../../lib/client.js');

const line = (label, value) => console.log(`${label}: ${value}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hhmm = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const blockText = (docPath) => {
  const text = fs.readFileSync(docPath, 'utf8');
  const doc = parseDocument(text);
  const range = blockRange(doc);
  return text.slice(range.start, range.end).trim();
};

async function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  for (;;) {
    if (await predicate()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await sleep(100);
  }
}

async function request(route, url, body) {
  const req = fakeReq({ url, method: body === undefined ? 'GET' : 'POST', body });
  const res = fakeRes();
  route.handler(req, res);
  await waitFor(() => res.ended, 5000);
  return res.ended ? res.json() : { ok: false, error: 'timeout' };
}

/** 三类日都给同一组窗口：冒烟不依赖今天是周几。 */
function table(windows) {
  return { enabled: true, workday: windows, weekend: windows, holiday: windows, holidayDates: [] };
}

/** 一整天的窗口：任何时刻都在里面，用来做「窗口内」的对照。 */
const WHOLE_DAY = ['00:00-24:00'];

/** 一个离现在很远、10 分钟长的窗口：确保此刻在窗口外。 */
function outsideWindow(now) {
  return now.getHours() < 12 ? ['18:00-18:10'] : ['01:00-01:10'];
}

/** 下一个整分钟（窗口边界都在整分钟上）。 */
function nextMinute(now) {
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000 + 60_000);
}

/** 现在到「下一个整分钟」结束：用来等窗口结束。 */
function endingSoon(now) {
  const start = new Date(now.getTime() - 10 * 60_000);
  const end = nextMinute(now);
  if (start.getDate() !== now.getDate() || end.getDate() !== now.getDate()) return null;
  return { windows: [`${hhmm(start)}-${hhmm(end)}`], endAt: end };
}

/** 下一个整分钟开始、持续 30 分钟：用来等「窗口到点」。 */
function startingSoon(now) {
  const start = nextMinute(now);
  const end = new Date(start.getTime() + 30 * 60_000);
  if (start.getDate() !== now.getDate() || end.getDate() !== now.getDate()) return null;
  return { windows: [`${hhmm(start)}-${hhmm(end)}`], startAt: start };
}

const failures = [];
function check(label, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${JSON.stringify(actual)}${ok ? '' : `（应为 ${JSON.stringify(expected)}）`}`);
  if (!ok) failures.push(label);
  return ok;
}

const workspace = tempDir('round-loop-smoke-');
const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一', '- [ ] 二'] });
saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '把结果写回 {{doc}}', settleSeconds: 0 });
// 先落时间表再挂 ticker：不然第一拍就是「没有时间表 = 不限制」，会先把这一轮开出去。
const outside = outsideWindow(new Date());
writeSchedule(table(outside), { dir: workspace.configDir });
const host = fakeHost({ workspaces: [{ id: 'ws-test', title: 'smoke', path: workspace.dir }] });
const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 100 });
const route = host.routes[0];
const snapshot = async () => (await request(route, `/round-loop/api/state?doc=${encodeURIComponent(docPath)}`));
const saveSchedule = async (schedule) => request(route, '/round-loop/api/action', { action: 'save-schedule', schedule });

/** 用真快照跑一遍面板渲染：主按钮位与工作时间摘要都在这里。 */
function panelOf(state, settings = null) {
  const client = globalThis.__ROUND_LOOP_CLIENT__;
  const payload = {
    ok: true,
    root: workspace.dir,
    rootFrom: 'smoke',
    workspaceName: 'smoke',
    dialogAvailable: false,
    plan: {
      state: 'loaded',
      path: docPath,
      dir: path.dirname(docPath),
      archive: path.join(path.dirname(docPath), 'archive'),
      exists: true,
      readable: true,
      reason: '',
      message: '',
      backup: '',
      source: '',
      formattedAt: '',
      snapshot: state,
      config: state.config ?? {},
    },
  };
  const rendered = renderPanel(client, { snapshot: payload, ...(settings ? { dialog: 'schedule', settingsView: settings } : {}) });
  const main = rendered.buttons
    .map((entry) => textOf(entry.children).trim())
    .filter((text) => ['开始', '下一轮停止', '强制停止', '重跑这一轮'].includes(text));
  return { text: rendered.text, main };
}

try {
  await sleep(400);
  const now = new Date();
  console.log('=== 工作时间冒烟（真时钟）===');
  line('现在', now.toString());
  line('计划', docPath);
  line('配置文件', settingsFileFor({ dir: workspace.configDir }));

  // ---------- ① 窗口外：不开轮，主按钮位换文案 ----------
  console.log('\n--- ① 窗口外保存后 ---');
  line('窗口', JSON.stringify(outside));
  const savedOutside = await saveSchedule(table(outside));
  check('面板保存时间表成功', savedOutside.ok, true);
  await sleep(800);
  let state = await snapshot();
  check('状态仍是 ready', state.state, 'ready');
  check('窗口内', state.window.open, false);
  check('没有建会话', host.calls.create.length, 0);
  line('下一个边界', JSON.stringify(state.window.nextBoundary));
  line('状态块', blockText(docPath).replace(/\n/g, ' | '));
  const settings = await request(route, '/round-loop/api/settings');
  const outsidePanel = panelOf(state, settings);
  const outsideLine = (outsidePanel.text.match(/窗口外：[^，。]*自动开跑/) ?? [''])[0];
  line('面板主按钮位', outsideLine);
  line('面板主按钮', JSON.stringify(outsidePanel.main));
  check('主按钮位有「窗口外：… 自动开跑」', Boolean(outsideLine), true);
  check('面板没有可点的「开始」', outsidePanel.main.length, 0);
  const summary = (outsidePanel.text.match(/今天算[^；]*；下一个边界：[^。]*/) ?? [''])[0];
  line('工作时间摘要', summary);

  // ---------- ② 窗口到点：ticker 自己开一轮 ----------
  console.log('\n--- ② 窗口到点自动开一轮 ---');
  const soon = startingSoon(new Date());
  if (!soon) {
    console.log('SKIP 离零点太近，跳过一次到点测试');
  } else {
    line('窗口', JSON.stringify(soon.windows));
    check('保存时间表成功', (await saveSchedule(table(soon.windows))).ok, true);
    await sleep(400);
    check('到点前仍然是 ready', (await snapshot()).state, 'ready');
    check('到点前没有建会话', host.calls.create.length, 0);
    const opened = await waitFor(async () => (await snapshot()).state === 'running', 90_000);
    check('窗口到了自己开一轮', opened, true);
    line('窗口开始', soon.startAt.toString());
    line('变成 running 的时间', new Date().toString());
    check('只建了一个会话', host.calls.create.length, 1);
    line('状态块', blockText(docPath).replace(/\n/g, ' | '));
  }

  // ---------- ③ 窗口结束不打断；收尾后停在 ready ----------
  console.log('\n--- ③ 窗口结束时正在跑 ---');
  const ending = endingSoon(new Date());
  if (!ending) {
    console.log('SKIP 离零点太近，跳过窗口结束测试');
  } else {
    line('窗口', JSON.stringify(ending.windows));
    check('保存时间表成功', (await saveSchedule(table(ending.windows))).ok, true);
    const before = await snapshot();
    check('保存后仍在窗口内', before.window.open, true);
    // 等到这个窗口真的结束之后再验「不打断」。
    await sleep(Math.max(0, ending.endAt.getTime() - Date.now()) + 1500);
    const after = await snapshot();
    check('窗口已经结束', after.window.open, false);
    check('状态没被窗口结束改掉', after.state, before.state);
    check('会话没被取消', host.calls.cancel.length, 0);
    check('没有写 stopAfter', Boolean(after.stopAfter), false);
    check('没有写 blocked', Boolean(after.reason), false);

    // 这一轮照常收尾：执行方写 worked，插件发收尾句、判进展、写 ready。
    stampState(docPath, (model) => {
      model.state = 'worked';
      model.session = after.session || 'session-smoke';
      model.extras.active = String(after.round);
      model.extras.activeSince = new Date(Date.now() - 20 * 60_000).toISOString();
    });
    fs.writeFileSync(docPath, fs.readFileSync(docPath, 'utf8').replace('- [ ] 一', '- [x] 一'), 'utf8');
    const judged = await waitFor(async () => (await snapshot()).state === 'ready', 20_000);
    check('收尾后回到 ready', judged, true);
    const ready = await snapshot();
    check('收尾不是停住', Boolean(ready.reason), false);
    line('收尾句', JSON.stringify(host.calls.prompt.at(-1)?.content?.[0]?.text?.slice(0, 60)));
    const createsAfter = host.calls.create.length;
    await sleep(1200);
    check('窗口外不再开下一轮', host.calls.create.length, createsAfter);
    line('状态块', blockText(docPath).replace(/\n/g, ' | '));
  }

  // ---------- ④ blocked 不因窗口开始自动恢复 ----------
  console.log('\n--- ④ 窗口内遇到 blocked ---');
  stampState(docPath, (model) => {
    model.state = 'blocked';
    model.reason = 'human-stop';
    delete model.extras.stopAfter;
  });
  const blockedBefore = await snapshot();
  check('写入 blocked(human-stop)', blockedBefore.reason, 'human-stop');
  check('保存一整天窗口', (await saveSchedule(table(WHOLE_DAY))).ok, true);
  await sleep(800);
  const blockedAfter = await snapshot();
  check('窗口内仍然 blocked', blockedAfter.state, 'blocked');
  check('原因没被改', blockedAfter.reason, 'human-stop');
  const blockedPanel = panelOf(blockedAfter);
  line('面板主按钮', JSON.stringify(blockedPanel.main));
  check('blocked 仍给「重跑这一轮」', blockedPanel.main.join('/'), '重跑这一轮');
  check('blocked 不写「自动开跑」', /自动开跑|窗口已结束/.test(blockedPanel.text), false);
  line('状态块', blockText(docPath).replace(/\n/g, ' | '));
  line('保存后的时间表', JSON.stringify(readSettings({ dir: workspace.configDir }).settings.schedule));

  console.log('\n=== 结论 ===');
  console.log(failures.length === 0 ? 'PASS 全部检查通过' : `FAIL ${failures.join('、')}`);
} finally {
  dispose();
  workspace.cleanup();
}

process.exitCode = failures.length === 0 ? 0 : 1;
