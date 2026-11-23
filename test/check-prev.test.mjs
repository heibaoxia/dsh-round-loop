// check --prev：活跃清单与归档区当成一个条目多重集比身份。
//
// 验收任务 5.3：能识别合法归档转移，也能抓住替换与「新增已勾」。

import test from 'node:test';
import assert from 'node:assert/strict';

import { fileFootprint, readFile, runCli, taskDoc, tempWorkspace, writeFile } from './helpers.mjs';

function pair(workspace, prevOptions, nextOptions) {
  const prev = workspace.path('prev.md');
  const next = workspace.path('next.md');
  writeFile(prev, taskDoc(prevOptions));
  writeFile(next, taskDoc(nextOptions));
  return { prev, next };
}

test('合法归档转移：退出 0', () => {
  const workspace = tempWorkspace();
  try {
    const { prev, next } = pair(
      workspace,
      { items: ['- [x] 一', '- [x] 二', '- [x] 三', '- [ ] 四', '- [ ] 五'], archive: [] },
      { items: ['- [ ] 四', '- [ ] 五'], archive: ['- 一', '- 二', '- 三'] },
    );
    const result = runCli(['check', next, '--prev', prev]);
    assert.equal(result.code, 0, result.stderr);
  } finally {
    workspace.cleanup();
  }
});

test('归档条目被替换：退出 2，指出未授权替换', () => {
  const workspace = tempWorkspace();
  try {
    const { prev, next } = pair(
      workspace,
      { items: ['- [ ] 四'], archive: ['- 实现导出'] },
      { items: ['- [ ] 四'], archive: ['- 处理导出'] },
    );
    const result = runCli(['check', next, '--prev', prev]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /归档内容发生未授权替换/);
    assert.match(result.stderr, /实现导出/);
  } finally {
    workspace.cleanup();
  }
});

test('新增一条已勾项：退出 2，要求从未勾开始', () => {
  const workspace = tempWorkspace();
  try {
    const { prev, next } = pair(
      workspace,
      { items: ['- [x] 一'] },
      { items: ['- [x] 一', '- [x] 二（新加的）'] },
    );
    const result = runCli(['check', next, '--prev', prev]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /新增的活跃条目必须从未勾状态开始/);
  } finally {
    workspace.cleanup();
  }
});

test('旧已勾项也可以留在活跃清单里：退出 0', () => {
  const workspace = tempWorkspace();
  try {
    const { prev, next } = pair(
      workspace,
      { items: ['- [x] 一', '- [ ] 二'] },
      { items: ['- [x] 一', '- [x] 二'] },
    );
    const result = runCli(['check', next, '--prev', prev]);
    assert.equal(result.code, 0, result.stderr);
  } finally {
    workspace.cleanup();
  }
});

test('check --prev 只读：两份文档的字节与 mtime 都不变', () => {
  const workspace = tempWorkspace();
  try {
    const { prev, next } = pair(
      workspace,
      { items: ['- [x] 一', '- [ ] 二'] },
      { items: ['- [ ] 二'], archive: ['- 一'] },
    );
    const beforePrev = fileFootprint(prev);
    const beforeNext = fileFootprint(next);
    assert.equal(runCli(['check', next, '--prev', prev]).code, 0);
    assert.deepEqual(fileFootprint(prev), beforePrev);
    assert.deepEqual(fileFootprint(next), beforeNext);
    assert.match(readFile(next), /## 已归档/);
  } finally {
    workspace.cleanup();
  }
});
