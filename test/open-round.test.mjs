// 3.1 验收：建会话带 workspace/preset/model，开场句渲染四个变量，requestId 非空。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { makeRunner, makeDoc, saveConfig, inspect, stampState, tempDir } from './runner-helpers.mjs';
import { saveTemplate, setDefaultTemplate } from '../lib/config-store.mjs';
import { TEMPLATE_HINTS } from '../lib/core/template.mjs';

test('开场句：建会话、渲染变量、发消息的顺序都对', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'ready',
      round: 0,
      items: ['- [ ] 一', '- [ ] 二'],
    });
    const before = inspect(docPath);
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮；颗粒度：{{granularity}}；上一轮：{{prev}}；未知变量 {{foo}} 留着。',
      close: '把结果写回 {{doc}}',
      granularity: '一次只勾一项',
      preset: 'preset-x',
      provider: 'provider-y',
      model: 'model-z',
      effort: 'high',
    });

    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'opened', JSON.stringify(result));
    assert.equal(result.round, 1);

    assert.equal(calls.create.length, 1, '建会话只能有一次');
    assert.equal(calls.create[0].workspaceId, 'ws-test');
    assert.equal(calls.create[0].agentPreset, 'preset-x');
    assert.equal(calls.create[0].model, 'model-z');

    assert.equal(calls.selectModel.length, 1, '配了 provider+model 才选模型');
    assert.equal(calls.selectModel[0].provider, 'provider-y');
    assert.equal(calls.selectModel[0].model, 'model-z');
    assert.equal(calls.selectModel[0].reasoningEffort, 'high');

    assert.equal(calls.prompt.length, 1);
    const prompt = calls.prompt[0];
    assert.equal(prompt.sessionId, 'session-1');
    assert.ok(prompt.requestId && prompt.requestId.length > 8, 'requestId 不能为空');
    const text = prompt.content[0].text;
    assert.ok(text.includes(docPath), '{{doc}} 要换成路径');
    assert.ok(text.includes('第 1 轮'), '{{round}} 要换成轮号');
    assert.ok(text.includes('一次只勾一项'), '{{granularity}} 原样拼进去');
    assert.ok(!text.includes('{{doc}}'));
    assert.ok(text.includes('{{foo}}'), '不认识的变量要原样留着');
    assert.ok(text.includes('夹具'), '{{prev}} 要带上上一轮的轮次记录');

    const after = inspect(docPath);
    assert.equal(after.state, 'running');
    assert.equal(after.block.session, 'session-1');
    assert.equal(after.block.owner, 'test-host');
    assert.equal(after.block.baseline, before.hash, 'baseline 要刷成本轮开跑时的清单哈希');
  } finally {
    workspace.cleanup();
  }
});

test('绑定会话时文档已经被改写：不发开场句，文档保持被改后的样子', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    // create 延迟：模拟会话刚建好、人正好点了「强制停」。
    const { runner, calls } = makeRunner({ configDir: workspace.configDir, controller: { createDelay: 120 } });

    const ticking = runner.tickOne(docPath);
    for (let index = 0; index < 200 && calls.create.length === 0; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(calls.create.length, 1, '会话已经建出来');
    stampState(docPath, (model) => {
      model.state = 'blocked';
      model.reason = 'human-force-stop';
    });

    const result = await ticking;
    assert.equal(result.action, 'cas-lost', JSON.stringify(result));
    assert.equal(calls.prompt.length, 0, '绑定失败就不许发开场句');
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked', '文档保持 blocked，下一拍不会开这一轮');
    assert.equal(after.block.reason, 'human-force-stop');
    assert.equal(after.block.session, null, '会话 id 没写进文档');
  } finally {
    workspace.cleanup();
  }
});

test('开场句：工作区拿不到就不开对话，状态落 blocked', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0 });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir, getWorkspace: async () => null });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked');
    assert.equal(calls.create.length, 0);
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'create-failed');
  } finally {
    workspace.cleanup();
  }
});

test('开场句：第二轮要能读到上一轮的轮次记录', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'worked',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    stampState(docPath, (model) => {
      model.state = 'worked';
      model.round = 0;
      model.session = 'session-prev';
      model.baseline = '0000000000000000';
      model.extras.active = '1';
      model.extras.activeSince = new Date(Date.now() - 6 * 60_000).toISOString();
    });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮；上一轮：{{prev}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    // 先走一次收尾，让文档回到 ready 并写一条轮次记录。
    const closing = await runner.tickOne(docPath);
    assert.equal(closing.action, 'closing', JSON.stringify(closing));

    const judged = await runner.tickOne(docPath);
    assert.equal(judged.action, 'ready', JSON.stringify(judged));
    const ready = inspect(docPath);
    assert.equal(ready.state, 'ready');
    assert.equal(ready.block.round, 1);

    const opening = await runner.tickOne(docPath);
    assert.equal(opening.action, 'opened');
    assert.equal(opening.round, 2);
    const text = calls.prompt.at(-1).content[0].text;
    assert.ok(text.includes('第 2 轮'));
    // 上一轮的记录里要能读出开始时间与耗时（面板的轮次列表靠这一行）。
    assert.ok(text.includes('第 1 轮'), '{{prev}} 应当是上一轮的记录：' + text);
    assert.match(text, /用时 \d+ 分钟/);
    assert.match(text, /\d{2}:\d{2}–\d{2}:\d{2}/);
  } finally {
    workspace.cleanup();
  }
});
test('默认模板：开场要求新 Agent 读文档自选工作，收尾只记录事实，两句都不依赖下一步', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'default.md', {
      state: 'ready',
      round: 0,
      items: ['- [x] 一', '- [ ] 二'],
    });
    saveConfig(workspace.configDir, docPath, {
      open: TEMPLATE_HINTS.open,
      close: TEMPLATE_HINTS.close,
      settleSeconds: 0,
    });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    assert.equal((await runner.tickOne(docPath)).action, 'opened');

    const opening = calls.prompt.at(-1).content[0].text;
    assert.match(opening, /## 目标/);
    assert.match(opening, /## 清单/);
    assert.match(opening, /## 轮次记录/);
    assert.match(opening, /## 已归档/);
    assert.doesNotMatch(opening, /## 下一步/);

    fs.writeFileSync(docPath, fs.readFileSync(docPath, 'utf8').replace('- [ ] 二', '- [x] 二'), 'utf8');
    stampState(docPath, (model) => {
      model.state = 'worked';
    });
    assert.equal((await runner.tickOne(docPath)).action, 'closing');
    const closing = calls.prompt.at(-1).content[0].text;
    assert.match(closing, /## 轮次记录/);
    assert.match(closing, /closing/);
    assert.doesNotMatch(closing, /## 下一步/);
  } finally {
    workspace.cleanup();
  }
});
test('全局默认模板给没保存过设置的计划；计划自己存过的设置（含空值）优先', async () => {
  const workspace = tempDir();
  try {
    const defaults = saveTemplate(
      { name: '默认会话', settings: { preset: 'tpl-preset', provider: 'tpl-provider', model: 'tpl-model', effort: 'low' } },
      { dir: workspace.configDir },
    );
    setDefaultTemplate(defaults.template.id, { dir: workspace.configDir });

    // ① 没保存过会话设置：用全局默认模板。
    const followed = makeDoc(workspace.dir, 'followed.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, followed, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const first = makeRunner({ configDir: workspace.configDir });
    assert.equal((await first.runner.tickOne(followed)).action, 'opened');
    assert.equal(first.calls.create[0].agentPreset, 'tpl-preset');
    assert.equal(first.calls.create[0].model, 'tpl-model');
    assert.equal(first.calls.selectModel[0].provider, 'tpl-provider');
    assert.equal(first.calls.selectModel[0].reasoningEffort, 'low');

    // ② 计划自己保存过：用计划的值，默认模板不参与。
    const own = makeDoc(workspace.dir, 'own.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, own, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      preset: 'own-preset',
      provider: '',
      model: '',
      effort: '',
    });
    const second = makeRunner({ configDir: workspace.configDir });
    assert.equal((await second.runner.tickOne(own)).action, 'opened');
    assert.equal(second.calls.create[0].agentPreset, 'own-preset');
    assert.equal('model' in second.calls.create[0], false, '计划没填模型就不传');
    assert.equal(second.calls.selectModel.length, 0, '没 provider+model 就不选模型');

    // ③ 计划显式存了空值：压过默认模板，跟随宿主默认。
    const blank = makeDoc(workspace.dir, 'blank.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, blank, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      preset: '',
      provider: '',
      model: '',
      effort: '',
    });
    const third = makeRunner({ configDir: workspace.configDir });
    assert.equal((await third.runner.tickOne(blank)).action, 'opened');
    assert.equal('agentPreset' in third.calls.create[0], false, '空值就是跟随宿主默认');
    assert.equal(third.calls.selectModel.length, 0);
  } finally {
    workspace.cleanup();
  }
});
// ---------- 开场前缀：插件自动加，模板里再写一遍也不重复 ----------

test('开场句以「请阅读这份任务文档」加绝对路径开头，约定跟在后面', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '这一轮只勾一项。',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    assert.equal((await runner.tickOne(docPath)).action, 'opened');

    const text = calls.prompt[0].content[0].text;
    assert.match(text, /^请阅读这份任务文档/);
    assert.ok(text.includes(docPath), '前缀里的路径就是这份文档的绝对路径');
    assert.equal(text.split(docPath).length - 1, 1, '路径只出现一次：' + text);
    assert.ok(text.includes('本轮约定'));
    assert.ok(text.indexOf('本轮约定') < text.indexOf('这一轮只勾一项'), '约定在前，人写的正文在后');
    assert.ok(text.trimEnd().endsWith('这一轮只勾一项。'), '人写的那句原样在最后');
  } finally {
    workspace.cleanup();
  }
});

test('开场句：模板里已经写了路径就不再重复，约定照加', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, {
      open: '阅读 ' + docPath + ' 的第 {{round}} 轮。',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    assert.equal((await runner.tickOne(docPath)).action, 'opened');
    const text = calls.prompt[0].content[0].text;
    assert.equal(text.split(docPath).length - 1, 1, '同一份路径只出现一次：' + text);
    assert.doesNotMatch(text, /请阅读这份任务文档/);
    assert.ok(text.includes('本轮约定'), '约定是协议，照加');
  } finally {
    workspace.cleanup();
  }
});

test('收尾句不加前缀：只有人写的那一句', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'worked', round: 0, items: ['- [x] 一', '- [ ] 二'] });
    stampState(docPath, (model) => {
      model.state = 'worked';
      model.round = 0;
      model.session = 'session-prev';
      model.baseline = '0000000000000000';
      model.extras.active = '1';
      model.extras.activeSince = new Date(Date.now() - 6 * 60_000).toISOString();
    });
    saveConfig(workspace.configDir, docPath, {
      open: '开场 {{doc}}',
      close: '这一轮收尾：只写记录。',
      settleSeconds: 0,
    });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'closing', JSON.stringify(result));
    const text = calls.prompt.at(-1).content[0].text;
    assert.equal(text, '这一轮收尾：只写记录。', '收尾句就是模板本身');
    assert.equal(text.includes('本轮约定'), false);
    assert.equal(text.includes('请阅读这份任务文档'), false);
    assert.equal(text.includes('----------'), false);
  } finally {
    workspace.cleanup();
  }
});
