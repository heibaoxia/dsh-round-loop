// 4.2 验收：终验命令四个用例（通过 / 非 0 / 超时 / 命令不存在），
// 外加一条安全边界：命令只从配置读，任务文档里写的一概不执行。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runGate, DEFAULT_GATE_TIMEOUT_MS } from '../lib/gate.mjs';
import { inspect, makeDoc, makeRunner, saveConfig, setMtime, stampState, tempDir } from './runner-helpers.mjs';
import { readText } from '../lib/fsutil.mjs';
import { parseDocument } from '../lib/core/doc.mjs';

const NODE = `"${process.execPath}"`;

test('通过：退出码 0', async () => {
  const result = await runGate(`${NODE} -e "process.exit(0)"`, { timeoutMs: 20_000 });
  assert.equal(result.configured, true);
  assert.equal(result.ok, true);
  assert.equal(result.code, 0);
  assert.equal(result.timedOut, false);
});

test('非 0：退出码与最后 20 行输出都带回来', async () => {
  const script = 'for (let i = 0; i < 30; i += 1) console.log(\'line \' + i); process.exit(3)';
  const result = await runGate(`${NODE} -e "${script}"`, { timeoutMs: 20_000 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 3);
  assert.equal(result.lastLines.length, 20);
  assert.match(result.lastLines.at(-1), /line 29/);
});

test('超时：杀进程，timedOut 为真', async () => {
  const result = await runGate(`${NODE} -e "setTimeout(() => {}, 30000)"`, { timeoutMs: 300 });
  assert.equal(result.ok, false);
  assert.equal(result.timedOut, true);
});

test('命令不存在：不算通过，也不抛', async () => {
  const result = await runGate('round-loop-definitely-not-a-command-xyz --nope', { timeoutMs: 20_000 });
  assert.equal(result.configured, true);
  assert.equal(result.ok, false);
});

test('空命令：configured 为 false，不跑任何东西', async () => {
  const result = await runGate('   ');
  assert.equal(result.configured, false);
  assert.equal(result.ok, true);
});

test('默认超时是 600 秒', () => {
  assert.equal(DEFAULT_GATE_TIMEOUT_MS, 600_000);
});

function closingDoc(workspace, { body = '' } = {}) {
  const docPath = makeDoc(workspace.dir, 'gate.md', { state: 'closing', round: 0, items: ['- [x] 一'] });
  stampState(docPath, (model) => {
    model.state = 'closing';
    model.round = 0;
    model.session = 'session-1';
    model.baseline = '0000000000000000';
  });
  if (body) {
    fs.appendFileSync(docPath, `\n${body}\n`, 'utf8');
  }
  return docPath;
}

test('终验非 0：runner 写 blocked，并在面板备注里留退出码与输出', async () => {
  const workspace = tempDir();
  try {
    const docPath = closingDoc(workspace);
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      gate: `${NODE} -e "console.log('boom'); process.exit(9)"`,
    });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'gate-failed');
    const note = runner.snapshot(docPath).note;
    assert.equal(note?.code, 'gate-failed');
    assert.match(note.text, /退出码 9/);
    assert.match(note.text, /boom/);
  } finally {
    workspace.cleanup();
  }
});

test('终验通过：runner 写 done', async () => {
  const workspace = tempDir();
  try {
    const docPath = closingDoc(workspace);
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      gate: `${NODE} -e "process.exit(0)"`,
    });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'done', JSON.stringify(result));
    const after = inspect(docPath);
    assert.equal(after.state, 'done');
    assert.equal(after.block.session, null);
    assert.match(readText(docPath), /第 1 轮 · 清单 1\/1/);
  } finally {
    workspace.cleanup();
  }
});

test('安全边界：文档里写的终验命令一个字都不执行', async () => {
  const workspace = tempDir();
  try {
    const marker = path.join(workspace.dir, 'doc-gate-ran.txt');
    const docPath = closingDoc(workspace, {
      body: [
        '## 终验命令',
        '',
        `gate: ${NODE} -e "require('fs').writeFileSync('${marker.replaceAll('\\', '/')}','x')"`,
        '',
      ].join('\n'),
    });
    // 配置里根本没有 gate：文档里写什么都当没看见。
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}', settleSeconds: 0 });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'done', JSON.stringify(result));
    assert.equal(fs.existsSync(marker), false, '文档里的命令被执行了');
    assert.equal(runner.snapshot(docPath).gateConfigured, false);
  } finally {
    workspace.cleanup();
  }
});

test('安全边界：状态块里的 gate 字段也读不到', async () => {
  const workspace = tempDir();
  try {
    const marker = path.join(workspace.dir, 'block-gate-ran.txt');
    const docPath = makeDoc(workspace.dir, 'gate2.md', { state: 'closing', round: 0, items: ['- [x] 一'] });
    stampState(docPath, (model) => {
      model.state = 'closing';
      model.round = 0;
      model.session = 'session-1';
      model.baseline = '0000000000000000';
      model.extras.gate = `${NODE} -e "require('fs').writeFileSync('${marker.replaceAll('\\', '/')}','x')"`;
    });
    setMtime(docPath, Date.now() - 120_000);
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}}',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
      gate: `${NODE} -e "process.exit(0)"`,
    });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    await runner.tickOne(docPath);
    assert.equal(fs.existsSync(marker), false);
    assert.equal(inspect(docPath).state, 'done');
    // 状态块里的 extras 原样还在，但它只是被保存下来的字段，不是命令。
    const doc = parseDocument(readText(docPath));
    assert.ok(doc.block.extras.gate);
  } finally {
    workspace.cleanup();
  }
});
