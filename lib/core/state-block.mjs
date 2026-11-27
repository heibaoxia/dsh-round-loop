// 顶部状态块：文档唯一可写区。
//
// 形如：
//   <!-- round-loop
//   format: 2
//   state: ready
//   round: 3
//   progressBaseline: 4/9
//   archiveHash: 0123456789abcdef
//   -->
//
// 解析只认「文件开头（允许 BOM 与空行）的第一段 HTML 注释、且第一行是 round-loop」，
// 不认识的字段原样记进 extras，不认识的值不在这里判死（判死是 validateStateBlock 的事）。

import { scanLines } from './lines.mjs';

// 当前可运行的任务文档只有 v2；v1 四段只作为迁移输入（能解析、能读、能转副本，不能跑）。
export const CURRENT_FORMAT = 2;
/** 能解析的版本：1 只进迁移流程，2 才是当前格式。 */
export const SUPPORTED_FORMATS = Object.freeze([1, 2]);

export const STATES = Object.freeze([
  'ready',
  'running',
  'worked',
  'closing',
  'done',
  'blocked',
]);

export const KNOWN_FIELDS = Object.freeze([
  'format',
  'state',
  'round',
  'owner',
  'session',
  'baseline',
  'progressBaseline',
  'archiveHash',
  'reason',
  'updated',
]);

const BLOCK_MARKER = 'round-loop';
const BLOCK_OPEN = '<!--';
const BLOCK_CLOSE = '-->';
const QUOTED = /^".*"$/;
const PROGRESS_BASELINE = /^(\d+)\/(\d+)$/;
const ARCHIVE_HASH = /^[0-9a-f]{16}$/;

function emptyModel(extra = {}) {
  return {
    format: null,
    state: null,
    round: null,
    owner: null,
    session: null,
    baseline: null,
    progressBaseline: null,
    archiveHash: null,
    reason: null,
    updated: null,
    extras: {},
    found: false,
    raw: null,
    blockStart: null,
    blockEnd: null,
    rest: '',
    hasBom: false,
    errors: [],
    ...extra,
  };
}

function unquote(value) {
  // 与 formatValue 对称：写出去时 " 会被转义成 \"，读回来要还原，否则值每写一次就多一层转义
  // （wait 是一条命令，引号很常见：插件改写状态块时不能把它改坏）。
  if (value.length >= 2 && QUOTED.test(value)) return value.slice(1, -1).replaceAll('\\"', '"');
  return value;
}

function parseField(key, value, model, errors) {
  if (key === 'format' || key === 'round') {
    if (value === null) {
      model[key] = null;
      return;
    }
    if (!/^-?\d+$/.test(value)) {
      model[key] = null;
      errors.push({
        code: 'STATE_FIELD_NOT_INTEGER',
        exitCode: 1,
        message: `状态块里的 ${key} 必须是整数，得到 ${JSON.stringify(value)}`,
      });
      return;
    }
    model[key] = Number(value);
    return;
  }
  model[key] = value;
}

export function parseDoc(text) {
  const source = String(text ?? '');
  const bom = source.charCodeAt(0) === 0xfeff;
  const body = bom ? source.slice(1) : source;
  const lines = scanLines(body);

  let index = 0;
  while (index < lines.length && lines[index].text.trim() === '') index += 1;
  if (index >= lines.length) return emptyModel({ rest: body, hasBom: bom });

  if (!lines[index].text.startsWith(BLOCK_OPEN)) return emptyModel({ rest: body, hasBom: bom });

  const blockStart = body.indexOf(BLOCK_OPEN, lines[index].start);
  const blockEnd = body.indexOf(BLOCK_CLOSE, blockStart + BLOCK_OPEN.length);
  if (blockEnd === -1) {
    return emptyModel({
      rest: body,
      hasBom: bom,
      errors: [
        {
          code: 'STATE_BLOCK_UNCLOSED',
          exitCode: 1,
          message: '状态块缺少结尾 -->',
        },
      ],
    });
  }

  const inner = body.slice(blockStart + BLOCK_OPEN.length, blockEnd);
  const innerLines = inner.split(/\r\n|\n|\r/).map((line) => line.trim());
  while (innerLines.length > 0 && innerLines[0] === '') innerLines.shift();
  const rest = body.slice(blockEnd + BLOCK_CLOSE.length);

  if (innerLines.length === 0 || innerLines[0] !== BLOCK_MARKER) {
    // 是别人的 HTML 注释（prettier-ignore、许可证头之类），不当状态块。
    return emptyModel({ rest: body, hasBom: bom });
  }

  const model = emptyModel({ rest, hasBom: bom });
  model.found = true;
  model.raw = body.slice(blockStart, blockEnd + BLOCK_CLOSE.length);
  model.blockStart = blockStart;
  model.blockEnd = blockEnd + BLOCK_CLOSE.length;

  for (const line of innerLines.slice(1)) {
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon === -1) {
      model.errors.push({
        code: 'STATE_FIELD_UNPARSABLE',
        exitCode: 1,
        message: `状态块里这一行不是「键: 值」：${line}`,
      });
      continue;
    }
    const key = line.slice(0, colon).trim();
    const rawValue = unquote(line.slice(colon + 1).trim());
    const value = rawValue === '' ? null : rawValue;
    if (KNOWN_FIELDS.includes(key)) parseField(key, value, model, model.errors);
    else if (value !== null) model.extras[key] = value;
  }

  return model;
}

function formatValue(value) {
  const text = String(value);
  const needsQuote = text !== text.trim() || text.startsWith('"') || text.includes('\n');
  if (needsQuote) return `"${text.replaceAll('"', '\\"').replaceAll('\n', ' ')}"`;
  return text;
}

export function renderStateBlock(model, { eol = '\n' } = {}) {
  const lines = [
    `${BLOCK_OPEN} ${BLOCK_MARKER}`,
    `format: ${model.format}`,
    `state: ${model.state}`,
    `round: ${model.round}`,
  ];
  for (const key of ['owner', 'session', 'baseline', 'progressBaseline', 'archiveHash', 'reason', 'updated']) {
    const value = model[key];
    if (value === null || value === undefined || value === '') continue;
    lines.push(`${key}: ${formatValue(value)}`);
  }
  for (const [key, value] of Object.entries(model.extras ?? {})) {
    lines.push(value === null || value === undefined || value === '' ? `${key}:` : `${key}: ${formatValue(value)}`);
  }
  lines.push(BLOCK_CLOSE);
  return lines.join(eol);
}

/** 状态块里由插件自己比较交换的字段。 */
export function stateFieldsEqual(a, b) {
  return ['format', 'state', 'round', 'owner', 'session', 'baseline', 'progressBaseline', 'archiveHash'].every(
    (key) => a[key] === b[key],
  );
}

/** `completed/plan` 的进度基线；格式不对返回 null（validateStateBlock 会另报格式错）。 */
export function parseProgressBaseline(value) {
  if (value === null || value === undefined) return null;
  const match = PROGRESS_BASELINE.exec(String(value).trim());
  if (!match) return null;
  return { completed: Number(match[1]), plan: Number(match[2]) };
}

export function formatProgressBaseline({ completedTotal = 0, planTotal = 0 } = {}) {
  return `${Math.max(0, Number(completedTotal) || 0)}/${Math.max(0, Number(planTotal) || 0)}`;
}

/**
 * 状态块能不能用。返回问题列表，空数组表示没问题。
 * 全部是格式错（退出码 1）：文件长什么样、由谁写，在这里判。
 */
export function validateStateBlock(model) {
  const problems = [];
  if (!model.found) {
    problems.push({
      code: 'STATE_BLOCK_MISSING',
      exitCode: 1,
      message: '缺少顶部状态块（<!-- round-loop ... -->），先跑 adopt 或用模板新建',
    });
    return problems;
  }
  problems.push(...model.errors);
  if (model.format === null) {
    problems.push({ code: 'FORMAT_MISSING', exitCode: 1, message: '状态块缺少 format 字段' });
  } else if (!SUPPORTED_FORMATS.includes(model.format)) {
    problems.push({
      code: 'FORMAT_UNSUPPORTED',
      exitCode: 1,
      message: `format: ${model.format} 不认识；当前可运行的任务文档只接受 format: ${CURRENT_FORMAT}（format: 1 只能作为迁移输入）`,
    });
  }
  if (model.state === null) {
    problems.push({ code: 'STATE_MISSING', exitCode: 1, message: '状态块缺少 state 字段' });
  } else if (!STATES.includes(model.state)) {
    problems.push({
      code: 'STATE_INVALID',
      exitCode: 1,
      message: `state: ${model.state} 不是合法状态；只认 ${STATES.join(' / ')}`,
    });
  }
  if (model.round === null) {
    problems.push({ code: 'ROUND_MISSING', exitCode: 1, message: '状态块缺少 round 字段' });
  } else if (!Number.isInteger(model.round) || model.round < 0) {
    problems.push({ code: 'ROUND_INVALID', exitCode: 1, message: `round: ${model.round} 必须是 >= 0 的整数` });
  }
  if (model.baseline !== null && !/^[0-9a-f]{16}$/.test(model.baseline)) {
    problems.push({
      code: 'BASELINE_MALFORMED',
      exitCode: 1,
      message: `baseline: ${model.baseline} 不是 16 位十六进制哈希`,
    });
  }
  if (model.progressBaseline !== null && !PROGRESS_BASELINE.test(String(model.progressBaseline))) {
    problems.push({
      code: 'PROGRESS_BASELINE_MALFORMED',
      exitCode: 1,
      message: `progressBaseline: ${model.progressBaseline} 不是「非负整数/非负整数」（例如 3/8）`,
    });
  }
  if (model.archiveHash !== null && !ARCHIVE_HASH.test(String(model.archiveHash))) {
    problems.push({
      code: 'ARCHIVE_HASH_MALFORMED',
      exitCode: 1,
      message: `archiveHash: ${model.archiveHash} 不是 16 位小写十六进制哈希`,
    });
  }
  return problems;
}

/**
 * 执行方（模型）自己能写的两个转移；其余转移由插件收口。
 * 写错靠三件事发现：状态字段的非法值、状态与清单证据不符、每次写入的旧状态对不上。
 */
export const AGENT_TRANSITIONS = Object.freeze([
  ['running', 'worked'],
  ['worked', 'done'],
]);

export function isAgentTransition(from, to) {
  return AGENT_TRANSITIONS.some(([allowedFrom, allowedTo]) => allowedFrom === from && allowedTo === to);
}

/**
 * 插件自己允许写的转移（`state` 命令按这张表拒写）。
 * `done` 只进不出：它是「永远不再开对话」的出口；`closing` 不许直接跳 `done`。
 */
export const ALLOWED_TRANSITIONS = Object.freeze({
  ready: ['running', 'blocked'],
  running: ['worked', 'blocked'],
  worked: ['closing', 'done', 'ready', 'blocked'],
  closing: ['ready', 'blocked'],
  done: [],
  blocked: ['ready'],
});

export function isTransitionAllowed(from, to) {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}
