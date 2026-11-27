# Proposal

## Why

一轮的活经常是「派出去」，不是「当场做完」：写提案、排进变更流水线、点开跑，真正的执行在别的会话里要跑几十分钟到几小时。今天两条路都不成立——

- 让 Agent 自己守着：它得反复查状态，上下文撑不住；而且它一停下，插件按「安静 60 秒」就会认为该收尾了；
- 写完 `worked` 就收尾：流水线还在跑，收尾句已经到了，等于在收尾一个没做完的轮次。

插件缺一个**机械的「等外部事件 A」**：A 是什么由这一轮自己定，但「等它」这件事必须由代码做，不能交给模型反复看。

## What Changes

- 状态块 MAY 多一行 `wait: <命令>`，由执行方（Agent）写；**不写就是不等**，行为与今天完全相同。
- 状态是 `worked` 且带 `wait` 时，插件 MUST 每 30 秒最多跑一次这条命令（单次 60 秒超时、超时杀进程树），按退出码分三档：
  - `0`：外部事件已完成 → 仍走原有静默窗，然后发收尾句；
  - `1`：还没完成 → 继续等，不改状态；
  - 其他、命令起不来、或超时：条件本身坏了 → 停下（理由 `wait-broken`），不硬等。
- 等待超过 `waitTimeoutMinutes`（面板配，默认 720）→ 停下（理由 `wait-timeout`）。
- 探针执行时 MUST 拿得到本轮开始时间（`ROUND_STARTED_MS`）与文档路径（`ROUND_DOC`）。最常见的条件是「某个归档目录 / 完成标记出现」，没有开始时间，历史留下的标记会让条件瞬间成立。
- 等待**只延后收尾句**：`worked` 的语义不变，`done` 的三票不变，清单计数仍是唯一的完成凭证。等多久都换不来「完成」。
- 收尾事务 MUST 清掉 `wait`，下一轮从干净的状态块开始。
- 面板 MUST 显示这一轮在等什么（命令原文、已等时长、上次退出码），并给一个「跳过等待」：人不想等了，就清掉这一轮的条件、在轮次记录留一行，立刻走收尾。
- 一轮的边界不变：`wait` 只在 `worked` 之后生效，`running` 期间不跑任何命令。停止条件在原来的五条之外增加两条：`wait-broken`、`wait-timeout`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `task-doc-format`：新增「外部等待字段」——`wait` 是可选字段，谁写、写什么、什么时候清掉、`check` 怎么对待它。
- `round-runner`：新增「收尾句可以等一个外部事件」——退出码三档、限频与超时、跳过等待、两条新停止条件。
- `round-panel`：新增「面板要显示这一轮在等什么」——等待块与「跳过等待」按钮。

## Impact

- `lib/config-store.mjs`：新增 `waitTimeoutMinutes`、`waitEverySeconds`、`waitCommandTimeoutMs`（后两个只在配置文件里，不上主界面）。
- `lib/runner.mjs`：`wait` 解析、探针限频与缓存、跳过等待动作、收尾清字段。
- `lib/core/decide.mjs`：`worked` 分支增加「外部条件未满足」出口与超时判定。
- `lib/core/reasons.mjs`：`wait-broken` / `wait-timeout` 的中文说明与下一步。
- `lib/client.js`：等待块与「跳过等待」。
- `test/decide.test.mjs`、`test/panel-status.test.mjs`，新增 `test/wait-probe.test.mjs`、`test/wait-skip.test.mjs`。
- `docs/format-rules.md`、`README.md`：写清三档退出码与「等停不等成」。
