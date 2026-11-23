# Tasks

> 21 项全部完成，`node --test test/*.test.mjs` 84 passed / 0 failed。第 7 组与任务原文有两处出入（真实文档里
> 一条勾选项都没有；任务假设它有），实测结果与处理见 `design.md` 的「实施记录」。

## 1. 包骨架与命令行壳

- [x] 1.1 建 `package.json`（`"type": "module"`、`engines.node >= 20`、`bin: {"round-loop": "./bin/round-loop.mjs"}`，**不写 `dsh.plugin`**）与 `bin/round-loop.mjs` 骨架，验收：`node bin/round-loop.mjs --help` 退出 0 并且列出 `adopt` / `check` / `status` / `tick` / `state` 五条命令
  实测：退出 0，五条命令各一行说明；`package.json` 只有 `type` / `engines` / `bin` / `files` / `scripts`，没有 `dsh` 段。
- [x] 1.2 在 `bin/round-loop.mjs` 里实现统一的退出码封装与 `--json` 开关，验收：`node bin/round-loop.mjs status /no/such.md; echo $LASTEXITCODE` 打印 1 且 stderr 只有一行原因
  实测：退出 1，stderr 一行 `读不到文件 /no/such.md（ENOENT）`；`test/cli-help.test.mjs` 里对「只有一行」有断言。
- [x] 1.3 写 `README.md` 的「装法 / 五条命令 / 退出码表 / 怎么跑测试」四节，验收：照 README 原样敲一遍 `npm test`，命令能跑通
  实测：`npm test` 退出 0，84 passed / 0 failed。

## 2. core：状态块

- [x] 2.1 实现 `parseDoc(text)`，把状态块解析成 `{format,state,round,owner,session,baseline,reason,updated,rest}`，验收：`node --test test/state-block.test.mjs` 通过，覆盖「少字段」「多未知字段」「BOM」「前后空行」「没有状态块」
  实测：12 passed。少字段 → `ROUND_MISSING`；未知字段进 `extras` 且判定不受影响；BOM / 前后空行都能认；别人的 `<!-- prettier-ignore -->` 不算状态块。
- [x] 2.2 实现 `renderStateBlock(model)`，验收：解析→渲染→再解析后六个判定字段完全相等（round-trip 测试在同一条命令里）
  实测：同一条 `node --test test/state-block.test.mjs` 里 `stateFieldsEqual(parsed, reparsed) === true`，`updated` 与未知字段也都保住了。
- [x] 2.3 实现状态合法性校验（六值枚举 + `format` 版本），验收：`node --test test/state-block.test.mjs` 里 `format: 99` 与 `state: in-progress` 两个用例都返回退出码 1 的判定
  实测：`FORMAT_UNSUPPORTED` 与 `STATE_INVALID` 两条的 `exitCode` 都是 1；后者把六个合法值全列出来。

## 3. core：清单与哈希

- [x] 3.1 实现清单按行解析（只认顶格 `- [ ]` / `- [x]`，大小写不敏感；缩进子项忽略并记一条提醒），验收：`node --test test/checklist.test.mjs` 通过，夹具里含缩进子项
  实测：8 passed；`test/fixtures/indented.md` 里两条缩进子项被忽略、`counts.total === 2`、两条提醒都带行号。
- [x] 3.2 实现 `hashChecklist(items)`：去首尾空白、统一换行、`\n` 连接后取 sha256 前 16 位，验收：同一份清单在 LF 与 CRLF 两份夹具上哈希相同；改一个勾选符哈希就变
  实测：`lf.md` 与 `crlf.md` 哈希相同；把 `- [ ] beta` 改成 `- [x] beta` 后哈希变了，已勾数 +1。
- [x] 3.3 实现 `checkMonotonic(prev, next)`：勾数回退、未勾项整条消失、追加新项、`--allow-remove` 放行，验收：`node --test test/monotonic.test.mjs` 四个用例分别给出 0 / 2 / 0 / 0
  实测：7 passed。四个列出的用例是 0 / 2 / 0 / 0；另加一条「已勾数回退 → 2」——任务原文写的 0 与规范「已勾项数只增不减」冲突，按规范实现（见 `design.md` 实施记录 D02）。

## 4. CLI：只读命令

- [x] 4.1 实现 `status`（`state`、`round`、`done`、`remaining`、`total`、`hash`，支持 `--json`），验收：`node bin/round-loop.mjs status test/fixtures/ready.md --json | node -e "JSON.parse(require('fs').readFileSync(0))"` 不抛错
  实测：退出 0，六个字段齐全（`state=ready round=2 done=2 remaining=3 total=5 hash=[0-9a-f]{16}`）。
- [x] 4.2 保证 `status` / `check` 不改盘，验收：`node --test test/readonly.test.mjs` 里前后比对文件哈希与 mtime，两者不变
  实测：2 passed；`status` / `check` / 两者的 `--json` 各跑一遍，文件哈希与 mtime 全部不变。另：状态块不合法时 `status` 退 1，不打印 `state: null` 这种假状态。
- [x] 4.3 实现 `check` 的五种退出码路径（0 通过、1 格式错、2 声明与证据不符），验收：`node --test test/check-exit.test.mjs` 三个夹具分别退出 0 / 1 / 2
  实测：7 passed。`ready.md` 0；`bad-format.md` 1（stderr 指出缺 `## 清单`）；`mismatch.md` 2（done 但还有 3 项未勾）。另测 `format: 99` → 1、`state: in-progress` → 1、`worked` 但哈希没动 → 2。

## 5. CLI：写命令

- [x] 5.1 实现 `tick --item N` 与 `--undo`，验收：`node --test test/tick.test.mjs` 里勾选后除该行外整份文件字节不变；`--undo` 后轮次记录多一行
  实测：6 passed。勾第 3 项后只有那一行变（0-based 下标断言）；`--undo` 后退回 `- [ ]`、总行数 +1、多出一行「撤销勾选 #1」；带 BOM 与 CRLF 的夹具各一条，除那一行外字节不变（BOM 不会被吃掉）。
- [x] 5.2 实现 `state --expect <旧> --set <新>` 的 CAS，验收：`node --test test/cas.test.mjs` 里旧值对不上时退出 4 且文件字节不变
  实测：10 passed。旧值对不上 → 4、字节不变；同一个 CAS 跑第二次 → 4；`ready → running` 写成时 `baseline` 刷成当前清单哈希、清单一个字没动；另起**两个真进程**同时 CAS，退出码集合 `{0,4}`、文件里只留一个结果、锁文件不残留（CAS 之前先拿写锁并重读，见 design D04）；`closing → done` 与「`done` 时清单没清空」都退 2，缺 `round` 的块拒写退 1。
- [x] 5.3 实现原子写（同目录临时文件 + `rename`），验收：`node --test test/atomic.test.mjs` 里注入一个在改名之前抛错的钩子，原文件内容不变且目录里没有残留临时文件
  实测：3 passed。钩子抛错后原文件内容不变、`*.round-loop-*.tmp` 残留为 0；成功路径里临时文件确实先出现在同目录、改名后消失。

## 6. CLI：adopt

- [x] 6.1 实现 `adopt` 的插入逻辑：状态块 + 三个小节插入顶部，原文整段保留，验收：`node --test test/adopt.test.mjs` 里对 800 行夹具跑完，原文每一行按原顺序逐字节出现
  实测：14 passed；`result.content.endsWith(原文) === true`（800 行的 `test/fixtures/big.md`，含表格、代码块、长行；带 BOM 与 CRLF 的原文也逐字节保留）。
- [x] 6.2 实现「复用已有清单」与「多段清单取第一段并报行号」，验收：两个夹具分别得到 12 条原样条目、以及一段指向第二段行号的提示
  实测：12 条 `raw` 逐条相同、顺序不变、第一条在原第 40 行；两段夹具取第一段 3 条，并提示「第 13~14 行（2 条）没有并入」；空 `## 清单` + 正文有清单时，把那一段原样填进空小节（只插行），不退 3。
- [x] 6.3 实现「没有清单时退出 3 且不写文件」「幂等」「`--dry-run` 不写盘」三条，验收：`node --test test/adopt.test.mjs` 三个用例分别退出 3 / 0 且字节不变 / 0 且 mtime 不变
  实测：`no-checklist.md` → 3（`--dry-run` 也是 3）；二次 `adopt` → 0 且文件哈希不变；`--dry-run` → 0 且 mtime、大小、哈希全不变。另一条裁决：已 adopt 过、清单已清空的文档再跑 `adopt` 也退 0（幂等优先于「没有清单就等人」，见 design D05）。
- [x] 6.4 让 adopt 写出的状态是 `blocked` + `reason: "adopt 完成，等人确认"`，并给 `## 目标` 一个占位文本，验收：`node bin/round-loop.mjs adopt test/fixtures/plain.md --dry-run` 的输出 diff 里能看到这两处
  实测：diff 里能读到 `state: blocked`、`reason: adopt 完成，等人确认`、`- 一句话：什么样的活算这一块`；落盘后 `status --json` 报 `state=blocked`。

## 7. 真实文档回归

> 前提被实测推翻：`F:\project\agent-forge\project-docs\engineering\code-health-plan.md` **通篇没有 `- [ ]` / `- [x]` 行**
> （1518 行 / 359,365 字节 / 0 条勾选项；`git log -S` 查 77 个版本，从来都没有过）。按 `doc-adopt` 规范
> 「没有清单时必须等人」，`adopt` 对它只能退出 3。所以第 7 组按实测记录，而不是假装有清单。
> 复跑：`node test/manual/real-doc-regression.mjs`（只读源文件，全部动作在临时副本上）。

- [x] 7.1 对 `F:\project\agent-forge\project-docs\engineering\code-health-plan.md` 跑 `adopt --dry-run`，逐段读 diff 确认原文一行未改、清单来自原文已有的勾选项，验收：把 diff 摘要贴进 change 的说明里，并记录条目数与行号
  实测（副本 `plan.pristine.md`）：退出码 **3**，stdout 空，stderr 一行 `需要人给一份清单：原文里一条 - [ ] / - [x] 都没有，adopt 不会自己编一份「你做过什么」`；副本指纹 `19290f20937f150c` 跑前跑后相同 → **没有 diff，也一个字节没改**。条目数 0。原文自己的记分牌（1.4 清账清单表）有 15 行、`C-01`～`C-15`，但那是表格不是勾选项。
- [x] 7.2 用同一份文档（复制到临时目录）跑 `adopt` 落盘再跑 `check` 与 `status --json`，验收：`check` 退出 0，`status` 能报出清单总数与剩余数
  实测两段：① 原样副本跑 `adopt` 落盘 → 退出 3、字节不变（和 7.1 同一结论，规范要求如此）。② 为了把落盘与判定链路在真实规模上跑通，另取一份副本，由「人给的清单」补一段：把原文 1.4 记分牌 15 行按编号 + 「状态」列机械转写（状态含「已结案 / 已归档 / 已收口」记 `[x]`，其余 `[ ]` → 10 勾 / 15 项），追加在副本末尾（第 1521～1535 行）。这份副本：`adopt` 退出 0（清单 15 条原样复用、插入 35 行、删 0 行、原文整段逐字节保留、4 段「## 本轮更新」历史段落原样留在正文）→ `check` 退出 **0**（10/15 已勾，剩 5）→ `status --json` 报 `state=blocked round=0 total=15 done=10 remaining=5 hash=c9bb3d0a8ec1c58d`。源文档全程未被修改。
