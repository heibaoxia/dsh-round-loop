# Spec Delta

## MODIFIED Requirements

### Requirement: 新对话设置弹窗

面板 MUST 提供一个「新对话设置」按钮，点开的弹窗 MUST 包含对话模式、运营商、模型、思考强度，以及开场句与收尾句两段任务指令。颗粒度、终验命令、轮数上限 MAY 收进弹窗里的折叠区。没有计划时这个按钮 MUST 禁用并说明原因。保存 MUST 写 `~/.dsh/round-loop/`，MUST NOT 改动 `plan.md`。

开场句输入框上方 MUST 显示一段只读提示，写清插件会自动在这一句前面加上什么：这份任务文档的绝对路径与「本轮约定」。提示 MUST 取当前计划的真实路径；没有计划时不显示。提示 MUST 是只读文字，MUST NOT 可编辑、MUST NOT 参与保存。

#### Scenario: 改模型

- **WHEN** 人在弹窗里选了模型并保存
- **THEN** 下一轮的新会话用这个模型，`plan.md` 字节不变

#### Scenario: 改开场句

- **WHEN** 人在弹窗里改了开场句并保存
- **THEN** 下一轮发出去的那句里是新的开场句

#### Scenario: 没有计划时

- **WHEN** `plan.md` 不存在
- **THEN** 「新对话设置」按钮禁用，并提示先选择文档

#### Scenario: 开场句上方显示自动前缀

- **WHEN** 人打开「新对话设置」，当前计划是 `F:\proj\round-loop\plan.md`
- **THEN** 开场句上方显示只读提示，写明会自动加上这份路径和本轮约定，且提示不随输入变化

#### Scenario: 没有计划时不显示提示

- **WHEN** 面板还没有加载任何计划
- **THEN** 弹窗里的前缀提示不渲染
