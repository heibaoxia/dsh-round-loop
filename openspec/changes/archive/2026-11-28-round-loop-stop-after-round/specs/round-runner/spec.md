# Spec Delta

## MODIFIED Requirements

### Requirement: 五层停止条件

插件 MUST 在以下任一条件成立时停下：文档不合法（`check` 退出码非 0）；人排了「本轮结束后停」；`round` 超过 `maxRounds`（默认 20）；连续 2 轮的清单哈希与上一轮相同（空转）；终验命令非 0。每一条 MUST 写 `blocked` 并写明原因，`done` MUST 只由收尾判定产生。文档合法性 MUST 先于其余四条判定。

「人排了停」MUST 只在两处生效：状态是 `ready`（没有正在跑的轮次）时下一拍 MUST 直接写 `blocked(human-stop)`；状态是 `running` / `worked` / `closing` 时 MUST NOT 抢在这一轮中间写 `blocked`，而是在这一轮收尾事务那一刻生效。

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

### Requirement: 一轮怎么收尾

收尾回合安静之后，插件 MUST 重新读文档并判一次：`## 清单` 未勾项为 0 且（没有配置终验命令，或终验命令退出 0）时，MUST 写 `done`。否则 MUST 写回 `ready`、`round` 加一、用新的清单哈希更新 `baseline`、清掉 `session`。

判定为「该写 `ready`」而状态块里存在 `stopAfter` 时，插件 MUST 改写 `blocked(human-stop)`：`round` MUST 按这一轮已经收完计数，已勾项的归档、轮次记录、`stopAfter` 的清除 MUST 在同一次原子写里完成。判定结果是 `done`、或已经因更具体的原因（假完成 / 进度回退 / 空转 / 终验没过）进 `blocked` 时，`stopAfter` MUST 被忽略，原因保留更具体的那一个。

#### Scenario: 还有活

- **WHEN** 收尾后清单里还剩 3 项未勾
- **THEN** 状态回 `ready`，`round` 加一，插件接着开下一轮

#### Scenario: 最后一块做完了

- **WHEN** 收尾后清单未勾为 0，且终验命令退出 0
- **THEN** 状态写 `done`，插件之后 MUST NOT 再开任何对话

#### Scenario: 排了停，把下一轮挡住

- **WHEN** 这一轮收尾后有 1 项已勾被归档、清单还剩 2 项，而状态块里有 `stopAfter`
- **THEN** 状态写 `blocked(human-stop)`，`round` 记成这一轮已收完，归档与轮次记录一次写完；面板显示「人叫停」

#### Scenario: 收尾发现是假完成

- **WHEN** 这一轮清单一行没动，状态块里有 `stopAfter`
- **THEN** 写 `blocked(false-done)`，不因为排了停就改成 `human-stop`
