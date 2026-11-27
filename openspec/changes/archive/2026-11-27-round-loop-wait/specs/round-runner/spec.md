# Spec Delta

## ADDED Requirements

### Requirement: 收尾句可以等一个外部事件

状态是 `worked` 且状态块带 `wait` 时，插件 MUST 在发收尾句之前先满足这个外部条件：每 `waitEverySeconds`（默认 30）最多跑一次那条命令，单次 MUST 不超过 60 秒，超时 MUST 杀掉它的进程树。退出码 MUST 按三档解释：`0` 表示条件已满足；`1` 表示还没满足、继续等；其他值、命令起不来、或超时 MUST 视为条件坏了。条件满足后 MUST 仍走原有的静默窗再发收尾句；条件未满足时 MUST NOT 发收尾句、MUST NOT 改状态。条件坏了 MUST 写 `blocked`（理由 `wait-broken`）；等待超过 `waitTimeoutMinutes`（默认 720）MUST 写 `blocked`（理由 `wait-timeout`）。命令 MUST 在文档所属工作区的根目录下执行。执行时 MUST 给子进程两个环境变量：`ROUND_STARTED_MS`（本轮开始的毫秒时间戳，取自状态块，取不到时为空串）与 `ROUND_DOC`（文档绝对路径）；MUST NOT 传其他宿主内部信息。等待只在 `worked` 之后生效，`running` 期间 MUST NOT 跑这条命令。插件 MUST 在收尾事务里清掉 `wait`，等多久都 MUST NOT 让 `done` 更容易成立。人显式「跳过等待」时，插件 MUST 清掉这一轮的 `wait`、在 `## 轮次记录` 追加一行，然后按原有规则收尾。

#### Scenario: 流水线跑完才收尾

- **WHEN** 执行方写完 `worked` 并声明 `wait: node tools/wait-pipeline.mjs`，脚本退出 1
- **THEN** 插件每 30 秒最多跑一次，继续等，不发收尾句，也不改状态

#### Scenario: 条件满足

- **WHEN** 那条命令退出 0
- **THEN** 插件等静默窗结束后发收尾句，状态写 `closing`

#### Scenario: 历史归档不算这一轮的完成

- **WHEN** `wait` 是 `node tools/wait-changes.mjs A B C`，而 C 的归档目录 mtime 早于 `ROUND_STARTED_MS`
- **THEN** 脚本据此判未满足，条件不成立；只有本轮开始之后出现的归档才让它退出 0

#### Scenario: 条件写坏了

- **WHEN** 命令指向不存在的脚本，或每次都抛异常退出 127
- **THEN** 插件写 `blocked`，理由 `wait-broken`，面板上看得到退出码与最后几行输出

#### Scenario: 等太久人不在

- **WHEN** 等待时间超过 `waitTimeoutMinutes`
- **THEN** 插件写 `blocked`，理由 `wait-timeout`，不继续等也不发收尾句

#### Scenario: 人跳过等待

- **WHEN** 人对一轮「等外部事件」点了「跳过等待」
- **THEN** 这一轮的 `wait` 被清掉，轮次记录多一行，静默窗结束后照常发收尾句

#### Scenario: 等也可能白等

- **WHEN** `wait` 一直满足，但这一轮清单两个累计量都没增加
- **THEN** 插件仍判 `false-done` 并写 `blocked`，不因为等了就放行

#### Scenario: running 期间不跑命令

- **WHEN** 文档处于 `running`，状态块里已经写了 `wait`
- **THEN** 插件不执行这条命令，只等状态写成 `worked`
