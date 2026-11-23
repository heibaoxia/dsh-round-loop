# round-runner Specification

## Purpose
按文档里的状态把一份任务文档一轮一轮推下去：谁都不记得轮次，只有文档记得；插件每次醒来读一眼状态，决定是开对话、等、还是发第二句。

## Requirements

### Requirement: ticker 不持有轮次状态

插件 MUST NOT 把轮次状态存在内存、侧车文件或数据库里；它 MUST 每隔不超过 2 秒重新读一次任务文档的 `state`，并按读到的值决定动作。DSH 重启、插件重载、换一台机器之后，MUST 从文档当前状态继续，MUST NOT 要求人重放或修复任何进度文件。

#### Scenario: 跑到一半重启

- **WHEN** 文档处于 `worked` 时 Host 退出，随后重启
- **THEN** 插件读到 `worked` 后发收尾句，不会重开一轮、不会重发开场句

#### Scenario: 文档被人回滚

- **WHEN** 人用 git 把文档恢复到上一轮的 `ready`
- **THEN** 插件下一拍就从那一轮的 `ready` 重新开始，不试图纠正或回放

### Requirement: ready 才开一轮，且先写状态后开对话

读到 `ready` 时，插件 MUST 先以比较交换的方式把状态写成 `running`（带 `expect: ready`、`owner`、`session` 占位），成功之后才 MAY 建会话与发开场句。比较交换失败时 MUST NOT 开任何对话。

#### Scenario: 两个 Host 同时看到 ready

- **WHEN** 两个 Host 实例在同一拍读到 `ready`
- **THEN** 只有一个写入成功并开会话，另一个读到 `running` 后只做等待

#### Scenario: 写状态失败

- **WHEN** 写入 `running` 时文件被占用而失败
- **THEN** 不建会话、不发消息，下一拍重试；连续失败超过 60 秒写 `blocked`（原因：写不进文档）

### Requirement: 开场句渲染

开场句模板 MUST 支持四个变量：`{{doc}}`、`{{round}}`、`{{granularity}}`、`{{prev}}`；不认识的变量 MUST 原样保留，MUST NOT 把模板渲染成空字符串。模板缺失或为空时，插件 MUST 拒绝开跑并写 `blocked`（原因：没有开场句）。

#### Scenario: 模板里有未知变量

- **WHEN** 模板写着 `{{doc}} 和 {{foo}}`
- **THEN** 发出去的消息里 `{{doc}}` 被替换，`{{foo}}` 原样留着

#### Scenario: 没配模板

- **WHEN** 人直接对一份 `ready` 文档启动，但没有开场句模板
- **THEN** 状态写 `blocked`，面板上写明缺的是开场句模板

### Requirement: 等待「做完了」只看文档

插件 MUST 只依据文档的 `state` 判断这一小块做完没有，MUST NOT 依据模型在对话里说了什么。会话的回合结束事件只 MUST 用于确认「它不再说话了」：只有当状态已是 `worked`，且此后 `settleSeconds`（默认 60）内既没有新的回合事件、文档也没有被改动，才发收尾句。

写错靠三件事发现：状态是 `worked` 但清单哈希没动、发第二句前的静默窗被新回合打断、以及收尾后清单与状态的矛盾。

#### Scenario: 子代理还在跑

- **WHEN** 模型在回合中途说「我派了三个子代理去查」，但文档状态还是 `running`
- **THEN** 插件继续等，不发收尾句

#### Scenario: 说完就写 worked 又继续干活

- **WHEN** 模型把状态写成 `worked`，随后同一会话又冒出新回合
- **THEN** 静默窗被打断，插件重算等待，不在这一拍发收尾句

### Requirement: 假完成直接停

状态是 `worked` 但清单哈希与状态块里的 `baseline` 相同时，插件 MUST NOT 发收尾句；它 MUST 把状态写成 `blocked`（原因：假完成，清单没动）并在 `## 轮次记录` 追加一行。

#### Scenario: 只改了正文

- **WHEN** 一轮里模型只往正文里写了一堆分析，清单一行没动，然后把状态写成 `worked`
- **THEN** 状态变 `blocked`，面板上显示「假完成」，这一轮不发第二句

### Requirement: 收尾句之前先写 closing

发收尾句之前，插件 MUST 先以比较交换方式把状态写成 `closing`；写入失败 MUST NOT 发消息。收尾句发送失败时 MUST 写 `blocked`（原因：收尾句发送失败）。

#### Scenario: 收尾句发不出去

- **WHEN** 会话已经被关掉，`prompt` 调用返回失败
- **THEN** 状态回 `blocked`，不留在 `closing` 让下一拍误判为「正在回写」

### Requirement: 一轮怎么收尾

收尾回合安静之后，插件 MUST 重新读文档并判一次：`## 清单` 未勾项为 0 且（没有配置终验命令，或终验命令退出 0）时，MUST 写 `done`。否则 MUST 写回 `ready`、`round` 加一、用新的清单哈希更新 `baseline`、清掉 `session`。

#### Scenario: 还有活

- **WHEN** 收尾后清单里还剩 3 项未勾
- **THEN** 状态回 `ready`，`round` 加一，插件接着开下一轮

#### Scenario: 最后一块做完了

- **WHEN** 收尾后清单未勾为 0，且终验命令退出 0
- **THEN** 状态写 `done`，插件之后 MUST NOT 再开任何对话

### Requirement: 终验命令

配置了终验命令时，插件 MUST 只在清单未勾为 0 之后才执行它；执行超时（默认 600 秒）或退出码非 0 时 MUST 写 `blocked`（原因：终验没过），MUST NOT 静默进入下一轮。

#### Scenario: 测试没全绿

- **WHEN** 清单清空了但终验脚本退出 1
- **THEN** 状态 `blocked`，面板显示终验命令的退出码与最后 20 行输出

### Requirement: 单轮超时

一轮在 `running` / `worked` / `closing` 停留超过 `maxRoundMinutes`（默认 360）且文档没有任何变化时，插件 MUST 写 `blocked`（原因：单轮超时）。

#### Scenario: 会话卡死

- **WHEN** 会话建好了但六个小时没有任何事件，文档也没动
- **THEN** 状态 `blocked`，人可以直接看会话或 resume

### Requirement: 停住之后不自己起来

状态进入 `blocked` 之后，插件 MUST NOT 自行把它改回 `ready`。恢复 MUST 是人显式调用 `resume`（或手动改状态）。

#### Scenario: 假完成之后没人管

- **WHEN** 状态因假完成进入 `blocked`，人一直没有干预
- **THEN** 插件一直不动，也不会换一份新会话重试

### Requirement: 五层停止条件

插件 MUST 在以下任一条件成立时停下：文档不合法（`check` 退出码非 0）；人调用停；`round` 超过 `maxRounds`（默认 20）；连续 2 轮的清单哈希与上一轮相同（空转）；终验命令非 0。每一条 MUST 写 `blocked` 并写明原因，`done` MUST 只由收尾判定产生。文档合法性 MUST 先于其余四条判定。

#### Scenario: 连着两轮没动

- **WHEN** 第 7、8 两轮收尾后清单哈希都与各自轮初相同
- **THEN** 写 `blocked`（原因：连续 2 轮空转），不再开下一轮

#### Scenario: 到轮数上限

- **WHEN** `round` 已达到 `maxRounds` 而清单还有未勾项
- **THEN** 写 `blocked`（原因：到轮数上限），不自动加轮

#### Scenario: 文档坏了又到轮数上限

- **WHEN** 文档已经到 `maxRounds`，同时 `## 清单` 被删掉
- **THEN** 写 `blocked` 的原因是 `check-failed`，不是 `max-rounds`

### Requirement: 每一拍先判文档是否合法

状态是 `ready`、`worked`、`closing` 时，插件 MUST 在决定动作之前用当前解析结果跑一次结构判定；退出码非 0 时 MUST 写 `blocked`（原因 `check-failed`，附前几条问题），MUST NOT 开对话、MUST NOT 发收尾句、MUST NOT 判 `done`。状态是 `running` 时 MUST NOT 判（允许正在写的中间态），状态是 `done` 时按下一节处理。判定 MUST 复用已解析的模型，不额外读文件。

#### Scenario: 清单被删掉

- **WHEN** 一份 `worked` 文档的 `## 清单` 整节被删掉
- **THEN** 下一拍写 `blocked`（`check-failed`），不发收尾句，不判 `done`

#### Scenario: 自造状态

- **WHEN** 状态块写 `state: in-progress`
- **THEN** 下一拍写 `blocked`（`check-failed`），不再永久 `noop`

#### Scenario: 正在跑的中间态

- **WHEN** 文档状态是 `running`，且 `## 清单` 暂时缺一小节以外的东西（例如正文正在被写）
- **THEN** 这一拍不判、不改状态，等它写成 `worked`

### Requirement: 收尾复核前再判一次

收尾回合安静之后、写 `done` 或 `ready` 之前，插件 MUST 重新读文档并再判一次合法性；不合法时 MUST 写 `blocked`（`check-failed`），MUST NOT 签字完成。

#### Scenario: 收尾回合把清单删了

- **WHEN** `closing` 状态下这一轮把 `## 清单` 删掉，随后安静
- **THEN** 写 `blocked`（`check-failed`），`round` 不增加，不写 `done`

### Requirement: 不合法时只停不重写

文档已经因 `check-failed` 停住、且仍然不合法时，插件 MUST NOT 每拍重写状态块，也 MUST NOT 每拍追加轮次记录；它 MUST 只在面板备注里保留一条可见说明。

#### Scenario: 连续三拍都不合法

- **WHEN** 文档因 `check-failed` 停住后连着三拍仍然不合法
- **THEN** `## 轮次记录` 只多一行，状态块的 `updated` 只变一次

### Requirement: done 不被拉回

状态是 `done` 的文档即使被人改坏，插件 MUST NOT 改写它的状态（`done` 只进不出），MAY 在面板备注里提示。

#### Scenario: 改坏一份已完成的文档

- **WHEN** 文档是 `done`，有人删掉了 `## 轮次记录`
- **THEN** 下一拍状态仍是 `done`，插件没有写任何字节

### Requirement: 别处正在跑的文档不改状态

文档状态是 `running` 且状态块里的 `owner` 不是本 Host 时，即使判定为不合法，插件 MUST NOT 写 `blocked`；它 MUST 只记一条面板备注。

#### Scenario: 两个 Host

- **WHEN** 文档 `owner` 是另一台 Host，且文档缺小节
- **THEN** 本 Host 不改状态，只在自己的面板备注里说明
