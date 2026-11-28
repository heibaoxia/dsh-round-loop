// transition：状态转移的唯一实现。
//
// runner（插件）与 CLI（人）都调这里 —— 谁都不自己拼状态字符串，也不各写一张转移表。
// 两张表只在 closing 上差一格：
//   · 插件：closing → done，收尾回合安静、清单清空、终验退出 0 之后才走（复核在 close.mjs）
//   · 人：  closing 不许直接到 done。done 是「永远不再开对话」的出口，不能靠手敲一下产生。

import { STATES } from './state-block.mjs';

export const PLUGIN_TRANSITIONS = Object.freeze({
  ready: Object.freeze(['running', 'blocked']),
  running: Object.freeze(['worked', 'blocked']),
  worked: Object.freeze(['closing', 'done', 'ready', 'blocked']),
  closing: Object.freeze(['ready', 'done', 'blocked']),
  done: Object.freeze([]),
  blocked: Object.freeze(['ready']),
});

const HUMAN_TRANSITIONS = Object.freeze({
  ...PLUGIN_TRANSITIONS,
  closing: Object.freeze(['ready', 'blocked']),
});

export function transitionsFor(actor = 'plugin') {
  return actor === 'human' ? HUMAN_TRANSITIONS : PLUGIN_TRANSITIONS;
}

function listFor(actor, from) {
  return (transitionsFor(actor)[from] ?? []).join(' / ') || '（没有出口）';
}

/**
 * 判一次转移能不能写。返回 `{ok, exitCode, message}`，不返回 undefined。
 *
 * @param {string|null} from 文件里现在的状态
 * @param {string} to 想写成的状态
 * @param {{actor?: 'plugin'|'human', remaining?: number|null}} options
 */
export function checkTransition(from, to, { actor = 'plugin', remaining = null } = {}) {
  if (!STATES.includes(to)) {
    return { ok: false, exitCode: 1, message: `state: ${to} 不是合法状态；只认 ${STATES.join(' / ')}` };
  }
  if (!STATES.includes(from)) {
    return {
      ok: false,
      exitCode: 1,
      message: `文件里没有可用的状态（${from === null || from === undefined ? '空' : from}），先跑 adopt 或用模板新建`,
    };
  }
  const allowed = transitionsFor(actor)[from] ?? [];
  if (to !== from && !allowed.includes(to)) {
    return {
      ok: false,
      exitCode: 2,
      message:
        `${from} → ${to} 不是合法转移（${actor === 'human' ? '人' : '插件'}从 ${from} 只能写 ` +
        `${listFor(actor, from)}）`,
    };
  }
  // done 的证据是清单：没清空就写 done，不管谁写的都拒。
  if (to === 'done' && Number.isInteger(remaining) && remaining > 0) {
    return { ok: false, exitCode: 2, message: `done 要求清单未勾为 0，现在还有 ${remaining} 项没勾` };
  }
  return { ok: true, exitCode: 0 };
}

/**
 * 算下一份状态块。只算不写盘；落盘在 setStateDocument / runner 里。
 *
 * @param {object} model 现在的状态块（parseDoc 的结果）
 * @param {{to: string, actor?: string, reason?: string, owner?: string, session?: string, round?: number,
 *          baseline?: string|null, extras?: object}} action
 * @returns {{ok: boolean, exitCode: number, message?: string, from?: string, to?: string, block?: object}}
 */
export function transition(model, action = {}, { now = new Date(), remaining = null } = {}) {
  const from = model?.state ?? null;
  const to = action?.to ?? action?.state ?? null;
  const verdict = checkTransition(from, to, { actor: action?.actor ?? 'plugin', remaining });
  if (!verdict.ok) return verdict;

  const next = {
    ...model,
    extras: { ...(model?.extras ?? {}) },
    state: to,
    updated: now.toISOString(),
  };

  if (action.owner !== undefined) next.owner = action.owner;
  if (action.session !== undefined) next.session = action.session;
  if (action.round !== undefined) next.round = action.round;
  // 插件管理的两个进度字段：progressBaseline 是「本轮开始时的 completed/plan」，
  // archiveHash 是归档区的指纹。传 null 表示清掉。
  if (action.progressBaseline !== undefined) next.progressBaseline = action.progressBaseline;
  if (action.archiveHash !== undefined) next.archiveHash = action.archiveHash;
  if (action.extras) {
    for (const [key, value] of Object.entries(action.extras)) {
      // null 表示「把这个字段清掉」：进行中的 active / activeSince 收尾后不该留着。
      if (value === null || value === undefined) delete next.extras[key];
      else next.extras[key] = value;
    }
  }
  // wait 只属于声明它的那一轮：写 ready / done 就是这一轮结束了，下一轮从干净的状态块开始，
  // 执行方要等什么必须自己在下一轮重新声明（设计 D8 / 规格 task-doc-format）。
  if (to === 'ready' || to === 'done') delete next.extras.wait;
  // stopAfter 只属于排停的那一轮：写完 ready / done / blocked 就消费掉，不留给下一轮。
  // 反过来写 running / worked / closing 时它必须留着 —— 收尾那一拍才用得上（设计 D2）。
  if (to === 'ready' || to === 'done' || to === 'blocked') delete next.extras.stopAfter;
  // 写 running 时顺手把 baseline 刷成当前清单哈希：新一轮从这里算「有没有推进」。
  if (to === 'running') next.baseline = action.baseline !== undefined ? action.baseline : (model?.baseline ?? null);
  else if (action.baseline !== undefined) next.baseline = action.baseline;

  if (action.reason !== undefined) next.reason = action.reason === '' ? null : action.reason;
  else if (to !== 'blocked') next.reason = null;
  else if (!next.reason) next.reason = '未说明原因';

  return { ok: true, exitCode: 0, from, to, block: next };
}
