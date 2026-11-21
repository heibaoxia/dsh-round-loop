# Spec Delta

## Purpose

把一份已经写了一半、格式随便的 Markdown 转成任务文档格式，同时保证原有正文一个字都不丢——这是这个插件第一个真实用户（一份 1518 行的计划文档）能不能用起来的前提。

## ADDED Requirements

### Requirement: 只插入不改写

`adopt` MUST 只插入状态块与三个固定小节，MUST NOT 改写、删减、重排原文的任何一行。原文 MUST 原样保留在插入内容之后，插件之后也不读它。

#### Scenario: 原文逐字节保留

- **WHEN** 对一份 800 行的文档执行 `adopt`
- **THEN** 原有 800 行按原顺序完整出现在结果里，逐字节相同

#### Scenario: 原有标题层级不被改动

- **WHEN** 原文里已经有 `## 清单` 之外的 `## 背景`、`## 方案对比`
- **THEN** 这两个标题原样保留，不合并、不降级

### Requirement: 复用已有清单

原文里已经存在 `- [x]` / `- [ ]` 的行时，`adopt` MUST 原样复用它作为清单，MUST NOT 重新编号、改写措辞、合并或拆分条目。原文里有多处勾选列表时，MUST 取第一条连续的列表，并在输出里说明取了哪一段。

#### Scenario: 已有清单

- **WHEN** 原文第 40 行起有 12 条 `- [x]` / `- [ ]`
- **THEN** 这 12 条原样进入 `## 清单`，顺序与措辞不变

#### Scenario: 多段勾选列表

- **WHEN** 原文有两段不相邻的勾选列表
- **THEN** 取第一段，并在结果里列出第二段所在行号，等人处理

### Requirement: 没有清单时必须等人

原文里一条勾选项都没有时，`adopt` MUST 以退出码 3 结束，MUST NOT 自行编写任何「你做过什么」的清单。

#### Scenario: 没有勾选项

- **WHEN** 原文通篇没有 `- [ ]` 或 `- [x]`
- **THEN** 退出码 3，stderr 说明「需要人给一份清单」，文件不变

### Requirement: 幂等

对已经是目标格式的文档再次执行 `adopt`，MUST 输出与原文件逐字节相同的内容，并以退出码 0 结束。

#### Scenario: 跑第二次

- **WHEN** 对已经 adopt 过的文档再跑一次 `adopt`
- **THEN** 退出码 0，文件字节不变

### Requirement: 先看再写

`--dry-run` MUST 打印将要产生的 diff 并以退出码 0 结束，MUST NOT 修改文件。不带 `--dry-run` 时，MUST 用原子写落地（写临时文件再改名），失败时不留半截文件。

#### Scenario: 预演

- **WHEN** 执行 `adopt --dry-run`
- **THEN** 只打印 diff，文件 mtime 不变

### Requirement: adopt 之后不会自己跑起来

`adopt` 写出的状态块 MUST 是 `state: blocked`，`reason: "adopt 完成，等人确认"`。把状态改成 `ready` MUST 是人的显式动作。

#### Scenario: 格式化完停住

- **WHEN** `adopt` 成功写完一份文档
- **THEN** `round-loop status` 显示 `blocked`，runner 不会开任何对话

### Requirement: 不替人编目标与历史

`## 目标` MUST 以占位文本插入（明确写着「一句话：什么样的活算这一块」），`## 轮次记录` MUST 只插入小节标题与一行说明，MUST NOT 从正文里猜测并归并历史段落。

#### Scenario: 目标占位

- **WHEN** 原文没有 `## 目标`
- **THEN** 插入的是占位文本，不是一个猜出来的目标句

#### Scenario: 历史段落

- **WHEN** 原文里有六段「本轮更新（11-14 晚）」这样的段落
- **THEN** 它们原样留在正文里，不进 `## 轮次记录`
