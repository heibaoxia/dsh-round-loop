# Tasks

## 1. 停法一眼可见

- [x] 1.1 `lib/client.js` 顶部状态徽标行：`blocked` 且快照有 `reasonText` 时多一个原因徽标；`stopAfter` 为真时多一个「已排本轮后停」徽标。其它状态不多加徽标。验收：`node --test test/panel-status.test.mjs`（新增：`blocked(human-stop)` 首行有「人叫停」、`blocked(human-force-stop)` 首行有「人强制停止」、`running + stopAfter` 首行有「已排本轮后停」、`running` 没排停时没有这个徽标）
- [x] 1.2 徽标只读快照字段，不新增本地状态、不改六态名字。验收：`node --test test/panel-status.test.mjs test/panel-isolation.test.mjs`

## 2. 强制停之后主按钮叫「重跑这一轮」

- [x] 2.1 `renderMainButton`：`blocked` 且 `reason === 'human-force-stop'` 时主按钮文字改成「重跑这一轮」，请求仍是 `resume`；按钮下面多一行说明「用新会话重跑第 N 轮；被放弃的一轮不归档、不占轮号」。其它 `blocked` 原因仍是「恢复」。验收：`node --test test/panel-status.test.mjs`（新增：两种 blocked 的主按钮文字、点「重跑这一轮」发出的请求体是 `{action:'resume'}`、说明里带轮号）
- [x] 2.2 主按钮仍然只有一个；`ready` / `running` / `done` 的行为不变。验收：`node --test test/panel-status.test.mjs test/panel-isolation.test.mjs`

## 3. 未对齐时一键重跑这一轮

- [x] 3.1 `lib/client.js` 新增本地状态 `rerun`（确认行开关，放到状态顺序末尾并同步文件顶部注释与 `test/panel-harness.mjs` 的 `STATE_ORDER`）。验收：`node --test test/panel-status.test.mjs`
- [x] 3.2 入口条件：`state === 'running'` 且 `monitor.alignment.code === 'mismatch'`。在主按钮下面、强制停入口之后渲染次要文字按钮「重跑这一轮」。`worked` / `closing` / `blocked` / `ready` / `done` / `unknown` / `creating` 都不出现。验收：`node --test test/panel-status.test.mjs`（新增：mismatch 时有入口；`unknown` 与 `worked` 时没有；主按钮仍只有一个）
- [x] 3.3 确认行：点入口先展开，写清「这一轮会被放弃（已勾项不归档、不占轮号）、旧会话不会被取消、确认后用新会话重跑第 N 轮、清单与正文不动」；点取消不发请求。验收：`node --test test/panel-status.test.mjs`（新增：取消后 `calls.length` 不变、文档不变）
- [x] 3.4 确认后先发 `{action:'stop', doc, force:true}`，成功再发 `{action:'resume', doc}`；两步的返回原文都显示出来并刷新快照；`stop` 失败不发 `resume`，`resume` 失败时显示失败原因并刷新。验收：`node --test test/panel-status.test.mjs`（新增：两次 POST 的顺序与请求体；`stop` 失败时只有一次 POST；`resume` 失败时出现错误文本）
- [x] 3.5 不新增 Host 动作、工具动作或 runner 分支。验收：`git diff --stat` 只涉及 `lib/client.js` 与测试/文档；`node --test test/routes.test.mjs test/tool-actions.test.mjs`

## 4. 未对齐提示补手动出路

- [x] 4.1 `lib/core/session-monitor.mjs` 的 mismatch `hint` 改成：这一轮不会自己收尾；点「重跑这一轮」用新会话重开，或点「强制停」只停住。验收：`node --test test/session-monitor.test.mjs test/panel-status.test.mjs`（提示里出现「重跑这一轮」与「强制停」，仍不出现自动处置字样）
- [x] 4.2 确认提示只改文案，不改 `alignment.code` / `attention` / 视图字段。验收：`node --test test/session-monitor.test.mjs`

## 5. 文档

- [x] 5.1 `README.md` 面板段：写清两种停法在首行怎么分（「已排本轮后停」/「人叫停」/「人强制停止」）、强制停后主按钮叫「重跑这一轮」。验收：`rg -n "重跑这一轮|已排本轮后停" README.md` 在面板段有命中
- [x] 5.2 `README.md` 新增一节「会话被归档 / 删掉之后」：现象（`running` + 未对齐 + 软停不生效）、两步恢复（强制停 → 重跑这一轮）、一键入口的条件与确认内容、为什么不自动处理。验收：`rg -n "会话被归档" README.md`
- [x] 5.3 停止条件表补一句：强制停之后恢复会重跑被放弃的那一轮，主按钮就叫「重跑这一轮」。验收：`rg -n "重跑这一轮" README.md` 在停止条件表附近有命中

## 6. 全量回归

- [x] 6.1 `npm test` 全绿。
- [x] 6.2 `openspec validate round-loop-rerun-round --strict` 通过。
- [x] 6.3 用真实快照手动核一次：`running + mismatch` 有入口；点确认后文档变成 `blocked` 再回到 `ready`，下一拍 `opened` 同一轮。验收：`test/manual/` 里补一条可重跑的探针或记录到 `docs/real-run-2026-12-01/`。
