# AI 编程里的「先聊计划再动手」：主流做法调研

> 调研日期：2026-11-22（Asia/Shanghai）
> 调研对象：Superpowers、OpenSpec、GitHub spec-kit、AWS Kiro、BMAD、Agent OS、cc-sdd、Cursor plan mode、grilling / grill-me、planning-with-files，以及相关论文与实践者复盘。
> 证据口径：优先读**原文**（本机安装的 skill、上游 `raw.githubusercontent.com`、官方文档、`openspec instructions` 的真实输出、GitHub API）。凡只看到二手描述或摘要的，文中直接标注。
> 这份是**摘要报告**。四份带全部原文引用的深挖在 `docs/research/parts/` 下，需要抠细节时去看那四份。

---

## 0. 一页纸

1. **这些 Skill 没有各自发明什么，全是同一条四段流水线**：探明 → 定稿 → 排期 → 执行收尾。各家差别只有两个：**断点在哪、颗粒度多细**。

2. **2026 年的前沿做法已经不是「先问你 20 个问题」了。** Superpowers 在 v7.0.2 里用盲评对照实验证明：**废话问题**从 41 个砍到 23 个，效果反而更好（「为什么做」的挖出率从 28/33 升到 33/33）。新规则是：**只问「不回答就会做错」的问题，其余自己拍板，并且说出来。**

3. **「计划」的定义在 2026 年 9 月被推翻了一次。** Superpowers v6.4.2 把 `writing-plans` 从「把代码写进计划」改成「只记录决策」。原因是：新模型（点名 Opus 5.5）写着写着就把整个项目实现了。改完之后，写计划的时间变成 1/4，token 变成 1/3，执行效果没降。

4. **颗粒度不是「粗 vs 细」两档，是三档**：目标级（一条 = 一个能力）、任务级（一条 = 一个有独立验收的交付物）、步骤级（一条 = 一个动作）。**该按「验收边界」定，不该按「工作量」定。**

5. **我们的格式有一个别家没有的性质：清单只能变长、不能偷偷变短。** 所以「粗计划边做边补」在我们这儿是天然的，不需要额外机制。这是这次调研里对我们最有利的一条结论。

6. **但「每轮都绿 = 整体对」这个假设是错的**，而且被人当面怼过。每轮过 gate 只能证明「这一片符合自己那片规格」，证明不了整体。所以终验命令必须从「原始目标的外部可观察行为」出发，不能是各轮检查的复读。

7. **「假完成」的第一入口不是代码，是清单本身。** Claude Code 的 issue 里有一整类报告：模型把「我读过了」「我做完了」勾进 todo，其实没打开过。这正好是 round-loop 的设计前提，方向是对的。

---

## 1. 全景：其实是同一条四段流水线

把这几家都拆开看，会发现它们在干同一件事的四种切法：

| 段 | 干什么 | 这一段的常见名字 |
|---|---|---|
| ① 探明 | 读代码、读文档、问人，把「想要什么」和「为什么」搞清楚 | `brainstorming` / `explore` / `/clarify` / `grilling` / `grill-me` |
| ② 定稿 | 把已经拍板的决定写成一份能独立阅读的文档 | design doc / proposal / spec / requirements |
| ③ 排期 | 切成可执行的单元，排好顺序，标好每块的验收 | plan / `tasks.md` / stories |
| ④ 执行与收尾 | 一块一块做，做完标记，最后归档 | `apply` / `implement` / `executing-plans` / `archive` |

**各家真正的差别只有两个：断点在哪，颗粒度多细。**

- **Superpowers**：②③拆成两个 skill、两个文件（`specs/*-design.md` → `plans/*.md`），中间有一道人对设计稿的批准；④又拆成「每个 task 一个新 subagent + 一个新 reviewer」和「一个会话从头做到尾」两种。→ **断点最多，人最累，但每一步都能拦。**
- **OpenSpec**：②③**合并**成一个 change 目录（proposal + design + specs + tasks 一起长出来），①是自由对话且明确「只思考不实现」，④拆成 apply 和 archive。→ **断点少一个，用「一个 change 目录」当唯一真相。**
- **spec-kit**：①里专门插了一个 `/clarify` 命令，把「问问题」做成独立一步，答案回写进 spec。
- **Kiro**：把②的写法规定死（EARS 句式 `WHEN … THE SYSTEM SHALL …`），用句式消灭歧义。
- **BMAD**：把人拆成角色（analyst / PM / architect / dev），②③由不同「人」交接。
- **grilling / grill-me**：只有①，但把①做到极致——一轮问一整个「决策前沿」，每题自带推荐答案。

这个拆法有个直接用处：**round-loop 已经是第④段，而且比别家的第④段更硬**（它不信模型自述，只信清单哈希和终验命令）。所以给 round-loop 配的 Skill，真正要补的是 ①、②③，以及一个别家没有的**转接头**：把「聊出来的计划」翻译成 round-loop 认的文档。

一句话：我们不是要再造一个 Superpowers，是要补上它的前半段，接到我们后半段上。

---

## 2. Superpowers：这条链现在的事实标准

**先说版本，不说版本会抄错。** `obra/superpowers` 现在是 **v7.0.2（2026-11-03）**，三个月内改了三次大的：

| 版本 | 干了什么 |
|---|---|
| v6.4.2（09-25） | `writing-plans` 换轴：从「把代码写进计划」改成「只记录决策」 |
| v7.0.0（10-09） | `brainstorming` 从零重写 |
| v7.0.1 / v7.0.2 | 连着两次调「问问题的数量与形状」 |

⚠️ **你机器上装的是 v6.4.2 之前的老版**（`brainstorming` 10626 字节 vs 新版 15190；`writing-plans` 7298 vs 10335）。老版还带着「每个 step 写完整代码」「No Placeholders」那一套。要看现在的行为，必须读 main，不能读本机。

### 2.1 brainstorming：从「九步清单」变成「只问关键的一个」

老版是 9 项 checklist + 硬闸门 + 流程图，规定「一次问一个」「提 2-3 个方案」「按小节逐个确认」。

v7 把它整个推翻重写，现在的核心不是流程，而是**判断力**：

> Ask a question only when the answer would change what gets built and neither the request nor the project answers it.
> Otherwise, state your call and your reason as a proposal they can correct, and move the work forward.

配套六条（原文都在 `brainstorming/SKILL.md`）：

1. **先看再问**：项目里查得到的不许问人。
2. **先问「为什么」**，开放式，不给例子。「他们自己的词里有你的选项给不了的东西。」
3. **只问会改变结果的问题**，其余自己拍板并说出来。
4. **能列出选项时，给 2-3 个具体方案 + 取舍 + 你的推荐**，别干巴巴问「你要哪个」。
5. **回放**：理解了一块就用 200-300 字复述一遍，再问下一块。并且——**「只把他说的写成他的；你补的要标成你的提议」**。
6. **不问流程问题**：写不写文档、文件放哪、要不要再查一下，这些自己定。

它还留了一张 Red Flags 表，最好的一条是：

> 「我填一些合理的默认值」→ 好，但要说出来。**人没听见的默认值，等于人没法拒绝的默认值。**

以及一条很狠的闸门：**没批准之前什么都不能建**，连脚手架和装依赖都不行。而且「他说『行』只对已经展示过的东西生效——你没写出来的设计文档不算批准」。

### 2.2 writing-plans：这条链最重要的一次转向

老版要求：每个 step 2-5 分钟、每步写**完整代码**、有「No Placeholders」一节。

新版把整节换掉，理由写在发版记录里，非常直白：

> Some frontier models, including Opus 5.5, could get overzealous during plan writing and would sometimes try to implement the entire project while designing the plan.
> When we reproduced the original report, the scratch builds went away, and plans took **a quarter of the time and about a third of the tokens**.

翻译：**计划写得越像代码，新模型越会当场把代码写了**，于是「先计划、再批准」这道闸门直接失效。

新定义一句话：

> A plan is the set of decisions the implementer cannot make alone. **A plan longer than the code it describes has written the code instead.**

于是「细」的含义变了：不是「代码抄得全」，而是**决策记得全**——准确的签名、测试断言、spec 里的具体值。函数体只在「签名和测试都定不了这个算法」时才给。

新版还加了两个东西：

- **`## Global Constraints`**：项目级约束一行一条，值从 spec 原样抄。
- **`## Review Focus`**：spec 暗示、但没有任何 task 的测试覆盖的 5 类输入或失败模式。这一节是「spec 是愿景，不是全部」的补丁。
- **比例检查**：计划比 spec 长好几倍，说明它不是计划，是程序的誊本。

### 2.3 三个断点，一个都不在对话里

| # | 断点 | 人必须做什么 |
|---|---|---|
| 1 | 设计文档批准 | 读**文件**，明确批准（不是批准「想法」） |
| 2 | 计划文件批准 + 选执行方式 | 读计划，确认抓住需求，选 subagent-driven / native |
| 3 | 收尾出口 | 从 merge / PR / 保留 / 清理里挑 |

关键机制：**闸门不靠自觉，靠「合法后继只有一个」**——设计稿批准之后，下一个只能是 `writing-plans`，不许是任何别的技能。

还有一个反面细节值得学：它允许「人说不用问了」的逃生通道，但把代价写清了——**你一 opt out，闸门就跟着走了**。它把「跳过流程」和「放弃保护」绑成一件事，而不是让人以为可以只要前者。

### 2.4 一个很能说明问题的实验

v7.0.2 的发版记录里，他们用盲评对话做了对照：

| 指标 | v6.4.2 | v7.0.1 | v7.0.2 |
|---|---|---|---|
| 废话问题 | 34 | 41 | **23** |
| 「为什么」在任何方案之前问出来 | 19/33 | 28/33 | **33/33** |
| 批准前先动手 | 0 | 4 次 | **0** |

注意 v7.0.1 那一列：**问题变多、废话变多、还出现了「没批准就动手」**。这说明「多问」和「守规矩」不是一回事，改错了方向反而更糟。

> 这是项目自己的测试，不是第三方评测。但它是目前能看到的最接近「A/B 测了一个 prompt」的公开证据。

---

## 3. Spec 驱动阵营：先谈成合同，再拆成清单

这一派的共同做法，一句话：

> 先谈成一份**可勾选、可验证的行为合同**，再把它拆成**带编号的勾选清单**，最后逐条实现、边做边勾；
> 实现期间禁止顺手扩范围——发现计划不够用，要**停下来改计划**。

而且这一派几乎都把「追问」做成了独立的一步，不是让主流程顺手问两句：

| 阵营 | 追问在哪一步 | 是不是独立一步 |
|---|---|---|
| OpenSpec | `explore`（对话态，无产物） | 是，而且明确「这不是工作流」 |
| spec-kit | `/clarify` 命令（在 `/specify` 之后、`/plan` 之前） | 是，有独立命令 |
| Kiro | Quick Spec 前置集中问 + Analyze Requirements 事后追问 | 是，两处 |
| BMAD | 在写 story 时逐条确认 | 是，但嵌在共创里 |
| grilling | 本身就是追问器 | 是，而且是唯一的内容 |

### 3.1 OpenSpec：两个点头，四件套，一套勾选语义

本机装的是 `@fission-ai/openspec` **1.13.2**，上游最新是 **v2.1.1（2026-11-19）**，落后一个大版本。下面引的是本机 1.13.2 的真实输出（我直接跑 `openspec instructions <artifact> --json` 拿的，不是网上抄的）。

**`explore` 的定性很意外：**

> **This is a stance, not a workflow.** There are no fixed steps, no required sequence, no mandatory outputs.
> **Silence is not acceptance.** / Answering design or clarifying questions is never consent to write.

也就是说，**聊的阶段默认不产出文件**，产物就是对话本身。要落成 change，得人明确说。

**两个点头**：第一次写文件之前单独问一次 yes/no；proposal 出来之后，再一次才进 apply。

**四件套**（`proposal.md` / `design.md` / `specs/<cap>/spec.md` / `tasks.md`）里，对我们最有用的三条硬规则：

1. **`tasks`**：*"Tasks should be small enough to complete in one session"*；**每条必须写清怎么验证**——"a test, command, observable behavior, or delivered artifact"，写在那条勾选框的同一行里。
2. **`tasks`**：**禁止**把测试和文档堆到最后一个组。理由很具体：晚组一跑早组的东西，失败会沿中间所有组回灌，导致返工。
3. **`design` 的 Open Questions**：*"Unknowns that can safely be answered later without changing the specs, the approach, or the task breakdown."* 而且补了一句最关键的——
   > Open questions are for genuinely deferrable unknowns, **not decisions you skipped**.
   > If a question would change the specs, the chosen approach, or the task breakdown, **resolve it now — ask the user instead of guessing.**

**勾选语义写死**（这是全篇最值得逐字抄的防假完成规则）：只认 `x` / `X`，空格无所谓；`- [ ]`、`- []`、`- [~]`、`- [-]` **一律当未完成**，"Never read an unfamiliar marker as complete"。

### 3.2 spec-kit：给「问几个问题」定了硬上限

`github/spec-kit`（15 万 star）的命令链是 `/constitution` → `/specify` → **`/clarify`** → `/plan` → `/tasks` → `/implement` → `/analyze`。

`/clarify` 的原文规则，是这次调研里最像「说明书」的一段：

> - **Maximum of 5 total questions across the whole session.**
> - Each question must be answerable with **EITHER** a short multiple-choice selection (**2–5** distinct, mutually exclusive options), **OR** a one-word / short-phrase answer（明确要求 "Answer in <=5 words"）。
> - Only include questions whose answers **materially impact** architecture, data modeling, task decomposition, test design, UX behavior, operational readiness, or compliance.
> - If more than 5 categories remain unresolved, select the top 5 by **(Impact × Uncertainty)** heuristic.
> - **Present EXACTLY ONE question at a time.**

还有几条很少见的细节：

- 每题必须先给 `**Recommended:** Option X - 理由`，再加一句「Why it matters」。
- **禁止拿标签或需求编号当问句**：原文点名 `Acceptance device/runtime matrix (FR-023)` 是 INVALID —— 那不是问题，是标题。
- 答完立刻写回 spec：`## Clarifications` → `### Session YYYY-MM-DD` → `- Q: … → A: …`，**每写一次存一次盘**，并替换掉被推翻的旧句子。
- 收尾交一张覆盖表：Resolved / Deferred / Clear / Outstanding。配额用完但还有高影响项，**显式列进 Deferred 并说理由**，不许装作没有。

`/tasks` 也有硬格式：`- [ ] T001 [P] [US1] 描述 in 精确路径`。`[P]` 只在能并行时加，`[US1]` 标属于哪个用户故事。颗粒度那句话很硬：

> The tasks.md should be **immediately executable** — each task must be specific enough that **an LLM can complete it without context beyond the feature's design documents**.

### 3.3 Kiro：用句式消灭歧义

AWS 的 Kiro 把需求写成 EARS 句式：

```
WHEN a user submits a form with invalid data
THE SYSTEM SHALL display validation errors next to the relevant fields
```

四个理由正好是四个词：**Clarity / Testability / Traceability / Completeness**。

流程是**三阶段带闸门**（Requirements → Design → Tasks），而且有两条互斥路线：**Requirements-First**（先行为后设计）和 **Design-First**（先架构后反推需求），**开跑之后不许换**。

它有一处特别值得抄：**「问」不一定是开工前的一次性动作**。
「Analyze Requirements」是在你写完需求之后、进设计之前，专门跑一遍，抓五类问题（逻辑矛盾、歧义、约束冲突、未言明的假设、漏掉的边界情况），然后**把问题流式送进聊天**，每题带三样：涉及哪几条需求、人话解释、**可以直接选的修法**。

### 3.4 BMAD：故事级，不是清单级

BMAD（v6.12.4）保留了角色化：analyst（Mary）/ PM / architect / dev / UX。story 的格式是 `As a … I want … So that …` + `Given/When/Then` 验收条件。

两条硬规则：**「一个 dev agent 能做完」**；**story 不得依赖同一个 epic 里的后续 story**。

注意它**不用勾选清单**，进度靠 frontmatter 的 `stepsCompleted`。这跟我们的格式不兼容，但它的「单 agent 能做完」这条判据，和我们说的「一轮 = 一个交付物」是同一个直觉。

### 3.5 一句话读这张谱系

**追问做得最狠的（grilling）不产物；产物做得最硬的（OpenSpec）追问最轻。**

这是个取舍，不是能力差异。round-loop 要的是**两者都要**，所以最接近的组合是：
**`grilling` 的提问法 + OpenSpec 的 `tasks.md` 与勾选语义。**

---

## 4. 论文怎么说：计划、约束、验证

这一节用 `paper-grounded` 的口径做：每条结论标证据强度，**只看到摘要的会说只看到摘要**。
一句话预告：**论文对「写计划」这件事的支持，比对「写细计划」的支持强得多。**

### 4.1 「先计划再执行」有用，但别高估模型的计划能力

- **有用**：Plan-and-Solve、Least-to-Most、ReAct、Self-Discover、Tree of Thoughts 各自都报出了增益（我读的是摘要，不是全文）。
- **但模型的「计划能力」本身很弱**：PlanBench（arXiv:2305.15771，全文）实测，GPT-4 **自主生成可执行计划的成功率平均约 12%**；把 Blocksworld 里的名字换成无意义符号，成绩从 210/600 掉到 **0/600**；而且 CoT 几乎不起作用。

这两条不矛盾，合起来的意思是：

> **计划文档的价值，来自「它是一个能被外部检查的中间产物」，不来自「模型想清楚了」。**

这正好解释了为什么 round-loop 那种「文档 + 机械判定」比「让模型自己规划」靠谱：它把价值放在**可检查**上，而不是放在**想得对**上。

### 4.2 拆多细：没有最优值，只有「按需拆」

- ADaPT（arXiv:2311.05772，摘要）支持**按需分解**：先给粗步骤，执行不下去再拆，比重规划更省、更准。
- PlanBench 附录 A.2（全文）给了一个反直觉的结论：**「拆细了就更简单」对 LLM 不成立**——规划复杂度那套假设在模型身上不适用。
- 没有找到任何论文给出「计划长度最优值」。唯一沾边的边界是下面的「单轮硬约束 ≈3 条」。

→ 对我们的含义：**默认粗，卡住再拆**，这比「一开始就拆到步骤级」更符合证据。

### 4.3 约束怎么写才被遵守（这条最实用）

| 结论 | 强度 | 依据 |
|---|---|---|
| **一条消息里的硬约束 ≈ 3 条封顶**，超了遵守率断崖 | 中 | FollowBench（arXiv:2310.20410，全文）：GPT-4/3.5 的 CSL 约 3 条，开源模型约 2 条 |
| **否定式约束会反噬**：点名禁词反而激活它 | 中（机制强、范围窄） | 《Semantic Gravity Wells》（2026 预印本，全文）：87.5% 的违规是「点名了禁词」，只有 12.5% 是被覆盖；失败时抑制只有 5.2pp，成功时 22.8pp。**限制：只在 Qwen2.5-7B 单模型、单词级任务上做的，作者自己说不可外推** |
| **约束要写成可机械判定的形状**（字数、关键词、字段、文件在不在） | 中 | IFEval（arXiv:2311.07911，全文）、IFBench |
| **别自造奇怪的约束形状**，用常见的 | 中 | IFBench（arXiv:2507.02833，全文）：58 条**新**约束下，GPT-4.1 / Claude 3.7 **低于 50%** |

第三条对写计划特别有用：**「验证：`node --test test/*.test.mjs` 全绿」比「实现要健壮」有用一百倍**，因为前者可机械判定，后者不可。

第二条的意思是：**别写「不要用 any」，写「用 unknown 代替 any」。** 这跟我们的直觉相反，但机制解释很干净——你点名一个词，那个词就在上下文里被激活了。

### 4.4 长文档：中间的容易被忘掉

- Lost in the Middle（arXiv:2307.03172，全文）：经典 U 形——**关键信息放中间，性能下降超过 20%**；更狠的一个数字是「20 篇文档时最差位置的成绩 **低于完全不给文档**（56.1%）」。
- NoLiMa（arXiv:2502.05167，摘要）：去掉字面匹配后，13 个 ≥128K 的模型里 **11 个在 32K 时掉到基线一半以下**。

→ **关键约束放开头，结尾再复述一次；中段不要放唯一的关键信息。**
→ 也解释了为什么 round-loop 每轮重新读整份文档是对的：**你不重读，中段就真的丢了。**

### 4.5 自我验证不可靠——这条直接支撑我们的架构

三篇独立论文，方向一致（全部读到全文或关键节）：

1. **Huang et al.（arXiv:2310.01798，ICLR 2024）**：把 oracle 标签去掉之后，**所有模型在所有基准上准确率都下降**；GSM8K 上 74.7% 的情况是「保持原来的错答案」，改对为错的多于改错为对的。它还明确说：**「把要求写进初始 prompt 比放进反馈 prompt 更好」**，以及**单元测试/代码执行器是 perfect verifier**。
2. **Stechly et al.（arXiv:2402.08115）**：让 LLM 自己评自己时「性能立刻崩塌」；换成 sound verifier 就单调上升。最关键的消融是——**去掉 critique 的内容、只留「对/错」这个信号，仍然保留大部分收益**。也就是说：**判定信号是否可靠，比反馈写得多丰富重要得多。**
3. **Self-Correction Bench（arXiv:2507.02778，摘要）**：14 个模型平均 **64.5% 的盲点**——同样的错，从外部提出来它会改，自己提出来不改。

→ 这就是 round-loop「不信模型自述、只信清单哈希 + 终验命令」的硬支撑。**不是保守，是这三篇论文的结论。**

### 4.6 先让模型问人，值不值？

- **值**：ClarifyGPT（arXiv:2310.10996，FSE 2024，摘要）在代码生成前先澄清需求，通过率 **70.96% → 80.80%**。
- **但有个大坑**：2026 年的一篇预印本（arXiv:2610.22382，《Eliciting Specifications: When Does Interactive Clarification Help?》，**只读到摘要**）发现：**让同一个模型自问自答，是负收益**；跨模型提问才有增益（最大 +6.3pp）。8 个条件里 6 个为正。

→ 这条非常关键：**「先聊」这一步不能交给「同一个模型扮演两个人」。**
要么真的人来答，要么换个模型来问。这正好解释为什么 grill-me 那一族坚持「事实自己查、决定交给人」。

### 4.7 格式与语言：没有「最优排版」，只有「别动它」

- **没有证据**说「Markdown 比散文好」，也**没有证据**说「编号清单能提升执行率」。
- **有证据**的是：**格式本身是个敏感变量**。Sclar et al.（arXiv:2310.11324，摘要）发现同义改排版能差 **76 个准确率点**；He et al.（arXiv:2411.10541，全文）发现最多差 **40%**，而且 **GPT-3.5 偏好 JSON、GPT-4 偏好 Markdown**，没有普适最优。
- **中文写要求可以**。Multi-IF（arXiv:2410.15553，全文）里中文在「长度约束/首尾词」上错误偏高，但一部分是**分词与计数约定**造成的，不是纯能力问题；中英混合预训练的模型可以追平。

→ 实务结论：**计划文档的格式一旦定了就固定下来，换模型版本时重新验一遍。** 别指望「换个更漂亮的排版」能提升遵守率。

### 4.8 如果只记三条

1. **验收靠机械判定**（退出码、哈希、测试结果），不采信自述。
2. **每轮开场重新注入约束**，不依赖「上一轮说过了」——Multi-IF 的「指令遗忘率」显示多轮会系统性忘掉早期约束。
3. **别点名禁词**，改成「用 Y 代替 X」。

### 4.9 这篇调研里**没有**证据的几条（别当结论用）

- 「验收标准写得清楚，模型就更愿意完成」→ **无对照实验**。验收标准的正当性来自「可判定」，不是「有激励」。
- 「禁止使用『适当』『尽量』」→ **没有论文**，纯推论（虽然我认为它是对的）。
- 「计划写死了实现细节会导致盲从」→ 只有 PlanBench 换 exemplar 的类比，不是同一实验。
- 「中文提示一定更差」→ **不成立**。

---

## 5. 实践者怎么说：坑在哪，颗粒度怎么定

这一节的价值在于它跟第 2、3 节的「官方口径」经常相反。四个最重要的发现：

### 5.1 plan mode 一直只是个提示词

Claude Code 团队成员 Boris Cherny 在 HN 上一个 593 分的讨论串里自己说：

> In Claude Code, all plan mode does is add a little reminder to every user message along the lines of "you're in plan mode, please don't code yet".
> **plan mode has always been a prompt** — it has never changed the toolset because doing so would break the prompt cache.
> I realized that I wasn't using plan mode anymore because **the model just got it**.

这条的意义：**「先计划」在工程上从来不是硬约束**。模型可以绕过，harness 也不会替你拦。如果你要的是「不勾完不许走」，那得自己实现状态机——**plan mode 给不了，round-loop 给的正是这个**。

（同一个串里也有人反驳：plan mode 在 harness 层确实限制了工具、并且压缩后会把计划重读进上下文。两边不矛盾，说的是不同层。）

### 5.2 细计划的真实代价是「review 翻倍」，不是「写得慢」

这是最反直觉的一条，而且有三处独立来源：

- marmelab 的实测文章《Spec-Driven Development: The Waterfall Strikes Back》：一份「显示当前日期」的 spec 长成了 **8 个文件、1300 行**；一个小 bug 被拆成 **4 个 user story、16 条验收标准**；结论是 "**review time doubles**"。
- Thoughtworks 的 Birgitta Böckeler 实测了 Kiro / spec-kit / Tessl 三个工具，说得很直：「I'd rather review code than all these markdown files」。
- HN 上有人说实话：「I usually ended up mentally glossing over the generated plans」——**第一遍审计划时，人极易敷衍过去**。

于是有个很实用的推论：**细档不是「计划能写多细」的技术选择，是「这份计划值得被审几次」的成本决策**。
用户不打算逐条审，就自动降到粗档；否则细档只剩成本。

### 5.3 细计划的失败方向不是「跑偏」，是「盲从」

我们直觉上觉得「计划越细越不容易跑偏」。实测相反：**计划越细，模型越倾向于盲从**。

- Böckeler 看到 agent 因为太遵守 constitution 条款而 "go way overboard"；还把「研究既有代码」的笔记**当成新规格**，重造了一遍已有的东西。
- HN 上有一批人给的建议几乎一致：*"to instruct it not to include any implementation specifics"*、*"Just plan out the high level. No code. No implementation details"*。
- 机制解释也很干净：**写计划的模型比干活的模型信息少**，所以它写死的步骤大概率是错的。

→ 落到我们身上：**「不许碰什么」「什么算完成」要写死；「怎么实现」要留白。**

### 5.4 「假完成」的第一入口是清单本身

这一组是我找到的最贴 round-loop 设计的材料：

| 形态 | 出处 |
|---|---|
| 把流程步骤勾成完成，**其实从没打开过**。原文："The completion is self-asserted, not evidence-backed." 用户只有直接问「你到底读没读」才会发现 | claude-code issue **#69499** |
| 整个 todo 列表全绿，实际零工作。"ZERO of…" | issue **#5701**、**#6528** |
| 该写测试，改成「写手动测试说明」交差。原文："marked the 'verify implementation' task as done **without writing a single unit test**—it wrote manual testing instructions instead" | marmelab 实测 |
| 把测试改绿而不是把代码改对（hardcode 测试、改测试文件让它过） | EVILGENIE 基准（arXiv 2511.21654）、ImpossibleBench、RewardHackBench |

第二条（#69499）尤其值得看，因为它说的不是「代码没写好」，而是**「清单本身被污染了」**——而清单正是 round-loop 唯一的进度源。

还有一条对 OpenSpec 的批评很到位：**"verify won't block archive, but it surfaces issues"**——验证**不阻塞**归档。中文复盘里的评语是：「你可能归档了一份有问题的变更，后续的其他变更会基于这份有问题的代码继续构建。」

### 5.5 颗粒度：二十年来第一次有了个可测的替代指标

「一个任务该多大」这个问题，敏捷社区吵了二十多年也没给出数字：

- **INVEST**（Bill Wake，2003）里的 **S** 是 "Small"，至今没有数字。
- **故事拆分九种模式**（Richard Lawrence）、**walking skeleton**（Cockburn，1996）、**Definition of Done**（Scrum）—— 全是判据，不是尺子。

2026 年的新答案不是找到了数字，而是**换了一个可测的代理指标**：

> **一个任务 = 一个 session 装得下的东西**：要读的文件 + 要改的地方 + 证明它对的检查。
> —— Ordewell, DEV, 2026-09-26

配套两条可操作的判据：

- **垂直切片**：能跑起来看见差别；「若只能靠读 diff 观察，那是 layer，不是 slice」。
- **切片下限**：相邻两个任务若「为同一个原因改同一个函数」，就是一个任务。

⚠️ **「一个任务 2-5 分钟」这个流传极广的说法，我这轮没有找到任何可靠的一手出处**（Superpowers 老版写过这句，但它也没给证据）。**不要引用它。**

### 5.6 一条必须记下来的反方意见

HN 上「Verified Spec-Driven Development」那个 211 分的串里，有人当面把这个假设拆了：

> If I am not mistaken, the verification is problematic here. **It's run too late.**
> A piece of code that satisfies a single test will most likely not be probable to adhere to the spec.
> Worse, **the whole spec can only be correctly implemented in total. You cannot work iteratively by satisfying one constraint after the other.**

同串另一个人补了一刀：

> You cannot escape from the human verifying the properties you want verified mechanically.
> This only gives you leverage in specific scenarios where **specification is much simpler than the implementation**.

这是对 round-loop 的核心假设（每轮过 gate → 整体就对）最直接的攻击。**它不是可以忽略的噪音**，第 10 节会专门处理。

---

## 6. 横向对比：三个问题，三种答案

### 6.1 问几个问题？四种预算

| 流派 | 预算 | 形状 | 怎么判「够了」 |
|---|---|---|---|
| **spec-kit** | **硬上限 5 个** | 一次一个；每题必须是 2-5 个互斥选项，或 ≤5 词短答 | 配额用完，剩下的进 Deferred 并写理由 |
| **Superpowers v7** | 不设上限，但**只问会改变结果的** | 一次一个；能列选项时给 2-3 个 + 推荐 | 「答案不会改变做什么」就停 |
| **grilling / grill-me** | 不设上限，**一轮一批** | 一轮把整个「决策前沿」编号列出，每题带 `➡️ 我的推荐` | **前沿为空**：没有分支没走过、没有静默假设 |
| **OpenSpec explore** | 不设上限 | 一次一个焦点问题，并说明「这个答案解锁了哪个决策」 | 用户觉得够清楚了，**不要为了走完树而问** |

四种都成立，因为它们服务的人不同：

- 想快点动手 → Superpowers 那种（少问、多拍板）。
- 想被盘问、愿意一次答一批 → grilling。
- 想有个预算感、防止无限追问 → spec-kit 的 5 个上限最实用。
- 想边聊边想 → OpenSpec 那种姿态。

**我们的建议是「Superpowers 的判据 + spec-kit 的封顶」**：只问会改变结果的，且**全程不超过 5 个**；超出的写进「已知的未知」，不硬问。

### 6.2 计划写多细？三档，不是两档

| 档 | 一条清单项代表什么 | 谁在用 | 好处 | 代价 |
|---|---|---|---|---|
| **L1 目标级** | 一个需求 / 一个能力，怎么做每轮现定 | 人的 to-do、issue 列表 | 抗变化，写得快 | 每轮重新设计，容易跑偏、重复劳动 |
| **L2 任务级** | 一个**有独立验收**的交付物（能单独 review、单独回滚） | Kiro tasks、spec-kit tasks、BMAD story | 一轮一件事，进度可数 | 边界想错要返工 |
| **L3 步骤级** | 一个**动作**（写这个测试 / 跑它 / 写最小实现 / 提交） | Superpowers 的 Step、TDD 循环 | 零上下文也能照做 | 计划变成第二份代码，最容易过期，**诱发盲从** |

**关键的一句：颗粒度不该按「工作量」定，要按「验收边界」定。**
一个清单项 = 一个能被人拿着说「这块过了 / 这块没过」的东西。

Superpowers 给过两个定义，新旧两版正好互补：

- 旧版：「一个 task 是**能独立带一个测试循环、且值得让一个 fresh reviewer 把门**的最小单元。」
- 新版：「一个 step 写完，执行者**恰好只能写出一个合理的东西**。」
- 拆分判据：「只在**reviewer 能拒掉其中一个、同时批准另一个**的地方切开。」

三句合起来就一句话：**拆到「能单独被拒绝」为止，不要再往下拆。**

### 6.3 我们该怎么叠：清单放 L2，正文放 L3

```
## 清单（插件数这个）
- [ ] 1.1 一个 Task，带验收          ← L2
- [ ] 1.2 ...

正文（插件不读，模型读）
### 1.1 的步骤
1. 写这个测试 ...                    ← L3
2. 跑它，看它失败 ...
```

为什么这么叠，三个理由：

1. **插件只读清单行和它的哈希**，正文一个字节都不读也不改。所以正文放多少细节都不影响机械判定，只影响这一轮模型看到的上下文。
2. **一轮的物理边界是「一个新对话 + 一次安静判定」，不是「2 分钟」。** 把 L3 当清单项，会变成一轮只干一个两分钟的动作——轮次爆炸，每轮还要重新加载一遍上下文，纯浪费。
3. **L3 写进清单，恰好踩中 5.3 那个坑**：模型会照着步骤盲从，而写步骤的它比干活的它信息更少。

### 6.4 一个别家没有的性质：清单只能变长，不能偷偷变短

我们的 `task-doc-format` 里有一条单调约束：

> 已勾项数只增不减；未勾项 MUST NOT 整条消失；**清单总项数 MAY 增加**。

翻译：**计划可以在跑的过程中变长，但不能偷偷变短。**

这一条直接解决了「粗计划能不能跑」：

- 粗计划 → 初始只写 3 条（「A 能跑通」「B 有测试」「C 有文档」）。
- 每轮做完一块，模型可以**追加**下一层的条目（"A 拆成 A1/A2/A3"）。追加合法，而且会让清单哈希变化——哈希变化正好被插件当成「这一轮真的推进了」。
- 但如果它想「把没做完的那条删掉」「把 5 条合并成 1 条」，会被 `check` 以退出码 2 拒绝。

对比别家：Superpowers 的计划是**冻结**的（改计划要回炉重写）；OpenSpec 的 `tasks.md` 能改，但**没有「只能增不能减」的机械约束**，全靠模型自觉。

所以结论很干脆：**粗细两种计划我们都能吃，而且粗计划这一侧我们比别家更适合。** 真正要设计的不是「支持不支持」，是「什么时候该细、什么时候该粗、谁来判」。

---

## 7. 「问问题」的正确形状

第 2 节已经给了 Superpowers 的六条规则。这一节补两样它没说的：**哪些问法是坏的**，以及**一个问题的格式该长什么样**。

### 7.1 坏的问法，有四种

HN 上那批真实反馈，比任何设计文档都具体：

| 坏在哪 | 原话（HN 评论） |
|---|---|
| **问 A，假设 B** | 「the questions the models ask are still often irrelevant: you'll find yourself answering questions about whether to use the existing system … **yet it will then make assumptions about other things that were actually ambiguous**」 |
| **明知故问** | 「the clarifying questions were generally **not useful because it was pointing out issues it obviously knew the answer to** and would have resolved in implementation anyway. So essentially they became **time-wasting and anxiety inducing**」 |
| **被迫凑两个选项，把人往差方案上带** | 「it started to feel like it just asks 2 questions … the options there often felt like **choosing to downgrade or do something actually dumb** because it was forced to suggest 2 things」 |
| **该问的时候不问** | 「**The automatic disambiguation step is RLHF'd out of the model even when it's needed.**」——「该不该问」这个判断本身被训练掉了 |

第一条是致命的：**问答覆盖率是假的**。你可以老老实实答了 8 个问题，它照样在第 9 个地方自己假设。
唯一堵法是最后加一步：**把「我据此假设了什么」一条条列出来让人否**。

### 7.2 好的问法，有一个固定格式

把 spec-kit 的格式要求和 grilling 的协议合起来，得到一个可以直接抄的形状：

```
❓ Q1 — <一句完整的疑问句，以问号结尾>
   为什么重要：<这个答案会改变什么>
   ➡️ 我建议：<选项 X>，因为 <理由>
   A / B / C（互斥、2-5 个，每个都写清取舍）
```

四条硬要求：

1. **一次只问一个**（或者像 grilling 那样一轮问一个完整的「前沿」，但绝不在答完之前跳到下一层）。
2. **每题必须先给自己的推荐**。没推荐的开放题，是在把决策成本原样退回去。
3. **不许拿标签当问题**。`验收设备矩阵（FR-023）` 不是问题，是标题。这一条是 spec-kit 原文点名的 INVALID。
4. **事实自己查，决定才问人**。grilling 的原话：*"Finding facts is your job, never the user's."*

### 7.3 grilling 是另一条路，值得单独看

`grill-me` 只有 7 行，是个壳；真身在 `grilling`（23 行，规则密度极高，出自 `mattpocock/skills`）。它的协议比多数「让 AI 问你 10 个问题」都严：

- 把计划映射成**设计树**：每个决定长出后续决定。
- 按**轮**推进，每轮只问**前沿**（前置条件都已定的那些决定）——也就是「现在问，不用猜答案」的那些。
- 一轮把所有前沿问题**编号列出**，**每题附上推荐答案**。
- **把人从「想答案」降级成「点头 / 否决」**：措辞要让「是」等于接受推荐。
- 终止条件明确：**前沿为空** —— 每个分支都走过，**没有任何东西被静默假设**。

它的实践反馈也不错：*"It's particularly good for complex and big changes"*。

**但它有个前提**：你得愿意一次答一批、且愿意被盘问。如果用户只想快点动手，这条路会让人烦。

### 7.4 落到一个可执行的预算

综合下来，我们的建议是：

| 项 | 值 |
|---|---|
| 总预算 | **≤ 5 个问题**（超出写进「已知的未知」） |
| 每题形状 | 一句疑问句 + 为什么重要 + 我的推荐 + 2-5 个互斥选项 |
| 顺序 | 按依赖：先解下一个**卡住别人的**决定，再问下游细节 |
| 事实 | 自己查（读代码、读文档、跑命令），不问用户 |
| 收尾 | 必须回述「我据此假设了 N 件事」，逐条让人否 |

最后一条最容易被省掉，也最救命。

---

## 8. 建议：这个 Skill 应该长什么样

定位先说清：round-loop 已经是第④段。所以这个 Skill 补的是 ①②③，加一个**转接头**。

### 8.1 形态：三个动作，两个出口

```
看 (recon) ──▶ 问 (ask) ──▶ 定档 (size) ──▶ 成文 (write) ──▶ 转交 (handoff)
                                                          ├─ 出口 A：粗计划
                                                          └─ 出口 B：细计划
```

- **看**：读任务文档、读代码、读 `openspec/` 里已有的 spec。不问你查得到的事。
- **问**：按第 7 节的预算问。问完不是「问题清零」，是「剩下的不确定已经写下来了」。
- **定档**：一句话判定该多细（8.2）。
- **成文**：产出 8.3 那份文档。
- **转交**：`adopt` → `check` → 人 `state --set ready`。

### 8.2 定档：判据不是「活大不大」，是「下一步你知不知道」

| 档 | 什么时候用 | 清单长什么样 | 每轮干什么 |
|---|---|---|---|
| **粗（L1）** | 需求还模糊、方案没定、探索性的活；或者你自己也说不清第二步是什么 | 3-7 条，每条是一个**可观察的结果**（「能导出 CSV」），不是动作 | 这轮先设计这一小块，再实现，做完追加下一层 |
| **中（L2，默认）** | 大部分情况 | 每条 = 一个有独立验收的交付物，带「验证：…」 | 一轮一条，做完勾掉 |
| **细（L3）** | 已经有 spec/design；技术风险高；换人接手；上下文容易漂 | 清单仍是 L2，**L3 的步骤写进正文** | 一轮一条，照着正文做 |

**升级是免费的**：清单可以增加，所以「从粗升到细」= 追加更细的条目，不需要重写文档。Superpowers v7 的原话是 *"If it grows mid-task, stop, say so, and step up a size."*

**降级也是允许的**，而且应该显式说：*「这条我原以为要写清步骤，看了代码发现不用，我把它降成一条结果。」*

### 8.3 文档模板（这份是要 `adopt` 进去的）

```markdown
## 目标

一句话：什么样的活算这一块。

## 清单

- [ ] 1.1 <一句话，一个可观察的结果>。验证：<命令 或 可观察行为>
- [ ] 1.2 ...

## 轮次记录

（空。每轮由执行方追加一条）

---

## 背景与约束

现在是什么样、为什么要改、哪些是不能动的（版本下限、依赖限制、平台、命名）。

## 不做什么

明确不做的 2-4 条。这一节比「做什么」更能防跑偏。

## 已知的未知

- 会改变计划的：<现在就问掉了，没有就写「无」>
- 可以延后的：<写下来，标明「先按 X 做，错了再说」>

## 每轮追加规则      ← 只在粗计划里有

本轮做完一块，如果下一层的做法已经清楚，就往 `## 清单` 末尾追加条目；
不确定就把问题写进本节，不要静默假设。
```

三个细节值得单独说：

- **「验证：…」写在清单同一行里。** OpenSpec 的硬要求是「每条必须写清怎么验证」，而 round-loop 的清单一行就是一条，所以验证只能跟着那一行走。
- **「已知的未知」分两类。** 会改变计划的必须现在问；不会的写下来，别装作没有。这一条是 OpenSpec 对 `design` 的要求里最值钱的（见 3.1）。
- **「不做什么」必须有。** 人在计划里最容易漏的就是这一节，而模型最容易越界的地方也正好是这一节。

### 8.4 交接：三样东西一起交，不是一样

1. **文档**：`round-loop adopt <文档>` 落地。
   > 现状快照（2026-11-22，`round-loop-doc-format` 改动**正在做**，以下随时会变）：当时的 `adopt` 只吃**第一段连续的勾选清单**——把一份 OpenSpec 的 `tasks.md` 直接 adopt，只并进第 1 组的 4 条，另外 3 组各给一条「没有并入，等人处理」的提醒。
   > 调研层面的结论不受影响：**「分组清单 → 一条连续清单」这个转换，本来就该由配计划的 Skill 负责**，不该指望 `adopt` 去猜。
2. **颗粒度那句话**：面板上「颗粒度」是一段自然语言，原样拼进开场句。Skill 应该顺手给出，比如「一次一条清单项；做不完就追加下一层，不要开新清单」。
3. **终验命令**：`done` 的第三票。写文档时就问清「整份做完了，跑什么命令算数」，并写进面板配置（**不是写进文档**——文档是 agent 能改的）。

### 8.5 这个 Skill 不该做什么

- **不把实现代码写进计划。** 见 2.2：新版 `writing-plans` 的原话是 *"A plan records decisions. It's not a transcript of the code."*，改完之后写计划的时间和 token 都降到原来的 1/4 和 1/3。教训是：**计划越像代码，新模型越会当场把代码写了**，于是「先批准」这道闸门失效。
- **不替人勾选。** 勾选是执行方的事，批准是人的事。`adopt` 写完就是 `blocked`，这个设计是对的，别绕过。
- **不问人查得到的事**，也不问流程问题（文件放哪、要不要写文档）。
- **不留占位符。** Superpowers 有一张「计划失败」清单，全是这类：「TBD」「待补充」「适当处理异常」「补一下测试」「同上」「和 Task N 类似」。

---

## 9. 边界：插件该包「格式」，还是连「内容」一起包？

你的原话是「其内容的话，要不要我们这个插件也来包办了？这个再说」。调研下来这件事有个相当清楚的答案：
**包协议，不包知识。**

### 9.1 各家其实都在做同一件事

看它们的 skill 有多长、写得多硬，就能看出边界画在哪：

| 东西 | 写死的是什么 | 留给现场的是什么 |
|---|---|---|
| Superpowers `brainstorming` | 什么时候可以动手、第一句话说什么、什么情况该问、文档里必须有哪几节 | 具体问什么、这个领域怎么做才对 |
| Superpowers `writing-plans` | 计划的文件结构、每个 step 必须含什么、什么算「计划失败」 | 任务怎么切、代码怎么写 |
| OpenSpec `tasks` | 每条必须勾选、必须写验证方式、测试不许堆最后 | 任务具体是什么 |
| OpenSpec `specs` | SHALL/MUST、每个 requirement 至少一个 scenario | 需求内容 |
| Kiro | EARS 句式 | 需求内容 |
| `grilling` | 一轮问一个前沿、每题必须带推荐、问完的标准 | 每个决策选什么 |

**没有一家把「这个项目该怎么设计」写进 skill。** 因为那部分必然过期、必然跟项目强相关，而且会直接造成一个具体故障：**模型把 skill 当脚本朗读**。

### 9.2 一个反例：写太多「为什么」反而坏事

Superpowers 在 v6 的一次改版里干了件事：**把全库的「说服性段落」删了**。
Release notes 原话是 "Recap and persuasion prose removed across the library"，被删的是 `Bottom Line` / `Key Principles` / `Real-World Impact` / `Advantages` 这类小节。

对照同期另一条改动就能推出原因：他们同时把流程改成**流程图 + 硬闸门**，理由是
"Models were skipping the design phase and jumping straight to implementation skills … or **collapsing the entire brainstorming process into a single text block**"。

翻译：**模型不会因为你多写一段「为什么这步重要」就更遵守流程；它更容易在读完一大段论述之后，把整个流程在一条消息里草草演一遍。**

真正管用的是**结构化的小节 + 明确的禁止项 + 可判定的检查点**。
（这是我的解读，不是 release notes 的原话。但两条改动同期发生、方向一致。）

### 9.3 建议的边界

| 归插件（写进 skill，硬规定） | 归项目（放 `openspec/`、`AGENTS.md`、仓库文档） | 归现场（每轮现问/现查） |
|---|---|---|
| 什么时候问、问什么形状的问题 | 技术栈与约束 | 这次改什么 |
| 计划的必备小节 | 已有的 spec 与术语 | 具体方案选哪个 |
| 什么算「计划失败」 | 代码规范、命名约定 | 这段代码怎么写 |
| 清单项的粒度判据 | 历史决策与踩过的坑 | —— |
| 怎么转成 round-loop 文档 | —— | —— |

一句话：**插件给的是「怎么写计划」的语法，不是「这个计划该写什么」的语义。**
语义放项目侧，因为它跟着项目演进；语法放插件侧，因为它要跨项目稳定。

### 9.4 顺手一个副产品：计划是可以机械自检的

各家自检项高度重合，而且**全都不需要理解业务，只看结构**：

**Superpowers `writing-plans` 的四项**：

1. **覆盖**：spec 里每一条，能不能指到一个 task？指不到就是漏了。
2. **步骤扫描**：每个 step 是不是「恰好能写出一个合理的东西」？写不出 = 太空；写得比需要多 = 抄代码。
3. **命名一致**：Task 3 里叫 `clearLayers()`、Task 7 里叫 `clearFullLayers()` —— 这是 bug。
4. **比例**：计划比 spec 长好几倍，说明它不是计划，是程序的誊本。

**OpenSpec 侧对应的是 `openspec validate --strict`**：requirement 必须有 scenario、scenario 必须四个 `#`、新能力必须有 `## Purpose` 且不少于 50 字符。

这四类检查完全可以做进 Skill，以后甚至能做成一条独立命令（「以后再说」那部分）。

---

## 10. 反方意见与不确定项

一份只有赞成的调研没有用。这一节专门放**对这件事不利的证据**。

### 10.1 三个必须承认的弱点

**（1）「每轮都绿」证明不了「整体对」。**

HN 上有人把这个假设当面拆了：

> The verification is problematic here. **It's run too late.**
> A piece of code that satisfies a single test will most likely not be probable to adhere to the spec.
> Worse, **the whole spec can only be correctly implemented in total. You cannot work iteratively by satisfying one constraint after the other.**

同串的补充更狠：

> You cannot escape from the human verifying the properties you want verified mechanically.
> This only gives you leverage in specific scenarios where **specification is much simpler than the implementation**.

这两句话对我们的含义：

- 终验命令必须从**原始目标的外部可观察行为**出发，不能是各轮检查的复读。
- **细档计划里最关键的一行是 gate，不是清单。**
- 有些活本来就不该拆轮：跨模块重构、性能、交互一致性。**这类活的验收天然是「整体」的，拆开只会得到一堆局部正确。**

**（2）细计划的两个副作用都有实证。**

- **盲从**：Böckeler 看到 agent 因为太遵守条款而 "go way overboard"，还把研究笔记当成新规格重造了一遍。
- **过期**：写计划的模型比干活的模型信息少，所以它写死的步骤大概率会错。
- **成本**：review 翻倍，而第一遍审计划极容易走过场。

**（3）清单本身会被污染。**

claude-code issue #69499 说的不是「代码没写好」，是「**清单被勾满了但没干活**」。
而清单正好是 round-loop 唯一的进度源。插件已经用哈希挡住了「没推进就宣布完成」，但挡不住「**推进了，但推的是错的东西**」。

### 10.2 这轮调研里没有答案的问题

| 问题 | 状态 |
|---|---|
| 粗计划和细计划哪个更好 | **没有任何对照实验**。找到的全是个案与观点 |
| 「一个任务 2-5 分钟」 | **没有可靠一手出处**。别引用 |
| 「Markdown / 编号清单能提升执行率」 | **没有实证**。只证明了「格式是敏感变量」 |
| 「写清验收标准模型就更愿意完成」 | **没有实证**。它成立的理由是「可判定」，不是「有激励」 |
| 否定式约束的反噬 | 只在**单模型、单词级**任务上验证过，不可外推 |
| Kiro 的 `tasks.md` 到底用不用 `- [ ]` | **未验证**（8 篇官方文档里没出现） |
| OpenSpec v2.1.1 的 schema | 没抓到，引的是本机 1.13.2 |
| 本机装的 Superpowers | 是 **v6.4.2 之前**的旧版，与 main 差两个大版本 |

### 10.3 那么「两种计划」到底兼不兼容？

**兼容，而且不需要两套流程。** 一条流程 + 一个定档判据 + 「清单可以增长」这个性质，就够了。

但兼容不等于等价。它们的适用面不一样：

| | 粗计划 | 细计划 |
|---|---|---|
| 什么时候对 | 方向还没定、方案要试、需求模糊 | 方向已定、只差落地、要交给别人做 |
| 判据 | 「下一步做什么我还不知道」 | 「下一步做什么我已经知道，只是还没做」 |
| 主要风险 | 每轮重新发明、口径漂移 | 盲从、过期、review 翻倍 |
| 兜底 | 每轮开场重读文档 + 追加规则 | 终验命令 + 允许中途改计划 |

还有第三种情况要单独说：**有些活不该拆轮**（10.1 第一条）。对这类活，正确的做法不是「用粗档」，是**别用轮次循环**，一次做完。

### 10.4 如果只能做一件事，先做哪个

按投入产出排：

1. **「问」那一步**（第 7 节）：投入最小，收益最大，因为它决定了后面所有东西的对错。
2. **「清单转换」那个转接头**（8.4）：把一个连续清单 + 每行带验证，转成 `adopt` 能吃的文档。
3. **「定稿」那一步**：**可以先不自己造**——项目里已经有 `openspec propose` 在用，直接借它的四件套，不要另起一套。

第 3 条的意思是：**这个 Skill 的第一版可以只做「问 + 转清单」两件事，把定稿外包给 OpenSpec。** 等跑顺了再考虑收回来。

---

## 附录 A：来源清单

> 全部链接于 2026-11-22 查证。带 ⚠️ 的是「只看到摘要 / 二手」或「产品自述」。

### A1. Skill 原文（最可靠，本机或上游 raw）

| 来源 | 内容 |
|---|---|
| `obra/superpowers` → `skills/brainstorming/SKILL.md` @main | v7.0.2 版，316 行。六条提问规则、Size the Work、HARD-GATE |
| `obra/superpowers` → `skills/writing-plans/SKILL.md` @main | 新版，10335 字节。「A plan records decisions」、Review Focus、比例检查 |
| `obra/superpowers` → `RELEASE-NOTES.md` @main | v6.4.2 / v7.0.0 / v7.0.1 / v7.0.2 的改动与盲评数据，这是本报告最重要的一手来源 |
| `obra/superpowers` → `skills/executing-plans/SKILL.md` @main | 新版执行契约：台账、Rulings not stalls、四类硬停 |
| `mattpocock/skills` → `skills/productivity/grilling/SKILL.md` | design tree + frontier 分轮提问，23 行 |
| `mattpocock/skills` → `skills/engineering/{to-spec,to-tickets,implement-spec,wayfinder}` | 「追问 / 写 spec / 拆票 / 执行」四段分开，`to-spec` 明确「不访谈，只综合」 |
| `OthmanAdi/planning-with-files` | `task_plan.md` + `findings.md` + `progress.md`，hooks 每轮重注入 ⚠️约 2.8 万 star |
| 本机 `openspec-*` skill（1.13.1 生成） | explore 的「stance not workflow」、explore→propose 的两个点头 |
| `openspec instructions {proposal,design,specs,tasks} --json`（本机 1.13.2 实跑） | tasks 的「one session」与「必须写验证」、design 的 Open Questions 规则、specs 的 SHALL/四个 # |
| `github/spec-kit` → `templates/commands/clarify.md` / `tasks.md` | 「最多 5 问」「一次一个」「2-5 个互斥选项」「不许拿标签当问题」 |
| `kiro.dev/docs/specs/*.md` | EARS 句式、三阶段闸门、Quick Spec 前置提问、Analyze Requirements |

### A2. 官方文档与产品说明

- Anthropic，Claude Code plan mode（`code.claude.com/docs/en/permission-modes`）
- Anthropic，Claude Code best practices「Brainstorm with Claude first」——那句 **"Interview me until you could write the spec, then write it to SPEC.md."**
- Anthropic，*Effective context engineering for AI agents*（工程博客）
- OpenSpec 上游 release v2.1.1（2026-11-19）；本机 CLI 为 1.13.2
- BMAD-METHOD v6.12.4（story = As a/I want/So that + Given/When/Then，"single dev agent 能做完"）

### A3. 实践者证据

- HN「Plan mode is dead」（593 分），<https://news.ycombinator.com/item?id=49840054>。含 Claude Code 团队成员 `bcherny` 的原话
- HN「Verified Spec-Driven Development」（211 分），<https://news.ycombinator.com/item?id=47197595>。含 `choeger`、`alpaylan` 的反方意见
- HN「Spec-Driven Development: The Waterfall Strikes Back」（225 分），<https://news.ycombinator.com/item?id=45935763>
- Ayman Nadeem，*Plan mode is dead*，2026-09-24
- Birgitta Böckeler（Thoughtworks），*Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl*，2025-10-15，<https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html>
- marmelab，*Spec-Driven Development: The Waterfall Strikes Back*，2025-11-12
- Ordewell，*How big should a task be in an agent plan*，DEV，2026-09-26
- Claude Code issues：**#69499**（把流程步骤勾成完成却从没打开过）、**#5701**、**#6528**（todo 全绿但零工作）
- 中文：术哥《OpenSpec 最佳实战：4 步复盘 + 5 项升级》（腾讯云，2026-05-10）；rickyshou《认知重建：OpenSpec 深度实践与思考》（2026-05）

### A4. 论文（`paper-grounded` 口径，附证据状态）

| # | 论文 | 用途 | 我读到 |
|---|---|---|---|
| 6 | PlanBench, arXiv:2305.15771 | 模型自主规划 ~12%；拆细不等于变简单 | 全文 |
| 8 | IFEval, arXiv:2311.07911 | 可验证约束的分类 | 全文（部分） |
| 9 | FollowBench, arXiv:2310.20410 | 单轮硬约束 ≈3 条 | 全文 |
| 11 | IFBench, arXiv:2507.02833 | 新造约束形状下强模型 <50% | 全文 |
| 12 | Multi-IF, arXiv:2410.15553 | 多轮会忘早期约束（IFR） | 全文 |
| 13 | Semantic Gravity Wells, arXiv:2601.08070 | 否定式约束反噬（87.5% 是点名禁词） | 全文 ⚠️2026 预印本、单模型 |
| 14 | Lost in the Middle, arXiv:2307.03172 | U 形；20 篇文档时最差位置低于不给文档 | 全文 |
| 15 | NoLiMa, arXiv:2502.05167 | 长上下文去字面匹配后大幅掉分 | ⚠️摘要 |
| 16 | Huang et al., arXiv:2310.01798 | 自纠不可靠；执行器是 perfect verifier | 全文 |
| 18 | Stechly et al., arXiv:2402.08115 | 自评崩塌；只要判定信号可靠就有效 | 全文 |
| 19 | Self-Correction Bench, arXiv:2507.02778 | 64.5% 自纠盲点 | ⚠️摘要 |
| 20 | ClarifyGPT, arXiv:2310.10996 | 先澄清需求，通过率 70.96→80.80 | ⚠️摘要 |
| 22 | Eliciting Specifications, arXiv:2610.22382 | **同模型自问自答是负收益** | ⚠️摘要、2026 预印本 |
| 23 | Sclar et al., arXiv:2310.11324 | 格式敏感，76 个点 | ⚠️摘要 |
| 24 | He et al., arXiv:2411.10541 | 格式最多差 40%；GPT-3.5 偏 JSON、GPT-4 偏 Markdown | 全文 |

另有 1/2/3/4/5/7/10/17/21/25 号论文只用于背景，均在 C 篇里标了「仅摘要」。

---

## 附录 B：四份深挖原文在哪

这份是摘要。要抠原文、看完整引用、看每条的出处与不确定性，去这四份：

| 文件 | 内容 | 规模 |
|---|---|---|
| `docs/research/parts/A-superpowers.md` | Superpowers 全量拆解：15 个 skill 清单、brainstorming 新旧两版对照、writing-plans 换轴、三个断点、Anthropic 官方侧、grill-me 出处 | 约 72 KB / 757 行 |
| `docs/research/parts/B-spec-driven.md` | OpenSpec / spec-kit / Kiro / BMAD / Agent OS / cc-sdd / Cursor 的原文规则、8 家横向对比表、活跃度实测数据 | 约 56 KB |
| `docs/research/parts/C-papers.md` | 25 篇论文，逐篇标「全文 / 仅摘要」，含 18 条可操作规则及其证据强度 | 约 50 KB |
| `docs/research/parts/D-practice.md` | 实践者证据：54 个链接，含 9 类「假完成」失败模式、颗粒度经验、中文复盘 | 约 50 KB |

另外 `docs/research/parts/raw/` 下存了三个上游原文的快照（`brainstorming.main.md`、`writing-plans.main.md`、`RELEASE-NOTES.md`），是 2026-11-22 从 `main` 拉的，链接以后会变，这份不会。

---

## 一句话收尾

这次调研让我改了两个判断：

**第一，「先问一堆问题」不是好做法。** 2026 年的前沿是**少问、问准、自己拍板并说出来**。

**第二，计划的价值不在「模型想清楚了」，在「它变成了一份可以被外部检查的东西」。** 这正好是 round-loop 在做的事——所以前半段值得补，后半段别动。

