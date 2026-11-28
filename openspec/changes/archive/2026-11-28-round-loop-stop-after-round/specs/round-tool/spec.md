# Spec Delta

## REMOVED Requirements

### Requirement: stop 只停不加锁

**Reason**: 这条要求让 `stop` 立刻写 `blocked`、同时「允许那一轮自然结束」。两件事叠在一起的结果是既没停住工作（回合继续跑），也守不住状态（那一轮写成 `worked` 之后 loop 又转起来，实测能一路走回 `ready`）。想真正停手只剩「取消那一轮」，那会把文档留在半路，最难恢复。

**Migration**: `stop` 改成「本轮结束后停」：这一轮照常收完，下一轮不开。`cancel` 选项移除，要打断当前回合请直接在那个会话里操作。停住之后用 `resume` 恢复，已归档的活不丢。

## ADDED Requirements

### Requirement: stop 排本轮结束后停

`stop` MUST 只表达一种停法：这一轮照常收完，下一轮不开。它 MUST NOT 删除会话、MUST NOT 清理 `## 轮次记录`、MUST NOT 取消正在跑的那一轮。

- 状态是 `running` / `worked` / `closing` 时，`stop` MUST 只给状态块加上 `stopAfter`，MUST NOT 改状态、MUST NOT 追加轮次记录、MUST NOT 改动轮号与两个进度基线。这一轮已经 `worked` 且声明了 `wait` 时，MUST 把清掉 `wait` 与加上 `stopAfter` 在同一次写入里完成（排了停就不必再等外部事件）。
- 状态是 `ready` 时（没有正在跑的轮次），`stop` MUST 立刻写 `blocked(human-stop)`，并在 `## 轮次记录` 追加一行。
- 状态是 `blocked` 或 `done` 时，`stop` MUST 只回一句说明，MUST NOT 写盘。
- 同一个动作重复调用 MUST 只回「已经排上了」，MUST NOT 重复写盘。

`stop` 的返回 MUST 说清「第几轮」「排上了还是已经停住」「接下来等谁」三件事。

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
