// 2.1 验收：插件配置目录里的命名模板与全局默认模板；计划配置的设置来源与模板快照。
//
// 四条要覆盖的规矩：
//   ① 旧配置迁移：没有 settingsSaved 标记时，非空会话字段算计划自己存过，全空算没存过；
//   ② 空值覆盖：计划显式存了空值，也要压过全局默认模板；
//   ③ 默认优先级：计划存过就用计划自己的，没存过才用默认模板；
//   ④ 计划配置隔离：改模板、改默认、改另一份计划，都不许串到这一份。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CONFIG_DEFAULTS,
  configFileFor,
  deleteTemplate,
  docId,
  effectiveSessionSettings,
  normalizeConfig,
  readConfig,
  readSchedule,
  readSettings,
  savePlanSession,
  saveTemplate,
  setDefaultTemplate,
  settingsFileFor,
  writeConfig,
  writeSchedule,
} from '../lib/config-store.mjs';
import { planPaths } from '../lib/plan-store.mjs';
import { makeDoc, tempDir } from './runner-helpers.mjs';

const SESSION = { preset: 'preset-a', provider: 'prov-a', model: 'model-a', effort: 'high' };

function rawWriteConfig(workspace, docPath, raw) {
  const file = configFileFor(docPath, { dir: workspace.configDir });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...raw, doc: docPath }, null, 2), 'utf8');
  return file;
}

test('模板持久化：settings.json 在插件配置目录；同名再存就是更新', () => {
  const workspace = tempDir();
  try {
    assert.equal(settingsFileFor({ dir: workspace.configDir }), path.join(workspace.configDir, 'settings.json'));
    assert.equal(readSettings({ dir: workspace.configDir }).exists, false);
    assert.deepEqual(readSettings({ dir: workspace.configDir }).settings.templates, []);

    const first = saveTemplate({ name: '常用', settings: SESSION }, { dir: workspace.configDir });
    assert.equal(first.ok, true);
    assert.equal(first.template.name, '常用');
    assert.deepEqual(first.template.settings, SESSION);
    assert.equal(readSettings({ dir: workspace.configDir }).exists, true);
    assert.equal(fs.existsSync(settingsFileFor({ dir: workspace.configDir })), true);

    const second = saveTemplate({ name: '常用', settings: { ...SESSION, effort: 'low' } }, { dir: workspace.configDir });
    assert.equal(second.template.id, first.template.id, '同名模板是更新，不是新增');
    const stored = readSettings({ dir: workspace.configDir }).settings;
    assert.equal(stored.templates.length, 1);
    assert.equal(stored.templates[0].settings.effort, 'low');

    const other = saveTemplate({ name: '轻量', settings: { model: 'model-b' } }, { dir: workspace.configDir });
    assert.notEqual(other.template.id, first.template.id);
    assert.deepEqual(
      readSettings({ dir: workspace.configDir }).settings.templates.map((entry) => entry.name),
      ['常用', '轻量'].sort((left, right) => left.localeCompare(right, 'zh-Hans-CN')),
    );
  } finally {
    workspace.cleanup();
  }
});

test('默认模板：设默认、找不到就拒绝、删模板会清掉默认', () => {
  const workspace = tempDir();
  try {
    const saved = saveTemplate({ name: '默认套', settings: SESSION }, { dir: workspace.configDir });
    const chosen = setDefaultTemplate(saved.template.id, { dir: workspace.configDir });
    assert.equal(chosen.ok, true);
    assert.equal(readSettings({ dir: workspace.configDir }).settings.defaultTemplateId, saved.template.id);

    const missing = setDefaultTemplate('tpl-nope', { dir: workspace.configDir });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /找不到模板/);
    assert.equal(readSettings({ dir: workspace.configDir }).settings.defaultTemplateId, saved.template.id);

    const removed = deleteTemplate(saved.template.id, { dir: workspace.configDir });
    assert.equal(removed.removed, true);
    assert.equal(readSettings({ dir: workspace.configDir }).settings.defaultTemplateId, '', '默认模板被删就清空');
    assert.deepEqual(readSettings({ dir: workspace.configDir }).settings.templates, []);
  } finally {
    workspace.cleanup();
  }
});


test('外部等待的三个默认值：720 分钟 / 30 秒探一次 / 单次 60 秒，数字字段读回来还是数字', () => {
  assert.equal(CONFIG_DEFAULTS.waitTimeoutMinutes, 720);
  assert.equal(CONFIG_DEFAULTS.waitEverySeconds, 30);
  assert.equal(CONFIG_DEFAULTS.waitCommandTimeoutMs, 60_000);

  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md');
    const saved = writeConfig(docPath, {}, { dir: workspace.configDir });
    assert.equal(saved.config.waitTimeoutMinutes, 720, '缺省即启用');
    assert.equal(saved.config.waitEverySeconds, 30);
    assert.equal(saved.config.waitCommandTimeoutMs, 60_000);

    const patched = writeConfig(
      docPath,
      { waitTimeoutMinutes: '5', waitEverySeconds: 10, waitCommandTimeoutMs: 2000 },
      { dir: workspace.configDir },
    );
    assert.equal(patched.config.waitTimeoutMinutes, 5);
    assert.equal(patched.config.waitEverySeconds, 10);
    assert.equal(patched.config.waitCommandTimeoutMs, 2000);

    const read = readConfig(docPath, { dir: workspace.configDir }).config;
    assert.equal(read.waitTimeoutMinutes, 5, '存进文件的也是数字，不是字符串');
    assert.equal(typeof read.waitEverySeconds, 'number');
  } finally {
    workspace.cleanup();
  }
});

test('旧配置迁移：非空会话字段算计划自己存过；全空算没存过', () => {
  const workspace = tempDir();
  try {
    const legacy = makeDoc(workspace.dir, 'legacy.md');
    rawWriteConfig(workspace, legacy, { ...SESSION });
    const read = readConfig(legacy, { dir: workspace.configDir }).config;
    assert.equal(read.settingsSaved, true);
    assert.equal(read.settingsFrom, 'plan');

    const blank = makeDoc(workspace.dir, 'blank.md');
    rawWriteConfig(workspace, blank, { preset: '', provider: '', model: '', effort: '' });
    const blankRead = readConfig(blank, { dir: workspace.configDir }).config;
    assert.equal(blankRead.settingsSaved, false);
    assert.equal(blankRead.settingsFrom, 'none');

    assert.equal(normalizeConfig({}, '').settingsSaved, CONFIG_DEFAULTS.settingsSaved);
  } finally {
    workspace.cleanup();
  }
});

test('默认优先级与空值覆盖：计划存过就用自己的，空值也压过默认模板', () => {
  const workspace = tempDir();
  try {
    const saved = saveTemplate({ name: '默认套', settings: SESSION }, { dir: workspace.configDir });
    setDefaultTemplate(saved.template.id, { dir: workspace.configDir });
    const settings = readSettings({ dir: workspace.configDir }).settings;

    const unsavedDoc = makeDoc(workspace.dir, 'unsaved.md');
    writeConfig(unsavedDoc, { open: 'x' }, { dir: workspace.configDir });
    const unsaved = readConfig(unsavedDoc, { dir: workspace.configDir }).config;
    assert.equal(unsaved.settingsSaved, false);
    assert.deepEqual(effectiveSessionSettings(unsaved, settings).values, SESSION, '没存过就用默认模板');
    assert.equal(effectiveSessionSettings(unsaved, settings).from, 'default');

    const ownDoc = makeDoc(workspace.dir, 'own.md');
    writeConfig(ownDoc, { ...SESSION, model: 'model-own' }, { dir: workspace.configDir });
    const own = readConfig(ownDoc, { dir: workspace.configDir }).config;
    assert.deepEqual(
      effectiveSessionSettings(own, settings).values,
      { ...SESSION, model: 'model-own' },
      '计划自己的值优先',
    );

    const emptyDoc = makeDoc(workspace.dir, 'empty.md');
    writeConfig(emptyDoc, { ...SESSION, model: '' }, { dir: workspace.configDir });
    const empty = readConfig(emptyDoc, { dir: workspace.configDir }).config;
    const effectiveEmpty = effectiveSessionSettings(empty, settings);
    assert.equal(effectiveEmpty.values.model, '', '显式空值要压过默认模板');
    assert.equal(effectiveEmpty.from, 'plan');
  } finally {
    workspace.cleanup();
  }
});

test('套用模板：值复制进计划并记快照；之后改模板不改已保存的计划', () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md');
    const created = saveTemplate({ name: '模板一', settings: SESSION }, { dir: workspace.configDir });

    const saved = savePlanSession(
      docPath,
      { templateId: created.template.id },
      { dir: workspace.configDir },
    );
    assert.equal(saved.ok, true);
    const config = readConfig(docPath, { dir: workspace.configDir }).config;
    assert.equal(config.settingsSaved, true);
    assert.equal(config.settingsFrom, 'template');
    assert.equal(config.templateId, created.template.id);
    assert.deepEqual(config.templateSnapshot.values, SESSION);
    assert.equal(config.templateSnapshot.name, '模板一');

    saveTemplate({ id: created.template.id, name: '模板一', settings: { ...SESSION, model: '改过了' } }, { dir: workspace.configDir });
    const after = readConfig(docPath, { dir: workspace.configDir }).config;
    assert.equal(after.model, SESSION.model, '计划自己的值不被模板改动覆盖');
    assert.equal(after.templateSnapshot.values.model, SESSION.model, '快照保留当时的值');

    const empty = savePlanSession(docPath, { values: { model: '' } }, { dir: workspace.configDir });
    assert.equal(empty.ok, true);
    const cleared = readConfig(docPath, { dir: workspace.configDir }).config;
    assert.equal(cleared.model, '');
    assert.equal(cleared.templateId, '', '直接改设置会清掉模板引用');
    assert.equal(cleared.templateSnapshot, null);
  } finally {
    workspace.cleanup();
  }
});

test('计划配置隔离：两份计划各存各的；改默认模板不串到已保存的计划', () => {
  const workspace = tempDir();
  try {
    const first = makeDoc(workspace.dir, 'first.md');
    const second = makeDoc(workspace.dir, 'second.md');
    savePlanSession(first, { values: { preset: 'p1', model: 'm1' } }, { dir: workspace.configDir });
    savePlanSession(second, { values: { preset: 'p2', model: 'm2' } }, { dir: workspace.configDir });

    const settingsBlank = readSettings({ dir: workspace.configDir }).settings;
    const firstEffective = effectiveSessionSettings(
      readConfig(first, { dir: workspace.configDir }).config,
      settingsBlank,
    ).values;
    const secondEffective = effectiveSessionSettings(
      readConfig(second, { dir: workspace.configDir }).config,
      settingsBlank,
    ).values;
    assert.equal(firstEffective.preset, 'p1');
    assert.equal(secondEffective.preset, 'p2');

    const created = saveTemplate({ name: '新默认', settings: { preset: 'global' } }, { dir: workspace.configDir });
    setDefaultTemplate(created.template.id, { dir: workspace.configDir });
    const settings = readSettings({ dir: workspace.configDir }).settings;
    assert.equal(
      effectiveSessionSettings(readConfig(first, { dir: workspace.configDir }).config, settings).values.preset,
      'p1',
      '改默认模板不覆盖 plan 自己的设置',
    );
    assert.notEqual(docId(first), docId(second), '两份计划用不同的配置文件');
  } finally {
    workspace.cleanup();
  }
});

test('设置文件坏了：读不抛，回空模板并带 error', () => {
  const workspace = tempDir();
  try {
    fs.mkdirSync(workspace.configDir, { recursive: true });
    fs.writeFileSync(settingsFileFor({ dir: workspace.configDir }), '{不是 json', 'utf8');
    const result = readSettings({ dir: workspace.configDir });
    assert.equal(result.exists, true);
    assert.deepEqual(result.settings.templates, []);
    assert.equal(result.settings.defaultTemplateId, '');
    assert.match(result.error, /不是合法 JSON/);
  } finally {
    workspace.cleanup();
  }
});

test('计划设置按固定路径存取：换计划后模型仍在，旧键保留不删', () => {
  const workspace = tempDir();
  try {
    const plan = planPaths(workspace.dir);
    fs.mkdirSync(plan.dir, { recursive: true });
    makeDoc(plan.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });

    // 上一版按「源文档路径」存下来的那种键：留着，插件不删也不搬。
    const source = makeDoc(workspace.dir, 'doc-a.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    const legacyFile = configFileFor(source, { dir: workspace.configDir });
    fs.mkdirSync(path.dirname(legacyFile), { recursive: true });
    fs.writeFileSync(legacyFile, JSON.stringify({ doc: source, model: 'old-model' }, null, 2), 'utf8');

    const saved = savePlanSession(
      plan.plan,
      { values: { preset: 'fast', model: 'deepseek-v3' } },
      { dir: workspace.configDir },
    );
    assert.equal(saved.ok, true);
    assert.equal(saved.file, configFileFor(plan.plan, { dir: workspace.configDir }));
    assert.equal(readConfig(plan.plan, { dir: workspace.configDir }).config.model, 'deepseek-v3');

    // 「换计划」= plan.md 换成另一份源文件洗出来的内容：配置文件还是按固定路径那一个。
    makeDoc(plan.dir, 'plan.md', { state: 'blocked', round: 0, reason: 'human-stop', items: ['- [ ] 二'] });
    const after = readConfig(plan.plan, { dir: workspace.configDir });
    assert.equal(after.exists, true);
    assert.equal(after.config.model, 'deepseek-v3', '换计划沿用上一份的设置');
    assert.equal(after.config.preset, 'fast');
    assert.equal(after.file, saved.file, '键是 round-loop/plan.md 的固定路径，不跟着源文件变');

    assert.equal(fs.existsSync(legacyFile), true, '旧键保留不删');
    assert.equal(JSON.parse(fs.readFileSync(legacyFile, 'utf8')).model, 'old-model', '旧键内容也不动');
  } finally {
    workspace.cleanup();
  }
});

// ---------- 全局工作时间表（任务 2.1 / 2.2） ----------

const SCHEDULE = Object.freeze({
  enabled: true,
  workday: ['12:00-13:50', '18:00-23:30'],
  weekend: [],
  holiday: ['00:00-24:00'],
  holidayDates: ['2026-12-23'],
});

test('工作时间表存在 settings.json；保存一次会话模板后逐字还在', () => {
  const workspace = tempDir();
  try {
    const written = writeSchedule(SCHEDULE, { dir: workspace.configDir });
    assert.equal(written.ok, true);
    assert.deepEqual(written.schedule, SCHEDULE);
    const file = settingsFileFor({ dir: workspace.configDir });
    assert.equal(fs.existsSync(file), true);
    const before = fs.readFileSync(file, 'utf8');

    saveTemplate({ name: '常用', settings: SESSION }, { dir: workspace.configDir });
    const after = readSettings({ dir: workspace.configDir }).settings;
    assert.deepEqual(after.schedule, SCHEDULE, '保存模板不许顺手删掉工作时间表');
    assert.equal(after.templates.length, 1);
    assert.notEqual(fs.readFileSync(file, 'utf8'), before, '模板确实写盘了');
  } finally {
    workspace.cleanup();
  }
});

test('writeSchedule：坏窗口拒绝整次写入，settings.json 一个字节不变', () => {
  const workspace = tempDir();
  try {
    writeSchedule(SCHEDULE, { dir: workspace.configDir });
    const file = settingsFileFor({ dir: workspace.configDir });
    const before = fs.readFileSync(file, 'utf8');

    const bad = writeSchedule({ ...SCHEDULE, workday: ['12:00-13:50', '12:00-25:00'] }, { dir: workspace.configDir });
    assert.equal(bad.ok, false);
    assert.equal(bad.errors.length, 1);
    assert.match(bad.error, /工作日第 2 行/);
    assert.equal(fs.readFileSync(file, 'utf8'), before, '被拒绝时文件不许动');
    assert.deepEqual(readSettings({ dir: workspace.configDir }).settings.schedule, SCHEDULE);
  } finally {
    workspace.cleanup();
  }
});

test('readSchedule：没有表 / 开关关掉 → 不限制；坏表 → 按窗口外', () => {
  const workspace = tempDir();
  try {
    const noFile = readSchedule({ dir: workspace.configDir });
    assert.equal(noFile.configured, false);
    assert.equal(noFile.open, true);

    writeSchedule({ ...SCHEDULE, enabled: false }, { dir: workspace.configDir });
    const disabled = readSchedule({ dir: workspace.configDir });
    assert.equal(disabled.configured, false, '开关关掉算不限制');
    assert.equal(disabled.open, true);

    writeSchedule(SCHEDULE, { dir: workspace.configDir });
    const outside = readSchedule({ dir: workspace.configDir, now: new Date('2026-12-02T15:00:00') });
    assert.equal(outside.configured, true);
    assert.equal(outside.open, false);
    assert.equal(outside.dayType, 'workday');
    assert.equal(outside.nextBoundary.label, '18:00');

    const inside = readSchedule({ dir: workspace.configDir, now: new Date('2026-12-02T12:30:00') });
    assert.equal(inside.open, true);
  } finally {
    workspace.cleanup();
  }
});

test('readSchedule：表被人手改坏 / settings.json 整个读不出来都按窗口外，原因可读', () => {
  const workspace = tempDir();
  try {
    fs.mkdirSync(workspace.configDir, { recursive: true });
    const file = settingsFileFor({ dir: workspace.configDir });
    fs.writeFileSync(file, JSON.stringify({ schedule: { ...SCHEDULE, workday: ['12:00-abc'] } }, null, 2), 'utf8');
    const broken = readSchedule({ dir: workspace.configDir, now: new Date('2026-12-02T15:00:00') });
    assert.equal(broken.configured, true);
    assert.equal(broken.open, false, '坏表不许按随时可开兜底');
    assert.match(broken.error, /工作时间表有错/);

    // 不是对象（手改成字符串）：也算写坏了，不许兜底成「随时可开」。
    fs.writeFileSync(file, JSON.stringify({ schedule: '12:00-13:50' }, null, 2), 'utf8');
    const notObject = readSchedule({ dir: workspace.configDir, now: new Date('2026-12-02T15:00:00') });
    assert.equal(notObject.configured, true);
    assert.equal(notObject.open, false);
    assert.match(notObject.error, /要是一个对象/);
    assert.equal(readSettings({ dir: workspace.configDir }).settings.schedule, '12:00-13:50', '坏内容原样留在盘上');

    fs.writeFileSync(file, '{不是 json', 'utf8');
    const unreadable = readSchedule({ dir: workspace.configDir, now: new Date('2026-12-02T15:00:00') });
    assert.equal(unreadable.configured, true);
    assert.equal(unreadable.open, false);
    assert.match(unreadable.error, /不是合法 JSON/);
  } finally {
    workspace.cleanup();
  }
});

