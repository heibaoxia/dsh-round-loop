// decide：纯函数。看一眼文档模型，决定这一拍做什么。
//
// 六个状态各有一条出口，没有「默认再试一次」这种兜底：
//   ready   → open（开一轮）｜block（到上限 / 空转 / 写不进）
//   running → wait｜block（单轮超时）
//   worked  → closing（安静了）｜wait｜block（没有可追踪的进展）
//   closing → judge（收尾回合也安静了）｜wait
//   done    → noop
//   blocked → noop（停住之后不自己起来，恢复只能靠人）
//
// 不读文档正文、不看模型说了什么：输入的 view 里只有状态块、清单与归档计数、以及「多久没动静」。

import { reasonText } from './reasons.mjs';
import { judgeProgress, parseProgressBaseline } from './progress.mjs';

export const DECIDE_KINDS = Object.freeze(['open', 'wait', 'closing', 'judge', 'block', 'noop']);

export const DEFAULT_SETTINGS = Object.freeze({
  settleSeconds: 60,
  maxRounds: 20,
  maxRoundMinutes: 360,
  idleRounds: 2,
  writeFailMs: 60_000,
});

function block(reason, detail) {
  return { kind: 'block', reason, text: reasonText(reason), detail: detail ?? '' };
}

function seconds(ms) {
  return Math.max(0, Math.round(Number(ms || 0) / 1000));
}

/**
 * @param {object} view 文档模型 + 观测量，见 lib/runner.mjs 的 viewOf()
 * @param {number} nowMs 现在（毫秒）
 * @param {object} settings 已合并默认值的设置
 * @returns {{kind: string, reason?: string, text?: string, detail?: string, why?: string}}
 */
export function decide(view = {}, nowMs = Date.now(), settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const state = view.state ?? null;

  if (!state) return { kind: 'noop', why: '没有状态块' };
  if (state === 'done') return { kind: 'noop', why: 'done：不再开任何对话' };
  if (state === 'blocked') return { kind: 'noop', why: 'blocked：停住等人，不自己起来' };

  // 写不进文档超过窗口：这时连 blocked 都可能写不进去，交给 runner 记一条面板可见的备注。
  if (Number.isFinite(view.writeFailedForMs) && view.writeFailedForMs >= s.writeFailMs) {
    return block('write-fail', `状态写不进文档已经 ${seconds(view.writeFailedForMs)} 秒`);
  }

  const idleMs = Math.max(0, Number(view.idleMs ?? 0));

  if (state === 'ready') {
    const round = Number(view.round ?? 0);
    if (round >= s.maxRounds) {
      return block('max-rounds', `已经跑完 ${round} 轮，上限是 ${s.maxRounds} 轮，清单还有 ${view.remaining ?? '?'} 项`);
    }
    const idleRounds = Number(view.extras?.idle ?? 0) || 0;
    if (idleRounds >= s.idleRounds) {
      return block('idle-rounds', `连续 ${idleRounds} 轮清单没前进`);
    }
    return { kind: 'open', why: `ready 第 ${round + 1} 轮` };
  }

  if (state === 'running') {
    if (idleMs > s.maxRoundMinutes * 60_000) {
      return block('round-timeout', `这一轮已经 ${Math.round(idleMs / 60_000)} 分钟没有任何变化`);
    }
    return { kind: 'wait', why: 'running：等它把状态写成 worked' };
  }

  if (state === 'worked') {
    // 假完成一击停：两个累计量都没增加就不发第二句，也不重试。
    // 活跃清单本来就是空的（例如上一轮收尾事务还没跑）时没有「进展」可判，交给收尾分支。
    const judgement =
      Number(view.total ?? -1) === 0
        ? { ok: true, reason: null, detail: '活跃清单为空' }
        : judgeProgress(
            { completedTotal: view.completedTotal, planTotal: view.planTotal },
            parseProgressBaseline(view.progressBaseline),
            { hashUnchanged: Boolean(view.baseline) && view.baseline === view.hash },
          );
    if (!judgement.ok) {
      return block(judgement.reason ?? 'false-done', judgement.detail);
    }
    if (idleMs >= s.settleSeconds * 1000) return { kind: 'closing', why: `安静了 ${seconds(idleMs)} 秒` };
    return { kind: 'wait', why: `worked：等安静（${s.settleSeconds} 秒）` };
  }

  if (state === 'closing') {
    if (idleMs >= s.settleSeconds * 1000) return { kind: 'judge', why: `收尾回合安静了 ${seconds(idleMs)} 秒` };
    return { kind: 'wait', why: `closing：等回写安静（${s.settleSeconds} 秒）` };
  }

  return { kind: 'noop', why: `不认识的状态 ${state}` };
}
