# Tasks

## 1. 三个动作同一档

- [x] 1.1 `lib/client.js`：把「一个主按钮 + 两个小字入口」换成一行三个等宽按钮 `下一轮停止` / `强制停止` / `重跑这一轮`；`ready` 仍只有「开始」，`done` 什么都不给。验收：`node --test test/panel-status.test.mjs`（三个按钮同排、等宽、`ready` / `done` 不出现）
- [x] 1.2 动作说明行：跑着写清两种停的差别；排了软停换成「已排」；停住写清重跑会用新会话、被放弃的一轮不归档。验收：`node --test test/panel-status.test.mjs test/panel-schedule.test.mjs`
- [x] 1.3 窄栏不出现横向滚动：按钮可换行、不设 nowrap；保留 `panel-isolation` 的布局断言。验收：`node --test test/panel-isolation.test.mjs`

## 2. 重跑只在停住时可用

- [x] 2.1 可用条件：文档 `blocked`，且 `monitor.session.status` 不是 `active`、不是 `unknown`。`running` / `worked` / `closing` / `ready` 一律禁用或不出现在动作行。验收：`node --test test/panel-status.test.mjs`（七种状态 × 会话状态矩阵）
- [x] 2.2 会话还在跑时禁用并写清原因（「会话还在运行」）；会话没在跑时说明行写「用新会话重跑第 N 轮；被放弃的一轮不归档、不占轮号」。验收：`node --test test/panel-status.test.mjs`
- [x] 2.3 点「重跑这一轮」直接发 `{action:'resume'}`，不再弹确认。验收：`node --test test/panel-status.test.mjs`（请求体是 resume、只有一条请求）

## 3. 删掉 running 期间的一键重跑

- [x] 3.1 `lib/client.js` 删除 `rerun` 本地状态、`rerunNow` 与 `running + mismatch` 的入口；未对齐时只保留提示。验收：`node --test test/panel-status.test.mjs`（running 时重跑禁用，提示写「先点强制停止」）
- [x] 3.2 `lib/core/session-monitor.mjs` 的未对齐提示改成两步：先「强制停止」，再「重跑这一轮」。验收：`node --test test/session-monitor.test.mjs`

## 4. 文案统一

- [x] 4.1 `lib/core/reasons.mjs`：所有 `nextStepFor` 里的「恢复」改成「重跑这一轮」。验收：`node --test test/stops.test.mjs test/panel-status.test.mjs`
- [x] 4.2 `lib/runner.mjs`：`resume` 的返回改成「重跑了 / 没重跑 / 不用重跑」；`check` 的下一步改成「重跑这一轮」。验收：`node --test test/tool-actions.test.mjs test/routes.test.mjs`
- [x] 4.3 `lib/index.js`：工具说明补「resume 从 blocked 回到 ready（面板上叫『重跑这一轮』）」。验收：`node --test test/tool-register.test.mjs`
- [x] 4.4 强制停止的确认按钮文字改成「确认强制停止」；确认行仍写清三件事。验收：`node --test test/panel-status.test.mjs`

## 5. 文档

- [x] 5.1 `README.md` 面板段：三键同档、状态门控表、强制停止确认、重跑条件。验收：`rg -n "下一轮停止|强制停止|重跑这一轮" README.md` 在面板段有命中
- [x] 5.2 `README.md` 停止条件段与会话被归档段：改成「先强制停止、再重跑这一轮」两步，不再写一键重跑。验收：`rg -n "先点「强制停止」" README.md`
- [x] 5.3 `README.md` 信息层级与动作清单：主按钮 → 动作行/三个动作按钮。验收：`rg -n "主按钮" README.md` 只剩 `ready` 窗口位的说法

## 6. 全量回归

- [x] 6.1 `npm test` 全绿（594 条）。
- [x] 6.2 `node test/manual/rerun-round-probe.mjs` 跑通（强制停止 → 重跑这一轮 → 同一轮新会话）。
- [x] 6.3 `openspec validate round-loop-action-row --strict` 通过。
