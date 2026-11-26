# plan-store Specification

## Purpose
把插件管的计划收进工作区里一个固定目录：一个工作区只有一份计划，格式化产物落在这里，覆盖前先归档，来源与时间记在旁边，插件只从这里发现计划。

## Requirements

### Requirement: 一个工作区一个插件目录

插件 MUST 把计划固定放在 `<工作区>/round-loop/plan.md`。插件 MUST NOT 在工作区的其他位置创建、移动或删除计划文件。源文档 MUST 保持原样：格式化只读它，不改、不移动、不删除。

#### Scenario: 格式化后的落点

- **WHEN** 人对 `docs/plan-v1.md` 点「格式化副本」并确认
- **THEN** 新文件出现在 `<工作区>/round-loop/plan.md`，`docs/plan-v1.md` 的字节与 mtime 都不变
- **AND** 工作区根目录不出现 `<计划名>.round-loop.md`

### Requirement: 只托管一份计划

插件 MUST 只认 `round-loop/plan.md` 一份计划。`plan.md` 不存在时 MUST 报告「没有计划」，MUST NOT 在工作区其他位置搜索替代文档，MUST NOT 因为目录里还有别的 `.md` 就把它当成计划。

#### Scenario: 目录里只有别的文件

- **WHEN** `round-loop/` 里有 `notes.md` 和 `archive/`，但没有 `plan.md`
- **THEN** 插件报告「没有计划」，不把 `notes.md` 当成计划

#### Scenario: 有 plan.md

- **WHEN** `round-loop/plan.md` 存在且通过格式校验
- **THEN** 插件返回这一份计划及其状态

### Requirement: 覆盖前先归档

写入 `plan.md` 之前，插件 MUST 先把现有的一份改名为 `round-loop/archive/<时间戳>-plan.md`，改成功之后才写新内容。备份失败时 MUST NOT 写新文件。归档目录 MUST 与 `plan.md` 同属 `round-loop/`，备份 MUST NOT 被插件自动清理。

谁写：Host 的 plan store，在「格式化并加载/替换计划」这一次操作里写。
什么时候写：只在替换计划时写；跑轮次期间不动 `archive/`。
写错怎么发现：新内容写完后 MUST 重新校验一次；校验不过就按「覆盖失败」处理——面板显示「这份计划读不了」，并给出最近一份备份的路径，不把它显示成已加载。

#### Scenario: 已有 plan.md 时替换

- **WHEN** `round-loop/plan.md` 已存在，人又格式化并加载另一份文档
- **THEN** 旧的 `plan.md` 出现在 `archive/` 里，内容与替换前一模一样，新内容写进 `plan.md`

#### Scenario: 备份失败不覆盖

- **WHEN** `archive/` 无法写入
- **THEN** `plan.md` 字节不变，操作以失败结束并说明原因

#### Scenario: 覆盖后自检不通过

- **WHEN** 新内容已写入但重新校验不通过
- **THEN** 插件报告这份计划读不了，并给出最近一份备份的路径

### Requirement: 来源与时间记在 plan.json

`round-loop/plan.json` MUST 记 `source`（来源文档绝对路径）与 `formattedAt`（ISO 时间），并在每次写入 `plan.md` 时一起重写。`plan.json` 缺失时插件 MUST 仍能读 `plan.md` 的计划状态，只是不显示来源。

#### Scenario: 记下来源

- **WHEN** 从 `docs/plan-v1.md` 格式化出 `plan.md`
- **THEN** `plan.json` 的 `source` 是那份源文档的绝对路径，`formattedAt` 是这次写入的时间

#### Scenario: 换计划后来源更新

- **WHEN** 用另一份文档替换 `plan.md`
- **THEN** `plan.json` 的 `source` 变成新的来源，`formattedAt` 更新

#### Scenario: plan.json 缺失

- **WHEN** `plan.json` 被删掉而 `plan.md` 还在
- **THEN** 插件照常读出计划状态，只是不显示来源

### Requirement: 配置按固定路径存取

计划的运行设置（对话模式、运营商、模型、思考强度、开场句、收尾句、颗粒度、终验命令、轮数上限）MUST 按 `round-loop/plan.md` 的固定路径存取。换计划之后 MUST 沿用上一份的设置，直到人显式重置。旧路径的配置文件 MUST 保留，MUST NOT 被删除或自动迁移。

#### Scenario: 换计划不清设置

- **WHEN** 上一份计划配过模型 `deepseek-v3`，人替换成另一份文档后打开设置
- **THEN** 面板仍显示 `deepseek-v3`

#### Scenario: 显式重置

- **WHEN** 人点「重置为默认」并保存
- **THEN** 这份计划的设置回到跟随宿主默认，`plan.md` 字节不变

### Requirement: 计划只由固定路径发现

面板、runner 与工具 MUST 只通过 `round-loop/plan.md` 发现当前计划。发现失败（目录不存在、文件读不了）MUST 返回可判读的结果，MUST NOT 抛异常，MUST NOT 让 ticker 停下来。

#### Scenario: 工作区里还有老副本

- **WHEN** 工作区根目录留着旧的 `<计划名>.round-loop.md`
- **THEN** 它不会被当成计划；面板显示 `round-loop/plan.md` 的状态或空状态
