// 状态块：解析、渲染、合法性、round-trip。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseDoc,
  renderStateBlock,
  validateStateBlock,
  stateFieldsEqual,
  STATES,
  AGENT_TRANSITIONS,
  isAgentTransition,
} from '../lib/core/state-block.mjs';
import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { readFile, readFixture, runCli, taskDoc, tempWorkspace, writeFile } from './helpers.mjs';
import { makeDoc, makeRunner, tempDir } from './runner-helpers.mjs';

const codes = (problems) => problems.map((problem) => problem.code);

test('少字段：缺 round 时判 ROUND_MISSING（格式错，退出码 1）', () => {
  const model = parseDoc('<!-- round-loop\nformat: 1\nstate: ready\n-->');
  assert.equal(model.found, true);
  assert.equal(model.format, 1);
  assert.equal(model.state, 'ready');
  assert.equal(model.round, null);
  const problems = validateStateBlock(model);
  assert.deepEqual(codes(problems), ['ROUND_MISSING']);
  assert.equal(problems[0].exitCode, 1);
});

test('多未知字段：记进 extras，判定不受影响', () => {
  const model = parseDoc('<!-- round-loop\nformat: 1\nstate: ready\nround: 2\nnote: 随手写的\n-->');
  assert.equal(model.extras.note, '随手写的');
  const problems = validateStateBlock(model);
  assert.deepEqual(problems, []);
});

test('BOM 与前后空行都允许', () => {
  const withBom = parseDoc('\ufeff<!-- round-loop\nformat: 1\nstate: ready\nround: 1\n-->');
  assert.equal(withBom.found, true);
  assert.equal(withBom.hasBom, true);
  assert.equal(withBom.round, 1);

  const withBlankLines = parseDoc('\n\n  \n<!-- round-loop\nformat: 1\nstate: done\nround: 9\n-->\n正文');
  assert.equal(withBlankLines.found, true);
  assert.equal(withBlankLines.state, 'done');
  assert.match(withBlankLines.rest, /\n正文$/);
});

test('没有状态块：found=false，rest 是全文', () => {
  const text = '# 标题\n\n随便写点东西。\n';
  const model = parseDoc(text);
  assert.equal(model.found, false);
  assert.equal(model.rest, text);
  assert.deepEqual(codes(validateStateBlock(model)), ['STATE_BLOCK_MISSING']);
});

test('别人的 HTML 注释不算状态块', () => {
  const model = parseDoc('<!-- prettier-ignore -->\n# 标题\n');
  assert.equal(model.found, false);
});

test('parse → render → parse：六个判定字段完全相等', () => {
  const original = [
    '<!-- round-loop',
    'format: 1',
    'state: worked',
    'round: 7',
    'owner: lead',
    'session: session-abc',
    'baseline: 0123456789abcdef',
    'reason: 等人复核',
    'updated: 2026-11-21T07:00:00.000Z',
    '-->',
  ].join('\n');
  const parsed = parseDoc(original);
  const rendered = renderStateBlock(parsed);
  const reparsed = parseDoc(rendered);
  assert.equal(stateFieldsEqual(parsed, reparsed), true);
  assert.equal(reparsed.reason, '等人复核');
  assert.equal(reparsed.updated, '2026-11-21T07:00:00.000Z');
  assert.equal(parsed.rest, reparsed.rest);
});

test('render 保留不认识的字段', () => {
  const model = parseDoc('<!-- round-loop\nformat: 1\nstate: ready\nround: 1\nnote: x\n-->');
  const rendered = renderStateBlock(model);
  assert.match(rendered, /^note: x$/m);
});

test('format: 99 判 FORMAT_UNSUPPORTED，并说明只认识哪些版本', () => {
  const model = parseDoc('<!-- round-loop\nformat: 99\nstate: ready\nround: 1\n-->');
  const problems = validateStateBlock(model);
  assert.deepEqual(codes(problems), ['FORMAT_UNSUPPORTED']);
  assert.equal(problems[0].exitCode, 1);
  assert.match(problems[0].message, /format: 1/);
});

test('state: in-progress 判 STATE_INVALID，并列出六个合法值', () => {
  const model = parseDoc('<!-- round-loop\nformat: 1\nstate: in-progress\nround: 1\n-->');
  const problems = validateStateBlock(model);
  assert.deepEqual(codes(problems), ['STATE_INVALID']);
  assert.equal(problems[0].exitCode, 1);
  for (const state of STATES) assert.match(problems[0].message, new RegExp(state));
});

test('四段齐全的 v1 文档 check 退出 1（当前只跑 v2）', () => {
  const doc = parseDocument(readFixture('ready.md'));
  const result = checkDocument(doc);
  assert.equal(result.exitCode, 1);
  assert.ok(result.problems.some((problem) => problem.code === 'FORMAT_NOT_CURRENT'));
  assert.equal(result.counts.total, 5);
  assert.equal(result.counts.done, 2);
});

test('执行方只有两个写权限：running → worked、worked → done', () => {
  assert.deepEqual(
    AGENT_TRANSITIONS.map(([from, to]) => `${from}->${to}`),
    ['running->worked', 'worked->done'],
  );
  assert.equal(isAgentTransition('running', 'worked'), true);
  assert.equal(isAgentTransition('worked', 'done'), true);
  // 越权：直写 done、从 closing 写任何东西、把 worked 改回去
  assert.equal(isAgentTransition('running', 'done'), false);
  assert.equal(isAgentTransition('closing', 'done'), false);
  assert.equal(isAgentTransition('worked', 'ready'), false);
  assert.equal(isAgentTransition('blocked', 'ready'), false);
});

test('缩进子项不算清单项，只记一条提醒', () => {
  const doc = parseDocument(readFixture('indented.md'));
  assert.equal(doc.counts.total, 2);
  assert.equal(doc.checklist.warnings.length, 2);
  assert.match(doc.checklist.warnings[0].message, /缩进子项/);
});
test('progressBaseline 与 archiveHash：解析、渲染、round-trip 都保留', () => {
  const original = [
    '<!-- round-loop',
    'format: 2',
    'state: running',
    'round: 3',
    'baseline: 0123456789abcdef',
    'progressBaseline: 4/9',
    'archiveHash: fedcba9876543210',
    '-->',
  ].join('\n');
  const parsed = parseDoc(original);
  assert.equal(parsed.progressBaseline, '4/9');
  assert.equal(parsed.archiveHash, 'fedcba9876543210');

  const rendered = renderStateBlock(parsed);
  const reparsed = parseDoc(rendered);
  assert.equal(reparsed.progressBaseline, '4/9');
  assert.equal(reparsed.archiveHash, 'fedcba9876543210');
  assert.equal(stateFieldsEqual(parsed, reparsed), true);
  assert.match(rendered, /^progressBaseline: 4\/9$/m);
  assert.match(rendered, /^archiveHash: fedcba9876543210$/m);
});

test('进度字段坏格式：validateStateBlock 判格式错（退出码 1）', () => {
  const badProgress = parseDoc('<!-- round-loop\nformat: 2\nstate: ready\nround: 1\nprogressBaseline: abc\n-->');
  assert.deepEqual(codes(validateStateBlock(badProgress)), ['PROGRESS_BASELINE_MALFORMED']);

  const badArchive = parseDoc('<!-- round-loop\nformat: 2\nstate: ready\nround: 1\narchiveHash: 不是真哈希\n-->');
  assert.deepEqual(codes(validateStateBlock(badArchive)), ['ARCHIVE_HASH_MALFORMED']);

  const good = parseDoc('<!-- round-loop\nformat: 2\nstate: ready\nround: 1\nprogressBaseline: 0/0\narchiveHash: 0123456789abcdef\n-->');
  assert.deepEqual(validateStateBlock(good), []);
});

test('写 running → running 且显式给基线：两个进度字段与清单指纹逐字不变', () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', {
      state: 'running',
      round: 2,
      items: ['- [ ] 一'],
      baseline: '1111111111111111',
      progressBaseline: '1/3',
      archiveHash: '2222222222222222',
    });
    const { runner } = makeRunner({ configDir: workspace.configDir });
    const written = runner._internal.writeState(docPath, {
      expect: 'running',
      to: 'running',
      baseline: '1111111111111111',
      progressBaseline: '1/3',
      archiveHash: '2222222222222222',
    });
    assert.equal(written.ok, true, written.message);
    const after = parseDocument(readFile(docPath));
    assert.equal(after.block.progressBaseline, '1/3');
    assert.equal(after.block.archiveHash, '2222222222222222');
    assert.equal(after.block.baseline, '1111111111111111');
  } finally {
    workspace.cleanup();
  }
});

test('坏字段 fixture 的 check 退出 1，并指出字段名', () => {
  const workspace = tempWorkspace();
  try {
    const target = workspace.path('bad-progress.md');
    writeFile(
      target,
      taskDoc({ items: ['- [ ] 一'] }).replace('round: 1', 'round: 1\nprogressBaseline: abc'),
    );
    const result = runCli(['check', target]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /progressBaseline/);

    const badArchive = workspace.path('bad-archive.md');
    writeFile(
      badArchive,
      taskDoc({ items: ['- [ ] 一'] }).replace('round: 1', 'round: 1\narchiveHash: 不是真哈希'),
    );
    const archive = runCli(['check', badArchive]);
    assert.equal(archive.code, 1);
    assert.match(archive.stderr, /archiveHash/);
  } finally {
    workspace.cleanup();
  }
});
