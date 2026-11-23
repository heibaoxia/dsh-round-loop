# Design: 文档不合法就不许继续推进

## Context

见 `proposal.md` 的 Why。实现层面要知道的三件事：

- `tickOne` 每一拍已经 `loadDoc`（读文件 + `parseDocument`），`checkDocument(doc)` 直接吃这个模型，
  纯函数、不读盘，加进去是零额外 I/O。
- `writeState` 是 CAS + 写锁 + 原子写；`blocked → blocked` 这种同状态写是**允许**的
  （`checkTransition` 只在 `to !== from` 时查表），所以"每拍都写"不会报错，只会刷 `updated` 与轮次记录。
- `judgeRound` 会自己再 `loadDoc` 一次，与 `tickOne` 手里那份之间有一个时间窗。

## Goals / Non-Goals

**Goals**

- 被改坏的文档停下并说清原因，而不是被"识别"成完成。
- 停住之后不再制造噪音（不刷状态、不刷记录）。
- 判定复用已解析模型，不增加读盘与耗时。

**Non-Goals**

- 不引入运行期单调约束（"未勾项整条消失"要上一份快照，本次不做）。
- 不改终验命令、不改六态转移表、不改 `check` 的判定内容。
- 不在 `start` 之外新增命令行或工具动作。

## Decisions

### 决策 1：判定插在 `tickOne` 的 `decide` 之前

`tickOne` 的顺序是：读 → 没状态块就返回 → **判合法性** → observe → decide。放在这里一处就能覆盖
`ready` / `worked` / `closing` 三个决策点，不用在 `openRound`、`sendClosing`、`judgeRound` 各写一遍。

- 备选：在 `decide` 里加一个 `check` 分支 → 否决，`decide` 是纯函数、只吃 view，塞解析结果进去会污染它的边界。

### 决策 2：只拦 `exitCode >= 1`，警告不算

`closing` + 清单已空是 warning（"回写完成后应进 done"），`worked` 但没 baseline 也是 warning。
用 `result.ok` 或"有问题就拦"会误伤正常路径，所以判据固定为 `exitCode >= 1`。

### 决策 3：`running` 不判

Agent 正在写文档时，中间态可能短暂缺行。`running` 期间判会把一轮健康的工作停掉；而真正的判定点是
`worked` / `closing`——那时草稿已经收笔。代价是坏文档在 `running` 里多跑一会儿，可接受：
它一写 `worked` 就会被拦。

### 决策 4：已经 `blocked` 就不再写

`state === 'blocked'` 时不调用 `writeState`，只用 `setNote` 留一条面板可见的说明。否则每 1.5 秒
重写一次状态块（`updated` 变化）并追加一条轮次记录，一天下来能把 `## 轮次记录` 撑爆。

- 备选：只在原因变化时写 → 否决，`blocked` + `check-failed` 已经是最具体的状态，没有更细的必要。

### 决策 5：`judgeRound` 重读之后再判一次

`tickOne` 的解析与 `judgeRound` 的重读之间隔着"发收尾句 → 等安静"，文档可能已经变了。所以收尾复核
用的那份 fresh doc 必须自己再判一次——这是"归档写回把文档改坏"最直接的拦截点。

### 决策 6：`done` 与 foreign 两个豁免

- `done`：只进不出，且不再开任何对话，改它没有意义；只在备注里提示。
- `running` + `owner !== hostId`：别的 Host 正在跑这一份，本 Host 写 `blocked` 会跟它抢。
  复用 `snapshot` 里已有的 owner 比较，只记备注。

### 决策 7：原因复用 `check-failed`，补一句下一步

`reasons.mjs` 里已经有 `'check-failed': '文档 check 没过'`，只是从没被写。补 `nextStepFor` 一条：
"按 check 报的行修好文档，再点恢复"。面板与工具 `status` 自动就能显示，不用改客户端。

### 决策 8：详情只留前三条

`blockedRecord` 的 detail 进文档，太长会污染 `## 轮次记录`。取前三条问题、clip 到 200 字；
完整问题列表本来就能用 `round-loop check` 拿到。

## Risks / Trade-offs

- [人用编辑器保存的瞬间被读到半截文件] → `running` 不判；`blocked` 只停不重写；修好后 `resume` 即接上。
- [Agent 每轮都在"合法边缘"试探，导致反复停] → 停一次就等人；这是设计意图，不是抖动。
- [把 `closing` + 空清单的 warning 当成错] → 判据固定 `exitCode >= 1`，并有用例锁住。
- [两个 Host 抢着写] → foreign 豁免；本 Host 只在备注里说。

## Migration Plan

- 无数据迁移。行为变化：删掉 `## 清单` 不再等于完成。已经在跑到一半的文档，升级后下一拍就会被判一次。
- 被写成 `blocked(check-failed)` 的文档：修好文档后 `resume`。
- 回滚：去掉 `tickOne` / `judgeRound` 里的判定调用即可，其它逻辑不依赖它。
