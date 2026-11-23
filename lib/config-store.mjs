// 配置：一份文档一份 JSON，存在 ~/.dsh/round-loop/ 里。
//
// 文件名是 <sha256(绝对路径) 前 16 位>.json —— 用路径哈希而不是文件名，两个仓库里的同名
// plan.md 不会互相覆盖。文件里记着文档路径与给人看的标题。
//
// 终验命令只从这里读。任务文档里写什么都不算数：文档是 agent 能改的，
// 而 agent 不能把自己那一条命令的执行权限改成 `exit 0`。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from './fsutil.mjs';

export const CONFIG_DEFAULTS = Object.freeze({
  doc: '',
  title: '',
  open: '',
  close: '',
  granularity: '一次做一格',
  gate: '',
  maxRounds: 20,
  settleSeconds: 60,
  maxRoundMinutes: 360,
  intervalMs: 1500,
  writeFailMs: 60_000,
  gateTimeoutMs: 600_000,
  preset: '',
  provider: '',
  model: '',
  effort: '',
  workspace: '',
  permission: '',
});

const NUMBER_FIELDS = new Set([
  'maxRounds',
  'settleSeconds',
  'maxRoundMinutes',
  'intervalMs',
  'writeFailMs',
  'gateTimeoutMs',
]);

export function roundLoopDir({ home = os.homedir() } = {}) {
  return path.join(home, '.dsh', 'round-loop');
}

export function docId(docPath) {
  return createHash('sha256').update(path.resolve(String(docPath))).digest('hex').slice(0, 16);
}

export function resolveDir(options = {}) {
  return options.dir ? path.resolve(options.dir) : roundLoopDir(options);
}

export function configFileFor(docPath, options = {}) {
  return path.join(resolveDir(options), `${docId(docPath)}.json`);
}

export function normalizeConfig(raw = {}, docPath = '') {
  const config = { ...CONFIG_DEFAULTS };
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (value === undefined) continue;
    if (NUMBER_FIELDS.has(key)) {
      const number = Number(value);
      if (Number.isFinite(number)) config[key] = number;
      continue;
    }
    if (key === 'doc') {
      config.doc = value ? path.resolve(String(value)) : '';
      continue;
    }
    if (typeof value === 'boolean') {
      config[key] = value;
      continue;
    }
    config[key] = value === null ? '' : String(value);
  }
  if (docPath) config.doc = path.resolve(String(docPath));
  return config;
}

/** 读一份文档的配置；没有就返回默认值（exists: false），不写盘。 */
export function readConfig(docPath, options = {}) {
  const file = configFileFor(docPath, options);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, file, config: normalizeConfig({}, docPath) };
    return {
      exists: false,
      file,
      config: normalizeConfig({}, docPath),
      error: `读配置失败：${error.code ?? error.message}`,
    };
  }
  try {
    return { exists: true, file, config: normalizeConfig(JSON.parse(raw), docPath) };
  } catch (error) {
    return {
      exists: true,
      file,
      config: normalizeConfig({}, docPath),
      error: `配置文件不是合法 JSON：${error.message}`,
    };
  }
}

/** 合并写入（只改传进来的键）。配置永远不写进任务文档。 */
export function writeConfig(docPath, patch = {}, options = {}) {
  const current = readConfig(docPath, options);
  const merged = { ...current.config, ...patch, doc: path.resolve(String(docPath)) };
  const config = normalizeConfig(merged, docPath);
  fs.mkdirSync(path.dirname(current.file), { recursive: true });
  writeFileAtomic(current.file, `${JSON.stringify(config, null, 2)}\n`);
  return { created: !current.exists, file: current.file, config };
}

// ---------- 路径归组 ----------
//
// 配置里只有文档的绝对路径，没有「属于哪个工作区」这个字段（设计 2：不加字段、不迁移）。
// 归组因此是一件纯计算：把两条路径都规范化，再做「按目录边界的最长前缀」匹配。
// 归组只影响面板怎么分组；文档属于哪一轮、状态是什么，一个字都不看这里。

/**
 * 规范化成可比较、可显示的路径：解析成绝对路径、分隔符统一成 `/`、去掉尾斜杠。
 * 空值回空串；根目录保留 `/`。不做大小写转换（显示要用原样）。
 * @param {string} value - 任意路径。
 * @returns {string} 规范化后的路径。
 */
export function normalizePath(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  let resolved;
  try {
    resolved = path.resolve(text);
  } catch {
    resolved = text;
  }
  const unified = resolved.replaceAll('\\', '/').replace(/\/+$/, '');
  return unified === '' ? '/' : unified;
}

/**
 * 用于前缀匹配的键：规范化后再按平台折大小写（Windows / macOS 的路径不区分大小写）。
 * @param {string} value - 任意路径。
 * @returns {string} 比较用的键。
 */
export function pathKey(value) {
  const normalized = normalizePath(value);
  if (!normalized) return '';
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function underKey(key, parent) {
  if (!key || !parent) return false;
  if (key === parent) return true;
  return key.startsWith(parent.endsWith('/') ? parent : `${parent}/`);
}

/**
 * child 是不是落在 parent 目录里（含相等）。按目录边界比较：`/a/bc` 不在 `/a/b` 里。
 * @param {string} child - 候选路径。
 * @param {string} parent - 目录路径。
 * @returns {boolean} 是否落在里面。
 */
export function isUnder(child, parent) {
  return underKey(pathKey(child), pathKey(parent));
}

/**
 * child 相对 parent 的路径（`/` 分隔）；不在 parent 里就回空串。
 * @param {string} child - 候选路径。
 * @param {string} parent - 目录路径。
 * @returns {string} 相对路径。
 */
export function relativePath(child, parent) {
  const normalizedChild = normalizePath(child);
  const key = pathKey(child);
  const parentKey = pathKey(parent);
  if (!key || !parentKey) return '';
  if (key === parentKey) return '';
  if (!underKey(key, parentKey)) return '';
  return normalizedChild.slice(parentKey.length + 1);
}

/**
 * 按工作区归组：每份配置归到「规范化后最长前缀」的那个工作区，匹配不到任何工作区的
 * 进 others（面板上的「其它」组）。工作区列表原样保留 id/title/path，只补 entries。
 * @param {Array<{file: string, config: object, id: string}>} entries - listConfigs 的结果。
 * @param {Array<{id?: string, title?: string, path?: string}>} workspaces - 宿主登记的工作区。
 * @returns {{groups: Array<object>, others: Array<object>}} 分组结果。
 */
export function groupConfigs(entries = [], workspaces = []) {
  const buckets = [];
  for (const workspace of workspaces ?? []) {
    const key = pathKey(workspace?.path);
    if (!key) continue;
    buckets.push({ workspace, key, entries: [] });
  }
  const others = [];
  for (const entry of entries ?? []) {
    const key = pathKey(entry?.config?.doc);
    let best = null;
    for (const bucket of buckets) {
      if (!underKey(key, bucket.key)) continue;
      if (best === null || bucket.key.length > best.key.length) best = bucket;
    }
    if (best === null) {
      others.push(entry);
      continue;
    }
    best.entries.push(entry);
  }
  const groups = buckets
    .filter((bucket) => bucket.entries.length > 0)
    .map((bucket) => ({
      id: String(bucket.workspace?.id ?? ''),
      title: String(bucket.workspace?.title ?? ''),
      path: normalizePath(bucket.workspace?.path),
      entries: bucket.entries,
    }));
  return { groups, others };
}

/** ticker 的「要看哪些文档」：目录里每个有效配置算一条。 */
export function listConfigs(options = {}) {
  const dir = resolveDir(options);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = [];
  for (const name of names) {
    if (!/^[0-9a-f]{16}\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const config = normalizeConfig(parsed, parsed?.doc ?? '');
    if (!config.doc) continue;
    entries.push({ file, config, id: name.slice(0, 16) });
  }
  return entries;
}
