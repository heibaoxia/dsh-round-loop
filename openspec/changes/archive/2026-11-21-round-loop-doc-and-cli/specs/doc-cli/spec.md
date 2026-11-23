# Spec Delta

## Purpose

给出一套不依赖 DeepSeek Harness 的命令行：人、CI、别的 harness 都能用它读任务文档的进度、改状态、勾清单——这一层是后面插件半身的公共底座，也是唯一能离线验证判定逻辑的地方。

## ADDED Requirements

### Requirement: 离线可用

`round-loop` MUST 只依赖 Node >= 20 与文件系统，MUST NOT 需要 DSH 在跑，MUST NOT 联网，也 MUST NOT 在文档层起子进程。终验命令由 runner 执行，不属于本命令集。

#### Scenario: 没装 DSH 也能跑

- **WHEN** 在一个只有 Node 的环境里执行 `round-loop status <doc>`
- **THEN** 正常输出状态并退出 0

### Requirement: 五条命令

CLI MUST 提供互不重叠的五条命令：`adopt`、`check`、`status`、`tick`、`state`。每条命令 MUST 支持 `--help` 说明用途、参数与退出码。

#### Scenario: 列帮助

- **WHEN** 执行 `round-loop --help`
- **THEN** 五条命令与一句话说明都列出来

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
