# Spec Delta

## REMOVED Requirements

### Requirement: 六个动作，不多不少

**Reason**: 新增 `format` 动作后动作数是七个；「不多不少」的口径改由下一节的七动作清单定义。

**Migration**: 旧的六个动作名与行为都不变，调用方不需要改。只读 `action` 枚举的消费者会多看到 `format`。

## ADDED Requirements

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
