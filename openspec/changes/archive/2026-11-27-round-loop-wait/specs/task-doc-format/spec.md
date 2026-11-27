# Spec Delta

## ADDED Requirements

### Requirement: 外部等待字段

状态块 MAY 包含可选字段 `wait`，值是执行方写的一条命令。写它的 MUST 是执行方（本轮会话）；插件 MUST NOT 自己生成、补全或改写这条命令。`wait` 只影响 `worked` 之后什么时候发收尾句，MUST NOT 参与「这一轮有没有推进」「清单是否清空」「能不能写 `done`」的任何判定。`check` MUST 忽略它的值，MUST NOT 因为它而改变退出码；缺失或为空 MUST 等价于「不等」。收尾事务 MUST 清掉这个字段，MUST NOT 让它出现在下一轮。

#### Scenario: 没有 wait 字段

- **WHEN** 一份 `format: 2` 文档的状态块里没有 `wait`
- **THEN** `check` 退出码 0，runner 按原有规则在静默窗之后发收尾句

#### Scenario: wait 写了怪值

- **WHEN** 状态块写 `wait: 随便一句话`
- **THEN** `check` 仍然退出码 0（它是可执行命令，不是格式字段），由 runner 在 `worked` 之后按退出码判定

#### Scenario: 插件不替人写

- **WHEN** 一轮收尾事务结束、文档进入下一轮
- **THEN** 新状态块里没有 `wait` 字段，执行方必须在下一轮自己重新声明

#### Scenario: wait 不影响完成判定

- **WHEN** 状态是 `worked`，`wait` 命令一直退出 0，但清单两个累计量都没有增加
- **THEN** runner 仍然判 `false-done`，不因为 `wait` 满足就放行
