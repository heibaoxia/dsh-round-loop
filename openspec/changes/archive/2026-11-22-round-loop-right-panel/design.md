# Design: 右侧边栏里的轮次循环

## Context

见 `proposal.md` 的 Why。实现要依赖的宿主事实（已核对本机安装的 DSH）：

- 右栏是**每个会话一块停靠面**，页签类型通过 `ctx.sidebarRightTabs.register({ id, kind, title, guide })`
  声明，body 注册进槽 `sidebar.right.pane.tab`（`scope: 'session'`，按类型 `id` 分发）。
- body 的 `inject` 签名是 `(sessionId, actions)`，组件 props 直接拿到 `sessionId` 与
  `actions.openTab/openResource/close`；`useTabInfo()` 给页签自身信息。
- 页签布局由右栏自己持久化（按 sessionId），插件不需要存"面板开着没"。
- 没有会话就没有右栏面板（hero 页右边为空）；这是宿主行为，插件不补偿。
- 工作区与会话的对应关系只有 Host 侧能读：`workspaceRegistry.list()`（含 `sessionIds`）与
  `sessions.get(sessionId).header.cwd`。

## Goals / Non-Goals

**Goals**

- 每个会话一块面板，自动落在该会话的工作区上，不靠人粘贴路径。
- 一个工作区里 N 份文档一眼看全，点一份就接管。
- 面板上能洗文档、能检验，且都不绕开既有判定。

**Non-Goals**

- 不改状态机、不改 `decide`、不改终验命令。
- 不做跨会话的"全局总览"（每块面板只看自己的工作区）。
- 不迁移配置文件格式（不加 `workspace` 字段）。

## Decisions

### 决策 1：工作区在 Host 侧解析，客户端只带 `sessionId`

右栏 body 拿得到 `sessionId`，但拿不到 `workspaceRegistry`/`sessions`（那是 Host 服务）。所以客户端每次请求
带上 `sessionId` 与自己选过的 `root`，由 Host 按「面板选的 > 会话所在 > 上次打开」解析，并把 `rootFrom`
一起回给面板显示。

- 备选：客户端自己调工作区接口 → 否决，客户端没有这个服务，且会把解析规则复制一份到浏览器。

### 决策 2：文档按路径归组，不加配置字段

`~/.dsh/round-loop/*.json` 里每份配置都有 `doc` 绝对路径。归组规则：规范化后前缀匹配工作区路径，
最长前缀获胜；匹配不到任何工作区的文档归到「其它」组（只在有文档时显示）。

- 备选：配置里加 `workspace` 字段 → 否决，需要迁移所有存量配置，而且文档挪目录后两边会对不上。
- 代价：文档不在任何已登记工作区下时只能从「其它」进；可接受。

### 决策 3：一次 SSE 连接推"列表"，不推"单文档"

现有 `/events?doc=` 只推一份快照。新面板需要的是"这个工作区里所有文档的状态"，所以扩展为
`/events?root=<工作区>`，每 2 秒推 `{ root, rootFrom, rows: [...] }`；`rows` 每行是
`snapshot()` 的精简版（轮次、状态、进度、原因、能否格式化）。面板选中某一行后，详情直接取那一行，
不再单独连一条连接。旧的 `?doc=` 保留，不让既有调用方坏掉。

- 备选：列表轮询 + 详情 SSE → 否决，两条通道两份时序，容易不一致。

### 决策 4：面板选择按会话存，键带 sessionId

`dsh.round-loop.panel.v1.<sessionId>` 存 `{ root, doc }` 一个 JSON。这样切对话换页签时各是各的；
`root` 为空表示"跟着对话走"。旧键 `dsh-round-loop:doc` 在第一次打开时读一次作为默认文档，然后不再使用。

### 决策 5：格式化必须两步

`dryRun: true` 先拿摘要（新增行数、清单条数、来源），面板摆出 diff 摘要与「确认写入」；确认后才
`dryRun: false`。文档状态是 `running`/`worked`/`closing` 时按钮禁用并给出原因（格式化会把状态重置成
`blocked`，等于停掉这一轮）。

### 决策 6：配置区折叠，列表紧凑

右栏首次打开宽约视口的 45%。两句模板、颗粒度、终验命令、轮数上限收进 `<details>`「设置」；
列表一行放：`第 N 轮 · 状态 · 已勾/总数 · 一份文档名`，停住的行多一行原因。

### 决策 7：入口只有右栏

移除 `sidebar.panellist` 与 `main` 两个注册，只留右栏页签与指南卡片。代价是老用户找不到入口，
所以 README 与指南卡片的描述必须写清路径：会话标题栏右角展开按钮 → 指南 → 轮次循环。

## Risks / Trade-offs

- [右栏未展开 / 没有会话时看不见面板] → 宿主行为；指南卡片与 README 写明入口路径。
- [工作区里文档很多，列表变长] → 先只列有配置的文档；行内信息压缩；后续可加折叠分组。
- [SSE 断开] → 面板保留手动「刷新」，不自动重连刷屏。
- [移除 main 后有人写脚本点左栏图标] → README 标注 **BREAKING**：入口变了。
- [同名文档在不同工作区] → 归组按最长前缀，列表里显示工作区相对路径而不是全路径。

## Migration Plan

- 旧 `localStorage['dsh-round-loop:doc']` 首次打开时升级成 `panel.v1.<sessionId>.doc`，读完不删（作为兜底）。
- 老的中央整页面板随版本移除；已挂在跑循环里的文档不受影响（ticker 与状态机没动）。
- 回滚：恢复 `main` 与 `panellist` 两个注册即可；右栏页签留着也不冲突。
