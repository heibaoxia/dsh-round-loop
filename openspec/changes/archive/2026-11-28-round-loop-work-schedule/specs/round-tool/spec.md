# Spec Delta

## MODIFIED Requirements

### Requirement: start 之后不用再点第二次

`start` 成功时 MUST 只负责把文档推到第一轮（写 `ready` 或直接进 `running`），之后的每一轮由 ticker 自动接，MUST NOT 要求人再调一次工具。

`start` 成功但此刻在窗口外时，返回 MUST 说清「现在窗口外，下一个窗口 <时间> 自动开跑」，MUST NOT 说「下一拍自动开跑」；窗口到了由 ticker 自动开，MUST NOT 要求人再调一次工具或点开始。

#### Scenario: 第二轮自动开

- **WHEN** 第一轮收尾完成、状态回到 `ready`，且此刻在窗口内
- **THEN** 下一轮由 ticker 自己开，用户这一侧不会再看到一次工具调用

#### Scenario: 窗口外 start

- **WHEN** 15:00 调 `start`，下一个窗口是 18:00
- **THEN** 返回「现在窗口外，18:00 自动开跑」；不建会话；18:00 之后由 ticker 开第一轮，不需要人再点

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
