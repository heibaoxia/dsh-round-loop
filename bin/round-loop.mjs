#!/usr/bin/env node
// round-loop：任务文档的命令行。
//
// 这一层只做三件事：读文件、调 lib/core、按退出码退出。
// 不依赖 DeepSeek Harness、不联网、不起子进程——人能敲、CI 能调、别的 harness 用 exec 就能进。

import process from 'node:process';
import { parseDocument } from '../lib/core/doc.mjs';
import { checkDocument } from '../lib/core/check.mjs';
import { statusOf, formatStatus } from '../lib/core/status.mjs';
import { tickDocument } from '../lib/core/tick.mjs';
import { setStateDocument } from '../lib/core/state.mjs';
import { adoptDocument } from '../lib/core/adopt.mjs';
import { planArchive, archiveDocument, archiveRecord } from '../lib/core/archive.mjs';
import { unifiedDiff } from '../lib/core/diff.mjs';
import { STATES, validateStateBlock } from '../lib/core/state-block.mjs';
import { readText, withFileLock, writeFileAtomic } from '../lib/fsutil.mjs';

const EXIT_OK = 0;
const EXIT_FORMAT = 1;
const EXIT_MISMATCH = 2;
const EXIT_HUMAN = 3;
const EXIT_CONFLICT = 4;

const EXIT_TABLE = [
  '退出码: 0 通过 / 1 文档格式或内容错 / 2 声明与证据不符 / 3 需要人 / 4 并发冲突',
].join('\n');

const BOOLEAN_OPTIONS = new Set(['json', 'dry-run', 'undo', 'allow-remove', 'help']);
const VALUE_OPTIONS = new Set(['item', 'prev', 'expect', 'set', 'reason', 'items']);

class CliError extends Error {
  constructor(exitCode, message) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

const COMMANDS = {
  adopt: {
    order: 1,
    summary: '把任意 Markdown 转成任务文档格式（只插入、不改写原文）',
    usage: 'round-loop adopt <文档> [--items <清单文件>] [--dry-run] [--json]',
    body: [
      '插入顶部状态块与 v2 五段：## 目标 / ## 清单 / ## 已归档 / ## 轮次记录，原文整段沉到下面、一个字节都不改。',
      '不生成 ## 下一步；v2 里出现那一节会被 check 判格式错。',
      'format: 1 的存量文档原地升级：只把格式号改成 2，并在 ## 清单 之后插入空的 ## 已归档。',
      '清单来源固定顺序：原文 ## 清单 已有的条目 > --items 给的 > 正文里第一段勾选项。',
      '--items <文件>：一行一项，- [ ] / - [x] 前缀可带可不带，空行忽略；读不到或有空条目退出 1。',
      '三者都没有时退出 3，等人给清单（不会自己编）。原文已有清单时，--items 给的会被忽略。',
      '--json 里 suspect 列出「看起来是清单但不会被算」的行（行号、原文、原因），一个字节都不改；',
      'ignoredItems 是 --items 被忽略的条数。',
      '幂等：对已经是目标格式的文档再跑一次，输出与原文件逐字节相同。',
      '写完状态是 blocked（理由「adopt 完成，等人确认」）：格式化是准备，不是批准。',
    ],
    allowed: ['json', 'dry-run'],
    values: ['items'],
    exitHint: '0 写成或已是目标格式 / 1 格式错、清单文件读不到或有空条目 / 3 需要人给清单',
    run: runAdopt,
  },
  check: {
    order: 2,
    summary: '机械判定文档是否合法、声明与清单是否相符（只读）',
    usage: 'round-loop check <文档> [--prev <上一份文档>] [--allow-remove] [--json]',
    body: [
      '格式错（缺状态块 / 缺小节（v2 五段含 ## 已归档）/ 小节乱序或重复 / format 不是 2（1 只能作迁移输入）/',
      'state 自造 /',
      'round 不是整数 / ## 下一步 / 归档区带勾选框 / archiveHash 不一致）退出 1。',
      '声明与证据不符退出 2：done 但清单未空、worked 但两个累计量都没增加（假完成）或回退。',
      '给了 --prev 时再比一次条目身份：旧未勾项必须还在、旧已勾项可以进归档区、归档项不许被替换、',
      '新条目必须从未勾开始；删项要人显式放行：--allow-remove。',
      'suspect 只报不改（exit 0）：- [~] 这类第三态标记按未完成算，并给出行号。',
    ],
    allowed: ['json', 'allow-remove'],
    values: ['prev'],
    exitHint: '0 通过 / 1 格式错 / 2 声明与证据不符',
    run: runCheck,
  },
  status: {
    order: 3,
    summary: '打印状态、轮次与清单计数（只读，不写盘也不改 mtime）',
    usage: 'round-loop status <文档> [--json]',
    body: [
      '打印 state / round / 活跃清单 total / done / remaining / 归档 archived / completedTotal / planTotal /',
      '两个哈希与 progressBaseline；归档项不混进活跃 total。',
    ],
    allowed: ['json'],
    exitHint: '0 正常 / 1 没有状态块、状态块不合法或读不到文件',
    run: runStatus,
  },
  tick: {
    order: 4,
    summary: '勾选清单里的一项，或撤销勾选（--undo 会在 ## 轮次记录 留一行）',
    usage: 'round-loop tick <文档> --item <序号> [--undo] [--json]',
    body: [
      '只改清单里对应的那一行：其余字节一个不动（缩进、行尾、BOM、正文都不碰）。',
      '序号是 1-based，按 ## 清单 里的顺序数。',
      '--undo 把一项改回未勾，并在 ## 轮次记录 追加一行「撤销勾选」。',
      '写之前会拿同一份文档的写锁并重读一遍，别的进程正在写就等它，等不到退出 4。',
    ],
    allowed: ['json', 'undo'],
    values: ['item'],
    exitHint: '0 成功 / 1 序号不存在或该行不是清单行 / 4 拿不到写锁',
    run: runTick,
  },
  state: {
    order: 5,
    summary: '带比较交换地写状态（--expect <旧> --set <新>）',
    usage: 'round-loop state <文档> --expect <旧状态> --set <新状态> [--reason <文本>] [--json]',
    body: [
      '任何写入都必须带上看它时的旧状态：旧值对不上退出 4，文件一个字节都不动。',
      '--set 只接受六个状态之一：' + STATES.join(' / ') + '。',
      '转移要合法：ready→running|blocked、running→worked|blocked、worked→closing|done|ready|blocked、' +
        'closing→ready|blocked、blocked→ready；done 只进不出（closing 不能直接到 done）。',
      '写 done 还要求清单未勾为 0（done 由插件复核，不是模型自己签字）。',
      '写 running 时顺手把 baseline 更新成当前清单哈希（新一轮从这里算推进）。',
      '--reason 给 blocked 写原因；不带 --reason 且离开 blocked 时会把旧理由清掉。',
    ],
    allowed: ['json'],
    values: ['expect', 'set', 'reason'],
    exitHint: '0 写成 / 1 参数或状态块不对 / 2 转移不合法或 done 时清单没清空 / 4 并发冲突或拿不到写锁',
    run: runState,
  },
  archive: {
    order: 6,
    summary: '维护入口：把活跃清单里已勾的项移进 ## 已归档（支持 --dry-run）',
    usage: 'round-loop archive <文档> [--dry-run] [--json]',
    body: [
      '正常自动接力不需要人调用：runner 在每轮收尾事务里自己归档。这条命令给维护、迁移和故障恢复用。',
      '只在 state 为 ready / done / blocked 时执行；running / worked / closing 时拒绝，文件一个字节都不动。',
      '移动条目时去掉勾选框；同一份文档里追加一条事件、更新 archiveHash 与活跃清单哈希，一次原子写。',
      '归档不改变 completedTotal / planTotal，也不把维护动作算成 Agent 这一轮的进度。',
      '没有已勾项时退出 0 且不写盘；format: 1 文档先跑 adopt 升级，archive 不擅自改格式。',
      '--dry-run 只报告会移动哪些行，文档哈希与 mtime 都不变。',
    ],
    allowed: ['json', 'dry-run'],
    exitHint: '0 归档完成或没有可归档项 / 1 状态或格式不允许 / 4 并发冲突或拿不到写锁',
    run: runArchive,
  },
};

function commandNames() {
  return Object.entries(COMMANDS)
    .sort((a, b) => a[1].order - b[1].order)
    .map(([name]) => name);
}

function globalHelp() {
  const lines = [
    'round-loop —— 任务文档的命令行（离线，不依赖 DSH）',
    '',
    '用法: round-loop <命令> <文档路径> [选项]',
    '',
    '命令:',
  ];
  for (const name of commandNames()) {
    lines.push(`  ${name.padEnd(8)}${COMMANDS[name].summary}`);
  }
  lines.push(
    '',
    '全局选项:',
    '  --json   输出机器可读 JSON（每条命令都支持）',
    '  --help   显示帮助；也可以写在命令后面：round-loop tick --help',
    '',
    EXIT_TABLE,
  );
  return lines.join('\n');
}

function commandHelp(name) {
  const command = COMMANDS[name];
  return [
    command.summary,
    '',
    `用法: ${command.usage}`,
    '',
    ...command.body,
    '',
    command.exitHint,
    '',
    EXIT_TABLE,
  ].join('\n');
}

function parseArgv(argv) {
  const flags = new Set();
  const values = {};
  const positional = [];
  const errors = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      flags.add('help');
      continue;
    }
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    let name = arg.slice(2);
    let inlineValue = null;
    const equals = name.indexOf('=');
    if (equals !== -1) {
      inlineValue = name.slice(equals + 1);
      name = name.slice(0, equals);
    }
    if (VALUE_OPTIONS.has(name)) {
      const value = inlineValue !== null ? inlineValue : argv[index + 1];
      if (value === undefined) {
        errors.push(`--${name} 需要一个值`);
      } else {
        if (inlineValue === null) index += 1;
        values[name] = value;
      }
      continue;
    }
    if (BOOLEAN_OPTIONS.has(name)) {
      if (inlineValue !== null) {
        errors.push(`--${name} 不带值`);
        continue;
      }
      flags.add(name);
      continue;
    }
    errors.push(`不认识的选项 --${name}`);
  }
  return { flags, values, positional, errors };
}

function readDoc(filePath) {
  try {
    return readText(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') throw new CliError(EXIT_FORMAT, `读不到文件 ${filePath}（ENOENT）`);
    if (error.code === 'EACCES') throw new CliError(EXIT_FORMAT, `没有权限读 ${filePath}（EACCES）`);
    if (error.code === 'EISDIR') throw new CliError(EXIT_FORMAT, `${filePath} 是目录，不是文档`);
    throw new CliError(EXIT_FORMAT, `读 ${filePath} 失败（${error.code ?? error.message}）`);
  }
}

function writeDoc(filePath, content) {
  try {
    writeFileAtomic(filePath, content);
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      throw new CliError(EXIT_FORMAT, `写不了 ${filePath}（${error.code}）：文件可能是只读的，原文件没有被改动`);
    }
    if (error.code === 'ENOENT') {
      throw new CliError(EXIT_FORMAT, `写不了 ${filePath}（ENOENT）：目录不存在`);
    }
    throw new CliError(EXIT_FORMAT, `写 ${filePath} 失败（${error.code ?? error.message}），原文件没有被改动`);
  }
}

/** 读—判—写 整段持锁：两个进程同时改同一份文档时，后到的会重读，CAS 才对得上。 */
function withWriteLock(filePath, action) {
  try {
    return withFileLock(filePath, action);
  } catch (error) {
    if (error.code === 'ROUND_LOOP_LOCK_TIMEOUT') {
      throw new CliError(EXIT_CONFLICT, `并发冲突：${filePath} 正被另一个进程写（等锁超时）`);
    }
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      throw new CliError(EXIT_FORMAT, `写不了 ${filePath}（${error.code}）：拿不到写锁，原文件没有被改动`);
    }
    throw error;
  }
}

function writeJson(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function requireDocPath(command, positional) {
  if (positional.length !== 1) {
    throw new CliError(EXIT_FORMAT, `${command}: 需要且只需要一个文档路径（用法：${COMMANDS[command].usage}）`);
  }
  return positional[0];
}

function runStatus({ positional, flags }) {
  const filePath = requireDocPath('status', positional);
  const doc = parseDocument(readDoc(filePath));
  const problems = validateStateBlock(doc.block);
  if (problems.length > 0) {
    throw new CliError(EXIT_FORMAT, `status: ${problems.map((problem) => problem.message).join('；')}`);
  }
  const status = statusOf(doc);
  if (flags.has('json')) {
    writeJson({ ok: true, ...status, path: filePath });
  } else {
    process.stdout.write(`${formatStatus(status, { path: filePath })}\n`);
  }
  return EXIT_OK;
}

function runCheck({ positional, flags, values }) {
  const filePath = requireDocPath('check', positional);
  const doc = parseDocument(readDoc(filePath));
  const prevDoc = values.prev ? parseDocument(readDoc(values.prev)) : null;
  const result = checkDocument(doc, { prevDoc, allowRemove: flags.has('allow-remove') });
  const status = statusOf(doc);

  if (flags.has('json')) {
    writeJson({
      ok: result.ok,
      exitCode: result.exitCode,
      ...status,
      problems: result.problems,
      warnings: result.warnings,
      suspects: result.suspects ?? [],
      path: filePath,
    });
    return result.exitCode;
  }

  for (const warning of result.warnings) process.stderr.write(`check: 提醒：${warning.message}\n`);
  for (const problem of result.problems) process.stderr.write(`check: ${problem.message}\n`);
  if (result.ok) {
    process.stdout.write(
      `check: 通过（state=${doc.block.state} round=${doc.block.round} 活跃清单 ${status.done}/${status.total} 已勾，剩 ${status.remaining}；归档 ${status.archivedTotal} 项）\n`,
    );
  }
  return result.exitCode;
}

function runTick({ positional, flags, values }) {
  const filePath = requireDocPath('tick', positional);
  if (values.item === undefined) throw new CliError(EXIT_FORMAT, 'tick: 需要 --item <序号>');
  const item = Number(values.item);
  if (!Number.isInteger(item)) throw new CliError(EXIT_FORMAT, `tick: --item 需要一个整数，收到 ${values.item}`);

  const result = withWriteLock(filePath, () => {
    const doc = parseDocument(readDoc(filePath));
    const outcome = tickDocument(doc, { item, undo: flags.has('undo'), now: new Date() });
    if (outcome.ok) writeDoc(filePath, outcome.text);
    return outcome;
  });
  if (!result.ok) throw new CliError(result.exitCode, `tick: ${result.message}`);

  if (flags.has('json')) {
    writeJson({ ok: true, item, checked: result.checked, undo: flags.has('undo'), path: filePath });
  } else {
    process.stdout.write(
      result.checked
        ? `tick: 第 ${item} 项 -> [x] ${result.itemText}\n`
        : `tick: 第 ${item} 项 -> [ ] ${result.itemText}（撤销已记入 ## 轮次记录）\n`,
    );
  }
  return EXIT_OK;
}

function runState({ positional, flags, values }) {
  const filePath = requireDocPath('state', positional);
  const result = withWriteLock(filePath, () => {
    const doc = parseDocument(readDoc(filePath));
    const outcome = setStateDocument(doc, {
      expect: values.expect,
      set: values.set,
      reason: values.reason,
      now: new Date(),
    });
    if (outcome.ok) writeDoc(filePath, outcome.text);
    return outcome;
  });
  if (!result.ok) throw new CliError(result.exitCode, `state: ${result.message}`);
  if (flags.has('json')) {
    writeJson({
      ok: true,
      previous: result.previous,
      state: result.state,
      round: result.round,
      baseline: result.baseline,
      path: filePath,
    });
  } else {
    process.stdout.write(`state: ${result.previous} -> ${result.state}（round ${result.round}）\n`);
  }
  return EXIT_OK;
}

function archiveReport(plan, current, extra = {}) {
  return {
    moved: plan.moved.length,
    movedItems: plan.moved.map((item) => item.text),
    archivedTotal: plan.archivedTotal,
    remaining: plan.remaining,
    round: current.block.round,
    completedTotal: plan.archivedTotal + plan.keptItems.filter((item) => item.checked).length,
    planTotal: plan.archivedTotal + plan.keptItems.length,
    ...extra,
  };
}

/** 维护归档：runner 的自动收尾事务之外，唯一允许把已勾项移进归档区的人工路径。 */
function runArchive({ positional, flags }) {
  const filePath = requireDocPath('archive', positional);
  const dryRun = flags.has('dry-run');
  const doc = parseDocument(readDoc(filePath));

  const problems = validateStateBlock(doc.block);
  if (problems.length > 0) throw new CliError(EXIT_FORMAT, `archive: ${problems.map((problem) => problem.message).join('；')}`);
  if (doc.block.format === 1) {
    throw new CliError(EXIT_FORMAT, 'archive: 这是 format: 1 文档，先跑 adopt 升级到 format: 2；archive 不擅自改格式');
  }
  if (!doc.sections['已归档'].present) throw new CliError(EXIT_FORMAT, 'archive: 缺少小节 ## 已归档，先跑 adopt');
  if (['running', 'worked', 'closing'].includes(doc.block.state)) {
    throw new CliError(
      EXIT_FORMAT,
      `archive: 文档状态是 ${doc.block.state}，正在跑；只能对 ready / done / blocked 归档，文件一个字节都没动`,
    );
  }

  const initialPlan = planArchive(doc);
  if (initialPlan.moved.length === 0) {
    const payload = { ok: true, changed: false, dryRun, path: filePath, ...archiveReport(initialPlan, doc) };
    if (flags.has('json')) writeJson(payload);
    else process.stdout.write('archive: 没有可归档的项（活跃清单里没有已勾项），文件没动\n');
    return EXIT_OK;
  }

  if (dryRun) {
    const payload = { ok: true, changed: false, dryRun: true, wouldWrite: true, path: filePath, ...archiveReport(initialPlan, doc) };
    if (flags.has('json')) {
      writeJson(payload);
    } else {
      process.stdout.write(
        `archive --dry-run: 将把 ${initialPlan.moved.length} 项从 ## 清单 移进 ## 已归档（没有写盘）\n`,
      );
      for (const item of initialPlan.moved) process.stdout.write(`  - ${item.text}\n`);
    }
    return EXIT_OK;
  }

  const result = withWriteLock(filePath, () => {
    const current = parseDocument(readDoc(filePath));
    if (
      current.block.state !== doc.block.state ||
      current.hash !== doc.hash ||
      current.archiveHash !== doc.archiveHash
    ) {
      return { ok: false, conflict: true };
    }
    const plan = planArchive(current);
    if (plan.moved.length === 0) return { ok: true, changed: false, plan, current };
    const block = { ...current.block, baseline: plan.nextHash, archiveHash: plan.archiveHash };
    const record = archiveRecord({ count: plan.moved.length, round: current.block.round, now: new Date() });
    const transaction = archiveDocument(current, { moved: plan.moved, block, record });
    if (!transaction.ok) return { ok: false, message: transaction.message, exitCode: transaction.exitCode ?? EXIT_FORMAT };
    writeDoc(filePath, transaction.text);
    return { ok: true, changed: true, plan, current };
  });

  if (!result.ok) {
    if (result.conflict) {
      throw new CliError(EXIT_CONFLICT, `archive: 并发冲突：${filePath} 在读取后被改过，未写盘`);
    }
    throw new CliError(result.exitCode ?? EXIT_FORMAT, `archive: ${result.message ?? '写不进文档'}`);
  }

  const payload = { ok: true, changed: result.changed, dryRun: false, path: filePath, ...archiveReport(result.plan, result.current) };
  if (flags.has('json')) {
    writeJson(payload);
  } else if (!result.changed) {
    process.stdout.write('archive: 没有可归档的项，文件没动\n');
  } else {
    process.stdout.write(
      `archive: 移动 ${payload.moved} 项到 ## 已归档；活跃清单剩 ${payload.remaining} 项，归档共 ${payload.archivedTotal} 项（第 ${payload.round} 轮）\n`,
    );
    for (const text of payload.movedItems) process.stdout.write(`  - ${text}\n`);
  }
  return EXIT_OK;
}

/** 读 `--items` 的清单文件：一行一项，`- [ ]` / `- [x]` 前缀可带可不带，空行忽略。 */
function readItemsFile(filePath) {
  let text;
  try {
    text = readText(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') throw new CliError(EXIT_FORMAT, `读不到清单文件 ${filePath}（ENOENT），文档一个字节没动`);
    if (error.code === 'EACCES') throw new CliError(EXIT_FORMAT, `没有权限读清单文件 ${filePath}（EACCES），文档一个字节没动`);
    if (error.code === 'EISDIR') throw new CliError(EXIT_FORMAT, `${filePath} 是目录，不是清单文件`);
    throw new CliError(EXIT_FORMAT, `读清单文件 ${filePath} 失败（${error.code ?? error.message}），文档一个字节没动`);
  }
  const items = [];
  for (const line of text.split(/\r\n|\n|\r/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(?:[-*+][\t ]+)?\[([ xX])\][\t ]*([\s\S]*)$/.exec(trimmed);
    if (match) items.push({ checked: match[1].toLowerCase() === 'x', text: match[2] });
    else items.push({ checked: false, text: trimmed });
  }
  return items;
}

function writeSuspectLines(suspect) {
  for (const row of suspect) {
    process.stderr.write(`adopt: 第 ${row.line} 行看起来是清单但不会被算（${row.reason}）：${row.text}\n`);
  }
}

function runAdopt({ positional, flags, values }) {
  const filePath = requireDocPath('adopt', positional);
  const dryRun = flags.has('dry-run');
  // 不给 --items 时保持原行为：undefined 表示「调用方没给清单」，空数组表示「给了一份空清单」。
  const items = values.items === undefined ? undefined : readItemsFile(values.items);

  let text;
  let result;
  if (dryRun) {
    text = readDoc(filePath);
    result = adoptDocument(text, { now: new Date(), items });
  } else {
    result = withWriteLock(filePath, () => {
      const current = readDoc(filePath);
      const outcome = adoptDocument(current, { now: new Date(), items });
      if (outcome.ok && outcome.changed) writeDoc(filePath, outcome.content);
      return { ...outcome, originalText: current };
    });
    text = result.originalText;
  }

  const suspect = result.suspect ?? [];
  if (!result.ok) {
    if (flags.has('json')) {
      writeJson({
        ok: false,
        exitCode: result.exitCode,
        error: result.message,
        suspect,
        ignoredItems: result.ignoredItems ?? 0,
        dryRun,
        path: filePath,
      });
      return result.exitCode;
    }
    // 退出 3 时把可疑行逐行报出来：人得看得见还差哪几行，而不是以为洗好了。
    if (result.exitCode === 3) writeSuspectLines(suspect);
    throw new CliError(result.exitCode, `adopt: ${result.message}`);
  }

  const diff = result.changed
    ? unifiedDiff(text, result.content, { fromLabel: `${filePath}（现在）`, toLabel: `${filePath}（adopt 之后）` })
    : '';

  const from =
    result.source.from === 'items'
      ? '来自调用方给的清单'
      : `来自第 ${result.source.startLine} 行${result.source.endLine ? `~第 ${result.source.endLine} 行` : ''}`;
  const summary = result.changed
    ? `${dryRun ? '将写入' : '已写入'} ${filePath}：清单 ${result.source.count} 条（${from}），` +
      `插入 ${result.wroteBlock ? '状态块 + ' : ''}${result.insertedSections.length} 个小节`
    : `${filePath} 已经是任务文档格式，一个字节都没改`;

  if (flags.has('json')) {
    writeJson({
      ok: true,
      exitCode: result.exitCode,
      changed: result.changed,
      written: result.changed && !dryRun,
      dryRun,
      state: result.state,
      reason: result.reason,
      hash: result.hash,
      checklist: result.source,
      insertedSections: result.insertedSections ?? [],
      ignoredItems: result.ignoredItems ?? 0,
      provided: result.provided,
      suspect,
      notes: result.notes,
      warnings: result.warnings,
      diff,
      path: filePath,
    });
  } else {
    if (dryRun && diff) process.stdout.write(`${diff}\n`);
    for (const warning of result.warnings) process.stderr.write(`adopt: 提醒：${warning.message}\n`);
    for (const note of result.notes) process.stderr.write(`adopt: ${note}\n`);
    if (suspect.length > 0) {
      process.stderr.write(`adopt: 还有 ${suspect.length} 行看起来是清单、但不会计入进度（只报不改）：\n`);
      writeSuspectLines(suspect);
    }
    if (result.changed) {
      process.stderr.write(
        `adopt: 状态写成 blocked（理由「${result.reason}」）：格式化是准备，不是批准；要开跑请人手动 state --expect blocked --set ready\n`,
      );
    }
    process.stdout.write(`adopt: ${summary}${dryRun ? '（--dry-run，没有写盘）' : ''}\n`);
  }
  return EXIT_OK;
}

function main(argv) {
  const [name, ...rest] = argv;

  if (!name || name === '--help' || name === '-h' || name === 'help') {
    process.stdout.write(`${globalHelp()}\n`);
    return EXIT_OK;
  }
  if (name === '--version' || name === '-v') {
    process.stdout.write('round-loop 0.1.0\n');
    return EXIT_OK;
  }

  const command = COMMANDS[name];
  if (!command) {
    throw new CliError(EXIT_FORMAT, `不认识命令 ${name}；可用的有 ${commandNames().join(' / ')}（--help 看用法）`);
  }

  const parsed = parseArgv(rest);
  if (parsed.flags.has('help')) {
    process.stdout.write(`${commandHelp(name)}\n`);
    return EXIT_OK;
  }

  const allowed = new Set(['help', ...command.allowed]);
  for (const flag of parsed.flags) {
    if (!allowed.has(flag)) throw new CliError(EXIT_FORMAT, `${name} 不认识选项 --${flag}`);
  }
  for (const option of Object.keys(parsed.values)) {
    if (!(command.values ?? []).includes(option)) {
      throw new CliError(EXIT_FORMAT, `${name} 不认识选项 --${option}`);
    }
  }
  if (parsed.errors.length > 0) throw new CliError(EXIT_FORMAT, `${name}: ${parsed.errors.join('；')}`);

  return command.run(parsed);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const jsonRequested = process.argv.includes('--json');
  if (error instanceof CliError) {
    process.stderr.write(`${error.message}\n`);
    if (jsonRequested) {
      writeJson({ ok: false, exitCode: error.exitCode, error: error.message });
    }
    process.exitCode = error.exitCode;
  } else {
    const message = `内部错误：${error?.message ?? error}`;
    process.stderr.write(`${message}\n`);
    if (jsonRequested) writeJson({ ok: false, exitCode: EXIT_FORMAT, error: message });
    process.exitCode = EXIT_FORMAT;
  }
}

export { main, COMMANDS, EXIT_OK, EXIT_FORMAT, EXIT_MISMATCH, EXIT_HUMAN, EXIT_CONFLICT };
