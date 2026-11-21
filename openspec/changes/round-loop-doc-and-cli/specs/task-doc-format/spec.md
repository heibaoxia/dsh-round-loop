# Spec Delta

## Purpose

定义任务文档的结构与状态语义：插件只靠文档本身就能判断这一轮处在哪一步、整份文档还有没有活，不需要任何外部的进度文件或内存状态。

## ADDED Requirements

### Requirement: 文档由四段固定结构组成

任务文档 MUST 由四段组成，其余正文插件不读也不改：顶部状态块（HTML 注释）、`## 目标`、`## 清单`、`## 轮次记录`。状态块 MUST 位于文件开头（允许 BOM 与空行）的 HTML 注释里，Markdown 渲染时不可见。

#### Scenario: 四段齐全

- **WHEN** CLI 读取一份带状态块、`## 目标`、`## 清单`、`## 轮次记录` 的 Markdown
- **THEN** `check` 退出码为 0，`status` 能给出状态、轮次与清单计数

#### Scenario: 缺段

- **WHEN** 文档缺少 `## 清单`
- **THEN** `check` 退出码为 1，并在 stderr 指出缺的是哪一段

### Requirement: 状态块字段

状态块 MUST 至少包含 `format`、`state`、`round` 三个字段，MAY 包含 `owner`、`session`、`baseline`、`reason`、`updated`。插件 MUST 忽略不认识的字段，也 MUST NOT 因为多出字段而失败。`format` 不是插件认识的版本时，`check` MUST 以退出码 1 结束。

#### Scenario: 多出未知字段

- **WHEN** 状态块里多出一行 `note: 随手写的`
- **THEN** `check` 退出码 0，其余判定不受影响

#### Scenario: 不认识的格式版本

- **WHEN** 状态块写 `format: 99`
- **THEN** `check` 退出码 1，并说明只认识哪些版本

### Requirement: 六个状态

`state` MUST 是 `ready`、`running`、`worked`、`closing`、`done`、`blocked` 之一；其余任何值 MUST 被判为非法状态。

#### Scenario: 写了个自造状态

- **WHEN** 状态块写 `state: in-progress`
- **THEN** `check` 退出码 1，并列出六个合法值

### Requirement: 状态的所有权与转移校验

执行方 MUST 只有两个写权限：`running → worked`、`worked → done`；其余转移 MUST 只由插件写。任何写入 MUST 带上看它时的旧状态做比较交换，旧状态对不上时 MUST 拒绝写入并以退出码 4 结束，文件字节不变。

写错靠三件事发现：状态字段的非法值、状态与清单证据不符（`done` 但清单未空、`worked` 但清单哈希没动）、以及每次写入的旧状态对不上。

#### Scenario: 执行方越权写 done

- **WHEN** 文档处于 `closing`，有人把 `state` 直接改成 `done`
- **THEN** `check` 退出码 2，并指出 `done` 只能在 `worked` 之后、且清单未勾为 0 时才成立

#### Scenario: 比较交换失败

- **WHEN** CLI 用 `--expect running` 写 `worked`，但文件里已经是 `closing`
- **THEN** 退出码 4，文件字节不变

### Requirement: 清单是唯一进度源

`## 清单` 的每一项 MUST 单独一行，以 `- [ ]` 或 `- [x]`（大小写不敏感）开头。插件 MUST 按行数，MUST NOT 读取正文、表格或别的小节里的任何数字、百分比、「已完成 N 项」这类自述。

#### Scenario: 正文吹的数字不算

- **WHEN** 正文写着「已完成 8 项」，而清单里只有 3 项是 `[x]`
- **THEN** `status` 报告 3/N，不报告 8

### Requirement: 单调约束

插件 MUST 满足三条单调约束：已勾项数只增不减；未勾项 MUST NOT 整条消失；清单总项数 MAY 增加。删项 MUST 只能由人用 `--allow-remove` 显式放行。

#### Scenario: 未勾项被删掉

- **WHEN** 上一轮基线里有 4 个未勾项，这一轮只剩 2 个，且没有人跑过 `--allow-remove`
- **THEN** `check` 退出码 2，指出消失的是哪两项

#### Scenario: 往清单末尾追加

- **WHEN** 执行方在清单末尾追加一条新项，其余不变
- **THEN** `check` 退出码 0，`status` 的总项数加一

### Requirement: 清单哈希

插件 MUST 用「去掉首尾空白后的清单行序列」算一个哈希，写进状态块的 `baseline`。这个哈希 MUST 是「这一轮到底有没有推进」的唯一依据。

#### Scenario: 只改正文不算推进

- **WHEN** 一轮里只改了正文，清单行一个字没变
- **THEN** 清单哈希不变，runner 据此判为假完成

### Requirement: 完成的机械条件

「清单已清空」MUST 严格等于「未勾项为 0」。它 MUST 是 `done` 的必要条件，而不是充分条件：是否真的结束由 runner 再叠加终验命令决定。

#### Scenario: 清单清空

- **WHEN** 清单里所有项都是 `[x]`
- **THEN** `status` 报告 `remaining: 0`

### Requirement: 正文不被改写

除状态块外，插件 MUST NOT 修改文档的任何字节；`tick` 只允许改清单里对应那一行的勾选符，`state` 只允许改状态块。

#### Scenario: tick 只动一行

- **WHEN** 对第 3 项执行 `round-loop tick <doc> --item 3`
- **THEN** 除第 3 行的 `- [ ]` 变成 `- [x]` 之外，文件字节不变
