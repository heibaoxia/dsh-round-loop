# Spec Delta

## ADDED Requirements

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
