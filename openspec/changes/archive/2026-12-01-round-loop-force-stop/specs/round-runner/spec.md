# Spec Delta

## MODIFIED Requirements

### Requirement: ready 才开一轮，且先写状态后开对话

读到 `ready` 时，插件 MUST 先看此刻在不在当日工作时间窗口内。窗口外 MUST NOT 写 `running`、MUST NOT 建会话、MUST NOT 改文档，只等到窗口开始；窗口内才 MUST 先以比较交换的方式把状态写成 `running`（带 `expect: ready`、`owner`、`session` 占位），成功之后才 MAY 建会话与发开场句。比较交换失败时 MUST NOT 开任何对话。

会话建好之后，插件 MUST 再用一次比较交换把 `session` 写进状态块；这次写入失败时 MUST NOT 发开场句。文档保持失败前的状态，由下一拍按读到的状态决定动作。

#### Scenario: 两个 Host 同时看到 ready

- **WHEN** 两个 Host 实例在同一拍读到 `ready`，且此刻在窗口内
- **THEN** 只有一个写入成功并开会话，另一个读到 `running` 后只做等待

#### Scenario: 写状态失败

- **WHEN** 写入 `running` 时文件被占用而失败
- **THEN** 不建会话、不发消息，下一拍重试；连续失败超过 60 秒写 `blocked`（原因：写不进文档）

#### Scenario: 窗口外读到 ready

- **WHEN** 状态是 `ready`，现在是 15:00，今天的工作日窗口是 12:00-13:50 与 18:00-23:30
- **THEN** 状态块一个字节不变，不建会话；18:00 之后的第一拍才写 `running` 并开第 N 轮

#### Scenario: 窗口刚开始的那一拍

- **WHEN** 状态是 `ready`，现在刚好到 12:00:00
- **THEN** 这一拍按窗口内处理，正常写 `running` 并发开场句

#### Scenario: 绑定会话时文档已经被改写

- **WHEN** 会话已经建好，准备把 `session` 写进状态块时，文档已被别的动作写成 `blocked`（例如人刚点了「强制停」）
- **THEN** 不向这个会话发开场句，文档保持 `blocked`，下一拍不会开这一轮

## ADDED Requirements

### Requirement: 人强制停：立刻停住，放弃这一轮

`stop` 传 `force: true`（面板上的「强制停」）时，插件 MUST 立刻停住，MUST NOT 等这一轮收尾：

- 状态是 `running` / `worked` / `closing` 时，MUST 当场用比较交换把状态写成 `blocked(human-force-stop)`；MUST NOT 发收尾句、MUST NOT 归档已勾项、MUST NOT 增加 `round`、MUST NOT 跑终验命令。
- 状态是 `ready` 时 MUST 按软停的 `ready` 分支处理（立刻写 `blocked(human-stop)`）；`blocked` / `done` 时 MUST 只回话，MUST NOT 写盘。
- 同一次写入 MUST 清掉 `session`、`wait`、`stopAfter`、`activeSince`，并把被放弃的轮号留在 `active`（`round` 仍是已收完的轮数）；除状态块与 `## 轮次记录` 外，清单勾选、`## 目标`、正文 MUST 一字不改。`## 轮次记录` MUST 追加一行，写明人强制停、被放弃的轮号与写入前的状态。
- 强制停 MUST NOT 取消会话、MUST NOT 向会话发消息、MUST NOT 打断正在跑的回合：它只是不再等这个会话。
- 强制停之后 MUST 与其它 `blocked` 一样：插件 MUST NOT 自行恢复，恢复 MUST 由人显式 `resume`；恢复之后 MUST 继续用这份文档现在的清单与正文，轮号从被放弃的那一轮重新开始。

写错怎么发现：状态块的原因只要不是 `human-force-stop` 就是没写成；面板 MUST 显示「人强制停止」并给出被放弃的轮号。被放弃的会话如果还活着、之后又把文档写成 `worked`，因为 `session` 已清空，插件 MUST NOT 给那个会话发收尾句，也 MUST NOT 因此开下一轮（最多落到 `blocked(no-session)`）。

#### Scenario: 会话被删了，强制停

- **WHEN** 第 4 轮 `running`，绑定的会话已经被宿主删掉，人点「强制停」
- **THEN** 状态写 `blocked(human-force-stop)`，`session` 清空，`round` 仍是 3（这一轮没算收完），清单与正文一字不改，`## 轮次记录` 多一行；下一拍不再发任何消息

#### Scenario: 会话还活着时强制停

- **WHEN** 第 2 轮 `worked` 正在等安静窗，人点「强制停」
- **THEN** 状态立刻写 `blocked`，插件没有取消会话、也没有给它发消息；它之后把文档写成 `worked` 时，插件最多写 `blocked(no-session)`，不发收尾句、不开下一轮

#### Scenario: 恢复之后重跑被放弃的那一轮

- **WHEN** 强制停之后，人点「恢复」
- **THEN** 状态回 `ready`，下一拍开第 4 轮，用新会话；清单里已勾的项照旧有效

#### Scenario: 已经停着时再强制停

- **WHEN** 状态已经是 `blocked`，人再点「强制停」
- **THEN** 只回一句「已经停着」，文件一个字节都不写
