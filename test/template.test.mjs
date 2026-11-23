// 两句模板：开场要求新 Agent 自己读文档选工作；收尾只记录事实。
//
// 验收任务 4.1：发送文本不再依赖 ## 下一步。

import test from 'node:test';
import assert from 'node:assert/strict';

import { TEMPLATE_HINTS, TEMPLATE_VARS, renderTemplate, templateProblem } from '../lib/core/template.mjs';

const VARS = {
  doc: '/tmp/plan.md',
  round: 3,
  granularity: '一次做一格',
  prev: '- 上一轮：只读命令',
};

test('开场句要求读目标、活跃清单、最近轮次记录，必要时查归档', () => {
  const text = renderTemplate(TEMPLATE_HINTS.open, VARS);
  assert.match(text, /## 目标/);
  assert.match(text, /## 清单/);
  assert.match(text, /## 轮次记录/);
  assert.match(text, /## 已归档/);
  assert.match(text, /{{granularity}}|一次做一格/);
  assert.match(text, /worked/);
});

test('收尾句只要求记录事实与遗留，不要求替下一轮选工作', () => {
  const text = renderTemplate(TEMPLATE_HINTS.close, VARS);
  assert.match(text, /## 轮次记录/);
  assert.match(text, /closing/);
  assert.match(text, /事实|做了什么/);
});

test('两句默认模板都不依赖 ## 下一步', () => {
  for (const hint of [TEMPLATE_HINTS.open, TEMPLATE_HINTS.close]) {
    assert.doesNotMatch(hint, /##\s*下一步/);
    assert.doesNotMatch(hint, /下一步/);
  }
});

test('渲染后四个变量都替换掉，不认识的变量原样保留', () => {
  const text = renderTemplate('{{doc}} 第 {{round}} 轮 / {{granularity}} / {{prev}} / {{unknown}}', VARS);
  assert.equal(text, '/tmp/plan.md 第 3 轮 / 一次做一格 / - 上一轮：只读命令 / {{unknown}}');
  assert.deepEqual(TEMPLATE_VARS, ['doc', 'round', 'granularity', 'prev']);
});

test('缺模板时给出原因码', () => {
  assert.equal(templateProblem('', '收尾'), 'no-template');
  assert.equal(templateProblem('开场', '  '), 'no-close-template');
  assert.equal(templateProblem('开场', '收尾'), null);
});
