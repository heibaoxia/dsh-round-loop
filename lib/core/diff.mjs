// 行级 diff，只给 `adopt --dry-run` 用（不依赖任何第三方包，也不起子进程）。

const LCS_CELL_LIMIT = 4_000_000;

function splitForDiff(text) {
  if (text === '') return [];
  const lines = String(text).split(/\r\n|\n|\r/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function prefixSuffixOps(a, b) {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const ops = [];
  for (let i = 0; i < prefix; i += 1) ops.push({ type: ' ', text: a[i] });
  for (let i = prefix; i < a.length - suffix; i += 1) ops.push({ type: '-', text: a[i] });
  for (let i = prefix; i < b.length - suffix; i += 1) ops.push({ type: '+', text: b[i] });
  for (let i = a.length - suffix; i < a.length; i += 1) ops.push({ type: ' ', text: a[i] });
  return ops;
}

function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (n * m > LCS_CELL_LIMIT) return prefixSuffixOps(a, b);

  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const here = i * width + j;
      table[here] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', text: a[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ type: '-', text: a[i] });
      i += 1;
    } else {
      ops.push({ type: '+', text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: '-', text: a[i] });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: '+', text: b[j] });
    j += 1;
  }
  return ops;
}

/**
 * @returns {string} 空字符串表示两份内容逐字节相同。
 */
export function unifiedDiff(beforeText, afterText, { context = 3, fromLabel = 'a', toLabel = 'b', maxLines = 4000 } = {}) {
  const a = splitForDiff(beforeText);
  const b = splitForDiff(afterText);
  if (beforeText === afterText) return '';

  let ops;
  if (afterText.length > beforeText.length && afterText.endsWith(beforeText)) {
    // 纯插入（adopt 的常见形态）：多出来的前缀全是新增行，后面整段是原文。
    const inserted = splitForDiff(afterText.slice(0, afterText.length - beforeText.length));
    ops = [...inserted.map((text) => ({ type: '+', text })), ...a.map((text) => ({ type: ' ', text }))];
  } else if (afterText.length > beforeText.length && afterText.startsWith(beforeText)) {
    const appended = splitForDiff(afterText.slice(beforeText.length));
    ops = [...a.map((text) => ({ type: ' ', text })), ...appended.map((text) => ({ type: '+', text }))];
  } else {
    ops = lcsOps(a, b);
  }

  if (!ops.some((op) => op.type !== ' ')) return '';

  let oldNumber = 1;
  let newNumber = 1;
  const rows = ops.map((op) => {
    const row = {
      type: op.type,
      text: op.text,
      oldNumber: op.type === '+' ? null : oldNumber,
      newNumber: op.type === '-' ? null : newNumber,
    };
    if (op.type !== '+') oldNumber += 1;
    if (op.type !== '-') newNumber += 1;
    return row;
  });

  const changed = [];
  rows.forEach((row, index) => {
    if (row.type !== ' ') changed.push(index);
  });

  const groups = [];
  for (const index of changed) {
    const last = groups[groups.length - 1];
    if (last && index - last.end <= context * 2) last.end = index;
    else groups.push({ start: index, end: index });
  }

  const output = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  for (const group of groups) {
    const from = Math.max(0, group.start - context);
    const to = Math.min(rows.length - 1, group.end + context);
    const slice = rows.slice(from, to + 1);
    const oldStart = slice.find((row) => row.oldNumber !== null)?.oldNumber ?? 1;
    const newStart = slice.find((row) => row.newNumber !== null)?.newNumber ?? 1;
    const oldCount = slice.filter((row) => row.type !== '+').length;
    const newCount = slice.filter((row) => row.type !== '-').length;
    output.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const row of slice) output.push(`${row.type}${row.text}`);
  }

  if (output.length > maxLines) {
    output.length = maxLines;
    output.push(`... diff 太长，已截断到 ${maxLines} 行`);
  }
  return output.join('\n');
}
