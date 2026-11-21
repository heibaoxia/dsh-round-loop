# Spec Delta

## Purpose

让人在一个面板上配好那两句话和颗粒度，并随时看清「跑到第几轮了、卡在哪、为什么卡住」——不用去翻文档顶部的注释。

## ADDED Requirements

### Requirement: 面板能配的四样东西

面板 MUST 能编辑：开场句模板、收尾句模板、颗粒度（自然语言单行）、可选终验命令，以及轮数上限。这些配置 MUST 存在 DSH 自己的目录（`~/.dsh/round-loop/`）里，MUST NOT 写进任务文档。

#### Scenario: 改颗粒度

- **WHEN** 人在颗粒度框里写「一次 1–2 个 change」并保存
- **THEN** 下一轮的开场句里出现这句话，原样不改写、不校验

#### Scenario: 配置不落进文档

- **WHEN** 保存模板后对任务文档做字节比对
- **THEN** 文档除状态块外没有任何变化

### Requirement: 只读的轮次列表

面板 MUST 列出每一轮：轮号、状态（中文字）、开始时间、耗时、会话入口、最后一次信号。MUST NOT 提供「跳过这一轮」「直接标记完成」这类绕过判定的按钮。

#### Scenario: 看第 7 轮

- **WHEN** 打开面板
- **THEN** 最上面是最新一轮，含状态、跑了多久、点得到会话

### Requirement: 停按钮

面板 MUST 提供一个停按钮，点它等价于调用 `stop`。停过之后 MUST 显示一个恢复入口，恢复等价于 `resume`。

#### Scenario: 停与恢复

- **WHEN** 点停，然后点恢复
- **THEN** 状态从 `running`（或 `worked`）变成 `blocked`，再变回 `ready`

### Requirement: 文档是唯一真相

面板 MUST 以任务文档的当前内容为准渲染状态；MUST NOT 缓存一份「面板自己记着的状态」，也 MUST NOT 在文档与缓存冲突时相信缓存。刷新面板 MUST 拿到的是文件里的真实值。

#### Scenario: 人手工改了文档

- **WHEN** 人直接在编辑器里把状态从 `blocked` 改成 `ready` 并保存
- **THEN** 面板下一次刷新就显示 `ready`，不会把状态改回去

### Requirement: 卡住要说清为什么

状态是 `blocked` 时，面板 MUST 显示原因（人叫停 / 假完成 / 终验没过 / 单轮超时 / 到轮数上限 / 空转 / 写不进文档），并 MUST 显示人能做的下一步。

#### Scenario: 假完成

- **WHEN** 状态因假完成进入 `blocked`
- **THEN** 面板写明「清单没动」，并给出「看一眼会话 / 恢复 / 停」三个入口

### Requirement: 面板坏了不影响跑

面板请求失败、Host 路由不可用、客户端脚本报错时，MUST NOT 影响 ticker 与文档判定。客户端半身的 `apply()` MUST NOT 抛异常。

#### Scenario: 面板打不开

- **WHEN** 面板脚本加载失败或 Host 路由返回 500
- **THEN** 插件继续按文档状态推进轮次，只是人看不到界面
