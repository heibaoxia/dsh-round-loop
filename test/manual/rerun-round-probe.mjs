// 手动探针：会话被归档（宿主找不到）+ 已排软停 + 重启换了 pid 之后，
// 「强制停 → 恢复」能不能用新会话重跑同一轮。
// 用法：node test/manual/rerun-round-probe.mjs

import assert from 'node:assert/strict';

import { inspect, makeDoc, makeRunner, saveConfig, stampState, tempDir } from '../runner-helpers.mjs';

const TEMPLATES = {
  open: '第 {{round}} 轮开始，读 {{doc}}。',
  close: '收尾第 {{round}} 轮。',
};

const workspace = tempDir('round-loop-rerun-');
try {
  const docPath = makeDoc(workspace.dir, 'plan.md', {
    state: 'running',
    round: 0,
    owner: 'DESKTOP-OLD:15412',
    items: ['- [ ] a', '- [ ] b'],
  });
  stampState(docPath, (model) => {
    model.session = 'session-gone';
    model.extras.active = '1';
    model.extras.activeSince = '2026-12-01T05:24:24.591Z';
    model.extras.stopAfter = '1';
  });
  saveConfig(workspace.configDir, docPath, TEMPLATES);

  const { runner, calls } = makeRunner({
    hostId: 'DESKTOP-NEW:999',
    configDir: workspace.configDir,
    getSession: () => null, // 会话被归档：宿主找不到它
  });

  await runner.tickOne(docPath);
  let snap = runner.snapshot(docPath);
  assert.equal(snap.foreign, true, '重启换 pid 之后被当成别处正在跑');
  assert.equal(snap.monitor.alignment.code, 'mismatch');
  assert.equal(snap.stopAfter, true);
  assert.equal(calls.prompt.length, 0, 'running 期间不发任何消息');
  console.log('PASS 重启后：running + 未对齐 + 已排软停，面板会给出「重跑这一轮」');

  const stopped = await runner.stop(docPath, { force: true });
  assert.equal(stopped.ok, true, stopped.text);
  snap = runner.snapshot(docPath);
  assert.equal(snap.state, 'blocked');
  assert.equal(snap.reason, 'human-force-stop');
  assert.equal(snap.session, null);
  assert.equal(snap.stopAfter, false);
  console.log('PASS 强制停：blocked(human-force-stop)，绑定与软停清掉，主按钮会叫「重跑这一轮」');

  const resumed = await runner.resume(docPath);
  assert.equal(resumed.ok, true, resumed.text);
  assert.equal(runner.snapshot(docPath).state, 'ready');

  const ticked = await runner.tickOne(docPath);
  assert.equal(ticked.action, 'opened');
  snap = runner.snapshot(docPath);
  const after = inspect(docPath);
  assert.equal(snap.round, 1, '重跑被放弃的第 1 轮');
  assert.equal(snap.owner, 'DESKTOP-NEW:999', '新 Host 接管 owner');
  assert.equal(after.block.extras.active, '1');
  assert.equal(calls.prompt.length, 1, '用新会话发出开场句');
  assert.match(calls.prompt[0].content[0].text, /第 1 轮开始/);
  console.log('PASS 恢复：下一拍 opened 第 1 轮，新会话、新 owner，开场句正常');
  console.log('\n结论：强制停 → 恢复（面板上的「重跑这一轮」）= 同一轮用新会话重跑。');
} finally {
  workspace.cleanup();
}
