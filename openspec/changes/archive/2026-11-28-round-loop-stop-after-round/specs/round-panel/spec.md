# Spec Delta

## MODIFIED Requirements

### Requirement: 停按钮

状态区 MUST 在计划处于 `running`、`worked` 或 `closing` 时提供「停」按钮，点它等价于调用 `stop`：排一条「本轮结束后停」，这一轮照常收完，下一轮不开。MUST NOT 在按下时改状态、MUST NOT 打断当前这一轮。停过之后 MUST 显示「恢复」入口，恢复等价于 `resume`。计划是 `ready` 时主按钮位显示「开始」，是 `blocked` 时显示「恢复」；同一时刻 MUST NOT 把三个按钮一起摊在界面上。

跑着的这三种状态里，「停」按钮下面 MUST 有一行说明：没排上时写清「这一轮照常收完，然后停住，不打断当前这一轮」；排上之后 MUST 变成「已排：这一轮收完就停，不再开下一轮」。排没排 MUST 只看快照里的 `stopAfter`，面板 MUST NOT 自己记一份。面板 MUST NOT 提供「立刻打断这一轮」的入口。

#### Scenario: 停与恢复

- **WHEN** 计划在跑，点「停」，这一轮收完之后再点「恢复」
- **THEN** 这一轮收尾完成、状态从 `blocked` 变回 `ready`，下一轮接着开

#### Scenario: 就绪时只看到开始

- **WHEN** 计划状态是 `ready`
- **THEN** 主按钮位只有「开始」，没有灰着的「停」和「恢复」

#### Scenario: 按下之后这一轮还在跑

- **WHEN** 计划在跑，点「停」
- **THEN** 状态区仍显示原来的状态，说明行变成「已排：这一轮收完就停，不再开下一轮」

#### Scenario: 停住之后才出现恢复

- **WHEN** 排了停，这一轮收尾完成
- **THEN** 状态显示 `blocked`、原因「人叫停」，主按钮位变成「恢复」

#### Scenario: 停住时没有停按钮

- **WHEN** 计划状态是 `blocked`
- **THEN** 状态区只有「恢复」与原因，不出现「停」
