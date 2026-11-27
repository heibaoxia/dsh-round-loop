# Proposal

## Why

人现在的用法是：把一份计划文档丢给一个新对话，让它帮着写成一份能跑的 Loop。今天只能做一半——`format` + `start` 能跑通，但三处接不上：

- `start` 一调用就上膛，下一拍第一轮就开了，人来不及在面板上审一眼；
- Agent 在任意路径上 `start`，而面板只认 `<工作区>/round-loop/plan.md`，两边各跑各的；
- 写完读不回来，也没有只读自检入口，Agent 交给你之前没法自己核一遍。

## What Changes

- 新增三个动作：
  - `load`：把一份已通过校验的文档放进指定工作区的计划位（`<工作区>/round-loop/plan.md`），旧计划进备份，返回最终路径；源文件不动。
  - `save`：写开场句、收尾句、颗粒度、轮数上限、等待超时与四项会话设置，**不改文档状态**；正在跑（`running` / `worked` / `closing`）时 MUST 拒绝。
  - `check`：只读校验，逐条返回问题、警告与下一步；不改任何字节。
- `start` 的语义明确成「`save` + 上膛」：参数与 `save` 一致；先校验、后写配置，被拒绝时 MUST NOT 改配置文件。
- `status` MUST 回显当前配置原文：开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置。终验命令只说「配了没有」，MUST NOT 回显原文（命令里可能有钥匙）。
- 工具动作从七个变成十个；描述仍要一屏内读完。
- 三个新动作 MUST NOT 接受 `gate` 参数：终验命令仍然只能由人在面板里写。
- 一轮的边界与停止条件不变：这些都是「开跑前」的动作，不碰 ticker、不碰收尾判定。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `round-tool`：修改「七个动作，不多不少」（变十个）、修改「start 的前置校验」（先校验后写配置）；新增「写一份 Loop 需要的三个动作」与「status 回显当前配置」。

## Impact

- `lib/runner.mjs`：抽出 `save`（写配置、不改状态）、`load`（调 `plan-store.loadPlan`、解析工作区）、`check`（复用 `checkDocument`），`start` 改为先 `save` 再上膛。
- `lib/index.js`：工具 schema 加三个动作与参数、`status` 文本补配置回显。
- `test/tool-actions.test.mjs`、`test/tool-start.test.mjs`：动作清单与拒绝路径；新增 `test/tool-save.test.mjs`、`test/tool-load.test.mjs`。
- `README.md`：补一段「让 Agent 帮你写一份 Loop」的步骤。
- `lib/format-rules.mjs` 不改：拆清单的规则已经随包交付。
