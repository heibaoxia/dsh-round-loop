# Spec Delta

## ADDED Requirements

### Requirement: 当前轮必须对照任务文档与对应会话

轮次监测 MUST 从任务文档当前状态块读取轮号、状态和 `session`，并读取该 `session` 的当前被动状态，生成同一轮的文档/会话对照结果。监测 MUST NOT 另存一份可以替代任务文档的轮次状态，也 MUST NOT 因为生成对照结果而写入任务文档。

#### Scenario: 文档与会话都在第一轮运行

- **WHEN** 文档当前轮号为 1、状态为 `running`，且状态块中的会话仍处于活动状态
- **THEN** 对照结果显示“第 1 轮运行中”，并标记文档与会话正常对齐

#### Scenario: 正在创建当前轮会话

- **WHEN** 文档状态为 `running`，当前轮号已写入，但 `session` 仍为空
- **THEN** 对照结果显示“正在创建本轮会话”，不得把短暂的无会话窗口判为未对齐

#### Scenario: 文档已经进入下一轮

- **WHEN** 上一轮会话不再活动后，收尾事务把文档推进到 `ready` 并把轮号推进到 2
- **THEN** 对照结果只把文档显示为“第 2 轮等待开始”，不得把上一轮会话继续显示为第 2 轮的当前会话

### Requirement: 活动会话不得被误报为停止

会话状态为 `active: true` 时，监测 MUST 将该会话视为未停止。会话的 `running` 标记、等待 Subagent、等待宿主输入、排队消息或其他待处理输入 MUST NOT 单独把会话判定为已停止；这些信息 MAY 作为运行中的细节展示。

#### Scenario: Agent 等待 Subagent

- **WHEN** 文档状态为 `running`，会话 `active: true`，并且会话正在等待 Subagent 或存在待处理队列
- **THEN** 对照结果仍显示“运行中”，不得显示“会话未活动”或“文档与会话未对齐”

#### Scenario: 会话等待宿主输入

- **WHEN** 会话 `active: true`，但被动状态包含待处理的人类问题、审批或其他输入
- **THEN** 对照结果仍显示“运行中”，并可附带“等待输入”细节

### Requirement: 会话非活动后的文档对齐必须可判定

当会话被宿主报告为 `active: false` 或明确不存在时，监测 MUST 重新读取任务文档并按当前状态给出对齐结果：文档已进入下一轮 `ready`、`done` 或 `blocked` 时按文档阶段展示；文档仍为 `running` 且绑定该会话时 MUST 标记为“文档与会话未对齐”；文档为 `worked` 或 `closing` 时 MUST 显示为正常收尾等待阶段，不得仅凭会话非活动判定未对齐。`active: false` 只表示当前没有活动 Agent，不证明持久化会话永久停止。会话状态读取失败或无法确认时 MUST 标记为“会话状态未知”，不得直接当作停止。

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

#### Scenario: 会话状态读取失败

- **WHEN** DSH 返回暂时性错误或无法确认该会话是否活动
- **THEN** 对照结果显示“会话状态未知”，文档状态保持原样，监测不得把未知当作停止

### Requirement: 监测不得改变既有轮次判定

当前轮监测 MUST NOT 改变 `ready`、`running`、`worked`、`closing`、`done`、`blocked` 的现有转移规则，也 MUST NOT 替代文档状态作为完成信号。监测结果只能用于状态展示和对齐提示；通知、监工、自动恢复和纠偏不属于本能力。

#### Scenario: 文档仍为 running 且会话活动

- **WHEN** ticker 读到文档 `running`，会话 `active: true`
- **THEN** 监测只返回运行中的对照结果，不提前发送收尾句、不归档、不推进轮号

#### Scenario: 未对齐状态持续存在

- **WHEN** 文档与会话未对齐状态连续出现
- **THEN** 插件继续显示同一提示，不自动写 `blocked`，不自动创建新会话
