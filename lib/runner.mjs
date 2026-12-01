// runner：一拍一拍的读文件，按状态决定动作。
//
// 它不持有执行队列，也没有「进行中」的轮次表：轮次只在文档里。这里的内存只放两类东西，
// 都是可以随时丢掉的观测与诊断：
//   · sessionsSeen  —— 上一次看到会话 seq 是多少（用来算「多久没新回合」）
//   · notes / writeFails —— 写不进文档这类故障，只用来在面板上显示，不参与判定
//
// 三条硬边界，代码里各有一处把关，别在别处绕过：
//   1. 终验命令只从配置读（readConfig 的 gate 字段），任务文档里的一概不信；
//   2. done 只能由 judgeRound 在复核清单与终验之后写；
//   3. worked 且安静后仍没进展 → blocked，不重试（刚写完 worked 的中间态不算）。

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { parseDocument, blockRange } from './core/doc.mjs';
import { checkDocument } from './core/check.mjs';
import { STATES, CURRENT_FORMAT, renderStateBlock, validateStateBlock } from './core/state-block.mjs';
import { statusOf } from './core/status.mjs';
import { setStateDocument } from './core/state.mjs';
import { transition } from './core/transition.mjs';
import { adoptDocument } from './core/adopt.mjs';
import { decide, DEFAULT_SETTINGS, classifyWait, waitViewOf } from './core/decide.mjs';
import { closeRound } from './core/close.mjs';
import { archiveDocument, planArchive } from './core/archive.mjs';
import { appendRecord, roundRecord, blockedRecord, parseRecords } from './core/record.mjs';
import { renderTemplate, templateProblem } from './core/template.mjs';
import { reasonText, nextStepFor } from './core/reasons.mjs';
import { idleMsOf } from './core/settle.mjs';
import { formatStamp } from './core/stamp.mjs';
import { monitorOf } from './core/session-monitor.mjs';
import {
  readConfig,
  writeConfig,
  listConfigs,
  configFileFor,
  docId,
  normalizePath,
  relativePath,
  isUnder,
  pathKey,
  groupConfigs,
  readSettings,
  readSchedule,
  effectiveSessionSettings,
  pickSessionSettings,
} from './config-store.mjs';
import { runGate } from './gate.mjs';
import { withFileLock, writeFileAtomic } from './fsutil.mjs';
import { readSourceSnapshot } from './core/copy.mjs';
import { loadPlan, planPaths, readPlan, workspaceRootOf, writePlan } from './plan-store.mjs';
import { FORMAT_RULES_SUMMARY } from './format-rules.mjs';

const MAX_TEXT = 4000;
// 会话被动状态是有界读取：一拍最多等这么久，超时只算 unknown，不拖住下一份文档。
const SESSION_SAMPLE_TIMEOUT_MS = 1000;
// check-failed 的详情只留前三条、clip 到 200 字：完整问题列表用 `round-loop check` 拿（设计 8）。
const CHECK_DETAIL_LIMIT = 3;
const CHECK_DETAIL_CHARS = 200;
// 外部等待（wait）：每 30 秒最多探一次，单次 60 秒超时。两个都能在配置里改（设计 D6）。
const DEFAULT_WAIT_EVERY_SECONDS = 30;
const DEFAULT_WAIT_COMMAND_TIMEOUT_MS = 60_000;

function clip(text, limit = MAX_TEXT) {
  const value = String(text ?? '');
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function checkDetailOf(check, limit = CHECK_DETAIL_LIMIT) {
  const problems = (check?.problems ?? [])
    .slice(0, limit)
    .map((problem) => String(problem?.message ?? '').trim())
    .filter(Boolean);
  return clip(problems.join('；'), CHECK_DETAIL_CHARS);
}

function pickConfigPatch(options = {}) {
  const patch = {};
  for (const key of [
    'title',
    'open',
    'close',
    'granularity',
    // gate 故意不在这里：终验命令只能由人在面板配置里写，start 的调用方（Agent）改不了它。
    'maxRounds',
    'settleSeconds',
    'maxRoundMinutes',
    'intervalMs',
    'writeFailMs',
    'gateTimeoutMs',
    'waitTimeoutMinutes',
    'waitEverySeconds',
    'waitCommandTimeoutMs',
    'preset',
    'provider',
    'model',
    'effort',
    'workspace',
    'permission',
  ]) {
    if (options[key] !== undefined) patch[key] = options[key];
  }
  return patch;
}

/**
 * 配置回显：一份配置的原文（开场句 / 收尾句 / 颗粒度 / 轮数上限 / 等待超时 / 四项会话设置）。
 * 终验命令只回「配了没有」——命令里可能有钥匙，原文只在面板里看（设计 D5）。
 * @param {object} config - readConfig().config。
 * @param {{configExists?: boolean, configFile?: string, gateConfigured?: boolean}} [options]
 * @returns {string[]} 逐行文本。
 */
export function configEchoLines(config = {}, options = {}) {
  const text = (key) => {
    const value = String(config?.[key] ?? '');
    return value.trim() === '' ? '还没配' : value;
  };
  const number = (key, fallback) => {
    const value = Number(config?.[key]);
    return Number.isFinite(value) ? value : fallback;
  };
  const file = String(options.configFile ?? '');
  const lines = [];
  lines.push(
    options.configExists === false
      ? `配置：还没有配置文件${file ? `（${file}）` : ''}；下面都是默认值，要改就调一次 save。`
      : `配置：${file || '已保存'}`,
  );
  lines.push(`开场句：${text('open')}`);
  lines.push(`收尾句：${text('close')}`);
  lines.push(`颗粒度：${text('granularity')}`);
  lines.push(`轮数上限：${number('maxRounds', 20)} 轮`);
  lines.push(`等待超时：${number('waitTimeoutMinutes', 720)} 分钟`);
  lines.push(
    `会话设置：对话模式 ${text('preset')}；运营商 ${text('provider')}；模型 ${text('model')}；思考强度 ${text('effort')}`,
  );
  lines.push(
    options.gateConfigured
      ? '终验命令：已配置（命令原文只在面板里看，这里不回显）'
      : '终验命令：没配置',
  );
  return lines;
}

function errorCode(error) {
  return error?.code ?? error?.message ?? String(error);
}

/** prompt 的第二个参数是 AbortSignal：宿主实现里会读 signal.throwIfAborted()。
 *  给一个带超时的真 signal，既满足它，又保证发话不会永远挂着。 */
function promptSignal(timeoutMs = 120_000) {
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return AbortSignal.timeout(timeoutMs);
    }
  } catch {
    // 老运行时没有 AbortSignal.timeout
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    return controller.signal;
  } catch {
    return undefined;
  }
}

/** 有界读取：宿主快就等它，慢就按时收手。返回 { ok, value } 或 { ok: false, code, error }，从不抛。 */
function boundedRead(run, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(
      () => finish({ ok: false, code: 'timeout', error: `读会话状态超过 ${timeoutMs} 毫秒` }),
      timeoutMs,
    );
    timer.unref?.();
    Promise.resolve()
      .then(run)
      .then(
        (value) => finish({ ok: true, value }),
        (error) => finish({ ok: false, code: String(error?.code ?? 'state-failed'), error: errorCode(error) }),
      );
  });
}

/** 一轮进行中的「第几轮」：round 记的是已经收完的轮数，所以进行中要加一。 */
export function roundNumber(state, round, extras = {}) {
  const active = Number(extras?.active);
  if (Number.isInteger(active) && active > 0) return active;
  const value = Number(round ?? 0);
  return state === 'ready' || state === 'running' || state === 'worked' || state === 'closing' ? value + 1 : value;
}

function cleanExtras(extras) {
  const cleaned = {};
  for (const [key, value] of Object.entries(extras ?? {})) {
    // 空值不进状态块；null 要留着 —— 它表示「把这个字段清掉」，是 transition 认识的写法。
    if (value === undefined || value === '') continue;
    cleaned[key] = value;
  }
  return cleaned;
}

// ---------- 开场句的固定前缀 ----------
//
// 每轮开场句都以同一段开头：先读哪份文档，再说清本轮约定。
// 路径是插件的知识（它正在跑这份文档），不该让人在模板里手抄一遍；也不该由模板决定。
// 只加开场句：收尾句在同一个会话里跑，路径与约定都还在上下文里。

/** 前缀末尾的分隔线：把插件加的协议与人写的工作要求分开。 */
export const OPENING_PREFIX_SEPARATOR = '----------';

/** 「本轮约定」四条：口径以 round-loop-wait 已定的三档退出码为准，最后一条是完成顺序。 */
export const OPENING_PREFIX_RULES = Object.freeze([
  '1. wait 的退出码分三档：0 = 外部条件已经满足（插件走完静默窗就发收尾句）；1 = 还没满足，继续等；' +
    '其他值、命令起不来或超时 = 条件坏了（插件写 blocked）。',
  '2. 状态块里不写 wait 就是不等待外部事件。',
  '3. 先把清单和轮次记录写完（该勾的勾上），最后再写 state: worked；worked 是这一轮最后一次写文档。',
  '4. 写完 worked 就结束回合，不要自己轮询外部状态，也不要反复跑那条命令。',
]);

/**
 * 开场句的前缀：读哪份文档 + 本轮约定 + 分隔线。
 * `rendered` 里已经出现这份绝对路径时省掉路径那两行（老模板不重复出现同一份路径），约定与分隔线照加。
 * @param {string} docPath - 插件当前在跑的这份文档的绝对路径；空路径是调用方的错，直接抛。
 * @param {{rendered?: string}} [options] - 渲染后的模板正文。
 * @returns {string} 以换行结尾的前缀，直接拼在正文前面。
 */
export function openingPrefix(docPath, options = {}) {
  const target = String(docPath ?? '').trim();
  if (!target) throw new Error('openingPrefix 需要任务文档的绝对路径');
  const rendered = String(options?.rendered ?? '');
  const lines = [];
  // 判据就是字符串包含：写法不一致（相对路径、大小写）时照加一次，属于可接受的一次性成本。
  if (!rendered.includes(target)) {
    lines.push('请阅读这份任务文档，它说清这一轮要做什么：', target);
  }
  lines.push('本轮约定：', ...OPENING_PREFIX_RULES, OPENING_PREFIX_SEPARATOR);
  return `${lines.join('\n')}\n`;
}

export function createRunner(options = {}) {
  const configDir = options.configDir;
  if (!configDir) throw new Error('createRunner 需要 configDir');

  const hostId = options.hostId || 'round-loop';
  const getController = options.getController || (() => null);
  const getSession = options.getSession || (() => null);
  const getWorkspace = options.getWorkspace || (async () => null);
  const log = options.log || (() => {});
  const now = options.now || (() => Date.now());
  const clock = options.clock || (() => new Date(now()));
  const globalSettings = options.settings || {};
  // 采样超时可注入（测试用短值），缺省 1 秒。
  const sampleTimeoutMs =
    Number(options.sessionSampleTimeoutMs) > 0 ? Number(options.sessionSampleTimeoutMs) : SESSION_SAMPLE_TIMEOUT_MS;
  // 等待命令怎么跑：默认沿用终验命令那一条（shell + 超时杀进程树），测试可以换掉。
  const runWaitCommand = typeof options.runWaitCommand === 'function' ? options.runWaitCommand : runGate;

  const opening = new Set();
  const closing = new Set();
  const judging = new Set();
  const ticking = { running: false };
  const notes = new Map();
  const writeFails = new Map();
  const sessionsSeen = new Map();
  // 会话被动状态的短期观测缓存：只给面板显示，不参与任何判定，也不跨重启恢复。
  const sessionSamples = new Map();
  // 外部等待的观测缓存：命令原文、起始时间、上次退出码。计时放内存，重启重算（设计 D7）。
  const waitProbes = new Map();

  function setNote(docPath, code, text) {
    notes.set(docPath, { code, text: clip(text), at: new Date(now()).toISOString() });
  }

  function clearNote(docPath, code) {
    const note = notes.get(docPath);
    if (!note) return;
    if (code === undefined || note.code === code) notes.delete(docPath);
  }

  function writeFailedForMs(docPath) {
    const since = writeFails.get(docPath);
    return since === undefined ? undefined : Math.max(0, now() - since);
  }

  function markWriteFailure(docPath, error) {
    if (!writeFails.has(docPath)) writeFails.set(docPath, now());
    setNote(docPath, 'write-fail', `写不进文档（${errorCode(error)}）`);
  }

  function markWriteSuccess(docPath) {
    writeFails.delete(docPath);
    clearNote(docPath, 'write-fail');
  }

  /**
   * 这一拍的工作时间窗口视图：全局一份，不进文档、不进计划配置（设计 D2）。
   * 不缓存：settings.json 不到 1KB，每拍读一次比「改完表还要等缓存过期」省事（设计 D8）。
   * @returns {{configured: boolean, open: boolean, dayType: string|null, allDay: boolean,
   *            current: object|null, nextBoundary: object|null, error: string}}
   */
  function scheduleView() {
    return readSchedule({ dir: configDir, now: clock() });
  }

  /** 挂上之后第一轮由谁开：窗口内是下一拍，窗口外说清几点（设计 D9）。 */
  function autoStartText() {
    const windowView = scheduleView();
    if (windowView.error) {
      return `现在窗口外（工作时间表配置有错：${windowView.error}），修好表之前不会自动开跑`;
    }
    if (windowView.configured && !windowView.open) {
      const next = windowView.nextBoundary?.label ? `${windowView.nextBoundary.label} 自动开跑` : '下一个窗口自动开跑';
      return `现在窗口外，${next}`;
    }
    return '下一拍自动开跑';
  }

  function settingsFor(config) {
    const merged = { ...DEFAULT_SETTINGS };
    for (const key of ['settleSeconds', 'maxRounds', 'maxRoundMinutes', 'idleRounds', 'writeFailMs', 'waitTimeoutMinutes']) {
      if (Number.isFinite(Number(config?.[key])) && config[key] !== '') merged[key] = Number(config[key]);
    }
    for (const [key, value] of Object.entries(globalSettings)) {
      if (value !== undefined) merged[key] = value;
    }
    return merged;
  }

  /** 这一轮真正该用的四项会话设置：计划自己存过的 > 全局默认模板 > 宿主默认。 */
  function sessionSettingsFor(config) {
    try {
      return effectiveSessionSettings(config, readSettings({ dir: configDir }).settings).values;
    } catch (error) {
      log(`读全局设置模板失败，按计划自己的值走：${errorCode(error)}`);
      return pickSessionSettings(config);
    }
  }

  function readDocText(docPath) {
    return fs.readFileSync(docPath, 'utf8');
  }

  function statMtime(docPath) {
    try {
      return fs.statSync(docPath).mtimeMs;
    } catch {
      return 0;
    }
  }

  /** 会话最近有没有动静。seq 一变就记一次「刚刚还活着」。 */
  function observe(docPath, doc) {
    const mtimeMs = statMtime(docPath);
    const sessionId = doc.block.session || '';
    let session = null;
    let seq = 0;
    if (sessionId) {
      try {
        session = getSession(sessionId) || null;
        seq = Number(session?.seq ?? 0) || 0;
      } catch (error) {
        log(`读会话 ${sessionId} 失败：${errorCode(error)}`);
      }
    }

    const seen = sessionsSeen.get(docPath);
    let lastEventAt = 0;
    if (!seen || seen.sessionId !== sessionId) {
      sessionsSeen.set(docPath, { sessionId, seq, lastEventAt: 0 });
    } else if (seq !== seen.seq) {
      seen.seq = seq;
      seen.lastEventAt = now();
      lastEventAt = seen.lastEventAt;
    } else {
      lastEventAt = seen.lastEventAt;
    }

    return { session, sessionId, seq, mtimeMs, lastEventAt, idleMs: idleMsOf({ mtimeMs, lastEventAt, nowMs: now() }) };
  }

  /**
   * 读一次文档当前绑定的会话的被动状态，存进观测缓存。
   * 这里只读不写：失败也只产生 unknown，绝不动文档、不开会话、不重试。
   */
  async function sampleSession(docPath, doc) {
    const sessionId = String(doc?.block?.session ?? '');
    const docState = String(doc?.block?.state ?? '');
    // ready / done 不绑定会话：文档已经离开当前轮，旧 session 不再读，也不挂在下一轮下面。
    if (!sessionId || docState === 'ready' || docState === 'done') {
      sessionSamples.set(docPath, { sessionId: '', at: now(), sample: null });
      return null;
    }
    const controller = getController();
    let sample;
    if (!controller || typeof controller.state !== 'function') {
      sample = { ok: false, code: 'no-state-api', error: '这台宿主的插件接口里没有 sessionController.state' };
    } else {
      const outcome = await boundedRead(
        () => controller.state({ sessionId }, promptSignal(sampleTimeoutMs)),
        sampleTimeoutMs,
      );
      sample = outcome.ok
        ? { ok: true, state: outcome.value }
        : { ok: false, code: outcome.code, error: outcome.error };
    }
    sample.at = now();
    sessionSamples.set(docPath, { sessionId, at: sample.at, sample });
    return sample;
  }

  /** 这份文档当前这一轮的样本：会话 id 换过就当还没采样，旧样本不许冒充新一轮。 */
  function sampleFor(docPath, doc) {
    const sessionId = String(doc?.block?.session ?? '');
    if (!sessionId) return null;
    const record = sessionSamples.get(docPath);
    return record && record.sessionId === sessionId ? record.sample : null;
  }

  /** 面板与接口共用的当前轮对照视图；文档是轮次真相，样本只解释会话那一侧。 */
  function monitorFor(docPath, doc) {
    const state = doc?.block?.state;
    return monitorOf({
      state,
      round: roundNumber(state, doc?.block?.round, doc?.block?.extras),
      sessionId: doc?.block?.session ?? '',
      sample: sampleFor(docPath, doc),
    });
  }

  // ---------- 外部等待（wait）：只在 worked 之后跑，判定交给纯函数 ----------
  //
  // 设计 D5/D6：running 期间不碰命令（那会和 Agent 抢工作区）；每 waitEverySeconds 最多一次；
  // 单次超时由 runGate 杀进程树；cwd 用 workspaceRootOf(doc)，相对路径的 node tools/xxx.mjs 才对。
  // 这里只产观测，结论由 decide/waitViewOf 给：探针出错也要吞掉，ticker 不许因此抛。

  function waitRulesOf(config = {}) {
    const every = Number(config.waitEverySeconds);
    const timeout = Number(config.waitCommandTimeoutMs);
    return {
      everyMs: Math.max(
        1,
        Math.round((Number.isFinite(every) && every > 0 ? every : DEFAULT_WAIT_EVERY_SECONDS) * 1000),
      ),
      timeoutMs: Math.max(
        1,
        Math.round(Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_WAIT_COMMAND_TIMEOUT_MS),
      ),
    };
  }

  function waitCommandOf(doc) {
    return String(doc?.block?.extras?.wait ?? '').trim();
  }

  /**
   * 本轮开始的毫秒时间戳（探针用）：取自状态块的 extras.activeSince，取不到/不认识就是空串。
   * 交给探针的理由（设计 D10）：wait 最常见的条件是「某个归档 / 完成标记出现」，
   * 没有开始时间，历史残留会让条件瞬间成立。
   */
  function roundStartedMsOf(doc) {
    const raw = String(doc?.block?.extras?.activeSince ?? '').trim();
    if (!raw) return '';
    const at = Date.parse(raw);
    return Number.isFinite(at) ? String(at) : '';
  }

  /** 只读缓存里的那一条观测；命令换过了就当没有（旧结论不许冒充新结论）。 */
  function waitRecordFor(docPath, command) {
    const record = waitProbes.get(docPath);
    if (!record) return null;
    if (record.command !== command) {
      waitProbes.delete(docPath);
      return null;
    }
    return record;
  }

  /** 面板与 view 共用的等待视图：只读，不起进程。 */
  function waitViewFor(docPath, doc) {
    const command = waitCommandOf(doc);
    if (!command) {
      waitProbes.delete(docPath);
      return waitViewOf({ command: '', nowMs: now() });
    }
    return waitViewOf({ command, record: waitRecordFor(docPath, command), nowMs: now() });
  }

  /**
   * 到点了就跑一次那条命令，结果记进内存；返回这一拍的等待视图。
   * 只改内存，不改文档：条件没满足时 MUST NOT 改状态（那是 decide 的出口）。
   */
  async function probeWait(docPath, doc, config) {
    const command = waitCommandOf(doc);
    if (!command) {
      waitProbes.delete(docPath);
      return waitViewOf({ command: '', nowMs: now() });
    }
    let record = waitRecordFor(docPath, command);
    if (!record) {
      record = {
        command,
        since: now(),
        lastCode: null,
        lastAt: 0,
        lastSpawnAt: 0,
        checks: 0,
        ok: false,
        broken: false,
        timedOut: false,
        lastLines: [],
        checking: false,
      };
      waitProbes.set(docPath, record);
    }
    // 一轮还在跑、或者条件已经判坏、或者上一拍还没回来：都不再起进程。
    if (doc.block.state !== 'worked' || record.checking) {
      return waitViewOf({ command, record, nowMs: now() });
    }
    const rules = waitRulesOf(config);
    if (record.checks > 0 && now() - record.lastSpawnAt < rules.everyMs) {
      return waitViewOf({ command, record, nowMs: now() });
    }
    record.checks += 1;
    record.lastSpawnAt = now();
    record.checking = true;
    try {
      const outcome = await runWaitCommand(command, {
        cwd: workspaceRootOf(docPath),
        timeoutMs: rules.timeoutMs,
        // 只多给这两个变量（设计 D10）：本轮开始时间 + 文档绝对路径。别的宿主状态不外传。
        env: {
          ...process.env,
          ROUND_STARTED_MS: roundStartedMsOf(doc),
          ROUND_DOC: path.resolve(docPath),
        },
      });
      const verdict = classifyWait({
        configured: true,
        code: outcome?.code ?? null,
        timedOut: Boolean(outcome?.timedOut),
        missing: Boolean(outcome?.missing),
      });
      record.ok = verdict.ok;
      record.broken = verdict.broken;
      record.timedOut = Boolean(outcome?.timedOut);
      record.lastCode = outcome?.code ?? null;
      record.lastLines = Array.isArray(outcome?.lastLines) ? outcome.lastLines.slice(-5) : [];
      record.lastAt = now();
      if (verdict.broken) {
        setNote(docPath, 'wait-broken', clip(waitViewOf({ command, record, nowMs: now() }).detail, 500));
      }
    } catch (error) {
      // 探针自己出问题也只算「条件坏了」，不让 ticker 抛。
      record.ok = false;
      record.broken = true;
      record.timedOut = false;
      record.lastCode = null;
      record.lastLines = [errorCode(error)];
      record.lastAt = now();
      setNote(docPath, 'wait-broken', `探针跑不起来（${errorCode(error)}）`);
    } finally {
      record.checking = false;
    }
    return waitViewOf({ command, record, nowMs: now() });
  }

  function viewOf(docPath, doc, observation, wait = null) {
    const status = statusOf(doc);
    return {
      state: doc.block.state,
      round: doc.block.round,
      owner: doc.block.owner,
      session: doc.block.session,
      baseline: doc.block.baseline,
      progressBaseline: doc.block.progressBaseline,
      reason: doc.block.reason,
      updated: doc.block.updated,
      extras: doc.block.extras ?? {},
      hash: status.hash,
      total: status.total,
      done: status.done,
      remaining: status.remaining,
      archivedTotal: status.archivedTotal,
      completedTotal: status.completedTotal,
      planTotal: status.planTotal,
      idleMs: observation?.idleMs ?? 0,
      writeFailedForMs: writeFailedForMs(docPath),
      // 只给 decide 判「等没等到 / 等太久 / 条件坏了」，命令原文不进判定。
      wait: wait ?? waitViewFor(docPath, doc),
      // 工作时间窗口：decide 只看判好的 open / configured，自己不读时钟、不读文件。
      window: scheduleView(),
    };
  }

  /**
   * 带写锁的 CAS：读—判—写整段持锁，写完顺手把这一轮的行补进 ## 轮次记录。
   * 失败只返回结果，不抛。
   */
  function writeState(docPath, action = {}) {
    try {
      return withFileLock(docPath, () => {
        const doc = parseDocument(readDocText(docPath));
        const outcome = setStateDocument(doc, {
          expect: action.expect,
          set: action.to,
          reason: action.reason,
          owner: action.owner,
          session: action.session,
          round: action.round,
          baseline: action.baseline,
          // 排停是同状态写入（running / worked / closing → 自己）：不显式透传，setStateDocument
          // 会把它们刷成「现在」，等于把这一轮的进展基线挪到按下按钮那一刻（设计 D5）。
          progressBaseline: action.progressBaseline,
          archiveHash: action.archiveHash,
          extras: action.extras === undefined ? undefined : cleanExtras(action.extras),
          actor: 'plugin',
          now: clock(),
        });
        if (!outcome.ok) {
          return { ok: false, exitCode: outcome.exitCode, message: outcome.message, actual: outcome.actual };
        }
        let nextText = outcome.text;
        if (action.record) {
          const recorded = appendRecord(parseDocument(nextText), action.record);
          if (recorded) nextText = recorded;
        }
        writeFileAtomic(docPath, nextText);
        markWriteSuccess(docPath);
        return { ok: true, doc: parseDocument(nextText), text: nextText, previous: outcome.previous, state: outcome.state };
      });
    } catch (error) {
      markWriteFailure(docPath, error);
      return { ok: false, message: `写不进文档：${errorCode(error)}`, error };
    }
  }

  function loadDoc(docPath) {
    const text = readDocText(docPath);
    return { text, doc: parseDocument(text) };
  }

  // ---------- 文档合法性判定 ----------
  //
  // 放在 decide 之前（设计 1）：ready / worked / closing 三个决策点只在这一处把关。
  // 只拦 exitCode >= 1（设计 2），warning 不算；running 不判（设计 3），done 不写（设计 6）。

  /** 别的 Host 正在跑这一份（复用 snapshot 里同一条 owner 比较）。 */
  function isForeignRunning(doc) {
    return doc?.block?.state === 'running' && Boolean(doc.block.owner) && doc.block.owner !== hostId;
  }

  /**
   * 把文档写成 blocked(check-failed)：只改状态块，顺手追加一行轮次记录，正文一个字节不动。
   * state 本身不合法（例如 `in-progress`）时转移表会拒绝写入，这里退一步只修 state：
   * 状态块若还有别的硬问题就不写——宁可停着报错，也不把块写得更坏。
   */
  function blockForCheck(docPath, doc, detail) {
    const round = roundNumber(doc.block.state, doc.block.round, doc.block.extras) || 0;
    const record = () => blockedRecord({ round, reason: 'check-failed', detail, now: clock() });
    const written = writeState(docPath, {
      expect: doc.block.state,
      to: 'blocked',
      reason: 'check-failed',
      record: record(),
    });
    if (written.ok || STATES.includes(doc.block.state)) return written;
    return repairBlockedState(docPath, doc.block.state, record());
  }

  function repairBlockedState(docPath, expectState, record) {
    try {
      return withFileLock(docPath, () => {
        const text = readDocText(docPath);
        const current = parseDocument(text);
        if (!current.block.found) return { ok: false, exitCode: 1, message: '缺少状态块' };
        if (current.block.state !== expectState) {
          return {
            ok: false,
            exitCode: 4,
            message: `并发冲突：--expect ${expectState}，文件里是 ${current.block.state}，未写盘`,
            actual: current.block.state,
          };
        }
        const other = validateStateBlock(current.block).filter((problem) => problem.code !== 'STATE_INVALID');
        if (other.length > 0) {
          return {
            ok: false,
            exitCode: 1,
            message: `状态块还有别的问题，先修它：${other.map((problem) => problem.message).join('；')}`,
          };
        }
        const range = blockRange(current);
        if (!range) return { ok: false, exitCode: 1, message: '状态块缺少结尾 -->，先修它' };
        const model = { ...current.block, state: 'blocked', reason: 'check-failed', updated: clock().toISOString() };
        let nextText =
          text.slice(0, range.start) + renderStateBlock(model, { eol: current.eol }) + text.slice(range.end);
        const repaired = validateStateBlock(parseDocument(nextText).block);
        if (repaired.length > 0) {
          return {
            ok: false,
            exitCode: 1,
            message: `修完状态块仍不合法：${repaired.map((problem) => problem.message).join('；')}`,
          };
        }
        if (record) {
          const recorded = appendRecord(parseDocument(nextText), record);
          if (recorded) nextText = recorded;
        }
        writeFileAtomic(docPath, nextText);
        markWriteSuccess(docPath);
        return { ok: true, doc: parseDocument(nextText), text: nextText, state: 'blocked' };
      });
    } catch (error) {
      markWriteFailure(docPath, error);
      return { ok: false, message: `写不进文档：${errorCode(error)}`, error };
    }
  }

  function configFor(docPath) {
    return readConfig(docPath, { dir: configDir });
  }

  // ---------- 开一轮 ----------

  async function ensureWorkspace(config, docPath) {
    // 计划在 <工作区>/round-loop/plan.md 里：默认工作区是它的根，不是 round-loop/ 子目录。
    const target = config.workspace ? path.resolve(config.workspace) : workspaceRootOf(docPath);
    try {
      const workspace = await getWorkspace(target);
      return workspace?.id ? workspace : null;
    } catch (error) {
      log(`找/建工作区失败：${errorCode(error)}`);
      return null;
    }
  }

  async function openRound(docPath, doc, config) {
    if (opening.has(docPath)) return { action: 'busy' };
    opening.add(docPath);
    try {
      const problem = templateProblem(config.open, config.close);
      if (problem) {
        writeState(docPath, {
          expect: doc.block.state,
          to: 'blocked',
          reason: problem,
          record: blockedRecord({ round: roundNumber(doc.block.state, doc.block.round), reason: problem, now: clock() }),
        });
        return { action: 'blocked', reason: problem };
      }

      const controller = getController();
      if (!controller || typeof controller.create !== 'function' || typeof controller.prompt !== 'function') {
        setNote(docPath, 'create-failed', '这台宿主的插件接口里没有 sessionController，拉不起对话。');
        writeState(docPath, {
          expect: doc.block.state,
          to: 'blocked',
          reason: 'create-failed',
          record: blockedRecord({ round: roundNumber(doc.block.state, doc.block.round), reason: 'create-failed' }),
        });
        return { action: 'blocked', reason: 'create-failed' };
      }

      const workspace = await ensureWorkspace(config, docPath);
      if (!workspace) {
        writeState(docPath, {
          expect: 'ready',
          to: 'blocked',
          reason: 'create-failed',
          record: blockedRecord({ round: roundNumber('ready', doc.block.round), reason: 'create-failed', detail: '没有工作区' }),
        });
        return { action: 'blocked', reason: 'create-failed' };
      }

      // 先写状态、后开对话：两个 Host 同时看到 ready 时，只有一个能把 running 写进去。
      const locked = writeState(docPath, {
        expect: 'ready',
        to: 'running',
        owner: hostId,
        session: '',
        baseline: doc.hash,
        // 进行中的轮号写进 extras：round 记的是「已收完的轮数」，被停住的这一轮也要说得清是第几轮。
        // activeSince 给收尾时的轮次记录算「开始时间 / 耗时」。
        extras: {
          active: roundNumber('ready', doc.block.round),
          activeSince: new Date(now()).toISOString(),
        },
      });
      if (!locked.ok) {
        return { action: 'cas-lost', message: locked.message, actual: locked.actual };
      }

      const session = sessionSettingsFor(config);

      let sessionId = '';
      try {
        const created = await controller.create({
          workspaceId: workspace.id,
          ...(session.preset ? { agentPreset: session.preset } : {}),
          ...(session.model ? { model: session.model } : {}),
        });
        sessionId = String(created?.sessionId || created?.id || '');
        if (!sessionId) throw new Error('宿主没有返回会话 id');
      } catch (error) {
        await failRound(docPath, 'running', 'create-failed', `拉不起对话：${errorCode(error)}`);
        return { action: 'blocked', reason: 'create-failed' };
      }

      if (session.provider && session.model && typeof controller.selectModel === 'function') {
        try {
          await controller.selectModel({
            sessionId,
            provider: session.provider,
            model: session.model,
            ...(session.effort ? { reasoningEffort: session.effort } : {}),
          });
        } catch (error) {
          await failRound(docPath, 'running', 'create-failed', `这个模型用不了：${errorCode(error)}`, sessionId);
          return { action: 'blocked', reason: 'create-failed' };
        }
      }

      // 绑定会话也可能和「强制停」撞在同一拍：这次写入失败就不再发开场句，
      // 免得留下一个文档里没记着、永远不会被收尾的对话（设计 D5）。
      const bound = writeState(docPath, { expect: 'running', to: 'running', owner: hostId, session: sessionId });
      if (!bound.ok) return { action: 'cas-lost', message: bound.message, actual: bound.actual };

      const round = roundNumber('running', doc.block.round);
      const vars = {
        doc: docPath,
        round,
        granularity: config.granularity || '一次做一格',
        prev: previousRecord(doc),
      };
      // 前缀在前、模板在后：路径永远取自这份文档；模板里想再引用就用 {{doc}}，不会重复出现两遍。
      const rendered = renderTemplate(config.open, vars);
      try {
        await controller.prompt(
          {
            sessionId,
            content: [{ type: 'text', text: openingPrefix(docPath, { rendered }) + rendered }],
            requestId: randomUUID(),
          },
          promptSignal(),
        );
      } catch (error) {
        await failRound(docPath, 'running', 'prompt-failed', `开场句没发出去：${errorCode(error)}`, sessionId);
        return { action: 'blocked', reason: 'prompt-failed' };
      }

      return { action: 'opened', round, sessionId };
    } finally {
      opening.delete(docPath);
    }
  }

  function previousRecord(doc) {
    const records = parseRecords(doc);
    return records.length > 0 ? records[0].text : '（这是第一轮）';
  }

  async function failRound(docPath, expect, reason, detail, sessionId) {
    let round = 0;
    try {
      const current = loadDoc(docPath).doc;
      round = roundNumber(current.block.state, current.block.round);
    } catch {
      round = 0;
    }
    const written = writeState(docPath, {
      expect,
      to: 'blocked',
      reason,
      ...(sessionId ? { session: sessionId } : {}),
      record: blockedRecord({ round, reason, detail: clip(detail, 200), now: clock() }),
    });
    if (!written.ok) setNote(docPath, reason, detail);
    return written;
  }

  // ---------- 发收尾句 ----------

  async function sendClosing(docPath, doc, config) {
    if (closing.has(docPath)) return { action: 'busy' };
    closing.add(docPath);
    try {
      const controller = getController();
      const sessionId = doc.block.session || '';
      if (!controller || typeof controller.prompt !== 'function' || !sessionId) {
        writeState(docPath, {
          expect: 'worked',
          to: 'blocked',
          reason: 'no-session',
          record: blockedRecord({ round: roundNumber('worked', doc.block.round), reason: 'no-session' }),
        });
        return { action: 'blocked', reason: 'no-session' };
      }

      const locked = writeState(docPath, { expect: 'worked', to: 'closing' });
      if (!locked.ok) return { action: 'cas-lost', message: locked.message };

      const vars = {
        doc: docPath,
        round: roundNumber('worked', doc.block.round),
        granularity: config.granularity || '一次做一格',
        prev: previousRecord(doc),
      };
      try {
        await controller.prompt(
          {
            sessionId,
            content: [{ type: 'text', text: renderTemplate(config.close, vars) }],
            requestId: randomUUID(),
          },
          promptSignal(),
        );
      } catch (error) {
        writeState(docPath, {
          expect: 'closing',
          to: 'blocked',
          reason: 'closing-failed',
          record: blockedRecord({ round: roundNumber('closing', doc.block.round), reason: 'closing-failed', detail: clip(errorCode(error), 200) }),
        });
        return { action: 'blocked', reason: 'closing-failed' };
      }
      return { action: 'closing', sessionId };
    } finally {
      closing.delete(docPath);
    }
  }

  // ---------- 收尾判定与自动归档（done 只在这里写） ----------
  //
  // 顺序是设计 D3 的硬要求：
  //   ① 先判这一轮有没有可追踪的进展；没有就 blocked，不归档、不重试、不跑终验；
  //   ② 只有「归档后活跃清单会清空」才跑终验命令，而且命令在持锁之前跑（不长期占文档锁）；
  //   ③ 持锁重读，确认状态 / 活跃清单哈希 / 归档哈希与判定时一致；不一致就不写，下一拍重判；
  //   ④ 移动已勾项、追加插件事件、更新两个哈希与下一轮基线、推进状态 —— 一次原子写。

  function sameCloseInputs(expected, current) {
    return (
      expected.block.state === current.block.state &&
      expected.hash === current.hash &&
      expected.archiveHash === current.archiveHash
    );
  }

  /** 收尾那一行：正常轮次用 roundRecord，档位停住用 blockedRecord；有归档就带上「归档 N 项」。 */
  function closingRecord({ doc, verdict, finishedRound, session }) {
    if (verdict.to === 'blocked') {
      return blockedRecord({
        round: finishedRound,
        reason: verdict.reason,
        detail: clip(verdict.detail, 200),
        archived: verdict.movedCount ?? 0,
        now: clock(),
      });
    }
    return roundRecord({
      round: finishedRound,
      done: doc.counts.done,
      total: doc.counts.total,
      state: verdict.to,
      session,
      startedAt: doc.block.extras?.activeSince ?? null,
      archived: verdict.movedCount ?? 0,
      now: clock(),
    });
  }

  /**
   * 收尾事务：持锁重读、复核、一次原子写。
   * 没有可追踪进展的判定只改状态块 + 追加一行；其余判定把归档、事件、哈希、基线、状态一起写完。
   */
  function writeCloseTransaction(docPath, expected, gate, settings) {
    try {
      return withFileLock(docPath, () => {
        const text = readDocText(docPath);
        const current = parseDocument(text);
        if (!sameCloseInputs(expected, current)) {
          return {
            ok: false,
            casLost: true,
            exitCode: 4,
            message: '并发冲突：收尾判定之后文档被改过（状态、活跃清单或归档哈希变了），本轮不写盘',
          };
        }

        const raw = closeRound(current, { gate, settings });
        const finishedRound = roundNumber(current.block.state, current.block.round, current.block.extras);
        // 排了「本轮结束后停」：这一轮照常收完，只在本该写 ready 时改写成 blocked(human-stop)。
        // 判定是 done、或本来就因更具体的原因进 blocked（假完成 / 回退 / 空转 / 终验没过）时不动它（设计 D3）。
        const verdict =
          raw.to === 'ready' && current.block.extras?.stopAfter
            ? { ...raw, ok: false, to: 'blocked', reason: 'human-stop', round: finishedRound }
            : raw;
        const session = current.block.session || '';
        const record = closingRecord({ doc: current, verdict, finishedRound, session });

        // 假完成 / 进度回退 / 空转：只写 blocked，不动清单，也不归档。
        if (verdict.to === 'blocked' && !verdict.closeTransaction) {
          const outcome = setStateDocument(current, {
            expect: current.block.state,
            set: 'blocked',
            reason: verdict.reason,
            actor: 'plugin',
            now: clock(),
          });
          if (!outcome.ok) {
            return { ok: false, exitCode: outcome.exitCode, message: outcome.message, actual: outcome.actual };
          }
          let nextText = outcome.text;
          const recorded = appendRecord(parseDocument(nextText), record);
          if (recorded) nextText = recorded;
          writeFileAtomic(docPath, nextText);
          markWriteSuccess(docPath);
          return { ok: true, doc: parseDocument(nextText), text: nextText, verdict, moved: [], casLost: false };
        }

        const plan = planArchive(current);
        const step = transition(
          current.block,
          {
            to: verdict.to,
            actor: 'plugin',
            reason: verdict.reason,
            // 排停改写出来的 blocked(human-stop) 也带上这一轮的轮号：它确实收完了，
            // 不记的话恢复之后同一个轮号会再跑一遍（设计 D3）。其余 blocked 判定没有 round。
            round: verdict.round,
            session: '',
            baseline: plan.nextHash,
            progressBaseline: verdict.progressBaseline === undefined ? null : verdict.progressBaseline,
            archiveHash: plan.archiveHash,
            extras: { ...(verdict.extras ?? {}), active: null, activeSince: null },
          },
          { now: clock(), remaining: plan.remaining },
        );
        if (!step.ok) {
          return { ok: false, exitCode: step.exitCode, message: step.message, actual: current.block.state };
        }

        const archived = archiveDocument(current, { moved: plan.moved, block: step.block, record });
        if (!archived.ok) {
          return { ok: false, exitCode: archived.exitCode ?? 1, message: archived.message };
        }
        writeFileAtomic(docPath, archived.text);
        markWriteSuccess(docPath);
        return {
          ok: true,
          doc: parseDocument(archived.text),
          text: archived.text,
          verdict,
          moved: archived.moved ?? [],
          casLost: false,
        };
      });
    } catch (error) {
      markWriteFailure(docPath, error);
      return { ok: false, message: `写不进文档：${errorCode(error)}`, error };
    }
  }

  async function judgeRound(docPath, doc, config) {
    if (judging.has(docPath)) return { action: 'busy' };
    judging.add(docPath);
    try {
      const fresh = loadDoc(docPath);
      // 收尾复核前再判一次：tickOne 的解析与这次重读之间，文档可能已经被改坏。
      // 不合法就不签字完成，也不跑终验命令（省一次子进程）。
      const checked = checkDocument(fresh.doc);
      if (checked.exitCode >= 1) {
        const detail = checkDetailOf(checked);
        const written = blockForCheck(docPath, fresh.doc, detail);
        const text = detail || 'check 没过';
        if (written.ok) {
          setNote(docPath, 'check-failed', `收尾复核没过，已停：${text}`);
        } else {
          setNote(docPath, 'check-failed', `收尾复核没过：${text}；写不进状态（${written.message ?? '未知原因'}）`);
        }
        return {
          action: written.ok ? 'blocked' : 'write-failed',
          reason: 'check-failed',
          verdict: { ok: false, to: 'blocked', reason: 'check-failed', detail },
        };
      }
      clearNote(docPath, 'check-failed');

      const settings = settingsFor(config);

      // ① 先判进展（不跑终验）：没有进展就立刻停，不花一次子进程。
      const probe = closeRound(fresh.doc, { settings });
      if (probe.to === 'blocked' && !probe.closeTransaction) {
        const written = writeCloseTransaction(docPath, fresh.doc, null, settings);
        if (!written.ok) {
          if (written.casLost) return { action: 'cas-lost', message: written.message };
          setNote(docPath, 'write-fail', written.message ?? '写不进文档');
          return { action: 'write-failed', reason: probe.reason, verdict: probe };
        }
        return { action: 'blocked', reason: probe.reason, verdict: written.verdict };
      }

      // ② 归档后清单会清空，才跑终验；命令在持锁之前跑。
      let gate = null;
      const command = String(config.gate ?? '').trim();
      if (probe.to === 'done' && command) {
        gate = await runGate(command, {
          cwd: config.workspace ? path.resolve(config.workspace) : path.dirname(docPath),
          timeoutMs: config.gateTimeoutMs,
        });
        log(`终验命令退出码 ${gate.code}${gate.timedOut ? '（超时）' : ''}`);
      }

      // ③④ 持锁重读、复核、一次原子写；文档在判定后变过就不写。
      const written = writeCloseTransaction(docPath, fresh.doc, gate, settings);
      if (!written.ok) {
        if (written.casLost) return { action: 'cas-lost', message: written.message };
        setNote(docPath, 'write-fail', written.message ?? '写不进文档');
        return { action: 'write-failed', verdict: probe };
      }

      const verdict = written.verdict;
      const note =
        gate && !gate.ok
          ? `终验命令退出码 ${gate.code ?? '?'}；最后 ${gate.lastLines.length} 行输出：\n${gate.lastLines.join('\n')}`
          : '';
      if (note) setNote(docPath, verdict.reason ?? 'gate-failed', note);
      return { action: verdict.to, verdict, moved: written.moved?.length ?? 0 };
    } finally {
      judging.delete(docPath);
    }
  }

  // ---------- 一拍 ----------

  async function tickOne(docPath, givenConfig) {
    const target = path.resolve(String(docPath));
    try {
      if (opening.has(target) || closing.has(target) || judging.has(target)) return { action: 'busy' };

      const { config } = givenConfig ? { config: givenConfig } : configFor(target);
      let loaded;
      try {
        loaded = loadDoc(target);
      } catch (error) {
        setNote(target, 'read-fail', `读不到文档（${errorCode(error)}）`);
        return { action: 'error', reason: 'read-fail' };
      }
      const { doc } = loaded;
      if (!doc.block.found) {
        setNote(target, 'not-adopted', '这份文档还没有状态块，先跑 round-loop adopt。');
        return { action: 'blocked', reason: 'not-adopted' };
      }

      // format 只认当前格式：旧文档是迁移输入，不是可跑的文档。
      // 这里一个字节都不写（源文件要保持原样），只在面板上说清下一步。
      if (doc.block.format !== CURRENT_FORMAT) {
        setNote(
          target,
          'format-outdated',
          `这份文档是 format: ${doc.block.format ?? '（没写）'}，当前只跑 format: ${CURRENT_FORMAT}；` +
            '用面板的「格式化」（或 round-loop adopt）生成 v2 副本，源文件保持不变。',
        );
        return { action: 'noop', reason: 'format-outdated' };
      }

      // 会话观察只用于面板显示：读失败只产生 unknown，不改文档、不参与 decide。
      try {
        await sampleSession(target, doc);
      } catch (error) {
        log(`采样会话状态失败 ${target}：${errorCode(error)}`);
      }

      // 判合法性先于 decide：不合法就只停、不开对话、不发收尾句、不判 done。
      const state = doc.block.state;
      if (state === 'done') {
        // done 只进不出（设计 6）：只在面板上说一声，一个字节都不改。
        const checked = checkDocument(doc);
        if (checked.exitCode >= 1) {
          setNote(
            target,
            'check-failed',
            `这份文档已经 done，但现在不合法：${checkDetailOf(checked) || 'check 没过'}；done 只进不出，本拍不改写。`,
          );
        } else {
          clearNote(target, 'check-failed');
        }
      } else if (state === 'running') {
        // running 不判（设计 3）：中间态可能短暂缺行。只有「别处正在跑」时留一条备注（设计 6）。
        if (isForeignRunning(doc)) {
          const checked = checkDocument(doc);
          if (checked.exitCode >= 1) {
            setNote(
              target,
              'check-failed',
              `这份文档正在别处跑（${doc.block.owner}），但它不合法：${checkDetailOf(checked) || 'check 没过'}；本 Host 不改写。`,
            );
            return { action: 'wait', reason: 'check-failed' };
          }
          clearNote(target, 'check-failed');
        }
      } else if (state === 'blocked') {
        // 已经是 blocked 就不再写（设计 4）：只留一条面板可见的说明，不刷 updated、不刷轮次记录。
        const checked = checkDocument(doc);
        if (checked.exitCode >= 1) {
          setNote(
            target,
            'check-failed',
            `文档仍然不合法：${checkDetailOf(checked) || 'check 没过'}；停着等人修，本拍不改写。`,
          );
          return { action: 'noop', reason: 'check-failed' };
        }
        clearNote(target, 'check-failed');
      } else {
        // ready / worked / closing，以及自造的状态：走同一条 check-failed。
        // 例外是 worked 的「这一轮没有进展」：它不是格式错，交给 decide 写 false-done /
        // progress-regression，别让 reason 变成笼统的 check-failed。
        const checked = checkDocument(doc);
        const progressOnly = state === 'worked' && !checked.problems.some((problem) => problem.exitCode === 1);
        if (checked.exitCode >= 1 && !progressOnly) {
          const detail = checkDetailOf(checked);
          const written = blockForCheck(target, doc, detail);
          const problems = { exitCode: checked.exitCode, problems: checked.problems };
          if (!written.ok) {
            setNote(target, 'check-failed', `文档不合法：${detail || 'check 没过'}；写不进状态（${written.message ?? '未知原因'}）`);
            return { action: 'write-failed', reason: 'check-failed', check: problems };
          }
          setNote(target, 'check-failed', `文档不合法，已停：${detail || 'check 没过'}`);
          return { action: 'blocked', reason: 'check-failed', check: problems };
        }
        clearNote(target, 'check-failed');
      }

      const observation = observe(target, doc);
      // 外部等待（设计 D5）：只有 worked 才会真起进程；结果进 view，decide 仍是纯函数。
      const wait = await probeWait(target, doc, config);
      const view = viewOf(target, doc, observation, wait);
      const decision = decide(view, now(), settingsFor(config));

      if (decision.kind === 'open') return await openRound(target, doc, config);
      if (decision.kind === 'closing') return await sendClosing(target, doc, config);
      if (decision.kind === 'judge') return await judgeRound(target, doc, config);
      if (decision.kind === 'block') {
        const written = writeState(target, {
          expect: view.state,
          to: 'blocked',
          reason: decision.reason,
          record: blockedRecord({
            round: roundNumber(view.state, view.round),
            reason: decision.reason,
            detail: clip(decision.detail, 200),
            now: clock(),
          }),
        });
        if (!written.ok) setNote(target, decision.reason, decision.detail);
        return { action: written.ok ? 'blocked' : 'write-failed', reason: decision.reason };
      }
      return { action: decision.kind, why: decision.why };
    } catch (error) {
      log(`tickOne ${target} 失败：${error?.stack ?? errorCode(error)}`);
      setNote(target, 'internal', `内部错误：${errorCode(error)}`);
      return { action: 'error', reason: 'internal' };
    }
  }

  async function tickAll() {
    if (ticking.running) return { action: 'skipped', why: '上一拍还没跑完' };
    ticking.running = true;
    try {
      const entries = listConfigs({ dir: configDir });
      const results = [];
      for (const entry of entries) {
        results.push({ doc: entry.config.doc, ...(await tickOne(entry.config.doc, entry.config)) });
      }
      return { action: 'ticked', results };
    } catch (error) {
      log(`扫配置目录失败：${errorCode(error)}`);
      return { action: 'error', message: errorCode(error) };
    } finally {
      ticking.running = false;
    }
  }

  // ---------- 工具动作 ----------

  /**
   * save / start 共用的前置校验（设计 D4）：文档存在 → 有状态块 → format: 2 → check 通过。
   * 只读：不通过时任何文件都不写。
   * @param {string} docPath - 任务文档。
   * @returns {{ok: boolean, target: string, doc?: object, text?: string}}
   */
  function inspectForSave(docPath) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) {
      return { ok: false, target, text: `这个路径下没有文件：${docPath === undefined ? '（没给路径）' : docPath}` };
    }
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, target, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    if (!doc.block.found) {
      return { ok: false, target, doc, text: '这份文档还没有状态块，先跑 round-loop adopt，再把开场句模板配好。' };
    }
    if (doc.block.format !== CURRENT_FORMAT) {
      return {
        ok: false,
        target,
        doc,
        text:
          `这是 format: ${doc.block.format ?? '（没写）'} 文档：当前只能跑 format: ${CURRENT_FORMAT}。` +
          '用面板的「格式化」（或 round-loop adopt）生成 v2 副本再来；源文件保持原样。',
      };
    }
    const checked = checkDocument(doc);
    if (!checked.ok) {
      return {
        ok: false,
        target,
        doc,
        text: `check 没过（退出码 ${checked.exitCode}）：${checked.problems[0]?.message ?? '文档不合法'}。修好再来。`,
      };
    }
    return { ok: true, target, doc };
  }

  /** 正在跑的三态：这份文档正在一轮里，配置与计划位都不许动。 */
  function inRoundState(state) {
    return state === 'running' || state === 'worked' || state === 'closing';
  }

  /**
   * save：只写配置，不改文档状态、不改文档字节（设计 D1 / D4）。
   * 校验全部通过才写 ~/.dsh/round-loop/；被拒绝时配置文件一个字节都不动。
   * @param {string} docPath - 任务文档。
   * @param {object} [patch] - open / close / granularity / maxRounds / waitTimeoutMinutes / 四项会话设置等。
   * @returns {object} { ok, file, config, text }
   */
  function save(docPath, patch = {}) {
    const inspected = inspectForSave(docPath);
    if (!inspected.ok) return { ok: false, text: inspected.text };
    const { target, doc } = inspected;
    const state = String(doc.block.state ?? '');
    const configPatch = pickConfigPatch(patch ?? {});
    const merged = { ...configFor(target).config, ...configPatch };
    const problem = templateProblem(merged.open, merged.close);
    if (problem) {
      return {
        ok: false,
        text: `没保存：缺${problem === 'no-template' ? '开场句模板' : '收尾句模板'}。把 open 和 close 一起传进来（或让人在面板上填）再 save。`,
      };
    }
    if (inRoundState(state)) {
      const round = roundNumber(state, doc.block.round, doc.block.extras);
      return {
        ok: false,
        text: `没保存：这份文档正在第 ${round} 轮（状态 ${state}）。先 stop、等它停下来再改设置；配置文件与文档都没动。`,
      };
    }
    let saved;
    try {
      saved = writeConfig(target, configPatch, { dir: configDir });
    } catch (error) {
      return { ok: false, text: `没保存：写不进配置（${errorCode(error)}）。` };
    }
    return {
      ok: true,
      file: saved.file,
      config: saved.config,
      text: [
        `已保存：文档状态还是 ${state || '（没写）'}，一个字节都没动。`,
        ...configEchoLines(saved.config, {
          configExists: true,
          configFile: saved.file,
          gateConfigured: Boolean(String(saved.config.gate ?? '').trim()),
        }),
      ].join('\n'),
    };
  }

  /**
   * load：把一份通过校验的文档放进工作区的计划位（<工作区>/round-loop/plan.md）。
   * 工作区参数优先；缺省按 workspaceRootOf(doc)。源文件不归这里管，一个字节都不动。
   * @param {string} docPath - 要加载的文档。
   * @param {{workspace?: string}} [options] - 目标工作区（绝对路径）。
   * @returns {object} { ok, target, source, backup, alreadyLoaded, text }
   */
  function load(docPath, options = {}) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) {
      return { ok: false, text: `这个路径下没有文件：${docPath === undefined ? '（没给路径）' : docPath}` };
    }
    // 先只读校验：不通过就不碰计划位（旧计划一个字节都不动）。
    const checked = check(target);
    if (!checked.passed) {
      return {
        ok: false,
        exitCode: checked.exitCode,
        problems: checked.problems,
        warnings: checked.warnings,
        text: [
          `没加载：check 没过（退出码 ${checked.exitCode}），计划位一个字节都没动。`,
          ...(checked.problems ?? []).map((problem) => `- ${problem.message}`),
          ...(checked.warnings ?? []).map((warning) => `- 提醒：${warning.message}`),
          `下一步：${checked.next}`,
        ].join('\n'),
      };
    }
    const workspace = String(options.workspace ?? '').trim();
    const root = workspace ? path.resolve(workspace) : workspaceRootOf(target);
    const loaded = loadPlan(root, target);
    if (!loaded.ok) {
      return {
        ...loaded,
        ok: false,
        text: [
          `没加载：${loaded.message ?? '计划位没写成。'}`,
          ...((loaded.check?.problems ?? []).map((problem) => `- ${problem.message}`)),
          '源文件没动。',
        ].join('\n'),
      };
    }
    const backupLine = loaded.backup ? `最近一份备份：${loaded.backup}` : '';
    if (loaded.alreadyLoaded) {
      return {
        ...loaded,
        ok: true,
        text: [`已经是这份计划：${loaded.target}（一个字节都没写）。`, backupLine].filter(Boolean).join('\n'),
      };
    }
    return {
      ...loaded,
      ok: true,
      workspace: root,
      text: [
        `已加载：${loaded.target}`,
        `来源：${loaded.source}（源文件没动）。`,
        loaded.backup ? `上一份计划已备份：${loaded.backup}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }

  /**
   * start = save + 上膛（设计 D4）：先校验、后写配置；被拒绝时配置文件一个字节都不动。
   */
  async function start(docPath, options = {}) {
    const patch = pickConfigPatch(options);
    const inspected = inspectForSave(docPath);
    if (!inspected.ok) return { ok: false, text: inspected.text };
    const { target, doc } = inspected;
    const state = String(doc.block.state ?? '');
    const merged = { ...configFor(target).config, ...patch };
    const problem = templateProblem(merged.open, merged.close);
    if (problem) {
      return {
        ok: false,
        text: `没开跑：缺${problem === 'no-template' ? '开场句模板' : '收尾句模板'}。在面板上填好这两句再 start。`,
      };
    }
    if (state === 'done') {
      return { ok: false, text: '这份文档已经 done，不再开任何对话。' };
    }
    if (state === 'running') {
      const round = roundNumber(state, doc.block.round, doc.block.extras);
      return {
        ok: false,
        text: `已经在跑：第 ${round} 轮，状态 ${state}，会话 ${doc.block.session || '（还没建出来）'}。没有再建一个。`,
      };
    }
    if (state === 'worked' || state === 'closing') {
      const round = roundNumber(state, doc.block.round, doc.block.extras);
      return {
        ok: false,
        text: `这一轮还没收尾：第 ${round} 轮，状态 ${state}。等它收完再 start；配置与文档都没动。`,
      };
    }

    let saved;
    try {
      saved = writeConfig(target, patch, { dir: configDir });
    } catch (error) {
      return { ok: false, text: `没开跑：写不进配置（${errorCode(error)}）。` };
    }

    if (state === 'ready') {
      return {
        ok: true,
        text: `已经挂上了：第 ${roundNumber('ready', doc.block.round)} 轮，${autoStartText()}（配置在 ${saved.file}）。`,
      };
    }

    const written = writeState(target, { expect: 'blocked', to: 'ready', extras: { idle: 0 } });
    if (!written.ok) return { ok: false, text: `没开跑：${written.message ?? '写不进文档'}` };
    return {
      ok: true,
      text: `已挂上：第 ${roundNumber('ready', doc.block.round)} 轮，${autoStartText()}（配置在 ${saved.file}）。`,
    };
  }

  /**
   * 停（两种停法）：
   *   · 默认「本轮结束后停」（设计 D1 / D3）：这一轮照常收完，下一轮不开。
   *     running / worked / closing 只加 stopAfter；ready 立刻写 blocked(human-stop)；
   *     blocked / done / 已经排过停只回话，一个字节都不写。
   *   · force（「强制停」）= 放弃这一轮：跑着三态立刻写 blocked(human-force-stop)，
   *     同一次写入清掉 session / wait / stopAfter / activeSince，被放弃的轮号留在 active；
   *     不做收尾、不加轮号、不碰会话。ready 仍走软停的 ready 分支，blocked / done 只回话。
   * 两种停法都可能正好撞上收尾事务那一拍：CAS 输了就重读一次再判，最多两次（设计 D6）。
   */
  async function stop(docPath, options = {}) {
    const force = Boolean(options?.force);
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) return { ok: false, text: `这个路径下没有文件：${docPath ?? ''}` };
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!doc.block.found) return { ok: false, text: '这份文档没有状态块，没有可停的轮次。' };
      const state = doc.block.state;
      const round = roundNumber(state, doc.block.round, doc.block.extras);
      if (state === 'blocked') {
        return { ok: true, text: `已经停着（${reasonText(doc.block.reason)}）：第 ${round} 轮，要接着跑就 resume。` };
      }
      if (state === 'done') return { ok: false, text: `已经 done：第 ${round} 轮收完，没有什么可停的。` };
      const inRound = state === 'running' || state === 'worked' || state === 'closing';
      let written;
      if (force && inRound) {
        const oldSession = String(doc.block.session ?? '').trim();
        written = writeState(target, {
          expect: state,
          to: 'blocked',
          reason: 'human-force-stop',
          // 同一次写入清掉绑定：留着 session，被放弃的会话把文档写成 worked 后还会被收尾，循环自己转起来（设计 D2）。
          session: '',
          // 轮号不加：这一轮没算收完。被放弃的轮号留在 active（设计 D3），activeSince 清掉免得算出一个假耗时。
          extras: { active: round, wait: null, stopAfter: null, activeSince: null },
          record: blockedRecord({
            round,
            reason: 'human-force-stop',
            detail: `放弃写入前的 ${state} 状态；旧会话 ${oldSession || '（还没建出来）'}`,
            now: clock(),
          }),
        });
        if (written.ok) {
          return {
            ok: true,
            text:
              `第 ${round} 轮：强制停住了——这一轮被放弃（已勾项不归档、不算收完、轮号不加），` +
              '原来的会话没有被取消、也没给它发消息。要接着跑就 resume，会用新会话重跑这一轮。',
          };
        }
      } else if (inRound) {
        if (doc.block.extras?.stopAfter) {
          return {
            ok: true,
            text: `第 ${round} 轮已经排上了：这一轮收完就停，不再开下一轮。等它自己收尾，不用再点。`,
          };
        }
        const command = waitCommandOf(doc);
        written = writeState(target, {
          expect: state,
          to: state,
          // 排停不改这一轮的任何判定：两个进度基线与清单指纹原样透传（设计 D5）。
          baseline: doc.block.baseline,
          progressBaseline: doc.block.progressBaseline,
          archiveHash: doc.block.archiveHash,
          // worked + wait：排了停就不必再等外部事件，把清 wait 放进同一次写入（设计 D4）。
          extras: { stopAfter: 1, ...(state === 'worked' && command ? { wait: null } : {}) },
        });
        if (written.ok) {
          return {
            ok: true,
            text:
              `第 ${round} 轮：排上了「本轮结束后停」——这一轮照常收完（归档、轮次记录照旧），` +
              '然后停在 blocked（人叫停），不再开下一轮；不打断当前这一轮。' +
              (state === 'worked' && command ? '这一轮不再等外部事件，直接进收尾。' : ''),
          };
        }
      } else {
        written = writeState(target, {
          expect: state,
          to: 'blocked',
          reason: 'human-stop',
          // 把没开跑的这一轮号留在 extras 里：面板与轮次记录说的是同一轮（ready 时 round 还没加）。
          extras: { active: round },
          record: blockedRecord({ round, reason: 'human-stop', now: clock() }),
        });
        if (written.ok) {
          return {
            ok: true,
            text: `已经停住：第 ${round} 轮还没开跑，状态写成 blocked（人叫停）。要接着跑就 resume。`,
          };
        }
      }

      // 不是 CAS 输了（写不进盘、状态块坏了）就别重试；输了就重读一次按新状态再判。
      if (written.exitCode !== 4) return { ok: false, text: `没停下来：${written.message ?? '写不进文档'}` };
      try {
        doc = loadDoc(target).doc;
      } catch (error) {
        return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
      }
    }
    return { ok: false, text: '没停下来：文档正在被别的动作改写，下一拍再点一次。' };
  }

  async function resume(docPath) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) return { ok: false, text: `这个路径下没有文件：${docPath ?? ''}` };
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    if (!doc.block.found) return { ok: false, text: '这份文档没有状态块，先 adopt。' };
    if (doc.block.state !== 'blocked') {
      return { ok: false, text: `现在就在跑（${doc.block.state}），不用重跑。` };
    }
    const written = writeState(target, { expect: 'blocked', to: 'ready', reason: '', extras: { idle: 0 } });
    if (!written.ok) return { ok: false, text: `没重跑：${written.message ?? '写不进文档'}` };
    return { ok: true, text: `重跑了：第 ${roundNumber('ready', doc.block.round)} 轮，下一拍开跑。` };
  }

  /**
   * 人点「跳过等待」（设计 D8）：CAS 清掉这一轮的 wait、状态保持 worked，在 ## 轮次记录 留一行。
   * 不新增状态、不新增工具动作。不在 worked 或没有 wait 时一个字节都不写。
   */
  async function skipWait(docPath) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) return { ok: false, text: `这个路径下没有文件：${docPath ?? ''}` };
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    if (!doc.block.found) return { ok: false, text: '这份文档没有状态块，没有可跳过的等待。' };
    if (doc.block.state !== 'worked') {
      return {
        ok: false,
        text: `现在不是 worked（${doc.block.state ?? '没有状态'}），没有正在进行的等待；状态块一个字节都没动。`,
      };
    }
    const command = waitCommandOf(doc);
    if (!command) {
      return { ok: false, text: '这一轮没有声明 wait，不用跳过；状态块一个字节都没动。' };
    }

    const round = roundNumber('worked', doc.block.round, doc.block.extras);
    const written = writeState(target, {
      expect: 'worked',
      to: 'worked',
      extras: { wait: null },
      record: `- ${formatStamp(clock())} 第 ${round} 轮 人跳过等待：${command}`,
    });
    if (!written.ok) return { ok: false, text: `没跳过：${written.message ?? '写不进文档'}` };

    waitProbes.delete(target);
    clearNote(target, 'wait-broken');
    let settle = DEFAULT_SETTINGS.settleSeconds;
    try {
      settle = settingsFor(configFor(target)).settleSeconds;
    } catch {
      // 配置读不出来也照样跳过：收尾那一拍会按默认静默窗走。
    }
    return {
      ok: true,
      text: `已跳过等待（${command}）：状态还是 worked，安静 ${settle} 秒后照常发收尾句。`,
    };
  }

  async function tell(docPath, message) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    const text = String(message ?? '').trim();
    if (!text) return { ok: false, text: '要给这一轮说点什么？tell 需要一句话。' };
    if (!docPath || !fs.existsSync(target)) return { ok: false, text: `这个路径下没有文件：${docPath ?? ''}` };
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    const sessionId = doc.block.session || '';
    if (!sessionId) {
      return { ok: false, text: '这一轮已经结束了，等下一轮开了再说话。' };
    }
    const controller = getController();
    if (!controller || typeof controller.prompt !== 'function') {
      return { ok: false, text: '这台宿主没有 sessionController，话送不进去。' };
    }
    try {
      await controller.prompt(
        { sessionId, content: [{ type: 'text', text }], requestId: randomUUID() },
        promptSignal(),
      );
      return { ok: true, text: `送到了第 ${roundNumber(doc.block.state, doc.block.round, doc.block.extras)} 轮的会话 ${sessionId}。` };
    } catch (error) {
      return { ok: false, text: `没送到：会话可能已经关了（${errorCode(error)}）。` };
    }
  }

  function peek(docPath, { maxChars = 2000 } = {}) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) return { ok: false, text: `这个路径下没有文件：${docPath ?? ''}` };
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    const status = statusOf(doc);
    const round = roundNumber(doc.block.state, doc.block.round, doc.block.extras);
    const lines = [
      `第 ${round} 轮，状态 ${doc.block.state}${doc.block.reason ? `（${reasonText(doc.block.reason)}）` : ''}。`,
      `活跃清单 ${status.done}/${status.total}，剩 ${status.remaining} 项；已归档 ${status.archivedTotal} 项。`,
      doc.block.session ? `会话 ${doc.block.session}。` : '这一轮没有会话。',
    ];
    const records = parseRecords(doc).slice(0, 3);
    if (records.length > 0) lines.push('最近的轮次记录：', ...records.map((record) => `- ${record.text}`));
    const note = notes.get(target);
    if (note) lines.push(`面板备注：${note.text}`);
    return { ok: true, text: clip(lines.join('\n'), Math.max(200, Number(maxChars) || 2000)) };
  }

  // ---------- 格式化（format）：Agent 给清单，代码落笔 ----------

  // 这三种状态下 adopt 会把状态重写成 blocked，等于停掉当前轮，所以直接拒绝。
  // done 允许：状态块是干净的，adopt 幂等返回原文，状态不动。
  const FORMAT_REFUSED_STATES = new Set(['running', 'worked', 'closing']);

  function sourceText(source) {
    if (!source) return '清单来源不明';
    if (source.from === 'items') return '清单来自调用方';
    if (source.from === 'section') return `清单来自文档 ## 清单 第 ${source.startLine} 行`;
    if (source.from === 'section-fill') return `清单来自正文第 ${source.startLine}~${source.endLine} 行，已填进空的 ## 清单`;
    return `清单来自正文第 ${source.startLine}~${source.endLine} 行`;
  }

  function countTextLines(value) {
    return String(value ?? '').split(/\r\n|\n|\r/).length;
  }

  async function format(docPath, options = {}) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) {
      return { ok: false, text: `这个路径下没有文件：${docPath === undefined ? '（没给路径）' : docPath}` };
    }

    let loaded;
    try {
      loaded = loadDoc(target);
    } catch (error) {
      return { ok: false, text: `读不到 ${target}（${errorCode(error)}）` };
    }
    const { doc } = loaded;

    // 状态白名单排在任何写入之前：拒绝时文档一个字节都不动。
    if (doc.block.found && FORMAT_REFUSED_STATES.has(doc.block.state)) {
      const round = roundNumber(doc.block.state, doc.block.round, doc.block.extras);
      return {
        ok: false,
        refused: true,
        reason: 'state-busy',
        state: doc.block.state,
        text:
          `没洗：这份文档正在第 ${round} 轮（状态 ${doc.block.state}）。格式化会把状态重新写成 blocked，` +
          '等于把当前轮停掉；先 stop、等它停下来再洗。文档与轮次都没动。',
      };
    }

    const dryRun = Boolean(options.dryRun);
    const items = options.items;
    let outcome = adoptDocument(loaded.text, { items, now: clock() });

    if (!outcome.ok) {
      const suspects = outcome.suspect ?? [];
      if (outcome.exitCode === 3) {
        const lines = [
          '需要一份清单：这份文档里没有可复用的勾选项，插件也不会自己编。',
          '按下面的规则拆好清单，再调一次 format（items 里每条给 text 与 checked）。',
        ];
        if (suspects.length > 0) {
          lines.push(
            `文档里还有 ${suspects.length} 行看起来像清单、但不会被算（只报不改）：` +
              suspects.map((row) => `第 ${row.line} 行（${row.reason}）`).join('、') +
              '。',
          );
        }
        lines.push('', FORMAT_RULES_SUMMARY);
        return {
          ok: false,
          refused: true,
          reason: 'need-items',
          exitCode: outcome.exitCode,
          suspect: suspects,
          text: lines.join('\n'),
        };
      }
      return {
        ok: false,
        exitCode: outcome.exitCode,
        reason: 'bad-items',
        suspect: suspects,
        text: `没洗成：${outcome.message}`,
      };
    }

    let written = false;
    if (!dryRun) {
      try {
        // 持锁重读：并发下不拿旧内容覆盖别人刚写的（与 writeState 同款）；
        // 顺带再确认一次状态——拿锁前它可能刚被另一处改成 running。
        outcome = withFileLock(target, () => {
          const current = readDocText(target);
          const currentDoc = parseDocument(current);
          if (currentDoc.block.found && FORMAT_REFUSED_STATES.has(currentDoc.block.state)) {
            return {
              ok: false,
              exitCode: 1,
              refusedState: currentDoc.block.state,
              message: `文档状态刚变成 ${currentDoc.block.state}`,
            };
          }
          const next = adoptDocument(current, { items, now: clock() });
          if (next.ok && next.changed) {
            writeFileAtomic(target, next.content);
            written = true;
          }
          return next;
        });
      } catch (error) {
        if (error.code === 'ROUND_LOOP_LOCK_TIMEOUT') {
          return { ok: false, text: `没洗：${target} 正被另一个进程写（等锁超时），文档没动。` };
        }
        markWriteFailure(target, error);
        return { ok: false, text: `写不进文档：${errorCode(error)}` };
      }
      if (!outcome.ok) {
        const refusedState = outcome.refusedState;
        return {
          ok: false,
          refused: Boolean(refusedState),
          reason: refusedState ? 'state-busy' : 'bad-items',
          exitCode: outcome.exitCode,
          suspect: outcome.suspect ?? [],
          text: refusedState
            ? `没洗：这份文档刚刚被改成 ${refusedState}，正在跑的那一轮不能被格式化停掉。文档没动。`
            : `没洗成：${outcome.message}`,
        };
      }
    }

    const finalText = dryRun ? outcome.content : readDocText(target);
    const finalDoc = parseDocument(finalText);
    const checked = checkDocument(finalDoc);
    const suspects = outcome.suspect ?? [];
    const received = outcome.provided ?? { count: 0, checked: 0 };
    const insertedLines = Math.max(0, countTextLines(finalText) - countTextLines(loaded.text));
    const sections = outcome.insertedSections ?? [];

    const lines = [];
    if (dryRun) {
      lines.push(`预演（没有写盘）：${target}【${outcome.changed ? '会改' : '不用改'}】`);
    } else if (written) {
      lines.push(`已洗：${target}`);
    } else {
      lines.push(`${target} 已经是任务文档格式，一个字节都没改`);
    }
    lines.push(`收到清单 ${received.count} 条，其中 ${received.checked} 条已勾；${sourceText(outcome.source)}。`);

    if ((outcome.ignoredItems ?? 0) > 0) {
      lines.push(
        outcome.source?.from === 'section' && outcome.source.count > 0
          ? `调用方给的 ${outcome.ignoredItems} 条被忽略：文档 ## 清单 里已经有 ${outcome.source.count} 条。`
          : `调用方给的 ${outcome.ignoredItems} 条被忽略：这份文档已经是目标格式，不再补条目。`,
      );
    }

    if (dryRun) {
      lines.push(
        outcome.changed
          ? `将插入 ${sections.length} 个小节${outcome.wroteBlock ? ' + 状态块' : ''}、共 ${insertedLines} 行；状态将写成 ${outcome.state}。`
          : '不需要插入任何东西。',
      );
      lines.push('dryRun：文档字节与 mtime 都没动；要落盘再去掉 dryRun 调一次。');
    } else if (written) {
      lines.push(
        outcome.upgraded
          ? `format: 1 → 2 原地升级：插入 ${sections.length} 个小节、共 ${insertedLines} 行；` +
              `状态保持 ${outcome.state}，清单、轮次记录与其他正文没动。`
          : `插入 ${sections.length} 个小节${outcome.wroteBlock ? ' + 状态块' : ''}、共 ${insertedLines} 行；` +
              `状态写成 ${outcome.state}（格式化是准备，不是批准，开跑要人显式点）。`,
      );
    }

    lines.push(
      checked.ok
        ? `check：通过（退出码 0，清单 ${finalDoc.counts.done}/${finalDoc.counts.total} 已勾）。`
        : `check：没过（退出码 ${checked.exitCode}）：${checked.problems.map((problem) => problem.message).join('；')}`,
    );
    lines.push(
      suspects.length > 0
        ? `suspect：${suspects.length} 行看起来是清单但不会被算（只报不改）——` +
            suspects.map((row) => `第 ${row.line} 行（${row.reason}）`).join('、')
        : 'suspect：没有',
    );

    return {
      ok: true,
      dryRun,
      written,
      changed: Boolean(outcome.changed),
      state: outcome.state,
      source: outcome.source,
      provided: received,
      ignoredItems: outcome.ignoredItems ?? 0,
      insertedSections: sections,
      insertedLines,
      suspect: suspects,
      check: { ok: checked.ok, exitCode: checked.exitCode, problems: checked.problems, warnings: checked.warnings },
      text: lines.join('\n'),
    };
  }

  // ---------- 格式化副本（format-copy）：预览 → 工作区的 round-loop/plan.md → 复检 + 登记 ----------
  //
  // 与原地 `format` 分开：这条路径只读源文件，只写工作区里的计划存储（lib/plan-store.mjs）。
  // 目标固定 <工作区>/round-loop/plan.md；已存在时先归档到 round-loop/archive/ 再写新的。
  // 预览与落盘之间源文件被改过也拒绝。写完以磁盘上的计划为准再跑一次 check，
  // 通过才登记进面板列表；不过就报「这份计划读不了」并给出最近一份备份的路径。

  function checkSummary(checked, finalDoc) {
    return {
      ok: checked.ok,
      exitCode: checked.exitCode,
      problems: (checked.problems ?? []).map((problem) => ({
        code: String(problem?.code ?? ''),
        exitCode: Number(problem?.exitCode ?? 1),
        message: String(problem?.message ?? ''),
      })),
      warnings: (checked.warnings ?? []).map((warning) => ({
        code: String(warning?.code ?? ''),
        exitCode: Number(warning?.exitCode ?? 0),
        message: String(warning?.message ?? ''),
      })),
      counts: finalDoc?.counts ?? null,
    };
  }

  function copyRefusal(doc) {
    if (doc.block.found && FORMAT_REFUSED_STATES.has(doc.block.state)) {
      const round = roundNumber(doc.block.state, doc.block.round, doc.block.extras);
      return {
        ok: false,
        refused: true,
        reason: 'state-busy',
        state: doc.block.state,
        text:
          `没生成副本：这份文档正在第 ${round} 轮（状态 ${doc.block.state}）。` +
          '格式化副本会从它生成一份新的 v2 文档，可能和正在跑的这一轮对不上；先 stop、等它停下来再洗。' +
          '源文件与轮次都没动。',
      };
    }
    return null;
  }

  async function formatCopy(docPath, options = {}) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) {
      return { ok: false, reason: 'missing', text: `这个路径下没有文件：${docPath === undefined ? '（没给路径）' : docPath}` };
    }
    let loaded;
    try {
      loaded = loadDoc(target);
    } catch (error) {
      return { ok: false, reason: 'read-failed', text: `读不到 ${target}（${errorCode(error)}）` };
    }
    const busy = copyRefusal(loaded.doc);
    if (busy) return busy;

    const dryRun = Boolean(options.dryRun);
    // 落点在工作区根：面板会带 root；没带就按源文件推（计划自身回它的工作区根）。
    const root = path.resolve(String(options.root ?? '').trim() || workspaceRootOf(target));
    const plan = planPaths(root);

    // 源文件就是这份计划本身：不接受。格式化副本只能「换一份进来」，不能借这条路覆盖源文件。
    if (pathKey(target) === pathKey(plan.plan)) {
      return {
        ok: false,
        dryRun,
        refused: true,
        reason: 'source-is-plan',
        target: plan.plan,
        sourcePath: target,
        text:
          `没生成副本：${target} 就是这份计划本身，格式化副本不会覆盖源文件。` +
          '要改这份计划的格式请用 CLI 的 adopt；要换上一份别的计划，就把那份文档当源文件。源文件一个字节都没动。',
      };
    }

    // 目标位置现在这一份是什么状态：正在跑就不许替换——替换等于把它挪进 archive/。
    let current;
    try {
      current = readPlan(root);
    } catch (error) {
      current = { ok: false, exists: false, error: errorCode(error) };
    }
    const planState = current?.doc?.block?.found ? String(current.doc.block.state) : '';
    if (FORMAT_REFUSED_STATES.has(planState)) {
      const round = roundNumber(planState, current.doc.block.round, current.doc.block.extras);
      return {
        ok: false,
        dryRun,
        refused: true,
        reason: 'plan-busy',
        state: planState,
        target: plan.plan,
        sourcePath: target,
        text:
          `没生成副本：工作区里的计划 ${plan.plan} 正在第 ${round} 轮（状态 ${planState}）。` +
          '替换它会把这一轮的计划挪进 archive/；先 stop、等它停下来再洗。源文件与计划都没动。',
      };
    }

    let snapshot;
    try {
      snapshot = readSourceSnapshot(target);
    } catch (error) {
      return { ok: false, reason: 'read-failed', text: `读不到 ${target}（${errorCode(error)}）` };
    }

    if (!dryRun) {
      const expected = String(options.expectSourceHash ?? '').trim();
      if (!expected) {
        return { ok: false, reason: 'stale-preview', text: '没写：生成副本之前要先看一次预览（预览会带上源文件指纹）。源文件没动。' };
      }
      if (expected !== snapshot.hash) {
        return {
          ok: false,
          reason: 'source-changed',
          target: plan.plan,
          sourcePath: target,
          text: '没写：源文件在预览之后被改过（字节指纹对不上）。重新看一次预览，再确认生成。源文件没动。',
        };
      }
    }

    const outcome = adoptDocument(snapshot.text, { items: options.items, now: clock() });
    if (!outcome.ok) {
      const suspects = outcome.suspect ?? [];
      if (outcome.exitCode === 3) {
        const lines = [
          '需要一份清单：这份文档里没有可复用的勾选项，插件也不会自己编。',
          '按下面的规则拆好清单，再调一次「格式化」（items 里每条给 text 与 checked）。',
        ];
        if (suspects.length > 0) {
          lines.push(
            `文档里还有 ${suspects.length} 行看起来像清单、但不会被算（只报不改）：` +
              suspects.map((row) => `第 ${row.line} 行（${row.reason}）`).join('、') +
              '。',
          );
        }
        lines.push('', FORMAT_RULES_SUMMARY);
        return {
          ok: false,
          dryRun,
          refused: true,
          reason: 'need-items',
          exitCode: outcome.exitCode,
          suspect: suspects,
          target: plan.plan,
          sourcePath: target,
          sourceHash: snapshot.hash,
          text: lines.join('\n'),
        };
      }
      return {
        ok: false,
        dryRun,
        refused: true,
        reason: 'bad-items',
        exitCode: outcome.exitCode,
        suspect: suspects,
        target: plan.plan,
        sourcePath: target,
        sourceHash: snapshot.hash,
        text: `没生成副本：${outcome.message}`,
      };
    }

    const finalDoc = parseDocument(outcome.content);
    if (finalDoc.format !== CURRENT_FORMAT) {
      return {
        ok: false,
        dryRun,
        refused: true,
        reason: 'not-current',
        target: plan.plan,
        sourcePath: target,
        sourceHash: snapshot.hash,
        notes: outcome.notes ?? [],
        text: `没生成副本：转换结果不是 format: ${CURRENT_FORMAT}。${(outcome.notes ?? []).join('；')}`,
      };
    }

    const checked = checkDocument(finalDoc);
    const provided = outcome.provided ?? { count: 0, checked: 0 };
    const insertedLines = Math.max(0, countTextLines(outcome.content) - countTextLines(snapshot.text));
    const insertedSections = outcome.insertedSections ?? [];
    const canUse = checked.ok;
    const base = {
      ok: true,
      dryRun,
      written: false,
      sourcePath: target,
      target: plan.plan,
      root: plan.workspace,
      planPath: plan.plan,
      planDir: plan.dir,
      archiveDir: plan.archive,
      metaPath: plan.meta,
      targetExists: Boolean(current?.exists),
      backup: current?.backup ?? '',
      sourceHash: snapshot.hash,
      changed: Boolean(outcome.changed),
      state: outcome.state,
      source: outcome.source,
      provided,
      insertedSections,
      insertedLines,
      check: checkSummary(checked, finalDoc),
      canUse,
      registered: false,
    };

    if (dryRun) {
      const preview = [
        `预演（没有写盘）：${target}`,
        `目标计划：${plan.plan}（工作区里的 round-loop/；源文件不写在这里）`,
        base.targetExists
          ? `覆盖前先归档：现在这份 plan.md 会改名到 ${plan.archive} 下的 <时间戳>-plan.md，改名成功才写新的。`
          : `新建：${plan.dir}（现在还没有计划，没有旧的要归档）。`,
        `清单：收到 ${provided.count} 条，其中 ${provided.checked} 条已勾；${sourceText(outcome.source)}。`,
        outcome.upgraded
          ? `format: 1 → 2：插入 ${insertedSections.length} 个小节、共 ${insertedLines} 行；清单、轮次记录与其它正文保持原样。`
          : `插入 ${insertedSections.length} 个小节${outcome.wroteBlock ? ' + 状态块' : ''}、共 ${insertedLines} 行；状态写成 ${outcome.state}。`,
        checked.ok
          ? `check：副本通过（退出码 0，清单 ${finalDoc.counts.done}/${finalDoc.counts.total} 已勾）。`
          : `check：副本没过（退出码 ${checked.exitCode}）：${checked.problems.map((problem) => problem.message).join('；')}`,
        '源文件：没有改动、没有移动、没有删除。',
        '确认后才写入：源文件与目标计划都还没动。',
      ];
      return { ...base, text: preview.join('\n') };
    }

    let created;
    try {
      created = writePlan(root, outcome.content, { source: target, now: clock });
    } catch (error) {
      return { ...base, ok: false, reason: 'write-failed', text: `写不进计划：${errorCode(error)}。源文件没动。` };
    }

    if (!created.ok) {
      const failed = {
        ...base,
        ok: false,
        written: Boolean(created.written),
        target: created.plan,
        archived: created.archived,
        backup: created.backup,
        error: created.error ?? '',
      };
      if (created.reason !== 'unreadable' && created.reason !== 'write-failed') {
        return { ...failed, refused: true, reason: created.reason, text: `${created.message}\n源文件没动。` };
      }
      // 内容可能已经落盘，但这份计划读不了：不登记，报告拿在手上的最近一份备份。
      return {
        ...failed,
        reason: created.reason,
        check: created.check ? checkSummary(created.check, created.doc) : null,
        counts: created.doc?.counts ?? null,
        canUse: false,
        text: `${created.message}\n没把这份计划登记进列表。`,
      };
    }

    // 写成功才登记：面板列表里立刻能看到它，设置按这条固定路径沿用（换计划不清模型/模板）。
    let registered = null;
    try {
      registered = writeConfig(created.plan, {}, { dir: configDir });
    } catch (error) {
      log(`登记计划失败：${errorCode(error)}`);
    }

    const finalLines = [
      `已写入计划：${created.plan}`,
      `清单：${provided.count} 条，其中 ${provided.checked} 条已勾；${sourceText(outcome.source)}。`,
      created.check.ok
        ? `检查 ${created.plan}：通过（退出码 0，清单 ${created.doc.counts.done}/${created.doc.counts.total} 已勾）。`
        : `检查 ${created.plan}：没过（退出码 ${created.check.exitCode}）：${created.check.problems.map((problem) => problem.message).join('；')}`,
      created.archived
        ? `归档：旧的 plan.md 原样在 ${created.archived}（插件不自动清）。`
        : `新建：${created.dir}（这次是第一份，没有旧计划要归档）。`,
      registered
        ? `登记：设置已按这条固定路径沿用（${registered.file}${registered.created ? '，这次新建' : ''}）。`
        : '登记：没能写进配置目录；plan.md 本身是好的，保存设置前在「选择文档」里加载一次即可。',
      created.metaError ? `来源没记进 plan.json（${created.metaError}）；plan.md 本身是好的。` : '',
      '源文件：字节与 mtime 都没有动。',
      '下一步：它已经在本工作区的列表里（round-loop/plan.md），选中它就能点「开始」。',
    ].filter(Boolean);

    return {
      ...base,
      written: true,
      target: created.plan,
      archived: created.archived,
      backup: created.backup,
      metaPath: created.meta,
      check: checkSummary(created.check, created.doc),
      counts: created.doc.counts,
      canUse: created.check.ok && created.doc.format === CURRENT_FORMAT,
      registered: Boolean(registered),
      configFile: registered?.file ?? '',
      configCreated: Boolean(registered?.created),
      text: finalLines.join('\n'),
    };
  }

  // ---------- 检验（check）：只读，逐条返回问题 ----------
  //
  // 与 `round-loop check` 同一条 core 路径（checkDocument），不另写一套判定。
  // 这里只读文件：不写状态块、不补小节、不碰 mtime。

  function check(docPath) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    if (!docPath || !fs.existsSync(target)) {
      return {
        ok: false,
        readOnly: true,
        passed: false,
        exitCode: 1,
        problems: [],
        warnings: [],
        next: '换一个存在的文档路径。',
        text: `这个路径下没有文件：${docPath ?? ''}`,
      };
    }
    let doc;
    try {
      doc = loadDoc(target).doc;
    } catch (error) {
      return {
        ok: false,
        readOnly: true,
        passed: false,
        exitCode: 1,
        problems: [],
        warnings: [],
        next: '确认这个文件可读、且是 UTF-8 文本。',
        text: `读不到 ${target}（${errorCode(error)}）`,
      };
    }
    const checked = checkDocument(doc);
    const problems = (checked.problems ?? []).map((problem) => ({
      code: String(problem?.code ?? ''),
      exitCode: Number(problem?.exitCode ?? 1),
      message: String(problem?.message ?? ''),
    }));
    const warnings = (checked.warnings ?? []).map((warning) => ({
      code: String(warning?.code ?? ''),
      exitCode: Number(warning?.exitCode ?? 0),
      message: String(warning?.message ?? ''),
    }));
    const suspects = (checked.suspects ?? []).map((suspect) => ({
      code: String(suspect?.code ?? ''),
      line: Number(suspect?.lineNumber ?? 0),
      message: String(suspect?.message ?? ''),
    }));
    const state = String(doc.block?.state ?? '');
    const stateText = state
      ? `状态：${state}${doc.block?.reason ? `（${reasonText(doc.block.reason)}）` : ''}。`
      : '状态：没有状态块。';
    const next = checked.ok
      ? state === 'blocked'
        ? '已停住：ticker 不会自己继续。先按上面的原因处理，再点「重跑这一轮」或手动改状态。'
        : '不用改；要开跑就点「开始」。'
      : '按上面每一条修好文档（缺哪节补哪节）；没有状态块就先跑 round-loop adopt 或点「格式化」。';
    const lines = [
      `检验 ${target}：${checked.ok ? '通过（退出码 0）' : `没过（退出码 ${checked.exitCode}）`}`,
      ...problems.map((problem) => `- ${problem.message}`),
      ...warnings.map((warning) => `- 提醒：${warning.message}`),
      ...suspects.map((suspect) => `- 疑似清单：${suspect.message}`),
      stateText,
      `活跃清单 ${doc.counts.done}/${doc.counts.total}，剩 ${doc.counts.remaining}；归档 ${doc.archive.items.length} 项（累计 ${doc.progress.completedTotal}/${doc.progress.planTotal}）。`,
      `清单哈希 ${doc.hash}；归档哈希 ${doc.archiveHash}。`,
      `下一步：${next}`,
    ];
    return {
      ok: true,
      readOnly: true,
      passed: checked.ok,
      exitCode: checked.exitCode,
      problems,
      warnings,
      suspects,
      counts: doc.counts,
      progress: doc.progress,
      hash: doc.hash,
      archiveHash: doc.archiveHash,
      state: doc.block.state,
      next,
      text: lines.join('\n'),
    };
  }

  // ---------- 面板的文档列表 ----------
  //
  // 一行 = 一份文档的精简快照。面板选中一行后详情就用这一行，不再单独连一条连接（设计 3），
  // 所以配置的四个字段也跟着行走。

  function docRow(entry, rootPath) {
    const config = entry?.config ?? {};
    const doc = String(config.doc ?? '');
    const rel = relativePath(doc, rootPath) || path.basename(doc);
    const base = { doc, name: path.basename(doc), rel, docId: entry?.id ?? docId(doc) };
    const snap = snapshot(doc);
    if (!snap.ok) {
      return {
        ...base,
        ok: false,
        error: snap.error,
        state: '',
        canFormat: false,
        formatBlockedReason: '读不到这份文档，先把路径改对或把文件找回来。',
        config: panelConfig(config),
      };
    }
    const state = String(snap.state ?? '');
    const canFormat = !FORMAT_REFUSED_STATES.has(state);
    const canCopy = canFormat;
    return {
      ...base,
      ok: true,
      state,
      format: snap.format,
      needsCopy: Boolean(snap.needsCopy),
      hasBlock: Boolean(snap.hasBlock),
      round: snap.round,
      done: snap.done,
      total: snap.total,
      remaining: snap.remaining,
      archivedTotal: snap.archivedTotal,
      completedTotal: snap.completedTotal,
      planTotal: snap.planTotal,
      reason: snap.reason,
      reasonText: snap.reasonText,
      next: snap.next,
      session: snap.session,
      monitor: snap.monitor,
      wait: snap.wait,
      updated: snap.updated,
      foreign: snap.foreign,
      gateConfigured: snap.gateConfigured,
      canFormat,
      canCopy,
      formatBlockedReason: canFormat
        ? ''
        : `状态 ${state}：格式化会把状态重新写成 blocked，等于把这一轮停掉；先停再洗。`,
      config: panelConfig(config),
    };
  }

  /** 面板要的那几个配置字段：够画设置区、够把 start 的配置一起带上。 */
  function panelConfig(config = {}) {
    return {
      open: String(config.open ?? ''),
      close: String(config.close ?? ''),
      granularity: String(config.granularity ?? ''),
      gate: String(config.gate ?? ''),
      maxRounds: Number(config.maxRounds ?? 20),
      waitTimeoutMinutes: Number(config.waitTimeoutMinutes ?? 720),
      preset: String(config.preset ?? ''),
      provider: String(config.provider ?? ''),
      model: String(config.model ?? ''),
      effort: String(config.effort ?? ''),
      settingsSaved: Boolean(config.settingsSaved),
      settingsFrom: String(config.settingsFrom ?? 'none'),
      templateId: String(config.templateId ?? ''),
      templateName: String(config.templateName ?? ''),
      workspace: String(config.workspace ?? ''),
    };
  }

  /** 面板设置区的一份视图：全局模板 + 这份计划解析出来的四项设置与来源。 */
  function settingsView(docPath = '') {
    const state = readSettings({ dir: configDir });
    const target = String(docPath ?? '').trim();
    let plan = null;
    if (target) {
      try {
        const { config } = configFor(path.resolve(target));
        const effective = effectiveSessionSettings(config, state.settings);
        plan = {
          doc: path.resolve(target),
          session: effective.values,
          from: effective.from,
          template: effective.template
            ? { id: effective.template.id, name: effective.template.name }
            : null,
          settingsSaved: Boolean(config.settingsSaved),
          templateId: String(config.templateId ?? ''),
          templateSnapshot: config.templateSnapshot ?? null,
        };
      } catch (error) {
        plan = { doc: path.resolve(target), error: `读计划设置失败：${errorCode(error)}` };
      }
    }
    return {
      file: state.file,
      exists: state.exists,
      error: state.error ?? '',
      templates: state.settings.templates,
      defaultTemplateId: state.settings.defaultTemplateId,
      // 工作时间表：原样交给面板编辑，另给一份算好的摘要；没有计划（doc 为空）也能取。
      schedule: state.settings.schedule ?? null,
      scheduleView: scheduleView(),
      plan,
    };
  }

  function sortRows(rows) {
    return rows.sort(
      (left, right) =>
        String(left.rel).localeCompare(String(right.rel), 'zh-Hans-CN') ||
        String(left.doc).localeCompare(String(right.doc), 'zh-Hans-CN'),
    );
  }

  /**
   * 一个工作区里的文档行，外加「其它」组的行。
   * @param {string} rootPath - 工作区路径；空串表示还没解析出工作区（不给行）。
   * @param {Array<object>} workspaces - 宿主登记的工作区（用来算「其它」）。
   * @returns {{root: string, rows: Array<object>, others: Array<object>}} 列表。
   */
  function listDocs(rootPath, workspaces = []) {
    const root = normalizePath(rootPath);
    let entries;
    try {
      entries = listConfigs({ dir: configDir });
    } catch (error) {
      log(`扫配置目录失败：${errorCode(error)}`);
      return { root, rows: [], others: [] };
    }
    let grouped;
    try {
      grouped = groupConfigs(entries, workspaces);
    } catch (error) {
      log(`文档归组失败：${errorCode(error)}`);
      grouped = { groups: [], others: [] };
    }
    const rows = [];
    if (root) {
      const rootKey = pathKey(root);
      const registered = (workspaces ?? []).some((workspace) => pathKey(workspace?.path) === rootKey);
      const bucket = grouped.groups.find((group) => pathKey(group.path) === rootKey);
      if (bucket) {
        // 最长前缀已经归到这个工作区：只列属于它的那些，更深的工作区里的文档不混进来。
        for (const entry of bucket.entries) rows.push(docRow(entry, root));
      } else if (!registered) {
        // 没登记过的目录（直接粘进来的路径）：按路径前缀列，但更深的工作区已经认领的不算。
        const claimed = new Set(
          grouped.groups
            .filter((group) => isUnder(group.path, root))
            .flatMap((group) => group.entries.map((entry) => entry.config.doc)),
        );
        for (const entry of entries) {
          if (!isUnder(entry.config.doc, root)) continue;
          if (claimed.has(entry.config.doc)) continue;
          rows.push(docRow(entry, root));
        }
      }
      sortRows(rows);
    }
    const inRows = new Set(rows.map((row) => row.doc));
    const others = grouped.others
      .filter((entry) => !inRows.has(entry.config.doc))
      .map((entry) => docRow(entry, ''));
    sortRows(others);
    return { root, rows, others };
  }

  function snapshot(docPath) {
    const target = path.resolve(String(docPath ?? '').trim() || '.');
    const base = { hostId, configDir, doc: target };
    if (!docPath || !fs.existsSync(target)) {
      return { ok: false, ...base, error: `这个路径下没有文件：${docPath ?? ''}` };
    }
    try {
      const { config, exists: configExists, file: configFile } = configFor(target);
      const doc = loadDoc(target).doc;
      const status = statusOf(doc);
      // 读不了的文档不产清单：缺 ## 清单 / archiveHash 对不上时 check 不过，
      // 面板会按「这份计划读不了」整块呈现，只给计数就够，别让半份清单漏出去。
      const readable = checkDocument(doc).ok;
      const state = doc.block.state;
      // 另一个 Host 正在跑这一份：只读，并在面板上说清楚，别去抢。
      const foreign = state === 'running' && Boolean(doc.block.owner) && doc.block.owner !== hostId;
      return {
        ok: true,
        ...base,
        id: docId(target),
        configFile,
        configExists,
        config,
        hasBlock: doc.block.found,
        format: doc.block.format,
        needsCopy: doc.block.format !== CURRENT_FORMAT,
        state,
        round: roundNumber(state, doc.block.round, doc.block.extras),
        roundRaw: doc.block.round,
        owner: doc.block.owner,
        foreign,
        foreignNote: foreign ? `这份文档正在别处跑（${doc.block.owner}）` : '',
        session: doc.block.session,
        // 当前轮对照：文档阶段 + 会话被动状态 + 对齐结果。只读视图，不影响任何判定。
        monitor: monitorFor(target, doc),
        // 这一轮在等什么：命令原文、已等时长、上次退出码与三态。只读，不改判定。
        wait: waitViewFor(target, doc),
        // 排没排「本轮结束后停」：面板只读这一个布尔，不认识 extras（设计 D7）。
        stopAfter: Boolean(doc.block.extras?.stopAfter),
        // 工作时间窗口：面板据此换掉「开始」按钮与说明行；判定仍在 decide 里。
        window: scheduleView(),
        baseline: doc.block.baseline,
        reason: doc.block.reason,
        reasonText: reasonText(doc.block.reason),
        updated: doc.block.updated,
        total: status.total,
        done: status.done,
        remaining: status.remaining,
        archivedTotal: status.archivedTotal,
        completedTotal: status.completedTotal,
        planTotal: status.planTotal,
        hash: status.hash,
        progressBaseline: doc.block.progressBaseline,
        archiveHash: doc.archiveHash,
        // 清单原样交给面板：一次快照把计数与条目同源推出，不会出现「徽标是新的、条目是旧的」。
        // checklist 含已勾项（按文档顺序）；archive 发全量正文，裁切只在渲染层做。
        ...(readable
          ? {
              checklist: doc.checklist.items.map((item) => ({
                number: item.number,
                checked: item.checked,
                text: item.text,
              })),
              archive: {
                total: doc.archive.items.length,
                items: doc.archive.items.map((item) => item.body),
              },
            }
          : {}),
        extras: doc.block.extras,
        records: parseRecords(doc).slice(0, 20),
        note: notes.get(target) ?? null,
        gateConfigured: Boolean(String(config.gate ?? '').trim()),
        next: state === 'blocked' ? nextStepFor(doc.block.reason) : '',
      };
    } catch (error) {
      return { ok: false, ...base, error: `读不到这一份：${errorCode(error)}` };
    }
  }

  return {
    hostId,
    configDir,
    tickAll,
    tickOne,
    start,
    save,
    load,
    stop,
    resume,
    skipWait,
    tell,
    peek,
    format,
    formatCopy,
    check,
    listDocs,
    snapshot,
    settingsView,
    scheduleView,
    sessionSettingsFor,
    settings: () => readSettings({ dir: configDir }).settings,
    notes,
    _internal: { writeState, observe, configFor, sampleSession, monitorFor },
  };
}
