# A. Superpowers 系：提问 → 计划 → 执行

> 调研时间：**2026-11-22**（Asia/Shanghai）。所有「截至今日」的数字都是这一天查的。
>
> 本报告的证据分三层，正文里逐条标出来源：
> 1. **本机原文**：`C:\Users\Maxingyu\.agents\skills\`（实际读到的路径被解析成 `C:\Users\Maxingyu\.claude\skills\`，两者是同一个目录），按 `.skillhub\skills.yml` 记录，superpowers 一系的 14 个技能锁在 `obra/superpowers` 的 `b62616f`。
> 2. **上游原文**：`raw.githubusercontent.com/obra/superpowers/main/...`（main 分支，v7.0.2 之后）。
> 3. **发版记录**：`RELEASE-NOTES.md`（1612 行，120 KB）。
>
> **首要结论先说：本机装的是旧版，和现在的 main 是两套哲学。** 这一点决定了后面所有引用要分清「旧的怎么说」和「新的怎么说」。

---

## 1. 一句话概括它的做法

Superpowers 把「做功能」拆成一条**四段流水线**，每一段的产物都是一个**提交进 git 的文件**，前一段的文件是后一段唯一的输入：

```
对话（brainstorming） → 设计/spec 文件 → 计划文件（writing-plans）
                                          → 逐任务执行（subagent-driven-development 或 executing-plans）
                                          → 收尾（requesting-code-review / finishing-a-development-branch）
```

- 入口是 `using-superpowers`：它在每次会话开头强制「先查技能再回答」，并且规定**进 plan mode 之前必须先 brainstorming**（"Before entering plan mode: if you haven't already brainstormed, invoke the brainstorming skill first."）——原文见 [using-superpowers/SKILL.md](https://github.com/obra/superpowers/blob/main/skills/using-superpowers/SKILL.md)。
- 出口是**人的两次点头**：设计文档批准（硬闸门）+ 计划文件批准并选执行方式。
- 它的自我定位不是「提示词集合」，而是 "a complete software development methodology for your coding agents"（[README](https://github.com/obra/superpowers#readme)）。

一句话：**它不是「先提问再产出计划」，而是「提问 → 落成 spec 文件 → 批准 → 落成 plan 文件 → 批准 → 连续执行到收尾」。中间任何一步都不许跳。**

---

## 2. 技能清单

仓库 `skills/` 下现有 **15 个**技能目录（GitHub API `contents/skills`，2026-11-22 查）：brainstorming、diagnosing-superpowers、dispatching-parallel-agents、executing-plans、finishing-a-development-branch、receiving-code-review、requesting-code-review、subagent-driven-development、systematic-debugging、test-driven-development、using-git-worktrees、using-superpowers、verification-before-completion、writing-plans、writing-skills。

本机装了其中 **14 个**（缺 `diagnosing-superpowers`，它是 v6.4.1 才加的新技能）。

| 技能 | 干什么 | 触发方式（frontmatter） | 产物 |
|---|---|---|---|
| `using-superpowers` | 会话级引导：先查技能再动作；进 plan mode 前先 brainstorming | 本机 `disable-model-invocation: true`（只能人触发）；main 已放开为模型可触发 | 无文件，改行为 |
| `brainstorming` | 把想法问成设计；HARD-GATE 挡在写码之前 | 本机 user-only；main 可自动触发 | `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`，**提交进 git** |
| `writing-plans` | 把 spec 变成逐任务计划 | 本机 user-only；main 可自动触发 | `docs/superpowers/plans/YYYY-MM-DD-<feature-name>.md` |
| `executing-plans` | 在本会话里自己按计划做（旧：批处理+检查点；新：Native 连续执行） | 本机 user-only；main 可自动触发 | 代码提交 + 台账 `.superpowers/sdd/<plan>/progress.md` |
| `subagent-driven-development` | 每个 task 派一个新 subagent 实现 + 一个 reviewer 审，最后整支复审 | user-only（两版都是） | 代码 + 台账 + `task-N-brief.md` / `task-N-report.md` / review package |
| `requesting-code-review` | 派 reviewer subagent，给精确上下文 | 本机 user-only | 审查报告（模板 `code-reviewer.md`） |
| `receiving-code-review` | 收到评审意见后怎么处理（不许照单全收也不许嘴硬） | 本机 user-only | 修改 |
| `using-git-worktrees` | 开隔离工作区，保证不在 main 上直接干 | 本机 user-only | 一个 worktree |
| `finishing-a-development-branch` | 收尾：先验测试，再给 4 个出口让选 | 模型可触发 | 合并/PR/保留/清理 |
| `verification-before-completion` | 「没有当场跑过的证据，不许说完成」 | 模型可触发 | 无（是闸门） |
| `test-driven-development` | RED-GREEN-REFACTOR 的硬规则 | 本机 user-only | 测试 + 代码 |
| `systematic-debugging` | 先找根因再改，禁止打补丁式修复 | 模型可触发 | 根因分析 |
| `dispatching-parallel-agents` | 2 个以上互不依赖的任务怎么并行派 | 模型可触发 | 并行结果 |
| `writing-skills` | 写/改技能本身的规范 | 模型可触发 | 技能文件 |
| `diagnosing-superpowers` | 会话出问题后复盘（v6.4.1 新增，本机未装） | 模型可触发 | 带 `path:line` 证据的报告 |

**触发方式值得单独记一笔**：本机这一版把「提问—计划—执行」整条链全设成 `disable-model-invocation: true`，意思是**只有人敲 `/brainstorming` 之类的命令才会进**，模型自己不许进。上游 main 把这层限制去掉了，改成靠 `using-superpowers` 的强制性引导来驱动。这是一个方向性变化：从「人手动开闸」变成「模型必须自己先开这扇门」。

### 2.1 跟「计划」直接相关的有几个

15 个里，**和「先提问、再产出计划、再执行」这条线直接相关的有 9 个**，可以分三层：

| 层 | 技能 | 数量 |
|---|---|---|
| 主链（提问 → 计划 → 执行） | `brainstorming`、`writing-plans`、`executing-plans`、`subagent-driven-development` | 4 |
| 闸门与收尾（保证前面几步不糊弄） | `verification-before-completion`、`requesting-code-review`、`finishing-a-development-branch` | 3 |
| 前置条件与调度 | `using-superpowers`（入口与路由）、`using-git-worktrees`（隔离工作区） | 2 |
| 其余 6 个（不在这条链上） | `systematic-debugging`、`test-driven-development`、`receiving-code-review`、`dispatching-parallel-agents`、`writing-skills`、`diagnosing-superpowers` | 6 |

注意 `test-driven-development` 虽然不在主链上，但它是**执行环节的硬依赖**：`executing-plans` 在开工前就要求先加载它（"REQUIRED SUB-SKILL: load superpowers:test-driven-development now, before Task 1"）。也就是说执行的颗粒度其实是由 TDD 定义的，计划里的 step 顺序（写失败测试 → 跑 → 实现 → 跑 → 提交）就是这个技能的形状。

### 2.2 bootstrap：`using-superpowers` 凭什么每次会话都被加载

其他技能都是「按需加载」，只有 `using-superpowers` 是**每次会话强制注入**，靠的是插件钩子，不是模型自觉。这条机制值得抄，因为它解决了「Skill 写了但模型不触发」这个通病。

链路（三个文件）：

1. `.claude-plugin/plugin.json`：插件清单，`"version": "7.0.2"`（这也顺带证明最新发布是 7.0.2）。
2. `hooks/hooks.json`：注册 `SessionStart`，matcher 是 **`"startup|clear|compact"`**——注意不只会话开始，**`/clear` 和压缩之后也会重放**。
3. `hooks/session-start`：一个 bash 脚本，把 `skills/using-superpowers/SKILL.md` 的**全文**读出来，塞进一段固定外壳里作为上下文注入：

```
<EXTREMELY_IMPORTANT>
You have superpowers.

**Below is the full content of your 'superpowers:using-superpowers' skill - your introduction to using skills. For all other skills, use the 'Skill' tool:**

<...SKILL.md 全文...>
</EXTREMELY_IMPORTANT>
```

四个工程细节，都是踩坑换来的（v7.0.x 发版记录里逐条记了）：

- **不同 harness 输出字段不同**：Cursor 要 `additional_context`，Claude Code 要 `hookSpecificOutput.additionalContext`，Copilot/Muse 要顶层 `additionalContext`。脚本按环境变量分支，且「只发当前平台消费的那个字段」，因为 **Claude Code 两个字段都读且不去重**。
- **不许有子进程**：脚本注释写明每个 fork 在 Windows Git Bash 上要几十毫秒，而启动时它曾一次起六个；v7.0.2 专门改成「SessionStart 不起任何子进程」（连 `dirname`、`cat` 都换掉，因为启动时 `PATH` 可能是坏的）。
- **总长有上限**：v7.0.1 记录 Claude Code 压缩后只重挂 **20000 字符以内**的 skill，超出部分当天就没了（有个真实案例因此让 SDD 丢了「最多五轮修复」的限制、跑了 18 轮）。所以 `using-superpowers` 只有 3157 B，且仓库加了 `tests/skill-size` 测试：任何 `SKILL.md` 到 20000 B 就失败。
- **注入的是「引导」不是「全部技能」**：只塞 `using-superpowers`，其余技能靠 `Skill` 工具按需取；这正是官方 context engineering 那套「轻量标识符 + 运行时加载」的做法（见 §7.3）。

**对我们的直接含义**：如果 round-loop 的 Skill 想「每轮自动生效」，不能指望模型记得读——要么走 DSH 的等价机制（每轮开场句里带指令），要么在 `round_loop` 的 open 模板里显式注入；而每轮开场句本身就是一次「SessionStart」。这也解释了为什么注入内容必须短：它要跟着每一轮走。

---

## 3. `brainstorming` 原文拆解

### 3.1 本机版（旧，v6.x）

文件：[brainstorming/SKILL.md](file:///C:/Users/Maxingyu/.claude/skills/brainstorming/SKILL.md)（10626 B，160 行）。上游对应快照见 [v6 系列源码](https://github.com/obra/superpowers/tree/main/skills/brainstorming)。

**闸门**：文件一开头就是 `<HARD-GATE>`：

> "Do NOT invoke any implementation skill, write any code, scaffold any project, or take any implementation action until you have presented a design and the user has approved it. This applies to EVERY project regardless of perceived simplicity."

紧跟一节专门堵「这个太简单不用设计」：

> "Every project goes through this process. A todo list, a single-function utility, a config change — all of them."

**追问规则（这是硬规则，不是建议）**：

| 规则 | 原文 |
|---|---|
| 一次只问一个 | "Only one question per message - if a topic needs more exploration, break it into multiple questions" |
| 优先选择题 | "Prefer multiple choice questions when possible, but open-ended is fine too" |
| 先看再问 | "Check out the current project state first (files, docs, recent commits)" |
| 先判粒度再问细节 | 需求里若有多个独立子系统，**先要求拆分**，"Don't spend questions refining details of a project that needs to be decomposed first" |
| 覆盖范围 | "purpose, constraints, success criteria" |

**它有一张 9 项 checklist，要求每项都建一个 task 并按序完成**（原文 "You MUST create a task for each of these items and complete them in order"）：

1. 摸项目现状 → 2. 适时才提供可视化伴侣（visual companion）→ 3. 一次一个澄清问题 → 4. 给 2–3 个方案 + 取舍 + 推荐 → 5. **分节呈现设计，每节后问「这样对吗」** → 6. 写设计文档到 `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` 并 commit → 7. 自查（占位符/自相矛盾/歧义/范围）→ 8. 请人 review 这份 spec 文件 → 9. 转 `writing-plans`。

第 6–8 步里有个容易被忽略的设计：**「自查」和「人看」是两件事，顺序固定**。自查是 inline 的，不派 subagent：

> "Spec Self-Review: ... 1. Placeholder scan: Any 'TBD', 'TODO', incomplete sections, or vague requirements? Fix them. ... Fix any issues inline. No need to re-review — just fix and move on."

然后才是人的闸门，而且**明确要求「等」**：

> "Spec written and committed to `<path>`. Please review it and let me know if you want to make any changes before we start writing out the implementation plan." — "Wait for the user's response. ... Only proceed once the user approves."

**终点只有一个**：

> "The terminal state is invoking writing-plans. Do NOT invoke frontend-design, mcp-builder, or any other implementation skill. The ONLY skill you invoke after brainstorming is writing-plans."

**产物**：设计文档（spec），路径固定、**要求 commit 进 git**（"Commit the design document to git"）。这是「聊出来的东西落成文件」那一步，责任明确归 brainstorming，不归 writing-plans。

本机还带一个 `spec-document-reviewer-prompt.md`（1747 B），是给「派 subagent 审 spec」用的模板（检查 Completeness / Consistency / Clarity / Scope / YAGNI，要求"Approve unless there are serious gaps"）。**但本机 SKILL.md 并没有引用它**——它是个遗留文件。

### 3.2 上游 main 版（v7.0.0 重写，v7.0.1/v7.0.2 两次调参）

全文：[brainstorming/SKILL.md @main](https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md)（15190 B）。**这一版把上一版的核心假设推翻了**：不再是「先问一堆问题」，而是**先判断到底有没有问题要问**。

开篇换掉了原来的流程腔，改成一句判断：

> "You build what you believe your human partner wants, and that belief is usually thinner than it feels."

**第一问是「你为什么要」，而且不许给选项**：

> "Then, if they haven't told you why they want it, even if you can guess, ask about that: one open question in their own terms, with nothing to pick from."

**提问的准入规则（我认为这是整条链里最可搬的一条）**：

> "Ask a question only when the answer would change what gets built and neither the request nor the project answers it. Otherwise, state your call and your reason as a proposal they can correct, and move the work forward."
>
> "Process steps are always your calls: writing things up, where files go, looking further, how to show something. Do them and say so."
>
> "Ask one at a time."

也就是说：**「一次问几个」的答案仍然是「一个」**，但真正的新东西是**「大多数事不该问」**——只有「会改变要做什么」且「请求和项目都没答」的才问；流程性的决定（写不写文档、文件放哪、要不要再查）是自己做完告知，不是问。

**落盘与闸门（v7 版）**：

- 明确四步顺序：先单独一条消息列出方案让人挑 → 写设计文档（短版或完整版）→ 拿到对**文档**的批准 → 才能 `writing-plans`。
- 按大小分档（"Size the Work"）：小改动写**短设计**（"what you already covered together, written down"），项目写完整设计。人可以否决这个判断。
- 硬闸门从文件开头移到了文末，而且**闸门的对象变成了文档**：

  > "Nothing gets built until your human partner approves the design doc: the short one for a small change, the full one for a project."

  例外只有两个：人明确说别问了；人批准了一个 spike（一次性试验品）。
- 新增 **builder check**：派一个新 subagent 以「要照这份文档施工的人」的身份读文档，把它还需要的提问分三堆——对话/项目里已有答案的（直接写进文档）、无关紧要的（自己定，标成「我的判断」）、只有人能答的（一次性打包问，只问一轮）。
- Red flags 表里有一条直接打「口头批准」：

  > "They said 'sounds good' to the idea" → "Approval covers what you showed them. A design doc you haven't written isn't approved."

**v7 的三次调参是拿实验数据说话的**（[RELEASE-NOTES.md](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md)，v7.0.2 条目，2026-11-03）：blind-graded 对话里，废话问题从 v7.0.1 的 41 降到 23；「为什么做」在任何方案之前问出来 33/33（v6.4.2 是 19/33）；「批准前动手」4 次 → 0 次。这一段是本报告里唯一有对照数字的地方，值得记：**它们是真的在测「问得太多」这件事**。

### 3.3 v7.0.0 为什么推倒重写，v7.0.1 为什么马上又改

这一节按发版记录竖切（[RELEASE-NOTES.md](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md) 的 v7.0.0 / v7.0.1 / v7.0.2 三段），因为「重建动机」比最终规则更能说明它想解决什么。

**v7.0.0（2026-10-09）——动机：「它一直没做好它本来该做的事」**

> "We rebuilt brainstorming from scratch so it does a much better job of what it was always for: helping you work out what you actually want and put it into words before anything gets built. The new skill asks you to describe what you're after and why, plays back what it heard so you can correct it, and keeps asking good questions until the picture is clear. **Then it matches the process to the work, from just doing it to writing a full design.**"

三个新东西都是在这条动机下长出来的：

- **追问方式换了**："Its first message offers to skip the questions and asks one open question about a real moment or a concrete picture. It offers a menu only when you're stuck."——**先让人描述，卡住了才给菜单**。这条是冲着「选项会框住人」来的（旧版明文写 "Multiple choice preferred"）。
- **粒度按活配**（"size the work" 的来路）："It sizes the work after it understands what you want, and says so in plain words. It does a quick, clear task right away, agrees a small change with you in chat, and writes a design document for a project. You can override its call, and it **steps up a size if the work grows**."——注意这段的因果顺序：**先理解，再定档**；定档的产物是「写不写文档、写多长」，不是「写几行代码」。
- **审 spec 的方式换了人**："A builder check replaces the spec-document reviewer. A fresh subagent reads the design as the person who'll build it and lists what they'd still need to ask."——旧版是「按检查表挑毛病」（`spec-document-reviewer-prompt.md` 那套 Completeness/Consistency/Clarity/Scope/YAGNI），新版是**换成施工者的视角问「我还缺什么」**。同一个动作，判据从「合规」变成「可用」。
- **「怎么造」的决定权要显式归属**：v7.0.0 专门加了一条，起因是一次真实事故——"We made this change after a session designed an iOS app, never asked about platform, and built a web app."（#2482、#2483）。规则是：平台/语言/库/媒介这些选择，要读出人想不想自己定；他想定就给选项，他交给你就自己定并**逐条说明你定了什么**。

**v7.0.1（2026-10-21）——动机：「新的默认问题很快就烦人，而且套路化」**

> "This release retunes brainstorming after its rebuild in v7.0.0. Many of you told us, rightly, that **the new default questions got annoying fast and felt formulaic**. Brainstorming now digs for context before it asks anything, and tries to ask better questions."

这一版加的三条，正好对应三个失败模式：

| 失败模式 | 加进去的规则 |
|---|---|
| 问的尽是项目里已经写着的东西 | "It digs for context first. In an existing project, or when you point it at a spec, plan, or files, it reads them before its first message and doesn't ask what they already answer." |
| 每次开场白一样、问的是通用问题（"the moment you wished this existed"） | "Later questions build on your answers and on what it found, and say what the answer would change." |
| 人明明点名要 brainstorming，它还劝人跳过 | "It offers to skip the questions only when it started on its own." |

同一版还记了一个关键数字，说明「闸门」当时是漏的：*"Some of you saw it skip the doc and start building; in one of our test scenarios, it skipped the doc without asking in **24 of 24 runs** before this change and **3 of 24** after."*——**闸门写了不等于闸门生效**，这是所有写 Skill 的人都该记的一条。

**v7.0.2（2026-11-03）——动机：「问得还是太多，而且该给选项时不给」**

> "This release further tunes brainstorming's questions. It asks fewer of them, starts by asking why, and **when there's a choice to make it gives you options to pick from**."

三段式的最终形态因此是：**先开放式问「为什么」→ 再按需给「可命名的选项 + 推荐」→ 其余不问、自己定并说明**。v7.0.2 里那个 Ctrl+K 冲突的例子很能说明「为什么最后还是要给选项」：7.0.1 每次都能发现「两个功能抢同一个快捷键」，但 8/8 次都只干问一句 "which one?"；给了选项和推荐之后 8/8 次都选得下去。**开放 vs 选项不是风格之争，是看「人有没有能力自己命名答案」。**

**旧版被拿掉的四样东西**（对比本机旧版与 main 新版目录即可核实）：9 项 checklist 与 dot 流程图、"Multiple choice preferred"、inline 的 spec self-review 四问、以及「视觉伴侣要在 checklist 第 2 项就想着」——新版把视觉伴侣改成「第一次真的需要看见时才提」，并明确「UI 话题不等于视觉问题」。

---

## 4. `writing-plans` 原文拆解（含 v6.4.2 换轴，本报告最重要的一节）

### 4.1 先说版本差异，否则会抄错

| | 本机版（旧） | 上游 main（新，≥v6.4.2） |
|---|---|---|
| 字节 | 7298 | 10335 |
| 假设的读者 | "an engineer has zero context for our codebase and **questionable taste**"、"a skilled developer, but know almost nothing about our toolset or problem domain"、"they don't know good test design very well" | "an engineer who has not seen this codebase or this spec ... **Assume they write idiomatic code** ... What they cannot know is what you decided" |
| 步骤颗粒度 | "Each step is one action (**2-5 minutes**)" | "Each step is one action **with a checkable result**" |
| 代码写不写进计划 | **写**。"Complete code in every step — if a step changes code, show the code" | **只写决策**。签名 + 测试断言 + spec 里的值；函数体只在「签名和测试定不了这个算法」时才给 |
| 禁止项 | 一整节 "No Placeholders"（TBD、"add appropriate error handling"、"Write tests for the above"、"Similar to Task N"、没有代码块的步骤、未定义的类型） | 换成 "What a Step Contains"；占位符仍被点名，但和「写成代码转录」并列为**两个方向的失败** |
| 额外章节 | — | **Review Focus**（5 条 spec 暗示但没人测的输入/失败模式）、比例检查（plan 不能比 spec 长几倍） |
| 计划审阅模板 | 有 `plan-document-reviewer-prompt.md`（但 SKILL.md 未引用） | 文件已删除（发版记录："Nothing referenced it"） |

**换轴的原因，发版记录写得很直白**（[v6.4.2 条目，2026-09-25](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md)）：

> "Plans now record the decisions an implementer needs (signatures, test assertions, the spec's values) instead of writing out the code. Some frontier models, including Opus 5.5, could get overzealous during plan writing and, with certain prompting, would sometimes try to implement the entire project while designing the plan."
>
> "When we reproduced the original report, the scratch builds went away, and plans took **a quarter of the time and about a third of the tokens**."
>
> "Every plan written by the new skill executed **9/9** against planted-defect probes on Sonnet 5, the same result as full-code plans."

这句「模型写着写着就把整个项目实现了」是这条链最重要的一条经验：**计划写得越像代码，模型越容易直接开工**。所以它们把「写得细」重新定义成「决策写得全」，而不是「代码抄得全」。

### 4.2 计划的固定形状（两版共有，新版的字段更全）

保存位置两版一致：`docs/superpowers/plans/YYYY-MM-DD-<feature-name>.md`（"User preferences for plan location override this default"）。

**计划文件必须有这个表头**（新版）：

```markdown
# [Feature Name] Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** [One sentence describing what this builds]
**Architecture:** [2-3 sentences about approach]
**Tech Stack:** [Key technologies/libraries]
**Spec:** [path to the spec/design doc this plan implements — the plan argues from the spec, so the spec travels with it; executors read both]

## Global Constraints
[版本下限、依赖限制、命名与文案规则、平台要求，一行一条，值从 spec 原样抄过来。每个 task 的需求都隐含包含这一节。]

## Review Focus
[spec 暗示、但没有任何 task 的测试覆盖的 5 类输入或失败模式，一行一条；每条都要落到拥有那段代码的 task 的测试里。]
```

两个细节值得注意：

1. 表头第一行是给**执行者**看的机器指令（"Steps use checkbox (`- [ ]`) syntax for tracking"）——计划文件自己声明它该被谁、以什么形式消费。
2. `Spec:` 字段要求**把 spec 路径带在计划里**，理由是 "the plan argues from the spec"。执行侧把这句话升级成权威关系：spec 是权威，plan 是它对 spec 的论证（`executing-plans`：*"The spec is the binding authority, the plan is its argument"*）。

**每个任务的结构**（新版关键改动在第 3 步）：

```markdown
### Task N: [Component Name]

**Files:**
- Create: `exact/path/to/file.py`
- Modify: `exact/path/to/existing.py:123-145`
- Test: `tests/exact/path/to/test.py`

**Interfaces:**
- Consumes: [从前面 task 拿什么 —— 精确签名]
- Produces: [后面 task 依赖什么 —— 精确函数名、参数与返回类型]

- [ ] **Step 1: Write the failing test**     ← 测试代码，含 spec 的确切值
- [ ] **Step 2: Run test to verify it fails** ← 命令 + 期望的失败输出
- [ ] **Step 3: Implement `function(input: InputType) -> ResultType` in `exact/path/to/file.py`**
                                              ← 只给签名；"a code block only for an algorithm they do not determine"
- [ ] **Step 4: Run test to verify it passes**
- [ ] **Step 5: Commit**                      ← git add / git commit 的确切命令
```

`Interfaces` 那段有个明确理由，值得照抄：

> "A task's implementer sees only their own task; this block is how they learn the names and types neighboring tasks use."

### 4.3 颗粒度规则（新版原文，四条）

1. **Task 的边界**（"Task Right-Sizing"，旧版也有）：

   > "A task is the smallest unit that carries its own test cycle and is worth a fresh reviewer's gate. ... fold setup, configuration, scaffolding, and documentation steps into the task whose deliverable needs them; split only where a reviewer could meaningfully reject one task while approving its neighbor. Each task ends with an independently testable deliverable."

   判据是**「审阅者能不能只否掉其中一个」**，不是「几小时能做完」。

2. **Step 的边界**（v6.4.2 改的）：

   > "Each step is one action with a checkable result."

   旧版是 "one action (2-5 minutes)"——**把时间估计换成可检查的结果**，这条改动很小但很关键：时间是不可验证的，"checkable result" 是可验证的。

3. **Step 的内容标准**（"What a Step Contains"，v6.4.2 全新）：

   > "A step is done when the implementer can write exactly one reasonable thing from it. That is the whole requirement: **unambiguous, not complete**."
   >
   > - 测试步骤：测试名 + 断言（写成代码），里面是 spec 的确切值。
   > - 代码步骤：确切签名（名、参数、返回类型）+ 文件 + spec 钉死的值。**函数体由实现者写。**
   > - 验证步骤：要跑的命令 + 什么输出算过。
   > - 引用另一个 task：走那个 task 的 Interfaces 块，**不重复它的代码**。

4. **长度的双向判据**（这条是新版最锋利的）：

   > "A plan is the set of decisions the implementer cannot make alone. **A plan longer than the code it describes has written the code instead.** Lines that decide nothing ('TBD', 'handle edge cases', 'add appropriate validation', 'write tests for the above', a type or function no task defines) are the opposite failure, and the self-review catches both."

   即：**太长和太短都算失败**。太短 = 决策缺失（占位符）；太长 = 写成代码转录。

### 4.4 禁止项（旧版原文，可直接引）

本机版 "No Placeholders" 一节列了「计划失败」的具体形态，措辞是 "never write them"：

- "TBD", "TODO", "implement later", "fill in details"
- "Add appropriate error handling" / "add validation" / "handle edge cases"
- "Write tests for the above"（没有真的测试代码）
- "Similar to Task N"——**理由值得记**："repeat the code — the engineer may be reading tasks out of order"
- 只描述做什么、不展示怎么做的步骤（代码步骤必须有代码块）
- 引用任何 task 里都没定义的类型/函数/方法

新版保留这些，但换了说法：它们不再是唯一的失败方向，而是和「计划写成代码转录」并列的另一端。

### 4.5 计划写完之后的两个内建检查

**旧版 Self-Review（3 项）**：spec 覆盖（每条需求指到一个 task）、占位符扫描、类型一致性（`clearLayers()` vs `clearFullLayers()` 是 bug）。

**新版 Self-Review（5 项）**，多了两条我认为最值得抄的：

- **Step scan**：每个 step 只允许「恰好一个合理解」；"a line that decides nothing is a gap, a function body the signature and tests already determine is a transcript. Fix both."
- **比例（Proportion）**："Compare the plan's length to the spec's. A plan several times longer than the spec it implements is a transcript of the program, not a plan. If code blocks are most of the document, replace bodies with signatures, test names and assertions."

**交接（Execution Handoff）**——两版差别也很大：

- 旧版：给两个选项，"1. Subagent-Driven (**recommended**)" / "2. Inline Execution"，问一个 "Which approach?"。
- 新版：**先请人 review 计划本身**，再选方式；而且如果人之前已经指定过执行方式，就不再问方式，只问「计划是否抓住了你要的」。推荐时要给理由，理由必须来自这份计划（"because <one sentence from the plan: how much the tasks depend on each other's interfaces, how many there are, what a shipped mistake would cost>"）。
- v6.4.1 的发版记录把这件事讲成了一条原则："You review the saved plan before anything runs. **Approving an idea or a scope no longer counts as approving a plan you haven't seen.**"

---

## 5. `executing-plans` 与收尾

### 5.1 本机版（旧）：71 行，薄

[executing-plans/SKILL.md](file:///C:/Users/Maxingyu/.claude/skills/executing-plans/SKILL.md)（2690 B）只做三件事：

1. 读计划，**批判性**读一遍；有疑问先在开工前提（"If concerns: Raise them with your human partner before starting"）。
2. 逐 task 执行：标 in_progress → 严格按 step 做 → 跑验证 → 标 completed。**标记只在会话的 todo 里，不落文件。**
3. 全做完 → `finishing-a-development-branch`。

停止条件是白名单：撞到阻塞、计划有致命缺口、看不懂指令、验证反复失败。加一条铁律："Never start implementation on main/master branch without explicit user consent."

发版记录对这版评价很狠（v6.4.1 条目）：*"`executing-plans` was a 64-line stub that measured the same as running with no plugin at all."* 也就是说：**一个光说「读计划、照做、标完成」的 skill 等于没有。**

### 5.2 上游 main 版（新）：Native / inline 执行

全文 [executing-plans/SKILL.md @main](https://github.com/obra/superpowers/blob/main/skills/executing-plans/SKILL.md)（约 18 KB）。核心变化：

- **不再每几个 task 停下来汇报**。发版记录直接把这件事写进 "Heads up"：*"executing-plans no longer stops every few tasks to check in with you. It runs the whole plan, then gets one review at the end."* 正文里也重复了一遍：*"Do not pause to check in ... They chose inline execution to spend less, not to answer 'should I continue?' after every task."*
- **用文件代替记忆**：每个计划一个 git-ignored 工作区 `<repo-root>/.superpowers/sdd/<plan-basename>/`，里面有台账 `progress.md`、brief、review package；台账第一行写死归属计划文件名，**跨压缩靠它恢复**（"after compaction, trust the ledger and `git log` over your own recollection"）。
- **台账行的格式是固定的**：`Task <N>: complete (commits <base7>..<head7>, tests: <command> → <result>)`，由 `scripts/task-done` 在测试通过后**自动追加**；失败则不写（"A failing run records nothing"）。
- **裁决而不是停摆**（"Rulings, not stalls"）：冲突/歧义/计划缺陷要**当场决定**，并写进台账：`Ruling: <what you decided> — <why> — <what it costs if wrong>`。"Deviating from the plan without a ledgered ruling is a decision made in secret."
- **只有四件事能让你停**：不可逆/破坏性操作、安全敏感操作、worktree 之外的副作用（merge、push 共享分支、publish）、计划烂到每条路都是猜。
- **完成契约（completion contract）四项**，缺一不算完成：brief 里点名的每个测试都在这轮跑过且读过输出；本轮最后一次测试通过（`task-done` 写进台账）；每条 `Expected:` 都跟真实输出比对过；每个偏离都有 `Ruling:` 行。
- **收尾**：整支复审一次（"the one fresh context the whole run buys"），把评审意见**按效果重新定级**（"the reviewer's severity labels are advice; the gate is yours"），Critical/Important 一轮修完（每条修复必须先有失败的测试），Minor 只记台账不进修复轮；最后把 `Ruling:` 和 `Deferred minors` 两份清单**穷举**写进收尾消息——"Your final message is the only place the decisions you took on your human partner's behalf ... reach them."

### 5.3 两个执行者的分工

`subagent-driven-development` 与 `executing-plans` 共用同一套工作区/台账/停止规则，所以**可以中途换执行者并接着跑**（原文："same directory, same format — so a plan can change executors mid-flight and the new one resumes from the same ledger"）。差别只在质量闸门的密度：

| | subagent-driven | executing-plans（Native） |
|---|---|---|
| 每 task | 新实现者 + 新 reviewer（spec 合规 + 代码质量两个结论） | 你自己做，无 per-task 复审 |
| 上下文 | 每 task 全新 | 一个（会随压缩衰减） |
| 成本 | 高 | 低（"the cheapest way to run a plan"） |
| 适用 | 需要每步都有闸门；计划长到后面会被压缩掉 | 计划已经写死到「转录 + 测试」的程度 |
| 共同 | 台账、brief、四类停止、最后整支复审一次 | 同 |

`subagent-driven-development` 另外有几条与我们的场景直接相关的规则：

- **开工前一次性把计划冲突问完**（"Pre-Flight Plan Review"）：把发现集中成**一个**问题批量问人，而不是发现一个打断一次。
- **计划自己指定的东西和评审规则打架时，由人裁决**："A finding labeled plan-mandated — or any finding that conflicts with what the plan's text requires — is the human's decision ... present the finding and the plan text, ask which governs."
- **产物走文件不走粘贴**：brief、report、review package 都是文件（`scripts/task-brief` / `review-package`），理由是粘贴的东西会在整个会话里反复重读。
- **禁止预先给评审者定级**："never instruct a reviewer to ignore or not flag a specific issue ... If the prompt you are writing contains 'do not flag,' 'don't treat X as a defect,' 'at most Minor,' or 'the plan chose' — stop: you are pre-judging."

### 5.4 SDD 的逐任务流程（`subagent-driven-development` 原文顺序）

`subagent-driven-development`（下文 SDD）是 Superpowers 推荐的默认执行者，它的循环值得逐步记下来，因为**每一个「文件」都是一次上下文隔离**：

```
Setup:  读计划 → 记下 Global Constraints → 每个 task 建一个 todo
        → Pre-Flight 扫一遍 task 之间的冲突（有冲突：合成一个问题批量问人）
Per task:
  1. scripts/task-brief PLAN N   → 抽出本 task 全文到独立文件，打印路径与 BASE
  2. 派 implementer（新 subagent）
        dispatch 里只放：本 task 在项目里的位置一句话 / brief 路径、
        「先读它，它就是你的需求，确切值照抄」/ brief 不知道的接口与决策 /
        你对 brief 里歧义的裁定 / report 文件路径与报告契约
  3. implementer 可能先提问 → 回答问题后再让它开工（不许催）
  4. implementer 做：TDD → 跑测试 → 提交 → 自审
        报告四种状态之一：DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED
  5. scripts/review-package BASE HEAD → 生成 diff 文件，打印路径
  6. 派 task reviewer：拿 brief + report + review package 三份路径
        必须给两个结论：spec 合规（✅/❌）+ 代码质量（Approved/…）
  7. 有 Critical/Important → 派 fix subagent（带着全部 findings，一次修完）→ 重审
        Minor → 记进台账，留给最后整支复审去分诊
  8. 台账追加一行：Task N: complete (commits <base7>..<head7>, review clean)
After all tasks:
  9. scripts/review-package MERGE_BASE HEAD → 整支复审，
     派在「最强模型」上（不是会话默认模型）
 10. finishing-a-development-branch
```

几条配套规则，都是踩过坑写下来的：

- **BASE 绝不能用 `HEAD~1`**：多提交的 task 会被截断成只剩最后一个 commit（原文 "never `HEAD~1`, which silently drops all but the last commit of a multi-commit task"）。
- **不许把历史粘进 dispatch**："a real session's dispatch hit 42k chars of which 99% was pasted history. A fresh subagent needs its task, the interfaces it touches, and the global constraints. Nothing else."
- **台账优先于记忆**："In real sessions, controllers that lost their place have re-dispatched entire completed task sequences — the single most expensive failure observed." 所以每完成一个 task 先写台账，压缩后从台账 + `git log` 恢复，**台账里标 complete 的绝不再派**。
- **修复波次只派一个**：整支复审的 findings 交给**一个** fix subagent 一次修完，不是一个 finding 一个 fixer（"a real session's final-review fix wave cost more than all its tasks combined"）。
- **模型选择有反直觉的一条**："**Turn count beats token price.** ... the cheapest models routinely take 2-3× the turns on multi-step work — costing more overall." 反过来，当「计划里已经写好了要写的代码」时，实现就是转录 + 测试，那才用最便宜的一档。这条和 §4 的「计划只写决策」是同一枚硬币的两面：**计划越细，实现者可以越便宜；但细到写成代码，计划本身就开始被模型抢着实现。**
- **禁止预判评审结论**（§5.3 已引）：不许写 "do not flag"、"at most Minor"、"the plan chose"。

### 5.5 收尾（`finishing-a-development-branch`）

固定顺序：**先验测试 → 探测环境（普通仓库 / 命名分支 worktree / detached HEAD）→ 给选项 → 执行选项 → 清理**。测试不过就直接停，"Cannot proceed with merge/PR until tests pass." 然后按环境给 4 个（detached HEAD 给 3 个）出口让人选。注意这个 skill 自身是 `disable-model-invocation: false`（模型可触发），但**出口的选择权在人的手里**。

---

## 6. 断点分析：人在哪一步必须点头

按「谁负责把聊出来的东西落成文件」这条线捋，Superpowers 的断点是三个，不是一个：

| # | 断点 | 谁的产品 | 人必须做什么 | 证据 |
|---|---|---|---|---|
| 1 | **设计文档批准** | `brainstorming` 写 `docs/superpowers/specs/…-design.md` 并 commit | 读这份**文件**，明确批准（不是批准「想法」） | `<HARD-GATE>`；"Approval covers what you showed them. A design doc you haven't written isn't approved." |
| 2 | **计划文件批准 + 选执行方式** | `writing-plans` 写 `docs/superpowers/plans/….md` | 读计划，确认抓住了需求，选 subagent-driven / native | "You review the saved plan before anything runs. Approving an idea or a scope no longer counts as approving a plan you haven't seen."（v6.4.1） |
| 3 | **收尾出口选择** | `finishing-a-development-branch` | 从 4 个出口里挑（merge / PR / 保留 / 清理） | `<br>` 先验测试，再给菜单 |

执行期间**没有断点**（新版明确取消 per-task 汇报），只有四类硬停。另有两个「批量问人」的软点：

- **builder check 的第三堆**：只有人能答、且会改变做什么的问题，一次问完（`brainstorming`）。
- **Pre-Flight 的冲突裁决**：计划内部或计划与评审规则打架时，把「发现 + 计划原文」一起摆给人，问「哪个说了算」（`subagent-driven-development`）。

有一条路由规则专门用来防止断点被绕过：设计文档批准之后，「下一个只能是 writing-plans，不许是任何别的技能」；同时 `using-superpowers` 规定进 plan mode 之前必须先 brainstorming。**闸门不是靠自觉，是靠「合法后继只有一个」来保证的。**

还有一个反向细节：**它允许「人自己说不用问」这条逃生通道**，但把代价写清楚了——你一 opt out，闸门就跟着走（"If they opted out of the questions, the skill is done and the gate goes with it"）。这是把「跳过流程」和「放弃保护」绑成一件事，而不是让人以为可以只要前者。

---

## 7. Anthropic 官方侧的说法

官方的态度和 Superpowers 不一样：**它给的是「闸门」和「做法建议」，没有给计划文件的格式规范**。计划模板是社区补的。

### 7.1 Plan mode（官方文档）

文档：`code.claude.com/docs/en/permission-modes#analyze-before-you-edit-with-plan-mode`（旧的 `docs.claude.com/en/docs/claude-code/plan-mode` 已 404，plan mode 现在是 permission mode 的一节）。原文：

> "Plan mode tells Claude to research and propose changes without making them. Claude reads files, runs shell commands to explore, and writes a plan, but does not edit your source. ... edits stay blocked until you approve the plan."

- 进入方式：`Shift+Tab` 或单条消息前缀 `/plan`；CLI 可 `claude --permission-mode plan`；项目默认 `defaultMode: "plan"`。
- **批准菜单是三选一**：`Yes, and use auto mode` / `Yes, manually approve edits` / **`No, keep planning`**（"stay in plan mode and tell Claude what to change"）。批准即退出 plan mode 并切权限模式。
- `Ctrl+G` 可以把计划**拉进编辑器直接改**再放行。
- 计划落在 `~/.claude/plans/`（或 `plansDirectory` 设置指定的目录）——即：**官方确实把计划当文件存，但不规定文件内容格式**。

一句话：官方把 plan mode 做成**权限闸门**（不改源码、批准即切换），不是文档模板。

### 7.2 "Brainstorm with Claude first"（best practices，最接近我们场景的一段）

文档：`code.claude.com/docs/en/best-practices`（原 `anthropic.com/engineering/claude-code-best-practices` 现在 301 到这里），「Brainstorm with Claude first」一节给了**一条可以直接抄的提示词**：

> "I want to add rate limiting to the public API but haven't thought it through yet. **Interview me until you could write the spec, then write it to SPEC.md.**"

官方对它的描述：

> "Claude comes back with multiple-choice questions about the parts you haven't pinned down ... It keeps asking until the answers add up to a spec."
>
> "Once `SPEC.md` exists, **start a fresh session to build from it**, so the build begins with a clean context and a written definition of done. It's also the file you'll point the reviewer at later."

这一段给出了三个可直接借的判断：
1. **面试的终止条件是「你能写出 spec 了」**，不是「问满 N 个问题」。
2. **写 spec 和建 spec 应该换会话**（clean context）。
3. spec 文件后面还要**当评审基准**用（"Review against your spec"）。

同一页还有一份「无人值守以前必须回答的五个问题」，第一条就是："Does it know what done looks like? A goal condition, a spec file, or a failing test it has to turn green."

### 7.3 "Effective context engineering for AI agents"（工程博客）

原文：`anthropic.com/research/effective-context-engineering-for-ai-agents`（旧 `/engineering/...` 路径 404）。和「计划」直接相关的三条：

- **注意力预算**："Context ... must be treated as a finite resource with diminishing marginal returns. ... LLMs have an 'attention budget'"。
- **目标是「最小的高信号 token 集合」**："you should be striving for the minimal set of information that fully outlines your expected behavior"（并特别注明 "minimal does not necessarily mean short"）。
- **三种长任务手段**：compaction（压缩）、**structured note-taking / agentic memory**（"your custom agent maintaining a NOTES.md file ... allows the agent to track progress across complex tasks"）、sub-agent architectures（主 agent 只持高层计划，子 agent 各自干净上下文）。
- 另外一条与「文件当接口」同源：just-in-time 检索——"maintain lightweight identifiers (file paths, stored queries, web links, etc.) and use these references to dynamically load data into context at runtime"。

**这三条正好是 round-loop 的理论依据**：任务文档就是 NOTES.md 那一档；每轮新会话就是 sub-agent / fresh context 那一档；「清单 + 轮次记录」就是 compaction 之后的恢复点。

### 7.4 `doc-coauthoring`（anthropics/skills）

仓库：`github.com/anthropics/skills`，路径 `skills/doc-coauthoring/SKILL.md`（15815 B）。它不管代码计划，管**文档**，但流程结构和 Superpowers 惊人地像，而且是**三阶段**：

1. **Context Gathering**：先问 5 个元问题（文档类型/读者/读后影响/有无模板/其它约束），然后让人「倾倒」全部背景。
2. **Refinement & Structure**：Clarifying Questions → Brainstorming → Curation → Gap Check → Drafting → Iterative Refinement（逐节写、逐节确认）。
3. **Reader Testing**：先预测读者会问的 5–10 个问题，**用没有上下文的 fresh subagent 来问这份文档**，看它答错什么；再跑歧义/错误假设/矛盾检查；有问题就回到第 2 阶段。

> "Test the document with a fresh Claude (no context bleed) to verify it works for readers. This catches blind spots - things that make sense to the authors but might confuse others."

**注意本机这份是被改过的**：本机 `doc-coauthoring/SKILL.md` 里把 "Claude" 全换成了 "Codex"（`Claude` 出现 0 次，`Codex` 出现 25 次左右），上游原文是 25 次 "Claude"、0 次 "Codex"。引用时别把本机版当官方原文。

`doc-coauthoring` 里最值得借的一条是 **Reader Testing 的思路**：不是问「作者你觉得清楚吗」，而是**造一个没有上下文的读者去实测**。这和 `brainstorming` 的 builder check、`writing-plans` 的「没上下文的工程师能不能照做」是同一个手法，在这个生态里出现了三次。

---

## 8. grill-me 与其它盘问式技能

### 8.1 grill-me 出自哪

**不是 Superpowers 的。** 本机 `grill-me` 只有 7 行，正文一句：

```markdown
Run a `/grilling` session.
```

来源可以精确定位：本机 `.skillhub/skills.yml` 记录它的 upstream 是 **`mattpocock/skills`**，路径 `skills/productivity/grill-me`，锁定 `84fdeff`；`grilling` 在 `skills/productivity/grilling`，`grill-with-docs` 在 `skills/engineering/grill-with-docs`。GitHub API 也确认该仓库 `skills/productivity/` 下确有 `grill-me`、`grilling`（2026-11-22 查）。

- 仓库：[mattpocock/skills](https://github.com/mattpocock/skills)（"Skills for Real Engineers. Straight from my .agents directory."，约 33.0 万 star，最后推送 2026-11-19）
- 目录：[skills/productivity/grill-me](https://github.com/mattpocock/skills/tree/main/skills/productivity/grill-me)

### 8.2 `grilling` 怎么工作（本机全文只有 23 行，规则密度极高）

原文核心四条：

1. **把对话建模成一棵「决策树」**："Map this as a **design tree**: every decision branches into the decisions that hang off it."
2. **按「轮」推进，一轮问整个 frontier**："The **frontier** is every decision whose prerequisites are already settled ... Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the user's answers before the next round."
3. **每题固定格式**：

   ```
   ❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

   ➡️ <your recommended answer>
   ```

4. **事实归你查，决策归人定**："Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment ... dispatch a sub-agent to find it ... The _decisions_ are the user's — put each to them and wait."

终止条件与闸门：

> "The session is done when the frontier is empty: every branch of the design tree visited, nothing left silently assumed. **Do not act on it until the user confirms you have reached a shared understanding.**"

和 Superpowers 的 brainstorming 对照，这是**另一条路线**：

| | Superpowers `brainstorming`（v7） | Matt Pocock `grilling` |
|---|---|---|
| 一次问几个 | 一个 | **一整批（当前 frontier 全部）**，每题带编号和建议答案 |
| 问题从哪来 | 只在「答案会改变要做什么」时才问 | 从决策树推：前置条件已定的都可问 |
| 给不给建议答案 | 不给（先让人用自己的话说）；有可命名选项时才给选项+推荐 | **每题都必须给**（➡️） |
| 谁查事实 | 模型（"Do recon"），不许问人 | 模型（必要时派 sub-agent），明确不许问人 |
| 结束标志 | 设计文档被批准 | frontier 空 + 人确认「达成共识」 |
| 产物 | 设计文档文件（提交） | **没有固定产物**——共识本身 |

Matt Pocock 自己在 v1.2.0 的说明里写了这次改动：从「one-question-at-a-time」改成「round-by-round，先画决策树再问」（二手来源：[newreleases 的 v1.2.0 记录](https://newreleases.io/project/github/mattpocock/skills/release/v1.2.0)，我没拿到该版本的 git 提交原文，只看到这份发版说明）。

### 8.3 同一个仓库里更完整的「提问→计划→执行」链

这家的 engineering 目录里有一整套，和我们想做的事几乎一一对应（GitHub API 目录列举，2026-11-22）：

| 技能 | 作用 | 关键规则 |
|---|---|---|
| [`to-spec`](https://github.com/mattpocock/skills/blob/main/skills/engineering/to-spec/SKILL.md) | 把**当前对话**压成 spec 并发到 issue tracker | **"no interview, just synthesis of what you've already discussed"** —— 它故意不再问，因为追问是 `grilling` 的事 |
| [`to-tickets`](https://github.com/mattpocock/skills/blob/main/skills/engineering/to-tickets/SKILL.md) | 把 spec 拆成「tracer bullet」票，每票声明阻塞边 | 每条是**垂直切片**（穿过 schema/API/UI/测试）；"sized to fit in a single fresh context window"；**拆完先 quiz 人**："Does the granularity feel right?" 直到人批准才发布 |
| [`implement-spec`](https://github.com/mattpocock/skills/blob/main/skills/engineering/implement-spec/SKILL.md) | 按票实现 | "The tickets are not a list of steps. They are a **task graph** with blocking relationships ... there is always a **frontier** of tickets which are ready to be grabbed." 每票一个 fresh subagent，各自 worktree |
| [`wayfinder`](https://github.com/mattpocock/skills/blob/main/skills/engineering/wayfinder/SKILL.md) | 大到装不进一个会话的活，先画「决策票地图」 | "**Plan, don't do**"；一次会话只解一张票；有 HITL（必须跟人一起做）和 AFK 两类票；grilling 型票**不许自问自答** |
| [`grill-with-docs`](file:///C:/Users/Maxingyu/.claude/skills/grill-with-docs/SKILL.md) | grilling + domain-modeling，边盘问边产出 ADR 和术语表 | 本机只有一句："Run a `/grilling` session, using the `/domain-modeling` skill." |
| [`domain-modeling`](https://github.com/mattpocock/skills) | 术语/领域模型 | 被 wayfinder、grill-with-docs 引用 |

对我们最有借鉴价值的一点：**它把「追问」「写 spec」「拆票」「执行」拆成四个技能，每个的职责边界写得很硬**，尤其 `to-spec` 那句 "Do NOT interview the user; just synthesize what you already know"——**同一个会话里不许又追问又总结**，避免自己问自己。

### 8.4 其它「盘问式」技能

- **明确能核实的**：`grilling` / `grill-me` / `grill-with-docs`（Matt Pocock，上节）；Superpowers 的 `brainstorming`；Anthropic 官方 best practices 里的那句 "Interview me until you could write the spec"（是提示词，不是技能）。
- **只见到市场页、没核实原始仓库的**（**不要当结论引用**）：`requirements-interview`（jochenyang）、`spec-interview`（cfircoo/claude-code-toolkit、ChoiHyunjin/ai_skills）、`deep-interview`（tornado1014）。这些我只在 skillsmp / skills.rest / skillsauth 这类聚合站看到条目，没打开对应 GitHub 原文，也无法确认其 SKILL.md 是否真存在。若要用，必须先核实。
- **值得单独提的另一个流派**：`planning-with-files` 与 `research-to-spec`——它们不盘问，但产物形态和 round-loop 最像（见 §8.5）。

### 8.5 几个「非官方」技能的确切出处

委托人的直觉是对的：`grill-me` / `grilling` / `planning-with-files` / `research-to-spec` **都不是 Superpowers 的**。四个的确切归属如下（依据本机 `.skillhub/skills.yml` 的 upstream 字段 + GitHub API 核对）：

| 技能 | 归属 | 判定证据 |
|---|---|---|
| `grill-me`、`grilling`、`grill-with-docs` | **mattpocock/skills** | upstream `skills/productivity/grill-me`、`skills/productivity/grilling`、`skills/engineering/grill-with-docs`，锁 `84fdeff`；仓库目录列举确认存在；本机 `REGISTRY.md` 写 "installed from `mattpocock/skills`" |
| `planning-with-files` | **OthmanAdi/planning-with-files** | upstream `skills/planning-with-files`，锁 `e8f505a`；本机 SKILL.md frontmatter `metadata.version: "3.10.0"`；`REGISTRY.md` 同 |
| `research-to-spec` | **本机私有**（category: personal，**无 upstream**） | `skills.yml` 该条目只有 `category: personal` / `managed_by: skills-hub`、**没有 upstream 段**；`REGISTRY.md` 也把它归在 "shared custom skills" 里，说明写的是「讨论后定向调研，产出指导性实现说明（非详细设计）」 |
| `doc-coauthoring` | **anthropics/skills**（本机被改写成 Codex 版） | 上游 `skills/doc-coauthoring/SKILL.md`；本机把 "Claude" 全替换成 "Codex" |

**`planning-with-files` 怎么工作**（它和 round-loop 最像，是最值得对读的一个）：

- 三个文件，职责切开：`task_plan.md`（阶段、进度、决策）/ `findings.md`（调研发现）/ `progress.md`（会话日志、测试结果）。核心比喻是 "Context Window = RAM, Filesystem = Disk"。
- `task_plan.md` 的模板字段：`## Goal`（一句话）→ **`## Next Step`（"The single next action... Sits right after the goal, so every hook injection carries the immediate action"）** → `## Current Phase` → `## Phases`（每阶段若干 `- [ ]` 项 + `- **Status:** pending|in_progress|complete`）→ `## Key Questions` → `## Decisions Made`（表格）→ `## Errors Encountered`（`Error | Attempt | Resolution`）。
- **钩子强制**：`UserPromptSubmit` 和 `PreToolUse` 每个回合把当前计划**重新注入**（防上下文腐化），`PostToolUse` 提醒更新 `progress.md`，`Stop` 跑 `check-complete` 当完成闸门，`PreCompact` 再注入一次。
- 七条硬规则里，两条对我们特别有用：**2-Action Rule**（"After every 2 view/browser/search operations, IMMEDIATELY save key findings to text files"）和 **Never Repeat Failures**（"if action_failed: next_action != same_action"，配合错误表）。
- 和 round-loop 的差别：它是**同一个会话里反复重注入**，round-loop 是**每轮新开一个会话**。所以它靠钩子保命，我们靠文档 + 开场句保命；它的 `## Next Step` 字段我们是缺的（我们的状态块只有 state/round/baseline，没有「下一步动作」这一行）。

**`research-to-spec` 怎么工作**（本机私有，但规则写得比很多公开技能更硬，正好是「先提问再产出」的另一条路线）：

- 它的定位是「把讨论过的想法变成一份能指导实现的说明」，出口**只有一份文档**。硬门禁：*"调研期间不实现、不建分支、不改产品代码，也不写『先搭个骨架给你看看』。"*
- **明确反对再访谈一遍**：*"不要重新访谈用户，他要的东西已经说过了。只有『目标』这一行有歧义时才问一个问题；其余有歧义的地方标 `[假设]`，交付时一并说明。"*——和 `to-spec` 的 "Do NOT interview the user" 是同一个判断：**追问和收敛必须分成两个动作，不能合在一个会话里反复来**。
- 它先做一张 3–5 行的「需求卡」（`目标 / 硬约束 / 不可妥协 / 可放弃`），之后所有调研结论都拿卡去对——"对不上的不写"。
- **调研够了的判据是三条**：能讲清完整步骤、找到至少一个真实坑、能写出验收方式。"只有概念介绍说明还没查够。"
- 产出 `docs/specs/YYYY-MM-DD-<slug>.md`，五段：目标与约束 / 方案方向 / 核心机制 / 已知的坑 / 怎么算做对了；交完只报三件事（篇幅、取舍、确定性）然后停手。
- 它允许结论是 **"别这么做"**："如果调研发现用户的前提有问题——这条路已被淘汰、有更简单的现成方案、或者根本不该自己写——直接说，附上证据。"

这两个技能对我们的价值不在「提问」，而在**「产出文档时怎么控制篇幅与确定性」**：`planning-with-files` 给了「下一步 + 状态 + 错误表」的字段，`research-to-spec` 给了「正文 600–1500 字、超 1200 字要报『砍掉什么、代价是什么』」的篇幅纪律。

---

## 9. 活跃度与可信度（2026-11-22 查看）

### 9.1 `obra/superpowers`

| 指标 | 值 |
|---|---|
| star | **323,942** |
| fork | 28,733 |
| watcher | 1,178 |
| open issues | 361 |
| 创建时间 | 2025-10-09 |
| 最近一次 push | 2026-11-03T23:24:58Z |
| 最新提交 | `22f0b46` 2026-11-03 22:17 "Release v7.0.2: brainstorming tuning, harness bootstrap fixes, SDD helper fixes (#2657)" |
| 最新发布 | **v7.0.2（2026-11-03）**；v7.0.1（2026-10-21）；v7.0.0（2026-10-09）；v6.4.2（2026-09-25）；v6.4.1（2026-09-18） |
| 许可 | MIT |
| 技能数 | 15 |
| 插件清单版本 | `.claude-plugin/plugin.json` 写着 `"version": "7.0.2"`（与最新 release 一致，2026-11-22 核） |

活跃度判断：**近两个月三次发版、几乎每周有改动、issue 响应写成「请贴 transcript」**（v7.0.2 的 brainstorming 条目专门请人贴「你问了什么、它答了什么」）。它是活的，而且改动方向是拿对照实验说话的。

### 9.2 本机装的版本

- 位置：`C:\Users\Maxingyu\.agents\skills\`（解析到 `C:\Users\Maxingyu\.claude\skills\`）。
- 按 `.skillhub/skills.yml`，superpowers 一系 14 个技能锁在 `obra/superpowers` 的 **`b62616f`**，notes 写 "local copy matches upstream after reinstall"。
- 实测字节数表明它**不是任何一个 release tag 的精确快照**：`brainstorming` 10626 B（v6.2.0 = 10047、v6.3.0 = 15456、v7.0.2 = 15190）；`writing-plans` 7298 B（v6.3.0 = 7053、v6.4.1 = 9092、v7.0.2 = 10335）。
- **能确定的是**：它属于 **v6.4.2 之前**（仍带 "No Placeholders"、要求每个 step 写完整代码、`executing-plans` 还是 71 行的薄版、`brainstorming` 还是 9 项 checklist 版），且缺 `diagnosing-superpowers`（v6.4.1 新增）。
- 结论：**本机装的和现在上游差两个大版本**（v6.4.2 换轴 + v7.0.0 重写 brainstorming）。要看当前行为，必须读 main 而不是读本机。

### 9.3 可信度提示

- README **没跟上 v6.4.2**：它还在说计划是给 "an enthusiastic junior engineer with poor taste, no judgement, no project context, and an aversion to testing" 看的，而 SKILL.md 已经改成 "an engineer who has not seen this codebase"。**引用这句话时要注意它已过时**。
- 不少数字来自项目自测（9/9 probe、blind-graded 对话），不是第三方评测。当「项目自己的说法」引用，别当独立结论。
- 本报告用到的上游原文都来自 `main` 分支固定时点，链接会随仓库前进而变；如需复现，请按 commit `22f0b46` 取。

---

## 10. 对我们的可借鉴点

前提：round-loop 的形态是「一份 Markdown 任务文档 + 每轮新会话 + 写回文档」。所以下面每条都写成**可以直接落进 Skill 的规则句**，而不是感想。

1. **闸门关在文件上，不关在对话上。**
   可抄的规则句：*「批准的对象是文件：必须把 `docs/…` 下的路径与本次改动后的 baseline 一起回显；人没有看到文件内容，就不算批准；口头说『行』只对已经展示过的内容生效。」*
   依据：`brainstorming` v7 的 Red flags（"Approval covers what you showed them. A design doc you haven't written isn't approved."）+ v6.4.1 的「批准想法不等于批准计划」。
   **落到 round-loop**：`adopt` 之后必须回显任务文档路径 + 状态块（state/round/baseline），并且「本轮改了哪些行」要能 diff 出来；否则 `round_loop start` 应该拒绝。

2. **提问要有准入判据，不是「多问几个」。**
   可抄的规则句：*「只有当答案会改变『要做什么』、且请求与仓库都没答时，才问；一次只问一个；先问『为什么做』（开放式、不给选项）；有可命名选项时，给 2–3 个并标注推荐项和理由；流程性决定（文件放哪、要不要再查、怎么写下来）自己定完告知，不问。」*
   依据：`brainstorming` v7 + v7.0.2 的对照数字（废话问题 41→23，为什么做 33/33）。
   **落到 round-loop**：Skill 里要写一张「不许问」的清单（能从仓库读到的、能自己定的），否则模型会拿 20 个问题把用户劝退。

3. **粗细两档的判据是「下一步知不知道」，不是「活大不大」。**
   可抄的规则句：*「细计划：每个 task 的下一步是唯一的（签名 + 断言 + 命令 + 期望输出都已钉死）。粗计划：下一步需要现设计，则每轮开头先补一小段设计再动手，并把补出来的决策写回文档。计划里只要出现『TBD / 处理边界情况 / 类似前面』这类不决定任何事的行，就判定为『假细』，退回重写。」*
   依据：`writing-plans` mới 的 "unambiguous, not complete" + "A plan longer than the code it describes has written the code instead"。
   **落到 round-loop**：`## 清单` 的每一项应是「一个可检查结果」，不是「一段时间」；这一条正好是 v6.4.2 把 "2-5 minutes" 改掉的同一个判断。

4. **计划里只写「实现者无法独自决定的事」。**
   可抄的规则句：*「任务文档不贴大段实现代码；要写的是：改哪个文件、函数签名、要满足的断言、spec 里钉死的值、跑什么命令、什么输出算过。函数体只在算法无法由签名和测试唯一确定时才给。」*
   依据：v6.4.2 整节 "What a Step Contains" + 自测数据（时间 1/4、token 1/3、9/9 通过）。
   **落到 round-loop**：这直接解决「细计划会不会把 round-loop 的文档撑爆」——**细不等于长**，细等于决策密度高。

5. **加一节「已知的未知 / Review Focus」，限量 5 条，每条必须挂一个测试。**
   可抄的规则句：*「在文档里列最多 5 条『需求暗示、但清单里没有任何一项去验证』的输入或失败模式，每条指定由哪一轮、哪个测试来钉住；空着要说明是『查过没有』，不是『忘了查』。」*
   依据：v6.4.1 新增 Review Focus 的动机原文——"every implementer shipped the same crash on an input the spec implied but never named"。
   **落到 round-loop**：正好补上 `## 目标` 与 `## 清单` 之间的缝：目标里说了但清单没管的东西，就是漏项。

6. **每轮写一行机器可读的台账，别只写散文。**
   可抄的规则句：*「`## 轮次记录` 的每一轮固定一行：`Round N: <做了什么> (commit a..b, tests: <命令> → <结果>)`；本轮所有自主决定写成 `Ruling: <决定了什么> — <为什么> — <错了的代价>`；没做的次要问题写 `deferred: …`。收尾时把 Ruling 和 deferred 两份清单穷举贴出来。」*
   依据：`executing-plans` 的台账格式与 "Deviating from the plan without a ledgered ruling is a decision made in secret"。
   **落到 round-loop**：这是「跨轮次 + 跨压缩」唯一的记忆；`## 轮次记录` 已经在了，缺的是**固定字段**。否则 `round_loop status` 只能看清单勾了几项，看不到「这一轮做过哪些判断」。

7. **不要每轮都停下来汇报；改成白名单式硬停。**
   可抄的规则句：*「连续执行，不在轮次之间问『要继续吗』。只有四件事停：不可逆操作、安全敏感操作、本工作区之外的副作用（merge/push/publish）、以及文档烂到每条路都是猜。」*
   依据：v6.4.1 "no longer stops every few tasks to check in" + `executing-plans` 的四类停止。
   **落到 round-loop**：这正好是 round-loop 的天然优势（每轮本来就是一次独立对话），但需要明确「什么情况下这一轮必须停下来问人」，否则要么乱停要么硬闯。

8. **交接时给两个执行方式 + 按这份文档推荐一个，不要只给一个默认。**
   依据：`writing-plans` v6.4.1 的 handoff 改版（"says what each costs, and recommends one for this plan with a reason drawn from the plan"）。
   **落到 round-loop**：`round_loop start` 前可以让人选「每轮一个人看（慢、稳）」还是「一路推到 blocked（快、省）」，推荐理由必须引用任务文档本身的特征（清单项之间的依赖数、项数、做错的代价）。

9. **（可选）用「没上下文的读者」做一次实测。**
   依据：`doc-coauthoring` 的 Reader Testing（"Test the document with a fresh Claude (no context bleed)"）、`brainstorming` 的 builder check、`writing-plans` 的「没上下文的工程师」。
   **落到 round-loop**：低成本的版本是——任务文档写完后，让一个新会话**只看文档**回答「下一轮你打算做什么、怎么算做完」；答不出来就说明文档不够。

---

## 引用

**Superpowers（原文）**

1. 仓库与统计：https://github.com/obra/superpowers ；GitHub API `repos/obra/superpowers`（2026-11-22）
2. `brainstorming`（main）：https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md ；raw：https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md
3. `writing-plans`（main）：https://github.com/obra/superpowers/blob/main/skills/writing-plans/SKILL.md ；raw：https://raw.githubusercontent.com/obra/superpowers/main/skills/writing-plans/SKILL.md
4. `executing-plans`（main）：https://github.com/obra/superpowers/blob/main/skills/executing-plans/SKILL.md
5. `subagent-driven-development`（main）：https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/SKILL.md
6. `verification-before-completion`（main）：https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md
7. `using-superpowers`（main）：https://github.com/obra/superpowers/blob/main/skills/using-superpowers/SKILL.md
8. `finishing-a-development-branch`（main）：https://github.com/obra/superpowers/blob/main/skills/finishing-a-development-branch/SKILL.md
9. `requesting-code-review`（main）：https://github.com/obra/superpowers/blob/main/skills/requesting-code-review/SKILL.md
10. 发版记录（含 v6.4.1 / v6.4.2 / v7.0.0 / v7.0.1 / v7.0.2 全部条目）：https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md
11. README（"How it works"，注意已落后于 SKILL.md）：https://github.com/obra/superpowers#how-it-works
12. 版本对照用 raw（按 tag 取）：`https://raw.githubusercontent.com/obra/superpowers/v6.4.2/skills/writing-plans/SKILL.md`、`.../v7.0.2/skills/brainstorming/SKILL.md`
13. Bootstrap 三件套：https://github.com/obra/superpowers/blob/main/hooks/hooks.json 、https://github.com/obra/superpowers/blob/main/hooks/session-start 、https://github.com/obra/superpowers/blob/main/.claude-plugin/plugin.json

**本机原文（旧版快照）**

14. `C:\Users\Maxingyu\.claude\skills\brainstorming\SKILL.md`、`writing-plans\SKILL.md`、`executing-plans\SKILL.md`、`verification-before-completion\SKILL.md`、`subagent-driven-development\SKILL.md`、`finishing-a-development-branch\SKILL.md`、`requesting-code-review\SKILL.md`、`using-superpowers\SKILL.md`
15. 来源与版本记录：`C:\Users\Maxingyu\.claude\skills\.skillhub\skills.yml`（superpowers→`obra/superpowers`@`b62616f`；grill→`mattpocock/skills`@`84fdeff`；planning-with-files→`OthmanAdi/planning-with-files`@`e8f505a`；`research-to-spec` 为 personal 无 upstream）；同类信息另见同目录 `REGISTRY.md`

**Anthropic 官方**

16. Plan mode（permission modes 一节）：https://code.claude.com/docs/en/permission-modes.md#analyze-before-you-edit-with-plan-mode
17. 术语表 Plan mode：https://code.claude.com/docs/en/glossary.md
18. Best practices（"Brainstorm with Claude first"，含 `SPEC.md` 提示词）：https://code.claude.com/docs/en/best-practices.md
19. Effective context engineering for AI agents：https://www.anthropic.com/research/effective-context-engineering-for-ai-agents （原 `/engineering/...` 路径已 404）
20. `doc-coauthoring`（上游原文，15815 B）：https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md ；本机改过（Claude→Codex）：`C:\Users\Maxingyu\.claude\skills\doc-coauthoring\SKILL.md`
21. anthropics/skills 仓库：https://github.com/anthropics/skills

**Grill / 盘问 / 文件式计划**

22. mattpocock/skills：https://github.com/mattpocock/skills
23. `grill-me`：https://github.com/mattpocock/skills/tree/main/skills/productivity/grill-me
24. `grilling`：https://github.com/mattpocock/skills/blob/main/skills/productivity/grilling/SKILL.md
25. `to-spec` / `to-tickets` / `implement-spec` / `wayfinder`：https://github.com/mattpocock/skills/tree/main/skills/engineering
26. grill 系列 v1.2.0 改版说明（二手，仅发版记录页）：https://newreleases.io/project/github/mattpocock/skills/release/v1.2.0
27. planning-with-files：https://github.com/OthmanAdi/planning-with-files ；本机 `task_plan.md` 模板：`C:\Users\Maxingyu\.claude\skills\planning-with-files\templates\task_plan.md`
