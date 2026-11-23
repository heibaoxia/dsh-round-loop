// status：只读。给人和 CI 看「现在在哪一步、剩几项、归档了多少」。

import { progressOf } from './progress.mjs';

export function statusOf(doc) {
  const progress = doc?.progress ?? progressOf(doc);
  return {
    state: doc.block.state,
    round: doc.block.round,
    format: doc.block.format,
    total: doc.counts.total,
    done: doc.counts.done,
    remaining: doc.counts.remaining,
    archivedTotal: progress.archivedTotal,
    completedTotal: progress.completedTotal,
    planTotal: progress.planTotal,
    hash: doc.hash,
    baseline: doc.block.baseline,
    progressBaseline: doc.block.progressBaseline,
    archiveHash: doc.archiveHash ?? null,
  };
}

export function formatStatus(status, { path = '' } = {}) {
  const lines = [
    `state: ${status.state ?? '(没有状态块)'}`,
    `round: ${status.round ?? '-'}`,
    `total: ${status.total}`,
    `done: ${status.done}`,
    `remaining: ${status.remaining}`,
    `archived: ${status.archivedTotal}`,
    `completedTotal: ${status.completedTotal}`,
    `planTotal: ${status.planTotal}`,
    `hash: ${status.hash}`,
    `archiveHash: ${status.archiveHash}`,
  ];
  if (status.progressBaseline) lines.push(`progressBaseline: ${status.progressBaseline}`);
  if (status.baseline && status.baseline !== status.hash) lines.push(`baseline: ${status.baseline}`);
  if (path) lines.push(`path: ${path}`);
  return lines.join('\n');
}
