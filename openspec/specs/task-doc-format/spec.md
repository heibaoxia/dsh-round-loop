# task-doc-format Specification

## Purpose
定义任务文档的结构与状态语义：插件只靠文档本身就能判断这一轮处在哪一步、整份文档还有没有活，不需要任何外部的进度文件或内存状态。

## Requirements

### Requirement: 状态块字段

状态块 MUST 包含 `format: 2`，并至少包含 `state`、`round` 两个字段，MAY 包含 `owner`、`session`、`baseline`、`reason`、`updated`、`progressBaseline`、`archiveHash`。插件 MUST 忽略不认识的字段，也 MUST NOT 因为多出字段而失败。`format` 不是 `2` 时，作为当前可运行任务文档的 `check` MUST 以退出码 1 结束；`format: 1` 只可作为格式化迁移的输入，MUST NOT 直接登记或运行。`progressBaseline` 若存在但不是 `非负整数/非负整数`，或 `archiveHash` 若存在但不是 16 位小写十六进制哈希，`check` MUST 以退出码 1 结束。

#### Scenario: 多出未知字段

- **WHEN** 状态块里多出一行 `note: 随手写的`
- **THEN** `check` 退出码 0，其余判定不受影响

#### Scenario: 不认识的格式版本

- **WHEN** 状态块写 `format: 1` 或 `format: 99`
- **THEN** 当前任务文档的 `check` 退出码 1，并说明只接受 `format: 2`；格式化迁移仍可把旧格式作为输入

#### Scenario: 进度字段格式错误

- **WHEN** 状态块写 `progressBaseline: abc` 或 `archiveHash: 不是真哈希`
- **THEN** `check` 退出码 1，并指出字段格式错误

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

`## 清单` 的每一项 MUST 单独一行，以 `- [ ]` 或 `- [x]`（大小写不敏感）开头。插件 MUST 只从这一节计算活跃 `total`、`done` 和 `remaining`，MUST NOT 读取正文、归档区、表格或别的小节里的任何数字、百分比、「已完成 N 项」这类自述。

清单 MUST 只有两种状态：未勾（`- [ ]`）与已勾（`- [x]`）。除此之外 MUST NOT 存在第三种标记——插件 MUST NOT 支持 `- [~]`、`- [-]`、`- [?]`、`- []` 这类「卡住 / 延后 / 部分完成」的写法。认不出的标记 MUST 按未完成算，并 MUST 被列进 `check` 的 `suspect`（带行号与原因），MUST NOT 被静默当成已勾。一条真的做不下去时，正确做法是整份文档进 `blocked`，而不是给那一条换一个记号。

#### Scenario: 正文吹的数字不算

- **WHEN** 正文写着「已完成 8 项」，而清单里只有 3 项是 `[x]`
- **THEN** `status` 报告活跃清单 `3/N`，不报告正文里的 8

#### Scenario: 第三种标记不被承认

- **WHEN** 清单里有一行 `- [~] 3.2 做了一半`
- **THEN** 这一行不算已勾；`check` 退出码为 0 但 `suspect` 给出行号与原因，runner 不把它当成完成项

### Requirement: 单调约束

插件 MUST 满足以下单调约束：`completedTotal` 与 `planTotal` 只增不减；已有未勾项 MUST NOT 整条消失或被替换；活跃清单总项数 MAY 增加；归档项数只增不减。已有已勾项从 `## 清单` 移入 `## 已归档` MUST 由 runner 自动收尾事务或 CLI 维护命令执行，且 MUST NOT 被算作删项。删项只能由人用 `--allow-remove` 显式放行。

保留全部已有未勾项并追加新的未勾细化项是合法推进；只改已有未勾项文字不是推进。

#### Scenario: 未勾项被删掉

- **WHEN** 上一轮基线里有 4 个未勾项，这一轮只剩 2 个，且没有人跑过 `--allow-remove`
- **THEN** `check` 退出码 2，指出消失的是哪两项

#### Scenario: 往清单末尾追加

- **WHEN** 执行方在清单末尾追加一条新项，其余不变
- **THEN** `check` 退出码 0，活跃清单总项数加一

#### Scenario: 往清单末尾追加细化项

- **WHEN** 执行方保留原有条目，并在清单末尾追加一条新的未勾细化项
- **THEN** `check` 退出码 0，`planTotal` 加一，runner 可以把这轮判为有进展

#### Scenario: 归档不算删项

- **WHEN** 上一份清单有 5 项（3 勾 2 未勾），这一份清单有 2 项未勾且归档区新增 3 行
- **THEN** `check --prev` 退出码 0，不报「消失了 3 项」，`completedTotal` 增加 3

### Requirement: 清单哈希

插件 MUST 用「去掉首尾空白后的活跃清单行序列」计算 `baseline`。该哈希 MUST 用于发现清单变化、并发保护和 CAS；它 MUST NOT 单独作为本轮完成证明。只有 `completedTotal` 增加，或 `planTotal` 增加且单调检查通过，才算本轮有进展。

#### Scenario: 只改正文不算推进

- **WHEN** 一轮里只改了正文，清单行一个字没变
- **THEN** 清单哈希不变，runner 判为 `false-done`

#### Scenario: 只改未勾项文字不算推进

- **WHEN** 一轮里只把一条已有未勾项改写成另一句话，未新增条目、未勾任何条目
- **THEN** 单调检查指出原条目消失，runner 进入 `blocked`

#### Scenario: 哈希变化但没有进度不算完成

- **WHEN** 一轮只改变清单排序或其他不改变累计量的清单文字
- **THEN** 即使哈希变化，runner 仍然进入 `blocked`，不发下一轮收尾完成信号

### Requirement: 完成的机械条件

活跃清单的 `remaining: 0` MUST 是文档进入 `done` 的必要条件，但不是充分条件。runner MUST 先自动归档本轮已勾项，再确认活跃清单为空；如果配置了通用终验命令，还 MUST 等命令退出码为 0。终验命令 MUST 只从人控制的插件设置读取；文档内容和 Agent 调用 `start` 时传入的参数 MUST NOT 新设、覆盖或替换该命令。插件不读取其他系统的状态，也不把模型自述当成完成证明。

#### Scenario: 清单清空

- **WHEN** 活跃清单里所有项都已勾选或移入归档区
- **THEN** `status` 报告 `remaining: 0`

#### Scenario: 归档后清单清空

- **WHEN** 清单里的全部项已勾，runner 收尾事务把它们移入归档区
- **THEN** 活跃清单 `remaining` 为 0，只有通用终验通过后状态才写成 `done`

#### Scenario: Agent 不能替换终验命令

- **WHEN** Agent 调用 `start` 并传入自定义 `gate` 参数
- **THEN** 插件拒绝该参数或忽略它，保留人通过插件设置配置的命令，且不执行 Agent 提供的命令

#### Scenario: 终验失败

- **WHEN** 活跃清单已经清空，但通用终验命令退出非 0
- **THEN** 已归档项保留，文档状态写成 `blocked`，不写 `done`

### Requirement: 正文不被改写

除状态块外，插件 MUST NOT 修改文档的任何字节；允许的例外只有：`tick` 改清单里对应那一行的勾选符；`state` 改状态块；runner 收尾事务或 CLI `archive` 把清单里已勾的整行移入 `## 已归档`（移动时去掉勾选框），追加一条插件事件，并同步状态块中的哈希、进度基线和状态。自动归档、事件追加和状态推进 MUST 在同一次原子写入中完成。

#### Scenario: tick 只动一行

- **WHEN** 对第 3 项执行 `round-loop tick <doc> --item 3`
- **THEN** 除第 3 行的 `- [ ]` 变成 `- [x]` 之外，文件字节不变

#### Scenario: 自动归档只动已勾行

- **WHEN** 收尾事务处理一份清单 5 项（其中 3 项已勾）的文档
- **THEN** 清单只剩 2 行未勾，归档区多 3 行（不带勾选框），轮次记录多 1 条，其他正文保持不变

### Requirement: 文档由五段固定结构组成

当前可运行的任务文档 MUST 使用 `format: 2`，并由顶部状态块（HTML 注释）、`## 目标`、`## 清单`、`## 已归档`、`## 轮次记录` 五段组成，且 MUST 按这个顺序出现。状态块 MUST 位于文件开头（允许 BOM 与空行）的 HTML 注释里，Markdown 渲染时不可见。其他正文可以存在，但不是插件的进度源。旧 `format: 1` 文档 MUST NOT 被当前运行器直接运行；人可以将它格式化为 v2 新文档，迁移操作 MUST 保留源文件。

#### Scenario: 五段齐全

- **WHEN** CLI 读取一份 `format: 2`、五段顺序正确的 Markdown
- **THEN** `check` 退出码为 0，`status` 给出活跃清单状态和归档计数

#### Scenario: v2 缺段或顺序错误

- **WHEN** `format: 2` 的文档缺少 `## 已归档`，或五段顺序不正确
- **THEN** `check` 退出码 1，并指出缺少或位置错误的小节

#### Scenario: v2 仍保留下一步段

- **WHEN** `format: 2` 的文档包含结构标题 `## 下一步`
- **THEN** `check` 退出码 1，并说明 v2 不再支持该小节

#### Scenario: 旧格式仍然能读

- **WHEN** 读取一份 `format: 1`、只有四段的 Markdown
- **THEN** 插件识别它是旧格式，当前 `check` 不允许将它作为可运行文档；它只能作为生成 v2 副本的迁移输入

#### Scenario: 旧格式通过副本迁移

- **WHEN** 人将 `format: 1` 文档格式化为 v2
- **THEN** 新文件通过 `check`，源文件字节保持不变，旧文件不能直接开始新一轮

### Requirement: 已归档是插件维护的历史投影

`## 已归档` 里的行 MUST NOT 以 `- [ ]` 或 `- [x]` 开头。插件 MUST NOT 把归档行算进活跃清单的 `total`、`done`、`remaining` 或活跃清单哈希；`status` MUST 单独给出 `archivedTotal`。归档项只允许由 runner 的自动收尾事务或 CLI 维护命令从 `## 清单` 移入，执行方 MUST NOT 手工增删归档项。

插件 MUST 为归档区计算 `archiveHash`。当状态块存在 `archiveHash` 且它与当前归档区规范化行哈希不一致时，`check` MUST 退出码为 1，runner MUST 停止接力并写入 `blocked`，不得继续使用这份文档。

#### Scenario: 归档行不计活跃进度

- **WHEN** 清单有 5 项（3 勾 2 未勾），归档区有 10 行
- **THEN** `status` 的 `total` 是 5、`done` 是 3、`remaining` 是 2、`archivedTotal` 是 10

#### Scenario: 归档区里出现勾选框

- **WHEN** `## 已归档` 里有一行 `- [x] 旧项`
- **THEN** `check` 退出码 1，指出归档区不许带勾选框

#### Scenario: 归档哈希不一致

- **WHEN** 状态块的 `archiveHash` 与归档区当前内容不一致
- **THEN** `check` 退出码 1，runner 不开下一轮并把文档置为 `blocked`

### Requirement: 插件保存本轮进度基线

v2 状态块 MAY 包含插件字段 `progressBaseline`，格式 MUST 为非负整数对 `completedTotal/planTotal`；v1 文档可以没有该字段。runner 开始一轮时 MUST 写入当前基线，收尾判定后 MUST 更新或清除它。`completedTotal` MUST 等于归档项数加活跃清单已勾项数；`planTotal` MUST 等于归档项数加活跃清单全部项数。

#### Scenario: 基线可恢复

- **WHEN** Host 在 `running` 状态重启
- **THEN** runner 从文档中的 `progressBaseline` 和当前清单、归档区重新判断本轮是否有进展，不依赖内存中的计数

#### Scenario: 新增细化项算计划进展

- **WHEN** 本轮保留所有原有未勾项，并新增一条未勾项
- **THEN** `planTotal` 增加，且单调检查通过时本轮可以进入下一轮

### Requirement: 外部等待字段

状态块 MAY 包含可选字段 `wait`，值是执行方写的一条命令。写它的 MUST 是执行方（本轮会话）；插件 MUST NOT 自己生成、补全或改写这条命令。`wait` 只影响 `worked` 之后什么时候发收尾句，MUST NOT 参与「这一轮有没有推进」「清单是否清空」「能不能写 `done`」的任何判定。`check` MUST 忽略它的值，MUST NOT 因为它而改变退出码；缺失或为空 MUST 等价于「不等」。收尾事务 MUST 清掉这个字段，MUST NOT 让它出现在下一轮。

#### Scenario: 没有 wait 字段

- **WHEN** 一份 `format: 2` 文档的状态块里没有 `wait`
- **THEN** `check` 退出码 0，runner 按原有规则在静默窗之后发收尾句

#### Scenario: wait 写了怪值

- **WHEN** 状态块写 `wait: 随便一句话`
- **THEN** `check` 仍然退出码 0（它是可执行命令，不是格式字段），由 runner 在 `worked` 之后按退出码判定

#### Scenario: 插件不替人写

- **WHEN** 一轮收尾事务结束、文档进入下一轮
- **THEN** 新状态块里没有 `wait` 字段，执行方必须在下一轮自己重新声明

#### Scenario: wait 不影响完成判定

- **WHEN** 状态是 `worked`，`wait` 命令一直退出 0，但清单两个累计量都没有增加
- **THEN** runner 仍然判 `false-done`，不因为 `wait` 满足就放行

### Requirement: 本轮结束后停字段

状态块 MAY 包含可选字段 `stopAfter`，表示「这一轮照常收完就停，下一轮不开」。写它的 MUST 是插件（人按「停」时），执行方 MUST NOT 写它；值只作为「排没排」的开关，插件 MUST 把非空当排上、缺失当没排。

`stopAfter` 只影响收尾事务那一刻写 `ready` 还是写 `blocked(human-stop)`，MUST NOT 参与「这一轮有没有推进」「清单是否清空」「能不能写 `done`」「要不要发收尾句」的任何判定。`check` MUST 忽略它，MUST NOT 因为它改变退出码或产生警告。收尾事务（写 `ready` / `done` / `blocked`）MUST 清掉这个字段，MUST NOT 让它出现在下一轮；写 `running` / `worked` / `closing` 时 MUST 原样保留它。

#### Scenario: 没有 stopAfter 字段

- **WHEN** 一份 `format: 2` 文档的状态块里没有 `stopAfter`
- **THEN** 收尾事务写完照旧进下一轮，行为与以前一样

#### Scenario: 排上之后这一轮收完

- **WHEN** 状态块里 `stopAfter: 1`，这一轮收尾判定本该写 `ready`
- **THEN** 状态写 `blocked(human-stop)`，同一次写入里 `stopAfter` 已经被清掉

#### Scenario: 这一轮中间写盘不丢字段

- **WHEN** 插件把状态从 `running` 写成 `worked`，状态块里本来有 `stopAfter`
- **THEN** 写完的状态块里 `stopAfter` 还在，后面的收尾仍然会停

#### Scenario: 不影响判定

- **WHEN** 状态块里有 `stopAfter`，而这一轮清单一行没动
- **THEN** 收尾照样判 `blocked(false-done)`，不因为排了停就算「正常收完」
