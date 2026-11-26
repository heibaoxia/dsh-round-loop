# Proposal

## Why

插件现在没有「它自己管的地方」：格式化副本写到源文件旁边（`<计划名>.round-loop.md`），面板再按「已登记文档」把工作区里所有这类文件列成一份清单。一个工作区做几份计划，根目录就多几份插件产物，人分不清哪份是插件在管的、哪份只是原始素材。下一步面板要改成「只盯一份计划」，也需要一个稳定的存储位置，否则界面和存储两边都在猜文件在哪。

## What Changes

- 新增：一个工作区里只有一个插件目录 `<workspace>/round-loop/`，里面只有一份计划 `plan.md`。插件只读它、只改它。
- 变更：格式化副本不再写到源文件同目录，目标固定为 `round-loop/plan.md`；工作区其它位置不再产生插件产物。**BREAKING**：`<计划名>.round-loop.md` 这种同目录副本不再生成，已有的文件不受影响、也不自动搬动。
- 新增：覆盖 `plan.md` 之前先备份——旧的复制成 `round-loop/archive/<时间戳>-plan.md`，备份成功才写新的。
- 新增：`plan.json` 记这份计划的来源路径与格式化时间；`plan.md` 被覆盖时一起重写。
- 新增：格式化成功后自动登记这份计划，现在的面板列表里能看到它，也能直接开始跑。
- 变更：计划的运行设置按固定路径读。换计划后沿用上一份的设置（模式、模型、开场句都还在），要清掉得人显式重置。
- 不变：一轮的边界（`ready` → `running` → `worked` → `closing` → `ready`）、三票判定、五层停止条件都不动；插件仍然不存轮次，只读文档。面板的布局也不动——界面改版排在下一个 change。

## Capabilities

### New Capabilities

- `plan-store`: 一个工作区一个插件目录、一份计划；格式化产物落在这里，覆盖前归档，来源与时间记在 `plan.json`，插件从这里发现和读取计划。

### Modified Capabilities

- `round-panel`: 洗文档副本的目标目录与冲突策略——写进 `round-loop/plan.md`，覆盖前归档，不再要求「与源文件同目录」和「同名硬拒绝」。

## Impact

- Host 半身：新增 plan store（发现 / 读取 / 覆盖前归档 / 写 `plan.json` / 登记）；洗文档副本改为写这里。
- 配置：`~/.dsh/round-loop/` 里计划配置的键从「文档绝对路径」变成固定的 `plan.md` 路径。旧键保留不删、不自动迁移。
- 测试：新增 plan store 的离线用例；`test/routes.test.mjs`、`test/panel-settings.test.mjs` 里涉及副本目标路径的断言要改。
- 文档：README 里「格式化副本落在源文件同目录」那段要改。
- 依赖：本 change 是 `round-loop-panel-single-plan` 的前置。
