// 2.3 验收：50ms 间隔 + 假 Host 跑若干拍，不重入、状态只前进不后退。
// 另有本轮 change 的五条验收：文档不合法就停住（缺清单 / 自造状态 / 不重复写 / done 不拉回 / 别处跑不改写）。

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { apply, clampInterval } from '../lib/index.js';
import { fakeHost, fakeSession, inspect, makeDoc, makeRunner, saveConfig, stampState, tempDir } from './runner-helpers.mjs';
import { parseDocument } from '../lib/core/doc.mjs';
import { nextStepFor, reasonText } from '../lib/core/reasons.mjs';
import fs from 'node:fs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TEMPLATES = { open: '推进 {{doc}} 第 {{round}} 轮', close: '收尾 {{doc}}', settleSeconds: 0 };

/** 整节删掉一个 `## 小节`（到下一个 `## ` 或文件末尾）。 */
function dropSection(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${name}`);
  if (start === -1) return text;
  let end = start + 1;
  while (end < lines.length && !/^##[ \t]/.test(lines[end])) end += 1;
  lines.splice(start, end - start);
  return lines.join('\n');
}

function dropSectionFromFile(docPath, name) {
  fs.writeFileSync(docPath, dropSection(fs.readFileSync(docPath, 'utf8'), name), 'utf8');
}

function recordLines(docPath) {
  const doc = parseDocument(fs.readFileSync(docPath, 'utf8'));
  const section = doc.sections['轮次记录'];
  if (!section?.present) return [];
  const lines = [];
  for (let index = section.startIndex; index < section.endIndex; index += 1) {
    if (doc.lines[index].text.trim().startsWith('- ')) lines.push(doc.lines[index].text);
  }
  return lines;
}

test('周期不超过 2 秒，也不低于 50 毫秒', () => {
  assert.equal(clampInterval(undefined), 1500);
  assert.equal(clampInterval(1), 50);
  assert.equal(clampInterval(5000), 2000);
  assert.equal(clampInterval(1500), 1500);
});

test('ticker：上一拍没跑完就跳拍，会话只建一次', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 0, items: ['- [ ] 一', '- [ ] 二'] });
    saveConfig(workspace.configDir, docPath, {
      open: '推进 {{doc}} 第 {{round}} 轮',
      close: '收尾 {{doc}}',
      settleSeconds: 0,
    });

    const host = fakeHost({ controller: { createDelay: 180 } });
    const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
    try {
      const seen = [];
      for (let index = 0; index < 20; index += 1) {
        await sleep(25);
        const doc = parseDocument(fs.readFileSync(docPath, 'utf8'));
        if (seen.at(-1) !== doc.block.state) seen.push(doc.block.state);
      }
      assert.deepEqual(seen, ['ready', 'running'], `状态序列不该来回跳：${seen.join(' → ')}`);
      assert.equal(host.calls.create.length, 1, '建会话只该一次（不重入）');
      assert.equal(host.calls.prompt.length, 1, '开场句只该发一次');
      assert.match(inspect(docPath).block.owner ?? '', /:/, 'owner 要写成 host:pid');
    } finally {
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

test('ticker：文档已经是 done 时什么都不做', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 3, items: ['- [x] 一'] });
    saveConfig(workspace.configDir, docPath, { open: '推进 {{doc}}', close: '收尾 {{doc}}' });
    const host = fakeHost();
    const dispose = apply(host.ctx, { dir: workspace.configDir, intervalMs: 50 });
    try {
      await sleep(250);
      assert.equal(host.calls.create.length, 0);
      assert.equal(inspect(docPath).state, 'done');
    } finally {
      dispose();
    }
  } finally {
    workspace.cleanup();
  }
});

// ---------- 本轮 change 的五条验收（文档不合法就不许继续推进） ----------

function workedDoc(workspace, name = 'worked.md', { round = 1, items = ['- [x] 一'] } = {}) {
  const docPath = makeDoc(workspace.dir, name, { state: 'worked', round, items });
  stampState(docPath, (model) => {
    model.state = 'worked';
    model.round = round;
    model.session = 'session-worked';
    model.baseline = '0000000000000000';
  });
  return docPath;
}

test('① worked 文档删掉 ## 清单：下一拍 blocked(check-failed)，不发收尾句、不判 done', async () => {
  const workspace = tempDir();
  try {
    const docPath = workedDoc(workspace);
    dropSectionFromFile(docPath, '清单');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(result.reason, 'check-failed');
    assert.equal(calls.prompt.length, 0, '不合法就不许发收尾句');
    assert.equal(calls.create.length, 0);

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'check-failed');
    assert.equal(after.block.round, 1, '停住的那一轮不许加轮');

    // 再拍一拍：它只会停着，不会被判成 done。
    const second = await runner.tickOne(docPath);
    assert.equal(second.action, 'noop', JSON.stringify(second));
    assert.equal(inspect(docPath).state, 'blocked');
    assert.doesNotMatch(fs.readFileSync(docPath, 'utf8'), /→ done/);
  } finally {
    workspace.cleanup();
  }
});

test('文档不合法与到轮数上限同时成立：写 check-failed，不是 max-rounds', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'both.md', { state: 'ready', round: 20, items: ['- [ ] 一'] });
    dropSectionFromFile(docPath, '清单');
    saveConfig(workspace.configDir, docPath, { ...TEMPLATES, maxRounds: 20 });
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(result.reason, 'check-failed');
    assert.equal(calls.create.length, 0);
    const after = inspect(docPath);
    assert.equal(after.block.reason, 'check-failed', '文档合法性先于轮数上限');
    assert.equal(after.block.round, 20, '不许悄悄加轮');
  } finally {
    workspace.cleanup();
  }
});

test('② state 写成 in-progress：下一拍 blocked(check-failed)，不再永久 noop', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'bad-state.md', { state: 'ready', round: 0, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'in-progress';
    });
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(result.reason, 'check-failed');
    assert.equal(calls.create.length, 0, '不合法就不许开对话');

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'check-failed');
    assert.match(fs.readFileSync(docPath, 'utf8'), /state: blocked/);
  } finally {
    workspace.cleanup();
  }
});

test('③ 连拍三拍仍不合法：## 轮次记录 只多一行、updated 只变一次', async () => {
  const workspace = tempDir();
  try {
    const docPath = workedDoc(workspace, 'noise.md', { round: 2 });
    dropSectionFromFile(docPath, '清单');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    let now = Date.now();
    const { runner } = makeRunner({ configDir: workspace.configDir, now: () => now, clock: () => new Date(now) });

    const beforeLines = recordLines(docPath);
    assert.equal((await runner.tickOne(docPath)).action, 'blocked');
    const firstLines = recordLines(docPath);
    const firstUpdated = inspect(docPath).block.updated;
    assert.equal(firstLines.length, beforeLines.length + 1, '第一次停住要留一行记录');
    assert.ok(firstUpdated, '第一次停住要写 updated');

    now += 2000;
    assert.equal((await runner.tickOne(docPath)).action, 'noop');
    now += 2000;
    assert.equal((await runner.tickOne(docPath)).action, 'noop');

    assert.equal(recordLines(docPath).length, firstLines.length, '停住之后不许再刷 ## 轮次记录');
    assert.equal(inspect(docPath).block.updated, firstUpdated, '停住之后不许再刷 updated');
    const note = runner.snapshot(docPath).note;
    assert.equal(note?.code, 'check-failed', '面板上要留一条可见说明');
    assert.match(note.text, /不合法/);
  } finally {
    workspace.cleanup();
  }
});

test('④ done 文档被改坏：仍是 done，一个字节都不改', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'done.md', { state: 'done', round: 3, items: ['- [x] 一'] });
    dropSectionFromFile(docPath, '轮次记录');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const before = fs.readFileSync(docPath);
    const { runner } = makeRunner({ configDir: workspace.configDir });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'noop', JSON.stringify(result));
    assert.equal(inspect(docPath).state, 'done');
    assert.ok(fs.readFileSync(docPath).equals(before), 'done 只进不出：一个字节都不许写');
    const note = runner.snapshot(docPath).note;
    assert.equal(note?.code, 'check-failed', '面板上说明它被改坏了');
    assert.match(note.text, /done/);
  } finally {
    workspace.cleanup();
  }
});

test('⑤ running 且 owner 是别的 Host：本 Host 不写状态，只记备注', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'foreign.md', {
      state: 'running',
      round: 2,
      items: ['- [ ] 一', '- [ ] 二'],
    });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 2;
      model.owner = 'host-other:999';
      model.session = 'session-other';
    });
    dropSectionFromFile(docPath, '清单');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const before = fs.readFileSync(docPath);
    const { runner, calls } = makeRunner({ configDir: workspace.configDir, hostId: 'host-me' });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(calls.create.length, 0);
    assert.equal(calls.prompt.length, 0);
    assert.ok(fs.readFileSync(docPath).equals(before), '别处正在跑：本 Host 不许写任何字节');
    assert.equal(inspect(docPath).state, 'running');

    const note = runner.snapshot(docPath).note;
    assert.equal(note?.code, 'check-failed');
    assert.match(note.text, /正在别处跑/);
    assert.match(note.text, /host-other:999/);
  } finally {
    workspace.cleanup();
  }
});

test('running 中途缺一节：不判、不改状态（等它写成 worked）', async () => {
  const workspace = tempDir();
  try {
    const docPath = makeDoc(workspace.dir, 'running.md', { state: 'running', round: 1, items: ['- [ ] 一'] });
    stampState(docPath, (model) => {
      model.state = 'running';
      model.round = 1;
      model.owner = 'test-host';
      model.session = 'session-live';
    });
    dropSectionFromFile(docPath, '清单');
    saveConfig(workspace.configDir, docPath, TEMPLATES);
    const before = fs.readFileSync(docPath);
    const { runner } = makeRunner({ configDir: workspace.configDir, hostId: 'test-host' });

    const result = await runner.tickOne(docPath);
    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(inspect(docPath).state, 'running');
    assert.ok(fs.readFileSync(docPath).equals(before), 'running 期间不判、一个字节都不写');
    assert.equal(runner.snapshot(docPath).note, null, '本 Host 的 running 不做合法性备注');
  } finally {
    workspace.cleanup();
  }
});

test('收尾复核：closing 期间删掉 ## 清单 → blocked，round 不增加、不写 done、不跑终验', async () => {
  const workspace = tempDir();
  try {
    const marker = path.join(workspace.dir, 'gate-ran.txt');
    const docPath = makeDoc(workspace.dir, 'closing.md', { state: 'closing', round: 0, items: ['- [x] 一'] });
    stampState(docPath, (model) => {
      model.state = 'closing';
      model.round = 0;
      model.session = 'session-closing';
      model.baseline = '0000000000000000';
    });
    saveConfig(workspace.configDir, docPath, {
      ...TEMPLATES,
      // 只要这条命令跑过，文件就会出现：用它记录终验命令被调用的次数。
      gate: `"${process.execPath}" -e "require('fs').appendFileSync('${marker.replaceAll('\\', '/')}','x')"`,
    });

    let mutated = false;
    const { runner } = makeRunner({
      configDir: workspace.configDir,
      // tickOne 已经读过了；借它的 observe 把文档改坏，模拟「读完之后、复核重读之前」的时间窗。
      getSession: () => {
        if (!mutated) {
          mutated = true;
          dropSectionFromFile(docPath, '清单');
        }
        return fakeSession();
      },
    });

    const result = await runner.tickOne(docPath);
    assert.equal(mutated, true, '时间窗没被触发，这条用例就没测到复核');
    assert.equal(result.action, 'blocked', JSON.stringify(result));
    assert.equal(result.reason, 'check-failed');

    const after = inspect(docPath);
    assert.equal(after.state, 'blocked');
    assert.equal(after.block.reason, 'check-failed');
    assert.equal(after.block.round, 0, 'round 不许增加');
    assert.doesNotMatch(fs.readFileSync(docPath, 'utf8'), /→ done/);
    assert.equal(fs.existsSync(marker), false, '复核没过就不许跑终验命令');
  } finally {
    workspace.cleanup();
  }
});

test('check-failed 有可执行的下一步话术', () => {
  assert.equal(reasonText('check-failed'), '文档 check 没过');
  const step = nextStepFor('check-failed');
  assert.ok(step.length > 0);
  assert.match(step, /修好文档/);
  assert.match(step, /check/);
});
