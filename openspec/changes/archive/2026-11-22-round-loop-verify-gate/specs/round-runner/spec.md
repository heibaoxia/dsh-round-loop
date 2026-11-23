# Spec Delta

## REMOVED Requirements

### Requirement: 四层停止条件

**Reason**: 新增「文档不合法」这一条停止条件，总数与优先级都变了；口径由下一节的五层停止条件定义。

**Migration**: 原来四种停止的触发方式与写入的原因码都不变。新增的第五种只在文档被判不合法时触发，写 `blocked` + `check-failed`。

## ADDED Requirements

### Requirement: 五层停止条件

插件 MUST 在以下任一条件成立时停下：文档不合法（`check` 退出码非 0）；人调用停；`round` 超过 `maxRounds`（默认 20）；连续 2 轮的清单哈希与上一轮相同（空转）；终验命令非 0。每一条 MUST 写 `blocked` 并写明原因，`done` MUST 只由收尾判定产生。文档合法性 MUST 先于其余四条判定。

#### Scenario: 连着两轮没动

- **WHEN** 第 7、8 两轮收尾后清单哈希都与各自轮初相同
- **THEN** 写 `blocked`（原因：连续 2 轮空转），不再开下一轮

#### Scenario: 到轮数上限

- **WHEN** `round` 已达到 `maxRounds` 而清单还有未勾项
- **THEN** 写 `blocked`（原因：到轮数上限），不自动加轮

#### Scenario: 文档坏了又到轮数上限

- **WHEN** 文档已经到 `maxRounds`，同时 `## 清单` 被删掉
- **THEN** 写 `blocked` 的原因是 `check-failed`，不是 `max-rounds`

### Requirement: 每一拍先判文档是否合法

状态是 `ready`、`worked`、`closing` 时，插件 MUST 在决定动作之前用当前解析结果跑一次结构判定；退出码非 0 时 MUST 写 `blocked`（原因 `check-failed`，附前几条问题），MUST NOT 开对话、MUST NOT 发收尾句、MUST NOT 判 `done`。状态是 `running` 时 MUST NOT 判（允许正在写的中间态），状态是 `done` 时按下一节处理。判定 MUST 复用已解析的模型，不额外读文件。

#### Scenario: 清单被删掉

- **WHEN** 一份 `worked` 文档的 `## 清单` 整节被删掉
- **THEN** 下一拍写 `blocked`（`check-failed`），不发收尾句，不判 `done`

#### Scenario: 自造状态

- **WHEN** 状态块写 `state: in-progress`
- **THEN** 下一拍写 `blocked`（`check-failed`），不再永久 `noop`

#### Scenario: 正在跑的中间态

- **WHEN** 文档状态是 `running`，且 `## 清单` 暂时缺一小节以外的东西（例如正文正在被写）
- **THEN** 这一拍不判、不改状态，等它写成 `worked`

### Requirement: 收尾复核前再判一次

收尾回合安静之后、写 `done` 或 `ready` 之前，插件 MUST 重新读文档并再判一次合法性；不合法时 MUST 写 `blocked`（`check-failed`），MUST NOT 签字完成。

#### Scenario: 收尾回合把清单删了

- **WHEN** `closing` 状态下这一轮把 `## 清单` 删掉，随后安静
- **THEN** 写 `blocked`（`check-failed`），`round` 不增加，不写 `done`

### Requirement: 不合法时只停不重写

文档已经因 `check-failed` 停住、且仍然不合法时，插件 MUST NOT 每拍重写状态块，也 MUST NOT 每拍追加轮次记录；它 MUST 只在面板备注里保留一条可见说明。

#### Scenario: 连续三拍都不合法

- **WHEN** 文档因 `check-failed` 停住后连着三拍仍然不合法
- **THEN** `## 轮次记录` 只多一行，状态块的 `updated` 只变一次

### Requirement: done 不被拉回

状态是 `done` 的文档即使被人改坏，插件 MUST NOT 改写它的状态（`done` 只进不出），MAY 在面板备注里提示。

#### Scenario: 改坏一份已完成的文档

- **WHEN** 文档是 `done`，有人删掉了 `## 轮次记录`
- **THEN** 下一拍状态仍是 `done`，插件没有写任何字节

### Requirement: 别处正在跑的文档不改状态

文档状态是 `running` 且状态块里的 `owner` 不是本 Host 时，即使判定为不合法，插件 MUST NOT 写 `blocked`；它 MUST 只记一条面板备注。

#### Scenario: 两个 Host

- **WHEN** 文档 `owner` 是另一台 Host，且文档缺小节
- **THEN** 本 Host 不改状态，只在自己的面板备注里说明
