// 探针验收（任务 2.1 / 2.2 / 3.1 / 3.2）：只在 worked 之后跑、退出码三档、限频与缓存、坏条件与超时。
//
// 这里真起子进程（不注入假探针）：命令由 node -e 现造，跑一次就往工作区根上的计数文件写一个 x，
// 于是「起了几次进程」是盘上的事实，不是猜的。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { inspect, makeDoc, makeRunner, saveConfig, stampState, tempDir } from './runner-helpers.mjs';

const NODE = `"${process.execPath}"`;
const TEMPLATES = { open: '推进 {{doc}}', close: '收尾 {{doc}}', settleSeconds: 0 };

/** 一条记账脚本：每次执行先往 cwd 下的 wait-count.txt 写一个 x，再按给定退出码退出。 */
function counted(code) {
  const script = `const fs=require('fs');fs.appendFileSync('wait-count.txt','x');process.exit(${code});`;
  return `${NODE} -e "${script}"`;
}

/** 一条会说话再退出的脚本：给「带最后几行输出」用。 */
function noisy(code, text) {
  const script = `console.error('${text}');process.exit(${code});`;
  return `${NODE} -e "${script}"`;
}

/** 可推进的时钟：now()/clock() 配套喂给 runner，时间就是测试自己说了算。 */
function makeClock(start = Date.parse('2026-11-27T12:00:00Z')) {
  let current = start;
  return {
    now: () => current,
    clock: () => new Date(current),
    advance(ms) {
      current += ms;
    },
  };
}

function setup(options = {}) {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', {
    state: 'ready',
    round: 1,
    items: options.items ?? ['- [x] 一', '- [ ] 二'],
  });
  const clock = makeClock();
  saveConfig(workspace.configDir, docPath, { ...TEMPLATES, ...(options.config ?? {}) });
  const built = makeRunner({ configDir: workspace.configDir, now: clock.now, clock: clock.clock });
  return { workspace, docPath, clock, runner: built.runner, calls: built.calls };
}

/** 把这一轮写成 worked，并在状态块里声明 wait。 */
function arm(docPath, command, extra = {}) {
  stampState(docPath, (model) => {
    model.state = 'worked';
    model.session = 'session-1';
    model.extras = { ...model.extras, wait: command };
    Object.assign(model, extra);
  });
}

/** 记账文件里 x 的个数 = 真起了几次进程。 */
function spawns(workspace) {
  const file = path.join(workspace.dir, 'wait-count.txt');
  try {
    return fs.readFileSync(file, 'utf8').split('x').length - 1;
  } catch {
    return 0;
  }
}

function recordLines(doc) {
  const section = doc.sections['轮次记录'];
  if (!section?.present) return [];
  const lines = [];
  for (let index = section.startIndex; index < section.endIndex; index += 1) {
    if (doc.lines[index].text.trim().startsWith('- ')) lines.push(doc.lines[index].text.trim());
  }
  return lines;
}

// ---------- 退出码三档 ----------

test('退出 0：条件满足 → 面板变「已满足」，安静之后才发收尾句', async () => {
  const ctx = setup();
  try {
    arm(ctx.docPath, counted(0));
    const before = ctx.runner.snapshot(ctx.docPath);
    assert.equal(before.wait.configured, true, '状态块里有 wait，面板就要有这块');
    assert.equal(before.wait.state, 'waiting', '还没探过：先算「还在等」');
    assert.equal(before.wait.lastCode, null);
    assert.equal(before.wait.command, counted(0));

    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'closing', JSON.stringify(result));
    assert.equal(spawns(ctx.workspace), 1);

    const after = ctx.runner.snapshot(ctx.docPath);
    assert.equal(after.wait.state, 'satisfied');
    assert.equal(after.wait.ok, true);
    assert.equal(after.wait.lastCode, 0);
    assert.ok(ctx.calls.prompt.some((call) => String(call.content[0].text).includes('收尾')), '满足后才发收尾句');
  } finally {
    ctx.workspace.cleanup();
  }
});

test('退出 1：还没满足 → 继续等，不发收尾句，文档一个字节都不改', async () => {
  const ctx = setup();
  try {
    arm(ctx.docPath, counted(1));
    const before = fs.readFileSync(ctx.docPath, 'utf8');

    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));

    const after = fs.readFileSync(ctx.docPath, 'utf8');
    assert.equal(after, before, '条件没满足时 MUST NOT 改状态、MUST NOT 写盘');
    assert.equal(ctx.runner.snapshot(ctx.docPath).state, 'worked');
    assert.equal(ctx.runner.snapshot(ctx.docPath).wait.state, 'waiting');
    assert.equal(ctx.runner.snapshot(ctx.docPath).wait.lastCode, 1);
    assert.equal(ctx.calls.prompt.length, 0, '不许发收尾句');
  } finally {
    ctx.workspace.cleanup();
  }
});

test('退出 127：条件坏了 → blocked(wait-broken)，轮次记录带退出码与最后几行输出', async () => {
  const ctx = setup();
  try {
    arm(ctx.docPath, noisy(127, 'boom: 没有这个工具'));
    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));

    const doc = inspect(ctx.docPath);
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.block.reason, 'wait-broken');
    const last = recordLines(doc.doc).at(-1);
    assert.match(last, /卡住（外部等待条件坏了）/);
    assert.match(last, /退出码 127/);
    assert.match(last, /boom: 没有这个工具/);

    const snap = ctx.runner.snapshot(ctx.docPath);
    assert.equal(snap.wait.state, 'broken');
    assert.equal(snap.wait.lastCode, 127);
    assert.ok(snap.wait.lastLines.some((line) => line.includes('boom')), '面板要看得到最后几行输出');
    assert.equal(ctx.calls.prompt.length, 0);
  } finally {
    ctx.workspace.cleanup();
  }
});

test('单次超时：杀掉进程树，算条件坏了（wait-broken），不是「还在等」', async () => {
  const ctx = setup({ config: { waitCommandTimeoutMs: 250 } });
  try {
    arm(ctx.docPath, `${NODE} -e "setTimeout(()=>{}, 10000)"`);
    const started = Date.now();
    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.ok(Date.now() - started < 9000, '超时后要收手，不许挂在那条命令上');

    const doc = inspect(ctx.docPath);
    assert.equal(doc.block.reason, 'wait-broken');
    assert.match(recordLines(doc.doc).at(-1), /超时被杀/);
    const snap = ctx.runner.snapshot(ctx.docPath);
    assert.equal(snap.wait.timedOut, true);
    assert.equal(snap.wait.state, 'broken');
  } finally {
    ctx.workspace.cleanup();
  }
});

// ---------- 限频与缓存（任务 2.2） ----------

test('限频：一拍只起一次进程；同一拍的 snapshot 不起进程；到 30 秒才跑第二次', async () => {
  const ctx = setup();
  try {
    arm(ctx.docPath, counted(1));
    await ctx.runner.tickOne(ctx.docPath);
    assert.equal(spawns(ctx.workspace), 1, '第一拍跑一次');

    await ctx.runner.tickOne(ctx.docPath);
    assert.equal(spawns(ctx.workspace), 1, '同一时刻的下一拍不许再起进程');

    ctx.runner.snapshot(ctx.docPath);
    ctx.runner.snapshot(ctx.docPath);
    assert.equal(spawns(ctx.workspace), 1, 'snapshot 只读缓存，不重复起进程');

    ctx.clock.advance(29_000);
    await ctx.runner.tickOne(ctx.docPath);
    assert.equal(spawns(ctx.workspace), 1, '没到 waitEverySeconds 不跑');

    ctx.clock.advance(1_000);
    await ctx.runner.tickOne(ctx.docPath);
    assert.equal(spawns(ctx.workspace), 2, '到 30 秒才跑第二次');
  } finally {
    ctx.workspace.cleanup();
  }
});

test('running 期间不跑命令：状态块里有 wait 也只等它写成 worked', async () => {
  const ctx = setup();
  try {
    stampState(ctx.docPath, (model) => {
      model.state = 'running';
      model.session = 'session-1';
      model.extras = { ...model.extras, wait: counted(1) };
    });
    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(spawns(ctx.workspace), 0, 'running 期间 MUST NOT 跑这条命令');
  } finally {
    ctx.workspace.cleanup();
  }
});

// ---------- 等太久 ----------

test('等超过 waitTimeoutMinutes：写 blocked(wait-timeout)，下一拍不重复写', async () => {
  const ctx = setup({ config: { waitTimeoutMinutes: 5 } });
  try {
    arm(ctx.docPath, counted(1));
    assert.equal((await ctx.runner.tickOne(ctx.docPath)).action, 'wait');

    ctx.clock.advance(5 * 60_000);
    const result = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));

    const doc = inspect(ctx.docPath);
    assert.equal(doc.block.state, 'blocked');
    assert.equal(doc.block.reason, 'wait-timeout');
    assert.match(recordLines(doc.doc).at(-1), /卡住（等外部事件超时）/);
    const records = recordLines(doc.doc).length;
    const updated = doc.block.updated;

    // 第二拍：已经 blocked，一个字节都不再刷（不重复写轮次记录、不刷 updated）。
    const again = await ctx.runner.tickOne(ctx.docPath);
    assert.equal(again.action, 'noop', JSON.stringify(again));
    const still = inspect(ctx.docPath);
    assert.equal(still.block.state, 'blocked');
    assert.equal(still.block.reason, 'wait-timeout');
    assert.equal(recordLines(still.doc).length, records, '不重复写');
    assert.equal(still.block.updated, updated);
  } finally {
    ctx.workspace.cleanup();
  }
});

// ---------- check 不认识它 ----------

test('check 忽略 wait：一条命令也能通过格式校验（它不是枚举字段）', async () => {
  const ctx = setup();
  try {
    stampState(ctx.docPath, (model) => {
      model.extras = { ...model.extras, wait: '随便一句话，甚至不是命令' };
    });
    const doc = parseDocument(fs.readFileSync(ctx.docPath, 'utf8'));
    assert.equal(doc.block.extras.wait, '随便一句话，甚至不是命令');
    const checked = checkDocument(doc);
    assert.equal(checked.exitCode, 0, JSON.stringify(checked.problems));
  } finally {
    ctx.workspace.cleanup();
  }
});

test('历史归档不算这一轮：ROUND_STARTED_MS / ROUND_DOC 交给探针，早于开轮的标记不判满足', async () => {
  const workspace = tempDir();
  try {
    const startedAt = Date.now() - 5 * 60_000; // 本轮 5 分钟前开始
    const archiveDir = path.join(workspace.dir, 'archive', 'pipeline');
    fs.mkdirSync(archiveDir, { recursive: true });
    const historical = new Date(startedAt - 60 * 60_000); // 上一次留下的归档：一小时前
    fs.utimesSync(archiveDir, historical, historical);

    // 探针：归档目录存在、且 mtime 晚于本轮开始才算满足；顺手把两个环境变量记下来。
    const probeFile = path.join(workspace.dir, 'tools', 'wait-changes.mjs');
    fs.mkdirSync(path.dirname(probeFile), { recursive: true });
    fs.writeFileSync(
      probeFile,
      [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "fs.writeFileSync('probe-env.txt', String(process.env.ROUND_STARTED_MS || '') + '\\n' + String(process.env.ROUND_DOC || '') + '\\n');",
        "const started = Number(process.env.ROUND_STARTED_MS || 0);",
        "let ok = false;",
        "try { ok = fs.statSync(path.resolve('archive/pipeline')).mtimeMs > started; } catch {}",
        'process.exit(ok ? 0 : 1);',
      ].join('\n'),
      'utf8',
    );

    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 1,
      items: ['- [x] 一', '- [ ] 二'],
    });
    saveConfig(workspace.configDir, docPath, { ...TEMPLATES, waitTimeoutMinutes: 60 });
    // 时钟停在「本轮开始」那一刻，探针的 30 秒限频由测试自己推进。
    const clock = makeClock(startedAt);
    const runner = makeRunner({ configDir: workspace.configDir, now: clock.now, clock: clock.clock }).runner;

    arm(docPath, 'node tools/wait-changes.mjs');
    stampState(docPath, (model) => {
      model.extras = { ...model.extras, activeSince: new Date(startedAt).toISOString() };
    });

    const first = await runner.tickOne(docPath);
    assert.equal(first.action, 'wait', JSON.stringify(first));
    const snap1 = runner.snapshot(docPath);
    assert.equal(snap1.wait.state, 'waiting');
    assert.equal(snap1.wait.lastCode, 1, '早于 ROUND_STARTED_MS 的归档不许让条件成立');

    // 两个环境变量真的送到子进程里了。
    const envLines = fs.readFileSync(path.join(workspace.dir, 'probe-env.txt'), 'utf8').split('\n');
    assert.equal(envLines[0], String(startedAt), 'ROUND_STARTED_MS 取自状态块 extras.activeSince');
    assert.equal(envLines[1], path.resolve(docPath), 'ROUND_DOC 是任务文档绝对路径');

    // 本轮开始之后归档才出现（mtime 更新到现在）→ 条件成立。
    const fresh = new Date();
    fs.utimesSync(archiveDir, fresh, fresh);
    clock.advance(30_000);
    const second = await runner.tickOne(docPath);
    assert.equal(second.action, 'closing', JSON.stringify(second));
    assert.equal(runner.snapshot(docPath).wait.lastCode, 0, '本轮开始之后的归档才算完成');
  } finally {
    workspace.cleanup();
  }
});

