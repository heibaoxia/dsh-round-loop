// 5.1 验收：round_loop 只有十个 action，描述控制在一屏以内。

import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';
import { fakeHost, tempDir } from './runner-helpers.mjs';

const ACTIONS = ['start', 'status', 'stop', 'resume', 'tell', 'peek', 'format', 'load', 'save', 'check'];

async function toolDefinition(options = {}) {
  const workspace = tempDir();
  const host = fakeHost(options);
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  try {
    const definition = host.toolDefs[0];
    assert.ok(definition, '工具没注册');
    return { definition, dispose, workspace };
  } catch (error) {
    dispose();
    workspace.cleanup();
    throw error;
  }
}

test('名字与十个动作，不多不少', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    assert.equal(definition.name, 'round_loop');
    assert.deepEqual(definition.parameters.properties.action.enum, ACTIONS);
    assert.deepEqual(definition.parameters.required, ['action']);
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('描述一屏读完：少于 1200 字，且不写内部实现细节', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    assert.ok(definition.description.length < 1200, `描述 ${definition.description.length} 字，太长了`);
    assert.doesNotMatch(definition.description, /CAS|比较交换|setInterval|轮询/);
    // 规则正文不属于工具描述：只留一句话指向随包交付的规则。
    assert.match(definition.description, /round-loop-format/);
    assert.doesNotMatch(definition.description, /清单怎么切|不许编条目|5–20 条/);
    // 十个动作各有一句，缺一个模型就找不到那个入口。
    for (const action of ACTIONS) {
      assert.ok(definition.description.includes(action), `描述里没提 ${action}`);
    }
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('参数里没有时间表字段：agent 不能自己配工作时间', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    const properties = definition.parameters.properties;
    for (const key of ['schedule', 'workday', 'weekend', 'holiday', 'holidayDates']) {
      assert.equal(Object.prototype.hasOwnProperty.call(properties, key), false, `多了参数：${key}`);
    }
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('format 的参数：doc + items[{text, checked}] + dryRun', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    const properties = definition.parameters.properties;
    assert.equal(properties.items.type, 'array');
    assert.deepEqual(properties.items.items.required, ['text']);
    assert.equal(properties.items.items.properties.checked.type, 'boolean');
    assert.equal(properties.dryRun.type, 'boolean');
    assert.match(properties.action.description, /format/);
    // 写一份 Loop 的三个动作也要在参数描述里点出来。
    for (const action of ['check', 'load', 'save']) {
      assert.match(properties.action.description, new RegExp(action));
    }
    assert.equal(properties.workspace.type, 'string');
    // stop 有两种停法（软停 / force），但仍没有 cancel 这条路：两种都只是不再等这一轮。
    assert.equal('cancel' in properties, false);
    assert.equal(properties.force.type, 'boolean');
    assert.match(properties.force.description, /软停/);
    assert.match(properties.force.description, /强制停/);
    assert.match(properties.action.description, /force/);
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('不认识的动作：返回中文说明，不抛异常', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    const result = await definition.execute({ action: 'run' });
    assert.equal(typeof result.text, 'string');
    assert.match(result.text, /不认识的动作/);
    // 提示里要列全十个，缺一个模型就只能靠猜。
    assert.match(result.text, new RegExp(ACTIONS.join(' / ')));
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('每个动作都返回 { text }，渲染出来是一段文本', async () => {
  const { definition, dispose, workspace } = await toolDefinition();
  try {
    const result = await definition.execute({ action: 'status', doc: workspace.path('nope.md') });
    assert.equal(typeof result.text, 'string');
    const rendered = definition.output.render({}, result);
    assert.equal(rendered[0].type, 'text');
    assert.equal(rendered[0].text, result.text);
  } finally {
    dispose();
    workspace.cleanup();
  }
});
