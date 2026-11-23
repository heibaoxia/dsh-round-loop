# round-tool Specification

## Purpose
让对话里的 Agent 用一句话把一份任务文档挂上循环，也能中途看进度、叫停、改一句——人不用记命令，Agent 不用猜状态。

## Requirements

### Requirement: start 的前置校验

`start` MUST 在做任何事之前逐条校验：文档存在且 adopt 过、`check` 退出码为 0、开场句与收尾句模板都不为空、这份文档没有被别的 owner 正在跑。任一条不成立时 MUST 拒绝，并在返回文本里写明差的是哪一条。

#### Scenario: 文档没格式化过

- **WHEN** 对一份没有状态块的 Markdown 调 `start`
- **THEN** 返回「这份文档还没有状态块，先跑 round-loop adopt」，文档一个字节不变

#### Scenario: 已经在跑

- **WHEN** 文档状态是 `running` 时再调一次 `start`
- **THEN** 返回当前轮号与状态，MUST NOT 再建一个会话

### Requirement: start 之后不用再点第二次

`start` 成功时 MUST 只负责把文档推到第一轮（写 `ready` 或直接进 `running`），之后的每一轮由 ticker 自动接，MUST NOT 要求人再调一次工具。

#### Scenario: 第二轮自动开

- **WHEN** 第一轮收尾完成、状态回到 `ready`
- **THEN** 下一轮由 ticker 自己开，用户这一侧不会再看到一次工具调用

### Requirement: stop 只停不加锁

`stop` MUST 把状态写成 `blocked`、原因 `human-stop`，并 MUST NOT 删除会话、MUST NOT 清理轮次记录。已经在跑的那一轮 MUST 被允许自然结束（可选 `cancel: true` 取消它）。

#### Scenario: 半路收手

- **WHEN** 第二轮跑着的时候人叫停
- **THEN** 状态 `blocked`，会话还在，文档里的轮次记录完整保留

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

### Requirement: 七个动作，不多不少

工具 MUST 只提供七个动作：`start`、`status`、`stop`、`resume`、`tell`、`peek`、`format`。工具描述 MUST 能在一屏以内读完，MUST NOT 把内部实现细节（CAS、ticker 周期、轮询方式）写进描述，MUST NOT 把「清单怎么切、勾选怎么给」这类长规则写进描述（它们属于随包交付的规则文档）。

#### Scenario: 模型挑动作

- **WHEN** 用户说「这份文档按我的两句模板跑起来」
- **THEN** 模型调用 `start`，参数里带文档路径，不需要它自己判断状态

#### Scenario: 调用不认识的动作

- **WHEN** 传入 `action: "run"`
- **THEN** 返回一条说明可用动作的中文错误文本，MUST NOT 抛异常

#### Scenario: 用 format 洗文档

- **WHEN** 用户说「把这份计划文档洗成你们要的格式」
- **THEN** 模型调用 `format`，并在参数里带上它拆好的清单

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
