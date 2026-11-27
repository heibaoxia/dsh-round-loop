# Spec Delta

## ADDED Requirements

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

三个动作 MUST NOT 接受 `gate` 参数；传了 MUST 忽略并说明终验命令只能由人在面板里配置。三个动作 MUST NOT 执行任意命令。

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

### Requirement: status 回显当前配置

`status` MUST 在轮次与清单信息之外，回显当前配置原文：开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置。终验命令 MUST 只回显「配了没有」，MUST NOT 回显命令原文。没有任何配置时 MUST 明说「跟随默认/还没配」，MUST NOT 编造。

#### Scenario: 检查刚写好的配置

- **WHEN** 模型调 `status`
- **THEN** 返回里能看到刚写进去的开场句与收尾句原文

#### Scenario: 终验命令不外泄

- **WHEN** 面板里配了终验命令，模型调 `status`
- **THEN** 只看到「终验命令已配置」，看不到命令原文

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: 七个动作，不多不少

**Reason**: 工具从七个动作扩到十个（新增 `load`、`save`、`check`），这条要求的标题与正文都不再成立。

**Migration**: 见同一次变更新增的「十个动作，不多不少」；原有七个动作的名称、参数与语义都不变，调用方无需改动。
