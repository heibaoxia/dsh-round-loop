# Design

## Context

面板现在是 `lib/client.js` 里一个单文件组件：按会话在 localStorage 里记「选了哪个工作区、哪份文档」，一次拉 `/docs` 拿列表，再用 SSE 的 `/events` 每 2 秒刷新列表与详情；工作区下拉、路径输入、文档列表、详情、新对话设置、任务指令六块依次排在同一条滚动里。

桌面端是唯一目标平台：Host 跑在 Electron 主进程里（`app.asar/lib/main.js`），Host 半身能直接调系统对话框。存储路径、计划发现这些事已由 `round-loop-plan-store` 定好，这里只消费。

## Goals / Non-Goals

**Goals:**

- 首屏只回答「哪一份计划、现在第几轮、为什么停住、接下来点哪个」。
- 低频操作（选文档、配设置）离开常驻布局，但一处点击就能到。
- 面板状态由 Host 快照决定，客户端不再记「选了谁」。

**Non-Goals:**

- 不做多计划、不做切换器。
- 不改 Host 的轮次判定与会话创建。
- 不引入新的 UI 依赖或宿主 Client 包。

## Decisions

### 1. 两层结构：钉住行 + 可滚状态区

外层 `flex column; height: 100%; overflow: hidden`，第一行固定高度，第二层 `flex: 1; overflow: auto`。

**替代方案：** `position: sticky` 表头。父容器本来就是滚动容器，sticky 与 `overflow` 嵌套在 Electron 里容易出表头错位，flex 分层更稳。这也顺手满足「滚动只发生在状态区」。

### 2. 弹窗自己画，写法抄同屋檐下的流水线插件

`position: fixed; inset: 0` 的遮罩 + 居中卡片（宽 460、`maxWidth: 92vw`、`maxHeight: 86vh` 内部滚动），与 `dsh-openspec-pipeline` 的节点设置弹窗一致；只引用 `--dsw-alias-*` token。

**替代方案：** 宿主的 `shell.overlay` 槽。它要求把「哪个弹窗开着」提到模块级 store，右栏面板本来就窄、弹窗只是表单，不值得跨槽同步。

### 3. 桌面端文件选择走 Host 路由

新增一条路由，Host 侧 `dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md'] }] })`，返回绝对路径。`process.versions.electron` 不存在时路由返回「不可用」，客户端把「浏览…」禁用、只留手填路径。

**替代方案：** 自建目录浏览器。跨宿主一致，但在「只配桌面端」的前提下要多写一套浏览 UI 和多一条目录枚举路由，不划算。

### 4. 删掉 selection，计划路径由 Host 解析

`selectionKey` / `initialSelection` / `sanitizeSelection` 与 localStorage 写入全部删除；`/docs` 这类列表路由客户端不再调用（Host 侧保留，不删）。旧 localStorage 键在读取时忽略并清理一次，不影响渲染。

### 5. 设置弹窗只有一个保存按钮

四个下拉 + 两段文本 + 三项次级设置一次写盘（背后可以是一条路由，写同一个 plan 配置）。现在的三个「保存」按钮要人认准点哪个，合并之后不会点错。

### 6. token 统一到流水线那套

`--dsw-alias-border-l1` / `border-l2` / `bg-base` / `bg-layer-1` / `state-*-primary` 替换现在带 fallback 的 `--dsw-alias-border-secondary` / `bg-secondary` / `state-error`。两套名字在宿主里只有一套是真的，另一套会静默落到写死的灰值，弹窗和面板并排看会不同色。

## Risks / Trade-offs

- [`position: fixed` 被右栏祖先的 transform 裁掉] → 真机先验；被裁就改挂 `shell.overlay`，弹窗内容与状态不动。
- [非桌面宿主没有原生对话框] → 探测失败即禁用「浏览…」并说明原因，手填路径始终可用。
- [删 selection 后旧 localStorage 残留] → 读一次就清掉，不让它参与渲染判断。
- [弹窗里改设置时看不见计划状态] → 弹窗标题带计划名与「第 N 轮 · 状态」摘要。
- [弹窗保存与 SSE 快照打架] → 保存成功后重新拉一次快照，不用本地草稿覆盖服务端值。
- [焦点陷阱写错会让键盘用户困住] → Esc 与遮罩两条退出路径都要有，关闭回焦到触发按钮。

## Migration Plan

1. 先删列表与 selection，再搭钉住行——两步都能独立跑起来（列表删掉后监控窗口先显示空状态）。
2. 两个弹窗按「选择文档 → 新对话设置」顺序接入；每接一个就补它的键盘行为。
3. 回滚只需回滚客户端脚本；Host 侧的列表路由没有删，旧面板可以整体回退。
