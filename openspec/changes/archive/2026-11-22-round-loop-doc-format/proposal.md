# Proposal: 把任意计划文档洗成任务文档格式（Agent 给清单，代码落笔）

## Why

现在要把一份计划文档变成插件认的格式，只有一条路：人先手工在文档里写出顶格 `- [ ]` 清单，再跑
`round-loop adopt`。真实文档大多不长这样——星号列表、缩进子项、通篇没有勾选项、结构散在正文里。
实测：`* [ ]` 开头的清单直接退出 3；带两个缩进子项的清单只收进 1 条，另外两条留在正文里不计数、
也不告诉人。面板与工具都够不到 `adopt`，Agent 更没有办法把它手上的清单交进来。

结果就是：这个插件最重要的一道门槛——「这份文档能不能被识别」——落在人手工排版上。

## What Changes

- **`adopt` 接受外部给的一份清单**：调用方（CLI / 工具 / 面板）可以把清单条目连同勾选状态一起交进来，
  插件把它原样写成 `## 清单`。仍然只插入、不改写原文、幂等、原子写。
- **新增「像清单但不会被算」报告**：缩进子项、`*` / `+` / `1.` 列表符、表格里的勾选，逐行报出行号与原因，
  但一个字节都不改。人看得见还差哪几行，而不是以为洗好了。
- **CLI `adopt --items <文件>`**：一行一项，`[x]` / `[ ]` 原样带入；`--json` 增加 `suspect`。
- **工具新增动作 `format`**：给文档路径与清单，走与 CLI 同一条 core 路径；返回收到的清单、插入摘要、
  `check` 结果与 `suspect`。清单缺失时不失败退出，而是回一段规则要点让 Agent 自己补。
- **新交付一份 Agent 规则文档**：把「清单怎么切、勾选怎么给、什么不许做」写死在一处。宿主有 skills 服务时
  注册成 `round-loop-format` 这份可加载的 skill，没有时随包 Markdown + 工具返回摘要。工具描述只留一句话
  （`round-tool` 规格要求工具描述一屏以内）。
- **允许 Agent 给 `[x]`，且不经人工复核**：这是明确的产品决定。插件自己仍然永远不勾、不编条目。
- **一轮的边界不变**：格式化发生在 `start` 之前，不产生任何一轮；洗完的文档仍然是 `blocked`，
  要开跑仍然必须有显式动作。停止条件也不变（人停 / 轮数上限 / 连续空转 / 终验非 0）。
- **BREAKING**：`adopt` 的 `--json` 输出多一个字段（向后兼容，非破坏）；真正破坏的是行为约定——
  「清单只能从原文复用，没有就等人」变成「清单可以由调用方给」。旧调用方不受影响。

## Capabilities

### New Capabilities

（无。规则文档不作为独立能力，写进 `round-tool` 的交付要求。）

### Modified Capabilities

- `doc-adopt`: 清单来源新增「调用方给定」；新增 `suspect` 报告；明确「不经人工复核」的信任边界与
  「插件不编、不勾」的边界。
- `doc-cli`: `adopt` 增加 `--items`；`--json` 增加 `suspect`；`--items` 与原文清单同时存在时的优先级。
- `round-tool`: 新增 `format` 动作与它的返回契约；随插件交付 `round-loop-format` Skill；清单缺失时
  返回规则要点。

## Impact

- `lib/core/adopt.mjs`：`adoptDocument(text, { items })` + `suspect` 收集。
- `bin/round-loop.mjs`：`adopt --items`、`--json` 输出 `suspect`、帮助文本。
- `lib/runner.mjs`：`format(docPath, { items, dryRun })`，串起读 → adopt → 原子写 → check。
- `lib/index.js`：工具 `action=format` 的参数与返回文本。
- `skills/round-loop-format/SKILL.md`（新）：Agent 规则 v1。
- `test/adopt.test.mjs` 等：新增清单给定、星号/缩进报告、幂等、字节不变、工具动作的用例。
- `README.md`：`adopt --items` 与 `format` 的跑法、`suspect` 的含义。
- 不新增依赖、不联网、不起子进程；CLI 仍然离线可用。
