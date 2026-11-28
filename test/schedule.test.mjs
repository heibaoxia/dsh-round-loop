// 1.2 验收：工作时间表的边界、三类日、全天、坏配置与下一个边界。
//
// 判定全是纯函数：窗口起点含、终点不含；调休周六仍按周末；坏配置按窗口外。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyDay,
  dateKeyOf,
  formatScheduleView,
  parseSchedule,
  windowAt,
} from '../lib/core/schedule.mjs';

const TABLE = {
  enabled: true,
  workday: ['12:00-13:50', '18:00-23:30'],
  weekend: [],
  holiday: ['00:00-24:00'],
  holidayDates: ['2026-12-23'],
};

const at = (iso, schedule = TABLE) => windowAt(schedule, new Date(iso));

test('窗口起点算在内、终点算在外', () => {
  assert.equal(at('2026-12-02T12:00:00').open, true, '12:00:00 在窗口内');
  assert.equal(at('2026-12-02T13:49:59').open, true, '13:49:59 在窗口内');
  assert.equal(at('2026-12-02T13:50:00').open, false, '13:50:00 已经在窗口外');
  assert.equal(at('2026-12-02T11:59:59').open, false, '12:00 之前不在窗口内');
});

test('两个窗口之间：窗口外，下一个边界是第二个窗口的开始', () => {
  const view = at('2026-12-02T15:00:00');
  assert.equal(view.open, false);
  assert.equal(view.dayType, 'workday');
  assert.equal(view.nextBoundary.kind, 'open');
  assert.equal(view.nextBoundary.label, '18:00');
});

test('窗口内：下一个边界是窗口结束', () => {
  const view = at('2026-12-02T12:30:00');
  assert.equal(view.open, true);
  assert.deepEqual(view.current, { start: '12:00', end: '13:50', allDay: false });
  assert.equal(view.nextBoundary.kind, 'close');
  assert.equal(view.nextBoundary.label, '13:50');
});

test('空数组 = 这一类日整天不在窗口内；往后扫到有窗口的那天', () => {
  const view = at('2026-12-05T10:00:00'); // 周六，weekend 是空数组
  assert.equal(view.open, false);
  assert.equal(view.dayType, 'weekend');
  assert.equal(view.nextBoundary.kind, 'open');
  assert.equal(view.nextBoundary.label, '12:00', '周一的第一个窗口');
  assert.match(view.nextBoundary.at, /^2026-12-07T12:00:00$/);
});

test('00:00-24:00 = 全天：任何时刻都在窗口内', () => {
  for (const time of ['00:00:00', '09:30:00', '23:59:59']) {
    const view = at(`2026-12-23T${time}`);
    assert.equal(view.open, true, time);
    assert.equal(view.allDay, true, time);
    assert.equal(view.dayType, 'holiday', time);
    assert.equal(view.nextBoundary, null, '全天窗口不显示 24:00 的边界');
  }
});

test('归类顺序：节假日表 → 周末 → 工作日', () => {
  assert.equal(classifyDay(TABLE, new Date('2026-12-02T10:00:00')), 'workday', '普通周三');
  assert.equal(classifyDay(TABLE, new Date('2026-12-05T10:00:00')), 'weekend', '普通周六');
  assert.equal(classifyDay(TABLE, new Date('2026-12-23T10:00:00')), 'holiday', '节假日表里的周三');
  // 调休上班的周六：表里没有第四类，仍然算周末。
  assert.equal(classifyDay(TABLE, new Date('2026-12-05T10:00:00')), 'weekend', '调休的周六仍算周末');
  assert.equal(classifyDay({ ...TABLE, holidayDates: ['2026-12-05'] }, new Date('2026-12-05T10:00:00')), 'holiday', '被写进节假日表的周六改算节假日');
});

test('本地日期键不是 UTC：东八区晚上不偏到前一天', () => {
  assert.equal(dateKeyOf(new Date(2026, 11, 2, 23, 30)), '2026-12-02');
  assert.equal(dateKeyOf(new Date(2026, 0, 1, 0, 10)), '2026-01-01');
});

test('坏窗口、坏日期、非对象都回 errors，并说清第几行', () => {
  const badWindow = parseSchedule({ workday: ['12:00-13:50', '12:00-25:00'] });
  assert.equal(badWindow.ok, false);
  assert.equal(badWindow.schedule, null);
  assert.equal(badWindow.errors.length, 1);
  assert.equal(badWindow.errors[0].line, 2, '第二行');
  assert.match(badWindow.errors[0].message, /工作日第 2 行/);
  assert.match(badWindow.errors[0].message, /HH:MM/);

  const badDate = parseSchedule({ holidayDates: ['2027-01-01', '2027-02-30'] });
  assert.equal(badDate.ok, false);
  assert.equal(badDate.errors[0].line, 2);
  assert.match(badDate.errors[0].message, /节假日日期第 2 行/);

  for (const raw of [null, undefined, 'not-an-object', 42, ['12:00-13:50']]) {
    const result = parseSchedule(raw);
    assert.equal(result.ok, false, String(raw));
    assert.match(result.errors[0].message, /要是一个对象/);
  }
});

test('跨夜被拒绝，并告诉人拆成两条', () => {
  const result = parseSchedule({ workday: ['22:00-06:00'] });
  assert.equal(result.ok, false);
  assert.match(result.errors[0].message, /跨夜请拆成两条/);
  assert.match(result.errors[0].message, /22:00-24:00/);
});

test('正常表解析成规范化窗口：一位数小时补零、去掉空行', () => {
  const result = parseSchedule({ enabled: true, workday: [' 9:00-12:00 ', '', '18:00-23:30'], holidayDates: ['2026-12-23'] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.schedule.workday, ['09:00-12:00', '18:00-23:30']);
  assert.deepEqual(result.schedule.weekend, []);
  assert.deepEqual(result.schedule.holidayDates, ['2026-12-23']);
});

test('没有表或开关关掉：不限制，任何时刻可开', () => {
  for (const raw of [null, undefined, { enabled: false, workday: ['12:00-13:50'] }]) {
    const view = windowAt(raw, new Date('2026-12-02T15:00:00'));
    assert.equal(view.configured, false, String(raw));
    assert.equal(view.open, true, String(raw));
    assert.equal(view.error, '');
  }
});

test('schedule 不是对象：也算写坏了，按窗口外（不是「不限制」）', () => {
  for (const raw of ['12:00-13:50', 42, ['12:00-13:50'], true]) {
    const view = windowAt(raw, new Date('2026-12-02T15:00:00'));
    assert.equal(view.configured, true, String(raw));
    assert.equal(view.open, false, String(raw));
    assert.match(view.error, /要是一个对象/, String(raw));
  }
});

test('表写坏了：按窗口外处理，原因可读', () => {
  const view = at('2026-12-02T15:00:00', { workday: ['12:00-abc'] });
  assert.equal(view.configured, true);
  assert.equal(view.open, false, '坏配置 MUST NOT 按随时可开兜底');
  assert.match(view.error, /工作时间表有错/);
  assert.match(view.error, /工作日第 1 行/);
});

test('nextBoundary 往后最多扫 7 天；一周里一个窗口都没有就回 null', () => {
  // 周日 23:00：周五是最后一个工作日，往后 7 天仍然只有工作日窗口 —— 能扫到下周一。
  const view = at('2026-12-06T23:00:00');
  assert.equal(view.open, false);
  assert.equal(view.nextBoundary.label, '12:00');
  assert.match(view.nextBoundary.at, /^2026-12-07T12:00:00$/);

  const noWindow = windowAt({ enabled: true }, new Date('2026-12-06T23:00:00'));
  assert.equal(noWindow.configured, true);
  assert.equal(noWindow.open, false);
  assert.equal(noWindow.nextBoundary, null);
});

test('摘要一句话：开 / 关、今天哪类、下一个边界', () => {
  assert.match(formatScheduleView(windowAt(null)), /没设，随时可开/);
  assert.match(formatScheduleView(at('2026-12-02T15:00:00')), /今天工作日，窗口外，下一个窗口 18:00/);
  assert.match(formatScheduleView(at('2026-12-02T12:30:00')), /今天工作日，在窗口内，13:50 关/);
  assert.match(formatScheduleView(at('2026-12-23T12:30:00')), /今天节假日，全天/);
  assert.match(formatScheduleView(at('2026-12-02T15:00:00', { workday: ['12:00-abc'] })), /配置有错/);
});
