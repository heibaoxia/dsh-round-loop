// 示例验收（任务 1.1 / 1.2 / 2.1）：两个「照抄就能跑」的探针真跑一遍。
//
// 不 mock 退出码：起的是真子进程，标记文件与归档目录都是盘上的东西，退出码就是子进程自己的。
// 两个脚本从 docs/examples/ 拷进临时工作区的 tools/ 再跑——与 docs/wait.md 里让人抄的路径形状一致
// （命令都在工作区根目录下执行，插件也是这么跑 wait 的）。

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, tempWorkspace } from './helpers.mjs';

const EXAMPLES = path.join(ROOT, 'docs', 'examples');

/** 演示工作区：脚本抄进 tools/，其余全是临时目录里的东西。 */
function workspace() {
  const dir = tempWorkspace();
  fs.mkdirSync(path.join(dir.dir, 'tools'), { recursive: true });
  fs.copyFileSync(path.join(EXAMPLES, 'wait-demo.mjs'), path.join(dir.dir, 'tools', 'wait-demo.mjs'));
  fs.copyFileSync(path.join(EXAMPLES, 'wait-changes.mjs'), path.join(dir.dir, 'tools', 'wait-changes.mjs'));
  return dir;
}

/** 跑一个示例：cwd 固定在工作区根，ROUND_STARTED_MS 默认不存在（插件没给就是这样）。 */
function run(workspaceDir, script, args = [], env = {}) {
  const clean = { ...process.env };
  delete clean.ROUND_STARTED_MS;
  delete clean.ROUND_DOC;
  Object.assign(clean, env);
  const result = spawnSync(process.execPath, [path.join('tools', script), ...args], {
    cwd: workspaceDir,
    encoding: 'utf8',
    env: clean,
  });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** 把 mtime 拨到某一刻（毫秒时间戳 → Date，utimes 收 Date）。 */
function setMtime(target, ms) {
  const when = new Date(ms);
  fs.utimesSync(target, when, when);
}

// ---------- wait-demo：1 → 0、新鲜度、参数 ----------

test('wait-demo：标记不存在退 1，创建之后退 0', () => {
  const dir = workspace();
  try {
    const before = run(dir.dir, 'wait-demo.mjs');
    assert.equal(before.code, 1, JSON.stringify(before));
    assert.match(before.stdout, /还在等/);
    assert.match(before.stdout, /\.wait-demo/);

    fs.writeFileSync(path.join(dir.dir, '.wait-demo'), '');
    const after = run(dir.dir, 'wait-demo.mjs');
    assert.equal(after.code, 0, JSON.stringify(after));
    assert.match(after.stdout, /已满足/);

    // 只读、幂等：删掉标记就回到「还没满足」，脚本自己不改盘。
    fs.rmSync(path.join(dir.dir, '.wait-demo'));
    assert.equal(run(dir.dir, 'wait-demo.mjs').code, 1);
  } finally {
    dir.cleanup();
  }
});

test('wait-demo：早于本轮开始的标记不算（历史残留让条件瞬间成立是 bug）', () => {
  const dir = workspace();
  try {
    const marker = path.join(dir.dir, '.wait-demo');
    fs.writeFileSync(marker, '');
    const now = Date.now();
    setMtime(marker, now - 60 * 60_000); // 一小时前留下的
    const started = String(now - 5 * 60_000); // 本轮 5 分钟前开始

    const old = run(dir.dir, 'wait-demo.mjs', [], { ROUND_STARTED_MS: started });
    assert.equal(old.code, 1, JSON.stringify(old));
    assert.match(old.stdout, /不算这一轮/);

    setMtime(marker, now); // 这一轮开始之后再碰一次：算
    assert.equal(run(dir.dir, 'wait-demo.mjs', [], { ROUND_STARTED_MS: started }).code, 0);
  } finally {
    dir.cleanup();
  }
});

test('wait-demo：mtime 正好等于本轮开始时退 0（判据是 >=，不是 >）', () => {
  const dir = workspace();
  try {
    const marker = path.join(dir.dir, '.wait-demo');
    fs.writeFileSync(marker, '');
    setMtime(marker, Date.now() - 60_000);
    const exact = String(fs.statSync(marker).mtimeMs);
    const result = run(dir.dir, 'wait-demo.mjs', [], { ROUND_STARTED_MS: exact });
    assert.equal(result.code, 0, JSON.stringify({ result, exact }));
  } finally {
    dir.cleanup();
  }
});

test('wait-demo：--marker 只认给出的那个路径', () => {
  const dir = workspace();
  try {
    fs.mkdirSync(path.join(dir.dir, 'custom'), { recursive: true });
    fs.writeFileSync(path.join(dir.dir, 'custom', 'ready.flag'), '');
    // 默认标记不存在：不带参数仍退 1。
    assert.equal(run(dir.dir, 'wait-demo.mjs').code, 1);
    const marked = run(dir.dir, 'wait-demo.mjs', ['--marker', path.join('custom', 'ready.flag')]);
    assert.equal(marked.code, 0, JSON.stringify(marked));
    assert.match(marked.stdout, /ready\.flag/);
  } finally {
    dir.cleanup();
  }
});

test('wait-demo：参数不认识退 2（参数错不能静默等到超时）', () => {
  const dir = workspace();
  try {
    const unknown = run(dir.dir, 'wait-demo.mjs', ['--nope']);
    assert.equal(unknown.code, 2, JSON.stringify(unknown));
    assert.match(unknown.stderr, /不认识的参数/);
    assert.match(unknown.stderr, /用法/);

    assert.equal(run(dir.dir, 'wait-demo.mjs', ['--marker']).code, 2);
    assert.equal(run(dir.dir, 'wait-demo.mjs', ['--marker', '--nope']).code, 2);
  } finally {
    dir.cleanup();
  }
});

test('wait-demo：ROUND_STARTED_MS 读不到按 0 算（空串 / 乱写 / 没给都一样）', () => {
  const dir = workspace();
  try {
    const marker = path.join(dir.dir, '.wait-demo');
    fs.writeFileSync(marker, '');
    setMtime(marker, Date.now() - 60 * 60_000);
    for (const value of ['', 'not-a-number', undefined]) {
      const env = value === undefined ? {} : { ROUND_STARTED_MS: value };
      const result = run(dir.dir, 'wait-demo.mjs', [], env);
      assert.equal(result.code, 0, `ROUND_STARTED_MS=${String(value)} → ${JSON.stringify(result)}`);
    }
  } finally {
    dir.cleanup();
  }
});

// ---------- wait-changes：归档列表、名字匹配、新鲜度、参数 ----------

function archiveDir(dir, name) {
  const target = path.join(dir.dir, 'openspec', 'changes', 'archive', name);
  fs.mkdirSync(target, { recursive: true });
  return target;
}

test('wait-changes：没给参数、读不到归档目录都退 2', () => {
  const dir = workspace();
  try {
    const none = run(dir.dir, 'wait-changes.mjs');
    assert.equal(none.code, 2, JSON.stringify(none));
    assert.match(none.stderr, /至少给一个 change/);

    const missing = run(dir.dir, 'wait-changes.mjs', ['demo-change']);
    assert.equal(missing.code, 2, JSON.stringify(missing));
    assert.match(missing.stderr, /读不到归档目录/);
  } finally {
    dir.cleanup();
  }
});

test('wait-changes：名字相等、或以 -<change> 结尾都算这个 change 归档了', () => {
  const dir = workspace();
  try {
    archiveDir(dir, 'exact-change');
    archiveDir(dir, '2026-11-27-dated-change');
    const result = run(dir.dir, 'wait-changes.mjs', ['exact-change', 'dated-change']);
    assert.equal(result.code, 0, JSON.stringify(result));
    assert.match(result.stdout, /已满足/);
  } finally {
    dir.cleanup();
  }
});

test('wait-changes：一个没归档就退 1，全部归档才退 0', () => {
  const dir = workspace();
  try {
    archiveDir(dir, '2026-11-27-one');
    const partial = run(dir.dir, 'wait-changes.mjs', ['one', 'two']);
    assert.equal(partial.code, 1, JSON.stringify(partial));
    assert.match(partial.stdout, /还在等：two/);

    archiveDir(dir, '2026-11-27-two');
    assert.equal(run(dir.dir, 'wait-changes.mjs', ['one', 'two']).code, 0);
  } finally {
    dir.cleanup();
  }
});

test('wait-changes：早于本轮开始的归档不算（历史归档不许让条件瞬间成立）', () => {
  const dir = workspace();
  try {
    const target = archiveDir(dir, '2026-11-27-demo-change');
    const now = Date.now();
    setMtime(target, now - 60 * 60_000);
    const started = String(now - 5 * 60_000);

    const old = run(dir.dir, 'wait-changes.mjs', ['demo-change'], { ROUND_STARTED_MS: started });
    assert.equal(old.code, 1, JSON.stringify(old));

    setMtime(target, now);
    assert.equal(run(dir.dir, 'wait-changes.mjs', ['demo-change'], { ROUND_STARTED_MS: started }).code, 0);
  } finally {
    dir.cleanup();
  }
});

test('wait-changes：选项一律算参数错，退 2', () => {
  const dir = workspace();
  try {
    const result = run(dir.dir, 'wait-changes.mjs', ['--help']);
    assert.equal(result.code, 2, JSON.stringify(result));
    assert.match(result.stderr, /不认识的参数/);
    assert.match(result.stderr, /只收 change 名字/);
  } finally {
    dir.cleanup();
  }
});

// ---------- 文档与规格不漂移 ----------

test('走查文档：五步各有一条「你应该看到什么」，README 指到 docs/wait.md', () => {
  const walkthrough = fs.readFileSync(path.join(ROOT, 'docs', 'wait.md'), 'utf8');
  const steps = walkthrough.split('\n').filter((line) => line.includes('你应该看到什么'));
  assert.ok(steps.length >= 5, `docs/wait.md 里只有 ${steps.length} 处「你应该看到什么」`);
  assert.match(walkthrough, /docs\/examples\/wait-demo\.mjs/);
  assert.match(walkthrough, /docs\/examples\/wait-changes\.mjs/);
  assert.match(walkthrough, /ROUND_STARTED_MS/);

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /想先看看等起来长什么样/);
  assert.match(readme, /\[.*\]\(docs\/wait\.md\)/);

  for (const script of ['wait-demo.mjs', 'wait-changes.mjs']) {
    const source = fs.readFileSync(path.join(EXAMPLES, script), 'utf8');
    assert.match(source, /用法/, `${script} 的文件头要写用法`);
    assert.match(source, /退出码/, `${script} 的文件头要写三档退出码`);
    assert.match(source, /ROUND_STARTED_MS/, `${script} 的文件头要写 ROUND_STARTED_MS`);
  }
});
