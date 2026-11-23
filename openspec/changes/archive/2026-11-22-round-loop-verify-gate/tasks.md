# Tasks

## 1. 判定接进一拍

- [x] 1.1 `tickOne` 在 `decide` 之前插入合法性判定（只对 `ready` / `worked` / `closing`），不合法写 `blocked` + `check-failed` + 前三条问题；验证：新增用例「worked 文档删掉 `## 清单` → blocked，不发收尾句、不 done」
- [x] 1.2 非法 `state` 走同一条路，不再永久 `noop`；验证：新增用例断言 `state: in-progress` 的文档下一拍变成 `blocked` 且原因是 `check-failed`
- [x] 1.3 `running` 不判、`done` 不改写；验证：两条用例——`running` 中途缺一节状态不变、`done` 被删一节仍是 `done` 且字节不变

## 2. 停住之后不制造噪音

- [x] 2.1 已是 `blocked(check-failed)` 时不再 `writeState`，只 `setNote`；验证：用例连跑三拍，断言 `## 轮次记录` 只多一行、`updated` 只变一次
- [x] 2.2 foreign 豁免：`running` 且 `owner` 不是本 Host 时不写状态，只记备注；验证：用例断言文档字节不变

## 3. 收尾复核再判一次

- [x] 3.1 `judgeRound` 重读之后、写 `done`/`ready` 之前再判一次；验证：用例「closing 期间删掉 `## 清单` → blocked，round 不增加、不写 done」
- [x] 3.2 判定失败时不跑终验命令（省一次子进程）；验证：用例断言 `runGate` 未被调用（用假 gate 记录调用次数）

## 4. 原因话术与文档

- [x] 4.1 `reasons.mjs` 给 `check-failed` 补「下一步」话术；验证：`node --test test/status.test.mjs` 与新增用例断言 `nextStepFor('check-failed')` 非空且提到修文档
- [x] 4.2 README 把「四层停止条件」改成五层并说明 `check-failed`；验证：照 README 的表格逐条能在 `reasons.mjs` 里找到对应原因码
- [x] 4.3 回归：`node --test test/*.test.mjs` 全绿，特别是既有 `close-round` / `decide` / `ticker` 用例没有被新判定误伤；验证：命令退出 0
