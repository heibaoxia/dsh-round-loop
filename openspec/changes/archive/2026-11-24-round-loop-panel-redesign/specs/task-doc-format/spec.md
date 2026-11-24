# Spec Delta

## MODIFIED Requirements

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
