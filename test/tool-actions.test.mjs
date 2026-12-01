// 5.3 验收：stop / resume / tell / peek，含两条拒绝路径。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { apply } from '../lib/index.js';
import { settingsFileFor, writeSchedule } from '../lib/config-store.mjs';
import { fakeHost, inspect, loadConfig, makeDoc, saveConfig, stampState, stateBlock, tempDir, writeDoc } from './runner-helpers.mjs';
import { fileFootprint, readFile } from './helpers.mjs';

async function withTool(run) {
  const workspace = tempDir();
  const host = fakeHost();
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  try {
    await run({ tool: host.toolDefs[0], workspace, host });
  } finally {
    dispose();
    workspace.cleanup();
  }
}

function runningDoc(workspace, { session = 'session-live', round = 2 } = {}) {
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'running', round, items: ['- [ ] 一', '- [ ] 二'] });
  stampState(docPath, (model) => {
    model.state = 'running';
    model.round = round;
    model.owner = 'test-host';
    model.session = session;
  });
  return docPath;
}

test('stop：跑着的时候只排本轮结束后停，不写 blocked、不动会话', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'stop', doc: docPath });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /排上了/);
    const after = inspect(docPath);
    assert.equal(after.state, 'running');
    assert.equal(after.block.extras.stopAfter, '1');
    assert.equal(after.block.session, 'session-live');
  });
});

test('stop 带 force：立刻写 blocked(human-force-stop)，会话与清单都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const before = inspect(docPath);

    const result = await tool.execute({ action: 'stop', doc: docPath, force: true });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /强制停住了/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-force-stop');
    assert.ok(!after.block.session, '会话绑定要清掉');
    assert.equal(after.block.extras.stopAfter, undefined, '不带 force 才排停');
    assert.equal(after.hash, before.hash, '清单一字不改');
  });
});

test('stop：ready 时立刻写 blocked(human-stop)，resume 能接着跑（面板叫重跑这一轮）', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const stopped = await tool.execute({ action: 'stop', doc: docPath });
    assert.match(stopped.text, /已经停住/);
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'human-stop');

    const resumed = await tool.execute({ action: 'resume', doc: docPath });
    assert.match(resumed.text, /重跑了/);
    assert.equal(inspect(docPath).state, 'ready');
    assert.equal(inspect(docPath).block.reason, null);
  });
});

test('resume：只从 blocked 生效；对 running 调要拒绝', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const refused = await tool.execute({ action: 'resume', doc: docPath });
    assert.match(refused.text, /现在就在跑/);
    assert.equal(inspect(docPath).state, 'running');
  });
});

test('tell：session 为空时说清楚，不新开会话顶替', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 3, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'tell', doc: docPath, text: '顺带看一眼 lint' });
    assert.match(result.text, /这一轮已经结束了/);
    assert.equal(host.calls.create.length, 0);
    assert.equal(host.calls.prompt.length, 0);
  });
});

test('tell：有 session 时只发给那个会话', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'tell', doc: docPath, text: '顺带看一眼 lint' });
    assert.match(result.text, /送到了/);
    assert.equal(host.calls.prompt.length, 1);
    assert.equal(host.calls.prompt[0].sessionId, 'session-live');
    assert.equal(host.calls.prompt[0].content[0].text, '顺带看一眼 lint');
  });
});

test('peek：只读，不发任何消息', async () => {
  await withTool(async ({ tool, workspace, host }) => {
    const docPath = runningDoc(workspace);
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const result = await tool.execute({ action: 'peek', doc: docPath });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /清单 0\/2/);
    assert.equal(host.calls.prompt.length, 0);
    assert.equal(host.calls.create.length, 0);
  });
});

test('status：说清第几轮、状态、清单、卡住原因', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 2, items: ['- [ ] 一', '- [ ] 二'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    await tool.execute({ action: 'stop', doc: docPath });
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /第 3 轮/);
    assert.match(result.text, /人叫停/);
    assert.match(result.text, /清单 0\/2/);
    assert.match(result.text, /下一步/);
  });
});

// ---------- format（本次 change 新增） ----------

test('format：Agent 给的清单直接落盘，状态 blocked，返回条数与 check 结果', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有任何勾选项。\n');
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      items: [
        { text: '建 package.json', checked: true },
        { text: '实现 adopt', checked: false },
        { text: '写 README', checked: false },
      ],
    });
    assert.match(result.text, /已洗/);
    assert.match(result.text, /收到清单 3 条，其中 1 条已勾/);
    assert.match(result.text, /check：通过/);
    assert.match(result.text, /状态写成 blocked/);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.total, 3);
    assert.equal(after.done, 1);
  });
});

test('format：dryRun 只预演，文档字节与 mtime 都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文。\n');
    const before = fileFootprint(docPath);
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      dryRun: true,
      items: [{ text: '一', checked: false }],
    });
    assert.match(result.text, /预演/);
    assert.match(result.text, /dryRun：文档字节与 mtime 都没动/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('format：缺清单时返回规则要点，不抛异常、不写盘', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'format', doc: docPath });
    assert.equal(typeof result.text, 'string');
    assert.match(result.text, /需要一份清单/);
    assert.match(result.text, /清单由你给/);
    assert.match(result.text, /勾选要有证据/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

test('format：文档已有清单时，调用方给的被忽略并说清条数', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'blocked',
      round: 1,
      items: ['- [x] 甲', '- [ ] 乙', '- [ ] 丙', '- [ ] 丁', '- [ ] 戊'],
    });
    const original = readFile(docPath);
    const result = await tool.execute({
      action: 'format',
      doc: docPath,
      items: Array.from({ length: 9 }, (_, index) => ({ text: `调用方 ${index + 1}`, checked: false })),
    });
    assert.match(result.text, /调用方给的 9 条被忽略/);
    assert.equal(readFile(docPath), original, '原有清单一个字节都不改');
  });
});

test('format：running 时拒绝，文档与轮次都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = runningDoc(workspace);
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'format', doc: docPath, items: [{ text: '一', checked: false }] });
    assert.match(result.text, /没洗/);
    assert.match(result.text, /状态 running/);
    assert.equal(inspect(docPath).state, 'running');
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

// ---------- check（本次 change 新增） ----------

test('check：逐条返回问题与下一步，调用后字节与 mtime 都不动', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = writeDoc(
      workspace.dir,
      'bad.md',
      [stateBlock({ state: 'ready', round: 1 }), '', '## 目标', '', '- 只有目标，没有清单。', ''].join('\n'),
    );
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'check', doc: docPath });
    assert.match(result.text, /检验 /);
    assert.match(result.text, /没过（退出码 1）/);
    assert.match(result.text, /缺少小节 ## 清单/);
    assert.match(result.text, /下一步：/);
    assert.deepEqual(fileFootprint(docPath), before, 'check 不许写盘、不许动 mtime');
  });
});

test('check：疑似清单行列出来，通过时退出码 0', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'blocked',
      round: 0,
      items: ['- [ ] 一', '- [?] 待定'],
    });
    const before = fileFootprint(docPath);
    const result = await tool.execute({ action: 'check', doc: docPath });
    assert.match(result.text, /通过（退出码 0）/);
    assert.match(result.text, /状态：blocked/);
    assert.match(result.text, /ticker 不会自己继续/);
    assert.match(result.text, /疑似清单：/);
    assert.match(result.text, /活跃清单 0\/1/);
    assert.deepEqual(fileFootprint(docPath), before);
  });
});

// ---------- status 回显配置（本次 change 新增） ----------

test('status：回显两句模板与配置原文', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 2, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '把结果写回 {{doc}}',
      granularity: '一次一项',
      maxRounds: 5,
      waitTimeoutMinutes: 90,
      preset: 'preset-a',
      provider: 'deepseek',
      model: 'deepseek-chat',
      effort: 'high',
    });
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /开场句：推进 \{\{doc\}\} 第 \{\{round\}\} 轮/);
    assert.match(result.text, /收尾句：把结果写回 \{\{doc\}\}/);
    assert.match(result.text, /颗粒度：一次一项/);
    assert.match(result.text, /轮数上限：5 轮/);
    assert.match(result.text, /等待超时：90 分钟/);
    assert.match(result.text, /对话模式 preset-a/);
    assert.match(result.text, /运营商 deepseek/);
    assert.match(result.text, /模型 deepseek-chat/);
    assert.match(result.text, /思考强度 high/);
  });
});

test('status：终验命令只回「配了没有」，不回显命令原文', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      gate: 'run-gate --token abc123 --webhook https://example.test/hook',
    });
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /终验命令：已配置/);
    assert.doesNotMatch(result.text, /run-gate|abc123|example\.test/);
  });
});

test('status：没有配置时明说「还没配 / 跟随默认」，不编造', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /还没有配置文件/);
    assert.match(result.text, /开场句：还没配/);
    assert.match(result.text, /收尾句：还没配/);
    assert.match(result.text, /对话模式 还没配/);
    assert.match(result.text, /终验命令：没配置/);
  });
});

test('status：工作时间只回摘要（开 / 关、今天哪类、在不在窗口、下一个边界）', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });

    const none = await tool.execute({ action: 'status', doc: docPath });
    assert.match(none.text, /工作时间：没设，随时可开/);

    // 三类日都按全天配：不依赖跑测试的时刻，摘要一定是「在窗口内」。
    writeSchedule(
      {
        enabled: true,
        workday: ['00:00-24:00'],
        weekend: ['00:00-24:00'],
        holiday: ['00:00-24:00'],
        holidayDates: ['2027-01-01', '2027-01-02'],
      },
      { dir: workspace.configDir },
    );
    const result = await tool.execute({ action: 'status', doc: docPath });
    assert.match(result.text, /工作时间：今天(工作日|周末|节假日)，全天在窗口内/);
    assert.doesNotMatch(result.text, /2027-01-01|2027-01-02/, '不回显整份节假日列表');

    // 坏表：按窗口外，并说明原因。
    fs.writeFileSync(
      settingsFileFor({ dir: workspace.configDir }),
      JSON.stringify({ schedule: { enabled: true, workday: ['12:00-abc'] } }, null, 2),
      'utf8',
    );
    const broken = await tool.execute({ action: 'status', doc: docPath });
    assert.match(broken.text, /工作时间：配置有错，按窗口外处理/);
    assert.match(broken.text, /工作日第 1 行/);
  });
});

// ---------- gate 仍只能人配（本次 change 新增） ----------

test('传 gate：save / check / start 都忽略并说明，人配的终验命令原样保留', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      gate: 'node --version',
    });

    const saved = await tool.execute({ action: 'save', doc: docPath, maxRounds: 6, gate: 'exit 0' });
    assert.match(saved.text, /已保存/);
    assert.match(saved.text, /终验命令（gate）只能由人在面板里配置/);
    assert.equal(loadConfig(workspace.configDir, docPath).config.gate, 'node --version');

    const checked = await tool.execute({ action: 'check', doc: docPath, gate: 'exit 0' });
    assert.match(checked.text, /终验命令（gate）只能由人在面板里配置/);
    assert.equal(loadConfig(workspace.configDir, docPath).config.gate, 'node --version');

    const started = await tool.execute({ action: 'start', doc: docPath, gate: 'exit 0' });
    assert.match(started.text, /已挂上/);
    assert.match(started.text, /终验命令（gate）只能由人在面板里配置/);
    assert.equal(loadConfig(workspace.configDir, docPath).config.gate, 'node --version');
  });
});

