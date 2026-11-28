# Proposal

## Why

面板上只有一个「停」，点下去立刻把文档写成 `blocked(human-stop)`。这看起来是「停手」，实际上既停不住工作、也守不住状态：

1. 正在跑的那一轮**不会被打断**，它继续把自己干完。
2. 它干完会按自己的权限把状态写成 `worked`，插件下一拍照常发收尾句、照常收尾 —— 实测一路走回 `ready`，人叫停被这一轮自己推翻。
3. 想让它真的停住，就只剩「取消那一轮」这条路：打断正在写的对话，文档可能停在半路，恢复起来最麻烦。

人真正需要的其实只有一件事：**这一轮照常收完，下一轮不要开了**。这一轮已经做的活该归档的归档、该记账的记账，然后停在 `blocked` 等人；想接着跑就点「恢复」，一个字节的活都不会白费。这种方式最好恢复，所以只做这一种停法。

## What Changes

- **「停」改成「本轮结束后停」**：跑着的三种状态（`running` / `worked` / `closing`）按下它，MUST NOT 改状态、MUST NOT 打断当前这一轮，只给状态块加一行 `stopAfter`。这一轮照常收尾，本该写 `ready` 时改写成 `blocked(human-stop)`，不再开下一轮。
- **不会误停**：这一轮收尾判定如果是 `done`（清单清空了）或更具体的原因（假完成 / 进度回退 / 空转 / 终验没过），MUST 保留原判定，`stopAfter` 被忽略 —— 那些原因比「人叫停」更有信息量。
- **已经 `worked` 还在等外部事件时排停，顺手清掉这一轮的 `wait`**：排了停就不必再等那几个小时；这一轮立刻走收尾。
- **`ready` 时按停**：没有正在跑的轮次，立刻写 `blocked`（否则下一拍就开跑了）。
- **BREAKING：`stop` 不再有打断能力**：`cancel` 选项移除。要立刻停手就自己去会话里打断，插件不替人做这件难恢复的事。
- **不提供「取消这次停」按钮**：反悔的路径是「等这一轮收完 → 停住 → 点恢复」，只多一次点击，已归档的活不丢。
- **面板**：「停」按钮下面加一行说明（「按下后这一轮照常收完，然后停住；不打断当前这一轮」）；排上之后那一行变成「已排：这一轮收完就停，不再开下一轮」。

本轮明确不做：

- 不做硬停（取消正在跑的回合），也不做七天的第七个状态。
- 不加常驻开关「每轮都停」：软停只作用于当前这一轮，收完就消费掉。
- 不改六个状态的转移表、不改 `done` 三票、不改假完成 / 空转 / 终验 / 外部等待的判定。
- 不改 CLI（`bin/round-loop.mjs`）。

## 「一轮」的边界与停止条件

边界不变：开场句发出 → 会话安静且文档被写成 `worked` → 收尾事务（归档已勾项、追加轮次记录、推进状态）。

停止条件只改「人叫停」这一条，其余原样：

| 停法 | 什么时候生效 | 这一轮 | 文档里 |
|---|---|---|---|
| 本轮结束后停（唯一停法） | 这一轮收尾事务那一刻；`ready` 时是按下那一刻 | 正常收完：归档、判进展、写轮次记录 | 本该写 `ready` 时改写 `blocked(human-stop)` |

`stopAfter` 不参与任何判定：收尾先按原规则判「这一轮算不算干完了」，再决定写哪个状态。这一轮本来就要停（假完成 / 终验没过 / 空转）时，原因保留原样。

## Capabilities

### New Capabilities

无。这次只改既有能力的停止语义与面板入口。

### Modified Capabilities

- `round-runner`: 「人叫停」改成「本轮结束后停」；收尾事务在 `stopAfter` 存在时写 `blocked(human-stop)` 而不是 `ready`，且与归档同一次原子写。
- `round-panel`: 「停」按钮的语义改成排「本轮结束后停」，并多一行说明；跑着三态不再有打断。
- `round-tool`: `stop` 改成排「本轮结束后停」，移除 `cancel`。
- `task-doc-format`: 状态块新增可选字段 `stopAfter`（谁写、什么时候写、`check` 怎么对待、什么时候清掉）。

## Impact

- `lib/runner.mjs`：`stop()` 改成「`ready` → 立刻 blocked；跑着三态 → 排 `stopAfter`（`worked` 且挂了 `wait` 时一并清掉）；`blocked` / `done` → 只回话」；`writeState()` 透传 `progressBaseline` 与 `archiveHash`（排停不能顺手把这一轮的进展基线刷新掉）；`writeCloseTransaction()` 按 `stopAfter` 改写收尾判定；`snapshot()` 多发一个布尔 `stopAfter`。
- `lib/core/transition.mjs`：写 `ready` / `done` / `blocked` 时顺手清掉 `stopAfter`（与现在清 `wait` 同一处）。
- `lib/index.js`：工具 `stop` 去掉 `cancel`，说明改成软停；`/action` 的 `stop` 不再透传 `cancel`。
- `lib/client.js`：按钮下多一行说明，读快照里的 `stopAfter`。
- `test/`：`stops.test.mjs`（排停 / `ready` 直停 / 不打断 / 收尾改写、归档仍然发生）、`transition.test.mjs`、`state-block.test.mjs`、`routes.test.mjs`、`tool-actions.test.mjs`、`panel-status.test.mjs`。
- 文档：`README.md` 的停止条件表、面板主按钮段、工具表各补几句；`docs/` 不动。
- 不动：CLI、`lib/core/` 的解析 / 清单哈希 / 归档 / 终验判定、六个状态的转移表、配置格式。
