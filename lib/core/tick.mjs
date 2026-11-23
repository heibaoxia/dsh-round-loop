// tick：勾选 / 撤销一项。只改清单里对应的那一行；--undo 另在 ## 轮次记录 追加一行。

import { joinLines } from './lines.mjs';
import { formatStamp } from './stamp.mjs';

const MARKER = /^- \[[ xX]\]/;

function insertRoundRecord(lines, section, text, eol) {
  let position = section.endIndex;
  while (position - 1 >= section.startIndex && lines[position - 1].text.trim() === '') position -= 1;

  const next = [...lines];
  if (position >= next.length) {
    if (next.length > 0 && next[next.length - 1].eol === '') next[next.length - 1] = { ...next[next.length - 1], eol };
    next.push({ text, eol });
    return next;
  }
  next.splice(position, 0, { text, eol });
  return next;
}

/**
 * @returns {{ok: boolean, exitCode: number, text?: string, item?: number, checked?: boolean, message?: string, warnings?: object[]}}
 */
export function tickDocument(doc, { item, undo = false, now = new Date() } = {}) {
  const { items } = doc.checklist;
  if (!Number.isInteger(item)) {
    return { ok: false, exitCode: 1, message: `--item 需要一个整数序号，收到 ${JSON.stringify(item)}` };
  }
  if (item < 1 || item > items.length) {
    return { ok: false, exitCode: 1, message: `第 ${item} 项不存在（清单共 ${items.length} 项）` };
  }

  const target = items[item - 1];
  if (undo && !target.checked) {
    return { ok: false, exitCode: 1, message: `第 ${item} 项本来就没勾，不能撤销` };
  }
  if (!undo && target.checked) {
    return { ok: false, exitCode: 1, message: `第 ${item} 项已经勾选，不需要再勾` };
  }

  const line = doc.lines[target.lineIndex];
  if (!MARKER.test(line.text)) {
    return { ok: false, exitCode: 1, message: `第 ${item} 项所在行不是清单行，拒绝改动（文档可能刚被人改过）` };
  }

  const replacement = undo ? '- [ ]' : '- [x]';
  const nextText = line.text.replace(MARKER, replacement);
  let nextLines = doc.lines.map((entry, index) =>
    index === target.lineIndex ? { ...entry, text: nextText } : entry,
  );

  if (undo) {
    const recordSection = doc.sections['轮次记录'];
    if (!recordSection.present) {
      return { ok: false, exitCode: 1, message: '缺少小节 ## 轮次记录，撤销勾选要留痕，先跑 adopt' };
    }
    const record = `- ${formatStamp(now)} 撤销勾选 #${item}：${target.text}`;
    nextLines = insertRoundRecord(nextLines, recordSection, record, doc.eol);
  }

  return {
    ok: true,
    exitCode: 0,
    // BOM 在 parseDocument 里被剥掉了，写回时要补上：除改动处外整份文件要逐字节不变。
    text: (doc.bom ? '\ufeff' : '') + joinLines(nextLines),
    item,
    checked: !undo,
    itemText: target.text,
  };
}
