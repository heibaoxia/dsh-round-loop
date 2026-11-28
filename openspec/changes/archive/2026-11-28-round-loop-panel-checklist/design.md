# Design

## Context

动机见 [proposal.md](proposal.md) 的 Why；行为契约见 [specs/round-panel/spec.md](specs/round-panel/spec.md)。这里只写落地时要守住的现状与约束。

- 面板拿数据的唯一通道是 Host 每 2 秒推一次的 SSE 快照（`GET /round-loop/api/plan/events` → `planView()` → `runner.snapshot()`），客户端不自己读文件、不额外拉第二份。
- `snapshot()` 目前发 `total` / `done` / `remaining` 三个计数（[lib/runner.mjs](../../../lib/runner.mjs) 的 `snapshot`），条目文本一条都没过线。
- 文档里每条清单项在解析阶段就有 `{ number, checked, text, lineIndex, lineNumber }`；归档区每条有 `{ raw, text, body }`，且归档行不带勾选框。两份都已经在 `loadDoc` 时解析好。
- 「已完成」的一半已经不在活跃清单里：收尾事务把 `[x]` 整行搬进 `## 已归档` 并去掉勾选框。
- 面板测试不装 DOM，用按索引喂 `useState` 的假 React（[test/panel-harness.mjs](../../../test/panel-harness.mjs)）；客户端 `apply()` 不许抛异常。
- 面板现状全部用内联 `style` 对象，没有样式表，也没有 keyframes。

## Goals / Non-Goals

**Goals**

- 面板能把活跃清单逐条画出来，已完成与待做两段，口径与文档一致。
- 数据一次推进：计数与条目来自同一拍快照，不会出现「徽标是新的、条目是旧的」。
- 客户端不加新 `useState`，避免动 `STATE_ORDER` 这条测试契约。

**Non-Goals**

- 不做「正在做」第三态（决定见 D5）。
- 不改 `lib/core/` 的任何判定、不改清单哈希、不改 `progressBaseline`。
- 不改文档格式，不给归档条目补轮次标签。
- 不给面板加任何写入口。

## Decisions

### D1：条目跟着 `snapshot()` 一起发，不新开路由

`runner.snapshot()` 增加两个字段：

```
checklist: [{ number, checked, text }]     // 活跃清单，按文档顺序，勾了的也在里面
archive:   { total: number, items: [text] } // 归档区，按文档顺序（追加顺序）
```

**理由**：一次快照把计数与条目同源推出。若客户端另开一个 `/checklist` 路由，两次请求之间文档可能已经变了，面板会出现「计数 3/5、条目却是 2/5」的自相矛盾；而面板的核心口径是「文档是唯一真相，每次刷新重新读文件」。

**备选与为何不选**：

- 客户端拿 `plan.md` 路径自己 `fetch` 原文再解析 —— 要把整份文档（含正文）暴露给浏览器，还得把 Markdown 解析搬进客户端，与「面板只读快照」的口径冲突。
- 复用 `/plan` 加一个 `?withItems=1` —— 只是把同一个问题挪个位置，还是要两次请求。

### D2：归档发全量，裁切只在渲染层做

服务端发归档全部条目的 `text`，客户端默认只画最近 5 条。

**理由**：spec 要求「展开后渲染全部条目」，服务端一旦截断就做不到。而传输不是瓶颈 —— `planView()` 每 2 秒本来就要把 `plan.md` 整份读进来、解析一遍；归档的纯文本数组相对解析成本是小头。

**代价**：归档只增不减，几百条时快照会变成几十 KB。真到这里说明 `plan.md` 本身已经很大，该治的是文档，不是面板；届时再改成「最近 N 条 + 按需取」并同步改 spec。

### D3：折叠用原生 `<details>`，不开 React state

**理由**：面板测试按索引喂 `useState`，组件状态顺序是 `lib/client.js` 顶部注释与 `test/panel-harness.mjs` 的 `STATE_ORDER` 之间的硬契约，加一个 state 要同步改两处并让所有用例的索引错位一位。`<details>`/`<summary>` 自带展开折叠，零 state。

**行为核对**：React 按位置与类型复用 DOM 节点，每 2 秒重绘不会把 `open` 属性重置；页签关掉重开是真的重新挂载，正好回到默认折叠 —— 与 spec 的「重开面板回到默认折叠」一致。

**备选与为何不选**：

- 加一个 `expanded` state：动测试契约，收益为零。
- 用 `useEffect` 手动操作 DOM：`useEffect` 在测试里是 no-op，行为测不到。

### D4：动效用一段 `<style>` + keyframes，靠 className 触发

清单块自带一个 `<style>` 节点，里面一条 `@keyframes` 与一条 `@media (prefers-reduced-motion: reduce)` 覆盖。已完成的每一行固定带 `rl-done`，待做带 `rl-todo`。

**理由**：落定动效是「元素第一次出现时播一次」，CSS animation 正好是这个语义；内联 `transition` 做不到出现即播放，Web Animations API 需要 effect 且测试里跑不到。

**不重放**：动画挂在不变的 className 上，DOM 节点被复用，React 重绘不重新触发 animation。若某条从待做变已完成，className 变了才会播一次 —— 这正是想要的时机。

**备选与为何不选**：

- 全部用内联 style：`animation` 可以是内联属性，但 keyframes 必须定义在样式表里，绕不开一个 `<style>`。

### D5：不做「正在做」

文档只有 `- [ ]` 与 `- [x]` 两态，`task-doc-format` 明令禁止第三种标记。因此「正在做」只能靠猜（取待做第一条）、靠人点（面板本地书签）、或挂在块上用 `running` 呼吸 —— 三者都被否：前两个会把一个猜测画成事实，第三个不满足「行级三态」这个需求本身。

**结论**：只画两态。若将来真要第三态，正确做法是面板里显式由人标记并说明它是面板本地标注，而不是让它看起来像文档里的事实。

### D6：清单块排在主按钮之后

`round-panel` 已要求「状态区在首屏直接给出轮号、状态、清单进度和卡住原因」。几十项清单若插在徽标与主按钮之间，`[停]` 会被推下去。排序固定为：徽标 → 卡住原因 → 主按钮 → **清单** → 现在轮对照 → 等待块 → 会话信息。

### D7：颜色只吃宿主 token

沿用面板现有写法（`--dsw-alias-label-secondary`、`--dsw-alias-border-l1` 等），已完成用 `opacity` 降权而不是另写一个灰色值。

## Risks / Trade-offs

- **归档全量传输在超大清单上变慢** → 归档只在收尾时增长，`plan.md` 本来每 2 秒就要整份解析；真出问题再按 D2 的备选改「最近 N 条 + 按需取」，同时改 spec。
- **每 2 秒重绘导致落定动效重播** → 动画只挂在不变化的 className 上，靠 DOM 复用；验收时连推两拍同样内容，看已完成行是否再动一次。
- **`<details>` 的 `open` 被 React 重置** → 不传 `open` 属性，React 只管子节点，不碰这个属性；验收是展开后等 4 秒再看是否还开着。
- **新客户端配老 Host（没有 `checklist` 字段）** → 字段缺失时退回只画徽标，不抛异常，满足「apply 不许抛」的硬约束。
- **条目文本里有 Markdown 语法或超长行** → 只作文本渲染，不解析 Markdown；靠 `wordBreak` 换行，不引横向滚动。

## Migration Plan

纯加法：字段新增、渲染新增。没有数据迁移，没有配置迁移。

回滚就是把 `checklist` / `archive` 两个字段和清单块一起去掉，面板回到只有徽标的状态；文档一个字节都没被这个改动碰过，所以不存在需要回滚的数据。

## Open Questions

无。渲染细节（缩进、圆点大小、动效时长）属于实现自由度，不影响 spec、方案与任务拆分。
