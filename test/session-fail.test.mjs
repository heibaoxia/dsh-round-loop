// 3.3 验收：create 失败、prompt 失败、写状态失败超过 60 秒 —— 三种都落 blocked，
// 原因可区分；写不进去时至少面板上能看见。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { fakeController, inspect, makeDoc, makeReadOnly, makeRunner, saveConfig, tempDir } from './runner-helpers.mjs';
import { readText } from '../lib/fsutil.mjs';

const TEMPLATES = { open: '推进 {{doc}} 第 {{round}} 轮', close: '收尾 {{doc}}', settleSeconds: 0 };

test('create 失败：blocked，原因 create-failed，轮次记录里有人话', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0 });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir, controller: { createError: '工作区没登记' } });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked');
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'create-failed');
    const text = readText(docPath);
    assert.match(text, /卡住（会话建不出来）/);
    assert.match(text, /工作区没登记/);
  } finally {
    workspace.cleanup();
  }
});

test('开场句没发出去：blocked，原因 prompt-failed', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0 });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner } = makeRunner({ configDir: workspace.configDir, controller: { promptError: '会话已关闭' } });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked');
    const after = inspect(docPath);
    assert.equal(after.block.reason, 'prompt-failed');
    assert.equal(after.block.session, 'session-1', '会话 id 要留在文档里，人能去看');
    assert.match(readText(docPath), /卡住（开场句没发出去）/);
  } finally {
    workspace.cleanup();
  }
});

test('写不进文档：文档一个字节不变，面板备注是 write-fail', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0 });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const restore = makeReadOnly(docPath);
    const before = readText(docPath);
    try {
      const { runner } = makeRunner({ configDir: workspace.configDir, settings: { writeFailMs: 0 } });
      const first = await runner.tickOne(docPath);
      assert.equal(first.action, 'cas-lost', JSON.stringify(first));
      const second = await runner.tickOne(docPath);
      assert.equal(second.action, 'write-failed', JSON.stringify(second));
      assert.equal(second.reason, 'write-fail');
      const snapshot = runner.snapshot(docPath);
      assert.equal(snapshot.note?.code, 'write-fail');
      assert.match(snapshot.note.text, /写不进文档/);
      assert.equal(readText(docPath), before, '写不进去时不许动文件');
      assert.equal(inspect(docPath).state, 'ready');
    } finally {
      restore();
    }
  } finally {
    workspace.cleanup();
  }
});

test('三种失败的原因文本互不相同', async () => {
  const texts = new Set();
  const workspace = tempDir();
  try {
    for (const [name, controller] of [
      ['create', { createError: 'x' }],
      ['prompt', { promptError: 'y' }],
    ]) {
      const docPath = makeDoc(workspace.dir, `${name}.md`, { state: 'ready', round: 0 });
      saveConfig(workspace.configDir, docPath, TEMPLATES);
      const { runner } = makeRunner({ configDir: workspace.configDir, controller });
      await runner.tickOne(docPath);
      const text = readText(docPath);
      const line = text.split('\n').find((entry) => entry.includes('卡住（'));
      texts.add(line);
    }
    const readOnlyDoc = makeDoc(workspace.dir, 'readonly.md', { state: 'ready', round: 0 });
    saveConfig(workspace.configDir, readOnlyDoc, TEMPLATES);
    const restore = makeReadOnly(readOnlyDoc);
    try {
      const { runner } = makeRunner({ configDir: workspace.configDir, settings: { writeFailMs: 0 } });
      await runner.tickOne(readOnlyDoc);
      await runner.tickOne(readOnlyDoc);
      texts.add(runner.snapshot(readOnlyDoc).note?.text);
    } finally {
      restore();
    }
  } finally {
    workspace.cleanup();
  }
  assert.equal(texts.size, 3, [...texts].join('\n---\n'));
  for (const entry of texts) assert.ok(String(entry).length > 0);
});
