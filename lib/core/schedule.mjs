// 工作时间表：三类日 + 同一天的窗口。纯函数，runner、路由与工具都调这一份。
//
// 一张表存在全局设置 settings.json 里，所有计划共用；任务文档一个字节也不碰：
//   { enabled, workday: ['12:00-13:50'], weekend: [], holiday: ['00:00-24:00'],
//     holidayDates: ['2027-01-01'] }
//
// 规则（openspec/specs/work-schedule）：
//   · 归类顺序：节假日日期 → 周六日 → 工作日；调休上班的周六仍算周末（不设第四类）。
//   · 窗口只支持同一天，起点算在窗口内、终点算在窗口外；24:00 表示当天结束；跨夜要拆两条。
//   · 坏配置按「窗口外」处理：宁可少跑，也不在峰时偷偷跑。
//   · 没有表或 enabled: false 才算「不限制」，行为与没有这个能力时一样。

export const DAY_TYPES = Object.freeze(['workday', 'weekend', 'holiday']);

export const DAY_TYPE_TEXT = Object.freeze({ workday: '工作日', weekend: '周末', holiday: '节假日' });

const MINUTES_PER_DAY = 24 * 60;
// nextBoundary 往后找窗口的天数上限：一周里总有工作日，扫不到就是真的没有窗口。
const MAX_SCAN_DAYS = 7;

function pad(value) {
  return String(value).padStart(2, '0');
}

/** 本地日期键 YYYY-MM-DD。不用 toISOString：那是 UTC，东八区的晚上会偏到前一天。 */
export function dateKeyOf(date = new Date()) {
  const when = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(when.getTime())) return '';
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (minute > 59 || hour > 24) return null;
  if (hour === 24 && minute !== 0) return null;
  return hour * 60 + minute;
}

function clockText(minutes) {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** 一行窗口：HH:MM-HH:MM。跨夜直接拒绝，让人拆成两条。 */
function parseWindow(text) {
  const raw = String(text ?? '').trim();
  const parts = raw.split('-');
  if (parts.length !== 2) return { error: `窗口要写成 HH:MM-HH:MM，收到「${raw}」` };
  const start = parseClock(parts[0]);
  const end = parseClock(parts[1]);
  if (start === null || end === null) {
    return { error: `窗口里的时刻要写成 HH:MM（0:00–24:00），收到「${raw}」` };
  }
  if (end <= start) {
    return {
      error:
        `结束时刻要晚于开始时刻（收到「${raw}」）。跨夜请拆成两条，例如 22:00-24:00 与 00:00-06:00`,
    };
  }
  return { start, end, text: `${clockText(start)}-${clockText(end)}` };
}

/** 一个字段可以是一行一个的数组，也可以是多行文本（面板直接给原文）。 */
function toLines(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map((entry) => String(entry ?? ''));
  if (typeof value === 'string') return value.split(/\r\n|\n|\r/);
  return null;
}

function parseDateKey(text) {
  const key = String(text ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const when = new Date(year, month - 1, day);
  if (when.getFullYear() !== year || when.getMonth() !== month - 1 || when.getDate() !== day) return null;
  return key;
}

/**
 * 校验并解析一张时间表。
 * @param {object|string} raw - settings.json 里的 schedule（面板也可以直接给多行文本）。
 * @returns {{ok: boolean, schedule: object|null, errors: Array<{field: string, line: number, message: string}>}}
 */
export function parseSchedule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      schedule: null,
      errors: [
        {
          field: '',
          line: 0,
          message: '工作时间表要是一个对象：{ enabled, workday, weekend, holiday, holidayDates }',
        },
      ],
    };
  }
  const errors = [];
  // 只认显式的 false：写了窗口却没写 enabled 时按「开着」处理，免得人填完表什么都没发生。
  const schedule = { enabled: raw.enabled !== false, workday: [], weekend: [], holiday: [], holidayDates: [] };

  for (const field of DAY_TYPES) {
    const lines = toLines(raw[field]);
    if (lines === null) {
      errors.push({ field, line: 0, message: `${DAY_TYPE_TEXT[field]}的窗口要一行一个（数组或多行文本）` });
      continue;
    }
    lines.forEach((line, index) => {
      const text = String(line ?? '').trim();
      if (!text) return; // 空行不算一条窗口，但仍然占一行号
      const parsed = parseWindow(text);
      if (parsed.error) {
        errors.push({ field, line: index + 1, message: `${DAY_TYPE_TEXT[field]}第 ${index + 1} 行：${parsed.error}` });
        return;
      }
      schedule[field].push(parsed.text);
    });
  }

  const dateLines = toLines(raw.holidayDates);
  if (dateLines === null) {
    errors.push({ field: 'holidayDates', line: 0, message: '节假日日期要一行一个（数组或多行文本）' });
  } else {
    dateLines.forEach((line, index) => {
      const text = String(line ?? '').trim();
      if (!text) return;
      const key = parseDateKey(text);
      if (!key) {
        errors.push({
          field: 'holidayDates',
          line: index + 1,
          message: `节假日日期第 ${index + 1} 行：要写成 YYYY-MM-DD 的真实日期，收到「${text}」`,
        });
        return;
      }
      schedule.holidayDates.push(key);
    });
  }

  return { ok: errors.length === 0, schedule: errors.length === 0 ? schedule : null, errors };
}

/** 逐条错误拼成一句话：面板与工具回显都用它。 */
export function formatScheduleErrors(errors = []) {
  const lines = (errors ?? []).map((error) => String(error?.message ?? '').trim()).filter(Boolean);
  return lines.length > 0 ? `工作时间表有错：${lines.join('；')}` : '工作时间表有错';
}

/** 这一天算哪一类：节假日日期 → 周六日 → 工作日。 */
export function classifyDay(schedule, date = new Date()) {
  const when = date instanceof Date ? date : new Date(date);
  const key = dateKeyOf(when);
  if (key && (schedule?.holidayDates ?? []).includes(key)) return 'holiday';
  const weekday = when.getDay();
  return weekday === 0 || weekday === 6 ? 'weekend' : 'workday';
}

function localDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function sameLocalDay(left, right) {
  return dateKeyOf(left) === dateKeyOf(right);
}

/** 时刻 → 边界；24:00 归到当天（Date 会滚到第二天 0 点，显示仍写 24:00）。 */
function boundaryAt(date, minutesOfDay, kind) {
  const hour = Math.floor(minutesOfDay / 60);
  const minute = minutesOfDay % 60;
  const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute, 0, 0);
  const text = minutesOfDay === MINUTES_PER_DAY ? '24:00' : clockText(minutesOfDay);
  const allDayClose = minutesOfDay === MINUTES_PER_DAY;
  let label = text;
  if (!allDayClose) {
    if (!sameLocalDay(at, date)) {
      const days = Math.round((localDay(at) - localDay(date)) / 86_400_000);
      label = days === 1 ? `明天 ${text}` : `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${text}`;
    }
  }
  return { at: `${dateKeyOf(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}:00`, label, kind };
}

function windowsOf(schedule, dayType) {
  const rows = Array.isArray(schedule?.[dayType]) ? schedule[dayType] : [];
  return rows
    .map((text) => parseWindow(text))
    .filter((row) => !row.error)
    .sort((left, right) => left.start - right.start);
}

const UNRESTRICTED = Object.freeze({
  configured: false,
  open: true,
  dayType: null,
  allDay: false,
  current: null,
  nextBoundary: null,
  error: '',
});

/**
 * 某一刻在不在窗口内，以及下一个边界。
 * @param {object|null} schedule - 时间表（settings.json 里那个对象）。
 * @param {Date|number} [now] - 判定用的时刻，默认现在；测试传固定时钟。
 * @returns {{configured: boolean, open: boolean, dayType: string|null, allDay: boolean,
 *            current: object|null, nextBoundary: object|null, error: string}}
 */
export function windowAt(schedule, now = new Date()) {
  if (schedule === undefined || schedule === null) return { ...UNRESTRICTED };
  if (typeof schedule !== 'object' || Array.isArray(schedule)) {
    // 不是对象也是「写坏了」：按窗口外处理，不许按不限制放行。
    return {
      configured: true,
      open: false,
      dayType: null,
      allDay: false,
      current: null,
      nextBoundary: null,
      error: '工作时间表有错：工作时间表要是一个对象：{ enabled, workday, weekend, holiday, holidayDates }',
    };
  }
  if (schedule.enabled === false) return { ...UNRESTRICTED };

  const parsed = parseSchedule(schedule);
  if (!parsed.ok) {
    return {
      configured: true,
      open: false,
      dayType: null,
      allDay: false,
      current: null,
      nextBoundary: null,
      error: formatScheduleErrors(parsed.errors),
    };
  }

  const date = now instanceof Date ? now : new Date(now);
  const minutes = date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
  const dayType = classifyDay(parsed.schedule, date);
  const today = windowsOf(parsed.schedule, dayType);
  const current = today.find((row) => minutes >= row.start && minutes < row.end) ?? null;
  const allDay = Boolean(current && current.start === 0 && current.end === MINUTES_PER_DAY);

  let nextBoundary = null;
  if (current) {
    // 全天窗口不显示一个 24:00 的边界：面板直接写「全天」（设计 D8）。
    if (!allDay) nextBoundary = boundaryAt(date, current.end, 'close');
  } else {
    const later = today.find((row) => row.start > minutes);
    if (later) {
      nextBoundary = boundaryAt(date, later.start, 'open');
    } else {
      for (let offset = 1; offset <= MAX_SCAN_DAYS && !nextBoundary; offset += 1) {
        const day = addDays(date, offset);
        const rows = windowsOf(parsed.schedule, classifyDay(parsed.schedule, day));
        if (rows.length > 0) nextBoundary = boundaryAt(day, rows[0].start, 'open');
      }
    }
  }

  return {
    configured: true,
    open: Boolean(current),
    dayType,
    allDay,
    current: current ? { start: clockText(current.start), end: clockText(current.end), allDay } : null,
    nextBoundary,
    error: '',
  };
}

/** 工具 status / 面板摘要共用的一句话：开没开、今天算哪类、下一个边界。 */
export function formatScheduleView(view) {
  if (!view || typeof view !== 'object') return '工作时间：没设，随时可开';
  if (view.error) return `工作时间：配置有错，按窗口外处理（${view.error}）`;
  if (!view.configured) return '工作时间：没设，随时可开';
  const today = DAY_TYPE_TEXT[view.dayType] ? `今天${DAY_TYPE_TEXT[view.dayType]}` : '今天没归类';
  if (view.open) {
    if (view.allDay) return `工作时间：${today}，全天在窗口内`;
    const tail = view.nextBoundary ? `，${view.nextBoundary.label} 关` : '';
    return `工作时间：${today}，在窗口内${tail}`;
  }
  const next = view.nextBoundary ? `下一个窗口 ${view.nextBoundary.label}` : '没有下一个窗口';
  return `工作时间：${today}，窗口外，${next}`;
}
