# Proposal

## Why

上一版把「停」收成了唯一一种软停：这一轮照常收完，下一轮不开。这在正常轮次里是对的，但它默认了一个前提 —— 这一轮总会自己收尾。前提不成立时，「停」就完全失效：

- 这一轮的会话被删掉了（人清侧栏、宿主丢了会话、换机器），文档还停在 `running`，绑定的 `session` 已经不存在；
- 没有人会把 `state` 再写成 `worked`，收尾事务永远不触发，`stopAfter` 永远排在那里；
- 插件只会等 `maxRoundMinutes`（默认 360 分钟）之后写 `round-timeout`。在这之前点「停」，得到的是「已经排上了，等它自己收尾，不用再点」；
- 想立刻停手只剩「手动改文档状态」或「去会话里操作」，两样都不会的人（面板用户）无路可走。

实测就是这样：一份刚格式化、刚点开始、会话随即被删掉的计划停在 `running + stopAfter`，面板一直显示「已排：这一轮收完就停」。

## What Changes

- 新增第二种停法「强制停」：`stop` 加一个布尔 `force`；面板在跑着三态另给一个次要入口。强制停不等这一轮收尾，立刻把状态写成 `blocked(human-force-stop)`，并清掉绑定的 `session`、`wait`、`stopAfter` 与进行中标记。
- 强制停**不碰会话**：不取消、不发消息、不打断。它只是不再等这一个会话。原来的对话如果还活着，它写进文档的东西仍按「文档是唯一真相」处理。
- 强制停**不做收尾**：不归档已勾项、不加轮号、不写「这一轮做了什么」的记录，只在 `## 轮次记录` 追加一行「人强制停止」。清单、目标、正文逐字保留；下一轮从这份文档现在的样子接着跑。
- 强制停之后的文档就是普通的 `blocked`：点「恢复」→ `ready`，下一拍照常开一轮，用的是新的会话。
- 补一条开轮守卫：会话建好、写「绑定会话」那一次比较交换失败时，MUST NOT 发开场句 —— 免得强制停与开轮撞车时又开出一个文档里没人记着的对话。
- 软停不变：默认 `stop` 仍然是「这一轮照常收完，下一轮不开」。

明确不做：

- 不做打断会话的「取消」。
- 不做全局「停用插件」开关；那是 `plugin_manager` 的事。
- 不改六个状态的转移表、不改 `done` 三票、不改收尾判定、不新增文档字段。

## 「一轮」的边界与停止条件

边界不变：开场句发出 → 会话安静且文档被写成 `worked` → 收尾事务（归档已勾项、追加轮次记录、推进状态）。

停止条件只多一行（其余原样）：

| 停法 | 什么时候生效 | 这一轮 | 文档里 |
|---|---|---|---|
| 本轮结束后停（默认） | 收尾事务那一刻；`ready` 时是按下那一刻 | 正常收完：归档、判进展、写轮次记录 | 本该写 `ready` 时改写 `blocked(human-stop)` |
| 强制停（`force`） | 跑着三态按下那一刻 | 作废：不等收尾、不归档、不加轮号 | `blocked(human-force-stop)`；`session` / `wait` / `stopAfter` 清掉 |

## Capabilities

### New Capabilities

无。这次只改既有能力的停止语义、工具参数与面板入口。

### Modified Capabilities

- `round-runner`: 新增「强制停」这条停止出口（写 `blocked(human-force-stop)`、清绑定、不做收尾、不碰会话），并给「先写状态后开对话」补一条绑定失败不投话的守卫。
- `round-tool`: `stop` 增加 `force` 参数，说明两种停法的差别与返回。
- `round-panel`: 跑着三态在「停」下面加一个次要入口「强制停」（要确认），并说明它不打断会话。

## Impact

- `lib/runner.mjs`：`stop(docPath, { force })`；强制停写 `blocked(human-force-stop)`（清 `session` / `wait` / `stopAfter` / `activeSince`，保留 `active` 作轮号，`round` 不加）并追加一行；`openRound()` 绑定会话的写入失败时不再发开场句。
- `lib/core/reasons.mjs`：新原因码 `human-force-stop` 与「下一步」文案。
- `lib/index.js`：工具 `stop` 透传 `force`，schema 与动作说明各加一句；`/action` 的 `stop` 透传 `force`。
- `lib/client.js`：跑着三态多一个「强制停」次要按钮与确认行；软停的说明行不变。
- `test/`：`stops.test.mjs`（四种状态、会话不动、清单与正文不动、之后 tick 不再开轮）、`open-round.test.mjs`（绑定失败不发开场句）、`routes.test.mjs`、`tool-actions.test.mjs`、`panel-status.test.mjs`。
- 文档：`README.md` 的停止条件表、主按钮段、工具表各补几句。
- 不动：CLI、六个状态的转移表、收尾判定、`done` 三票、文档格式（不新增字段）。
