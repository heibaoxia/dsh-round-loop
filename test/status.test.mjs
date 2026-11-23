// status：只读、JSON 形状稳定、正文里吹的数字不算。

import test from 'node:test';
import assert from 'node:assert/strict';

import { copyFixture, readFixture, runCli, tempWorkspace, writeFile } from './helpers.mjs';

test('status --json 是可以直接 JSON.parse 的对象，字段齐全', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const result = runCli(['status', target, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    for (const key of [
      'state',
      'round',
      'format',
      'done',
      'remaining',
      'total',
      'archivedTotal',
      'completedTotal',
      'planTotal',
      'hash',
      'baseline',
      'progressBaseline',
      'archiveHash',
    ]) {
      assert.ok(key in payload, `缺字段 ${key}`);
    }
    assert.equal(payload.format, 1, 'ready.md 是 format: 1 的存量夹具');
    assert.equal(payload.archivedTotal, 0);
    assert.equal(payload.state, 'ready');
    assert.equal(payload.round, 2);
    assert.equal(payload.done, 2);
    assert.equal(payload.remaining, 3);
    assert.equal(payload.total, 5);
    assert.match(payload.hash, /^[0-9a-f]{16}$/);
  } finally {
    workspace.cleanup();
  }
});

test('人看的输出把 total / done / remaining 分开写', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const result = runCli(['status', target]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /^state: ready$/m);
    assert.match(result.stdout, /^round: 2$/m);
    assert.match(result.stdout, /^total: 5$/m);
    assert.match(result.stdout, /^done: 2$/m);
    assert.match(result.stdout, /^remaining: 3$/m);
    assert.match(result.stdout, /^archived: 0$/m);
    assert.match(result.stdout, /^completedTotal: 2$/m);
    assert.match(result.stdout, /^planTotal: 5$/m);
    assert.match(result.stdout, /^hash: [0-9a-f]{16}$/m);
    assert.match(result.stdout, /^archiveHash: [0-9a-f]{16}$/m);
  } finally {
    workspace.cleanup();
  }
});

test('没有状态块时退出 1（不是静悄悄报 0）', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('plain.md');
    writeFile(target, readFixture('plain.md'));
    const result = runCli(['status', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /缺少顶部状态块/);
  } finally {
    workspace.cleanup();
  }
});

test('状态块不合法时退出 1，不报一个 state: null 的假状态', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('bad-state.md');
    writeFile(target, readFixture('ready.md').replace('state: ready\n', ''));
    const result = runCli(['status', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /state/);
    assert.doesNotMatch(result.stdout, /state:/);

    const json = runCli(['status', target, '--json']);
    assert.equal(json.code, 1);
    const payload = JSON.parse(json.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.exitCode, 1);
  } finally {
    workspace.cleanup();
  }
});
