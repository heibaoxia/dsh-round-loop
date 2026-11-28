# Tasks

## 1. 状态块字段与转移清理（lib/core）

- [x] 1.1 `transition()` 在写 `ready` / `done` / `blocked` 时顺手删掉 `extras.stopAfter`（与现在删 `wait` 同一行），写 `running` / `worked` / `closing` 时保留它。
  验收：`node --test test/transition.test.mjs`（新增断言：三条目标会清、三条中间态会留）
- [x] 1.2 `runner.writeState()` 透传 `progressBaseline` / `archiveHash` 到 `setStateDocument()`（现在只透传 `baseline`），保证 `running → running` 的写入不刷新这一轮的进展基线。
  验收：`node --test test/state-block.test.mjs`（新增断言：写 `running → running` 且显式给基线时两个字段逐字不变）

## 2. 停 = 排「本轮结束后停」（lib/runner.mjs 的 `stop()`）

- [x] 2.1 跑着三态（`running` / `worked` / `closing`）：只写 `extras.stopAfter: 1`，状态、轮号、两个基线、`## 轮次记录` 都不动；`worked` 且这一轮有 `wait` 时把 `wait: null` 放进同一次写入。回话写清「第几轮收完就停」。
  验收：`node --test test/stops.test.mjs`（新增：状态仍是原状态、`stopAfter` 在、`progressBaseline` 与写入前逐字相同、轮次记录没多行、`calls.cancel` 为空）
- [x] 2.2 `ready`：立刻写 `blocked(human-stop)` 并追加一行轮次记录（没有正在跑的轮次）。
  验收：`node --test test/stops.test.mjs`
- [x] 2.3 `blocked` / `done` / 已经排过停：只回一句说明，文件一个字节都不写。
  验收：`node --test test/stops.test.mjs`
- [x] 2.4 CAS 输掉（收尾事务正好在写）：重读一次再判，状态已变成 `ready` 就立刻 `blocked`、变成 `done` 就回话；最多试两次。
  验收：`node --test test/stops.test.mjs`（新增：用假 Host 让第一次写入撞上状态变化，第二次落到 `blocked`）
- [x] 2.5 删掉 `stop()` 的 `cancel` 分支（`controller.cancel` 不再有任何调用点）。
  验收：`rg -n "cancel" lib/runner.mjs` 无命中；`node --test test/stops.test.mjs`

## 3. 收尾事务里生效（lib/runner.mjs 的 `writeCloseTransaction()`）

- [x] 3.1 判定结果是 `ready` 且状态块有 `stopAfter` 时，改写成 `blocked(human-stop)`：`round` 记成这一轮已收完，已勾项的归档、轮次记录、`stopAfter` 清除在同一次原子写里完成。
  验收：`node --test test/runner-auto-archive.test.mjs test/stops.test.mjs`（新增：归档 1 项、`round` = 这一轮、状态 `blocked`、`stopAfter` 已清、`## 轮次记录` 只有一行）
- [x] 3.2 判定结果是 `done`、或原因更具体（`false-done` / `progress-regression` / `idle-rounds` / `gate-failed`）时忽略 `stopAfter`，原因保持原样。
  验收：`node --test test/runner-auto-archive.test.mjs`

## 4. 快照、路由与工具（lib/index.js）

- [x] 4.1 `snapshot()` 多发一个布尔 `stopAfter`（取 `extras.stopAfter`），面板不认识 extras。
  验收：`node --test test/routes.test.mjs`
- [x] 4.2 `/action` 的 `stop` 不再透传 `cancel`（只带 `doc`），返回 `snapshot.stopAfter`。
  验收：`node --test test/routes.test.mjs`
- [x] 4.3 工具 `round_loop`：`stop` 的 schema 去掉 `cancel`，动作说明改成「排本轮结束后停」，返回文本照旧是给人看的中文。
  验收：`node --test test/tool-actions.test.mjs test/tool-register.test.mjs`

## 5. 面板（lib/client.js）

- [x] 5.1 跑着三态在「停」按钮下面渲染一行说明：没排 = 「这一轮照常收完，然后停住，不打断当前这一轮」；排上 = 「已排：这一轮收完就停，不再开下一轮」。排没排只读快照 `stopAfter`。
  验收：`node --test test/panel-status.test.mjs`（新增：三种状态都有这行、排上后文案变了）
- [x] 5.2 `ready` / `blocked` / `done` 不渲染这行说明；「停」仍然只在跑着三态出现，主按钮位仍然只有一个按钮。
  验收：`node --test test/panel-status.test.mjs test/panel-isolation.test.mjs`

## 6. 文档

- [x] 6.1 `README.md`：停止条件表「人点停」一行改成「本轮结束后停」；主按钮段补「停 = 这一轮收完就停，不打断」与那一行说明；工具表 `stop` 一行去掉 `cancel`、写清软停语义；写清恢复路径（停住后点恢复，已归档的活不重做）。
  验收：`rg -n "本轮结束后停" README.md` 有命中，且停止条件表里那一行写的是软停。

## 7. 全量回归

- [x] 7.1 `node --test test/*.test.mjs` 全绿（Windows 下逐文件跑，避免命令行过长）。
  验收：`node --test test/*.test.mjs`
