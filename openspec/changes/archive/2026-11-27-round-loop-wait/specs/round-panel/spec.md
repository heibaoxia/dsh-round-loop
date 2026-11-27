# Spec Delta

## ADDED Requirements

### Requirement: 面板要显示这一轮在等什么

状态是 `worked` 且状态块带 `wait` 时，面板 MUST 显示这一轮的外部等待条件原文、已等待时长、上次检查的退出码与检查时间，并 MUST 区分「还在等」「已满足」「条件坏了」三种情况。面板 MUST 提供一个「跳过等待」操作：清掉这一轮的 `wait`、在 `## 轮次记录` 追加一行人跳过的事件，然后按原有规则收尾。面板 MUST NOT 因为显示等待而改变轮次判定；没有 `wait` 字段时 MUST NOT 渲染这一块。

#### Scenario: 正在等

- **WHEN** 一轮处于 `worked` 且 `wait: node tools/wait-pipeline.mjs`，脚本退出 1
- **THEN** 面板显示命令原文、「已等 12 分钟」、上次退出码 1

#### Scenario: 条件满足

- **WHEN** 脚本退出 0
- **THEN** 面板把这一块标成「已满足」，并在静默窗结束后进入收尾

#### Scenario: 条件坏了

- **WHEN** 脚本退出 127
- **THEN** 面板写明「条件坏了」与退出码，同时状态块已经是 `blocked`

#### Scenario: 跳过等待

- **WHEN** 人点「跳过等待」
- **THEN** 这一轮不再等，状态块里的 `wait` 被清掉，轮次记录多一行，收尾照常进行

#### Scenario: 没有等就不要显示

- **WHEN** 一轮处于 `running`，或状态块没有 `wait`
- **THEN** 面板不渲染这一块
