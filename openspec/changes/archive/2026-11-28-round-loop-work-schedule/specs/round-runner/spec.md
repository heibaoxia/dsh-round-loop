# Spec Delta

## MODIFIED Requirements

### Requirement: ready 才开一轮，且先写状态后开对话

读到 `ready` 时，插件 MUST 先看此刻在不在当日工作时间窗口内。窗口外 MUST NOT 写 `running`、MUST NOT 建会话、MUST NOT 改文档，只等到窗口开始；窗口内才 MUST 先以比较交换的方式把状态写成 `running`（带 `expect: ready`、`owner`、`session` 占位），成功之后才 MAY 建会话与发开场句。比较交换失败时 MUST NOT 开任何对话。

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

### Requirement: 五层停止条件

插件 MUST 在以下任一条件成立时停下：文档不合法（`check` 退出码非 0）；人排了「本轮结束后停」；`round` 超过 `maxRounds`（默认 20）；连续 2 轮的清单哈希与上一轮相同（空转）；终验命令非 0。每一条 MUST 写 `blocked` 并写明原因，`done` MUST 只由收尾判定产生。文档合法性 MUST 先于其余四条判定。

「人排了停」MUST 只在两处生效：状态是 `ready`（没有正在跑的轮次）时下一拍 MUST 直接写 `blocked(human-stop)`；状态是 `running` / `worked` / `closing` 时 MUST NOT 抢在这一轮中间写 `blocked`，而是在这一轮收尾事务那一刻生效。

工作时间表 MUST NOT 被当成第六条停止条件：窗口外 MUST NOT 因此写 `blocked`，窗口结束 MUST NOT 写 `blocked`。它只决定现在开不开下一轮，状态该是 `ready` 就继续是 `ready`。

#### Scenario: 连着两轮没动

- **WHEN** 第 7、8 两轮收尾后清单哈希都与各自轮初相同
- **THEN** 写 `blocked`（原因：连续 2 轮空转），不再开下一轮

#### Scenario: 到轮数上限

- **WHEN** `round` 已达到 `maxRounds` 而清单还有未勾项
- **THEN** 写 `blocked`（原因：到轮数上限），不自动加轮

#### Scenario: 文档坏了又到轮数上限

- **WHEN** 文档已经到 `maxRounds`，同时 `## 清单` 被删掉
- **THEN** 写 `blocked` 的原因是 `check-failed`，不是 `max-rounds`

#### Scenario: 人排了停

- **WHEN** 第二轮跑着的时候人排了「本轮结束后停」
- **THEN** 这一轮照常收尾（归档已勾项、判进展、留轮次记录），只是本该写 `ready` 时写 `blocked(human-stop)`，不再开第三轮

#### Scenario: 窗口外不会写成停住

- **WHEN** 状态是 `ready`，现在是 15:00，窗口已经结束
- **THEN** 不写 `blocked`、不追加轮次记录；面板显示「窗口外」，状态仍是 `ready`

## ADDED Requirements

### Requirement: 窗口结束不打断当前轮

窗口结束那一刻，若状态是 `running` / `worked` / `closing`，插件 MUST NOT 改状态、MUST NOT 取消会话、MUST NOT 写 `stopAfter`；这一轮 MUST 照常跑完并照常收尾（归档已勾项、追加轮次记录、推进状态）。收尾后若状态是 `ready` 且仍在窗口外，下一拍 MUST NOT 开新一轮，直到下一个窗口开始。

状态是 `ready` 且窗口结束时，插件 MUST NOT 写盘；MUST 只等到下一个窗口。状态是 `blocked` 时，窗口开始 MUST NOT 把状态改回 `ready`。

#### Scenario: 窗口结束时正在跑

- **WHEN** 第 3 轮在 13:49 是 `running`，13:50 窗口结束
- **THEN** 这一轮继续跑；13:55 写成 `worked` 后照常发收尾句、归档；收尾后是 `ready`，等到 18:00 才开第 4 轮

#### Scenario: 窗口结束时恰好 ready

- **WHEN** 13:50 窗口结束，状态是 `ready`
- **THEN** 状态块一个字节不改，下一拍也不开；18:00 之后的第一拍开第 N 轮

#### Scenario: 窗口开始遇到 blocked

- **WHEN** 12:00 窗口开始，状态是 `blocked(human-stop)`
- **THEN** 插件不动，仍然是 `blocked` 等人点恢复；窗口开始 MUST NOT 自动恢复
