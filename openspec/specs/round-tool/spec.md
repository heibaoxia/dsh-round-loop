# round-tool Specification

## Purpose
让对话里的 Agent 用一句话把一份任务文档挂上循环，也能中途看进度、叫停、改一句——人不用记命令，Agent 不用猜状态。

## Requirements

### Requirement: start 的前置校验

`start` MUST 在做任何事之前逐条校验：文档存在且 adopt 过、`check` 退出码为 0、开场句与收尾句模板都不为空、这份文档没有被别的 owner 正在跑。任一条不成立时 MUST 拒绝，并在返回文本里写明差的是哪一条。校验 MUST 先于写配置：被拒绝时 MUST NOT 修改 `~/.dsh/round-loop/` 里的任何文件。

#### Scenario: 文档没格式化过

- **WHEN** 对一份没有状态块的 Markdown 调 `start`
- **THEN** 返回「这份文档还没有状态块，先跑 round-loop adopt」，文档一个字节不变

#### Scenario: 已经在跑

- **WHEN** 文档状态是 `running` 时再调一次 `start`
- **THEN** 返回当前轮号与状态，MUST NOT 再建一个会话

#### Scenario: 模板缺失时不留半份配置

- **WHEN** 对一份合法文档调 `start`，但收尾句模板是空的
- **THEN** 返回缺的是收尾句模板，配置文件不变

### Requirement: start 之后不用再点第二次

`start` 成功时 MUST 只负责把文档推到第一轮（写 `ready` 或直接进 `running`），之后的每一轮由 ticker 自动接，MUST NOT 要求人再调一次工具。

`start` 成功但此刻在窗口外时，返回 MUST 说清「现在窗口外，下一个窗口 <时间> 自动开跑」，MUST NOT 说「下一拍自动开跑」；窗口到了由 ticker 自动开，MUST NOT 要求人再调一次工具或点开始。

#### Scenario: 第二轮自动开

- **WHEN** 第一轮收尾完成、状态回到 `ready`，且此刻在窗口内
- **THEN** 下一轮由 ticker 自己开，用户这一侧不会再看到一次工具调用

#### Scenario: 窗口外 start

- **WHEN** 15:00 调 `start`，下一个窗口是 18:00
- **THEN** 返回「现在窗口外，18:00 自动开跑」；不建会话；18:00 之后由 ticker 开第一轮，不需要人再点

### Requirement: resume 只从 blocked 恢复

`resume` MUST 只在状态为 `blocked` 时生效，MUST 清掉 `reason` 并写回 `ready`；状态不是 `blocked` 时 MUST 拒绝并说明当前状态。

#### Scenario: 对 running 调 resume

- **WHEN** 文档状态是 `running`
- **THEN** 返回「现在就在跑，不用恢复」，状态不变

### Requirement: tell 与 peek 只碰当前轮

`tell` MUST 只把消息送到文档里记着的那个 `session`；`session` 为空或会话已不存在时 MUST 返回一句说明，MUST NOT 新开一个会话顶替。`peek` MUST 只读，MUST NOT 发任何消息。

#### Scenario: tell 时这一轮已经结束

- **WHEN** 文档状态是 `ready`、`session` 已被清空
- **THEN** `tell` 返回「这一轮已经结束了，等下一轮开了再说话」

### Requirement: 返回的是给人看的文本

每个动作 MUST 返回一段中文文本，说清「发生了什么、现在第几轮、状态是什么、下一步等谁」。MUST NOT 返回未格式化的 JSON 或堆砌内部字段。

#### Scenario: status 的回答

- **WHEN** 调用 `status`
- **THEN** 返回类似「第 7 轮，待归档：活干完了、第二句还没发；清单 9/12；这一轮已经跑了 41 分钟」的一段话

### Requirement: 工具不许把 Host 弄挂

工具的每一次调用 MUST NOT 抛出未捕获异常；所有失败 MUST 转成一条说明性的返回文本。注册动作 MUST 单独兜底，注册失败只让工具消失，MUST NOT 拦住 Host 启动。

#### Scenario: 文档路径写错

- **WHEN** 传了一个不存在的路径
- **THEN** 返回「这个路径下没有文件：…」，Host 不受影响

### Requirement: format 把清单交给代码落笔

`format` MUST 接受文档路径与一份清单（每条含文本与是否已勾），把清单写进文档的 `## 清单`，其余字节不改。返回文本 MUST 说清：收到的清单条数与其中已勾数、新插入了哪些小节、`check` 的退出码与问题、`suspect` 有几条。`dryRun: true` 时 MUST NOT 写盘，只返回将要插入的摘要。

#### Scenario: 文档没有清单，Agent 给一份

- **WHEN** 文档通篇没有勾选项，调用 `format` 并附上 10 条清单
- **THEN** 文档得到 `## 清单` 的 10 条，返回文本里有「10 条，其中 3 条已勾」，文档状态是 `blocked`

#### Scenario: 只预演

- **WHEN** 调用 `format` 并带 `dryRun: true`
- **THEN** 文档字节与 mtime 都不变，返回里有将要插入的行数

#### Scenario: 文档已有清单

- **WHEN** 文档 `## 清单` 已有 5 条，调用 `format` 又给 9 条
- **THEN** 原有 5 条不变，返回文本说明「调用方给的 9 条被忽略」

### Requirement: format 缺清单时不硬来

`format` 没收到清单、文档里也没有可用清单时，MUST NOT 编造条目，MUST NOT 抛异常；它 MUST 返回一段可直接照做的规则要点（清单从哪来、怎么切、勾选怎么给），让调用方补齐后再调一次。

#### Scenario: 什么都没给

- **WHEN** 对一份没有任何勾选项的文档调用 `format`，不带清单
- **THEN** 返回「需要一份清单」并附上规则要点，文档一个字节不变

### Requirement: format 拒绝正在跑的文档

文档状态是 `running`、`worked` 或 `closing` 时，`format` MUST 拒绝执行并说明原因（格式化会把状态重新写成 `blocked`，等于停掉当前轮）。`done` 的文档 MAY 被格式化，但 MUST NOT 改变它的状态。

#### Scenario: 跑到一半去洗

- **WHEN** 文档状态是 `running` 时调用 `format`
- **THEN** 返回拒绝原因，文档与轮次都不动

### Requirement: 规则随插件交付

插件 MUST 随包交付一份 Agent 规则文档，至少覆盖：什么时候该洗、清单怎么切、勾选状态凭什么给、不许做什么、洗完看什么。规则 MUST 只有一个来源：宿主有 skills 服务时注册成一份可加载的 skill，没有时随包 Markdown，并在工具返回里给摘要。工具描述 MUST 只用一句话指向它。

#### Scenario: Agent 拿到规则

- **WHEN** 加载插件并调用 `format` 失败（缺清单）
- **THEN** 返回文本里能读到规则要点，不必依赖 Agent 事先加载过 skill

#### Scenario: 规则只有一处

- **WHEN** 需要调整「清单怎么切」的口径
- **THEN** 只改规则来源那一处，工具描述与 CLI 帮助都不需要改

### Requirement: 十个动作，不多不少

工具 MUST 只提供十个动作：`start`、`status`、`stop`、`resume`、`tell`、`peek`、`format`、`load`、`save`、`check`。工具描述 MUST 能在一屏以内读完，MUST NOT 把内部实现细节（CAS、ticker 周期、轮询方式）写进描述，MUST NOT 把「清单怎么切、勾选怎么给」这类长规则写进描述（它们属于随包交付的规则文档）。传入不认识的动作时 MUST 返回一条中文说明，列出十个可用动作，MUST NOT 抛异常。

#### Scenario: 模型挑动作

- **WHEN** 用户说「这份文档按我的两句模板跑起来」
- **THEN** 模型调用 `start`，参数里带文档路径，不需要它自己判断状态

#### Scenario: 调用不认识的动作

- **WHEN** 传入 `action: "run"`
- **THEN** 返回一条说明可用动作的中文错误文本，MUST NOT 抛异常

#### Scenario: 用 format 洗文档

- **WHEN** 用户说「把这份计划文档洗成你们要的格式」
- **THEN** 模型调用 `format`，并在参数里带上它拆好的清单

#### Scenario: 写一份循环不再需要人抄路径

- **WHEN** 用户说「帮我把这份计划做成一轮一轮能跑的东西」
- **THEN** 模型依次用 `check`、`load`、`format`、`save`，不需要人再给它文档落点

### Requirement: 写一份 Loop 需要的三个动作

工具 MUST 提供 `load`、`save`、`check` 三个动作，让一个普通对话能把一份计划文档写成可跑的 Loop。

`load` MUST 先把文档做一次只读校验，不通过时 MUST 拒绝进入计划位；通过后 MUST 把内容复制到指定工作区的 `<工作区>/round-loop/plan.md`，已存在旧计划时 MUST 先把它挪进 `<工作区>/round-loop/archive/`，MUST NOT 改动源文档，并在返回里给出最终路径。目标工作区 MUST 由参数的绝对路径指定；参数缺失时 MUST 退回「文档所在工作区的根」，MUST NOT 猜别的目录。源文档就是当前计划本身时 MUST 返回「已经是这份计划」而不重写。

`save` MUST 写开场句、收尾句、颗粒度、轮数上限、等待超时与四项会话设置，MUST NOT 改动文档状态、MUST NOT 改动文档字节。两句模板之一为空时 MUST 拒绝。文档状态是 `running`、`worked`、`closing` 时 MUST 拒绝。

`check` MUST 只读：返回退出码、逐条问题、警告、疑似清单行与下一步，MUST NOT 写盘、MUST NOT 改文档修改时间。

三个动作 MUST NOT 接受 `gate` 或 `schedule` 参数；传了 MUST 忽略并说明终验命令与工作时间表只能由人在面板里配置。三个动作 MUST NOT 执行任意命令。

#### Scenario: 从一份普通文档写成计划

- **WHEN** 模型对 `F:\proj\docs\plan.md` 调 `load`，参数 `workspace: "F:\proj"`
- **THEN** 内容出现在 `F:\proj\round-loop\plan.md`，返回这条最终路径，源文件字节不变

#### Scenario: 换一份新计划

- **WHEN** 计划位里已有旧计划，再 `load` 一份新文档
- **THEN** 旧计划进 `round-loop/archive/<时间戳>-plan.md`，新内容写进 `plan.md`

#### Scenario: 文档不合法

- **WHEN** `load` 的文档 `check` 退出码非 0
- **THEN** 拒绝，逐条返回问题，计划位一个字节不变

#### Scenario: 只保存不启动

- **WHEN** 模型调 `save` 写入两句模板与模型设置
- **THEN** 配置写进 `~/.dsh/round-loop/`，文档状态仍是 `blocked`，不会开任何会话

#### Scenario: 正在跑时不许改设置

- **WHEN** 文档状态是 `running`，模型调 `save`
- **THEN** 拒绝并说明先停再改，配置文件不变

#### Scenario: 写完自己核一遍

- **WHEN** 模型调 `check`
- **THEN** 返回问题清单与下一步；文档字节与修改时间都不变

#### Scenario: 想替人配终验命令

- **WHEN** 模型在 `save` 或 `start` 里传 `gate`
- **THEN** 插件忽略该参数并说明只能由人在面板里配置

#### Scenario: 想替人配工作时间表

- **WHEN** 模型在 `save` 或 `start` 里传时间表字段
- **THEN** 插件忽略该字段并说明只能由人在面板里配置，不开新一轮的判断不受这次调用影响

### Requirement: status 回显当前配置

`status` MUST 在轮次与清单信息之外，回显当前配置原文：开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置。终验命令 MUST 只回显「配了没有」，MUST NOT 回显命令原文。没有任何配置时 MUST 明说「跟随默认/还没配」，MUST NOT 编造。

工作时间表 MUST 回显摘要：开 / 关、今天算哪类、现在在不在窗口内、下一个边界；没有配置时 MUST 明说「没设，随时可开」；MUST NOT 回显整份节假日日期列表，最多说条数。

#### Scenario: 检查刚写好的配置

- **WHEN** 模型调 `status`
- **THEN** 返回里能看到刚写进去的开场句与收尾句原文

#### Scenario: 终验命令不外泄

- **WHEN** 面板里配了终验命令，模型调 `status`
- **THEN** 只看到「终验命令已配置」，看不到命令原文

#### Scenario: 窗口外回显

- **WHEN** 现在是工作日 15:00，工作日窗口是 12:00-13:50 与 18:00-23:30
- **THEN** 返回里有「今天工作日，窗口外，下一个窗口 18:00」，状态行仍是 `ready`

### Requirement: stop 排本轮结束后停

`stop` MUST 默认表达一种停法：这一轮照常收完，下一轮不开。默认调用 MUST NOT 删除会话、MUST NOT 清理 `## 轮次记录`、MUST NOT 取消正在跑的那一轮。

- 状态是 `running` / `worked` / `closing` 时，`stop` MUST 只给状态块加上 `stopAfter`，MUST NOT 改状态、MUST NOT 追加轮次记录、MUST NOT 改动轮号与两个进度基线。这一轮已经 `worked` 且声明了 `wait` 时，MUST 把清掉 `wait` 与加上 `stopAfter` 在同一次写入里完成（排了停就不必再等外部事件）。
- 状态是 `ready` 时（没有正在跑的轮次），`stop` MUST 立刻写 `blocked(human-stop)`，并在 `## 轮次记录` 追加一行。
- 状态是 `blocked` 或 `done` 时，`stop` MUST 只回一句说明，MUST NOT 写盘。
- 同一个动作重复调用 MUST 只回「已经排上了」，MUST NOT 重复写盘。

`stop` 的返回 MUST 说清「第几轮」「排上了还是已经停住」「接下来等谁」三件事。

`stop` 接受可选布尔 `force`，用来在「这一轮已经不可能自己收尾」时立刻停住（会话被删、卡死、找不回来）：

- `force: true` 且状态是 `running` / `worked` / `closing` 时，`stop` MUST 立刻写 `blocked(human-force-stop)`，并在同一次写入里清掉 `session`、`wait`、`stopAfter`、`activeSince`（保留 `active` 记下被放弃的轮号，`round` 不加）；MUST NOT 等这一轮收尾、MUST NOT 归档已勾项、MUST NOT 发消息、MUST NOT 取消会话。
- `force: true` 且状态是 `ready` 时 MUST 按默认 `ready` 分支处理（立刻写 `blocked(human-stop)`）；`blocked` / `done` 时 MUST 只回话、MUST NOT 写盘。
- `force: true` 的返回 MUST 说清三件事：这一轮被放弃（不归档、不加轮号）、原来的会话没有被动过、点「恢复」会用新会话重跑这一轮。

#### Scenario: 跑着的时候排停

- **WHEN** 第二轮 `running` 时调用 `stop`
- **THEN** 状态仍是 `running`，状态块多一行 `stopAfter`，`## 轮次记录` 没多行；这一轮收尾时写 `blocked(human-stop)`

#### Scenario: 排停不打断这一轮

- **WHEN** 第二轮 `running` 时调用 `stop`，之后这一轮继续勾清单、写 `worked`
- **THEN** 收尾事务照常跑完，只是不写 `ready`；会话没被取消，`## 轮次记录` 里这一轮的行照旧

#### Scenario: 等外部事件时排停

- **WHEN** 状态是 `worked`，状态块里还有没满足的 `wait`，此时调用 `stop`
- **THEN** `stopAfter` 与清掉 `wait` 一次写入，这一轮不再等外部事件，直接进收尾

#### Scenario: 还没开跑时排停

- **WHEN** 状态是 `ready` 时调用 `stop`
- **THEN** 立刻写 `blocked(human-stop)`，因为本来就没有正在跑的轮次

#### Scenario: 对已经停住的文件再停

- **WHEN** 状态是 `blocked` 时调用 `stop`
- **THEN** 返回「已经停着，要接着跑就恢复」，不重复写盘

#### Scenario: 重复排停

- **WHEN** 已经排了停，再调用一次 `stop`
- **THEN** 返回「已经排上了」，状态块一个字节都没变

#### Scenario: 会话来不了了，强制停

- **WHEN** 第 4 轮 `running`，绑定的会话已经被删除，人用 `force: true` 调用 `stop`
- **THEN** 立刻写 `blocked(human-force-stop)`：`session` 清空、`round` 仍是 3、清单与正文一字不改、轮次记录多一行；返回里说明这一轮被放弃、没有归档

#### Scenario: 强制停不碰会话

- **WHEN** 第 2 轮 `worked` 在等安静窗，人用 `force: true` 调用 `stop`
- **THEN** 状态是 `blocked`，插件没有调用取消、没有给会话发消息；之后那个会话写进文档的 `worked` 不会被当成收尾信号

#### Scenario: ready 时强制停

- **WHEN** 状态是 `ready`，人用 `force: true` 调用 `stop`
- **THEN** 与默认 `ready` 停法相同：立刻写 `blocked(human-stop)`，并追加一行轮次记录

#### Scenario: 已经停住时再强制停

- **WHEN** 状态是 `blocked`，人用 `force: true` 调用 `stop`
- **THEN** 返回「已经停着」，状态块一个字节都没变
