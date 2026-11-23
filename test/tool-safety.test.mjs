// 5.4 验收：坏路径、坏 action、被占用的文档 —— 每次返回文本，不抛异常。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { apply } from '../lib/index.js';
import { fakeHost, makeDoc, saveConfig, tempDir } from './runner-helpers.mjs';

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

test('坏路径：返回一句话，Host 不受影响', async () => {
  await withTool(async ({ tool }) => {
    const result = await tool.execute({ action: 'start', doc: '/no/such/document.md' });
    assert.equal(typeof result.text, 'string');
    assert.match(result.text, /这个路径下没有文件/);
  });
});

test('坏 action：列出可用动作', async () => {
  await withTool(async ({ tool }) => {
    const result = await tool.execute({ action: 'explode' });
    assert.match(result.text, /不认识的动作/);
  });
});

test('没给路径：不猜，直接说', async () => {
  await withTool(async ({ tool }) => {
    const result = await tool.execute({ action: 'status' });
    assert.match(result.text, /没给文档路径/);
  });
});

test('参数类型不对：也回一段文本', async () => {
  await withTool(async ({ tool }) => {
    const result = await tool.execute({ action: 'start', doc: { nope: true } });
    assert.equal(typeof result.text, 'string');
  });
});

test('被占用的文档：拿不到写锁也不抛，回一句「没开跑」', async () => {
  await withTool(async ({ tool, workspace }) => {
    const docPath = makeDoc(workspace.dir, 'locked.md', { state: 'blocked', round: 0, items: ['- [ ] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const lockPath = `${docPath}.round-loop.lock`;
    fs.writeFileSync(lockPath, `${process.pid}\n`, 'utf8');
    try {
      const started = Date.now();
      const result = await tool.execute({ action: 'start', doc: docPath });
      assert.equal(typeof result.text, 'string');
      assert.match(result.text, /没开跑|写不进|并发冲突/);
      assert.ok(Date.now() - started >= 1000, '应当真的等过锁');
    } finally {
      fs.unlinkSync(lockPath);
    }
  });
});
