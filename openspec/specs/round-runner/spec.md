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

读到 `ready` 时，插件 MUST 先看此刻在不在当日工作时间窗口内。窗口外 MUST NOT 写 `running`、MUST NOT 建会话、MUST NOT 改文档，只等到窗口开始；窗口内才 MUST 先以比较交换的方式把状态写成 `running`（带 `expect: ready`、`owner`、`session` 占位），成功之后才 MAY 建会话与发开场句。比较交换失败时 MUST NOT 开任何对话。

会话建好之后，插件 MUST 再用一次比较交换把 `session` 写进状态块；这次写入失败时 MUST NOT 发开场句。文档保持失败前的状态，由下一拍按读到的状态决定动作。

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

#### Scenario: 绑定会话时文档已经被改写

- **WHEN** 会话已经建好，准备把 `session` 写进状态块时，文档已被别的动作写成 `blocked`（例如人刚点了「强制停止」）
- **THEN** 不向这个会话发开场句，文档保持 `blocked`，下一拍不会开这一轮

### Requirement: 开场句渲染

开场句模板 MUST 支持四个变量：`{{doc}}`、`{{round}}`、`{{granularity}}`、`{{prev}}`；不认识的变量 MUST 原样保留，MUST NOT 把模板渲染成空字符串。模板缺失或为空时，插件 MUST 拒绝开跑并写 `blocked`（原因：没有开场句）。

渲染完成后，插件 MUST 在结果前面加一段固定前缀，MUST 每轮都加、MUST NOT 依赖模板内容。前缀 MUST 依次包含：① 一段请人阅读任务文档的话，和这份文档的绝对路径；② 「本轮约定」三条，写明 `wait` 的三档退出码、不写 `wait` 就是不等、结束回合后不要轮询；③ 一条把前缀与本轮工作要求分开的分隔线。路径 MUST 是插件当前在跑的那份文档的绝对路径，MUST NOT 随轮次变化。渲染后的模板里已经出现这个绝对路径时，MUST 省略路径那两行、其余照加。收尾句 MUST NOT 加这段前缀。

#### Scenario: 模板里有未知变量

- **WHEN** 模板写着 `{{doc}} 和 {{foo}}`
- **THEN** 发出去的消息里 `{{doc}}` 被替换，`{{foo}}` 原样留着

#### Scenario: 没配模板

- **WHEN** 人直接对一份 `ready` 文档启动，但没有开场句模板
- **THEN** 状态写 `blocked`，面板上写明缺的是开场句模板

#### Scenario: 自动带上文档路径

- **WHEN** 开场句模板里没有写任何路径
- **THEN** 发出去的第一段就是「请阅读这份任务文档」加这份文档的绝对路径，后面接分隔线与人写的正文

#### Scenario: 模板里已经写了路径

- **WHEN** 模板第一行已经写着这份文档的绝对路径
- **THEN** 路径不再重复出现，「本轮约定」与分隔线照加

#### Scenario: 每轮都是同一份

- **WHEN** 同一份计划跑到第 2 轮、第 3 轮
- **THEN** 前缀里的路径与第 1 轮完全相同

#### Scenario: 收尾句不加前缀

- **WHEN** 插件发收尾句
- **THEN** 收尾句里没有这段前缀，只有人写的收尾句模板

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

### Requirement: 监测不得改变既有轮次判定

当前轮监测 MUST NOT 改变 `ready`、`running`、`worked`、`closing`、`done`、`blocked` 的现有转移规则，也 MUST NOT 替代文档状态作为完成信号。监测结果只能用于状态展示和对齐提示；通知、监工、自动恢复和纠偏不属于本能力。

#### Scenario: 文档仍为 running 且会话活动

- **WHEN** ticker 读到文档 `running`，会话 `active: true`
- **THEN** 监测只返回运行中的对照结果，不提前发送收尾句、不归档、不推进轮号

#### Scenario: 未对齐状态持续存在

- **WHEN** 文档与会话未对齐状态连续出现
- **THEN** 插件继续显示同一提示，不自动写 `blocked`，不自动创建新会话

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
- **THEN** 插件不动，仍然是 `blocked` 等人点「重跑这一轮」；窗口开始 MUST NOT 自动恢复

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
