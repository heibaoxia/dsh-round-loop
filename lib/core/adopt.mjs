// adopt：把一份随便写的 Markdown 转成 v2 任务文档格式。
//
// 四条硬规矩：
//   ① 只插入，不改写：原文整段沉到插入内容之后，一个字节都不动。
//   ② 清单来源固定顺序：文档 ## 清单 已有条目 > 调用方给的清单 > 正文第一段勾选项。
//      三者都没有就退出码 3 等人给，绝不自己编。
//   ③ 调用方给的清单原样落盘（顺序、文本、勾选都不动）；有一条是空的就整份拒绝。
//   ④ 写完是 blocked（理由「adopt 完成，等人确认」）：格式化是准备，不是批准。
//
// v2 固定五段：## 目标 / ## 清单 / ## 已归档 / ## 轮次记录，不生成 ## 下一步。
// 对 format: 1 的存量文档只做两类必要改动：格式号改成 2、在 ## 清单 之后插入空的 ## 已归档。

import { parseDocument, SECTION_NAMES_V2 } from './doc.mjs';
import { renderStateBlock, validateStateBlock } from './state-block.mjs';
import { findChecklistBlocks, hashChecklist, isChecklistItemLine } from './checklist.mjs';
import { formatIso, formatStamp } from './stamp.mjs';
import { joinLines } from './lines.mjs';

const GOAL_PLACEHOLDER = '- 一句话：什么样的活算这一块';
const ADOPT_REASON = 'adopt 完成，等人确认';

const TABLE_ROW = /^\s*\|[\s\S]*\|\s*$/;
const CHECKBOX = /\[[ xX]\]/;

// 判据与 checklist.mjs 对齐：先跳过合法清单行，再逐条配上「为什么不会被算」。
const SUSPECT_RULES = [
  { pattern: /^[\t ]+- \[[ xX]\]/, reason: '缩进子项，只认顶格' },
  { pattern: /^[\t ]*[*+] \[[ xX]\]/, reason: '列表符不是 -' },
  { pattern: /^[\t ]*\d+[.)][\t ]+\[[ xX]\]/, reason: '有序列表不会被算' },
  { pattern: /^[\t ]*[*+-][\t ]*\[[\t ]*[xX]?[\t ]*\]/, reason: '写法不对，只认顶格 - [ ] / - [x]' },
];

/**
 * 全文件扫一遍「像清单但不会被算」的行。只读，不改任何一行。
 * @param {{text: string}[]} lines scanLines 的结果
 * @returns {{line: number, text: string, reason: string}[]} 行号 1-based
 */
export function scanSuspects(lines) {
  const suspects = [];
  (lines ?? []).forEach((line, index) => {
    const text = String(line?.text ?? '');
    if (isChecklistItemLine(text)) return;
    let reason = '';
    if (TABLE_ROW.test(text) && CHECKBOX.test(text)) {
      reason = '表格里的勾选不会被算';
    } else {
      for (const rule of SUSPECT_RULES) {
        if (rule.pattern.test(text)) {
          reason = rule.reason;
          break;
        }
      }
    }
    if (!reason && CHECKBOX.test(text)) reason = '看起来像勾选项，但不是顶格的 - [ ] / - [x] 行';
    if (reason) suspects.push({ line: index + 1, text, reason });
  });
  return suspects;
}

/**
 * 调用方给的清单：`[{ text, checked }]`，也接受 `"- [x] 文本"` 这样的字符串。
 * 空条目、非数组一律当成坏的整单拒（半份清单比没有清单更危险）。
 * @returns {{given: boolean, items: object[], checked: number, error?: string}}
 */
function normalizeProvidedItems(input) {
  if (input === undefined || input === null) return { given: false, items: [], checked: 0 };
  if (!Array.isArray(input)) {
    return { given: true, items: [], checked: 0, error: '清单格式不对：items 必须是一个数组，每条含 { text, checked }' };
  }
  const items = [];
  for (let index = 0; index < input.length; index += 1) {
    const entry = input[index];
    let checked = false;
    let text = '';
    if (typeof entry === 'string') {
      const match = /^\s*-\s*\[([ xX])\]\s*([\s\S]*)$/.exec(entry);
      if (match) {
        checked = match[1].toLowerCase() === 'x';
        text = match[2];
      } else {
        text = entry;
      }
    } else if (entry && typeof entry === 'object') {
      checked = entry.checked === true || entry.done === true;
      text = entry.text ?? entry.title ?? entry.content ?? '';
      if (!String(text).trim() && typeof entry.raw === 'string') {
        const match = /^\s*-\s*\[([ xX])\]\s*([\s\S]*)$/.exec(entry.raw);
        if (match) {
          checked = match[1].toLowerCase() === 'x';
          text = match[2];
        }
      }
    }
    const clean = String(text ?? '')
      .replace(/\r?\n/g, ' ')
      .trim();
    if (!clean) {
      return {
        given: true,
        items: [],
        checked: 0,
        error: `第 ${index + 1} 条清单是空的：整份清单不写入（半份清单比没有清单更危险）`,
      };
    }
    items.push({ number: items.length + 1, checked, text: clean, raw: `- [${checked ? 'x' : ' '}] ${clean}` });
  }
  return { given: true, items, checked: items.filter((item) => item.checked).length };
}

function canonicalModel(doc, { hash, now }) {
  const previous = doc.block;
  const keep = (value) => (value === undefined ? null : value);
  return {
    format: 2,
    state: 'blocked',
    round: Number.isInteger(previous.round) && previous.round >= 0 ? previous.round : 0,
    owner: keep(previous.owner),
    session: keep(previous.session),
    baseline: hash,
    progressBaseline: null,
    archiveHash: null,
    reason: ADOPT_REASON,
    updated: formatIso(now),
    extras: previous.found ? { ...previous.extras } : {},
  };
}

function sectionTexts(eol, items, now) {
  return {
    目标: ['## 目标', '', GOAL_PLACEHOLDER].join(eol),
    清单: ['## 清单', '', ...items.map((item) => item.raw)].join(eol),
    已归档: '## 已归档',
    轮次记录: ['## 轮次记录', '', `- ${formatStamp(now)} adopt：格式化为任务文档，等人确认`].join(eol),
  };
}

/**
 * 把缺的小节插到正确位置：插在「v2 顺序里下一个已存在小节」之前，都没有就追加到文件尾。
 * 只插入，不移动、不改写任何已有行。
 */
function insertMissingSections(body, doc, missing, texts, eol) {
  if (missing.length === 0) return body;
  const groups = new Map();
  for (const name of missing) {
    const order = SECTION_NAMES_V2;
    const later = order.slice(order.indexOf(name) + 1).find((candidate) => doc.sections[candidate].present);
    const anchor = later ? doc.sections[later].headingIndex : doc.lines.length;
    if (!groups.has(anchor)) groups.set(anchor, []);
    groups.get(anchor).push(name);
  }
  const anchors = [...groups.keys()].sort((left, right) => right - left);
  let output = body;
  for (const anchor of anchors) {
    const names = groups.get(anchor).sort((left, right) => SECTION_NAMES_V2.indexOf(left) - SECTION_NAMES_V2.indexOf(right));
    const text = names.map((name) => texts[name]).join(eol + eol);
    if (anchor >= doc.lines.length) {
      const prefix = output === '' || /[\r\n]$/.test(output) ? '' : eol;
      output = output + prefix + text + eol + eol;
    } else {
      const offset = doc.lines[anchor].start;
      output = output.slice(0, offset) + text + eol + eol + output.slice(offset);
    }
  }
  return output;
}

function stripBom(doc, text) {
  return (doc.bom ? '\ufeff' : '') + text;
}

/**
 * @returns {{ok: boolean, exitCode: number, content?: string, changed?: boolean, hash?: string,
 *            source?: object, extraBlocks?: object[], notes?: string[], warnings?: object[],
 *            suspect: object[], ignoredItems: number, provided: {count: number, checked: number},
 *            message?: string}}
 */
export function adoptDocument(text, { now = new Date(), items: rawItems } = {}) {
  const doc = parseDocument(text);
  const { eol } = doc;
  const notes = [];
  const warnings = [...doc.checklist.warnings];
  const suspect = scanSuspects(doc.lines);
  const provided = normalizeProvidedItems(rawItems);
  const providedCount = provided.items.length;
  const base = {
    suspect,
    ignoredItems: 0,
    provided: { count: providedCount, checked: provided.checked },
  };

  if (provided.error) {
    return { ok: false, exitCode: 1, message: provided.error, notes, warnings, ...base };
  }

  const blockProblems = validateStateBlock(doc.block);
  const blockIsClean = doc.block.found && blockProblems.length === 0;
  const missing = SECTION_NAMES_V2.filter((name) => !doc.sections[name].present);
  const listSection = doc.sections['清单'];
  const providedUsable = provided.given && providedCount > 0;
  // 已经五段齐全、状态块干净，但 ## 清单 空着、调用方又给了清单：填小节（done 除外）。
  // done 的清单空着是「全做完了、条目被清掉」，不能拿新清单把它填回去。
  const fillEmptySection =
    providedUsable && listSection.present && doc.checklist.items.length === 0 && doc.block.state !== 'done';

  // 幂等优先：v2 五段齐全、状态块干净，就是「已经是目标格式」，一个字节都不改、退出 0。
  if (blockIsClean && doc.block.format === 2 && missing.length === 0 && !fillEmptySection) {
    notes.push('已是任务文档格式，一个字节都没改');
    if (providedCount > 0) {
      notes.push(
        doc.checklist.items.length > 0
          ? `调用方给的 ${providedCount} 条被忽略：文档 ## 清单 已经有 ${doc.checklist.items.length} 条`
          : `调用方给的 ${providedCount} 条被忽略：文档已经是目标格式，不再补条目`,
      );
    }
    return {
      ok: true,
      exitCode: 0,
      content: text,
      changed: false,
      hash: doc.hash,
      source: { from: 'section', count: doc.checklist.items.length, startLine: listSection.headingLineNumber },
      state: doc.block.state,
      reason: doc.block.reason,
      format: 2,
      notes,
      warnings,
      ...base,
      ignoredItems: providedCount,
    };
  }

  // v1 → v2：只改格式号并插入空的 ## 已归档；清单、轮次记录、其他正文逐字节保留。
  // 已有 ## 下一步 时不自动升级：升级完反而会让 check 失败，交给人先删掉那一节。
  const canUpgrade =
    blockIsClean &&
    doc.block.format === 1 &&
    !fillEmptySection &&
    SECTION_NAMES_V2.every((name) => name === '已归档' || doc.sections[name].present);
  if (canUpgrade && doc.nextStep.present) {
    notes.push(`第 ${doc.nextStep.lineNumber} 行有 ## 下一步：v2 不再支持它，先删掉这一节再 adopt 升级`);
    return {
      ok: true,
      exitCode: 0,
      content: text,
      changed: false,
      hash: doc.hash,
      source: { from: 'section', count: doc.checklist.items.length, startLine: listSection.headingLineNumber },
      state: doc.block.state,
      reason: doc.block.reason,
      format: 1,
      notes,
      warnings,
      ...base,
      ignoredItems: providedCount,
    };
  }
  if (canUpgrade) {
    const insertions = missing.includes('已归档') ? ['已归档'] : [];
    const texts = sectionTexts(eol, doc.checklist.items, now);
    let body = insertMissingSections(doc.body, doc, insertions, texts, eol);
    body = body.slice(0, doc.block.blockStart) + renderStateBlock({ ...doc.block, format: 2 }, { eol }) + body.slice(doc.block.blockEnd);
    const content = stripBom(doc, body);
    notes.push('format: 1 原地升级：只改格式号并插入空的 ## 已归档，清单与轮次记录没动');
    if (providedCount > 0) notes.push(`调用方给的 ${providedCount} 条被忽略：升级不改动已有 ## 清单`);
    return {
      ok: true,
      exitCode: 0,
      content,
      changed: content !== text,
      hash: doc.hash,
      source: { from: 'section', count: doc.checklist.items.length, startLine: listSection.headingLineNumber },
      insertedSections: insertions,
      upgraded: true,
      repairedBlock: true,
      wroteBlock: true,
      state: doc.block.state,
      reason: doc.block.reason,
      format: 2,
      notes,
      warnings,
      ...base,
      ignoredItems: providedCount,
      round: doc.block.round,
      placeholders: { goal: GOAL_PLACEHOLDER },
    };
  }

  let items;
  let source;
  let fillSection = false;

  if (listSection.present && doc.checklist.items.length > 0) {
    // ① 文档里 ## 清单 已有的条目：调用方给的一律忽略（不给 Agent 一条改写进度源的路）。
    items = doc.checklist.items;
    source = { from: 'section', count: items.length, startLine: listSection.headingLineNumber };
    notes.push(...(providedCount > 0 ? [`文档 ## 清单 已经有 ${items.length} 条，调用方给的 ${providedCount} 条被忽略`] : []));
  } else if (provided.given) {
    // ② 调用方给的清单。
    if (providedCount === 0) {
      return {
        ok: false,
        exitCode: 1,
        message: '清单不能为空：调用方给了 0 条，adopt 不会自己编一份',
        notes,
        warnings,
        ...base,
      };
    }
    items = provided.items;
    fillSection = listSection.present;
    source = { from: 'items', count: items.length, startLine: null, checked: provided.checked };
    notes.push(`清单来自调用方：${items.length} 条，其中 ${provided.checked} 条已勾`);
  } else {
    // ③ 正文里第一段顶格勾选项。
    const blocks = findChecklistBlocks(doc.lines);
    if (blocks.length === 0) {
      return {
        ok: false,
        exitCode: 3,
        message: listSection.present
          ? '需要人给一份清单：## 清单 是空的，正文里也没有 - [ ] / - [x] 行，adopt 不会自己编一份'
          : '需要人给一份清单：原文里一条 - [ ] / - [x] 都没有，adopt 不会自己编一份「你做过什么」',
        notes,
        warnings,
        ...base,
      };
    }
    items = blocks[0].items;
    fillSection = listSection.present;
    source = {
      from: fillSection ? 'section-fill' : 'body',
      count: items.length,
      startLine: blocks[0].startLine,
      endLine: blocks[0].endLine,
    };
    for (const extra of blocks.slice(1)) {
      notes.push(
        `原文还有一段不相邻的勾选清单在第 ${extra.startLine}~${extra.endLine} 行（${extra.items.length} 条），没有并入，等人处理`,
      );
    }
  }

  const hash = hashChecklist(items);
  const needBlock = !blockIsClean;
  const model = needBlock ? canonicalModel(doc, { hash, now }) : null;
  const blockText = needBlock ? renderStateBlock(model, { eol }) : doc.block.raw;
  const texts = sectionTexts(eol, items, now);
  const insertions = missing.slice();

  let content;
  if (!doc.block.found) {
    // 没有状态块：块放最前面。原文里一段结构小节都没有时，整套骨架插在前面（原文整段沉下去）；
    // 已经有部分小节时，只把缺的插在它们该在的位置，原文一行都不搬。
    const existing = SECTION_NAMES_V2.filter((name) => doc.sections[name].present);
    if (existing.length === 0) {
      const skeleton = SECTION_NAMES_V2.map((name) => texts[name]).join(eol + eol);
      content = stripBom(doc, [blockText, skeleton].join(eol + eol) + eol + eol + doc.body);
    } else {
      const body = insertMissingSections(doc.body, doc, insertions, texts, eol);
      content = stripBom(doc, blockText + eol + eol + body);
    }
  } else {
    // 先插小节、再重写状态块：状态块在所有小节之前，改它不会让插入点位移。
    let body = insertMissingSections(doc.body, doc, insertions, texts, eol);
    if (needBlock) {
      body = body.slice(0, doc.block.blockStart) + blockText + body.slice(doc.block.blockEnd);
    }
    content = stripBom(doc, body);
  }

  if (fillSection) {
    // 把清单原样插进空的 ## 清单 小节（插行，不改任何已有行）。
    const reparsed = parseDocument(content);
    const section = reparsed.sections['清单'];
    const lines = [...reparsed.lines];
    const heading = lines[section.headingIndex];
    if (heading.eol === '') lines[section.headingIndex] = { ...heading, eol: reparsed.eol };
    lines.splice(
      section.headingIndex + 1,
      0,
      { text: '', eol: reparsed.eol },
      ...items.map((item) => ({ text: item.raw, eol: reparsed.eol })),
    );
    content = (reparsed.bom ? '\ufeff' : '') + joinLines(lines);
  }

  return {
    ok: true,
    exitCode: 0,
    content,
    changed: content !== text,
    hash,
    source,
    insertedSections: insertions,
    repairedBlock: needBlock && doc.block.found,
    wroteBlock: needBlock,
    state: needBlock ? 'blocked' : doc.block.state,
    reason: needBlock ? ADOPT_REASON : doc.block.reason,
    format: 2,
    notes,
    warnings,
    ...base,
    ...(source.from === 'section' ? { ignoredItems: providedCount } : {}),
    round: model ? model.round : doc.block.round,
    placeholders: { goal: GOAL_PLACEHOLDER },
  };
}

export { ADOPT_REASON, GOAL_PLACEHOLDER };
