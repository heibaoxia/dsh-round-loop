# Proposal

## Why

在「选择文档」弹窗里点「格式化」，写入成功且重新校验通过后，面板还要再点一次「加载这份文档」才算加载。这个按钮实际上调的是 `load-plan`，而目标文件已经是 `<工作区>/round-loop/plan.md`，Host 只会返回「就是这份计划本身，已经加载」——一次空操作，却让人以为格式化没有生效、文件跑到了别处。

更坏的一种情况：面板没有解析出工作区时，「格式化」仍然可点，`format-copy` 会退回源文档所在目录去建 `round-loop/plan.md`；面板看的是另一个根，于是格式化确实写了文件，但插件里始终看不到它。这就是「不知道在哪里」的来源。

## What Changes

- 格式化副本写入成功且复检通过后，面板 MUST 直接把这份副本当成当前计划：不再出现第二次「加载这份文档」，监控窗口立刻刷新为 `<工作区>/round-loop/plan.md`，并显示目标路径与校验结果。
- 面板没有解析出工作区时，MUST 禁用「格式化」和「加载这份文档」并说明原因；MUST NOT 让 `format-copy` 按源文档目录猜落点。此时不会写出任何计划。
- 保留现有的安全边界：格式化前先预览、经人确认；覆盖已有 `plan.md` 前先归档；源文件只读；文档正在 `running` / `worked` / `closing` 时禁用格式化。
- 只通过检验、没有经过格式化的源文档，仍然 MUST 由人显式点「加载这份文档」才进计划位——这条路径本来就是「把源文档搬进计划位」，和格式化副本不是一回事。
- 一轮的边界与停止条件不变：轮次仍由文档状态块、清单和轮次记录决定；这次只改「格式化成功后面板怎么认这份计划」，不碰 ticker、会话创建和 `start`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `round-panel`: 修改「面板上能洗文档、能检验」与「选择文档弹窗」两条 requirement：格式化副本复检通过即视为已加载；没有工作区根时禁用格式化与加载，不允许猜落点。

## Impact

- `lib/client.js`：格式化成功分支、无工作区时的按钮状态、成功后的刷新与提示。
- `test/panel-settings.test.mjs`、`test/panel-status.test.mjs` 等相关面板回归：断言不再出现第二次加载、无根时禁用。
- `README.md`：更新「格式化到 `round-loop/plan.md`」的步骤说明。
- 不改 `lib/runner.mjs` / `lib/plan-store.mjs` / Host 路由：`format-copy` 已经是「写入 + 登记」，缺的只是面板承认它。
