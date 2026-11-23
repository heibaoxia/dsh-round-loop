// 命令行面：六条命令、退出码封装、错误只写一行。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { copyFixture, ROOT, runCli, tempWorkspace } from './helpers.mjs';

const COMMAND_NAMES = ['adopt', 'check', 'status', 'tick', 'state', 'archive'];

test('--help 退出 0，六条命令各有一句说明，archive 写明是维护入口', () => {
  const result = runCli(['--help']);
  assert.equal(result.code, 0);
  for (const name of COMMAND_NAMES) {
    assert.match(result.stdout, new RegExp(`^\\s+${name}\\s+\\S`, 'm'), `缺命令 ${name}`);
  }
  assert.match(result.stdout, /维护入口/);
  assert.match(result.stdout, /0 通过 \/ 1 文档格式或内容错 \/ 2 声明与证据不符 \/ 3 需要人 \/ 4 并发冲突/);
});

test('每条命令都支持 --help，写明用法与退出码', () => {
  for (const name of COMMAND_NAMES) {
    const result = runCli([name, '--help']);
    assert.equal(result.code, 0, `${name} --help 退出码应为 0`);
    assert.match(result.stdout, new RegExp(`用法: round-loop ${name}`));
    assert.match(result.stdout, /退出码: 0/);
  }
});

test('没有参数时打印总帮助，退出 0', () => {
  const result = runCli([]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /round-loop —— 任务文档的命令行/);
});

test('不认识命令：退出 1，stderr 只有一行', () => {
  const result = runCli(['frobnicate', 'x.md']);
  assert.equal(result.code, 1);
  assert.equal(result.stderr.trim().split('\n').length, 1);
  assert.match(result.stderr, /不认识命令 frobnicate/);
});

test('读不到文件：退出 1，stderr 只有一行原因', () => {
  const result = runCli(['status', '/no/such.md']);
  assert.equal(result.code, 1);
  assert.equal(result.stderr.trim().split('\n').length, 1);
  assert.match(result.stderr, /ENOENT/);
});

test('--json 下即使命令失败，stdout 仍是一个可解析的 JSON 对象', () => {
  const result = runCli(['status', '/no/such.md', '--json']);
  assert.equal(result.code, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, false);
  assert.equal(payload.exitCode, 1);
  assert.match(payload.error, /ENOENT/);
});

test('adopt --json 失败时 stdout 只有一个 JSON 对象（不是两行）', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('no-checklist.md');
    fs.copyFileSync(path.join(ROOT, 'test', 'fixtures', 'no-checklist.md'), target);
    const result = runCli(['adopt', target, '--json']);
    assert.equal(result.code, 3);
    assert.equal(result.stdout.trim().split('\n').length, 1, `stdout 有 ${result.stdout.trim().split('\n').length} 行`);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.exitCode, 3);
    assert.equal(payload.ok, false);
    assert.match(payload.error, /需要人给一份清单/);
  } finally {
    workspace.cleanup();
  }
});

test('命令不认识的选项会被拒绝，不静悄悄忽略', () => {
  const workspace = tempWorkspace();
  try {
    const target = copyFixture('ready.md', workspace);
    const result = runCli(['status', target, '--dry-run']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /status 不认识选项 --dry-run/);
  } finally {
    workspace.cleanup();
  }
});

test('缺少文档路径时报用法，退出 1', () => {
  const result = runCli(['check']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /用法/);
});

test('adopt --help 写明 --items、suspect 与 ignoredItems，退出码说清 1/3', () => {
  const result = runCli(['adopt', '--help']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /--items <清单文件>/);
  assert.match(result.stdout, /一行一项/);
  assert.match(result.stdout, /suspect/);
  assert.match(result.stdout, /ignoredItems/);
  assert.match(result.stdout, /1 格式错、清单文件读不到或有空条目 \/ 3 需要人给清单/);
});

test('adopt 的 --items 需要值，缺值时报用法，退出 1', () => {
  const result = runCli(['adopt', 'x.md', '--items']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /--items 需要一个值/);
});

test('--version 打印版本', () => {
  const result = runCli(['--version']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^round-loop \d+\.\d+\.\d+/);
});

test('文档层不联网、不起子进程、不 import DSH', () => {
  const coreDir = path.join(ROOT, 'lib', 'core');
  const files = [
    path.join(ROOT, 'bin', 'round-loop.mjs'),
    path.join(ROOT, 'lib', 'fsutil.mjs'),
    ...fs.readdirSync(coreDir).map((name) => path.join(coreDir, name)),
  ];

  // 只拦「真的 import 了」的写法，不拦注释和帮助文本里提到的名字。
  const forbidden = [
    /from\s+['"](node:)?child_process['"]/,
    /require\(\s*['"](node:)?child_process['"]\s*\)/,
    /from\s+['"]node:(http|https|net|dgram|tls)['"]/,
    /from\s+['"][^'"]*dsh[^'"]*['"]/i,
    /\bfetch\s*\(/,
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(text, pattern, `${path.basename(file)} 里出现了 ${pattern}`);
    }
  }
  assert.ok(files.length >= 10, `应该扫到全部 core 文件，实际 ${files.length} 个`);
});
