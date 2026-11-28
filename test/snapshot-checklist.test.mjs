// 1.1 / 1.2 验收：snapshot() 把活跃清单与归档条目一起发；读不了的文档不产清单，也不抛。
//
// 面板只认这一份快照：计数、清单、归档必须同源，不能出现「徽标是新的、条目是旧的」。

import test from 'node:test';
import assert from 'node:assert/strict';

import { makeDoc, makeRunner, saveConfig, tempDir, writeDoc } from './runner-helpers.mjs';
import { taskDoc } from './helpers.mjs';

const TEMPLATES = { open: '推进 {{doc}}', close: '收尾 {{doc}}' };

function setup(options = {}) {
  const workspace = tempDir();
  const docPath = makeDoc(workspace.dir, 'plan.md', { state: 'ready', round: 1, ...options });
  saveConfig(workspace.configDir, docPath, TEMPLATES);
  const built = makeRunner({ configDir: workspace.configDir });
  return { workspace, docPath, runner: built.runner };
}

test('snapshot() 带上活跃清单与归档：条数、顺序、原文都对', () => {
  const ctx = setup({
    items: ['- [x] 已勾一', '- [ ] 待做一', '- [x] 已勾二', '- [ ] 待做二'],
    archive: ['- 旧一', '- 旧二', '- 旧三'],
  });
  try {
    const snap = ctx.runner.snapshot(ctx.docPath);
    assert.equal(snap.ok, true, snap.error);
    assert.deepEqual(
      snap.checklist,
      [
        { number: 1, checked: true, text: '已勾一' },
        { number: 2, checked: false, text: '待做一' },
        { number: 3, checked: true, text: '已勾二' },
        { number: 4, checked: false, text: '待做二' },
      ],
      '活跃清单按文档顺序，勾选状态原样带出',
    );
    assert.deepEqual(snap.archive, { total: 3, items: ['旧一', '旧二', '旧三'] }, '归档按归档区顺序，正文去掉列表符');
    // 计数与条目同源：徽标那三个数仍只说活跃清单。
    assert.equal(snap.total, 4);
    assert.equal(snap.done, 2);
    assert.equal(snap.remaining, 2);
    assert.equal(snap.archivedTotal, 3);
  } finally {
    ctx.workspace.cleanup();
  }
});

test('空归档也发 archive：total 0、items 空数组', () => {
  const ctx = setup({ items: ['- [ ] 一'] });
  try {
    const snap = ctx.runner.snapshot(ctx.docPath);
    assert.equal(snap.ok, true, snap.error);
    assert.deepEqual(snap.archive, { total: 0, items: [] });
    assert.deepEqual(snap.checklist, [{ number: 1, checked: false, text: '一' }]);
  } finally {
    ctx.workspace.cleanup();
  }
});

test('缺 ## 清单：snapshot() 不抛，也不发 checklist / archive', () => {
  const workspace = tempDir();
  try {
    const text = taskDoc({ state: 'blocked', round: 1, reason: 'human-stop', items: ['- [ ] 一'] }).replace(
      /## 清单[\s\S]*?(?=## 已归档)/,
      '',
    );
    const docPath = writeDoc(workspace.dir, 'no-checklist.md', text);
    const built = makeRunner({ configDir: workspace.configDir });
    const snap = built.runner.snapshot(docPath);
    assert.equal(snap.ok, true, '读不了是一份合法的快照：不抛，也不 ok:false');
    assert.equal('checklist' in snap, false, '缺清单时不产 checklist');
    assert.equal('archive' in snap, false, '缺清单时不产 archive');
  } finally {
    workspace.cleanup();
  }
});

test('archiveHash 不符：snapshot() 不抛，也不发 checklist / archive', () => {
  const workspace = tempDir();
  try {
    const text = taskDoc({
      state: 'blocked',
      round: 1,
      reason: 'check-failed',
      items: ['- [ ] 一'],
      archive: ['- 旧一'],
      archiveHash: '0123456789abcdef',
    });
    const docPath = writeDoc(workspace.dir, 'mismatch.md', text);
    const built = makeRunner({ configDir: workspace.configDir });
    const snap = built.runner.snapshot(docPath);
    assert.equal(snap.ok, true, snap.error);
    assert.equal('checklist' in snap, false, '归档区被改坏时不产 checklist');
    assert.equal('archive' in snap, false, '归档区被改坏时不产 archive');
    assert.match(snap.archiveHash, /^[0-9a-f]{16}$/, '哈希字段仍照实给出，方便人对照');
  } finally {
    workspace.cleanup();
  }
});
