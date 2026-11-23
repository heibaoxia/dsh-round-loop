// 测试公用的东西：跑 CLI、开临时目录、造任务文档。

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const CLI = path.join(ROOT, 'bin', 'round-loop.mjs');
export const FIXTURES = path.join(ROOT, 'test', 'fixtures');

export function fixturePath(name) {
  return path.join(FIXTURES, name);
}

export function readFixture(name) {
  return fs.readFileSync(fixturePath(name), 'utf8');
}

export function runCli(args, options = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function tempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-loop-test-'));
  return {
    dir,
    path: (name) => path.join(dir, name),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function copyFixture(name, workspace, as = name) {
  const target = workspace.path(as);
  fs.copyFileSync(fixturePath(name), target);
  return target;
}

export function readFile(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

export function writeFile(filePath, text) {
  fs.writeFileSync(filePath, text, 'utf8');
}

export function fileHash(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function fileFootprint(filePath) {
  const stat = fs.statSync(filePath);
  return { size: stat.size, mtimeMs: stat.mtimeMs, hash: fileHash(filePath) };
}

export function stateBlock({
  format = 2,
  state = 'ready',
  round = 1,
  baseline = null,
  progressBaseline = null,
  archiveHash = null,
  reason = null,
  owner = null,
} = {}) {
  const fields = [`format: ${format}`, `state: ${state}`, `round: ${round}`];
  if (baseline) fields.push(`baseline: ${baseline}`);
  if (progressBaseline) fields.push(`progressBaseline: ${progressBaseline}`);
  if (archiveHash) fields.push(`archiveHash: ${archiveHash}`);
  if (reason) fields.push(`reason: ${reason}`);
  if (owner) fields.push(`owner: ${owner}`);
  return ['<!-- round-loop', ...fields, '-->'].join('\n');
}

/** 造一份任务文档：默认 v2 五段；format: 1 时只给四段（只读兼容夹具）。 */
export function taskDoc({ items = ['- [ ] 一', '- [x] 二'], archive = [], format = 2, ...blockFields } = {}) {
  const lines = [
    stateBlock({ format, ...blockFields }),
    '',
    '## 目标',
    '',
    '- 测试夹具。',
    '',
    '## 清单',
    '',
    ...items,
    '',
  ];
  if (Number(format) === 2) lines.push('## 已归档', '', ...archive, '');
  lines.push('## 轮次记录', '', '- 2026-11-21 15:00 夹具', '');
  return lines.join('\n');
}

/** 文档里「除某一行外，其余行逐字节不变」。返回变化行的下标（0-based）。 */
export function changedLineIndices(beforeText, afterText) {
  const before = beforeText.split('\n');
  const after = afterText.split('\n');
  if (before.length !== after.length) return { lengthChanged: true, indices: [] };
  const indices = [];
  before.forEach((line, index) => {
    if (line !== after[index]) indices.push(index);
  });
  return { lengthChanged: false, indices };
}
