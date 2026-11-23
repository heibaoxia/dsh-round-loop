# Tasks

## 1. core：adopt 接受清单

- [x] 1.1 `adoptDocument(text, { items })` 增加调用方清单来源，按「文档现有 `## 清单` > 调用方给的 > 正文第一段」取；验证：`node --test test/adopt.test.mjs` 全绿，且新增用例分别覆盖三种优先级与「文档已有清单时调用方被忽略」
- [x] 1.2 调用方清单落盘成 `- [ ] ` / `- [x] `，顺序与文本原样；空条目整单拒绝（退出 1）；验证：`node --test test/adopt.test.mjs` 里断言空条目时文件字节不变
- [x] 1.3 `suspect` 全文件扫描：缩进子项、非 `-` 列表符、有序列表、表格里的勾选，各给出行号与原因，且一个字节不改；验证：新增 `adopt-suspect` 用例断言行号与 `reason`
- [x] 1.4 调用方清单因文档已有清单而被忽略时，结果里给出 `ignoredItems` 计数；验证：用例断言计数等于传入条数

## 2. CLI：`adopt --items` 与可读输出

- [x] 2.1 `round-loop adopt <文档> --items <清单文件>`：一行一项、`- [ ]`/`- [x]` 前缀可选、空行忽略、文件读不到退出 1 且文档不变；验证：手跑 `node bin/round-loop.mjs adopt <临时文档> --items <临时清单>` 观察 `## 清单` 与退出码
- [x] 2.2 `adopt --json` 增加 `suspect` 与 `ignoredItems`，`--help` 更新；五条命令不变；验证：`node --test test/cli-help.test.mjs` 通过，并手跑一次 `--json` 确认可 `JSON.parse`

## 3. runner 与工具动作

- [x] 3.1 `runner.format(docPath, { items, dryRun })`：读 → adopt → 持锁重读 → 原子写 → `checkDocument`；`dryRun` 不写盘；验证：新增用例断言 dryRun 前后 mtime 与字节不变、非 dryRun 后 `check` 退出 0
- [x] 3.2 状态白名单：`running` / `worked` / `closing` 拒绝并说明原因，`done` 允许且状态不变；验证：四条用例，拒绝时文档字节不变
- [x] 3.3 工具注册 `format` 动作（七个动作、描述一屏以内）；验证：`node --test test/tool-register.test.mjs` 断言 action 枚举包含 `format` 且描述长度不超上限
- [x] 3.4 缺清单时 `format` 返回规则摘要、不抛异常、不写盘；验证：`node --test test/tool-actions.test.mjs` 新增用例

## 4. 规则来源与文档

- [x] 4.1 规则唯一来源 `lib/format-rules.mjs`：完整规则（何时洗 / 清单怎么切 / 勾选证据 / 不许做 / 洗完看什么）+ 一份摘要；验证：新增 `test/format-rules.test.mjs` 断言五段齐全、摘要非空且不超长度上限
- [x] 4.2 宿主有 `ctx.skills` 时注册成 `round-loop-format`，没有时跳过、注册失败只让 skill 消失；验证：沿用 `fakeHost` 造有/无 `skills` 两种宿主，断言注册次数与 `apply` 不抛
- [x] 4.3 `docs/format-rules.md` 落地完整规则，README 增补 `adopt --items`、`format`、`suspect` 的跑法；验证：照抄 README 里的命令能跑通，且文档里的规则与 `lib/format-rules.mjs` 逐段对应
