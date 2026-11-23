#!/usr/bin/env node
// 真文档回归：拿一份真实的大文档，量 adopt / check / status 在它身上到底做什么。
//
// 用法：node test/manual/real-doc-regression.mjs [源文档路径]
//
// 这份脚本只读源文档，所有动作都在临时目录的副本上做。两条路：
//
//   ① 原样的副本（原文里一条 - [ ] / - [x] 都没有）：
//      adopt 必须退出 3、不写盘 —— 清单是唯一进度源，没人给清单就不动手。
//
//   ② 副本 + 一份「人给的清单」：
//      清单从原文自己的清账清单表（1.4 的记分牌）机械转写：编号 + 「状态」列。
//      状态里出现「已结案 / 已归档 / 已收口」记 [x]，其余记 [ ]。
//      adopt 只负责插入四段、原样复用这份清单；check / status 随后必须能读。
//
// 这份脚本不碰源文件，也不把清单写回源文件。

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CLI = path.join(ROOT, 'bin', 'round-loop.mjs');
const DEFAULT_SOURCE = 'F:\\project\\agent-forge\\project-docs\\engineering\\code-health-plan.md';

const source = process.argv[2] ?? DEFAULT_SOURCE;
if (!fs.existsSync(source)) {
  console.error(`找不到源文档：${source}`);
  process.exit(1);
}

const out = (line = '') => process.stdout.write(`${line}\n`);
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
const run = (args) => {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout.trimEnd(), stderr: result.stderr.trimEnd() };
};

const sourceText = fs.readFileSync(source, 'utf8');
const sourceHash = sha256(sourceText);
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'round-loop-real-doc-'));
const pristine = path.join(workdir, 'plan.pristine.md');
const augmented = path.join(workdir, 'plan.with-human-checklist.md');

fs.writeFileSync(pristine, sourceText, 'utf8');

function countCheckboxLines(text) {
  return text.split('\n').filter((line) => /^- \[[ xX]\]/.test(line)).length;
}

/** 从 1.4 的清账清单表里转写清单项：`| 编号 | ... | 状态 |`。 */
function transcribeScoreboard(text) {
  const items = [];
  const rows = [];
  text.split('\n').forEach((line, index) => {
    const match = /^\|\s*(C-\d+)\s*\|/.exec(line);
    if (!match) return;
    const cells = line.split('|').map((cell) => cell.trim());
    const status = cells[cells.length - 2] ?? '';
    const closed = /已结案|已归档|已收口/.test(status);
    items.push(`- [${closed ? 'x' : ' '}] ${match[1]}（${status.replaceAll('*', '').slice(0, 24).trim()}）`);
    rows.push({ id: match[1], line: index + 1, closed });
  });
  return { items, rows };
}

const { items, rows } = transcribeScoreboard(sourceText);
const lines = sourceText.split('\n');
const lineCount = sourceText.endsWith('\n') ? lines.length - 1 : lines.length;
const total = {
  lines: lineCount,
  bytes: Buffer.byteLength(sourceText, 'utf8'),
  checkboxes: countCheckboxLines(sourceText),
  scoreboardRows: rows.length,
};

// ② 副本 + 人给的清单（清单作为正文追加在末尾，adopt 会原样复用这一段）
const checklistHeading = '## 清单（人给的：机器转写自 1.4 清账清单的「状态」列）';
const augmentedText = [
  sourceText.trimEnd(),
  '',
  checklistHeading,
  '',
  ...items,
  '',
].join('\n');
fs.writeFileSync(augmented, augmentedText, 'utf8');

out('=== 源文档 ===');
out(`路径：${source}`);
out(`字节：${total.bytes}；行数：${total.lines}；- [ ] / - [x] 行数：${total.checkboxes}`);
out(`1.4 记分牌行数：${total.scoreboardRows}（转写规则：状态含「已结案 / 已归档 / 已收口」记 [x]，其余 [ ]）`);
out(`转写结果：${items.filter((item) => item.startsWith('- [x]')).length} 勾 / ${items.length} 项`);
out(`源文档指纹：${sourceHash}（本次全程只读）`);
out();

out('=== ① 原样的副本：adopt --dry-run ===');
const pristineBefore = sha256(fs.readFileSync(pristine, 'utf8'));
const dryRunPristine = run(['adopt', pristine, '--dry-run']);
const pristineAfter = sha256(fs.readFileSync(pristine, 'utf8'));
out(`退出码：${dryRunPristine.code}`);
out(`stdout：${dryRunPristine.stdout || '（空）'}`);
out(`stderr：${dryRunPristine.stderr}`);
out(`副本指纹：${pristineBefore} → ${pristineAfter}（${pristineBefore === pristineAfter ? '未变' : '变了！'}）`);
out();

out('=== ② 副本 + 人给的清单 ===');
const diffRun = run(['adopt', augmented, '--dry-run', '--json']);
if (diffRun.code !== 0) {
  out(`adopt --dry-run 退出码 ${diffRun.code}：${diffRun.stderr}`);
} else {
  const payload = JSON.parse(diffRun.stdout);
  const diffLines = payload.diff.split('\n');
  const body = diffLines.filter((line) => !line.startsWith('--- ') && !line.startsWith('+++ '));
  out(`adopt --dry-run：退出码 0；清单 ${payload.checklist.count} 条，来自第 ${payload.checklist.startLine} 行；插入小节 ${payload.insertedSections.join(' / ')}`);
  out(
    `diff 摘要：${body.length} 行正文（新增 ${body.filter((line) => line.startsWith('+')).length}，` +
      `删除 ${body.filter((line) => line.startsWith('-')).length}，上下文 ${body.filter((line) => line.startsWith(' ')).length}）`,
  );
  out('diff 前 3 个 @@ 头：');
  for (const line of diffLines.filter((entry) => entry.startsWith('@@')).slice(0, 3)) out(`  ${line}`);
}

const adopt = run(['adopt', augmented]);
out(`adopt（落盘）：退出码 ${adopt.code}；${adopt.stdout}`);
if (adopt.stderr) out(`  stderr：${adopt.stderr}`);

const check = run(['check', augmented]);
out(`check：退出码 ${check.code}；${check.stdout || check.stderr}`);

const status = run(['status', augmented, '--json']);
const statusPayload = JSON.parse(status.stdout);
out(
  `status --json：state=${statusPayload.state} round=${statusPayload.round} ` +
    `total=${statusPayload.total} done=${statusPayload.done} remaining=${statusPayload.remaining} hash=${statusPayload.hash}`,
);

const afterAdopt = fs.readFileSync(augmented, 'utf8');
out(`落盘后原文是否逐字节保留：${afterAdopt.endsWith(augmentedText) ? '是（副本整段沉在插入内容之后）' : '否'}`);
const historyBefore = (sourceText.match(/^## 本轮更新/gm) ?? []).length;
const historyAfter = (afterAdopt.match(/^## 本轮更新/gm) ?? []).length;
out(`原文的「## 本轮更新」历史段落：${historyBefore} 段 → 落盘后 ${historyAfter} 段（${historyBefore === historyAfter ? '原样留在正文里，没有进 ## 轮次记录' : '对不上！'}）`);
out(`临时目录：${workdir}`);
out();
out('=== 结论 ===');
out(`① 原样副本：adopt 退出 ${dryRunPristine.code}（0 = 写成 / 3 = 需要人给清单），副本未变：${pristineBefore === pristineAfter}`);
out(`② 人给清单的副本：adopt 退出 ${adopt.code}，check 退出 ${check.code}，status 报 ${statusPayload.done}/${statusPayload.total}`);
out(`源文档未被修改：${sha256(fs.readFileSync(source, 'utf8')) === sourceHash}`);
