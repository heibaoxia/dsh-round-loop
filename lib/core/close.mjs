// close：收尾那一拍的判定。只算不写；写之前 runner 会再持锁重读文档（CAS）。
//
//   有进展、活跃清单还有未勾项     → ready（round 加一，下一次基线就是归档后的累计量）
//   有进展、归档后清单清空         → done（配置了终验命令且没过时 → blocked，归档保留）
//   累计量没增加                   → blocked(false-done)，不重试
//   累计量回退                     → blocked(progress-regression)
//   连续多轮既没完成项也没计划项增 → blocked(idle-rounds)
//
// 「有进展」只看两个累计量：completedTotal 增加，或 planTotal 增加（新增未勾细化项）。
// 清单哈希只做指纹与并发保护。

import { DEFAULT_SETTINGS } from './decide.mjs';
import { reasonText } from './reasons.mjs';
import { progressOf, parseProgressBaseline, judgeProgress, formatProgressBaseline } from './progress.mjs';
import { planArchive } from './archive.mjs';

function blocked(reason, detail, extra = {}) {
  return {
    ok: false,
    to: 'blocked',
    reason,
    text: reasonText(reason),
    detail: detail ?? '',
    closeTransaction: false,
    ...extra,
  };
}

/**
 * @param {object} doc parseDocument 的结果
 * @param {{gate?: {configured: boolean, ok: boolean, code?: number, timedOut?: boolean}|null, settings?: object}} options
 * @returns {{ok: boolean, to: 'done'|'ready'|'blocked', reason?: string, round?: number, baseline?: string,
 *            progressBaseline?: string|null, closeTransaction: boolean, movedCount: number,
 *            progress?: object, extras?: object, session?: string, text?: string, detail?: string}}
 */
export function closeRound(doc, { gate = null, settings = {} } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const progress = progressOf(doc);
  const baseline = parseProgressBaseline(doc.block?.progressBaseline);
  const hashUnchanged = Boolean(doc.block?.baseline) && doc.block.baseline === doc.hash;
  // 活跃清单本来就是空的：没有「这一轮有没有推进」可判，直接看终验（清单清空就是完成条件）。
  const judgement =
    progress.activeTotal === 0
      ? { known: true, ok: true, reason: null, detail: '活跃清单为空', ...progress }
      : judgeProgress(progress, baseline, { hashUnchanged });

  if (!judgement.ok) {
    return blocked(judgement.reason, `这一轮没有可追踪的进展：${judgement.detail}`, { progress: judgement });
  }

  const plan = planArchive(doc);
  const movedCount = plan.moved.length;
  const remainingAfter = plan.remaining;
  const nextProgressBaseline = formatProgressBaseline({
    completedTotal: plan.archivedTotal,
    planTotal: plan.archivedTotal + plan.keptItems.length,
  });

  if (remainingAfter > 0) {
    const prevCompleted = Number(doc.block?.extras?.prevCompleted);
    const prevPlan = Number(doc.block?.extras?.prevPlan);
    const prevIdle = Number(doc.block?.extras?.idle ?? 0) || 0;
    const stalled =
      Number.isInteger(prevCompleted) &&
      prevCompleted >= 0 &&
      progress.completedTotal <= prevCompleted &&
      (!Number.isInteger(prevPlan) || progress.planTotal <= prevPlan);
    const idle = stalled ? prevIdle + 1 : 0;
    const extra = { extras: { idle, prevCompleted: progress.completedTotal, prevPlan: progress.planTotal } };
    if (idle >= s.idleRounds) {
      return blocked(
        'idle-rounds',
        `连续 ${idle} 轮既没增加完成项、也没新增计划项（停在 ${progress.completedTotal}/${progress.planTotal}）`,
        extra,
      );
    }
    return {
      ok: true,
      to: 'ready',
      round: Number(doc.block?.round ?? 0) + 1,
      baseline: plan.nextHash,
      progressBaseline: nextProgressBaseline,
      closeTransaction: true,
      movedCount,
      archivedTotal: plan.archivedTotal,
      remaining: remainingAfter,
      session: '',
      progress: judgement,
      text: `第 ${Number(doc.block?.round ?? 0) + 1} 轮`,
      ...extra,
    };
  }

  if (gate && gate.configured && !gate.ok) {
    const how = gate.timedOut ? '超时被杀' : `退出码 ${gate.code ?? '?'}`;
    return {
      ...blocked('gate-failed', `终验命令${how}`, { gate }),
      // 清单已经清空：归档保留，状态写成 blocked，下一轮不会重复做同一项。
      closeTransaction: true,
      movedCount,
      progressBaseline: null,
      progress: judgement,
    };
  }
  if (gate && gate.missing) {
    return {
      ...blocked('gate-failed', '终验命令跑不起来', { gate }),
      closeTransaction: true,
      movedCount,
      progressBaseline: null,
      progress: judgement,
    };
  }

  return {
    ok: true,
    to: 'done',
    closeTransaction: true,
    movedCount,
    archivedTotal: plan.archivedTotal,
    remaining: 0,
    progressBaseline: null,
    baseline: plan.nextHash,
    progress: judgement,
    text: '清单清空' + (gate?.configured ? '、终验通过' : ''),
  };
}
