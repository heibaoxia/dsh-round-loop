# Tasks

## 1. 快照带上清单与归档条目

- [x] 1.1 让 `runner.snapshot()` 增加两个字段：`checklist`（活跃清单条目，含勾选状态，按文档顺序）与 `archive`（归档条数与条目文本，按归档区顺序）。验收：新增 `test/snapshot-checklist.test.mjs`，用带勾选项与非空归档区的文档断言两段的条数、顺序与原文；`node --test test/snapshot-checklist.test.mjs` 通过。
- [x] 1.2 保持读不了的计划不产出清单字段，且快照本身不抛。验收：同一测试里对缺 `## 清单` 与 `archiveHash` 不符的文档断言 `snapshot()` 不抛、`checklist` 不出现；`node --test test/check.test.mjs test/status.test.mjs` 通过。

## 2. 面板画出清单

- [x] 2.1 在状态卡片里渲染清单块：已完成段在上（勾选符、褪色、删除线），待做段在下（空心圆、正常色）；已完成内部顺序是「活跃清单里已勾的在最前，归档条目按归档顺序倒序接上」。验收：`test/panel-status.test.mjs` 新增用例断言两段的顺序与勾选符；`node --test test/panel-status.test.mjs` 通过。
- [x] 2.2 清单块排在主按钮之后，且不渲染只有标题的空段；活跃清单整体为空时显示一行说明。验收：同一用例断言主按钮节点出现在清单块之前，以及空清单时的说明文本。
- [x] 2.3 已完成超过 5 条时默认只画最近 5 条，并给出「展开全部（共 N 条）」入口；展开后 12 条全部渲染，待做段不折叠。验收：断言默认子项数为 5、入口文本含总数、展开后条目数为总条数。
- [x] 2.4 清单只读：块里不出现可编辑控件，点行不发请求。验收：渲染后断言 `inputs` 中没有清单相关控件，`stubFetch` 记录的请求数为 0。
- [x] 2.5 老 Host 没有新字段时退回只画徽标。验收：用不带 `checklist` / `archive` 的快照渲染，断言文本仍含「清单 2/5，剩 3」且不抛异常。
- [x] 2.6 README 补一段「面板现在逐条列清单」，写清怎么看、以及本节验收命令怎么跑。验收：照 README 抄的 `node --test test/panel-status.test.mjs` 能跑通。

## 3. 动效与减少动态效果

- [x] 3.1 清单块内联一段 `<style>`，定义不超过 1 秒的落定 keyframes；已完成行固定带 `rl-done`，待做行带 `rl-todo`。验收：渲染后断言 `<style>` 文本里有 `@keyframes` 且时长不超过 1s，两段的 className 各自正确。
- [x] 3.2 `prefers-reduced-motion: reduce` 下不播动效，且两段仍靠勾选符与删除线区分。验收：断言 `<style>` 里存在该 media query 且把动画关掉。
- [x] 3.3 快照不变时不重放落定动效。验收：同一份快照连渲染两次，断言已完成行的 className 一致（DOM 复用依据）；并在真机侧连看两拍以上确认没有第二次动效。
  实测：`node --test test/panel-status.test.mjs` 的「同一份快照连渲染两次」断言 className 与文本逐项一致；真机 DSH 右栏连续收到同一份 SSE 快照（5.2 秒内多拍）后，`animationstart` 计数为 0、`li.rl-done` 仍是同一个 DOM 节点、className 仍是 `rl-done`。

## 4. 集成检查

- [x] 4.1 在 DSH 里打开右栏面板，用一份真计划（有已归档、有待做、条目多于 5 条）逐项核对：两段顺序、展开折叠、落定动效、以及开着「减少动态效果」时的表现。验收：肉眼或截图。
  实测：桌面版 GUI（`http://127.0.0.1:57209`，Playwright 用 `~/.dsh/.credentials.yaml` 里 `client-connection/browser-session` 的密钥签 v1 cookie 打开；工作区 `dsh-round-loop`，会话「执行 round-loop-panel-checklist 变更」）打开右栏「轮次循环」页签：已完成 14（2 条活跃已勾 + 归档 12 条倒序）、默认只显示最近 5 条、入口「展开全部（共 14 条）」、展开后 14 条全出、待做 3 条不折叠；主按钮在清单块之前；清单块里 0 个输入控件、0 条 POST；`.rl-done` 的 `animation-name=rl-settle` / `0.9s`，`.rl-todo` 无动画；模拟「减少动态效果」后 `animation-name=none`。截图 `docs/real-run-2026-11-28/panel-checklist-collapsed.png`、`panel-checklist-expanded.png`、`panel-checklist-reduced-motion.png`。
  说明：运行中的 Host 是改动前启动的，内存里的 `runner.snapshot()` 还是旧的（直接请求 `/round-loop/api/plan` 不带 `checklist`）；所以这一轮用 Playwright 把新 `snapshot()` 的产物注入 `/plan` 与 `/plan/events`，客户端用的是 Host 实时从磁盘供的当前 `lib/client.js`（bundle 里已含 `rl-done`）。Host 半身由 `test/snapshot-checklist.test.mjs` 覆盖，重启 DSH 后即为真实链路。截图用的夹具 `round-loop/` 已在截图后删除。
- [x] 4.2 全量回归。验收：`node --test test/*.test.mjs` 全绿。
  实测：`node --test test/*.test.mjs` → 514 项全过（0 失败，10.1 秒）。