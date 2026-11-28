// 两句模板：开场要求新 Agent 自己读文档选工作；收尾只记录事实。
//
// 验收任务 4.1：发送文本不再依赖 ## 下一步。

import test from 'node:test';
import assert from 'node:assert/strict';

import { TEMPLATE_HINTS, TEMPLATE_VARS, renderTemplate, templateProblem } from '../lib/core/template.mjs';
import { OPENING_PREFIX_SEPARATOR, openingPrefix } from '../lib/runner.mjs';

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

// ---------- 开场前缀：路径 + 本轮约定 + 分隔线 ----------

const DOC = process.platform === 'win32' ? 'F:\\docs\\round-loop\\plan.md' : '/docs/round-loop/plan.md';

test('不含路径：自动补上「读哪份文档」两行，约定四条与分隔线跟在后面', () => {
  const rendered = '只做一件事：把 {{doc}} 之外的部分写清楚。';
  const prefix = openingPrefix(DOC, { rendered });
  const lines = prefix.split('\n');
  assert.match(lines[0], /请阅读这份任务文档/, '第一行是请人读文档：' + lines[0]);
  assert.equal(lines[1], DOC, '第二行就是这份文档的绝对路径');
  assert.match(prefix, /本轮约定：/);
  // 三档退出码的口径以 round-loop-wait 为准：0 满足、1 继续等、其他算坏。
  assert.match(prefix, /0 = 外部条件已经满足/);
  assert.match(prefix, /1 = 还没满足，继续等/);
  assert.match(prefix, /其他值.*条件坏了/);
  // 另外三条：不写 wait 就是不等；清单/记录写完最后写 worked；结束回合后不要轮询。
  assert.match(prefix, /不写 wait 就是不等待外部事件/);
  assert.match(prefix, /先把清单和轮次记录写完/);
  assert.match(prefix, /worked 是这一轮最后一次写文档/);
  assert.match(prefix, /不要自己轮询外部状态/);
  assert.ok(prefix.trimEnd().endsWith(OPENING_PREFIX_SEPARATOR), '末尾是分隔线：' + prefix);
  assert.ok(prefix.endsWith('\n'), '前缀以换行结尾，正文才接在新一行');
  assert.equal(prefix.split('\n').at(-2), OPENING_PREFIX_SEPARATOR, '分隔线是前缀的最后一行');
});

test('含路径：路径不再重复，其余照加', () => {
  const body = `阅读 ${DOC} 的第 3 轮。`;
  const text = openingPrefix(DOC, { rendered: body }) + body;
  assert.equal(text.split(DOC).length - 1, 1, '同一份路径只出现一次：' + text);
  assert.doesNotMatch(text, /请阅读这份任务文档/, '不重复请人读文档那两行');
  assert.match(text, /本轮约定：/, '约定是协议，不是路径：照加');
  assert.match(text, /0 = 外部条件已经满足/);
  assert.match(text, /----------/);
});

test('空路径是调用方的错：直接报错，不编一个空路径前缀', () => {
  assert.throws(() => openingPrefix('', { rendered: '正文' }), /绝对路径/);
  assert.throws(() => openingPrefix('   ', { rendered: '正文' }), /绝对路径/);
  assert.throws(() => openingPrefix(undefined, {}), /绝对路径/);
});

test('同一份文档：前缀只跟文档走，不随轮次或模板内容变', () => {
  const first = openingPrefix(DOC, { rendered: '第 1 轮做这个。' });
  const second = openingPrefix(DOC, { rendered: '第 2 轮做那个。' });
  assert.equal(first, second, '路径与约定都不随轮次变化');
  assert.ok(first.includes(DOC));
});
