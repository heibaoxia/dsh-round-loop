// 行级工具：所有写盘逻辑都靠它保证「除改动处外整份文件字节不变」。
// 纯函数，不认识文件系统。

/**
 * 把文本切成行，每行带上它自己的行尾，拼回去能逐字节还原。
 * @returns {{text: string, start: number, end: number, eol: string}[]}
 */
export function scanLines(text) {
  const lines = [];
  let i = 0;
  for (;;) {
    let j = i;
    while (j < text.length && text[j] !== '\n' && text[j] !== '\r') j += 1;
    const lineText = text.slice(i, j);
    let eol = '';
    if (j < text.length) {
      if (text[j] === '\r' && text[j + 1] === '\n') {
        eol = '\r\n';
        j += 2;
      } else {
        eol = text[j];
        j += 1;
      }
    }
    lines.push({ text: lineText, start: i, end: j, eol });
    if (j >= text.length) break;
    i = j;
  }
  return lines;
}

export function joinLines(lines) {
  return lines.map((line) => line.text + line.eol).join('');
}

/** 第一个行尾是什么就用什么；空文档按 LF。 */
export function detectEol(text) {
  const index = text.indexOf('\n');
  if (index > 0 && text[index - 1] === '\r') return '\r\n';
  if (index === -1) return text.indexOf('\r') === -1 ? '\n' : '\r';
  return '\n';
}
