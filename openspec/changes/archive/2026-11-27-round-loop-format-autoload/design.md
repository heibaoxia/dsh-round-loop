# Design

## Context

见 `proposal.md`。要点是：`format-copy` 已经做完「写 `<工作区>/round-loop/plan.md` → 覆盖前归档 → 复检 → 登记配置」；对这条路径再调 `load-plan` 只会得到 `alreadyLoaded: true`。面板之所以还留着那一步，是因为 `round-panel` 旧规范要求「校验通过后才显示『加载这份文档』，在人点它之前不把这当成已加载」。

另一个现有约束：`format-copy` 的落点计算是 `root || workspaceRootOf(source)`。面板的 `planView` 只看当前会话解析出的工作区根；两者在「面板还没有根」时会分叉，形成「文件写了但插件看不到」。

## Goals / Non-Goals

**Goals:**

- 格式化副本复检通过后，面板立刻把 `<工作区>/round-loop/plan.md` 当成当前计划，不需要第二次确认。
- 没有工作区根时，面板不发起任何会落到别处的写入。
- 保留预览、确认、覆盖前归档、源文件只读、跑着时禁用这些既有边界。

**Non-Goals:**

- 不改 `lib/runner.mjs`、`lib/plan-store.mjs` 和 Host 路由的写入逻辑。
- 不改「一轮」的边界、状态机、ticker 和会话创建。
- 不取消预览与确认：格式化仍然先看预览、再点确认。
- 不改变「只通过检验的源文档」那条 `load-plan` 路径。

## Decisions

### 1. 用 `format-copy` 的成功 + `canUse` 当加载信号

`format-copy` 返回 `ok: true` 且 `canUse: true` 时，说明副本已经写完、复检通过、配置已登记。客户端在这个分支直接关闭选择文档弹窗、刷新 `/plan`，不再发 `load-plan`。

**替代方案：** 成功后再调一次 `load-plan`。它确实会返回 `alreadyLoaded`，但多一次网络往返、多一个失败分支，而且会让人误以为加载是第二次动作。拒绝。

### 2. 成功时关弹窗，把摘要放到面板状态区

弹窗是模态的；如果成功卡片留在弹窗里，用户仍然看不到后面的计划，观感还是「没加载」。所以成功分支直接 `closeNow('pick')`，把「已格式化并加载：<目标>；检查通过；旧计划归档到 <backup>」压成一段 `message` 放到状态区，再 `refresh()`。

**替代方案：** 保留成功卡片和「知道了」。少一次自动关闭，但多一次点击，且用户可能停在卡片上继续以为没加载。拒绝。

### 3. 复检失败不冒充已加载

`format-copy` 写入成功但 `canUse: false` 时，`plan.md` 已经在磁盘上，但面板的 `planView` 会把它标成「读不了」。客户端保留弹窗、显示 `check` 的问题和备份路径，不关闭、不刷新成 loaded。**这条路径不自动加载**，因为加载一份读不了的计划没有意义。

### 4. 面板先要求有工作区根

`renderPickCheck` 里新增 `!root` 判断：没有 `snapshot.root` 时，「格式化」与「加载这份文档」都禁用，并显示「还没有解析出工作区：先在左边打开一个对话」。这比让 `format-copy` 退到源文档目录更诚实，也避免面板与会话工作区分叉。

**替代方案：** 让 `format-copy` 在没有 `root` 时自己按源文件推落点并在返回里报 `root`，再由面板跳过去。跨工作区跳转与「工作区只跟随当前对话」的既有规则冲突，拒绝。

### 5. 服务端保持「没 root 就按源文件推」以兼容非面板调用

只改客户端，不改 `format-copy` 的兜底。`test/format-copy.test.mjs` 与 CLI 之外的调用方依赖这个兜底；面板是唯一会传 `root` 的调用方，把守卫放在面板即可。

## Risks / Trade-offs

- [自动关闭弹窗后，`refresh()` 的 `/plan` 还没回来，面板短暂显示旧状态] → `refresh()` 会重跑 GET + SSE；`message` 与旧卡片同帧出现，用户能看到「已格式化并加载」再等状态刷新。必要时在 `message` 里保留目标路径。
- [格式化成功但配置没登记（`registered: false`）] → 计划本身仍然可读；面板照样显示它，只是会话设置不沿用。`message` 里写明目标路径，用户仍可打开设置保存。
- [旧回归断言「格式化后出现『加载这份文档』」会失败] → 这是本次行为变更的预期；同步改 `test/panel-settings.test.mjs` 的 3.4。
- [没有根的判断依赖 `snapshot` 已到] → 在 `snapshot` 为 null 时按「没有根」处理，宁可禁用也不猜。状态区已有「正在读当前工作区的计划…」提示。
- [用户只想看格式摘要，不想弹窗消失] → 摘要仍会以 `message` 留在状态区，不丢信息。

## Migration Plan

客户端单文件改动。回滚只需还原 `lib/client.js` 与对应测试；Host、runner、plan-store 不动。归档时把 `round-panel` 的 delta 合进主规范。

## Open Questions

无。
