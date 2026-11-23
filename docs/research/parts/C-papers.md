# C. 论文怎么说：计划、约束、验证

> 本文件只回答一个问题：**给「先聊清计划、再交给一轮一轮执行的 agent」写一份计划文档时，哪些写法有论文证据、哪些没有。**
> `as_of: 2026-11-22`。所有结论都标了证据状态：`全文` = 我读了正文相应章节；`仅摘要` = 只读到 arXiv 摘要。

---

## 0. 证据方法与时效声明

**怎么搜的。** 用 arXiv 官方 API（`export.arxiv.org/api/query`）按标题/摘要检索，按相关度和提交日期排序；候选论文的正文用 `arxiv.org/html/<id>`（老论文回退到 `ar5iv.labs.arxiv.org`）抓取后转纯文本，再按关键词定位段落。没有使用二手综述或博客作为证据。

**限制，先说清楚：**

1. **没有页码。** 引用的是 arXiv HTML 版，HTML 无页码，所以定位写成「第 X 节 / 表 N / 图 N / 小节标题」。这是可复核的位置，但不是期刊页码。
2. **2026 年的工作绝大多数是 v1 预印本**，未见同行评审，本文件里凡是靠 2026 年论文支撑的结论都单独标了「预印本」。
3. **只覆盖 arXiv。** 会议/期刊上未上 arXiv 的指令遵循工作（尤其工业界技术报告）没有纳入，因此「我没找到」不等于「不存在」。
4. **本机 `web_fetch` 不可用**（返回 HTTP 404），全程改用 PowerShell 直连 arXiv。这意味着一篇论文如果在 arXiv 上没有 HTML/PDF 全文，我就只能读摘要——下面逐篇标明。

**本文件引用的 25 篇（逐篇证据状态）：**

| # | 论文 | 证据状态 |
|---|---|---|
| 1 | Plan-and-Solve Prompting | 仅摘要 |
| 2 | Least-to-Most Prompting | 仅摘要 |
| 3 | ReAct | 仅摘要 |
| 4 | Self-Discover | 仅摘要 |
| 5 | Tree of Thoughts | 仅摘要 |
| 6 | On the Planning Abilities of LLMs（PlanBench） | 全文（§1、§4、§5、§A.2） |
| 7 | ADaPT | 仅摘要 |
| 8 | IFEval | 全文（§1、25 类表、loose accuracy 定义） |
| 9 | FollowBench | 全文（§1 观察、§4 结果、附录 zh 部分） |
| 10 | InFoBench | 仅摘要 |
| 11 | Generalizing Verifiable Instruction Following（IFBench） | 全文（§1、§2、§4、附录） |
| 12 | Multi-IF | 全文（§4 结果、IFR 分析、多语言分析） |
| 13 | Semantic Gravity Wells（否定式约束） | 全文（§1、机制节、实验设置、讨论）**2026 预印本** |
| 14 | Lost in the Middle | 全文（§2.3、§3、§4） |
| 15 | NoLiMa | 仅摘要 |
| 16 | LLMs Cannot Self-Correct Reasoning Yet | 全文（§3、§4、§5、§6） |
| 17 | Self-Refine | 仅摘要 |
| 18 | Self-Verification Limitations on Reasoning and Planning | 全文（§1、§3、实验、附录 A.3） |
| 19 | Self-Correction Bench | 仅摘要 |
| 20 | ClarifyGPT | 仅摘要 |
| 21 | Ask-before-Plan | 仅摘要 |
| 22 | Eliciting Specifications（澄清收益） | 仅摘要 **2026 预印本** |
| 23 | Quantifying Sensitivity to Spurious Prompt Formatting | 仅摘要 |
| 24 | Does Prompt Formatting Have Any Impact? | 全文（§3.2、§4.2、§5.2、附录 D） |
| 25 | Why Do Multi-Agent LLM Systems Fail?（MAST） | 仅摘要 |

**搜到、但因为只读到摘要或判断证据力不足而没有用作结论依据的**（列出以免被误认为没搜）：M-IFEval（arXiv:2502.04688，多语言 IFEval 扩展，仅摘要）、RULER（2404.06654，仅摘要）、LongBench v2（2412.15204，仅摘要）、Found in the Middle（2406.16008，仅摘要，位置偏差可校准）、NAFBench（2609.27517，形式化否定语义，与「不要用 X」不是同一个问题）、Length/Overthinking 类 agent 成本分析（2502.08235 等，未读）。

### 时效总表

| 结论簇 | 代表论文 | currency | 2025-2026 是否被推翻 |
|---|---|---|---|
| 先计划再执行有增益 | #1–#5（2022-2024） | `historical`（机制层） | **未被推翻**；但上限被 #6 限定 |
| 分解越细越好 | #7（2023） | `recent` | 没有「固定更细更好」的证据；#7 主张**按需**分解 |
| 约束越多越差 | #9（2023） | `recent` | #11（2025）与 #12（2024）继续复现 |
| 否定式约束更差 | #13（2026-01） | `latest`（预印本） | 该结论本身是最新的；早期只有零散观察 |
| 长上下文中间变差 | #14（2023）→ #15（2025） | `recent` | **未被推翻，反而更严重**（#15 在无字面匹配任务上更差） |
| 自我验证不可靠 | #16、#18（2024）→ #19（2025） | `recent` | 未被推翻；#19 给出机制解释（「盲点」） |
| 先追问有价值 | #20（2023） | `recent` | #22（2026）**部分修正**：不总是正收益 |
| 格式/语言影响结果 | #23、#24（2023-2024） | `recent` | 未见推翻；未找到 2025-2026 的直接复现 |

---

## 1. 先计划再执行：有用，但边界在哪

### 1.1 四类做法各自证明了什么

**Plan-and-Solve（PS / PS+，arXiv:2305.04091）。** `仅摘要` 把 Zero-shot-CoT 的「Let's think step by step」换成两段式指令：先「设计计划把任务拆成子任务」，再「按计划执行」。在 GPT-3 上，10 个数据集、3 类推理任务，零样本一致优于 Zero-shot-CoT，数学题上接近 8-shot CoT。
**它证明了什么**：一句「先写计划」的指令本身就能改善多步推理。
**它没证明什么**：计划的质量、计划是否被执行、执行时上下文是否还留着计划——这些都没测。

**Least-to-Most（arXiv:2205.10625）。** `仅摘要` 显式两阶段：先分解成由易到难的子问题序列，再顺序求解，后一题以前面的答案为输入。SCAN 组合泛化上 99%（14 个 exemplar）对 CoT 的 16%。
**条件**：任务本身有「易→难」的自然序，且子问题答案能喂给下一题。**这是分解策略最强的增益证据，也是最窄的适用条件。**

**ReAct（arXiv:2210.03629）。** `仅摘要` 把推理轨迹与动作交错生成；在 ALFWorld / WebShop 上比模仿学习和强化学习基线绝对成功率高 34% / 10%，只用 1–2 个 in-context 例子。论文明确说它缓解了 CoT 的幻觉与**错误传播**，靠的是与外部环境（Wikipedia API）交互。

**Self-Discover（arXiv:2402.03620）。** `仅摘要` 让模型从一组原子推理模块里挑选并**组合成显式的推理结构**再解码。BBH/MATH 上比 CoT 最多高 32%；比 CoT-Self-Consistency 高 20% 以上，而推理算力少 10–40 倍。
**这条对你最关键**：它说明「把结构写下来照着走」比「多采样几次」更省。写计划文档的经济学依据在这里。

**Tree of Thoughts（arXiv:2305.10601）。** `仅摘要` 把思维当搜索节点，允许前瞻与回溯。Game of 24 上 GPT-4 从 CoT 的 4% 提升到 74%。
**代价**：#18 附录 A.3 给了成本对照——按该文自己的报价，跑一次 ToT 平均约 $0.74，等价于约 150 次 CoT 调用；而 #18 用 150 次直接采样 + sound verifier 在同一个测试集上到 70%，与 ToT 报告的 74% 相当。

### 1.2 边界：计划能力本身很弱（这是本节最重要的一节）

**PlanBench（#6，全文）。** 这是「LLM 会不会做计划」的实测，结论很硬：

- 自主模式下，最好的模型（GPT-4）生成的计划**平均只有约 12%** 是可执行且达成目标的（§1 与 §4）。
- Blocksworld 上 GPT-4 约 34%；one-shot 自然语言 28/200（14%），zero-shot 15/200（7.5%）。
- **换个名字就崩**：把 Blocksworld 的对象/谓词换成无意义名（Mystery Blocksworld），zero-shot 自然语言下 GPT-4 从 210/600 掉到 **1/600**（deceptive）和 **0/600**（randomized）。作者由此判断「表现出的计划能力更可能来自模式匹配而不是推理」。
- **CoT 几乎没帮助**：原文「Even the chain of thought style prompting had little effect on improving the performance」。
- **换掉示例计划反而更差**：原文说把 prompt 里的示例计划替换成另一个示例计划会导致更大下降，进一步支持「模式匹配」解释。
- **加上外部验证器就有救**：在 LLM-Modulo 设置下，LLM 生成的（错误）计划能显著缩短 LPG 规划器的搜索步数；用外部验证器 VAL 指出错误并回灌给 LLM，计划正确率提升。

**给插件设计的直接含义**：不要把「模型能写出计划」当成「模型能执行计划」。计划文档的价值不在于模型「想清楚了」，而在于它把任务变成了**外部可检查的中间产物**——这正是 round-loop 每轮写回文档的意义。

### 1.3 收益与代价对照

| 做法 | 证据的增益 | 代价 | 适用条件 |
|---|---|---|---|
| Plan-and-Solve 式「先写计划」 | 零样本一致优于 Zero-shot-CoT（#1，仅摘要） | 多一轮生成 | 多步推理，无示例 |
| Least-to-Most 分解 | SCAN 99% vs 16%（#2，仅摘要） | 串行调用，错误会沿链传 | 任务有易→难序、子答案可复用 |
| ReAct 交错 | ALFWorld +34%、WebShop +10%（#3，仅摘要） | 每步一次环境调用 | 有外部工具/环境可查 |
| Self-Discover 显式结构 | 比 CoT 最多 +32%，比 CoT-SC 少 10–40× 算力（#4，仅摘要） | 一次性「发现结构」的开销 | 结构可跨题复用 |
| ToT 搜索 | Game of 24 4%→74%（#5，仅摘要） | 约 150 次 CoT 的等价成本（#18 附录 A.3） | 需要前瞻/回溯的小搜索空间 |
| 自主生成长计划 | **约 12% 可执行**（#6，全文） | — | 不成立，除非有外部验证器 |

**结论（我的综合，非单篇原文）**：计划的价值随「计划是否被外部检查」单调上升，随「计划本身有多长/多细」不单调。这与 round-loop 的形态吻合——它的价值来自**每轮落盘的产物 + 外部判定**，不来自「让模型先想一遍」。

---

## 2. 颗粒度：拆多细才合适

### 2.1 没有「越细越好」的证据，有「按需分解」的证据

**ADaPT（#7，仅摘要）。** 显式对比了两条路线：迭代执行器（每步决定下一个动作）与 plan-and-execute（先生成计划再执行子任务）；两者都怕「某个子任务执行失败就整体失败」。ADaPT 的做法是**只有当 LLM 执行不了某个子任务时才递归分解它**。结果：ALFWorld 成功率最高 +28.3%，WebShop +27%，TextCraft +33%。作者称其分析说明了「multilevel decomposition」的重要性，且方法能随执行者能力与任务复杂度自适应。

**这条的证据方向很关键**：它支持「分解深度应当随能力和难度自适应」，**不支持**「一开始就把任务拆到最细」。拆得太细的代价（每一步都要重新建立上下文、每步都可能引入新错误）在 ADaPT 的动机里被点名为 plan-and-execute 的弱点。

### 2.2 拆细不一定降低难度

**PlanBench（#6，全文，附录 A.2）。** 原文说「our traditional notions of planning complexity do not hold with LLMs. For an LLM, an easier instance from the perspective of planning complexity is the same as a harder one」——对 LLM 来说，规划复杂度意义上的「更容易」和「更难」是一回事。
**含义**：不能假设「拆成更小的步骤，模型就更容易做对」。步骤的**语义形状**（是否常见、是否可机械判定）比步骤的**长度**更重要。

### 2.3 单条指令里塞多少约束：有明确上限

**FollowBench（#9，全文，§4）。** 五级难度 L1–L5，每级只加一条约束。原文两个可直接引用的观察：

- 几乎所有模型从 L1 到 L5 性能下降。
- 用 CSL（连续满足层数）指标，**GPT-4 与 GPT-3.5 的指令遵循上限约为 3 条约束，开源模型约为 2 条**（原文：「the instruction-following upper bound for GPT-4 and GPT-3.5 is approximately 3 constraints (level 3)… open-source models typically have an upper limit of about 2 constraints」）。

**注意适用范围**：这是英文、单轮、开放式生成的基准；不等于「中文计划文档里也只能写 3 条」。但它是目前最接近「一条要求里能塞几个硬约束」的定量证据。

### 2.4 太多轮的代价：指令遗忘

**Multi-IF（#12，全文，§4）。** 定义并测量了 **Instruction Forgetting Ratio（IFR）**：前一轮已经遵守的指令，在后一轮没有继续遵守的比例。原文结论：轮数增加时，模型「越来越忘记遵守前面轮次已成功执行的指令」，这是性能下降的重要来源；并且「turn 1→2 的 IFR 普遍高于 turn 2→3」（这一条作者自己说原因待查）。

**对 round-loop 的含义**：多轮 ≠ 多轮都记得住。约束如果只写在第一轮，后面几轮会被系统性丢掉——这直接支持「每轮开场重新注入约束清单」这种设计。

### 2.5 小结

- 「最优颗粒度」**没有**实证答案，别写成定论。
- 有实证的是三条边界：**单轮硬约束 ~3 条**（#9）、**按需分解优于预先极细分解**（#7）、**多轮会遗忘早先约束**（#12）。

---

## 3. 约束怎么写才被遵守（正向 / 否定 / 数量 / 格式）

### 3.1 先看基准测的是什么形状

**IFEval（#8，全文）。** 25 类「可验证指令」（verifiable instructions），约 500 个 prompt，每 prompt 含一条或多条。原文示例：「write 450 to 500 words」「your entire output should be in JSON output」「include a title, and put it into two square brackets such as [[ title ]]」。
**关键方法论句子**：它把「可被程序客观验证」当作约束的准入门槛，并明说「very few instructions are 100% verifiable objectively and automatically」——所以它还要用 loose accuracy（去掉首行、去 markdown 标记等变换后再匹配）来减少假阴性。
25 类里**包含一条否定式**：`Forbidden Words — Do not include keywords {forbidden words} in the response.` 也就是说，否定式约束在基准里被当作**可机械判定**的一类，而不是不可测的一类。

**IFBench（#11，全文）。** 对 IFEval 的 25 类做了一个关键的证伪：**模型在这 25 类上过拟合**。原文：「Most models strongly overfit to a small set of verifiable constraints」，因此他们造了 58 条新的、域外的可验证约束；结果「leading models such as GPT-4.1 or Claude 3.7 Sonnet score below 50%」。
**含义**：模型对**见过的约束形状**（字数、关键词次数、大小写、JSON 字段、首尾句）表现好；对没见过的形状（计数、字符/词操作、回抄、字母表循环、回文）表现差。写规范时应优先用「常见形状」。

**FollowBench（#9，全文，§4.3）。** 五类约束：Content（内容限制）、Situation（给定情境/背景）、Style（语气/风格）、Format（结构/呈现）、Example（示例模式跟随，输入里混入噪声示例）。原文结论：**Style 类多数模型表现不错**；**Example 与 Mixed 类最难**，即便 GPT-4 也明显低于其它类；Example 难的原因是模型在噪声示例上的上下文学习能力不足。

### 3.2 否定式约束：有专门证据，而且结论很硬

**Semantic Gravity Wells: Why Negative Constraints Backfire（#13，全文，2026-01 预印本）。** 这是目前最直接回答「不要用 X 为什么不管用」的工作。

- 研究对象就是「do not use word X」形式。数据集 2,500 个单词级 prompt，每个 16 次随机采样（temperature 1.0），共 40,000 次生成。
- 提出 **semantic pressure**（语义压力）= 未加约束时模型生成该禁词的基线概率。违规率与语义压力呈紧密的 logistic 关系：**压力越高，违规率越高**。
- 机制：抑制信号**存在但不够**。失败案例里负向指令只把目标词概率压低 **5.2** 个百分点，成功案例里压低 **22.8** 个百分点。
- 主导失败模式是 **priming failure（占违规的 87.5%）**：指令里**点名禁词**这件事本身激活了目标表示——注意力更多落在禁词出现处而不是 "do not" 上。次要是 **override failure（12.5%）**：第 23–27 层的 FFN 给出 +0.39 的目标概率贡献，压过了前面的抑制。
- 作者给的实践建议：**避免显式点名禁词**；高压力场景只能靠**生成后过滤**，而不是生成时约束。

**必须一起读的限制**（原文自己写的）：全部实验只在 **Qwen2.5-7B-Instruct** 一个开源权重模型上做（28 层，单张 A100），作者明确说「we do not claim universality across all models」。任务也是单词级、单禁词。所以：**「点名禁词会反向激活」是有机制证据的，但把它当成所有模型的普适定律是过度外推。**

**和基准侧的证据合起来看**：IFEval 说明否定式「可判定」，#13 说明「可判定 ≠ 可遵守」。这两件事不矛盾——可机械判定只保证你能测出来它没遵守。

### 3.3 数量与组合

- **FollowBench CSL**：GPT-4/3.5 ≈ 3 条，开源 ≈ 2 条（§2.3）。
- **Multi-IF**：跨轮次遗忘（§2.4）；并且原文指出 `length_constraint` 与 `combination` 两类**在所有语言上错误率都持续偏高**，是「精确控制输出长度」和「文本结构控制」的普遍难点。
- **IFBench**：每个 prompt 只有 1–2 条约束，顶级模型仍 < 50%（#11）。说明**难度的来源不只是条数**，还包括约束形状的稀有度。

### 3.4 InFoBench 的位置

**InFoBench（#10，仅摘要）。** 提出 DRFR（Decomposed Requirements Following Ratio）指标：把复杂指令拆成更简单的判据，再逐项判断是否满足；基准含 500 条指令、2,250 个分解后的问题，覆盖多类约束；结论是 DRFR 比传统整体打分更可靠。
**它证明的是评测方法，不是写法**。但它给了一个可迁移的设计原则：**把「做没做到」拆成一条条可独立判定的问题，比让评判者给一个整体分更可靠**——这正是「验收标准写成勾选项」的学术对应物。

### 3.5 本节可用结论

1. 约束要写成**可机械判定的形状**（#8）；形状越常见越好（#11）。
2. **否定式显式点名禁词会反噬**（#13，单模型机制证据）；能改成「用 Y 代替 X」就改。
3. 单轮硬约束控制在 **~3 条**以内（#9）；跨轮要重复注入（#12）。

---

## 4. 长文档的位置效应

### 4.1 原始结论

**Lost in the Middle（#14，全文）。** 两个任务：多文档问答（把答案所在文档放在不同位置）与合成 key-value 检索。结论：

- 性能呈 **U 形**：相关信息的放在**最前**（primacy bias）或**最后**（recency bias）最好，放在**中间**最差；对显式长上下文模型同样成立。
- 量级：GPT-3.5-Turbo 多文档 QA「can drop by more than 20%」；在 20 篇和 30 篇设置的最差位置，性能**低于完全不给文档的 closed-book 水平（56.1%）**。
- 与上下文长度的交互：Flan-UL2 在它训练时的 2048 token 窗口内，位置造成的 best-worst 差距只有 **1.9%**；超过训练窗口后开始出现中间塌陷。说明位置效应与「超出训练长度」强相关。
- 指令微调能缓解但消不掉：MPT-30B 指令微调把 best-worst 差距从近 10% 降到约 4%。
- GPT-4（8K）在 500 例上绝对分更高，但**仍是 U 形**。
- 论文给的评测主张：要声称模型能稳健使用长上下文，必须展示性能**对相关信息位置不敏感**（best/worst 差距小）。

### 4.2 2025 年的复现/修正：更糟，不是更好

**NoLiMa（#15，仅摘要）。** 针对 needle-in-a-haystack 类评测的一个漏洞：问题和 needle 之间有字面重叠时，模型可以靠字符串匹配蒙过去。NoLiMa 让问题与 needle **几乎没有词汇重叠**，必须做潜在关联推断。结果：13 个宣称 ≥128K 的模型里，**在 32K 长度上 11 个掉到短上下文基线的 50% 以下**；GPT-4o 从 99.3% 掉到 69.7%；**带推理能力或 CoT 的模型也救不回来**。

**currency 判断**：`as_of: 2026-11-22`，`currency: recent`。#14 的 U 形结论**没有被推翻**；#15 说明在去掉字面匹配的更容易任务上，长上下文的实际可用长度比宣传的短得多。我在 arXiv 上还搜到 2026 年关于位置偏差的理论工作（例如以「Lost in the Middle at Birth」为题的稿件），但**我只看到标题，未读，不作为证据**。

### 4.3 对「要求写在开头 vs 中间 vs 结尾」的可操作含义

**有论文直接支持的：**
- 关键信息不要**只**出现在长文档中间（#14 的 U 形；#15 说明长上下文实际更弱）。
- 文档越短、越接近模型训练长度，位置效应越小（#14 的 Flan-UL2 2048 窗口内 1.9%）。

**属于我的推论（`我的解释`，不是论文结论）：**
- 把「本轮必须满足的约束」放在**开头**，并在**结尾**再复述一次——这是把信息放到 U 形的两个高点。
- 长计划文档里，每条任务应当**独立可读**（不依赖上文指代），因为中段信息本就容易被忽略。
- 「结尾复述一次」的具体收益没有论文量化过；#14 只证明了**位置**影响，没有测「同一信息出现两次」。

---

## 5. 自我验证不可靠 → 外部判定

这一节是整个插件设计里证据最一致的一节：**四篇独立工作，方向相同。**

### 5.1 「自己检查自己」在推理任务上是负收益

**Huang et al.（#16，全文）。** 区分了两种设置：**intrinsic self-correction**（不给任何外部反馈，模型自己判断对错并改）与带 oracle 标签的自我纠正。

- 带 oracle 标签时确实提升（复现了前人结果）。
- **去掉 oracle 标签后，「after self-correction, the accuracies of all models drop across all benchmarks」**——所有模型、所有基准都下降。
- 换了多种 feedback prompt 也一样：\"without the use of oracle labels, self-correction consistently results in a decrease in performance\"。
- 机制：GSM8K 上 GPT-3.5 有 **74.7%** 的情况保持原答案；在会改的那些里，**把对的改成错的**比把错的改成对的更常见。
- 与前人工作的差异被点明：前人（含 Self-Refine 一类）的提升来自 (a) 用了 oracle 标签决定何时停，(b) 初始 prompt 本身不够详细，反馈里补上了任务要求。
- 等算力比较：多智能体 debate 的表现**不如同响应数的 self-consistency**，作者认为所谓「debate」的收益其实是「self-consistency」。
- **对本文最重要的两句**：其一，把要求写进初始 prompt 比放进反馈 prompt 更好——「an appropriate comparison would be to directly and explicitly incorporate these requirements into the prompt for generating initial responses」。其二，有外部反馈时自我纠正是有效的，并点名**单元测试 / 代码执行器是「perfect verifier」**（「when the problem description clearly specifies the intended code execution behavior, e.g., with unit tests, the code executor serves as the perfect verifier」）。

**这条几乎就是 round-loop 的设计说明**：验收标准要写进**当轮开场**，不要留给「做完自己检查一下」；判定要靠执行结果。

### 5.2 Self-Refine 的正面结果与它为什么不可直接搬

**Self-Refine（#17，仅摘要）。** 同一模型依次扮演生成者、反馈者、修订者，不需要训练。7 个任务（对话生成到数学推理），GPT-3.5/ChatGPT/GPT-4 上人类与自动指标都更偏好修订后的输出，**平均约 +20% 绝对提升**。

**怎么和 #16 对齐**：两篇不矛盾，测的不是同一件事。#17 的多数任务有「可评价的产出质量」（风格、可读性），#16 专测**有唯一正确答案的推理**。并且 #16 明确指出 #17 那类提升里有一部分来自「初始指令信息不足，反馈补上了指令」——这恰恰说明**把要求前置**才是有效的那一半。

**对写规范的用处**：可以让模型「按验收标准自查」，但不要指望它「自己发现做错了」。自查的作用是**对照一份外部给定的标准**，不是对照自己。

### 5.3 有外部验证器时，收益几乎是白给的

**Stechly & Kambhampati（#18，全文）。** 三个有形式化正确性判定的域：Game of 24、Graph Coloring、STRIPS 规划。用 GPT-4，最多 15 轮迭代。结论：

- **自评时性能「立刻崩塌」**（原文图 2 说明：「when the LLM itself is used as a verifier, performance collapses immediately」）。
- **sound verifier 下性能单调上升**到某个渐近线。
- 消融：把「critique 的内容」全部去掉，只用 sound verifier 告诉它对/错（甚至只重复原 prompt 直到通过），**仍保留大部分收益**——原文「merely re-prompting with a sound verifier maintains most of the benefits of more involved setups」。也就是说，**关键在判定信号是否 sound，不在反馈写得多丰富**。
- 直接对比 ToT：150 次直接采样 + sound verifier 达 **70%**，与 ToT 报告的 **74%** 相当，而成本低得多。

### 5.4 2025 年的机制补充：模型看不见「自己的」错

**Self-Correction Bench（#19，仅摘要）。** 把同一个错误以两种身份注入：外部（用户给的）与内部（模型自己产的），其余上下文完全相同。测 14 个开源非推理模型，发现 **64.5% 的「自我纠正盲点」**：外部错误会改，完全相同的内部错误不改。原因追溯到后训练数据里缺少「纠错」序列；用 5,306 条这样的轨迹微调就能把盲点降低 76.0%；只在输出后追加一句 \"Wait\" 就能降 89.3%。
**含义**：模型「没发现自己错了」不是知识不足，是**激活问题**——而且这个激活对「自己产的错」系统性失效。

### 5.5 这一节的结论

| 主张 | 证据 | 强度 |
|---|---|---|
| 让模型自己判断「做完了/做对了」不可信 | #16（全文，多基准下降）、#18（全文，崩塌）、#19（摘要，64.5% 盲点） | **强**（三篇独立、方向一致） |
| 有 sound 外部判定时，迭代确实提升 | #18（全文，单调上升）、#16（全文，明确指出执行/单测是完美验证器） | **强** |
| 判定信号「是外部给的」比「反馈写得多详细」更重要 | #18（消融，全文） | 中强（单篇，但消融做得很干净） |
| 自查仍有价值，但只能是「对照给定标准」 | #16 §5 的反面论证 + #17 的正面结果 | 中（需要综合两篇，属我的解释） |
| 「清单哈希 / 命令退出码」这类机械判定比模型自述可靠 | 由上三条推出 | 中强（推论，非某篇原文直接测过「哈希」） |

---

## 6. 先追问再动手值不值

### 6.1 正面证据

**ClarifyGPT（#20，仅摘要）。** 代码生成前先做「代码一致性检查」判断需求是否含糊；含糊就生成**定向澄清问题**，拿到回答后重写需求再生成。人工评估（10 名参与者，MBPP-sanitized / MBPP-ET）：GPT-4 的 Pass@1 从 **70.96% → 80.80%**（MBPP-sanitized）。自动模拟用户回答的大规模评估：GPT-4 四个基准平均 68.02% → 75.75%，ChatGPT 58.55% → 67.22%。

**Ask-before-Plan（#21，仅摘要）。** 提出 Proactive Agent Planning 任务：agent 要**预测自己是否需要澄清**、调工具补齐信息、再出计划；建了同名数据集；指出 LLM 在主动规划上有缺陷，需要「澄清-执行-规划」三个 agent 分工 + 轨迹 tuning 才能做好。
**这条的价值不在数字，在结论方向**：**「什么时候该问」本身是一个需要专门能力的问题**，模型默认做不好。

### 6.2 反面/修正证据（2026，很重要）

**Eliciting Specifications（#22，仅摘要，2026-10 预印本）。** 在 189 个 Verina（Lean 4）规格生成任务上，比较「一次成型」与「先向模拟开发者提问再写规格」，提问预算 k=3 与 k=10。

- **同模型管线是负收益**：Claude Sonnet 4.6 自问自答，两个预算下 strict pass@1 的估计值都是负的。原文：「showing elicitation is not a uniform accuracy booster」。
- **跨模型管线是正收益**：Sonnet 4.6 → GPT-5.6 与 Sonnet 4.6 → Gemini 3.8 Flash 为正；最大 +6.3 个百分点（+12 个任务），到 65.6%。
- 8 个条件里 6 个 compile-conditional 估计为正；失败分析指出 **postconditions 是最大退化来源**。

### 6.3 综合判断

**「先追问」不是无条件的好事。** 有效的前提是：**回答方比提问方知道得更多**（人或另一个更强的模型），或者问题能定位到真正未定的决策点。#22 的同模型负收益，本质上是「模型自己编了一个回答，然后被这个编造的回答带偏」。

**对 round-loop 的直接含义**：插件里「先对话把计划聊清楚」这一步，价值来自**人回答**，不来自模型自问自答。如果想让模型自己补全缺失信息，需要有外部依据（代码库、文档、测试），否则会引入 #22 那类退化。

---

## 7. 格式与语言（Markdown / 编号 / 验收标准 / 中文提示）

### 7.1 Markdown / JSON / 纯文本：有直接证据，但没有「最好」

**Does Prompt Formatting Have Any Impact on LLM Performance?（#24，全文）。** 把**同样的内容**分别排成 plain text、Markdown、JSON、YAML 四种模板（五个组成部分不变：persona、任务指令、示例、输出格式说明、用户问题），在 GPT-3.5 与 GPT-4 的四个版本、六个基准上测。

- GPT-3.5-turbo 在 code translation 任务上因模板不同**最多差 40%**。
- MMLU 国际法子集上，gpt-35-turbo-16k-0613 用 **JSON 比 Markdown 高 42%**（图 1）。
- FIND 数据集上，从 Markdown 换成 plain text 有「dramatic improvement」。
- HumanEval 上 GPT-4-32k-0613 从 JSON 换成 plain text 提升超过（原文数字在正文中被公式替换，只可确认「over …」的量级存在，故此处不给具体数值）。
- 一致性：MMLU 上 GPT-3.5 系列两个模板给出**完全相同回答**的比例低于 0.5，Markdown 与 JSON 之间只有 **16%** 相同；GPT-4 的一致性高于 0.5。
- **没有普适最优格式**：GPT-3.5-turbo **偏好 JSON**，GPT-4 **偏好 Markdown**；跨模型 top 模板的 IoU 常低于 0.2，同子系列内高于 0.7。
- 规模效应：GPT-4 对格式更稳（性能离散度 CMD ≤ 0.043，1106 版 ≤ 0.036），GPT-3.5 的 CMD 从 0.035 到 0.176。

**这条该怎么用**：Markdown 不是「更清晰所以更好」，它只是**一个会显著影响结果的变量**。既然 round-loop 的计划文档格式是固定的，就该**把这个格式当成配置的一部分固定下来，并在换模型时重新验证**，而不是假设它天然更好。

**支撑「格式是危险变量」的第二条证据**：Sclar et al.（#23，仅摘要）——语义等价的格式扰动（分隔符、大小写等）在 few-shot 设置下造成**最多 76 个准确率点**的差异（LLaMA-2-13B）；加大模型、增加 few-shot 示例、做指令微调都**不能消除**这种敏感性；而且格式偏好在不同模型间只有弱相关。作者主张评测应报告一个格式区间，而不是单一格式的点估计。

### 7.2 编号清单 / 验收标准：**没有找到直接实证**

我搜了 arXiv，**没有找到**「把要求写成编号清单」「给 acceptance criteria」比散文式描述的**执行率**更高的对照实验。请把这条当「没有证据」而不是「有弱证据」。

能提供的**间接**材料，以及它们各自证明的其实是什么：

- **FollowBench 的 Format 类约束**（#9，全文）：模型对格式/结构类约束的满足率**相对较高**（原文：多数模型在 Style 类上表现不错；Format 类未见单独的最差报告，但我没有逐表核对 Format 的具体 HSR 数值——**这一点我只能确认趋势，未确认数字**）。这只说明「格式类要求模型相对能遵守」，不等于「编号清单提升执行质量」。
- **IFEval / IFBench**（#8、#11，全文）：清单式、条目化的要求**可被程序判定**，因此可被可靠测量。它证明的是**可测性**，不是**有效性**。
- **InFoBench 的 DRFR**（#10，仅摘要）：把复杂指令拆成原子判据再逐项判定，比整体打分更可靠——这是**评测**方法。
- **Stechly / Huang**（#18、#16，全文）：外部判定信号（sound verifier、单测、执行结果）比模型自评可靠。

**结论**：「写验收标准」的正当性来自**可判定性 + 外部执行**（#16、#18、#10），**不**来自「列表格式本身更好」。#24 甚至提醒格式本身是敏感变量。

### 7.3 few-shot 例子

同样**没有**找到「计划文档里附例子提升 round-loop 执行率」的直接实验。#23 是目前最相关的：few-shot 场景下格式敏感度最大（76 个点），说明「例子怎么排」比「有没有例子」的影响可能更大。**这条属于间接证据。**

### 7.4 中文 / 多语言

**Multi-IF（#12，全文，§4）。** 8 种语言（英、法、俄、印地、意、葡、西、中），每个 3 轮。

- 英文对所有模型都是最高分（Llama 3.1 405B 约 0.85），法语、意大利语紧随其后。
- 原文：「languages with **non-Latin scripts (Hindi, Russian, and Chinese)** generally exhibit **higher error rates**」。
- 中文的具体模式：在 `combination`、`length_constraint`、`startend` 三类上错误偏高；`startend` 在俄语和中文上波动尤其大。
- 跨语言共同难点：`length_constraint` 与 `combination` **在所有语言上错误率都持续偏高**——即「精确控制长度」和「文本结构控制」是普遍弱项，不是中文特有。
- 评测细节（附录）：中文/日文不用空格分词，句号是 `。`；词计数要把 U+4E00–U+9FFF 当汉字处理。**这说明「中文提示吃亏」有一部分是度量问题，不全是模型能力问题。**

**FollowBench-zh（#9，全文，附录）。** 造了中文版（790 条指令，50+ 任务）。结论：几乎所有模型仍然 L1→L5 递减；**GPT-3.5 在中文版上明显弱于 GPT-4，且差距比英文版更大**；反过来，Baichuan2-Chat-7B 与 ChatGLM3-6B 这类**中英混合预训练**的模型，在中文版上**追平甚至超过**同规模的开源英文模型。作者由此强调预训练语料多样性的作用。

**这条合起来的判断（我的综合）**：中文不是先天吃亏，**吃亏在「该模型的中文语料量 + 中文格式约束的训练量」**。同一个模型，英文要求下的约束满足率通常更高；换成中文要求，尤其是字数/句子数/首尾这类**度量型约束**，失败率会上升——而这部分失败有相当比例来自分词与计数约定（#12 附录）。

**可操作**：要求可以用中文写（模型能读懂），但**验收项尽量用与语言无关的机械形式**（文件存在、命令退出码、正则、字段是否出现、条目计数由程序算而不是模型算）。

---

## 8. 有害写法清单

按证据强度从高到低排。**每条都标了是论文结论还是我的推断。**

| 写法 | 证据 | 状态 |
|---|---|---|
| **在约束里点名禁词**（"不要出现 X"） | #13（全文，单模型机制研究）：87.5% 的违规是 priming——点名反而激活；失败时抑制只有 5.2pp vs 成功 22.8pp | **论文结论**（限 Qwen2.5-7B-Instruct、单词级） |
| **一条要求里塞太多硬约束** | #9（全文）：L1→L5 全模型下降；GPT-4/3.5 上限约 3 条，开源约 2 条 | **论文结论**（英文单轮基准） |
| **把约束只写在第一轮，后面不重复** | #12（全文）：IFR 显示已遵守的指令在后续轮被丢掉 | **论文结论** |
| **让模型自己判断「做完了」** | #16（全文，全基准下降）、#18（全文，崩塌）、#19（摘要，64.5% 盲点） | **论文结论**（三篇一致） |
| **用没见过的约束形状**（自造的花式格式） | #11（全文）：模型对 IFEval 25 类过拟合，58 条新约束下 GPT-4.1 / Claude 3.7 < 50% | **论文结论** |
| **任务说明含糊/缺失**导致系统性失败 | #25（仅摘要）：MAST 从 1,600+ 条轨迹、7 个框架归纳 14 种失败模式，聚成 3 类：系统设计问题、智能体间错位、**任务验证**；人工标注 κ=0.88 | **论文结论（但只在多智能体系统语境下）** |
| **把实现细节写死，模型盲从** | 间接：#6（全文）发现换掉 prompt 里的示例计划会导致更大下降，作者据此判断模型靠模式匹配而非推理。**该实验说的是 exemplar，不是「写死实现细节」**，把它推广到后者是**我的解释** | **弱 / 我的解释** |
| **用「适当」「尽量」「合理」这类不可判定措辞** | **没有找到直接实证。** 能说的只有间接：#8 把「可被程序验证」作为约束准入门槛并明说多数指令无法 100% 客观验证；#10（摘要）主张把要求拆成可独立判定的子判据 | **无直接证据** |
| **同时要求模型做太多事** | 与「约束太多」部分重叠（#9、#12）。#25 的「智能体间错位」「任务验证」类别与之相关，但那是多智能体语境 | **中（间接）** |
| **互相冲突的约束** | 未找到专门论文。可参考的做法来自 #11 附录：他们在构造训练数据时「maintain a dictionary of constraint conflicts」来**防止组合出互相矛盾的约束**——这是工程做法，不是实验结论 | **无直接证据** |

**一句总结**：这份清单里，**真正有硬证据的只有四条**——点名禁词、约束过多、跨轮遗忘、信模型自述。「含糊措辞」「写死实现」「约束冲突」这三条在直觉上很对，但我在 arXiv 上没有找到能直接支撑它们的对照实验，不应写成定论。

---

## 9. 给「写计划文档」的可操作规则

证据强度定义：**强** = ≥2 篇独立论文、方向一致，且我读了正文；**中** = 有 1 篇正文证据或 ≥2 篇摘要证据，但适用范围有限；**弱** = 只有间接证据或单一预印本；**仅工程经验** = 没有论文，是我们自己的取舍。

| # | 规则 | 强度 | 依据 |
|---|---|---|---|
| 1 | **验收靠机械判定**：命令退出码、清单哈希、测试结果；不采信模型「我做完了」的自述 | **强** | #16 §3–§6、#18 §3、#19 |
| 2 | **每轮开场重新注入约束清单**，不依赖「上一轮已经说过」 | **强** | #12（IFR） |
| 3 | **一条要求里的硬约束 ≤ 3 条**；超出的拆到别的轮次 | 中 | #9（英文单轮基准，CSL 上限 3） |
| 4 | **不用「不要 X」，改写为「用 Y 代替 X」**；实在要禁止，配合生成后过滤 | 中（机制强、范围窄） | #13（单模型、单词级）；#13 作者自己也建议后置过滤 |
| 5 | **约束写成可机械判定的形状**（字数、关键词、字段、正则、文件是否存在） | 中 | #8、#11 |
| 6 | **优先用常见的约束形状**，别自造花样 | 中 | #11（58 条新约束下顶级模型 < 50%） |
| 7 | **关键要求放开头，结尾复述一次**；长文档中段不要放唯一的关键信息 | 中 | #14（U 形）、#15（长上下文更弱）。「复述一次」= 我的解释，未量化 |
| 8 | **计划文档要短**；越接近模型训练长度，位置效应越小 | 中 | #14（Flan-UL2 2048 窗口内 1.9%） |
| 9 | **每条任务独立可读**，不依赖上文指代 | 弱 | 由 #14 位置效应外推，无直接实验 |
| 10 | **模糊需求先问人**；人回答后再落计划 | 中 | #20（正）、#21（该不该问本身是能力）、#22（同模型自问自答为负收益） |
| 11 | **不要把「先聊」交给模型自问自答**；澄清必须有外部信息源 | 中 | #22（2026 预印本，8 个条件里同模型全负） |
| 12 | **分解按需进行**：先给粗步骤，执行不下去再拆 | 中 | #7（摘要，+28.3/+27/+33） |
| 13 | **不要假设「拆细了就更简单」** | 中 | #6 附录 A.2（规划复杂度对 LLM 不成立） |
| 14 | **计划文档格式固定，并随模型版本一起记录/复验** | 中 | #24（40% 波动、16% 一致性）、#23（76 个点） |
| 15 | **中文写要求可以，但度量交给程序**（字数、条目数、首尾句） | 弱 | #12（中文在 length_constraint/startend 上错误偏高；含分词/计数问题）、#9 附录（zh 差距与语料相关） |
| 16 | **不要指望模型自查发现错误**；自查只能对照外部给定的清单 | 中 | #16 §5、#17 与 #16 的差异分析（我的综合） |
| 17 | **禁止使用「适当」「尽量」「合理」** | 弱 | **无直接论文**；来自 #8 的可验证性论证与 #10 的分解判据，属间接推理 |
| 18 | **一条消息只交代一件事** | 仅工程经验 | 与 #9/#12 方向一致，但没有「一次交代几件事」的对照实验 |

**如果只能记住三条**：规则 1（机械判定）、规则 2（每轮重注入）、规则 4（别点名禁词）。

---

## 引用

> 定位写成「节 / 表 / 图 / 小节」，因为用的是 arXiv HTML 版，没有页码。venue 只在能确认时给出。

**#1** Plan-and-Solve Prompting: Improving Zero-Shot Chain-of-Thought Reasoning by Large Language Models. Wang et al., 2023. arXiv:2305.04091（ACL 2023）。**证据：仅摘要。**

**#2** Least-to-Most Prompting Enables Complex Reasoning in Large Language Models. Zhou et al., 2022. arXiv:2205.10625（ICLR 2023）。**证据：仅摘要**（SCAN 99% vs 16% 出自摘要）。

**#3** ReAct: Synergizing Reasoning and Acting in Language Models. Yao et al., 2022. arXiv:2210.03629（ICLR 2023）。**证据：仅摘要**（ALFWorld +34%、WebShop +10% 出自摘要）。

**#4** Self-Discover: Large Language Models Self-Compose Reasoning Structures. Zhou et al., 2024. arXiv:2402.03620（ICML 2024）。**证据：仅摘要**（+32%、10–40× 算力出自摘要）。

**#5** Tree of Thoughts: Deliberate Problem Solving with Large Language Models. Yao et al., 2023. arXiv:2305.10601（NeurIPS 2023）。**证据：仅摘要**（Game of 24 4%→74% 出自摘要）。

**#6** On the Planning Abilities of Large Language Models: A Critical Investigation（PlanBench）. Valmeekam et al., 2023. arXiv:2305.15771（NeurIPS 2023）。**证据：全文**，用到的位置：§1 与 §4（~12%、Blocksworld 34%、Mystery Blocksworld 1/600 与 0/600、CoT 无效、换 exemplar 导致更大下降）、§5（LLM-Modulo、VAL 回灌）、附录 A.2（规划复杂度对 LLM 不成立）。

**#7** ADaPT: As-Needed Decomposition and Planning with Language Models. Prasad et al., 2023. arXiv:2311.05772（NAACL 2024）。**证据：仅摘要**（+28.3%/27%/33%、「importance of multilevel decomposition」出自摘要）。

**#8** Instruction-Following Evaluation for Large Language Models（IFEval）. Zhou et al., 2023. arXiv:2311.07911。**证据：全文（部分）**，用到的位置：§1 与 25 类约束表（含 `Forbidden Words`）、loose accuracy 的定义段、「very few instructions are 100% verifiable」段。

**#9** FollowBench: A Multi-level Fine-grained Constraints Following Benchmark for Large Language Models. Jiang et al., 2023. arXiv:2310.20410（ACL 2024）。**证据：全文**，用到的位置：§1 的四条主要观察、§4.2（L1–L5 递减、CSL 上限 3/2）、§4.3（Style 易、Example/Mixed 难）、附录（FollowBench-zh：790 条、GPT-3.5 中文版差距更大、中英混合预训练模型追平）。

**#10** InFoBench: Evaluating Instruction Following Ability in Large Language Models. Qin et al., 2024. arXiv:2401.03601。**证据：仅摘要**（DRFR、500 条指令 / 2,250 个分解问题出自摘要）。

**#11** Generalizing Verifiable Instruction Following（IFBench）. Pyatkin et al., 2025. arXiv:2507.02833。**证据：全文**，用到的位置：§1 与 §2（「strongly overfit」、58 条新约束、GPT-4.1/Claude 3.7 < 50%）、附录（constraint conflicts 字典、约束类别细分）。

**#12** Multi-IF: Benchmarking LLMs on Multi-Turn and Multilingual Instructions Following. He et al., 2024. arXiv:2410.15553。**证据：全文**，用到的位置：§4 结果（o1-preview 0.877→0.707）、IFR（指令遗忘率）小节、多语言分析小节（非拉丁脚本、中文在 combination / length_constraint / startend 上偏高）、附录（中文分词与词计数约定）。

**#13** Semantic Gravity Wells: Why Negative Constraints Backfire. 2026. arXiv:2601.08070（**v1 预印本，未见同行评审**）。**证据：全文**，用到的位置：§1（2,500 prompts / 40,000 采样、5.2pp vs 22.8pp、87.5% priming / 12.5% override）、实验设置（Qwen2.5-7B-Instruct、28 层、单 A100）、讨论（避免点名禁词、后置过滤）。

**#14** Lost in the Middle: How Language Models Use Long Contexts. Liu et al., 2023. arXiv:2307.03172（TACL 2024）。**证据：全文**，用到的位置：§2.3（U 形、>20% 下降、20/30 篇最差低于 closed-book 56.1%）、§3（位置与长度交互）、§4（Flan-UL2 2048 窗口内 1.9%、MPT 指令微调 10%→4%、GPT-4 仍 U 形）。

**#15** NoLiMa: Long-Context Evaluation Beyond Literal Matching. Modarressi et al., 2025. arXiv:2502.05167。**证据：仅摘要**（11/13 模型 32K 时低于基线 50%、GPT-4o 99.3%→69.7% 出自摘要）。

**#16** Large Language Models Cannot Self-Correct Reasoning Yet. Huang et al., 2023. arXiv:2310.01798（ICLR 2024）。**证据：全文**，用到的位置：§3（intrinsic 自纠后全模型全基准下降；GSM8K 74.7% 保持原答案）、§4（debate 不如等预算 self-consistency）、§5（要求写进初始 prompt 更好）、§6 讨论（执行器/单测是 perfect verifier；对前人工作的批评）。

**#17** Self-Refine: Iterative Refinement with Self-Feedback. Madaan et al., 2023. arXiv:2303.17651（NeurIPS 2023）。**证据：仅摘要**（7 任务、平均约 +20% 绝对提升出自摘要）。

**#18** On the Self-Verification Limitations of Large Language Models on Reasoning and Planning Tasks. Stechly et al., 2024. arXiv:2402.08115。**证据：全文**，用到的位置：§1（研究设计与 sound verifier 对照）、§3 实验与图 2（自评时「performance collapses immediately」、sound verifier 下单调上升）、消融段（去掉 critique 内容仍保留大部分收益）、附录 A.3（150 次采样 + sound verifier 达 70%，ToT 74%，含成本对照）。

**#19** Self-Correction Bench: Uncovering and Addressing the Self-Correction Blind Spot in Large Language Models. 2025. arXiv:2507.02778。**证据：仅摘要**（14 个模型、64.5% 盲点、5,306 条轨迹 −76.0%、\"Wait\" −89.3% 出自摘要）。

**#20** ClarifyGPT: Empowering LLM-based Code Generation with Intention Clarification. Mu et al., 2023. arXiv:2310.10996（FSE 2024）。**证据：仅摘要**（70.96%→80.80%、68.02%→75.75%、58.55%→67.22% 出自摘要）。

**#21** Ask-before-Plan: Proactive Language Agents for Real-World Planning. Zhang et al., 2024. arXiv:2406.12639。**证据：仅摘要。**

**#22** Eliciting Specifications: When Does Interactive Clarification Help? 2026. arXiv:2610.22382（**v1 预印本**）。**证据：仅摘要**（189 个 Verina 任务、k=3/10、同模型负收益、Sonnet→GPT-5.6 最大 +6.3pp 至 65.6%、8 个条件 6 个为正、postconditions 是最大退化来源——全部出自摘要）。

**#23** Quantifying Language Models' Sensitivity to Spurious Features in Prompt Design（or: How I learned to start worrying about prompt formatting）. Sclar et al., 2023. arXiv:2310.11324（ICLR 2024）。**证据：仅摘要**（76 个准确率点、加大模型/增加 few-shot/指令微调不能消除、跨模型格式偏好弱相关 出自摘要）。

**#24** Does Prompt Formatting Have Any Impact on LLM Performance? He et al., 2024. arXiv:2411.10541。**证据：全文**，用到的位置：§1 与 §3.2（code translation 最多 40%、图 1 的 MMLU 国际法 JSON vs Markdown 42%）、§4.2（一致性 <0.5、Markdown 与 JSON 仅 16% 相同）、§5.2（GPT-3.5 偏 JSON、GPT-4 偏 Markdown、IoU <0.2 vs >0.7）、附录 D.2（CMD 数值）。

**#25** Why Do Multi-Agent LLM Systems Fail?（MAST）. Cemri et al., 2025. arXiv:2503.13657。**证据：仅摘要**（1,600+ 条轨迹、7 个框架、κ=0.88、14 种失败模式 / 3 类（系统设计、智能体间错位、任务验证）出自摘要）。

---

### 附：这份文件**不能**回答的问题

1. **「Markdown 比散文更好」**——没有证据；#24 只是说格式会影响结果，且 GPT-4 偏好 Markdown。
2. **「编号清单提升执行率」**——没有找到任何对照实验。
3. **「验收标准让模型更愿意完成」**——没有证据。验收标准的正当性来自「可判定」，不是「有激励」。
4. **「中文提示一定更差」**——不成立。#12/#9 都显示差距与**语料和度量约定**有关，中英混合预训练的模型在中文上可以追平。
5. **「计划长度有一个最优值」**——没有。只有「单轮硬约束 ≈3 条」这个间接边界（#9，英文单轮）。
