// state 的比较交换：旧值对不上退出 4 且不写盘；--set 只认六个状态。

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

import { parseDocument } from '../lib/core/doc.mjs';
import { CLI, copyFixture, readFile, runCli, tempWorkspace, writeFile } from './helpers.mjs';
import { listLockFiles } from '../lib/fsutil.mjs';

function runCliAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

test('两个真进程同时 CAS：只有一个成功（0），另一个退出 4，文件里只留一个结果', async () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const args = ['state', target, '--expect', 'ready', '--set', 'running'];
    const [first, second] = await Promise.all([runCliAsync(args), runCliAsync(args)]);
    const codes = [first.code, second.code].sort((a, b) => a - b);
    assert.deepEqual(codes, [0, 4], `实际退出码 ${first.code}/${second.code}；stderr：${first.stderr} | ${second.stderr}`);
    assert.equal(parseDocument(readFile(target)).block.state, 'running');
    assert.deepEqual(listLockFiles(workspace.dir), [], '不该留下写锁文件');
  } finally {
    workspace.cleanup();
  }
});

test('旧状态对不上：退出 4，文件字节不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = readFile(target);

    const result = runCli(['state', target, '--expect', 'running', '--set', 'worked']);
    assert.equal(result.code, 4);
    assert.match(result.stderr, /并发冲突/);
    assert.equal(readFile(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('ready → running：写成，baseline 刷成当前清单哈希，正文与清单一个字没动', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const beforeText = readFile(target);
    const beforeDoc = parseDocument(beforeText);

    const result = runCli(['state', target, '--expect', 'ready', '--set', 'running']);
    assert.equal(result.code, 0, result.stderr);

    const afterText = readFile(target);
    const afterDoc = parseDocument(afterText);
    assert.equal(afterDoc.block.state, 'running');
    assert.equal(afterDoc.block.round, beforeDoc.block.round);
    assert.equal(afterDoc.block.baseline, beforeDoc.hash);
    assert.equal(afterDoc.hash, beforeDoc.hash, '清单哈希不该被状态写入改掉');
    assert.deepEqual(
      afterDoc.checklist.items.map((item) => item.raw),
      beforeDoc.checklist.items.map((item) => item.raw),
    );
    assert.match(afterText, /^updated: \d{4}-\d{2}-\d{2}T/m);
  } finally {
    workspace.cleanup();
  }
});

test('同一个 CAS 跑第二次：退出 4（只留一个结果）', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    assert.equal(runCli(['state', target, '--expect', 'ready', '--set', 'running']).code, 0);
    const second = runCli(['state', target, '--expect', 'ready', '--set', 'running']);
    assert.equal(second.code, 4);
    assert.equal(parseDocument(readFile(target)).block.state, 'running');
  } finally {
    workspace.cleanup();
  }
});

test('--set 只认六个状态；缺 --expect 直接拒绝', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = readFile(target);

    const bogus = runCli(['state', target, '--expect', 'ready', '--set', 'in-progress']);
    assert.equal(bogus.code, 1);
    assert.match(bogus.stderr, /ready \/ running \/ worked \/ closing \/ done \/ blocked/);

    const noExpect = runCli(['state', target, '--set', 'running']);
    assert.equal(noExpect.code, 1);
    assert.match(noExpect.stderr, /--expect/);

    const noSet = runCli(['state', target, '--expect', 'ready']);
    assert.equal(noSet.code, 1);
    assert.match(noSet.stderr, /--set/);

    assert.equal(readFile(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('--reason 写进 blocked 的理由；离开 blocked 时清掉旧理由', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);

    const blocked = runCli(['state', target, '--expect', 'ready', '--set', 'blocked', '--reason', '等人点头']);
    assert.equal(blocked.code, 0, blocked.stderr);
    assert.equal(parseDocument(readFile(target)).block.reason, '等人点头');

    const back = runCli(['state', target, '--expect', 'blocked', '--set', 'ready']);
    assert.equal(back.code, 0, back.stderr);
    assert.equal(parseDocument(readFile(target)).block.reason, null);
  } finally {
    workspace.cleanup();
  }
});

test('状态块缺 round：拒绝写（退出 1），不把 round 写成 null', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('broken.md');
    const broken = readFile(copyFixture('ready.md', workspace, 'source.md')).replace('round: 2\n', '');
    writeFile(target, broken);

    const result = runCli(['state', target, '--expect', 'ready', '--set', 'running']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /round/);
    assert.equal(readFile(target), broken);
  } finally {
    workspace.cleanup();
  }
});

test('closing → done 不是合法转移：退出 2，文件不变（done 只能在 worked 之后）', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    assert.equal(runCli(['state', target, '--expect', 'ready', '--set', 'running']).code, 0);
    assert.equal(runCli(['state', target, '--expect', 'running', '--set', 'worked']).code, 0);
    assert.equal(runCli(['state', target, '--expect', 'worked', '--set', 'closing']).code, 0);
    const before = readFile(target);

    const illegal = runCli(['state', target, '--expect', 'closing', '--set', 'done']);
    assert.equal(illegal.code, 2);
    assert.match(illegal.stderr, /不是合法转移/);
    assert.match(illegal.stderr, /closing/);
    assert.equal(readFile(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('清单还没清空就写 done：退出 2，文件不变', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    assert.equal(runCli(['state', target, '--expect', 'ready', '--set', 'running']).code, 0);
    assert.equal(runCli(['state', target, '--expect', 'running', '--set', 'worked']).code, 0);
    const before = readFile(target);

    const premature = runCli(['state', target, '--expect', 'worked', '--set', 'done']);
    assert.equal(premature.code, 2);
    assert.match(premature.stderr, /done 要求清单未勾为 0/);
    assert.equal(readFile(target), before);
  } finally {
    workspace.cleanup();
  }
});

test('--json 给出 previous / state / baseline', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const result = runCli(['state', target, '--expect', 'ready', '--set', 'running', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.previous, 'ready');
    assert.equal(payload.state, 'running');
    assert.match(payload.baseline, /^[0-9a-f]{16}$/);
  } finally {
    workspace.cleanup();
  }
});
