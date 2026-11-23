// 清单：唯一进度源。
//
// 只认顶格的 `- [ ]` / `- [x]`（x 大小写不敏感），一行一项；缩进子项、第三态标记
// （`- [~]` / `- [-]` / `- []`）一律不计入进度，只记进 suspect（带行号与原因）。
// 正文、表格、「已完成 N 项」这类自述一个数字都不读。

import { createHash } from 'node:crypto';

const ITEM_LINE = /^- \[([ xX])\](.*)$/;
const INDENTED_ITEM_LINE = /^[\t ]+- \[[ xX]\]/;
// 任何「列表符 + 方括号」的写法：认不出的标记都进 suspect，不静默当成已勾。
const ANY_MARKER_LINE = /^[\t ]*[-*+][\t ]*\[([^\]]*)\](.*)$/;

/** 这一行是不是会被计入进度的清单行（顶格 `- [ ]` / `- [x]`）。判据只有这一处。 */
export function isChecklistItemLine(line) {
  return ITEM_LINE.test(String(line ?? ''));
}

/**
 * 从若干行里抽清单项。
 * @param {{text: string}[]} lines scanLines 的结果
 * @param {number} startIndex 起始行号（含）
 * @param {number} endIndex 结束行号（不含）
 */
export function parseChecklistItems(lines, startIndex, endIndex) {
  const items = [];
  const warnings = [];
  const suspects = [];
  for (let index = startIndex; index < endIndex; index += 1) {
    const { text } = lines[index];
    const match = ITEM_LINE.exec(text);
    if (match) {
      items.push({
        number: items.length + 1,
        lineIndex: index,
        lineNumber: index + 1,
        checked: match[1].toLowerCase() === 'x',
        text: (match[2] ?? '').trim(),
        raw: text,
      });
      continue;
    }
    const marker = ANY_MARKER_LINE.exec(text);
    if (marker && ![' ', 'x', 'X'].includes(marker[1])) {
      const shown = marker[1] === '' ? '空标记' : `[${marker[1]}]`;
      suspects.push({
        code: 'UNKNOWN_MARKER',
        exitCode: 0,
        lineIndex: index,
        lineNumber: index + 1,
        text,
        message: `第 ${index + 1} 行的 ${shown} 不是二态清单标记，按未完成算，也不计入进度`,
      });
      continue;
    }
    if (INDENTED_ITEM_LINE.test(text)) {
      warnings.push({
        code: 'INDENTED_ITEM_IGNORED',
        exitCode: 0,
        lineIndex: index,
        lineNumber: index + 1,
        message: `第 ${index + 1} 行是缩进子项，清单只认顶格行，已忽略`,
      });
    }
  }
  return { items, warnings, suspects };
}

/** 在整份文档里找「连续顶格勾选行」的段落，adopt 用它复用原文清单。 */
export function findChecklistBlocks(lines) {
  const blocks = [];
  let current = null;
  for (let index = 0; index < lines.length; index += 1) {
    const match = ITEM_LINE.exec(lines[index].text);
    if (match) {
      const item = {
        checked: match[1].toLowerCase() === 'x',
        text: (match[2] ?? '').trim(),
        raw: lines[index].text,
        lineIndex: index,
        lineNumber: index + 1,
      };
      if (current) {
        current.items.push(item);
        current.endIndex = index;
      } else {
        current = { startIndex: index, endIndex: index, items: [item] };
      }
      continue;
    }
    if (current) {
      blocks.push(current);
      current = null;
    }
  }
  if (current) blocks.push(current);
  for (const block of blocks) {
    block.startLine = block.startIndex + 1;
    block.endLine = block.endIndex + 1;
    block.items.forEach((item, offset) => {
      item.number = offset + 1;
    });
  }
  return blocks;
}

export function normalizeChecklistLine(line) {
  return String(line).trim();
}

/**
 * 清单哈希：去掉首尾空白后的活跃清单行序列，`\n` 连接，sha256 前 16 位。
 * 勾选符也算在内，所以勾选状态一变哈希就变。它只做指纹与并发保护，不再单独当完成证明。
 */
export function hashChecklist(items) {
  const lines = (items ?? []).map((item) => {
    if (typeof item === 'string') return normalizeChecklistLine(item);
    const raw = item.raw ?? `- [${item.checked ? 'x' : ' '}] ${item.text ?? ''}`;
    return normalizeChecklistLine(raw);
  });
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex').slice(0, 16);
}

export function countChecklist(items) {
  const total = items.length;
  const done = items.filter((item) => item.checked).length;
  return { total, done, remaining: total - done };
}
