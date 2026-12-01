# Proposal

## Why

上一版把「强制停」和「重跑这一轮」做成了主按钮下面的小字次要入口。真实用起来第一眼只看到「停」，两个次要入口
既不显眼，也不像同一层的决定；人要先分辨「这行小字是停还是重跑」，才敢点。

同时，上一版在 `running` + 未对齐时给了一个「重跑这一轮」的一键入口。它隐含了一个判断：会话未活动 = 会话已经死了。
但监测只敢说「当前没有活动 Agent」，不敢说永久停止；真点下去可能和还活着的旧会话同时写一份文档。

这次把三个动作摆成同一档、横向排列，并把「重跑」收到的条件写死：只有文档已经停住、且会话确实没在跑时才可点。

## What Changes

- **三个动作同一档、横向排列**：`下一轮停止` / `强制停止` / `重跑这一轮`，等宽、同一行。
  跑着三态（`running` / `worked` / `closing`）时前两个可点、重跑禁用；`blocked` 时只有重跑可点；
  `ready` 仍只有「开始」；`done` 什么都不给。
- **重跑的可用条件**：文档 `blocked`，且当前绑定会话不是 `active`、也不是 `unknown`。会话还在跑时按钮是灰的，
  面板写明「会话还在运行」；这样不会在旧对话还活着时再开一个新会话。
- **删掉 `running` + 未对齐时的一键重跑**：未对齐提示改成两步手动出路 —— 先「强制停止」，再「重跑这一轮」。
- **强制停止保留一次确认**；重跑在停住状态下是唯一可用动作，不再加确认。
- **文案统一**：面板的下一步、`nextStepFor`、工具 `status` 的下一步与 `resume` 的返回，都把「恢复」说成
  「重跑这一轮」；工具动作名仍是 `resume`，语义不变。

明确不做：

- 不改六个状态、转移表、文档字段；不加 Host 动作、不加工具动作、不改 CLI。
- 不自动停、不自动重跑；不取消、不打断旧会话。
- 不在 `ready` / `done` 显示这三个按钮。
- 不在 `worked` / `closing` 放开重跑；它们仍走「下一轮停止」或「强制停止」。

## Capabilities

### New Capabilities

无。只改面板的按钮布局、可用条件与文案，底层仍是既有的 `stop` / `stop(force)` / `resume`。

### Modified Capabilities

- `round-panel`：用同档三按钮替换「一个主按钮 + 两个次要入口」；重跑按状态与会话状态门控；
  未对齐只提示两步手动出路；相关文案统一。
- `round-runner`：明确重跑只在停住后由人触发；监测本身不自动改、不自动重跑。

### Removed Capabilities

- `round-panel` 的「未对齐时可以一键重跑这一轮」要求（上一版新增）删除；它被同档动作行里的
  「强制停止 → 重跑这一轮」替代。

## Impact

- `lib/client.js`：动作行与三个按钮、样式、可用条件、强制停止确认、文案。
- `lib/core/reasons.mjs`、`lib/core/session-monitor.mjs`、`lib/runner.mjs`、`lib/index.js`：下一步与返回文案。
- `test/panel-status.test.mjs`、`test/panel-schedule.test.mjs`、`test/panel-isolation.test.mjs`、
  `test/tool-actions.test.mjs`、`test/session-monitor.test.mjs`、`test/panel-harness.mjs`、`test/manual/`。
- `README.md`：面板段、停止条件表、未对齐段、动作清单。
- 不动：状态机、转移表、文档格式、CLI。
