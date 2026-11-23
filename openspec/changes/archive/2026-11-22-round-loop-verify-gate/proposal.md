# Proposal: 文档不合法就不许继续推进（每拍判定 + 收尾复核）

## Why

ticker 每一拍只解析、不判定。于是一份被改坏的文档不会被拦下，而是继续被"识别"：

- 实测：把 `## 清单` 整节删掉，文档从 `worked` 一路走到 `closing`，最后被判成 **done**，
  轮次记录写的是「清单 0/0」。因为「清单清空」被算成了「未勾项为 0」，而空清单也满足。
- 实测：把 `state` 写成 `in-progress`，ticker 每一拍都返回 `noop`，不写 `blocked`、不留原因，
  面板只显示一个原始字符串，人不知道发生了什么。
- 实测：这两个问题 `round-loop check` 都能以退出码 1 报出来，但 `checkDocument` 只在 `start`
  调过一次，之后再也不跑。

`blocked` 的原因码 `check-failed`（「文档 check 没过」）早就定义好了，全仓库却没有一处写它。

## What Changes

- **每一拍先判文档合不合法**：在决定开一轮/收尾之前，用已经解析好的模型跑一次结构判定，
  不合法就写 `blocked`、原因 `check-failed`、附前几条问题；不再开对话、不再收尾。
- **收尾复核之前再判一次**：`closing` 安静后重读文档、判 `done`/`ready` 之前复核一次，
  归档写回把文档改坏了就不许签字完成。
- **非法 `state` 不再静默**：走同一条 `check-failed`，不再是永久 `noop`。
- **只判结构，不判单调**：单调约束需要"上一份文档"，运行期没有留底，本次不做（见 Non-Goals）。
- **不重复写**：已经因 `check-failed` 停住、文档仍然不合法时，不再每拍重写状态块与轮次记录。
- **`done` 不被拉回**：已完成的文档被人改坏，只在面板提示，不改写它的状态（`done` 只进不出）。
- **别处正在跑的文档只记备注**：`running` 且 `owner` 不是本 Host 时，不改写状态，避免两个 Host 抢。
- **一轮的边界不变**；停止条件新增一条「文档不合法」，且它比其它停止条件优先。
- **BREAKING**：删掉 `## 清单` 不再等于"完成"，而等于"停住"。

## Capabilities

### New Capabilities

（无。）

### Modified Capabilities

- `round-runner`: 新增「每一拍判文档合法性」「收尾复核前再判一次」「不合法时只停不重写」
  「done 不被拉回」「别处正在跑的文档不改状态」五条行为。

## Impact

- `lib/runner.mjs`：`tickOne` 在 `decide` 之前插入判定；`judgeRound` 重读之后插入复核；
  `foreign` 判定复用 `snapshot` 里已有的 owner 比较。
- `lib/core/reasons.mjs`：给 `check-failed` 补一条「下一步」话术（原因码本身已存在）。
- `lib/core/check.mjs`：不改，复用（只读、纯函数）。
- 测试：新增「缺清单不再 done」「非法 state 停住」「连续三拍只写一次」「done 不被拉回」
  「foreign 不改写」五条用例；现有 `close-round` / `decide` 用例不受影响。
- README：把「四层停止条件」改成五条，并说明 `check-failed`。
- 不新增依赖；每拍判定复用已解析的模型，零额外 I/O。
