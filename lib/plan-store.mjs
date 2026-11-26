// 计划存储：一个工作区只有一个插件目录 <工作区>/round-loop/，里面只有一份计划。
//
// 三样东西，名字都固定：
//   plan.md            当前这份计划。插件只读它、只改它；工作区别处不再产生插件产物。
//   archive/           每次替换前的旧 plan.md，名字是 <时间戳>-plan.md，由人自己清。
//   plan.json          这份计划从哪来（source）与什么时候格式化（formattedAt）。
//
// 四条硬规矩（改动这里之前先看）：
//   ① 只认 plan.md 一份。它不在就报「没有计划」，不去别处找替代文档。
//   ② 覆盖前先把旧的一份改名进 archive/。改名成功才写新的；改名失败就什么都不写，
//      plan.md 一个字节都不动。
//   ③ 新内容写完回读一遍再跑一次格式校验。不过就按「读不了」返回，并给出最近一份备份的路径。
//   ④ 源文档不归这里管：这里只写 <工作区>/round-loop/ 里的东西。

import fs from 'node:fs';
import path from 'node:path';

import { parseDocument } from './core/doc.mjs';
import { checkDocument } from './core/check.mjs';
import { writeFileAtomic } from './fsutil.mjs';

export const STORE_DIR = 'round-loop';
export const PLAN_FILE = 'plan.md';
// 替换计划会把它挪进 archive/，等于把这一轮停掉：这几态先停再换。
const BUSY_STATES = new Set(['running', 'worked', 'closing']);
export const ARCHIVE_DIR = 'archive';
export const META_FILE = 'plan.json';

/** 备份文件名里的时间戳：ISO 去掉冒号和点，Windows 也能用，精确到毫秒。 */
function stampOf(iso) {
  return String(iso).replace(/[:.]/g, '-');
}

/** 认不认一个名字是插件自己的备份（撞上别的文件不碰）。 */
function isBackupName(name) {
  return /^\d{4}-\d{2}-\d{2}T[\d-]+Z(?:-\d+)?-plan\.md$/.test(name);
}

function errorCode(error) {
  return error?.code ?? error?.message ?? String(error);
}

/** 两个路径是不是同一个文件（Windows 大小写不敏感；只用来认「源就是计划本身」）。 */
function samePath(left, right) {
  const key = (value) => path.resolve(String(value ?? '')).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  return key(left) === key(right);
}

function statIfExists(filePath) {
  try {
    return fs.statSync(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

function readTextIfExists(filePath) {
  try {
    return { ok: true, text: fs.readFileSync(filePath, 'utf8') };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * 一个工作区的插件目录与三样东西的绝对路径。
 * @param {string} root - 工作区根目录。
 * @returns {{workspace: string, dir: string, plan: string, archive: string, meta: string}}
 */
export function planPaths(root) {
  const workspace = path.resolve(String(root ?? '').trim() || '.');
  const dir = path.join(workspace, STORE_DIR);
  return {
    workspace,
    dir,
    plan: path.join(dir, PLAN_FILE),
    archive: path.join(dir, ARCHIVE_DIR),
    meta: path.join(dir, META_FILE),
  };
}

/**
 * 一份文档对应的会话工作区：计划在 <工作区>/round-loop/plan.md 里时回工作区根，
 * 别的文档回它自己的目录。新会话不能开在插件的 round-loop/ 子目录里。
 * @param {string} docPath - 任务文档路径。
 * @returns {string} 工作区根目录（绝对路径）。
 */
export function workspaceRootOf(docPath) {
  const resolved = path.resolve(String(docPath ?? '').trim() || '.');
  const parent = path.dirname(resolved);
  if (path.basename(resolved) === PLAN_FILE && path.basename(parent) === STORE_DIR) {
    return path.dirname(parent);
  }
  return parent;
}

/** 读 plan.json；缺失或坏 JSON 都回空值，不抛。 */
export function readMeta(dirPath) {
  const file = path.join(String(dirPath ?? ''), META_FILE);
  const read = readTextIfExists(file);
  if (!read.ok) {
    const missing = read.error?.code === 'ENOENT' || read.error?.code === 'ENOTDIR';
    return { file, exists: false, source: '', formattedAt: '', error: missing ? '' : `读不到：${errorCode(read.error)}` };
  }
  try {
    const parsed = JSON.parse(read.text);
    return {
      file,
      exists: true,
      source: String(parsed?.source ?? ''),
      formattedAt: String(parsed?.formattedAt ?? ''),
      error: '',
    };
  } catch (error) {
    return { file, exists: true, source: '', formattedAt: '', error: `不是合法 JSON：${error.message}` };
  }
}

function writeMeta(dirPath, { source, formattedAt }) {
  const file = path.join(String(dirPath ?? ''), META_FILE);
  const payload = { source: String(source ?? ''), formattedAt: String(formattedAt ?? '') };
  writeFileAtomic(file, `${JSON.stringify(payload, null, 2)}\n`);
  return file;
}

/** 最近一份备份（按 mtime，撞名时按名字倒序）；没有就回空串。 */
export function latestBackup(archiveDir) {
  let names;
  try {
    names = fs.readdirSync(archiveDir);
  } catch {
    return '';
  }
  let best = null;
  for (const name of names) {
    if (!isBackupName(name)) continue;
    const full = path.join(archiveDir, name);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (best === null || stat.mtimeMs > best.mtimeMs || (stat.mtimeMs === best.mtimeMs && name > best.name)) {
      best = { name, mtimeMs: stat.mtimeMs };
    }
  }
  return best ? path.join(archiveDir, best.name) : '';
}

function unreadableText(paths, check, backup) {
  const first = check?.problems?.[0]?.message ?? '格式校验没过';
  const lines = [`这份计划读不了：${paths.plan}（退出码 ${check?.exitCode ?? 1}）：${first}`];
  lines.push(backup ? `最近一份备份：${backup}（要回滚就把它改回 ${PLAN_FILE}）` : '还没有备份可回滚。');
  return lines.join('\n');
}

/**
 * 读当前计划。
 * ok 为 true 才表示「有一份通过格式校验的计划」。plan.json 缺失不影响它，只是不显示来源。
 * @param {string} root - 工作区根目录。
 * @returns {object} 计划状态；失败时带 reason / message，不抛。
 */
export function readPlan(root) {
  const paths = planPaths(root);
  const meta = readMeta(paths.dir);
  const read = readTextIfExists(paths.plan);
  const base = {
    ...paths,
    source: meta.source,
    formattedAt: meta.formattedAt,
    metaError: meta.error,
    backup: latestBackup(paths.archive),
  };

  if (!read.ok) {
    if (read.error?.code === 'ENOENT') {
      return { ...base, ok: false, exists: false, reason: 'missing', message: `没有计划：${paths.plan} 还不存在。` };
    }
    return {
      ...base,
      ok: false,
      exists: true,
      reason: 'read-failed',
      error: errorCode(read.error),
      message: `读不到 ${paths.plan}（${errorCode(read.error)}）。`,
    };
  }

  const doc = parseDocument(read.text);
  const check = checkDocument(doc);
  if (!check.ok) {
    return {
      ...base,
      ok: false,
      exists: true,
      reason: 'unreadable',
      content: read.text,
      doc,
      check,
      message: unreadableText(paths, check, base.backup),
    };
  }
  return { ...base, ok: true, exists: true, content: read.text, doc, check };
}

function backupPathFor(archiveDir, iso) {
  const stamp = stampOf(iso);
  let candidate = path.join(archiveDir, `${stamp}-plan.md`);
  for (let index = 2; fs.existsSync(candidate); index += 1) {
    candidate = path.join(archiveDir, `${stamp}-${index}-plan.md`);
  }
  return candidate;
}

function isoNow(now) {
  const value = typeof now === 'function' ? now() : now;
  if (value instanceof Date) return value.toISOString();
  if (value === undefined || value === null) return new Date().toISOString();
  return new Date(value).toISOString();
}

/**
 * 写计划：旧的先改名归档 → 原子写新的 plan.md → 写 plan.json → 回读自检。
 * 任何一步失败都不会留下半份 plan.md：要么是新的，要么旧的原样还在（或完整躺在 archive/）。
 * @param {string} root - 工作区根目录。
 * @param {string} content - 新的 plan.md 内容。
 * @param {{source?: string, now?: (() => Date|number)|Date|number}} options
 * @returns {object} { ok, written, archived, backup, check, reason, message, ... }
 */
export function writePlan(root, content, options = {}) {
  const paths = planPaths(root);
  const text = String(content ?? '');
  const formattedAt = isoNow(options.now);
  const source = String(options.source ?? '');
  const before = latestBackup(paths.archive);
  const base = { ...paths, written: false, archived: '', backup: before, source, formattedAt };

  let existing;
  try {
    existing = statIfExists(paths.plan);
  } catch (error) {
    return { ...base, ok: false, reason: 'stat-failed', error: errorCode(error), message: `查不了 ${paths.plan}（${errorCode(error)}）；什么都没写。` };
  }
  if (existing && !existing.isFile()) {
    return {
      ...base,
      ok: false,
      reason: 'plan-not-file',
      message: `${paths.plan} 不是普通文件（是个目录或别的东西）；什么都没写，也不去动它。`,
    };
  }

  try {
    fs.mkdirSync(paths.dir, { recursive: true });
  } catch (error) {
    return { ...base, ok: false, reason: 'mkdir-failed', error: errorCode(error), message: `建不了计划目录 ${paths.dir}（${errorCode(error)}）；什么都没写。` };
  }
  // archive/ 与计划一起建出来（不预建空目录）；建不出来也不拦第一份计划。
  try {
    fs.mkdirSync(paths.archive, { recursive: true });
  } catch {
    // 归档目录建不出来时只有「要归档旧的」那一步会失败，第一份计划照样写。
  }

  // ① 旧的先改名进 archive/：改名成功之前不碰新内容。
  let archived = '';
  if (existing) {
    try {
      fs.mkdirSync(paths.archive, { recursive: true });
      if (!fs.statSync(paths.archive).isDirectory()) throw Object.assign(new Error('archive 不是目录'), { code: 'ENOTDIR' });
      archived = backupPathFor(paths.archive, formattedAt);
      fs.renameSync(paths.plan, archived);
    } catch (error) {
      return {
        ...base,
        ok: false,
        reason: 'archive-failed',
        error: errorCode(error),
        backup: latestBackup(paths.archive),
        message: `没写：旧 ${PLAN_FILE} 归档失败（${errorCode(error)}）。${paths.plan} 一个字节都没动。`,
      };
    }
  }

  // ② 原子写新的：临时文件 + rename，中途失败不会留下半份。
  try {
    writeFileAtomic(paths.plan, text);
  } catch (error) {
    return {
      ...base,
      ok: false,
      written: false,
      archived,
      reason: 'write-failed',
      error: errorCode(error),
      backup: archived || latestBackup(paths.archive),
      message: `写不进 ${paths.plan}（${errorCode(error)}）。${archived ? `旧计划完整地躺在 ${archived}。` : ''}`,
    };
  }

  // ③ 来源与时间：独立 sidecar，不占 plan.md 的字节。
  let metaError = '';
  try {
    writeMeta(paths.dir, { source, formattedAt });
  } catch (error) {
    metaError = errorCode(error);
  }

  // ④ 回读自检：以磁盘上的文件为准，不看刚拼出来的字符串。
  let verified;
  try {
    const reread = fs.readFileSync(paths.plan, 'utf8');
    const doc = parseDocument(reread);
    verified = { doc, check: checkDocument(doc) };
  } catch (error) {
    return {
      ...base,
      ok: false,
      written: true,
      archived,
      metaError,
      reason: 'unreadable',
      error: errorCode(error),
      backup: archived || latestBackup(paths.archive),
      message: `这份计划读不了：写进去了但读不回来（${errorCode(error)}）。最近一份备份：${archived || '（没有）'}。`,
    };
  }

  if (!verified.check.ok) {
    return {
      ...base,
      ok: false,
      written: true,
      archived,
      metaError,
      reason: 'unreadable',
      backup: archived || latestBackup(paths.archive),
      doc: verified.doc,
      check: verified.check,
      message: unreadableText(paths, verified.check, archived || latestBackup(paths.archive)),
    };
  }

  return {
    ...base,
    ok: true,
    written: true,
    archived,
    backup: archived,
    metaError,
    doc: verified.doc,
    check: verified.check,
  };
}

/**
 * 把一份文档放进计划位：<工作区>/round-loop/plan.md。
 *
 * 源文件本身就是计划位的那份：只校验，一个字节都不写（alreadyLoaded）。
 * 别处来的：先按计划格式只读校验，通过才整段写进去；旧 plan.md 先归档。
 * @param {string} root - 工作区根目录。
 * @param {string} source - 要加载的文档（绝对路径）。
 * @returns {object} { ok, target, source, alreadyLoaded, written, archived, backup, check, reason, message }
 */
export function loadPlan(root, source) {
  const paths = planPaths(root);
  const raw = String(source ?? '').trim();
  const base = { target: paths.plan, source: raw };
  if (!raw) {
    return { ...base, ok: false, reason: 'missing-source', message: '没给要加载的文档路径。' };
  }
  const src = path.resolve(raw);
  let text;
  try {
    text = fs.readFileSync(src, 'utf8');
  } catch (error) {
    return {
      ...base,
      ok: false,
      reason: 'read-failed',
      error: errorCode(error),
      message: `读不到 ${src}（${errorCode(error)}）。`,
    };
  }
  const doc = parseDocument(text);
  const check = checkDocument(doc);
  if (!check.ok) {
    return {
      ...base,
      ok: false,
      reason: 'invalid',
      exitCode: check.exitCode,
      check,
      message: unreadableText({ plan: src }, check, latestBackup(paths.archive)),
    };
  }
  if (samePath(src, paths.plan)) {
    return {
      ...base,
      ok: true,
      alreadyLoaded: true,
      written: false,
      archived: '',
      backup: latestBackup(paths.archive),
      check,
      message: `${paths.plan} 就是这份计划本身，已经加载。`,
    };
  }
  // 现在这一份正在跑：换计划等于把它挪进 archive/，先停再来。
  let current = null;
  try {
    current = readPlan(root);
  } catch {
    current = null;
  }
  const currentState = current?.doc?.block?.found ? String(current.doc.block.state) : '';
  if (BUSY_STATES.has(currentState)) {
    return {
      ...base,
      ok: false,
      refused: true,
      reason: 'plan-busy',
      state: currentState,
      backup: current.backup,
      message:
        `没加载：${paths.plan} 正在跑（状态 ${currentState}）。换计划会把它挪进 archive/；先 stop、等它停下来再换。` +
        '源文件与计划都没动。',
    };
  }
  const written = writePlan(root, text, { source: src });
  if (!written.ok) {
    return { ...base, ...written, ok: false, alreadyLoaded: false };
  }
  // writePlan 的返回值里没有 target（它叫 plan）：这里统一成面板认的那一个名字。
  return { ...base, ...written, ok: true, target: paths.plan, alreadyLoaded: false, written: true };
}
