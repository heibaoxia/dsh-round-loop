# Spec Delta

## MODIFIED Requirements

### Requirement: stop 排本轮结束后停

`stop` MUST 默认表达一种停法：这一轮照常收完，下一轮不开。默认调用 MUST NOT 删除会话、MUST NOT 清理 `## 轮次记录`、MUST NOT 取消正在跑的那一轮。

- 状态是 `running` / `worked` / `closing` 时，`stop` MUST 只给状态块加上 `stopAfter`，MUST NOT 改状态、MUST NOT 追加轮次记录、MUST NOT 改动轮号与两个进度基线。这一轮已经 `worked` 且声明了 `wait` 时，MUST 把清掉 `wait` 与加上 `stopAfter` 在同一次写入里完成（排了停就不必再等外部事件）。
- 状态是 `ready` 时（没有正在跑的轮次），`stop` MUST 立刻写 `blocked(human-stop)`，并在 `## 轮次记录` 追加一行。
- 状态是 `blocked` 或 `done` 时，`stop` MUST 只回一句说明，MUST NOT 写盘。
- 同一个动作重复调用 MUST 只回「已经排上了」，MUST NOT 重复写盘。

`stop` 的返回 MUST 说清「第几轮」「排上了还是已经停住」「接下来等谁」三件事。

`stop` 接受可选布尔 `force`，用来在「这一轮已经不可能自己收尾」时立刻停住（会话被删、卡死、找不回来）：

- `force: true` 且状态是 `running` / `worked` / `closing` 时，`stop` MUST 立刻写 `blocked(human-force-stop)`，并在同一次写入里清掉 `session`、`wait`、`stopAfter`、`activeSince`（保留 `active` 记下被放弃的轮号，`round` 不加）；MUST NOT 等这一轮收尾、MUST NOT 归档已勾项、MUST NOT 发消息、MUST NOT 取消会话。
- `force: true` 且状态是 `ready` 时 MUST 按默认 `ready` 分支处理（立刻写 `blocked(human-stop)`）；`blocked` / `done` 时 MUST 只回话、MUST NOT 写盘。
- `force: true` 的返回 MUST 说清三件事：这一轮被放弃（不归档、不加轮号）、原来的会话没有被动过、点「恢复」会用新会话重跑这一轮。

#### Scenario: 跑着的时候排停

- **WHEN** 第二轮 `running` 时调用 `stop`
- **THEN** 状态仍是 `running`，状态块多一行 `stopAfter`，`## 轮次记录` 没多行；这一轮收尾时写 `blocked(human-stop)`

#### Scenario: 排停不打断这一轮

- **WHEN** 第二轮 `running` 时调用 `stop`，之后这一轮继续勾清单、写 `worked`
- **THEN** 收尾事务照常跑完，只是不写 `ready`；会话没被取消，`## 轮次记录` 里这一轮的行照旧

#### Scenario: 等外部事件时排停

- **WHEN** 状态是 `worked`，状态块里还有没满足的 `wait`，此时调用 `stop`
- **THEN** `stopAfter` 与清掉 `wait` 一次写入，这一轮不再等外部事件，直接进收尾

#### Scenario: 还没开跑时排停

- **WHEN** 状态是 `ready` 时调用 `stop`
- **THEN** 立刻写 `blocked(human-stop)`，因为本来就没有正在跑的轮次

#### Scenario: 对已经停住的文件再停

- **WHEN** 状态是 `blocked` 时调用 `stop`
- **THEN** 返回「已经停着，要接着跑就恢复」，不重复写盘

#### Scenario: 重复排停

- **WHEN** 已经排了停，再调用一次 `stop`
- **THEN** 返回「已经排上了」，状态块一个字节都没变

#### Scenario: 会话来不了了，强制停

- **WHEN** 第 4 轮 `running`，绑定的会话已经被删除，人用 `force: true` 调用 `stop`
- **THEN** 立刻写 `blocked(human-force-stop)`：`session` 清空、`round` 仍是 3、清单与正文一字不改、轮次记录多一行；返回里说明这一轮被放弃、没有归档

#### Scenario: 强制停不碰会话

- **WHEN** 第 2 轮 `worked` 在等安静窗，人用 `force: true` 调用 `stop`
- **THEN** 状态是 `blocked`，插件没有调用取消、没有给会话发消息；之后那个会话写进文档的 `worked` 不会被当成收尾信号

#### Scenario: ready 时强制停

- **WHEN** 状态是 `ready`，人用 `force: true` 调用 `stop`
- **THEN** 与默认 `ready` 停法相同：立刻写 `blocked(human-stop)`，并追加一行轮次记录

#### Scenario: 已经停住时再强制停

- **WHEN** 状态是 `blocked`，人用 `force: true` 调用 `stop`
- **THEN** 返回「已经停着」，状态块一个字节都没变
