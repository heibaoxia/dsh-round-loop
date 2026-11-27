# Proposal

## Why

等待能力已经上线，但谁想看「等」长什么样，都得自己现造一个探针：要么临时写一个脚本（不可复现），要么让 Agent 每轮现编（每次都不一样）。结果就是——功能有了，没人知道它跑起来是什么样，也没人知道自己写的 `wait` 是对是错。

把一份能直接抄的探针和一份五分钟走查放进仓库：看一眼就跑通，坏了也知道坏在哪一步。

## What Changes

- 新增 `docs/examples/wait-demo.mjs`：演示探针，等一个标记文件。标记不存在退 1；存在、且是这个文件在本轮开始之后创建的退 0；参数不对退 2。
- 新增 `docs/examples/wait-changes.mjs`：真用的那个。等若干个 change 出现在 `openspec/changes/archive/`（名字等于 change，或以 `-<change>` 结尾）；早于本轮开始的归档不算——这就是 `ROUND_STARTED_MS` 的用途。
- 新增 `docs/wait.md`：五分钟走查。造一份最小计划、把 `wait` 写进状态块、看面板三态、「跳过等待」、故意写坏命令各一遍；每一步都写清「你应该看到什么」。
- README 加一段指到这份走查。
- 新增 `test/wait-example.test.mjs`：在临时目录里跑两个示例，断言 1 → 0、新鲜度、参数错误退 2。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

无。这次只加示例、走查与它们的测试，不改插件行为：等待的契约仍然由 `round-runner` 的「收尾句可以等一个外部事件」定义，这里只是照抄它。按仓库约定，`.openspec.yaml` 里写 `skip_specs: true`。

## Impact

- `docs/examples/`（新增两个脚本）、`docs/wait.md`（新增）、`README.md`（一段）。
- `test/wait-example.test.mjs`（新增）。
- 不碰 `lib/`，不改状态机、不改面板。
