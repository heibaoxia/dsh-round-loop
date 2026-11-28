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
import { formatScheduleErrors, parseSchedule, windowAt } from './core/schedule.mjs';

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
  // 外部等待（状态块里的 wait）：最多等多久、多久探一次、单次命令超时。
  // 后两个只在配置文件里，不上主界面（设计 D6）。
  waitTimeoutMinutes: 720,
  waitEverySeconds: 30,
  waitCommandTimeoutMs: 60_000,
  preset: '',
  provider: '',
  model: '',
  effort: '',
  // 会话设置是谁给的：settingsSaved=true 时这四项以计划自己的值为准（空值也算显式选择）；
  // false 时才允许全局默认模板兜底。templateSnapshot 是应用模板那一刻的取值快照。
  settingsSaved: false,
  settingsFrom: 'none',
  templateId: '',
  templateName: '',
  templateSnapshot: null,
  workspace: '',
  permission: '',
});

/** 每轮新会话的四项设置：对话模式、运营商、模型、思考强度。 */
export const SESSION_SETTING_FIELDS = Object.freeze(['preset', 'provider', 'model', 'effort']);

const NUMBER_FIELDS = new Set([
  'maxRounds',
  'settleSeconds',
  'maxRoundMinutes',
  'intervalMs',
  'writeFailMs',
  'gateTimeoutMs',
  'waitTimeoutMinutes',
  'waitEverySeconds',
  'waitCommandTimeoutMs',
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
    if (key === 'templateSnapshot') {
      config.templateSnapshot = value && typeof value === 'object' ? { ...value } : null;
      continue;
    }
    if (typeof value === 'boolean') {
      config[key] = value;
      continue;
    }
    config[key] = value === null ? '' : String(value);
  }
  if (docPath) config.doc = path.resolve(String(docPath));

  // 旧配置没有来源标记：非空的会话字段当作「计划自己存过」，全空当作「没存过，可用默认模板」。
  // 这条只在文件里没有标记时跑；写回之后标记就落盘了，后续以标记为准。
  if (!Object.prototype.hasOwnProperty.call(raw ?? {}, 'settingsSaved')) {
    config.settingsSaved = SESSION_SETTING_FIELDS.some((field) => String(config[field] ?? '') !== '');
    config.settingsFrom = config.settingsSaved ? 'plan' : 'none';
  }
  return config;
}

/** 把一个对象的四个会话字段取成纯字符串（不认识的键丢掉）。 */
export function pickSessionSettings(source = {}) {
  const values = {};
  for (const field of SESSION_SETTING_FIELDS) values[field] = String(source?.[field] ?? '');
  return values;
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
  // 显式写会话字段就等于「这份计划自己存过设置」：空值也算显式选择，要压过全局默认模板。
  const touchesSession = SESSION_SETTING_FIELDS.some((field) =>
    Object.prototype.hasOwnProperty.call(patch, field),
  );
  const marked = { ...patch };
  if (touchesSession) {
    const fromTemplate =
      Object.prototype.hasOwnProperty.call(patch, 'templateId') && String(patch.templateId ?? '') !== '';
    if (!Object.prototype.hasOwnProperty.call(patch, 'settingsSaved')) marked.settingsSaved = true;
    if (!Object.prototype.hasOwnProperty.call(patch, 'settingsFrom')) {
      marked.settingsFrom = fromTemplate ? 'template' : 'plan';
    }
    // 直接改计划设置（没带模板 id）时，旧的模板引用与快照要清掉，免得显示成「来自模板」。
    if (!Object.prototype.hasOwnProperty.call(patch, 'templateId')) {
      marked.templateId = '';
      marked.templateName = '';
      marked.templateSnapshot = null;
    }
  }
  const merged = { ...current.config, ...marked, doc: path.resolve(String(docPath)) };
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
// ---------- 全局会话设置模板 ----------
//
// 模板与默认模板存在同一个目录下的 settings.json（与每份文档的 <hash>.json 并排）。
// 应用模板 = 把模板值复制进计划配置并记下快照；之后再改模板也不会改写已经保存的计划。

export const SETTINGS_VERSION = 1;

export function settingsFileFor(options = {}) {
  return path.join(resolveDir(options), 'settings.json');
}

function normalizeTemplate(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = String(entry.id ?? '').trim();
  if (!id) return null;
  const name = String(entry.name ?? '').trim() || id;
  return {
    id,
    name,
    settings: pickSessionSettings(entry.settings ?? {}),
    updated: String(entry.updated ?? ''),
  };
}

export function normalizeSettings(raw = {}) {
  const templates = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw?.templates) ? raw.templates : []) {
    const template = normalizeTemplate(entry);
    if (!template || seen.has(template.id)) continue;
    seen.add(template.id);
    templates.push(template);
  }
  templates.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'));
  let defaultTemplateId = String(raw?.defaultTemplateId ?? '').trim();
  if (defaultTemplateId && !seen.has(defaultTemplateId)) defaultTemplateId = '';
  // 工作时间表原样留着：坏内容也要留在盘上让人看见、让人从面板修，不在这里深加工。
  // 「不是对象」也照原样留着，读取时由 parseSchedule 判成错、按窗口外处理（设计 D4）——
  // 这里若悄悄换成 null，手改坏的 settings.json 就会按「不限制」放行，正好在峰时跑。
  const schedule = raw?.schedule === undefined || raw.schedule === null ? null : raw.schedule;
  return { version: SETTINGS_VERSION, defaultTemplateId, templates, schedule };
}

/** 读全局模板设置；没有文件、坏 JSON 都回默认值，不抛。 */
export function readSettings(options = {}) {
  const file = settingsFileFor(options);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, file, settings: normalizeSettings({}) };
    return {
      exists: false,
      file,
      settings: normalizeSettings({}),
      error: `读设置失败：${error.code ?? error.message}`,
    };
  }
  try {
    return { exists: true, file, settings: normalizeSettings(JSON.parse(raw)) };
  } catch (error) {
    return {
      exists: true,
      file,
      settings: normalizeSettings({}),
      error: `设置文件不是合法 JSON：${error.message}`,
    };
  }
}

/** 写全局模板设置（整体替换 templates / defaultTemplateId 里传进来的那部分）。 */
export function writeSettings(patch = {}, options = {}) {
  const current = readSettings(options);
  const settings = normalizeSettings({
    templates: patch.templates !== undefined ? patch.templates : current.settings.templates,
    defaultTemplateId:
      patch.defaultTemplateId !== undefined ? patch.defaultTemplateId : current.settings.defaultTemplateId,
    // 没传 schedule 就透传当前值：保存会话模板不许顺手把工作时间表删掉（设计 D7）。
    schedule: patch.schedule !== undefined ? patch.schedule : current.settings.schedule,
  });
  fs.mkdirSync(path.dirname(current.file), { recursive: true });
  writeFileAtomic(current.file, `${JSON.stringify(settings, null, 2)}\n`);
  return { file: current.file, settings };
}

// ---------- 全局工作时间表 ----------
//
// 与模板同住 settings.json，但语义相反：模板是「先存后用」，时间表是「现在就生效」。
// 只有校验通过才写盘；读的时候再校验一次，坏配置按窗口外处理（失败关闭，设计 D4）。

/**
 * 写全局工作时间表：先逐条校验，任何一条非法就拒绝整次写入，文件一个字节不动。
 * @param {object} raw - { enabled, workday, weekend, holiday, holidayDates }（也可以是三个多行文本）。
 * @param {{dir?: string}} [options] - 配置目录。
 * @returns {{ok: boolean, file: string, settings: object, schedule?: object, errors: Array<object>, error?: string}}
 */
export function writeSchedule(raw, options = {}) {
  const current = readSettings(options);
  const parsed = parseSchedule(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      file: current.file,
      settings: current.settings,
      errors: parsed.errors,
      error: formatScheduleErrors(parsed.errors),
    };
  }
  const written = writeSettings({ schedule: parsed.schedule }, options);
  return { ok: true, schedule: parsed.schedule, errors: [], ...written };
}

/**
 * 读全局工作时间表的判定视图，不缓存（settings.json 不到 1KB，每拍读一次比等缓存过期省事）。
 *   · 没有表 / enabled: false → { configured: false }，任何时刻都可以开；
 *   · 表写坏 / settings.json 读不出来 → { configured: true, open: false, error }，失败关闭；
 *   · 正常表 → windowAt()。
 * @param {{dir?: string, now?: Date|number}} [options] - 配置目录与判定时刻（测试传固定时钟）。
 * @returns {{configured: boolean, open: boolean, dayType: string|null, allDay: boolean,
 *            current: object|null, nextBoundary: object|null, error: string}}
 */
export function readSchedule(options = {}) {
  const state = readSettings(options);
  if (state.error) {
    return {
      configured: true,
      open: false,
      dayType: null,
      allDay: false,
      current: null,
      nextBoundary: null,
      error: state.error,
    };
  }
  const raw = state.settings.schedule ?? null;
  if (!raw) {
    return { configured: false, open: true, dayType: null, allDay: false, current: null, nextBoundary: null, error: '' };
  }
  try {
    return windowAt(raw, options.now ?? new Date());
  } catch (error) {
    return {
      configured: true,
      open: false,
      dayType: null,
      allDay: false,
      current: null,
      nextBoundary: null,
      error: `工作时间表算不出来：${error?.message ?? error}`,
    };
  }
}

/** 按名字建模板；同名（或同 id）就是更新。id 由名字的哈希得出，稳定、可复现。 */
export function saveTemplate(input = {}, options = {}) {
  const name = String(input?.name ?? '').trim();
  const current = readSettings(options);
  if (!name) return { ok: false, file: current.file, settings: current.settings, error: '模板要有一个名字' };
  const id =
    String(input?.id ?? '').trim() ||
    `tpl-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
  const values = pickSessionSettings(input?.settings ?? input?.session ?? {});
  const template = { id, name, settings: values, updated: new Date().toISOString() };
  const templates = [...current.settings.templates.filter((entry) => entry.id !== id), template];
  const written = writeSettings({ templates }, options);
  return { ok: true, template, ...written };
}

/** 删模板；它正好是默认模板时一并把默认清掉。 */
export function deleteTemplate(id, options = {}) {
  const current = readSettings(options);
  const target = String(id ?? '').trim();
  const templates = current.settings.templates.filter((entry) => entry.id !== target);
  const defaultTemplateId = current.settings.defaultTemplateId === target ? '' : current.settings.defaultTemplateId;
  const written = writeSettings({ templates, defaultTemplateId }, options);
  return { ok: true, removed: templates.length !== current.settings.templates.length, ...written };
}

/** 设默认模板；'' 表示取消默认。找不到模板就拒绝，不改文件。 */
export function setDefaultTemplate(id, options = {}) {
  const current = readSettings(options);
  const target = String(id ?? '').trim();
  if (target && !current.settings.templates.some((entry) => entry.id === target)) {
    return {
      ok: false,
      file: current.file,
      settings: current.settings,
      error: `找不到模板：${target}`,
    };
  }
  const written = writeSettings({ defaultTemplateId: target }, options);
  return { ok: true, ...written };
}

export function resolveTemplate(settings = {}, id = '') {
  const target = String(id ?? '').trim();
  if (!target) return null;
  return (settings?.templates ?? []).find((entry) => entry.id === target) ?? null;
}

/**
 * 一份计划这一轮真正该用哪四项设置。
 * 顺序：计划自己存过的 > 全局默认模板 > 全空（跟随宿主默认）。
 * @param {object} config - 计划配置。
 * @param {object} settings - readSettings().settings。
 * @returns {{values: object, from: 'plan'|'template'|'default'|'none', template: object|null}}
 */
export function effectiveSessionSettings(config = {}, settings = {}) {
  if (config?.settingsSaved) {
    const template = resolveTemplate(settings, config.templateId);
    return {
      values: pickSessionSettings(config),
      from: config.settingsFrom === 'template' ? 'template' : 'plan',
      template: config.templateId
        ? template ?? {
            id: String(config.templateId),
            name: String(config.templateName || config.templateId),
            settings: pickSessionSettings(config),
          }
        : null,
    };
  }
  const fallback = resolveTemplate(settings, settings?.defaultTemplateId);
  if (fallback) {
    return { values: pickSessionSettings(fallback.settings), from: 'default', template: fallback };
  }
  return { values: pickSessionSettings({}), from: 'none', template: null };
}

/**
 * 保存一份计划的会话设置：直接改（values）或套用模板（templateId）。
 * 套用模板时把那一刻的值记进 templateSnapshot；之后改模板不会回写这份计划。
 */
export function savePlanSession(docPath, input = {}, options = {}) {
  const settingsState = readSettings(options).settings;
  const templateId = String(input?.templateId ?? '').trim();
  let template = null;
  if (templateId) {
    template = resolveTemplate(settingsState, templateId);
    if (!template) {
      return { ok: false, error: `找不到模板：${templateId}` };
    }
  }
  const values = template ? pickSessionSettings(template.settings) : pickSessionSettings(input?.values ?? input?.settings ?? {});
  const patch = {
    ...values,
    settingsSaved: true,
    settingsFrom: template ? 'template' : 'plan',
    templateId: template ? template.id : '',
    templateName: template ? template.name : '',
    templateSnapshot: template
      ? { id: template.id, name: template.name, values: { ...template.settings }, savedAt: new Date().toISOString() }
      : null,
  };
  const saved = writeConfig(docPath, patch, options);
  return { ok: true, template, ...saved };
}
