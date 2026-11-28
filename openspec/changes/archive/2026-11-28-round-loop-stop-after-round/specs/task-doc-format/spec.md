# Spec Delta

## ADDED Requirements

### Requirement: 本轮结束后停字段

状态块 MAY 包含可选字段 `stopAfter`，表示「这一轮照常收完就停，下一轮不开」。写它的 MUST 是插件（人按「停」时），执行方 MUST NOT 写它；值只作为「排没排」的开关，插件 MUST 把非空当排上、缺失当没排。

`stopAfter` 只影响收尾事务那一刻写 `ready` 还是写 `blocked(human-stop)`，MUST NOT 参与「这一轮有没有推进」「清单是否清空」「能不能写 `done`」「要不要发收尾句」的任何判定。`check` MUST 忽略它，MUST NOT 因为它改变退出码或产生警告。收尾事务（写 `ready` / `done` / `blocked`）MUST 清掉这个字段，MUST NOT 让它出现在下一轮；写 `running` / `worked` / `closing` 时 MUST 原样保留它。

#### Scenario: 没有 stopAfter 字段

- **WHEN** 一份 `format: 2` 文档的状态块里没有 `stopAfter`
- **THEN** 收尾事务写完照旧进下一轮，行为与以前一样

#### Scenario: 排上之后这一轮收完

- **WHEN** 状态块里 `stopAfter: 1`，这一轮收尾判定本该写 `ready`
- **THEN** 状态写 `blocked(human-stop)`，同一次写入里 `stopAfter` 已经被清掉

#### Scenario: 这一轮中间写盘不丢字段

- **WHEN** 插件把状态从 `running` 写成 `worked`，状态块里本来有 `stopAfter`
- **THEN** 写完的状态块里 `stopAfter` 还在，后面的收尾仍然会停

#### Scenario: 不影响判定

- **WHEN** 状态块里有 `stopAfter`，而这一轮清单一行没动
- **THEN** 收尾照样判 `blocked(false-done)`，不因为排了停就算「正常收完」
