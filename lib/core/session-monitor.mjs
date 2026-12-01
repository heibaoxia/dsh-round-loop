// session-monitor：把「文档当前阶段」和「对应 DSH 会话的被动状态」对成同一轮的对照视图。
//
// 全是纯函数：输入普通对象，不出网、不读盘、不写盘。runner 负责采样（谁在读会话），
// 这里只负责解释（这个样本说明什么）。分开的理由和 decide 一样——判定要能离线喂假数据测。
//
// 两条硬边界：
//   1. 主判据是 active。running / pendingInput / queue 只决定细节文案，
//      永远不能单独把会话判成「已停止」：waiting 在等 Subagent、等宿主输入时都不跑。
//   2. 观察只用于显示。这里没有任何入口能改文档状态、开会话或重试；
//      inactive 只说明「当前没有活动 Agent」，不证明持久化会话永久停止。
//
// 文档是绑定依据：先看文档当前状态块里的 state / round / session，再看那个 session 的样本。
// ready 与 done 不把旧会话归入当前轮——收尾事务推进轮次之后，旧会话就不属于这一轮了。

export const SESSION_STATUS = Object.freeze({
  NONE: 'none',
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  UNKNOWN: 'unknown',
});

/** 会话阶段在面板上的名字。inactive 叫「未活动」，不叫「已停止」。 */
export const SESSION_TEXT = Object.freeze({
  none: '无当前会话',
  active: '运行中',
  inactive: '未活动',
  unknown: '会话状态未知',
});

/** 文档阶段在面板上的名字。 */
export const DOC_STAGE_TEXT = Object.freeze({
  ready: '等待下一轮',
  running: '进行中',
  worked: '等待静默',
  closing: '收尾处理中',
  done: '已完成',
  blocked: '已阻塞',
});

/** 这两个状态不绑定会话：文档已经离开当前轮，旧 session 不再算这一轮。 */
const UNBOUND_STATES = new Set(['ready', 'done']);

/** 宿主明确说过「没有这个会话」的错误码：这算 inactive，不算读失败。 */
const NOT_FOUND_CODES = new Set(['session/not-found']);

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

export function docStageOf(state) {
  const value = String(state ?? '');
  if (!value) return { code: '', text: '没有状态块' };
  return { code: value, text: DOC_STAGE_TEXT[value] ?? value };
}

/** 一条会话现在到底算什么：细节文案只看 active 之后的二级信息。 */
export function sessionDetail(session = {}) {
  const status = String(session.status ?? SESSION_STATUS.UNKNOWN);
  if (status === SESSION_STATUS.NONE) return '这一轮没有绑定会话';
  if (status === SESSION_STATUS.INACTIVE) return '当前没有活动 Agent（不等于会话永久停止）';
  if (status !== SESSION_STATUS.ACTIVE) {
    const error = String(session.error ?? '').trim();
    return error ? `读不到会话状态（${error}）` : '正在读取会话状态';
  }
  const pending = listOf(session.pendingInput);
  if (pending.includes('approval')) return '等待审批';
  if (pending.includes('question') || pending.includes('other')) return '等待输入';
  if (Number(session.queueCount ?? 0) > 0) return '有排队消息';
  return session.running === true ? '正在执行' : '活动但空闲';
}

/**
 * 会话样本归一化。
 *
 * @param {object|null|undefined} sample
 *   null / undefined       还没采样过（第一拍之前、插件刚重载）→ unknown
 *   { ok: true, at, state } 宿主返回的被动状态 { active, running, queue, pendingInput }
 *   { ok: false, at, code, error } 读失败 → unknown；只有明确 not-found 才算 inactive
 * @returns {{status: string, running: boolean, pendingInput: string[], queueCount: number, error: string, sampleAt: number, detail: string}}
 */
export function normalizeSession(sample) {
  const base = {
    status: SESSION_STATUS.UNKNOWN,
    running: false,
    pendingInput: [],
    queueCount: 0,
    error: '',
    sampleAt: 0,
  };
  if (!sample) return { ...base, detail: sessionDetail(base) };

  const at = Number(sample.at ?? 0) || 0;
  if (sample.ok !== true) {
    const code = String(sample.code ?? '');
    const error = String(sample.error ?? '').trim() || code || '读不到会话状态';
    const status = NOT_FOUND_CODES.has(code) ? SESSION_STATUS.INACTIVE : SESSION_STATUS.UNKNOWN;
    const session = { ...base, status, error, sampleAt: at };
    return { ...session, detail: sessionDetail(session) };
  }

  const state = sample.state;
  if (!state || typeof state !== 'object') {
    const session = { ...base, error: '宿主没有返回会话状态', sampleAt: at };
    return { ...session, detail: sessionDetail(session) };
  }

  const session = {
    // active 是主判据：true 就是活动；false 只表示当前没有活动 Agent。
    status: state.active === true ? SESSION_STATUS.ACTIVE : SESSION_STATUS.INACTIVE,
    running: state.running === true,
    pendingInput: listOf(state.pendingInput).map(String),
    queueCount: listOf(state.queue).length,
    error: '',
    sampleAt: at,
  };
  return { ...session, detail: sessionDetail(session) };
}

/**
 * 文档阶段 + 会话阶段 → 对齐结果。
 *
 * | 文档          | 会话      | 结果                                   |
 * |---------------|-----------|----------------------------------------|
 * | running       | 没绑定    | creating：正在创建本轮会话，正常        |
 * | running       | active    | normal：对齐正常                        |
 * | running       | inactive  | mismatch：未对齐（只提示，不纠偏）      |
 * | running       | unknown   | unknown：会话状态未知（未知不是停止）   |
 * | worked/closing| 任意      | settling：等收尾事务推进，正常          |
 * | ready         | 不绑定    | waiting：等待下一轮，正常               |
 * | done          | 不绑定    | done：已完成，正常终态                  |
 * | blocked       | 任意      | blocked：显示阻塞，会话状态独立展示     |
 */
export function alignmentOf({ state, round = 0, sessionId = '', session } = {}) {
  const docState = String(state ?? '');
  const status = String(session?.status ?? SESSION_STATUS.UNKNOWN);
  const roundNumber = Number(round) || 0;

  if (!docState) {
    return { code: 'no-doc', text: '没有状态块', hint: '先跑 round-loop adopt 或点「格式化」。', attention: false };
  }

  if (docState === 'running') {
    if (!sessionId) {
      return {
        code: 'creating',
        text: '正在创建本轮会话',
        hint: `正在创建第 ${roundNumber} 轮会话，短暂没有会话是正常的。`,
        attention: false,
      };
    }
    if (status === SESSION_STATUS.ACTIVE) return { code: 'normal', text: '对齐正常', hint: '', attention: false };
    if (status === SESSION_STATUS.INACTIVE) {
      return {
        code: 'mismatch',
        text: '文档与会话未对齐',
        // 手动出路写在提示里：先停住，再从停住状态重跑；面板不给自动修复（边界见 round-runner 规范）。
        hint:
          `文档仍绑定第 ${roundNumber} 轮，这一轮不会自己收尾：先点「强制停止」停住，` +
          '再点「重跑这一轮」用新会话重开；插件不会自动处理。',
        attention: true,
      };
    }
    return {
      code: 'unknown',
      text: '会话状态未知',
      hint: `读不到第 ${roundNumber} 轮会话的状态；未知不等于停止，下一拍会重新读。`,
      attention: true,
    };
  }

  if (docState === 'worked' || docState === 'closing') {
    return {
      code: 'settling',
      text: '对齐正常',
      hint: '等待静默 / 收尾处理中：等现有收尾事务推进文档。',
      attention: false,
    };
  }

  if (docState === 'ready') {
    return {
      code: 'waiting',
      text: '等待下一轮',
      hint: `上一轮已收尾，等待第 ${roundNumber} 轮开始。`,
      attention: false,
    };
  }

  if (docState === 'done') return { code: 'done', text: '已完成', hint: '文档已完成，不再开对话。', attention: false };
  if (docState === 'blocked') return { code: 'blocked', text: '已阻塞', hint: '', attention: false };

  return {
    code: 'unknown-doc',
    text: docStageOf(docState).text,
    hint: '这个状态不是插件写的，先看检验结果。',
    attention: false,
  };
}

/**
 * 面板与接口共用的对照视图。轮号、文档阶段、会话主状态与细节、对齐结果、采样时间都在这里，
 * 列表和详情读同一份，不各自推一遍。
 */
export function monitorOf({ state, round = 0, sessionId = '', sample = null } = {}) {
  const docState = String(state ?? '');
  const bound = UNBOUND_STATES.has(docState) ? '' : String(sessionId ?? '');
  const session = bound
    ? normalizeSession(sample)
    : { ...normalizeSession(null), status: SESSION_STATUS.NONE, detail: sessionDetail({ status: SESSION_STATUS.NONE }) };
  const alignment = alignmentOf({ state: docState, round, sessionId: bound, session });
  const sampledAt = session.sampleAt ? new Date(session.sampleAt).toISOString() : '';
  return {
    round: Number(round) || 0,
    docState,
    docStage: docStageOf(docState),
    sessionId: bound,
    session: {
      ...session,
      label: SESSION_TEXT[session.status] ?? session.status,
      sampledAt,
    },
    alignment,
    sampledAt,
  };
}
