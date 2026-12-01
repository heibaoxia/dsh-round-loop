# Spec Delta

## MODIFIED Requirements

### Requirement: 停按钮

状态区 MUST 在计划处于 `running`、`worked` 或 `closing` 时提供「停」按钮，点它等价于调用 `stop`：排一条「本轮结束后停」，这一轮照常收完，下一轮不开。MUST NOT 在按下时改状态、MUST NOT 打断当前这一轮。停过之后 MUST 显示「恢复」入口，恢复等价于 `resume`。计划是 `ready` 且此刻在窗口内时，主按钮位显示「开始」；`ready` 但窗口外时 MUST 用「窗口外：<下一个边界> 自动开跑」替换主按钮并禁用点击，MUST NOT 显示可点的「开始」。计划是 `blocked` 时显示「恢复」；同一时刻 MUST NOT 把三个按钮一起摊在界面上。`blocked` 且原因码是 `human-force-stop` 时，主按钮文字 MUST 是「重跑这一轮」（请求仍等价于 `resume`），并在按钮下面 MUST 有一行说明：会用新会话重跑第 N 轮，被放弃的一轮不归档、不占轮号。其它 `blocked` 原因 MUST 继续显示「恢复」。

跑着的这三种状态里，「停」按钮下面 MUST 有一行说明：没排上时写清「这一轮照常收完，然后停住，不打断当前这一轮」；排上之后 MUST 变成「已排：这一轮收完就停，不再开下一轮」。排没排 MUST 只看快照里的 `stopAfter`，面板 MUST NOT 自己记一份。

跑着的这三种状态里，主按钮下面还 MUST 有一个次要入口「强制停」（等价于 `stop` 带 `force: true`），给「这一轮已经不可能自己收尾」用：会话被删了、卡死了、找不回来了。它 MUST NOT 占主按钮位、MUST NOT 和主按钮并排成第二个主按钮。点它 MUST 先要一次确认，确认内容 MUST 说清三件事：这一轮不等收尾、已勾项不会归档、会话不会被停掉。确认之后 MUST 立刻发出 `stop(force)` 并显示结果；取消 MUST NOT 发请求、MUST NOT 改文档。停住之后 MUST 与其它 `blocked` 一样显示原因与下一步；原因码是 `human-force-stop` 时主按钮 MUST 叫「重跑这一轮」。

面板 MUST NOT 提供打断会话或取消这一轮的入口；「强制停」不打断会话，它只是不再等这一轮。

#### Scenario: 停与恢复

- **WHEN** 计划在跑，点「停」，这一轮收完之后再点「恢复」
- **THEN** 这一轮收尾完成、状态从 `blocked` 变回 `ready`，下一轮接着开

#### Scenario: 就绪时只看到开始

- **WHEN** 计划状态是 `ready`，且此刻在窗口内
- **THEN** 主按钮位只有「开始」，没有灰着的「停」和「恢复」，也没有「强制停」

#### Scenario: 按下之后这一轮还在跑

- **WHEN** 计划在跑，点「停」
- **THEN** 状态区仍显示原来的状态，说明行变成「已排：这一轮收完就停，不再开下一轮」，首行徽标出现「已排本轮后停」

#### Scenario: 停住之后才出现恢复

- **WHEN** 排了停，这一轮收尾完成
- **THEN** 状态显示 `blocked`、原因「人叫停」，主按钮位变成「恢复」

#### Scenario: 停住时没有停按钮

- **WHEN** 计划状态是 `blocked`
- **THEN** 状态区只有「恢复」或「重跑这一轮」与原因，不出现「停」或「强制停」

#### Scenario: 就绪但在窗口外

- **WHEN** 计划状态是 `ready`，现在 15:00，下一个窗口 18:00
- **THEN** 主按钮位显示「窗口外：18:00 自动开跑」且点不动，不出现可点的「开始」

#### Scenario: 强制停要先确认

- **WHEN** 计划在跑，点「强制停」
- **THEN** 先出现一行确认，写明这一轮不等收尾；点「取消」不发请求，文档一个字节都不变

#### Scenario: 确认之后立刻停住

- **WHEN** 在确认行里确认「强制停」
- **THEN** 请求带上 `force: true`，面板刷新成 `blocked`、原因「人强制停止」，主按钮位变成「重跑这一轮」，「停」与「强制停」都消失

#### Scenario: 强制停之后重跑同一轮

- **WHEN** 文档是 `blocked(human-force-stop)`，第 1 轮，点「重跑这一轮」
- **THEN** 面板发出 `resume`，文档回到 `ready`，下一拍用新会话重跑第 1 轮；主按钮下面写着会用新会话重跑、被放弃的一轮不归档

#### Scenario: 会话还活着时强制停

- **WHEN** 计划在跑、会话仍然活动，人强制停
- **THEN** 面板只发 `stop(force)`；不调用取消、不给会话发消息，也不弹额外提示阻拦人

### Requirement: 监测结果不增加面板外的控制动作

本次面板更新 MUST NOT 增加通知、第三方监工、自动停止、自动恢复、自动重跑或自动纠偏。监测结果 MUST 只用于状态展示和对齐提示，MUST NOT 由监测自己触发任何写文档或开会话的动作。

面板 MAY 在「文档 `running` 且当前轮对照是未对齐」时，提供一个由人点击的「重跑这一轮」次要入口：它 MUST 先要一次确认，确认后 MUST 依次调用既有的 `stop(force)` 与 `resume`，MUST NOT 新增 Host 动作或工具动作。它 MUST 只在人点击时执行，MUST NOT 因为未对齐持续出现而自动执行。

#### Scenario: 发现未对齐

- **WHEN** 面板发现文档仍在当前轮但会话未活动
- **THEN** 面板显示提示并等待人处理；人可以选择「重跑这一轮」、只点「强制停」，或者不动

#### Scenario: 未对齐不会自己重跑

- **WHEN** 文档与会话未对齐连续出现几拍，人没有点任何按钮
- **THEN** 面板只继续显示同一提示，不发任何请求、不改文档、不开新会话

## ADDED Requirements

### Requirement: 停法在状态区一眼可见

已加载计划的顶部状态徽标行 MUST 让人不展开说明也能分清停法与排队状态：

- 状态是 `blocked` 且快照带 `reasonText` 时，MUST 在状态徽标旁再显示一个原因徽标（例如「人叫停」「人强制停止」「终验没过」）；MUST NOT 只把原因留在下面的详情行里。
- 状态是 `running` / `worked` / `closing` 且快照的 `stopAfter` 为真时，MUST 显示「已排本轮后停」徽标。
- 徽标 MUST 只读快照里的 `state`、`reasonText`、`stopAfter`，面板 MUST NOT 自己推一份停法。

#### Scenario: 软停排队时

- **WHEN** 文档 `running`、第 1 轮、`stopAfter: true`
- **THEN** 首行同时出现「跑着」与「已排本轮后停」

#### Scenario: 强制停停住时

- **WHEN** 文档 `blocked`、原因码 `human-force-stop`
- **THEN** 首行同时出现「停住了」与「人强制停止」，不需要往下滚才能分辨

#### Scenario: 软停停住时

- **WHEN** 文档 `blocked`、原因码 `human-stop`
- **THEN** 首行同时出现「停住了」与「人叫停」

### Requirement: 未对齐时可以一键重跑这一轮

文档状态是 `running`、且快照的当前轮对照 `alignment.code` 是 `mismatch` 时，面板 MUST 在主按钮下面提供一个次要入口「重跑这一轮」。它 MUST NOT 占主按钮位，MUST NOT 出现在 `ready` / `worked` / `closing` / `blocked` / `done`，也 MUST NOT 出现在会话状态未知（`unknown`）或正在创建会话（`creating`）时。

点它 MUST 先在原地展开一行确认，确认内容 MUST 说清四件事：这一轮会被放弃（已勾项不归档、不占轮号）、旧会话不会被取消或收到消息、确认后用新会话重跑第 N 轮、清单与正文不动。取消 MUST NOT 发请求、MUST NOT 改文档。

确认之后 MUST 先发 `stop(force)`；只有它成功才发 `resume`。两步都成功后面板 MUST 显示服务端返回的原文并刷新快照；`resume` 失败时 MUST 显示失败原因并刷新，文档停在 `blocked`，主按钮变成「重跑这一轮」，允许人再点一次。

#### Scenario: 未对齐时一键重跑

- **WHEN** 文档 `running`、第 1 轮、会话已被归档，面板显示「文档与会话未对齐」，人点「重跑这一轮」
- **THEN** 先出现确认；确认后依次发出 `{action:'stop', force:true}` 与 `{action:'resume'}`，文档回到 `ready`，下一拍用新会话重跑第 1 轮

#### Scenario: 取消不发请求

- **WHEN** 人点「重跑这一轮」后点「取消」
- **THEN** 一个请求都不发，文档一个字节都不变

#### Scenario: 只停不住时不出现

- **WHEN** 文档 `worked`、会话未活动，或会话状态未知
- **THEN** 不出现「重跑这一轮」；「强制停」仍按原规则可用

#### Scenario: 恢复失败可以再点

- **WHEN** `stop(force)` 成功、`resume` 失败
- **THEN** 面板显示失败原因并刷新；文档是 `blocked(human-force-stop)`，主按钮是「重跑这一轮」，再点一次即可
