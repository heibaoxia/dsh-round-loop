# Tasks

## 1. 时间表核心（lib/core/schedule.mjs）

- [x] 1.1 新建 `lib/core/schedule.mjs`：`parseSchedule()` 校验并解析 `{ enabled, workday, weekend, holiday, holidayDates }`；`classifyDay()` 按「节假日表 → 周末 → 工作日」归类；`windowAt(schedule, now)` 返回 `{ configured, open, dayType, nextBoundary, current, error }`。窗口起点含、终点不含，`24:00` 表示当天结束，跨夜拒绝，同一类日多个窗口取并集。
  验收：`node --test test/schedule.test.mjs`
- [x] 1.2 补边界用例：12:00:00 在窗口内、13:49:59 在、13:50:00 已在外；两个窗口之间；空数组 = 整天不在；`00:00-24:00` = 全天；节假日表里的周三算节假日；调休周六仍是周末；坏窗口 / 坏日期 / 非对象返回 errors；`nextBoundary` 能跨天往后扫最多 7 天并在没有窗口时回 `null`。
  验收：`node --test test/schedule.test.mjs`

## 2. 全局设置存储（lib/config-store.mjs）

- [x] 2.1 `normalizeSettings()` 把 `schedule` 原样保留（对象就留着，不是对象就 `null`）；`writeSettings()` 在没传 `schedule` 时透传当前值；新增 `writeSchedule(schedule)`，只有校验通过才写规范化后的对象。
  验收：`node --test test/config-store.test.mjs`（新增：保存一次模板后 `schedule` 逐字还在；坏 JSON 读出的 `error` 不被吞）
- [x] 2.2 新增 `readSchedule(options)`：没有表或 `enabled:false` → `{ configured: false }`；表写坏或 `settings.json` 读不出来 → `{ configured: true, open: false, error }`；正常表 → 交给 `windowAt()`。不缓存。
  验收：`node --test test/config-store.test.mjs test/schedule.test.mjs`

## 3. 闸门判定（lib/core/decide.mjs）

- [x] 3.1 `decide()` 的 `ready` 分支在 `maxRounds` / `idleRounds` 两条判定之后、返回 `open` 之前看 `view.window`：`configured && !open` → `{ kind: 'wait' }`；`view.window` 缺省或 `configured:false` → 照旧 `open`。
  验收：`node --test test/decide.test.mjs`
- [x] 3.2 补用例：窗口外 `ready` 回 `wait` 且不写盘；窗口内回 `open`；窗口外到了 `maxRounds` / `idleRounds` 仍回 `block`；`blocked` / `done` 不受窗口影响。
  验收：`node --test test/decide.test.mjs`

## 4. runner 接线与窗口边界（lib/runner.mjs）

- [x] 4.1 `tickOne()` 每拍算一份窗口视图塞进 `viewOf()` 的 `view.window`；`snapshot()` 多发 `window`（`configured` / `open` / `dayType` / `nextBoundary` / `error`）。窗口外读到 `ready` 时不写 `running`、不建会话、文档字节不变。
  验收：`node --test test/window-gate.test.mjs`（新文件：假时钟 15:00 → 不建会话、文档字节不变；12:00 → 正常开第 N 轮）
- [x] 4.2 窗口结束不打断：固定时钟 13:50 对 `running` 文档跑一拍，状态、会话、状态块字节都不变；13:55 的 `worked` 照常发收尾句并收尾；收尾后是 `ready` 且仍在窗口外时下一拍不开。
  验收：`node --test test/window-gate.test.mjs`（新增：不写 `stopAfter`、不写 `blocked`、`calls.cancel` 为空）
- [x] 4.3 `start()` 在窗口外返回「现在窗口外，18:00 自动开跑」，窗口内文案不变；`status()` 多一行工作时间摘要（开 / 关、今天算哪类、在不在窗口内、下一个边界）。
  验收：`node --test test/tool-start.test.mjs test/tool-actions.test.mjs`

## 5. 路由与工具（lib/index.js）

- [x] 5.1 GET `/settings` 返回 `schedule`（原样）与 `scheduleView`（算好的摘要），`doc` 为空也能取；POST `/action` 新增 `save-schedule` 并加入 `DOC_FREE_ACTIONS`：校验失败回第几行与原因、`settings.json` 不变；成功写盘并回新摘要。
  验收：`node --test test/routes.test.mjs`（新增：空 doc 保存成功；坏窗口拒绝；保存模板后时间表还在）
- [x] 5.2 工具 `round_loop`：`status` 回显工作时间摘要，不回显整份节假日列表；`save` / `start` 忽略 `schedule` 参数并说明只能由人在面板配；工具 schema 不加时间表字段，动作仍是十个。
  验收：`node --test test/tool-save.test.mjs test/tool-start.test.mjs test/tool-register.test.mjs`

## 6. 面板（lib/client.js）

- [x] 6.1 顶部固定行加「工作时间」按钮，点开第三个弹窗（`schedule`）：开关、工作日 / 周末 / 节假日三块多行窗口输入、节假日日期、只读摘要（今天算哪类 / 在不在窗口内 / 下一个边界）。没有计划时按钮仍可用。
  验收：`node --test test/panel-schedule.test.mjs`（新文件：无计划可打开；三块输入与摘要都在）
- [x] 6.2 保存走 `save-schedule`：成功刷新摘要、`plan.md` 字节不变；非法行显示第几行错误、弹窗不关、草稿不丢；Esc / 点遮罩 / 未保存确认 / 焦点归还复用现有弹窗机制。
  验收：`node --test test/panel-schedule.test.mjs`
- [x] 6.3 `ready` 窗口外主按钮位显示「窗口外：18:00 自动开跑」且点不动；`running` 窗口结束显示「这一轮照常收完，下一轮等 18:00」；`blocked` 仍显示原因与恢复，不用窗口文案暗示自动恢复。
  验收：`node --test test/panel-status.test.mjs test/panel-schedule.test.mjs`
- [x] 6.4 `README.md` 加「工作时间」一节：三类日、窗口写法（一行一个、起点含终点不含、`00:00-24:00`、跨夜拆两条）、空 = 不跑、坏配置按窗口外、面板入口，以及本节的验收命令。
  验收：`Select-String README.md -Pattern '工作时间'` 有命中，且按文中命令跑 `node --test test/schedule.test.mjs` 通过。

## 7. 兼容

- [x] 7.1 没有 `schedule` 或 `enabled:false` 时，`decide` 照旧 `open`、快照 `window.configured=false`；老面板不认识 `window` 字段也不报错；`resume` 文案不变。
  验收：`node --test test/v1-compat.test.mjs test/window-gate.test.mjs`

## 8. 全量回归

- [x] 8.1 `node --test test/*.test.mjs` 全绿（Windows 下逐文件跑，避免命令行过长）。
  验收：`node --test test/*.test.mjs`
- [x] 8.2 桌面面板手工冒烟：窗口外保存后主按钮显示「窗口外：… 自动开跑」；窗口到点自动开一轮；窗口结束时正在跑的一轮不被打断，收尾后停在 `ready`；`blocked` 不会因窗口开始自动恢复。
  验收：面板状态行与 `plan.md` 状态块对照，截图或文字记录留存。
  记录：用 `node test/manual/work-schedule-smoke.mjs` 在活的 Host 半身 + 真时钟 + 真 ticker 上跑完这四件事
  （面板用真快照渲染），文字记录在 `docs/real-run-2026-11-28/work-schedule-smoke.txt`；桌面面板上的逐项点选留给人工复核。