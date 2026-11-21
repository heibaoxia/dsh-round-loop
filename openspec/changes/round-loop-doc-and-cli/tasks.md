# Tasks

## 1. 包骨架与命令行壳

- [ ] 1.1 建 `package.json`（`"type": "module"`、`engines.node >= 20`、`bin: {"round-loop": "./bin/round-loop.mjs"}`，**不写 `dsh.plugin`**）与 `bin/round-loop.mjs` 骨架，验收：`node bin/round-loop.mjs --help` 退出 0 并且列出 `adopt` / `check` / `status` / `tick` / `state` 五条命令
- [ ] 1.2 在 `bin/round-loop.mjs` 里实现统一的退出码封装与 `--json` 开关，验收：`node bin/round-loop.mjs status /no/such.md; echo $LASTEXITCODE` 打印 1 且 stderr 只有一行原因
- [ ] 1.3 写 `README.md` 的「装法 / 五条命令 / 退出码表 / 怎么跑测试」四节，验收：照 README 原样敲一遍 `npm test`，命令能跑通

## 2. core：状态块

- [ ] 2.1 实现 `parseDoc(text)`，把状态块解析成 `{format,state,round,owner,session,baseline,reason,updated,rest}`，验收：`node --test test/state-block.test.mjs` 通过，覆盖「少字段」「多未知字段」「BOM」「前后空行」「没有状态块」
- [ ] 2.2 实现 `renderStateBlock(model)`，验收：解析→渲染→再解析后六个判定字段完全相等（round-trip 测试在同一条命令里）
- [ ] 2.3 实现状态合法性校验（六值枚举 + `format` 版本），验收：`node --test test/state-block.test.mjs` 里 `format: 99` 与 `state: in-progress` 两个用例都返回退出码 1 的判定

## 3. core：清单与哈希

- [ ] 3.1 实现清单按行解析（只认顶格 `- [ ]` / `- [x]`，大小写不敏感；缩进子项忽略并记一条提醒），验收：`node --test test/checklist.test.mjs` 通过，夹具里含缩进子项
- [ ] 3.2 实现 `hashChecklist(items)`：去首尾空白、统一换行、`\n` 连接后取 sha256 前 16 位，验收：同一份清单在 LF 与 CRLF 两份夹具上哈希相同；改一个勾选符哈希就变
- [ ] 3.3 实现 `checkMonotonic(prev, next)`：勾数回退、未勾项整条消失、追加新项、`--allow-remove` 放行，验收：`node --test test/monotonic.test.mjs` 四个用例分别给出 0 / 2 / 0 / 0

## 4. CLI：只读命令

- [ ] 4.1 实现 `status`（`state`、`round`、`done`、`remaining`、`total`、`hash`，支持 `--json`），验收：`node bin/round-loop.mjs status test/fixtures/ready.md --json | node -e "JSON.parse(require('fs').readFileSync(0))"` 不抛错
- [ ] 4.2 保证 `status` / `check` 不改盘，验收：`node --test test/readonly.test.mjs` 里前后比对文件哈希与 mtime，两者不变
- [ ] 4.3 实现 `check` 的五种退出码路径（0 通过、1 格式错、2 声明与证据不符），验收：`node --test test/check-exit.test.mjs` 三个夹具分别退出 0 / 1 / 2

## 5. CLI：写命令

- [ ] 5.1 实现 `tick --item N` 与 `--undo`，验收：`node --test test/tick.test.mjs` 里勾选后除该行外整份文件字节不变；`--undo` 后轮次记录多一行
- [ ] 5.2 实现 `state --expect <旧> --set <新>` 的 CAS，验收：`node --test test/cas.test.mjs` 里旧值对不上时退出 4 且文件字节不变
- [ ] 5.3 实现原子写（同目录临时文件 + `rename`），验收：`node --test test/atomic.test.mjs` 里注入一个在改名之前抛错的钩子，原文件内容不变且目录里没有残留临时文件

## 6. CLI：adopt

- [ ] 6.1 实现 `adopt` 的插入逻辑：状态块 + 三个小节插入顶部，原文整段保留，验收：`node --test test/adopt.test.mjs` 里对 800 行夹具跑完，原文每一行按原顺序逐字节出现
- [ ] 6.2 实现「复用已有清单」与「多段清单取第一段并报行号」，验收：两个夹具分别得到 12 条原样条目、以及一段指向第二段行号的提示
- [ ] 6.3 实现「没有清单时退出 3 且不写文件」「幂等」「`--dry-run` 不写盘」三条，验收：`node --test test/adopt.test.mjs` 三个用例分别退出 3 / 0 且字节不变 / 0 且 mtime 不变
- [ ] 6.4 让 adopt 写出的状态是 `blocked` + `reason: "adopt 完成，等人确认"`，并给 `## 目标` 一个占位文本，验收：`node bin/round-loop.mjs adopt test/fixtures/plain.md --dry-run` 的输出 diff 里能看到这两处

## 7. 真实文档回归

- [ ] 7.1 对 `F:\project\agent-forge\project-docs\engineering\code-health-plan.md` 跑 `adopt --dry-run`，逐段读 diff 确认原文一行未改、清单来自原文已有的勾选项，验收：把 diff 摘要贴进 change 的说明里，并记录条目数与行号
- [ ] 7.2 用同一份文档（复制到临时目录）跑 `adopt` 落盘再跑 `check` 与 `status --json`，验收：`check` 退出 0，`status` 能报出清单总数与剩余数
