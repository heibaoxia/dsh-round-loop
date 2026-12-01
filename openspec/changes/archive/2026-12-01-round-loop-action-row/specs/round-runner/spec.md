# Spec Delta

## MODIFIED Requirements

### Requirement: 会话非活动后的文档对齐必须可判定

当会话被宿主报告为 `active: false` 或明确不存在时，监测 MUST 重新读取任务文档并按当前状态给出对齐结果：文档已进入下一轮 `ready`、`done` 或 `blocked` 时按文档阶段展示；文档仍为 `running` 且绑定该会话时 MUST 标记为“文档与会话未对齐”；文档为 `worked` 或 `closing` 时 MUST 显示为正常收尾等待阶段，不得仅凭会话非活动判定未对齐。`active: false` 只表示当前没有活动 Agent，不证明持久化会话永久停止。会话状态读取失败或无法确认时 MUST 标记为“会话状态未知”，不得直接当作停止。

监测本身 MUST NOT 自动改状态、不自动重开会话、不自动重试。未对齐时提示 MUST 只给人两步手动出路：先 `stop(force)` 停住，再由人从停住状态 `resume`（面板上叫「重跑这一轮」）。MUST NOT 在 `running` 期间直接重跑。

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
- **THEN** 对照结果显示“文档与会话未对齐”，提示先强制停止、再重跑这一轮；监测 MUST NOT 自动改状态、重开会话或重试

#### Scenario: 人从面板一键重跑

- **WHEN** 文档 `running`、绑定会话未活动，人没有先强制停止
- **THEN** 面板的「重跑这一轮」保持禁用；监测 MUST NOT 替人发 `stop(force)` 或 `resume`，也没有一键重跑

#### Scenario: 未对齐时不能直接重跑

- **WHEN** 文档 `running`、绑定会话未活动，人先点了「强制停止」，再从停住状态点「重跑这一轮」
- **THEN** 先写 `blocked(human-force-stop)`，再写 `ready`；下一拍用新会话重跑同一轮，旧会话没有收到任何消息

#### Scenario: 会话状态读取失败

- **WHEN** DSH 返回暂时性错误或无法确认该会话是否活动
- **THEN** 对照结果显示“会话状态未知”，文档状态保持原样，监测不得把未知当作停止

### Requirement: 人强制停：立刻停住，放弃这一轮

`stop` 传 `force: true`（面板上的「强制停止」）时，插件 MUST 立刻停住，MUST NOT 等这一轮收尾：

- 状态是 `running` / `worked` / `closing` 时，MUST 当场用比较交换把状态写成 `blocked(human-force-stop)`；MUST NOT 发收尾句、MUST NOT 归档已勾项、MUST NOT 增加 `round`、MUST NOT 跑终验命令。
- 状态是 `ready` 时 MUST 按软停的 `ready` 分支处理（立刻写 `blocked(human-stop)`）；`blocked` / `done` 时 MUST 只回话，MUST NOT 写盘。
- 同一次写入 MUST 清掉 `session`、`wait`、`stopAfter`、`activeSince`，并把被放弃的轮号留在 `active`（`round` 仍是已收完的轮数）；除状态块与 `## 轮次记录` 外，清单勾选、`## 目标`、正文 MUST 一字不改。`## 轮次记录` MUST 追加一行，写明人强制停、被放弃的轮号与写入前的状态。
- 强制停 MUST NOT 取消会话、MUST NOT 向会话发消息、MUST NOT 打断正在跑的回合：它只是不再等这个会话。
- 强制停之后 MUST 与其它 `blocked` 一样：插件 MUST NOT 自行恢复，重跑 MUST 由人显式 `resume`（面板上叫「重跑这一轮」）；重跑之后 MUST 继续用这份文档现在的清单与正文，轮号从被放弃的那一轮重新开始。

写错怎么发现：状态块的原因只要不是 `human-force-stop` 就是没写成；面板 MUST 显示「人强制停止」并给出被放弃的轮号。被放弃的会话如果还活着、之后又把文档写成 `worked`，因为 `session` 已清空，插件 MUST NOT 给那个会话发收尾句，也 MUST NOT 因此开下一轮（最多落到 `blocked(no-session)`）。

#### Scenario: 会话被删了，强制停

- **WHEN** 第 4 轮 `running`，绑定的会话已经被宿主删掉，人点「强制停止」
- **THEN** 状态写 `blocked(human-force-stop)`，`session` 清空，`round` 仍是 3（这一轮没算收完），清单与正文一字不改，`## 轮次记录` 多一行；下一拍不再发任何消息

#### Scenario: 会话还活着时强制停

- **WHEN** 第 2 轮 `worked` 正在等安静窗，人点「强制停止」
- **THEN** 状态立刻写 `blocked`，插件没有取消会话、也没有给它发消息；它之后把文档写成 `worked` 时，插件最多写 `blocked(no-session)`，不发收尾句、不开下一轮

#### Scenario: 恢复之后重跑被放弃的那一轮

- **WHEN** 强制停之后、旧会话已经不在跑，人点「重跑这一轮」
- **THEN** 状态回 `ready`，下一拍开第 4 轮，用新会话；清单里已勾的项照旧有效

#### Scenario: 已经停着时再强制停

- **WHEN** 状态已经是 `blocked`，人再点「强制停止」
- **THEN** 面板的按钮是禁用的；即使工具再调 `stop(force)`，也只回一句「已经停着」，文件一个字节都不写

#### Scenario: 旧会话还在跑时不能重跑

- **WHEN** 强制停止之后，绑定会话仍被宿主报告为 `active`
- **THEN** 面板的「重跑这一轮」保持禁用；插件 MUST NOT 自动重跑，也 MUST NOT 取消那个会话
