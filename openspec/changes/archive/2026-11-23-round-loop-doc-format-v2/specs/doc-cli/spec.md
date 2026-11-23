## RENAMED Requirements

- FROM: `### Requirement: 五条命令`
- TO: `### Requirement: 六条命令`

## MODIFIED Requirements

### Requirement: 六条命令

CLI MUST 提供互不重叠的六条命令：`adopt`、`check`、`status`、`tick`、`state`、`archive`。每条命令 MUST 支持 `--help` 说明用途、参数与退出码。自动归档由 runner 在正常收尾中触发；CLI `archive` 是维护入口，不是自动接力步骤。

#### Scenario: 列帮助

- **WHEN** 执行 `round-loop --help`
- **THEN** 六条命令与一句话说明都列出来，并说明 `archive` 供维护使用

## ADDED Requirements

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
