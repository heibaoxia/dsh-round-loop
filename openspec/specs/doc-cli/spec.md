# doc-cli Specification

## Purpose
给出一套不依赖 DeepSeek Harness 的命令行：人、CI、别的 harness 都能用它读任务文档的进度、改状态、勾清单——这一层是后面插件半身的公共底座，也是唯一能离线验证判定逻辑的地方。

## Requirements

### Requirement: 离线可用

`round-loop` MUST 只依赖 Node >= 20 与文件系统，MUST NOT 需要 DSH 在跑，MUST NOT 联网，也 MUST NOT 在文档层起子进程。终验命令由 runner 执行，不属于本命令集。

#### Scenario: 没装 DSH 也能跑

- **WHEN** 在一个只有 Node 的环境里执行 `round-loop status <doc>`
- **THEN** 正常输出状态并退出 0

### Requirement: 六条命令

CLI MUST 提供互不重叠的六条命令：`adopt`、`check`、`status`、`tick`、`state`、`archive`。每条命令 MUST 支持 `--help` 说明用途、参数与退出码。自动归档由 runner 在正常收尾中触发；CLI `archive` 是维护入口，不是自动接力步骤。

#### Scenario: 列帮助

- **WHEN** 执行 `round-loop --help`
- **THEN** 六条命令与一句话说明都列出来，并说明 `archive` 供维护使用

### Requirement: 退出码约定

CLI MUST 使用同一套退出码：0 成功或通过；1 文档格式或内容错误；2 声明与证据不符；3 需要人工确认；4 并发冲突（比较交换失败）。

#### Scenario: 退出码可被判读

- **WHEN** CI 在 `check` 之后读退出码
- **THEN** 只靠 0 / 1 / 2 / 3 / 4 就能决定是放行、报错还是等人

### Requirement: 机器可读输出

每条命令 MUST 支持 `--json`，输出一个单行或不带装饰的 JSON 对象；字段名与含义 MUST 在多次运行之间稳定，MUST NOT 混入给人看的措辞。

#### Scenario: JSON 输出

- **WHEN** 执行 `round-loop status <doc> --json`
- **THEN** stdout 是一个可被 `JSON.parse` 直接解析的对象，含 `state`、`round`、`done`、`remaining`、`total`、`hash`

### Requirement: 只读命令真的只读

`status` 与 `check` MUST NOT 修改文件（包括 mtime）。`tick` MUST 只改清单里对应那一行，`state` MUST 只改状态块。

#### Scenario: status 不写盘

- **WHEN** 执行 `status` 前后比对文件哈希与 mtime
- **THEN** 两者都不变

### Requirement: 勾选可以撤销

`tick` MUST 支持 `--undo` 把一项改回未勾，并在 `## 轮次记录` 追加一行「撤销勾选」。撤销 MUST 被视为一条需要人看见的事件。

#### Scenario: 撤销勾选

- **WHEN** 对已勾的第 5 项执行 `tick --item 5 --undo`
- **THEN** 该行变回 `- [ ]`，轮次记录多一行撤销说明

### Requirement: 状态写入必须带旧值

`state` MUST 要求 `--expect <旧状态>` 与 `--set <新状态>` 同时给出，旧值对不上时 MUST 以退出码 4 结束且不写文件。`--set` 的值 MUST 在六个合法状态之内。

#### Scenario: 并发写

- **WHEN** 两个进程同时用 `--expect ready` 把状态改成 `running`
- **THEN** 只有一个成功（退出 0），另一个退出 4，文件里只留一个结果

### Requirement: 写盘要么成功要么不动

所有会修改文件的命令 MUST 用原子写（同目录临时文件 + 改名）；中途失败时原文件 MUST 保持不变，MUST NOT 留下半截内容或孤儿临时文件。

#### Scenario: 写到一半被打断

- **WHEN** 进程在写完临时文件、改名之前被杀
- **THEN** 原文件内容不变，下次运行不会被临时文件干扰

### Requirement: adopt 可以接受一份清单文件

`round-loop adopt <文档> --items <清单文件>` MUST 从该文件读取清单，一行一项，`- [ ]` / `- [x]` 前缀可带可不带（不带时按未勾处理），空行忽略。文件不存在或读不到时 MUST 以退出码 1 结束，文档一个字节不改。不带 `--items` 时 MUST 保持原有行为。

#### Scenario: 从文件带入清单

- **WHEN** `items.txt` 有 6 行，其中 2 行以 `- [x]` 开头，其余是纯文本
- **THEN** 文档 `## 清单` 得到 6 条，前两条已勾，其余未勾

#### Scenario: 清单文件不存在

- **WHEN** `--items` 指向一个不存在的路径
- **THEN** 退出码 1，stderr 说明读不到清单文件，文档不变

### Requirement: adopt 的机器可读输出包含 suspect

`adopt --json` MUST 在原有字段之外给出 `suspect` 数组，每项含 `line`、`text`、`reason`；没有可疑行时给空数组。字段名 MUST 稳定，MUST NOT 混入给人看的措辞。`--items` 被忽略时 MUST 给出 `ignoredItems` 计数。

#### Scenario: 有可疑行

- **WHEN** 对一份带两个缩进子项的文档跑 `adopt --json`
- **THEN** stdout 是合法 JSON，`suspect` 是两项，各带行号与原因

#### Scenario: 没有可疑行

- **WHEN** 对一份清单全部顶格、格式规整的文档跑 `adopt --json`
- **THEN** `suspect` 是 `[]`，退出码 0

### Requirement: status 输出活跃进度与归档计数

`status --json` MUST 返回 `total`、`done`、`remaining`、`archivedTotal`、`completedTotal`、`planTotal`、`hash`、`baseline`、`progressBaseline`、`archiveHash`。普通文本输出 MUST 清楚区分活跃清单与归档项，不得把归档项混入活跃 `total`。

#### Scenario: 归档项不混入活跃总数

- **WHEN** 清单有 5 项（3 勾 2 未勾），归档区有 10 行
- **THEN** `status` 返回 `total=5`、`done=3`、`remaining=2`、`archivedTotal=10`、`completedTotal=13`、`planTotal=15`

### Requirement: archive 是可预演的维护命令

`archive` MUST 只在 `state` 为 `ready`、`done` 或 `blocked` 时执行；`running`、`worked`、`closing` 时 MUST 拒绝，退出码 1，文件字节不变。自动接力期间，只能由 runner 的内部收尾事务自动归档，不允许 CLI 抢写。

CLI `archive` MUST 支持 `--dry-run`（只报告将移动哪些行，不写盘）与 `--json`（至少给出 `moved`、`archivedTotal`、活跃 `remaining`、`round`、`completedTotal`、`planTotal`）。写盘 MUST 在同一文件锁内重读文档并原子完成；内容与判定时不同则 MUST 以退出码 4 结束，文件字节不变。归档时 MUST 更新 `archiveHash`，但不得把归档操作本身误算为新的 Agent 进度。

清单里没有已勾项时，MUST 以退出码 0 结束且不写盘（不追加空的归档行、不追加轮次记录）。v1 文档 MUST 先升级为 v2，CLI `archive` MUST NOT 擅自改变其格式。

#### Scenario: 正在跑时拒绝

- **WHEN** `state` 是 `running` 时执行 `archive`
- **THEN** 退出码 1，stderr 说明文档正在跑，文件字节不变

#### Scenario: 没有可归档的项

- **WHEN** 清单里没有已勾项
- **THEN** 退出码 0，文件字节不变

#### Scenario: dry-run 不写盘

- **WHEN** 执行 `archive --dry-run`
- **THEN** 报告将移动的条目，文件哈希与 mtime 都不变

#### Scenario: 维护归档后累计进度不变

- **WHEN** 活跃清单 5 项（3 勾 2 未勾），执行 `archive` 后再跑 `status`
- **THEN** 活跃清单剩 2 项，归档数增加 3，`completedTotal` 与 `planTotal` 保持归档前相同

#### Scenario: 归档与其他写入竞争

- **WHEN** CLI 读取待归档文档后，另一进程先修改了该文档
- **THEN** `archive` 退出码 4，且不得覆盖另一进程的修改

### Requirement: check --prev 验证条目身份和归档转移

`check --prev` MUST 把活跃清单与归档区作为一个条目多重集进行比较。旧未勾项 MUST 仍以相同文本存在于活跃清单；旧已勾项可以留在活跃清单或以去掉勾选框后的相同文本进入归档区；旧归档项 MUST 原样保留。新增加的活跃条目 MUST 为未勾项。上述身份条件不满足时 MUST 退出码 2 并指出问题项。

#### Scenario: 归档后的单调检查

- **WHEN** 上一版清单有 5 项（3 勾），这一版将 3 条相同文本移入归档区，清单剩 2 条未勾
- **THEN** `check --prev` 退出码 0，`completedTotal` 与 `planTotal` 保持不变（归档是移出活跃队列，不是新完成）

#### Scenario: 归档条目被替换

- **WHEN** 旧归档区有「实现导出」，新归档区删掉该条并加入「处理导出」
- **THEN** `check --prev` 退出码 2，指出归档内容发生未授权替换

#### Scenario: 新增已勾条目

- **WHEN** 新版本清单新增一条 `[x]` 项，而该文本不在旧清单或归档区中
- **THEN** `check --prev` 退出码 2，指出新增条目必须从未勾状态开始
