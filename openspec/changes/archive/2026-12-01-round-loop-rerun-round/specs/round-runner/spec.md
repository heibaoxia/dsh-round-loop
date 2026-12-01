# Spec Delta

## MODIFIED Requirements

### Requirement: 会话非活动后的文档对齐必须可判定

当会话被宿主报告为 `active: false` 或明确不存在时，监测 MUST 重新读取任务文档并按当前状态给出对齐结果：文档已进入下一轮 `ready`、`done` 或 `blocked` 时按文档阶段展示；文档仍为 `running` 且绑定该会话时 MUST 标记为“文档与会话未对齐”；文档为 `worked` 或 `closing` 时 MUST 显示为正常收尾等待阶段，不得仅凭会话非活动判定未对齐。`active: false` 只表示当前没有活动 Agent，不证明持久化会话永久停止。会话状态读取失败或无法确认时 MUST 标记为“会话状态未知”，不得直接当作停止。

监测本身 MUST NOT 自动改状态、自动重开会话或自动重试。由人从面板点击「重跑这一轮」时，其效果 MUST 等价于对这份文档依次调用既有的 `stop(force)` 与 `resume`：先写 `blocked(human-force-stop)`（同一次写入清掉 `session` / `stopAfter` / `wait` / `activeSince`，轮号不加），再写 `ready`；下一拍按既有规则用新会话重跑被放弃的那一轮。

#### Scenario: 上一轮会话不活动且文档等待下一轮

- **WHEN** 上一轮会话变为 `active: false`，文档已清掉当前会话并处于下一轮 `ready`
- **THEN** 对照结果显示“上一轮会话不再活动，等待下一轮”，并判定文档状态正常

#### Scenario: 会话不活动且文档已完成

- **WHEN** 会话变为 `active: false`，文档状态为 `done`
- **THEN** 对照结果显示“已完成”，并判定为正常终态

#### Scenario: 工作回合结束后等待插件收尾

- **WHEN** 文档状态为 `worked` 或 `closing`，对应会话为 `active: false`
- **THEN** 对照结果显示“等待静默 / 收尾处理中”，不把它标记为文档与会话未对齐，等待现有收尾事务推进文档

#### Scenario: 会话不活动但文档仍在当前轮

- **WHEN** 会话变为 `active: false`，文档仍保存相同会话且状态为 `running`
- **THEN** 对照结果显示“文档与会话未对齐”，但监测 MUST NOT 自动改状态、重开会话或重试

#### Scenario: 人从面板一键重跑

- **WHEN** 文档 `running`、绑定会话未活动，人点了面板上的「重跑这一轮」
- **THEN** 先写 `blocked(human-force-stop)`，再写 `ready`；下一拍用新会话重跑同一轮，旧会话没有收到任何消息

#### Scenario: 会话状态读取失败

- **WHEN** DSH 返回暂时性错误或无法确认该会话是否活动
- **THEN** 对照结果显示“会话状态未知”，文档状态保持原样，监测不得把未知当作停止
