// 2.2 验收：面板从当前 DSH 宿主读对话模式、运营商、模型和所选模型的思考强度。
//
// 三条硬规矩：
//   ① 名单只来自宿主；宿主给空或给不出来，就显示可解释的错误，不拿写死的名单顶上；
//   ② 任何一个目录坏掉只影响那一个下拉，文档列表与轮次状态照常可用；
//   ③ 计划设置视图（settings.plan）给出这一轮真正会用的四项与来源。

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';
import { savePlanSession, saveTemplate, setDefaultTemplate } from '../lib/config-store.mjs';
import { fakeHost, fakeReq, fakeRes, makeDoc, saveConfig, tempDir } from './runner-helpers.mjs';

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now();
  for (;;) {
    if (predicate()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function request(route, url) {
  const req = fakeReq({ url });
  const res = fakeRes();
  route.handler(req, res);
  const done = await waitFor(() => res.ended);
  return { done, status: res.statusCode, body: res.ended ? res.json() : null };
}

function fakeCatalogServices(options = {}) {
  const agentPresets = {
    async list() {
      if (options.presetsError) throw new Error('presets 坏了');
      return [
        { id: 'fast', name: '快速', description: '小步快跑' },
        { id: 'deep', name: '深入', broken: '缺一个工具' },
        { name: '没有 id 的模式' },
      ];
    },
  };
  const llm = {
    listProviders() {
      if (options.providersError) throw new Error('providers 坏了');
      return [
        { id: 'prov-a', name: '运营商 A' },
        { id: 'prov-b', name: '运营商 B' },
      ];
    },
    async listModels(id) {
      if (id === 'prov-b') throw new Error('B 的模型读不到');
      return options.models ?? [{ id: 'model-1', name: '模型 1' }];
    },
    async resolveModelInfo(provider, model) {
      if (options.modelInfoError) throw new Error('modelInfo 坏了');
      return {
        reasoning: {
          efforts: [
            { id: 'low', name: '低' },
            { id: 'high', name: '高' },
          ],
          defaultEffort: 'low',
        },
      };
    },
  };
  return { agentPresets, llm };
}

function setup(options = {}) {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
  saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
  const host = fakeHost({ workspaces: [{ id: 'ws', title: '工作区', path: workspace.dir }], ...options });
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  return {
    workspace,
    docPath,
    host,
    route: host.routes[0],
    close() {
      dispose();
      workspace.cleanup();
    },
  };
}

test('/settings：对话模式、运营商、模型都来自宿主；没有 id 的模式被丢掉', async () => {
  const context = setup(fakeCatalogServices());
  try {
    const result = await request(
      context.route,
      `/round-loop/api/settings?doc=${encodeURIComponent(context.docPath)}&provider=prov-a&model=model-1`,
    );
    assert.equal(result.done, true);
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.deepEqual(result.body.catalogs.presets.map((preset) => preset.id), ['fast', 'deep']);
    assert.equal(result.body.catalogs.presets[1].broken, '缺一个工具');
    assert.equal(result.body.catalogs.presetError, '');
    assert.deepEqual(
      result.body.catalogs.providers.map((provider) => provider.id),
      ['prov-a', 'prov-b'],
    );
    assert.deepEqual(result.body.catalogs.providers[1].models, [], '一个运营商的模型坏了只影响它自己');
    assert.equal(result.body.catalogs.providers[0].models[0].id, 'model-1');
    assert.deepEqual(result.body.modelInfo.efforts.map((effort) => effort.id), ['low', 'high']);
    assert.equal(result.body.modelInfo.defaultEffort, 'low');
  } finally {
    context.close();
  }
});

test('宿主没有 agentPresets / llm：目录为空并说明原因，文档列表与状态照常可用', async () => {
  const context = setup();
  try {
    const settings = await request(context.route, `/round-loop/api/settings?doc=${encodeURIComponent(context.docPath)}`);
    assert.equal(settings.body.ok, true);
    assert.deepEqual(settings.body.catalogs.presets, []);
    assert.match(settings.body.catalogs.presetError, /agentPresets/);
    assert.deepEqual(settings.body.catalogs.providers, []);
    assert.match(settings.body.catalogs.providerError, /llm/);
    assert.equal(settings.body.modelInfo, null);

    const docs = await request(
      context.route,
      `/round-loop/api/docs?root=${encodeURIComponent(context.workspace.dir)}`,
    );
    assert.equal(docs.body.ok, true);
    assert.equal(docs.body.rows.length, 1, '目录坏了不阻断文档列表');

    const state = await request(context.route, `/round-loop/api/state?doc=${encodeURIComponent(context.docPath)}`);
    assert.equal(state.body.ok, true, '目录坏了不阻断轮次状态');
  } finally {
    context.close();
  }
});

test('宿主目录抛异常：回可解释的 error，不把 500 抛给面板', async () => {
  const context = setup(fakeCatalogServices({ presetsError: true, providersError: true }));
  try {
    const settings = await request(context.route, '/round-loop/api/settings');
    assert.equal(settings.done, true);
    assert.equal(settings.status, 200);
    assert.equal(settings.body.ok, true);
    assert.deepEqual(settings.body.catalogs.presets, []);
    assert.match(settings.body.catalogs.presetError, /读不到对话模式/);
    assert.deepEqual(settings.body.catalogs.providers, []);
    assert.match(settings.body.catalogs.providerError, /读不到模型目录|读运营商目录失败/);
  } finally {
    context.close();
  }
});

test('模型信息抛异常：modelInfo 带 error，其它字段照常返回', async () => {
  const context = setup(fakeCatalogServices({ modelInfoError: true }));
  try {
    const result = await request(
      context.route,
      '/round-loop/api/settings?provider=prov-a&model=model-1',
    );
    assert.equal(result.body.ok, true);
    assert.deepEqual(result.body.modelInfo.efforts, []);
    assert.match(result.body.modelInfo.error, /读不到这个模型的思考强度/);
  } finally {
    context.close();
  }
});

test('设置视图：计划存过就显示自己的；没存过显示默认模板；来源字段可解释', async () => {
  const context = setup(fakeCatalogServices());
  try {
    const other = makeDoc(context.workspace.dir, 'other.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    saveConfig(context.workspace.configDir, other, {});

    const before = await request(context.route, `/round-loop/api/settings?doc=${encodeURIComponent(other)}`);
    assert.equal(before.body.plan.from, 'none');
    assert.deepEqual(before.body.plan.session, { preset: '', provider: '', model: '', effort: '' });

    const template = saveTemplate(
      { name: '默认套', settings: { preset: 'fast', provider: 'prov-a', model: 'model-1', effort: 'high' } },
      { dir: context.workspace.configDir },
    );
    setDefaultTemplate(template.template.id, { dir: context.workspace.configDir });
    const withDefault = await request(context.route, `/round-loop/api/settings?doc=${encodeURIComponent(other)}`);
    assert.equal(withDefault.body.plan.from, 'default');
    assert.equal(withDefault.body.plan.session.preset, 'fast');
    assert.equal(withDefault.body.defaultTemplateId, template.template.id);
    assert.equal(withDefault.body.templates.length, 1);

    savePlanSession(
      other,
      { values: { preset: 'deep', provider: '', model: '', effort: '' } },
      { dir: context.workspace.configDir },
    );
    const own = await request(context.route, `/round-loop/api/settings?doc=${encodeURIComponent(other)}`);
    assert.equal(own.body.plan.from, 'plan');
    assert.equal(own.body.plan.session.preset, 'deep');
    assert.equal(own.body.plan.session.model, '', '空值就是跟随宿主默认');
  } finally {
    context.close();
  }
});

test('模板写入走路由：save-template / set-default-template / delete-template', async () => {
  const context = setup(fakeCatalogServices());
  try {
    const post = async (body) => {
      const req = fakeReq({ url: '/round-loop/api/action', method: 'POST', body });
      const res = fakeRes();
      context.route.handler(req, res);
      const done = await waitFor(() => res.ended);
      return { done, status: res.statusCode, body: res.ended ? res.json() : null };
    };

    const saved = await post({
      action: 'save-template',
      name: '常用',
      session: { preset: 'fast', provider: '', model: '', effort: '' },
    });
    assert.equal(saved.body.ok, true);
    const templateId = saved.body.template.id;
    assert.equal(saved.body.settings.templates.length, 1);

    const chosen = await post({ action: 'set-default-template', id: templateId });
    assert.equal(chosen.body.ok, true);
    assert.equal(chosen.body.settings.defaultTemplateId, templateId);

    const plan = await post({
      action: 'save',
      doc: context.docPath,
      templateId,
    });
    assert.equal(plan.body.ok, true, JSON.stringify(plan.body));
    assert.equal(plan.body.config.settingsFrom, 'template');
    assert.equal(plan.body.config.preset, 'fast');

    const removed = await post({ action: 'delete-template', id: templateId });
    assert.equal(removed.body.ok, true);
    assert.equal(removed.body.removed, true);
    assert.equal(removed.body.settings.defaultTemplateId, '');
  } finally {
    context.close();
  }
});
