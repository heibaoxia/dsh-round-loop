// ## 已归档：插件维护的历史投影。
//
// 它只回答「这一轮的清单项已经从活跃队列移出」，不回答「工作一定正确」。
// 行不带勾选框；归档项不计入活跃清单的 total/done/remaining，只进 archivedTotal。
// 归档区的规范化哈希写进状态块 archiveHash：对不上时 check 失败、runner 停住。

import { createHash } from 'node:crypto';

import { hashChecklist } from './checklist.mjs';
import { renderStateBlock } from './state-block.mjs';
import { formatStamp } from './stamp.mjs';
import { joinLines } from './lines.mjs';

const CHECKBOX_LINE = /^[\t ]*[-*+][\t ]*\[[ xX]\]/;
const LIST_MARKER = /^[-*+][\t ]+/;

/** 归档区里的一行去掉列表符之后的正文（比对身份时用这个）。 */
export function archiveBody(text) {
  const raw = String(text ?? '').trim();
  return LIST_MARKER.test(raw) ? raw.replace(LIST_MARKER, '').trim() : raw;
}

/**
 * 解析 `## 已归档` 的行。
 * @returns {{items: {number: number, lineIndex: number, lineNumber: number, raw: string, text: string,
 *            body: string}[], problems: object[]}}
 */
export function parseArchiveSection(lines, startIndex, endIndex) {
  const items = [];
  const problems = [];
  for (let index = startIndex; index < endIndex; index += 1) {
    const raw = lines[index].text;
    if (raw.trim() === '') continue;
    if (CHECKBOX_LINE.test(raw)) {
      problems.push({
        code: 'ARCHIVE_HAS_CHECKBOX',
        exitCode: 1,
        lineNumber: index + 1,
        message: `第 ${index + 1} 行：## 已归档 里的条目不带勾选框`,
      });
      continue;
    }
    items.push({
      number: items.length + 1,
      lineIndex: index,
      lineNumber: index + 1,
      raw,
      text: raw.trim(),
      body: archiveBody(raw),
    });
  }
  return { items, problems };
}

/** 归档区哈希：去掉首尾空白后的归档行序列，sha256 前 16 位。空归档也有哈希。 */
export function hashArchived(items) {
  const lines = (items ?? [])
    .map((item) => (typeof item === 'string' ? item.trim() : String(item.raw ?? item.text ?? '').trim()))
    .filter((line) => line !== '');
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex').slice(0, 16);
}

/** 归档行的落盘形态：去掉勾选框，保留正文。 */
export function archivedLineOf(item) {
  const text = String(item?.text ?? '').trim();
  return text ? `- ${text}` : '-';
}

/**
 * 计划一次归档（纯计算，不写盘）：把活跃清单里所有已勾项移进归档区。
 * @returns {{moved: object[], keptItems: object[], nextHash: string, archiveItems: string[],
 *            archiveHash: string, archivedTotal: number, remaining: number}}
 */
export function planArchive(doc, { moved = null } = {}) {
  const all = doc?.checklist?.items ?? [];
  const moving = moved ?? all.filter((item) => item.checked);
  const movingLines = new Set(moving.map((item) => item.lineIndex));
  const keptItems = all.filter((item) => !movingLines.has(item.lineIndex));
  const archiveItems = [...(doc?.archive?.items ?? []).map((item) => item.raw), ...moving.map(archivedLineOf)];
  return {
    moved: moving,
    keptItems,
    nextHash: hashChecklist(keptItems),
    archiveItems,
    archiveHash: hashArchived(archiveItems),
    archivedTotal: archiveItems.length,
    remaining: keptItems.filter((item) => !item.checked).length,
  };
}

function insertIndexForSection(lines, section) {
  if (!section?.present) return -1;
  let index = section.endIndex;
  while (index - 1 >= section.startIndex && lines[index - 1].text.trim() === '') index -= 1;
  return index;
}

/**
 * 同一份内容里完成：把已勾项移入归档区、追加一条事件、必要时重写状态块。
 * 调用方拿到 text 后必须**一次原子写**落盘（这是「不留半成品」的全部含义）。
 *
 * @param {object} doc parseDocument 的结果
 * @param {{moved?: object[], block?: object|null, record?: string|null}} options
 * @returns {{ok: boolean, exitCode?: number, message?: string, text?: string, changed?: boolean,
 *            moved?: object[], keptItems?: object[], hash?: string, archiveHash?: string,
 *            archivedTotal?: number, remaining?: number}}
 */
export function archiveDocument(doc, { moved = null, block = null, record = null } = {}) {
  const archiveSection = doc?.sections?.['已归档'];
  if (!archiveSection?.present) {
    return { ok: false, exitCode: 1, message: '缺少小节 ## 已归档；v1 文档先跑 adopt 升级到 format: 2' };
  }
  const plan = planArchive(doc, { moved });
  const movingLines = new Set(plan.moved.map((item) => item.lineIndex));

  if (plan.moved.length === 0 && !record && !block) {
    return {
      ok: true,
      text: doc.text,
      changed: false,
      moved: [],
      keptItems: plan.keptItems,
      hash: plan.nextHash,
      archiveHash: plan.archiveHash,
      archivedTotal: plan.archivedTotal,
      remaining: plan.remaining,
    };
  }

  const archiveInsert = insertIndexForSection(doc.lines, archiveSection);
  const recordInsert = record ? insertIndexForSection(doc.lines, doc.sections['轮次记录']) : -1;
  if (record && recordInsert === -1) {
    return { ok: false, exitCode: 1, message: '缺少小节 ## 轮次记录，归档事件没有地方写；整份文档不动' };
  }

  const out = [];
  const pushBlock = (texts) => {
    const previous = out[out.length - 1];
    // 标题下面先空一行，和 ## 清单 的写法保持一致。
    if (previous && /^##[\t ]/.test(previous.text.trim())) out.push({ text: '', eol: doc.eol });
    for (const text of texts) out.push({ text, eol: doc.eol });
  };
  for (let index = 0; index <= doc.lines.length; index += 1) {
    if (index === archiveInsert) pushBlock(plan.moved.map((item) => archivedLineOf(item)));
    if (index === recordInsert) pushBlock([record]);
    if (index === doc.lines.length) break;
    if (!movingLines.has(index)) out.push(doc.lines[index]);
  }

  let body = joinLines(out);
  if (block) {
    const start = doc.block.blockStart;
    const end = doc.block.blockEnd;
    if (start === null || end === null) {
      return { ok: false, exitCode: 1, message: '状态块缺少起止位置，拒绝改写' };
    }
    body = body.slice(0, start) + renderStateBlock(block, { eol: doc.eol }) + body.slice(end);
  }

  return {
    ok: true,
    text: (doc.bom ? '\ufeff' : '') + body,
    changed: true,
    moved: plan.moved,
    keptItems: plan.keptItems,
    hash: plan.nextHash,
    archiveHash: plan.archiveHash,
    archivedTotal: plan.archivedTotal,
    remaining: plan.remaining,
  };
}

/** CLI 维护归档留痕：只说「移走了几项」，不说「推进了多少」。 */
export function archiveRecord({ count, round, now = new Date() }) {
  return `- ${formatStamp(now)} 维护归档：把 ${count} 项已勾条目移入 ## 已归档（第 ${round ?? 0} 轮，state 未改）`;
}
