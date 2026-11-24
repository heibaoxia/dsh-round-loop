// check 的退出码路径：0 通过 / 1 格式错 / 2 声明与证据不符。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  copyFixture,
  readFixture,
  runCli,
  taskDoc,
  tempWorkspace,
  writeFile,
} from './helpers.mjs';

test('三份夹具分别退出 0 / 1 / 2', () => {
  const workspace = tempWorkspace();
  try {
    const passPath = workspace.path('pass.md');
    writeFile(passPath, taskDoc({ items: ['- [ ] 一'] }));
    const pass = runCli(['check', passPath]);
    assert.equal(pass.code, 0, pass.stderr);
    assert.match(pass.stdout, /通过/);

    const format = runCli(['check', copyFixture('bad-format.md', workspace, 'format.md')]);
    assert.equal(format.code, 1);
    assert.match(format.stderr, /缺少小节 ## 清单/);

    const mismatch = runCli(['check', copyFixture('mismatch.md', workspace, 'mismatch.md')]);
    assert.equal(mismatch.code, 2);
    assert.match(mismatch.stderr, /done 只能在 worked 之后/);
  } finally {
    workspace.cleanup();
  }
});

test('format: 1 旧文档：退出 1，说明只接受 format: 2，文件一个字节都不动', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const before = fs.readFileSync(target);
    const mtime = fs.statSync(target).mtimeMs;
    const result = runCli(['check', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /format: 1/);
    assert.match(result.stderr, /只接受 format: 2/);
    assert.equal(fs.readFileSync(target).equals(before), true, 'check 不改旧文档');
    assert.equal(fs.statSync(target).mtimeMs, mtime, 'check 不碰 mtime');
  } finally {
    workspace.cleanup();
  }
});

test('format: 99 退出 1，并说明只认识哪个版本', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('format99.md');
    writeFile(target, readFixture('ready.md').replace('format: 1', 'format: 99'));
    const result = runCli(['check', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /format: 99 不认识/);
    assert.match(result.stderr, /format: 2/);
  } finally {
    workspace.cleanup();
  }
});

test('state: in-progress 退出 1，并列出六个合法状态', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('inprogress.md');
    writeFile(target, readFixture('ready.md').replace('state: ready', 'state: in-progress'));
    const result = runCli(['check', target]);
    assert.equal(result.code, 1);
    for (const state of ['ready', 'running', 'worked', 'closing', 'done', 'blocked']) {
      assert.match(result.stderr, new RegExp(state));
    }
  } finally {
    workspace.cleanup();
  }
});

test('worked 但清单哈希没动 → 退出 2（假完成）', () => {
  const workspace = tempWorkspace();
  try {
    const text = taskDoc({ state: 'worked', round: 2, items: ['- [x] 一', '- [ ] 二'] });
    const target = workspace.path('fake.md');
    writeFile(target, text);

    // baseline 先按当前清单算出来，等价于「这一轮一个字没动」
    const statusJson = runCli(['status', target, '--json']);
    const hash = JSON.parse(statusJson.stdout).hash;
    writeFile(target, text.replace('round: 2', `round: 2\nbaseline: ${hash}`));

    const result = runCli(['check', target]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /没有推进/);
  } finally {
    workspace.cleanup();
  }
});

test('worked 但没有 baseline：退出 0，但给一条「判不了有没有推进」的提醒', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('no-baseline.md');
    writeFile(target, taskDoc({ state: 'worked', round: 2, items: ['- [x] 一', '- [ ] 二'] }));
    const result = runCli(['check', target]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /没有 baseline/);
  } finally {
    workspace.cleanup();
  }
});

test('--prev 比单调约束：未勾项消失退出 2，--allow-remove 放行后退出 0', () => {
  const workspace = tempWorkspace();
  try {
    const prev = workspace.path('prev.md');
    writeFile(prev, taskDoc({ items: ['- [x] 一', '- [ ] 二', '- [ ] 三'] }));

    const next = workspace.path('next.md');
    writeFile(next, taskDoc({ items: ['- [x] 一', '- [ ] 二'] }));

    const strict = runCli(['check', next, '--prev', prev]);
    assert.equal(strict.code, 2);
    assert.match(strict.stderr, /整条消失/);

    const allowed = runCli(['check', next, '--prev', prev, '--allow-remove']);
    assert.equal(allowed.code, 0, allowed.stderr);
  } finally {
    workspace.cleanup();
  }
});

test('--json 输出退出码与问题列表，字段可 JSON.parse', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('mismatch.md', workspace);
    const result = runCli(['check', target, '--json']);
    assert.equal(result.code, 2);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.exitCode, 2);
    assert.equal(payload.state, 'done');
    assert.ok(Array.isArray(payload.problems));
    assert.ok(payload.problems.some((problem) => problem.code === 'DONE_WITH_OPEN_ITEMS'));
    assert.equal(payload.remaining, 3);
  } finally {
    workspace.cleanup();
  }
});
