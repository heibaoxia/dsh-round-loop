// 4.1 / 4.2 验收：规则只有一个来源，按宿主能力分发。
//
//   · lib/format-rules.mjs 是唯一来源：五段齐全、摘要可控、随包 Markdown 与它逐字节一致；
//   · 宿主有 skills 服务 → 注册成 round-loop-format 一份可加载的 skill；
//   · 没有 skills 服务、或注册失败 → 跳过 / 只让 skill 消失，工具照样能用并返回规则摘要。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  FORMAT_RULES,
  FORMAT_RULES_SUMMARY,
  FORMAT_RULE_SECTIONS,
  FORMAT_SKILL,
  FORMAT_SKILL_NAME,
} from '../lib/format-rules.mjs';
import { apply } from '../lib/index.js';
import { ROOT, fileFootprint } from './helpers.mjs';
import { fakeHost, fakeSkills, tempDir, writeDoc } from './runner-helpers.mjs';

function headingsOf(markdown) {
  return [...markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim());
}

function sectionBody(markdown, title) {
  const start = markdown.indexOf(`## ${title}`);
  assert.notEqual(start, -1, `缺小节：## ${title}`);
  const rest = markdown.slice(start + `## ${title}`.length);
  const next = rest.search(/^## /m);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

function mount(options = {}) {
  const workspace = tempDir();
  const host = fakeHost(options);
  const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 5000 });
  return { host, dispose, workspace };
}

test('规则五段齐全，顺序固定', () => {
  assert.deepEqual(headingsOf(FORMAT_RULES), [...FORMAT_RULE_SECTIONS]);
  for (const title of FORMAT_RULE_SECTIONS) {
    assert.ok(sectionBody(FORMAT_RULES, title).length > 20, `## ${title} 太短，等于没写`);
  }
});

test('每一段都真的写了规矩，不是只有标题', () => {
  assert.match(sectionBody(FORMAT_RULES, '什么时候该洗'), /running \/ worked \/ closing/);
  assert.match(sectionBody(FORMAT_RULES, '清单怎么切'), /5–20 条/);
  assert.match(sectionBody(FORMAT_RULES, '勾选状态凭什么给'), /\[x\]/);
  assert.match(sectionBody(FORMAT_RULES, '不许做什么'), /不许编条目/);
  assert.match(sectionBody(FORMAT_RULES, '洗完看什么'), /check\.exitCode/);
});

test('摘要非空、不超长度上限，且能直接照做', () => {
  assert.ok(FORMAT_RULES_SUMMARY.trim().length > 0);
  assert.ok(FORMAT_RULES_SUMMARY.length <= 800, `摘要 ${FORMAT_RULES_SUMMARY.length} 字，超上限`);
  assert.match(FORMAT_RULES_SUMMARY, /清单由你给/);
  assert.match(FORMAT_RULES_SUMMARY, /勾选要有证据/);
  assert.match(FORMAT_RULES_SUMMARY, /不许/);
  assert.match(FORMAT_RULES_SUMMARY, /check\.exitCode|suspect/);
});

test('随包 Markdown 是唯一来源的逐字节镜像', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'format-rules.md'), 'utf8');
  assert.equal(
    doc,
    FORMAT_RULES,
    'docs/format-rules.md 与 lib/format-rules.mjs 不一致：改规则后重新生成这份镜像',
  );
});

test('skill 注册对象：名字、来源与内容都指向同一份规则', () => {
  assert.equal(FORMAT_SKILL.name, FORMAT_SKILL_NAME);
  assert.equal(FORMAT_SKILL_NAME, 'round-loop-format');
  assert.equal(FORMAT_SKILL.source, 'runtime');
  assert.equal(FORMAT_SKILL.content, FORMAT_RULES);
  assert.ok(FORMAT_SKILL.description.length > 0);
  assert.ok(FORMAT_SKILL.whenToUse.length > 0);
});

test('宿主有 skills 服务：注册成 round-loop-format，一次不多不少', () => {
  const skills = fakeSkills();
  const { dispose, workspace } = mount({ skills });
  try {
    assert.equal(skills.skills.length, 1);
    assert.equal(skills.skills[0].name, 'round-loop-format');
    assert.equal(skills.skills[0].content, FORMAT_RULES);
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('宿主没有 skills 服务：跳过注册，apply 不抛，工具照样能用并返回摘要', async () => {
  const { host, dispose, workspace } = mount();
  try {
    assert.equal(host.toolDefs.length, 1, '工具必须照样注册');
    const docPath = writeDoc(workspace.dir, 'plan.md', '# 计划\n\n正文，没有勾选项。\n');
    const before = fileFootprint(docPath);
    const result = await host.toolDefs[0].execute({ action: 'format', doc: docPath });
    assert.equal(typeof result.text, 'string');
    assert.match(result.text, /需要一份清单/);
    assert.ok(result.text.includes(FORMAT_RULES_SUMMARY), '工具返回里要有规则摘要');
    assert.deepEqual(fileFootprint(docPath), before, '缺清单时一个字节都不写');
  } finally {
    dispose();
    workspace.cleanup();
  }
});

test('skills.register 抛异常：只让 skill 消失，apply 与工具都不受影响', async () => {
  const skills = fakeSkills({ registerError: 'skills 坏了' });
  const { host, dispose, workspace } = mount({ skills });
  try {
    assert.equal(host.toolDefs.length, 1);
    assert.equal(skills.skills.length, 0);
    const result = await host.toolDefs[0].execute({ action: 'status', doc: workspace.path('nope.md') });
    assert.match(result.text, /没有文件/);
  } finally {
    dispose();
    workspace.cleanup();
  }
});
