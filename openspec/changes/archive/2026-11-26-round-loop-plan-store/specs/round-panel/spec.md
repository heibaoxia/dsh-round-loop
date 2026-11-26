# Spec Delta

## MODIFIED Requirements

### Requirement: 面板上能洗文档、能检验

面板 MUST 提供只读检验和格式化副本两个操作。检验 MUST 逐条显示问题，且 MUST NOT 修改源文档。格式化副本 MUST 先展示变更预览、清单条数、清单来源和目标路径，经人确认后才写入。目标文件 MUST 是 `<工作区>/round-loop/plan.md`；目标已存在时 MUST 先把旧的一份归档到 `round-loop/archive/<时间戳>-plan.md`，归档成功后再覆盖，MUST NOT 直接丢弃旧计划。格式化 MUST 以源文件为输入生成新内容，MUST NOT 修改、移动或删除源文件。格式化后的副本 MUST 重新校验；校验通过后才显示“使用此文档”。格式化遇到正在运行的计划时 MUST 禁用并说明原因。

#### Scenario: 洗一份没有清单的文档

- **WHEN** 人为没有可复用勾选项的文档点击“格式化副本”
- **THEN** 面板提示需要提供清单并显示输入区域，源文档与目标文件都不变

#### Scenario: 检验一份坏文档

- **WHEN** 人选中一份缺少 `## 清单` 的文档并点击“检验”
- **THEN** 面板逐条列出缺失小节与下一步，源文档一个字节都不改

#### Scenario: 格式化副本预览

- **WHEN** 人为不符合当前格式的源文档点击“格式化副本”
- **THEN** 面板显示预览摘要、预期清单和建议的目标路径 `round-loop/plan.md`，尚未写入任何文件

#### Scenario: 确认生成副本

- **WHEN** `round-loop/plan.md` 不存在且人确认预览
- **THEN** 插件把转换后的文档原子写入 `round-loop/plan.md`，源文件字节与修改时间保持不变

#### Scenario: 目标冲突

- **WHEN** `round-loop/plan.md` 已存在且人确认预览
- **THEN** 旧的一份先归档到 `round-loop/archive/` 且内容不变，新内容随后写进 `plan.md`，源文件字节不变

#### Scenario: 副本校验后使用

- **WHEN** 格式化写入成功且重新校验通过
- **THEN** 面板显示目标路径、校验结果和“使用此文档”，但在用户确认前不把它当成已加载的计划

#### Scenario: 校验只读

- **WHEN** 人点击“检验”查看有问题的文档
- **THEN** 面板逐条列出 `check` 的问题和下一步，源文件字节与修改时间不变

#### Scenario: 跑到一半不能洗

- **WHEN** 选中的文档状态是 `running`
- **THEN** “格式化副本”按钮禁用，说明当前轮次不能被格式化打断
