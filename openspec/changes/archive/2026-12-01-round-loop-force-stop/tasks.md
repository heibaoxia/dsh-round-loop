# Tasks

## 1. 强制停：一条新的停法（`stop(force)`）

- [x] 1.1 `lib/core/reasons.mjs` 加原因码 `human-force-stop`（中文「人强制停止」）与 `nextStepFor` 的一句人话（这一轮被放弃、没归档没算轮号、恢复会重跑这一轮）。验收：`node --test test/stops.test.mjs`（原因文本与其他停法互不相同）
- [x] 1.2 `runner.stop(docPath, { force })`：跑着三态（`running` / `worked` / `closing`）立刻写 `blocked(human-force-stop)`，同一次写入清掉 `session` / `wait` / `stopAfter` / `activeSince`，把被放弃的轮号留在 `extras.active`，`round` 不加；`## 轮次记录` 追加一行（轮号 + 写入前状态 + 旧会话 id）；清单勾选、`## 目标`、正文逐字不变；不调用 `controller.cancel` / `prompt`。验收：`node --test test/stops.test.mjs`（新增断言：状态、原因、`session` 为空、`round` 未变、`extras.active` 是轮号、两个基线与归档哈希未变、清单与正文逐字相同、记录多一行、`calls.cancel` 与 `calls.prompt` 都为空）
- [x] 1.3 `force` 的其余入口：`ready` 走软停的立刻 `blocked(human-stop)`；`blocked` / `done` 只回话不写盘；已经排过停的跑着文档也能强制停；CAS 输掉重读一次再判。验收：`node --test test/stops.test.mjs`（新增断言：`ready` 的 `force` 写的是 `human-stop`、`blocked` / `done` 前后文本逐字相同、排过停的 `stopAfter` 被清掉、第二次尝试写成功）
- [x] 1.4 停住之后不再自己起来：强制停之后连跑两拍 `tickOne`，不建会话、不发消息、状态仍是 `blocked`；再模拟被放弃的会话写回 `worked`（顺手勾一项宣示“有进展”），只落 `blocked(no-session)`，不发收尾句、不开下一轮。验收：`node --test test/stops.test.mjs`

## 2. 开轮守卫：绑定会话失败就不投话

- [x] 2.1 `openRound()` 里把 `session` 写进状态块的那次比较交换失败时，返回 `cas-lost` 且不发开场句（不再忽略返回值）。验收：`node --test test/open-round.test.mjs`（新增：`controller.create` 延迟期间把文档改成 `blocked`，`tickOne` 结束后 `calls.prompt` 为空、文档仍是 `blocked`）

## 3. 工具与面板路由

- [x] 3.1 工具 `round_loop`：`stop` 透传布尔 `force`；参数 schema 加一项，动作说明写明「默认软停 / force 立刻停住（会话不动）」；返回照旧是给人看的中文。验收：`node --test test/tool-actions.test.mjs test/tool-register.test.mjs`（新增：`stop` 带 `force: true` 后文档是 `blocked(human-force-stop)`；不带 `force` 仍是 `stopAfter`）
- [x] 3.2 `/action` 的 `stop` 透传 `body.force`，返回快照里 `state=blocked`、`stopAfter=false`、`session` 为空。验收：`node --test test/routes.test.mjs`（新增：POST `{ action: 'stop', doc, force: true }`）
- [x] 3.3 `README.md` 的工具表给 `stop` 补上 `force` 一行（两种停法的差别、强制停不归档不加轮、会话不动）。验收：`rg -n "强制停" README.md` 在工具表附近有命中

## 4. 面板入口

- [x] 4.1 跑着三态在主按钮下面多一个次要入口「强制停」（`data-rl-force-stop`），`ready` / `blocked` / `done` 不出现；主按钮仍然只有一个。验收：`node --test test/panel-status.test.mjs`（新增：三种状态都有入口、`ready` / `blocked` / `done` 没有、`mainButtons` 仍为 1）
- [x] 4.2 点「强制停」先在原地展开确认行（写明：这一轮不等收尾、已勾项不归档、会话不会被停掉）；点「取消」不发请求、文档不变；点确认发 `{ action: 'stop', doc, force: true }` 并把服务端原文显示出来。验收：`node --test test/panel-status.test.mjs`（新增：`panel.click('强制停')` 后出现确认、取消后无 POST、确认后请求体带 `force: true`）
- [x] 4.3 面板不出现「取消这一轮」「打断」这类入口；强制停不占主按钮位。验收：`node --test test/panel-status.test.mjs test/panel-isolation.test.mjs`
- [x] 4.4 `README.md` 的面板段补一段：强制停是什么、在哪、为什么要点确认、它不打断会话。验收：`rg -n "强制停" README.md` 在面板段有命中

## 5. 文档与停止条件

- [x] 5.1 `README.md` 的停止条件表加「强制停」一行（生效时机、这一轮作废、文档里写什么），并写清它不归档、轮号复用、恢复会重跑这一轮。验收：`rg -n "human-force-stop|强制停" README.md` 在停止条件表附近有命中

## 6. 全量回归

- [x] 6.1 `npm test` 全绿；`openspec validate round-loop-force-stop --strict` 通过。
