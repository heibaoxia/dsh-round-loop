// state：写状态。必须带上看它时的旧状态做比较交换（CAS）。
//
// 旧值对不上 → 退出码 4，文件一个字节都不动。
// 写 running 时顺手把 baseline 更新成当前清单哈希（新一轮从这里开始算「有没有推进」）。
// 转移表只有一张，在 transition.mjs：CLI 与 runner 都走它，人这一侧口径是 actor: 'human'。

import { STATES, renderStateBlock, validateStateBlock } from './state-block.mjs';
import { transition } from './transition.mjs';
import { blockRange } from './doc.mjs';
import { progressOf, formatProgressBaseline } from './progress.mjs';

// 状态块缺字段 / 格式不认识 / 状态自造 / round 不合法：拒绝写，免得把块写得更坏。
// baseline 只是「上一轮有没有推进」的依据，写 running 时会刷掉，所以它不合法不挡写入。
const HARD_BLOCK_CODES = new Set([
  'STATE_BLOCK_MISSING',
  'STATE_BLOCK_UNCLOSED',
  'STATE_FIELD_UNPARSABLE',
  'STATE_FIELD_NOT_INTEGER',
  'FORMAT_MISSING',
  'FORMAT_UNSUPPORTED',
  'STATE_MISSING',
  'STATE_INVALID',
  'ROUND_MISSING',
  'ROUND_INVALID',
]);

/**
 * @param {object} doc parseDocument 的结果
 * @param {{expect: string, set: string, reason?: string, now?: Date, actor?: 'human'|'plugin',
 *          owner?: string, session?: string, round?: number, baseline?: string|null,
 *          extras?: object}} options
 */
export function setStateDocument(doc, {
  expect,
  set,
  reason,
  now = new Date(),
  actor = 'human',
  owner,
  session,
  round,
  baseline,
  progressBaseline,
  archiveHash,
  extras,
} = {}) {
  if (expect === undefined || expect === null || expect === '') {
    return { ok: false, exitCode: 1, message: 'state 需要 --expect <旧状态>（写入必须带旧值）' };
  }
  if (set === undefined || set === null || set === '') {
    return { ok: false, exitCode: 1, message: 'state 需要 --set <新状态>' };
  }
  if (!STATES.includes(set)) {
    return { ok: false, exitCode: 1, message: `--set 只接受 ${STATES.join(' / ')}，收到 ${set}` };
  }
  if (!doc.block.found) {
    return { ok: false, exitCode: 1, message: '缺少状态块，先跑 adopt（或在模板里写好状态块）' };
  }

  const blockProblems = validateStateBlock(doc.block).filter((problem) => HARD_BLOCK_CODES.has(problem.code));
  if (blockProblems.length > 0) {
    return {
      ok: false,
      exitCode: 1,
      message: `状态块不合法，先修它或跑 adopt：${blockProblems.map((problem) => problem.message).join('；')}`,
    };
  }

  if (doc.block.state !== expect) {
    return {
      ok: false,
      exitCode: 4,
      message: `并发冲突：--expect ${expect}，文件里是 ${doc.block.state}，未写盘`,
      actual: doc.block.state,
    };
  }

  // 写 running 时顺手把两个进度字段刷成当前值：新一轮从这里算「有没有推进」。
  // 其它转移只在调用方显式给出时改写（传 null 表示清掉）。
  const progress = progressOf(doc);
  const nextProgressBaseline =
    progressBaseline !== undefined
      ? progressBaseline
      : set === 'running'
        ? formatProgressBaseline(progress)
        : undefined;
  const nextArchiveHash = archiveHash !== undefined ? archiveHash : set === 'running' ? doc.archiveHash : undefined;

  const step = transition(
    doc.block,
    {
      to: set,
      actor,
      reason,
      owner,
      session,
      round,
      baseline: set === 'running' ? (baseline !== undefined ? baseline : doc.hash) : baseline,
      progressBaseline: nextProgressBaseline,
      archiveHash: nextArchiveHash,
      extras,
    },
    { now, remaining: doc.counts.remaining },
  );
  if (!step.ok) {
    return { ok: false, exitCode: step.exitCode, message: step.message, actual: doc.block.state };
  }

  const range = blockRange(doc);
  const rendered = renderStateBlock(step.block, { eol: doc.eol });
  const text = doc.text.slice(0, range.start) + rendered + doc.text.slice(range.end);

  return {
    ok: true,
    exitCode: 0,
    text,
    previous: doc.block.state,
    state: set,
    round: step.block.round,
    baseline: step.block.baseline,
    progressBaseline: step.block.progressBaseline,
    archiveHash: step.block.archiveHash,
    reason: step.block.reason,
  };
}
