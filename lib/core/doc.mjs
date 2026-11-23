// 任务文档的分段结构：
//   format: 1 —— 状态块 + ## 目标 / ## 清单 / ## 轮次记录（只读兼容）
//   format: 2 —— 状态块 + ## 目标 / ## 清单 / ## 已归档 / ## 轮次记录
//
// 除状态块、清单勾选符、归档投影与轮次记录里插件自己追加的行，插件不读也不改任何字节。
// `## 下一步` 不是结构段：v2 里出现即格式错。

import { scanLines, detectEol } from './lines.mjs';
import { parseDoc } from './state-block.mjs';
import { countChecklist, hashChecklist, parseChecklistItems } from './checklist.mjs';
import { parseArchiveSection, hashArchived } from './archive.mjs';
import { progressOf } from './progress.mjs';

export const SECTION_NAMES_V1 = Object.freeze(['目标', '清单', '轮次记录']);
export const SECTION_NAMES_V2 = Object.freeze(['目标', '清单', '已归档', '轮次记录']);
/** 新写文档与默认判定用 v2。 */
export const SECTION_NAMES = SECTION_NAMES_V2;

export const SECTION_HEADINGS = Object.freeze({
  目标: '## 目标',
  清单: '## 清单',
  已归档: '## 已归档',
  轮次记录: '## 轮次记录',
});

export const NEXT_STEP_TITLE = '下一步';

const H2 = /^##[ \t]+(.+?)[ \t]*$/;

export function sectionNamesFor(format) {
  return Number(format) === 1 ? SECTION_NAMES_V1 : SECTION_NAMES_V2;
}

function findHeadings(lines) {
  const headings = [];
  lines.forEach((line, index) => {
    const match = H2.exec(line.text);
    if (match) headings.push({ title: match[1].trim(), index });
  });
  return headings;
}

function sectionOf(lines, headings, name) {
  const heading = headings.find((entry) => entry.title === name);
  if (!heading) return { present: false };
  const next = headings.find((entry) => entry.index > heading.index);
  return {
    present: true,
    headingIndex: heading.index,
    headingLineNumber: heading.index + 1,
    startIndex: heading.index + 1,
    endIndex: next ? next.index : lines.length,
  };
}

export function parseDocument(text) {
  const source = String(text ?? '');
  const bom = source.charCodeAt(0) === 0xfeff;
  const body = bom ? source.slice(1) : source;
  const eol = detectEol(body);
  const lines = scanLines(body);
  const block = parseDoc(source);
  const format = block.format;
  const headings = findHeadings(lines);
  const required = sectionNamesFor(format);

  const sections = {};
  for (const name of SECTION_NAMES) sections[name] = sectionOf(lines, headings, name);

  // 同一结构小节出现两次（例如两个 ## 清单）：多出来的那一段不是进度源，报格式错。
  const duplicateSections = [];
  const byTitle = new Map();
  for (const heading of headings) {
    if (!Object.prototype.hasOwnProperty.call(SECTION_HEADINGS, heading.title)) continue;
    const entry = byTitle.get(heading.title);
    if (entry) entry.push(heading.index + 1);
    else byTitle.set(heading.title, [heading.index + 1]);
  }
  for (const [title, lineNumbers] of byTitle) {
    if (lineNumbers.length > 1) duplicateSections.push({ title, lineNumbers });
  }

  // 顺序：按 format 要求的小节比较出现位置（缺段由 check 另报）。
  const orderProblems = [];
  let previous = null;
  for (const name of required) {
    const section = sections[name];
    if (!section.present) continue;
    if (previous && section.headingIndex < previous.section.headingIndex) {
      orderProblems.push({
        code: 'SECTION_ORDER',
        exitCode: 1,
        message: `小节顺序不对：${SECTION_HEADINGS[name]} 应排在 ${SECTION_HEADINGS[previous.name]} 之后`,
      });
    }
    previous = { name, section };
  }

  const checklistSection = sections['清单'];
  const checklist = checklistSection.present
    ? parseChecklistItems(lines, checklistSection.startIndex, checklistSection.endIndex)
    : { items: [], warnings: [], suspects: [] };

  const archiveSection = sections['已归档'];
  const archive = archiveSection.present
    ? parseArchiveSection(lines, archiveSection.startIndex, archiveSection.endIndex)
    : { items: [], problems: [] };

  const counts = countChecklist(checklist.items);
  const hash = hashChecklist(checklist.items);
  const archiveHash = hashArchived(archive.items);
  const nextStepHeading = headings.find((entry) => entry.title === NEXT_STEP_TITLE) ?? null;

  const doc = {
    text: source,
    body,
    bom,
    bomLength: bom ? 1 : 0,
    eol,
    lines,
    block,
    format,
    headings,
    required,
    sections,
    duplicateSections,
    orderProblems,
    checklist,
    archive: { ...archive, hash: archiveHash, present: archiveSection.present },
    counts,
    hash,
    archiveHash,
    nextStep: nextStepHeading ? { present: true, lineNumber: nextStepHeading.index + 1 } : { present: false },
  };
  doc.progress = progressOf(doc);
  return doc;
}

/** 状态块在整份原文里的绝对起止（含 BOM 位移）。 */
export function blockRange(doc) {
  if (!doc.block.found) return null;
  return {
    start: doc.block.blockStart + doc.bomLength,
    end: doc.block.blockEnd + doc.bomLength,
  };
}
