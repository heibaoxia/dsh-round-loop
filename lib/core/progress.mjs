// 进度：两个累计量决定「这一轮到底有没有推进」。
//
//   completedTotal = 已归档条目数 + 活跃清单已勾条目数
//   planTotal      = 已归档条目数 + 活跃清单全部条目数
//
// 清单哈希只做指纹与并发保护，不单独当完成证明。纯函数，不碰文件系统。

import { parseProgressBaseline, formatProgressBaseline } from './state-block.mjs';

export { parseProgressBaseline, formatProgressBaseline };

/** 从解析好的文档算两个累计量。v1 没有归档区时按 0 条算。 */
export function progressOf(doc) {
  const archivedTotal = Array.isArray(doc?.archive?.items) ? doc.archive.items.length : 0;
  const activeTotal = Number(doc?.counts?.total ?? 0);
  const activeDone = Number(doc?.counts?.done ?? 0);
  return {
    archivedTotal,
    activeTotal,
    activeDone,
    remaining: activeTotal - activeDone,
    completedTotal: archivedTotal + activeDone,
    planTotal: archivedTotal + activeTotal,
  };
}

/**
 * 拿本轮基线判「有没有进展」。
 * 基线缺失（v1 文档、或人手工改过状态）时返回 known:false，由调用方退回按清单哈希判。
 *
 * @returns {{known: boolean, ok: boolean, reason: 'false-done'|'progress-regression'|null,
 *            detail: string, completedTotal: number, planTotal: number}}
 */
export function judgeProgress(progress, baseline, { hashUnchanged = false } = {}) {
  const completedTotal = Number(progress?.completedTotal ?? 0);
  const planTotal = Number(progress?.planTotal ?? 0);
  const base = baseline ?? null;

  if (!base) {
    return {
      known: false,
      ok: !hashUnchanged,
      reason: hashUnchanged ? 'false-done' : null,
      detail: hashUnchanged ? '清单哈希没动，也没有进度基线可对照' : '没有进度基线（v1 文档），按清单哈希判',
      completedTotal,
      planTotal,
    };
  }

  if (completedTotal < base.completed || planTotal < base.plan) {
    return {
      known: true,
      ok: false,
      reason: 'progress-regression',
      detail: `累计完成 ${base.completed} → ${completedTotal}，计划 ${base.plan} → ${planTotal}：有项被删或回退`,
      completedTotal,
      planTotal,
    };
  }
  if (completedTotal > base.completed) {
    return {
      known: true,
      ok: true,
      reason: null,
      detail: `完成项 ${base.completed} → ${completedTotal}`,
      completedTotal,
      planTotal,
    };
  }
  if (planTotal > base.plan) {
    return {
      known: true,
      ok: true,
      reason: null,
      detail: `计划项 ${base.plan} → ${planTotal}（新增了未勾细化项）`,
      completedTotal,
      planTotal,
    };
  }
  return {
    known: true,
    ok: false,
    reason: 'false-done',
    detail: `累计完成与计划项都没增加（${completedTotal}/${planTotal}）：只改正文或只改条目文字不算推进`,
    completedTotal,
    planTotal,
  };
}

function multiset(items, keyOf) {
  const map = new Map();
  for (const item of items ?? []) {
    const key = keyOf(item);
    if (key === undefined || key === null || key === '') continue;
    const entry = map.get(key);
    if (entry) entry.count += 1;
    else map.set(key, { count: 1, numbers: [item.number ?? item.lineNumber ?? null] });
  }
  return map;
}

function missingEntries(prevMap, nextMap) {
  const missing = [];
  for (const [text, entry] of prevMap) {
    const available = nextMap.get(text)?.count ?? 0;
    if (available < entry.count) {
      missing.push({ text, missing: entry.count - available, numbers: entry.numbers.filter((n) => n !== null) });
    }
  }
  return missing;
}

function extraEntries(prevMap, nextMap) {
  const extra = [];
  for (const [text, entry] of nextMap) {
    const allowed = prevMap.get(text)?.count ?? 0;
    if (entry.count > allowed) {
      extra.push({ text, missing: entry.count - allowed, numbers: entry.numbers.filter((n) => n !== null) });
    }
  }
  return extra;
}

function describe(missing) {
  return missing
    .map((entry) => `「${entry.text}」${entry.missing > 1 ? `少了 ${entry.missing} 条` : ''}`)
    .join('、');
}

/**
 * 单调约束（check --prev 的判据）。把活跃清单与归档区当成一个条目多重集：
 *   ① completedTotal / planTotal 只增不减；
 *   ② 旧未勾项必须仍以相同文本留在活跃清单；
 *   ③ 旧已勾项可以留在活跃清单，或以去掉勾选框后的相同文本进入归档区；
 *   ④ 旧归档项必须原样保留；
 *   ⑤ 新出现的活跃条目必须是未勾项。
 *
 * @returns {{problems: {code: string, exitCode: number, message: string}[], exitCode: number}}
 */
export function checkProgress(prevDoc, nextDoc, { allowRemove = false } = {}) {
  const problems = [];
  const prev = progressOf(prevDoc);
  const next = progressOf(nextDoc);
  const prevItems = prevDoc?.checklist?.items ?? [];
  const nextItems = nextDoc?.checklist?.items ?? [];
  const prevArchive = prevDoc?.archive?.items ?? [];
  const nextArchive = nextDoc?.archive?.items ?? [];

  if (!allowRemove && (next.completedTotal < prev.completedTotal || next.planTotal < prev.planTotal)) {
    problems.push({
      code: 'PROGRESS_REGRESSION',
      exitCode: 2,
      message:
        `累计完成从 ${prev.completedTotal} 回退到 ${next.completedTotal}，计划从 ${prev.planTotal} 回退到 ${next.planTotal}` +
        '（删项只能由人用 --allow-remove 显式放行）',
    });
  }

  const prevOpen = prevItems.filter((item) => !item.checked);
  const missingOpen = missingEntries(multiset(prevOpen, (item) => item.text.trim()), multiset(nextItems, (item) => item.text.trim()));
  if (missingOpen.length > 0 && !allowRemove) {
    problems.push({
      code: 'OPEN_ITEM_DISAPPEARED',
      exitCode: 2,
      message: `有 ${missingOpen.reduce((sum, entry) => sum + entry.missing, 0)} 个未勾项整条消失：${describe(missingOpen)}`,
    });
  }

  const prevChecked = prevItems.filter((item) => item.checked);
  const nextChecked = nextItems.filter((item) => item.checked);
  const nextArchiveMap = multiset(nextArchive, (item) => String(item.body ?? item.text ?? '').trim());
  const nextActiveCheckedMap = multiset(nextChecked, (item) => item.text.trim());
  const lostChecked = [];
  for (const [text, entry] of multiset(prevChecked, (item) => item.text.trim())) {
    const available = (nextActiveCheckedMap.get(text)?.count ?? 0) + (nextArchiveMap.get(text)?.count ?? 0);
    if (available < entry.count) lostChecked.push({ text, missing: entry.count - available, numbers: entry.numbers });
  }
  if (lostChecked.length > 0 && !allowRemove) {
    problems.push({
      code: 'CHECKED_ITEM_LOST',
      exitCode: 2,
      message: `有已勾项既不在活跃清单、也不在归档区：${describe(lostChecked)}`,
    });
  }

  const missingArchive = missingEntries(
    multiset(prevArchive, (item) => String(item.body ?? item.text ?? '').trim()),
    nextArchiveMap,
  );
  if (missingArchive.length > 0 && !allowRemove) {
    problems.push({
      code: 'ARCHIVE_ITEM_REPLACED',
      exitCode: 2,
      message: `归档内容发生未授权替换或删除：${describe(missingArchive)}`,
    });
  }

  // 新出现的活跃条目必须是未勾项：条目文本上一版根本不存在、这一版却已勾上，才算违规。
  // 把一条原有的未勾项勾上（正常推进）不在其中。
  const prevActiveMap = multiset(prevItems, (item) => item.text.trim());
  const extraChecked = extraEntries(prevActiveMap, nextActiveCheckedMap);
  if (extraChecked.length > 0) {
    problems.push({
      code: 'NEW_CHECKED_ITEM',
      exitCode: 2,
      message: `新增的活跃条目必须从未勾状态开始：${describe(extraChecked)} 在上一版里不是已勾项`,
    });
  }

  return { problems, exitCode: problems.length > 0 ? 2 : 0 };
}
