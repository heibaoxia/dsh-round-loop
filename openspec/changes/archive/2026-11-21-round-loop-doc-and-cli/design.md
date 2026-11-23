# Design

## Context

这个仓库除了 `openspec/config.yaml` 和一个 `.gitkeep` 之外是空的：没有代码、没有 package.json、没有插件 manifest。所以这一份 change 要同时定下「文档长什么样」和「这些判定写在哪」。

两个约束决定了形状：

1. **判定必须能离线验。** 同级仓库 `../dsh-openspec-pipeline` 是完整参考实现，但它 187KB 全在一个 `lib/index.js` 里，测试得先造一个假 Host（`test/fake-host.mjs`）。文档解析、勾数、单调比对这些逻辑跟 Host 一点关系都没有，不该被绑在必须起 DSH 才能跑的位置。
2. **DSH 里没有「MCP 服务端」这个角色。** DSH 是 MCP 客户端，插件想对外暴露东西只有两条路：注册原生工具（只对 DSH 内的对话可见），或者另起一个进程 + 配置型 bundle 去连。后者要维护协议和进程。这一份 change 选择第三条：**CLI 就是开放接口**，任何 harness 用 `exec` 一行就能进。

## Goals / Non-Goals

**Goals:**

- 一个纯 Node 的 `lib/core/`，输入是字符串，输出是判定结果，不认识 DSH、不认识文件系统以外的任何东西
- 一个薄 CLI 壳，把 core 接到文件上，退出码就是它的 API
- 文档格式一次定死，后面 runner、面板、值班都只读它

**Non-Goals:**

- 不开对话、不发消息、不碰 `sessionController`（那是 `round-loop-runner`）
- 不判「这一小块做得对不对」，只判「清单有没有动、状态合不合法」
- 不做 MCP 服务端
- 不自动把历史段落归并进 `## 轮次记录`——猜错的代价比省下的工大

## Decisions

### 1. 状态写在文档里，不写侧车文件

**选它**：状态块是文档顶部的一段 HTML 注释，六态、轮次、会话 id、基线哈希都在里面。

**备选**：像 pipeline 一样存 `openspec/pipeline.json`。

**理由**：状态和它描述的东西放在同一个文件里，就不存在「文档说做完了、json 说还在跑」这种分裂。重启、换机器、换 harness、把文件 git 回滚，状态都跟着内容走。代价是每次写状态都要读写整份文档——1518 行、几十 KB，可以忽略。

### 2. 用 HTML 注释，不用 YAML frontmatter

**选它**：`<!-- round-loop ... -->`。

**备选**：`---` frontmatter。

**理由**：frontmatter 会被 Obsidian、静态站点生成器、各种 Markdown 工具当成元数据改写或渲染；HTML 注释在所有渲染器里都不可见，而且绝大部分工具原样保留。代价是解析要自己写，不能 `yaml.parse` 整块——但只有九个平面字段，手写更稳。

### 3. 状态块是唯一可写区，其余字节冻结

`tick` 只改一行勾选符，`state` 只改注释块。这个约束不是为了洁癖：它是「文档还是人写的那份文档」的保证，也是 `adopt` 敢对 1518 行真实文档下手的前提。

### 4. 六态，执行方只给两个写权限

`ready / running / worked / closing / done / blocked`。执行方只能 `running → worked` 和 `worked → done`，其余由 runner 收口。

**为什么不是三态（待跑 / 在跑 / 完成）**：`worked`（活干完了、第二句还没发）和 `closing`（第二句已发、还没写回）是两次崩溃窗口。挤成一格的话，重启后分不清「该发第二句」还是「已经发了」，结果就是同一个文档被写两遍。

**为什么 `done` 也要复核**：它是唯一结束整份文档的转移，风险最高。执行方可以声明，但 runner 用清单与终验命令复核，不过就改回去。

### 5. 哈希用清单行序列，归一化规则写死

`baseline` = 清单行（`- [ ]`/`- [x]` 行）去掉行首尾空白后，用 `\n` 连接，再算 sha256 前 16 位。

**为什么不用全文哈希**：全文哈希每轮必变（正文也在改），没法当「有没有推进」的判据。**为什么保留 `- [ ]` 的前缀而不是只留文字**：这样勾选状态变了哈希也变，但单调约束会先一步抓住回退。

**行尾**：解析统一按 `\n` 与 `\r\n` 都收，写出时保留原文件的行尾风格，避免在 Windows 上把整份文档变成 `\n` 然后 git diff 爆掉。

### 6. adopt 只插入，且初始状态是 `blocked`

**选它**：插入四段 + 原文原样下沉；写完状态是 `blocked`，理由「adopt 完成，等人确认」。

**备选**：写完直接 `ready`，让它马上开跑。

**理由**：格式化一份文档是「准备」，不是「批准」。如果 `adopt` 之后插件立刻开对话，人只是想让文档规范一点，结果一晚上烧掉几十轮。把 `ready` 留给人的显式动作（`resume`），这个插件的所有「开始」都是人点的。

### 7. core / CLI 分层，测试只测 core

`lib/core/*.mjs` 全是纯函数：`parseDoc(text) → model`、`renderStateBlock(model)`、`checkMonotonic(prev, next)`、`hashChecklist(items)`。`bin/round-loop.mjs` 只做三件事：读文件、调 core、按退出码退出。

**为什么**：runner 那份 change 里，`turn/end`、建会话、面板都要造假 Host 才能测；把判定挤到 core，判定类的回归就能用 `node --test` 跑，一秒出结果。pipeline 的教训是反过来的——它把所有逻辑和 Host 编织在一起，结果 24 个测试脚本里有一半在搭假的前端。

### 8. 退出码当 API

0 通过、1 格式错、2 声明与证据不符、3 需要人、4 并发冲突。这五个码是给人、给 CI、也给后面 runner 用的共用词汇；`--json` 只补充细节，不替代退出码。

### 9. 原子写

同目录临时文件 + `fs.renameSync`。理由很实际：状态写入是最容易被中断的动作（插件 tick、人手动改、agent 同时改文档），半截文件比写失败糟糕得多。

## Risks / Trade-offs

- **agent 在收尾时把状态块删了** → 收尾句模板明确要求不动开头注释；每次写入前重读文档；块丢了 `check` 退出 1，人在面板上看得见，且正文一个字没丢
- **两个进程同时写同一份文档** → 所有写操作带 `expect` 旧状态，CAS 失败退出 4；`owner` 字段用于人排查
- **清单里出现缩进子项** → 只认顶格的 `- [ ]`/`- [x]`，缩进的忽略并在 `check` 里给一条提醒，不猜层级
- **`tick --item N` 用序号，删项会让序号移位** → 删项本来就要人 `--allow-remove`，且删完 `check` 会要求人重跑一次 `adopt` 或手工核对；序号寻址在 v1 够用
- **Windows 上 CRLF/LF 混用** → 解析两种都收，写出沿用原文件的风格；`test` 里两种都要有夹具
- **`adopt` 对超大文档产生巨大 diff** → 插入内容全部集中在文件开头，正文块整体平移，diff 是「新增 N 行 + 原有内容未变」，可读

## Migration Plan

不适用：新仓库，没有历史数据要迁。唯一的迁移场景是「把一份已有文档 adopt 一遍」，走 `--dry-run` 先看 diff。

## Open Questions

- 清单项要不要稳定 id（而不是 1-based 序号）？现在用序号；如果后面出现「执行中删项导致 runner 勾错行」的真实事故，再引入 `[C3]` 这种显式 id，不影响这一层之外的任何东西。

## 实施记录（2026-11-21，apply 之后补）

落地的文件：`package.json`、`bin/round-loop.mjs`、`lib/core/`（`state-block` / `checklist` / `doc` / `check` / `status` / `tick` / `state` / `adopt` / `diff` / `lines` / `stamp`）、
`lib/fsutil.mjs`（读 + 原子写 + 写锁）、`test/*.test.mjs` 11 个 + `test/fixtures/` 11 个 + `test/helpers.mjs`、`test/manual/real-doc-regression.mjs`、`README.md`。
`lib/index.js` 与 `package.json` 的 `dsh` 段按约定没有碰——那是 `round-loop-runner` 的活。

验证：`npm test` 84 passed / 0 failed；`openspec validate round-loop-doc-and-cli --strict` 通过；`node test/manual/real-doc-regression.mjs` 见下。

### D01：真实文档没有勾选清单，第 7 组的前提不成立

`F:\project\agent-forge\project-docs\engineering\code-health-plan.md`（1518 行、359,365 字节、指纹 `19290f20937f150c`）
**一条 `- [ ]` / `- [x]` 都没有**：`git log -S'- [ ]'` 在这份文件的 77 个历史版本里命中 0 次。任务 7.1/7.2 假设「清单来自原文已有的勾选项」，实际不成立。

按 `doc-adopt` 的「没有清单时必须等人」，正确行为就是退出 3，所以没有为它伪造 diff，也没有给真文档补清单：

- **7.1**：原样副本 `adopt --dry-run` → 退出 3、stderr 一行「需要人给一份清单」、副本指纹不变（没有 diff）。
- **7.2**：原样副本 `adopt` 落盘 → 退出 3、字节不变；另外取一份副本，把原文 1.4 清账清单表（15 行，`C-01`～`C-15`）按编号 + 「状态」列机械转写成人给的清单
  （状态含「已结案 / 已归档 / 已收口」记 `[x]`，其余 `[ ]` → 10 勾 / 15 项，第 1521～1535 行），再跑落盘链路：
  `adopt` 退出 0（新增 35 行、删 0 行、原文整段逐字节保留）→ `check` 退出 0 → `status --json` 报 `total=15 done=10 remaining=5`。

这条改写不是 adopt 做的，是回归夹具；源文件全程只读。**给下一个 change 的提醒**：`round-loop-runner` 8.1「复制真文档 → adopt → 跑两轮 →
清单少 2 项」用的是同一个前提，直接跑会卡在退出码 3；真要让这份计划跑起来，得人先给清单。

### D02：任务 3.3 的「勾数回退 → 0」与规范冲突

规范写死「已勾项数只增不减」，所以勾数回退必须是退出码 2。`test/monotonic.test.mjs` 的四个用例按任务给的顺序写成
0 / 2 / 0 / 0（勾数前进、未勾项消失、追加新项、`--allow-remove` 放行），另加一条「已勾数回退 → 2」把规范这条钉住。

### D03：两个选项是 spec 之外补的（都是选项，不是新命令）

- `check --prev <文档>`：单调约束要有「上一轮清单」才比得了，而设计里不存侧车文件。给一份上一轮的文档即可；
  不给就不比，只判文档自身的声明与证据。
- `state --reason <文本>`：`blocked` 必须带原因（面板要显示），规范只写了 `--expect` / `--set`。不带 `--reason` 且离开 `blocked` 时清掉旧理由。

命令还是五条，退出码还是 0～4，`--json` 还是每条都支持。

### D04：CAS 之前先拿写锁，并重读一遍（否则两个进程会都成功）

第一版 CAS 只在进程启动时读一次文件，再在最后改名；两份进程同时 `--expect ready --set running`（大文档时窗口足够宽）
会**都退出 0**，与规范「并发写只有一个成功」不符。现在 `adopt` / `tick` / `state` 都先拿同目录的 `<文档>.round-loop.lock`
（`open('wx')` 是原子的），拿到之后**重读**再判再写；等锁 3 秒拿不到退 4；进程被 kill 留下的锁超过 10 秒按过期清掉。
证据：`test/cas.test.mjs` 起两个真进程同时跑，退出码集合是 `{0,4}`，文件里只留一个结果，锁文件不残留。

### D05：幂等 vs「没有清单」的裁决

「对已经是目标格式的文档再跑 adopt MUST 退 0」与「原文一条勾选项都没有时 MUST 退 3」在「四段齐全、状态块干净、清单已清空」
这一输入上冲突（一份做完的文档把勾选项删光了就是这种）。裁决：**幂等优先**，退 0 且字节不变——它已经是目标格式了，
不该被当成「要 adopt 的原文」。测试 `adopt.test.mjs` 钉住这条。

### D06：状态块是唯一可写区，所以修坏块不算「改写原文」

`doc-adopt` 说「MUST NOT 改写原文任何一行」，proposal 又说「写歪了再跑一次只修四段」。边界是：状态块**本来就是插件的可写区**
（`task-doc-format`：「除状态块外，插件 MUST NOT 修改文档的任何字节」）。adopt 遇到 `format: 99` 这类坏块只重写那一段注释，
从 `## 目标` 到文件尾逐字节不动（`adopt.test.mjs` 有断言）。

### D07：check 抓不到「手改状态块」的越权，收口前移到 state

`task-doc-format` 的 scenario 要求「文档在 closing，有人把 state 直接改成 done → check 退出 2」。文档里不留历史，
check 只能判「done 但清单未空」（这条仍在：任务里的越权用例实测退 2）。所以收口前移一道：`state` 按转移矩阵拒写
（`closing → done`、`running → done` 都退 2），并且 `done` 要求清单未勾为 0；`tick`/`adopt` 不动状态块，不受这条管。

换句话说：**手改状态块本身无法机械识别**；但越权的后果（`done` 却还有未勾项、`worked` 却没推进）check 会报 2。
这条边界写在这里，免得下一个 change 以为 check 有历史。

### D08：tick / adopt 为什么没有 `--expect`

规范说「任何写入 MUST 带上看它时的旧状态做比较交换」。`tick` 只动一行勾选符、`adopt` 只插入，它们不动状态块，
「旧状态」对它们没有意义；它们要防的是丢更新（把别人刚写的状态盖回去），用 D04 的写锁 + 写前重读解决。
`state` 仍然强制 `--expect`，旧值对不上退 4。

### D09：spec 之外补的行为（都在已有命令/字段里，没有加命令）

- 空 `## 清单` + 正文里有清单：把正文清单原样填进那一节（只插行），不退 3——规范只把「一条勾选项都没有」列为退 3。
- `- [ ]写测试`（`]` 后没有空格）也算一项：规范说「以 `- [ ]` 开头」。
- 重复文本的未勾项按**条数**比（多重集），不是按文本去重。
- `worked` 缺 `baseline` 时只给提醒（退 0）：`baseline` 允许缺省，没证据就不判假完成。
- `status` 遇到不合法的状态块退 1，不打印 `state: null` 这种假状态。
- 原子写会顺手清掉 10 分钟前残留的临时文件；进程被 kill 时留下的那一个，下次写入时清掉。

