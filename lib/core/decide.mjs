// decide：纯函数。看一眼文档模型，决定这一拍做什么。
//
// 六个状态各有一条出口，没有「默认再试一次」这种兜底：
//   ready   → open（开一轮）｜wait（工作时间窗口外）｜block（到上限 / 空转 / 写不进）
//   running → wait｜block（单轮超时）
//   worked  → closing（安静了、外部条件也满足了）｜wait｜block（安静后仍没有可追踪的进展 / 条件坏了 / 等太久）
//   closing → judge（收尾回合也安静了）｜wait
//   done    → noop
//   blocked → noop（停住之后不自己起来，恢复只能靠人）
//
// 不读文档正文、不看模型说了什么：输入的 view 里只有状态块、清单与归档计数、以及「多久没动静」。
// 外部等待（wait）也只进来看一个已经判好的结果（view.wait），decide 自己不跑命令。

import { reasonText } from './reasons.mjs';
import { judgeProgress, parseProgressBaseline } from './progress.mjs';

export const DECIDE_KINDS = Object.freeze(['open', 'wait', 'closing', 'judge', 'block', 'noop']);

export const DEFAULT_SETTINGS = Object.freeze({
  settleSeconds: 60,
  maxRounds: 20,
  maxRoundMinutes: 360,
  idleRounds: 2,
  writeFailMs: 60_000,
  // 外部等待最多等多久：超过就 blocked(wait-timeout)，不硬等（设计 D3 的另一半）。
  waitTimeoutMinutes: 720,
});

/** 外部等待只有这三种结论：还在等 / 已满足 / 条件坏了。 */
export const WAIT_STATE = Object.freeze({
  NONE: 'none',
  WAITING: 'waiting',
  SATISFIED: 'satisfied',
  BROKEN: 'broken',
});

/**
 * 一条等待命令跑完之后算什么（纯函数，设计 D3：退出码三档）。
 *
 *   0        → satisfied：外部事件已经完成；
 *   1        → waiting：还没完成，继续等，不改状态；
 *   其他、超时、起不来 → broken：条件本身坏了，立刻停，不硬等。
 *
 * 「跑不起来」由调用方翻译成 missing（spawn 抛错）；超时由调用方给 timedOut。
 */
export function classifyWait(result = {}) {
  if (!result || result.configured === false) {
    return { state: WAIT_STATE.SATISFIED, ok: true, broken: false };
  }
  if (result.missing === true) return { state: WAIT_STATE.BROKEN, ok: false, broken: true };
  if (result.timedOut === true) return { state: WAIT_STATE.BROKEN, ok: false, broken: true };
  const code = result.code === null || result.code === undefined ? null : Number(result.code);
  if (code === 0) return { state: WAIT_STATE.SATISFIED, ok: true, broken: false };
  if (code === 1) return { state: WAIT_STATE.WAITING, ok: false, broken: false };
  return { state: WAIT_STATE.BROKEN, ok: false, broken: true };
}

/**
 * 面板与 decide 共用的等待视图。record 是 runner 内存里的观测（命令、起始时间、上次退出码）；
 * 命令原文跟文档里的对不上就当没有观测 —— 换了一条命令，旧结论不许冒充新结论。
 *
 * @param {{command?: string, record?: object|null, nowMs?: number}} input
 * @returns {{configured: boolean, ok: boolean, broken: boolean, state: string, command: string,
 *            waitedMs: number, since: number, lastCode: number|null, lastAt: number,
 *            timedOut: boolean, lastLines: string[], detail: string}}
 */
export function waitViewOf({ command = '', record = null, nowMs = Date.now() } = {}) {
  const text = String(command ?? '').trim();
  if (!text) {
    return {
      configured: false,
      ok: true,
      broken: false,
      state: WAIT_STATE.NONE,
      command: '',
      waitedMs: 0,
      since: 0,
      lastCode: null,
      lastAt: 0,
      timedOut: false,
      lastLines: [],
      detail: '',
    };
  }
  const fresh = record && String(record.command ?? '') === text ? record : null;
  const since = Number(fresh?.since ?? 0) || 0;
  const now = Number(nowMs) || 0;
  const waitedMs = since > 0 ? Math.max(0, now - since) : 0;
  const state = fresh?.broken
    ? WAIT_STATE.BROKEN
    : fresh?.ok
      ? WAIT_STATE.SATISFIED
      : WAIT_STATE.WAITING;
  const lastCode = fresh?.lastCode === undefined ? null : fresh.lastCode;
  const lastLines = Array.isArray(fresh?.lastLines) ? fresh.lastLines.slice(-5) : [];
  let detail = '';
  if (state === WAIT_STATE.BROKEN) {
    const how = fresh?.timedOut
      ? '超时被杀'
      : lastCode === null || lastCode === undefined
        ? '命令没跑起来'
        : `退出码 ${lastCode}`;
    // 一行写完：这条 detail 会进 ## 轮次记录 的一行，不能带换行（风格与 blockedRecord 一致）。
    const tail = lastLines.join(' / ');
    detail = `外部等待条件坏了：${how}${tail ? `；最后几行输出：${tail}` : ''}`;
  }
  return {
    configured: true,
    ok: state === WAIT_STATE.SATISFIED,
    broken: state === WAIT_STATE.BROKEN,
    state,
    command: text,
    waitedMs,
    since,
    lastCode,
    lastAt: Number(fresh?.lastAt ?? 0) || 0,
    timedOut: Boolean(fresh?.timedOut),
    lastLines,
    detail,
  };
}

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
    // 工作时间表只决定「现在开不开下一轮」：窗口外只等，不改状态、不写 blocked（设计 D1 / D5）。
    // 顺序要在两条停住判定之后：到了上限就该写 blocked，不该因为窗口外而拖着不写。
    const window = view.window && typeof view.window === 'object' ? view.window : null;
    if (window?.configured && !window.open) {
      const next = window.nextBoundary?.label ? `${window.nextBoundary.label} 自动开跑` : '等下一个窗口';
      return { kind: 'wait', why: `窗口外：${next}` };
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
    // 外部等待（设计 D5）：只在 worked 之后看，只看判好的结果，不碰命令原文。
    // 条件坏了 / 等太久都能立刻停；没满足就只是不发收尾句，状态一个字节都不改。
    const wait = view.wait && typeof view.wait === 'object' ? view.wait : null;
    if (wait?.configured) {
      if (wait.broken) return block('wait-broken', wait.detail || '外部等待条件坏了');
      const waitedMs = Math.max(0, Number(wait.waitedMs ?? 0));
      if (waitedMs >= s.waitTimeoutMinutes * 60_000) {
        return block(
          'wait-timeout',
          `外部条件还没满足，已经等了 ${Math.round(waitedMs / 60_000)} 分钟（上限 ${s.waitTimeoutMinutes} 分钟）`,
        );
      }
    }

    // 先等安静，再判进度。刚写完 worked 的那几秒里，清单和轮次记录可能还在下一笔写；
    // 这时判进度会把中间态当成假完成（事故：worked 后 0.69 秒判 4/10，2.9 秒后清单才变 5/11）。
    // 安静窗与发收尾句共用 settleSeconds；真没进展的轮次仍然会在安静后被停。
    if (idleMs < s.settleSeconds * 1000) {
      return {
        kind: 'wait',
        why: `worked：等安静（${seconds(idleMs)}/${seconds(s.settleSeconds * 1000)} 秒）`,
      };
    }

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

    if (wait?.configured && !wait.ok) {
      const waitedMs = Math.max(0, Number(wait.waitedMs ?? 0));
      return { kind: 'wait', why: `等外部条件满足（已等 ${seconds(waitedMs)} 秒）` };
    }
    return { kind: 'closing', why: `安静了 ${seconds(idleMs)} 秒` };
  }

  if (state === 'closing') {
    if (idleMs >= s.settleSeconds * 1000) return { kind: 'judge', why: `收尾回合安静了 ${seconds(idleMs)} 秒` };
    return { kind: 'wait', why: `closing：等回写安静（${s.settleSeconds} 秒）` };
  }

  return { kind: 'noop', why: `不认识的状态 ${state}` };
}
