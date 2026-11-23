// ## 轮次记录：每收一轮、每卡一次，各追加一行。
//
// 这是面板「轮次列表」的唯一来源：不另存一份轮次表，文档里没有的就是没发生过。

import { joinLines } from './lines.mjs';
import { formatStamp } from './stamp.mjs';
import { reasonText } from './reasons.mjs';

const ROUND = /第\s*(\d+)\s*轮/;
const SESSION = /(session-[A-Za-z0-9-]+)/;
const STAMP = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/;

/** 在 ## 轮次记录 末尾追加一行；没有这个小节就返回 null（不硬插）。 */
export function appendRecord(doc, line) {
  const section = doc.sections?.['轮次记录'];
  if (!section?.present) return null;

  const lines = doc.lines;
  let position = section.endIndex;
  while (position - 1 >= section.startIndex && lines[position - 1].text.trim() === '') position -= 1;

  const next = [...lines];
  if (position >= next.length) {
    // 文件末尾没有换行时补一个，否则新行会粘在上一行后面。
    if (next.length > 0 && next[next.length - 1].eol === '') {
      next[next.length - 1] = { ...next[next.length - 1], eol: doc.eol };
    }
    next.push({ text: line, eol: doc.eol });
  } else {
    next.splice(position, 0, { text: line, eol: doc.eol });
  }
  return (doc.bom ? '\ufeff' : '') + joinLines(next);
}

export function roundRecord({ round, done, total, state, session = '', startedAt = null, archived = 0, now = new Date() }) {
  const end = formatStamp(now);
  let when = end;
  let minutes = null;
  if (startedAt) {
    const startDate = new Date(startedAt);
    if (Number.isFinite(startDate.getTime())) {
      // 开始时间与结束时间写在一行：面板的「开始时间 / 耗时」都由这一行读出来。
      when = `${formatStamp(startDate)}–${end.slice(11)}`;
      minutes = Math.max(0, Math.round((now.getTime() - startDate.getTime()) / 60_000));
    }
  }
  const parts = [`- ${when} 第 ${round} 轮`, `清单 ${done}/${total}`];
  if (session) parts.push(`会话 ${session}`);
  if (minutes !== null) parts.push(`用时 ${minutes} 分钟`);
  if (archived > 0) parts.push(`归档 ${archived} 项`);
  if (state) parts.push(`→ ${state}`);
  return parts.join(' · ');
}

export function blockedRecord({ round, reason, detail = '', archived = 0, now = new Date() }) {
  const parts = [`- ${formatStamp(now)} 第 ${round ?? 0} 轮`, `卡住（${reasonText(reason)}）`];
  if (archived > 0) parts.push(`归档 ${archived} 项`);
  if (detail) parts.push(detail);
  return parts.join(' · ');
}

/** 从 ## 轮次记录 读回给人看的轮次列表（最新的一条在最上面）。 */
export function parseRecords(doc) {
  const section = doc.sections?.['轮次记录'];
  if (!section?.present) return [];
  const records = [];
  for (let index = section.startIndex; index < section.endIndex; index += 1) {
    const text = doc.lines[index].text.trim();
    if (!text.startsWith('- ')) continue;
    const body = text.slice(2);
    const round = ROUND.exec(body);
    const session = SESSION.exec(body);
    const stamp = STAMP.exec(body);
    records.push({
      line: index + 1,
      text: body,
      round: round ? Number(round[1]) : null,
      session: session ? session[1] : '',
      at: stamp ? stamp[1] : '',
      minutes: (() => {
        const match = /用时\s*(\d+)\s*分钟/.exec(body);
        return match ? Number(match[1]) : null;
      })(),
    });
  }
  return records.reverse();
}
