# Proposal

## Why

现在这套活是人亲手当定时器。Agent Forge 里 12 个会话，开场句一字不差，收尾句只改数字，两句话之间隔着 30 到 752 分钟。人不是在干活，人是在等一个「做完了」的信号，然后回来敲第二句。

这个信号目前没有任何机械依据，只有「我觉得它应该做完了」。而文档自己也不说它在哪一步，所以关掉 DSH、换台机器、换一个 harness 之后，谁都接不上。

这份 change 只做底座：**让文档自己说清楚它在哪一步，并且这件事能被离线验证。** 判定逻辑如果和「建会话、投话」缠在一起，任何一处判定错误都要起一整个 DSH 才能发现；拆出来以后 `node --test` 就能跑，还能顺手给不需要 DSH 的场景用。

## What Changes

- **文档格式**：任意 Markdown 顶部的一段 HTML 注释（状态块：格式版本、状态、轮次、会话、owner、基线）加三个固定小节（`## 目标` / `## 清单` / `## 轮次记录`）。其余正文插件不读、不改。
- **六个状态**：`ready`（待下一轮）、`running`（正在执行）、`worked`（待归档）、`closing`（正在回写）、`done`（已完成）、`blocked`（卡住等你）。执行方只有两个写权限（`running → worked`、`worked → done`），其余转移由插件收口——`done` 是最高风险的转移，不能只由模型签字。
- **机械判定**：勾数、清单哈希、单调约束（勾数只增不减、未勾项不能整条消失、总数可以增）、状态块合法性。全部按行解析，不读正文，不信文档里写的任何数字。
- **`adopt`**：把一份随便写的 Markdown 转成这个格式。只插入、不改写，原文整段沉到下面；幂等，写歪了再跑一次只修四段；`--dry-run` 先出 diff；原文里已有勾选清单就复用，一条都没有就等人确认，模型不许自己编一份「你做过什么」。
- **CLI**：`round-loop`（`bin/round-loop.mjs`），文档层五条命令，统一 `--json` 输出与退出码约定，不依赖 DSH。
- **「一轮」的边界**：一次轮次 = 文档里 `round` 字段的一个值，从写入 `ready` 那一刻开始，到下一次回到 `ready`（`round` 加一）或进入 `done` / `blocked` 结束。这一层只负责记边界和判合法性，不驱动执行。
- **停止条件**（本层能判的部分）：状态进入 `done`、状态进入 `blocked`、`check` 报错。执行侧的停止条件由 `round-loop-runner` 负责。

## Capabilities

### New Capabilities

- `task-doc-format`: 任务文档的四段结构、顶部状态块、六态语义，以及解析与机械判定（勾数、清单哈希、单调约束、状态块合法性）
- `doc-adopt`: 把任意 Markdown 转成任务文档格式——只插入不改写、复用已有清单、幂等、先出 diff
- `doc-cli`: `round-loop` 命令行面——命令集、退出码约定、`--json` 输出、不依赖 DSH 的离线约束

### Modified Capabilities

（无。本仓库此前没有已归档的主规格，这是第一批能力。）

## Impact

- 新增：`lib/core/`（纯 Node，不认识 DSH）、`bin/round-loop.mjs`、`test/*.test.mjs`、`package.json`、`README.md`
- `package.json` 本 change 只声明 `bin` 与 `engines`，**不声明 `dsh.plugin`**：声明了 DSH 就会去加载还不存在的 `lib/index.js`。插件身份由 `round-loop-runner` 那份 change 补上。
- 不改：`openspec/config.yaml`、插件 manifest、`lib/index.js`（下一个 change 才有）
- 依赖：无第三方依赖，Node >= 20，ESM，无构建步骤
- 使用者：CLI 可以单独给人、给 CI、给别的 harness 用；`lib/core` 是 `round-loop-runner` 的底座
