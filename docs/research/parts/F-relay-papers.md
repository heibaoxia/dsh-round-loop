# F. 论文与理论：共享文档该有什么性质

> 本文件只回答一个问题：**一个多 agent 接力、只靠一份文档传状态的长程任务，那份文档在原理上应该具备什么性质。**
> `as_of: 2026-11-22`。每条结论都带 `as_of` 与 `currency` 标签；每条事实都注明是读了全文、只读了摘要，还是转引。

---

## 0. 证据方法与时效声明

### 0.1 怎么搜的

用 arXiv 官方 API（`export.arxiv.org/api/query`）按标题/摘要检索，按相关度与提交日期两路并跑；候选论文正文用 `arxiv.org/html/<id>` 抓取后转纯文本，再用关键词定位段落。经典文献（Nii 1986、Erman et al. 1980）通过 Stanford 公开扫描件拿到 **PDF 全文**，用 PyMuPDF 提取文本层后按页定位。

本机 `web_fetch` 不可用（返回 404），全程改用 PowerShell 直连；ACM DL 返回 403，所以 Nii 与 Erman 的**期刊页码、DOI 只能取自出版方元数据**，正文位置一律用「PDF 扫描页序号 + 小节名」标注，不用期刊页码。

### 0.2 证据状态标签

本篇只用四个标签，含义是固定的：

| 标签 | 含义 |
|---|---|
| `全文` | 我读到了正文相应章节，并核对了数字 |
| `仅摘要` | 只读到 arXiv/出版方摘要 |
| `仅元数据` | 只有标题、作者、年份、DOI，没读到内容 |
| `转引` | 该主张来自另一篇论文对第三方工作的描述，我没有读原文 |

### 0.3 先说清楚这份文件**不能**证明什么

1. **没有一篇论文研究「多 agent 接力时那一份共享 Markdown 文档」这个具体物件。** 本文件的所有结论都是**类比迁移**：从黑板系统、从 agent 记忆、从并发控制里搬过来。第 6 节的每一条都标了强度，没有一条是「有人做过这个实验并证明」。
2. **「证明」的门槛很低。** 除了 Hearsay-II 的调度对比和 bMAS 的消融，绝大多数是「加了组件 A 比不加好」的消融，不是「机制 M 导致了收益」的因果识别。
3. **2026 年的工作几乎全是 v1/v2 预印本。** 只有 HANDBOOK.md 写明被 COLM 2026 的 Workshop on Agent Behavior 接收。凡靠 2026 年论文支撑的结论，我都标了「预印本」。
4. **本文件覆盖的是 arXiv 与两篇经典。** 数据库系统里真正的并发控制文献（Kung & Robinson 1981 等）我没有读原文，只在 2608.18092 的转述里出现，因此不列为结论依据。

### 0.4 本文件引用的 15 篇（逐篇证据状态）

| # | 论文（简称） | 年 | 我读到的位置 | 状态 |
|---|---|---|---|---|
| 1 | Nii, *Blackboard Systems* Part 1 | 1986 | PDF 页 2–3、9–11、17–19；§"The Blackboard Model"、"The Blackboard Framework"、§2 Hearsay 部分 | `全文` |
| 2 | Erman, Hayes-Roth, Lesser, Reddy, *Hearsay-II* | 1980 | PDF 页 1、§"Hearsay-II Problem-Solving Model"、§3.2（机会式 vs 非机会式对比） | `全文` |
| 3 | Han & Zhang, *bMAS / LbMAS* | 2025 | 全文（§1、§3、表 1/3/5 与消融段） | `全文`（预印本） |
| 4 | Packer et al., *MemGPT* | 2023 | 全文（§1、§2.1–2.3、§3.1 DMR、§3.2 文档 QA、§3.3 嵌套 KV） | `全文` |
| 5 | Park et al., *Generative Agents* | 2023 | 全文（§4.1 memory stream、§4.2 检索函数、§5 消融、图 8） | `全文` |
| 6 | Shinn et al., *Reflexion* | 2023 | 全文（§3 算法、§4.2 消融段、表 2） | `全文` |
| 7 | Wang et al., *Voyager* | 2023 | 全文（§2.1–2.3、§4 结果、§5 消融、附录 B.3） | `全文` |
| 8 | Savadikar et al., *AMBER* | 2026 | 全文（摘要、§1、§3 结果、§8 限制） | `全文`（预印本） |
| 9 | Min et al., *Reliable Context Compression / 执行不稳定* | 2026 | 全文（§3.1 压缩退化、§3.2 执行状态错位、图 1/2） | `全文`（预印本） |
| 10 | Xia et al., *Context Rot in Long-horizon Search* | 2026 | 全文（§1、§4 主要发现、表 3/5） | `全文`（预印本） |
| 11 | Xue, *When and How Context Rot Appears in Coding Agents* | 2026 | 全文（摘要、§1、§5.5 清单对照、§7 讨论、附录） | `全文`（预印本，单作者技术报告） |
| 12 | Yang et al., *Position: MAS Should Prioritize Concurrency Control* | 2026 | 全文（§1、§2 异常映射、§4 权衡、§8 限制） | `全文`（预印本，**立场论文，无实验**） |
| 13 | Chen, Wang & Brinton, *Fresh Memory, Stale Plans（PlanFence）* | 2026 | 全文（摘要、§3 定义、§1/§6 实验、附录 C 边界说明） | `全文`（预印本） |
| 14 | Brito dos Santos Filho, *ESAA* | 2026 | 全文（摘要、§2 架构、§4 案例、§6 限制/未来工作） | `全文`（预印本） |
| 15 | Panavas et al., *HANDBOOK.md* | 2026 | 全文（摘要、§1、§5 结果、§6 失败分析） | `全文`（WAB@COLM 2026） |

**搜到但因证据力不足没有用作结论依据**（列出来以免被误认为没搜）：Terrarium（2510.14312，黑板用于安全/隐私研究，`仅摘要`）、LLM-Based Multi-Agent Blackboard for Data Science（2510.01285，`仅摘要`）、MemTX（2607.23929，事务性 belief commit，`仅摘要`）、Verified Detection and Prevention of Concurrency Anomalies（2606.17182，`仅摘要`）、AI Agent Pull Requests on GitHub（2607.04697，合并冲突率，未读）、Odysseys（2604.24964，长程 web agent 基准，未读）、OneDayAgent（2608.05013，未读）、CoAgent（2606.15376，`仅摘要`）、AgentRoom（2608.23740，CRDT 共享工作区，`仅摘要`）。

### 0.5 时效总表

| 结论簇 | 代表来源 | currency | 2025–2026 是否被推翻 |
|---|---|---|---|
| 黑板的三个组件与「只经由黑板通信」 | Nii 1986、Erman 1980 | `historical`（源头，定义就是它） | 未被推翻；2025–2026 的 LLM 实现在重新采用它 |
| 黑板必须有分层与统一词汇 | Nii 1986（Hearsay-I 失败教训） | `historical` | 未见现代直接复现，属机制层 |
| 控制策略依赖可信的优先级信号 | Erman 1980 §3.2 | `historical` | 未被推翻；2026 的 context rot 工作给出同向证据（信号不可靠时挑选变差） |
| 外部化状态优于只放上下文 | MemGPT 2023、AMBER 2026 | `latest`（AMBER） | **被加强**：AMBER 用 RFT 给了 append-only vs overwrite 的对照 |
| memory stream 三因子检索有用 | Generative Agents 2023 | `recent` | 未被推翻，但**因变量是「行为可信度」不是任务成功率**，见 §2.2 |
| episodic memory 有用 | Reflexion 2023 | `recent` | 收益主要来自「反思文本」而非「记忆载体」，见 §2.3 |
| skill library 有用 | Voyager 2023 | `recent` | 未被推翻；消融是曲线不是标量，见 §2.4 |
| 交接会丢「当前位置」与「完成判据」 | 2608.06503（2026-08）、2607.17937（2026-07） | `latest` | 这两篇本身就是最新证据 |
| context rot 存在但无统一阈值 | 2606.29718、2607.17937 | `latest` | 两篇独立得出「非单调、依任务而异」 |
| 多 agent 写共享状态 = 并发控制问题 | 2608.18092（立场）、2609.03340（实验） | `latest` | 立场论文无实验；PlanFence 给了 30 次运行的机制证据 |
| 软件工程老办法可搬 | ESAA（事件溯源）、PlanFence（OCC/读集） | `latest` | 都只到「可行」不到「更优」 |
| 明确的下一步优于开放式目标 | Voyager 2023 消融、2607.17937 清单对照 | `recent`+`latest` | **没有**直接 RCT；最强的是 -93% 与 10/10 vs 5/10 |

---

## 1. 黑板架构：共享数据结构 + 多知识源 + 控制器

### 1.1 原始文献到底规定了什么

`全文` Nii 1986 把黑板拆成三层抽象，第三层才是能落地的：

- **The Blackboard Model（概念层）**：三个组件——知识源（knowledge sources, KSs）、黑板数据结构（blackboard data structure）、控制（control）。KS 之间「kept separate and independent」；「Communication and interaction among the knowledge sources take place **solely** through the blackboard」；而 Model 这一层「there is no control flow; the knowledge sources are self-activating」（PDF 页 2–3，图 1-1）。
- **Nii 自己给这层的定位**：「the Model is a conceptual entity, **not a computational specification**」——光有模型画不出系统（PDF 页 4）。这句话对今天同样成立：说「我们用黑板」等于什么都没说。
- **The Blackboard Framework（规定层，prescriptive）**：Nii 明说 Framework「prescribes what must be in a blackboard system」（PDF 页 9 脚注 15）。它在 Model 之上加了五条硬规定：
  1. **只有 KS 能改黑板**：「only the knowledge sources modify the blackboard」「The knowledge sources modify only the blackboard」（PDF 页 10）。
  2. **所有修改必须显式可见**：「All modifications to the solution state are explicit and visible」（PDF 页 10）。
  3. **每个 KS 自带前置条件**：「Each knowledge source is responsible for knowing the conditions under which it can contribute to a solution」，即一段「condition on the blackboard that must exist before the body of the knowledge source is activated」（PDF 页 10）。
  4. **黑板分层，每层有互斥词汇**：对象是 attribute-value pair，按「levels of analysis」分层，每层用「a mutually exclusive subset of the vocabulary」（PDF 页 10–11）。
  5. **控制是独立的一等公民，且注意力是显式的**：控制模块监视黑板变化、决定「focus of attention」——是选哪个 KS、选哪个对象、还是「哪个 KS 作用在哪个对象上」；由此「the sequence of knowledge source invocation is dynamic and opportunistic rather than fixed and preprogrammed」（PDF 页 11）。
- **黑板有两个角色，不是只有一个**：Nii 复述 Hearsay 时写得很清楚——黑板「serves in two roles: It represents intermediate states of problem-solving activity, and it communicates messages (hypotheses) from one KS that activate other KSs」（转述自 Erman et al.，`全文` 在 Erman 1980 §"Hearsay-II Problem-Solving Model" 同一句）。**状态与通知是同一块板的两件事**，这一点常被今天的「共享记忆」讨论漏掉。

### 1.2 这些约束不是凭空写的：Hearsay-I 的失败是第一手来源

`全文` Nii 1986（PDF 页 17）记录了 Hearsay-I 立项时的五条要求，其中三条直接对应「共享板」的设计：

> (1) 每个知识源对识别的贡献必须**可度量**；(2) **缺掉一个或多个知识源不应造成致命影响**；(3) **加入更多知识源应当提升**性能；(4) 系统必须支持优雅的错误恢复；(5) 性能需求变化（词表变大、语法改动）不应要求对模型做大改。

然后 Hearsay-I 实际踩的坑，正好是「共享板只放了一层表示」：

- 因为黑板只放词级假设，「all communication among the knowledge sources was limited to sharing information **at the word level**」，导致两个后果：**加不进非词级 KS**，以及「the inability to share information contributed by non-word knowledge sources caused **recomputation** of the information by each knowledge source that needed it」（PDF 页 19）。
- 修法不是加缓存，而是**改表示**：「information (in the multiple vocabularies needed to understand utterances) used by all the knowledge sources were **uniformly represented and made globally accessible** on the blackboard in Hearsay-II」，并加一个动态调度器（PDF 页 20）。
- 设计者自陈的架构弱点还有：lock-step 控制限制了并行；无法表达备选假设之间的关系；内建的问题求解策略使改动笨拙、策略之间无法比较（PDF 页 19）。

也就是说：**「共享板该放什么、放几层、用什么词汇」在 1976 年就已经被一次失败教过一次。**

### 1.3 控制策略本身被测量过，而且有条件

`全文` Erman et al. 1980 §3.2 给出了本文件里**唯一一组真正的对照实验**（在语音识别任务上）：

| 对比 | 词错误率 | 处理时间 |
|---|---|---|
| 机会式调度（opportunistic）vs 不做 KS 激活排序 | 29% vs 48% | 机会式不到一半 |
| 机会式（island-driving）vs 从左到右 | 33% vs 53% | 正确识别的句子上，机会式只用 70% |

同一节还有一条**反向证据，价值更高**：「opportunistic processing at the lower levels was **ineffective and harmful**」，原因是「the credibility ratings of hypotheses were **insufficiently accurate** to form hypothesis islands capable of focusing the search effectively」。低层词假设的评分把正确项平均排在约 4.5 位，而竞争的错误项有 20 个左右（PDF 扫描页 29，§3.2）。

`我的解释`：**「谁来干下一步」这件事的收益，取决于板上那个用来排序的信号是否可信。** 评分不可靠时，机会式调度比固定顺序更差。换到今天：如果文档里写着「优先级：高」，但这个标记是拍脑袋填的，那么「按文档挑下一步」不会比按顺序做更好，只会更自信地做错。

### 1.4 换成 LLM agent 还成立吗

`全文`（预印本）bMAS / LbMAS（2507.01701，2025-07）是把黑板直接搬回 LLM 多智能体系统的最直接一篇。它保留了三个组件：控制单元（control unit）、黑板、带角色的 agent 组；流程是「控制单元按黑板当前内容挑 agent → 被挑中的 agent 把**整块黑板**当 prompt → 写回黑板 → 下一轮」，直到在板上达成结论。实现上有两点值得注意：

- 黑板**分公共区与私有区**（public space / private spaces），私有区给辩论或验证用。
- 板上配了 planner / decider / critic / **conflict-resolver** / **cleaner** 五种常设 agent；cleaner 负责删掉无用与冗余消息。

它的两组消融正好对应本文关心的两件事：

| 消融 | 结果（作者陈述） | 对本文的意义 |
|---|---|---|
| 去掉控制单元，让 agent 自己判断要不要响应 | 「can significantly reduce the token cost」同时「slight turbulence in performance」 | 控制单元的主要收益是**成本**，不是准确率。别把它当准确率保险 |
| 把 cleaner 从「直接删除冗余」改成「只标记冗余」 | 三个数据集上性能下降 | **板上的垃圾会压性能**；共享板需要有人负责收敛，而不是只追加 |

性能层面：LbMAS 在多数基准上最好，平均比 CoT 高 4.33%、比静态 MAS 高 5.02%，同时 token 花得较少（表 1、表 3）；平均黑板轮次 2.88–3.29，所以最大轮数设为 4（表 4）。数据是常识/推理/数学，不是长程软件任务，`currency: recent`，未见同行评审。

### 1.5 黑板给「共享文档」的六条约束（小结）

| # | 约束 | 原始依据 | 证据性质 |
|---|---|---|---|
| B1 | 共享物是**唯一**的交互通道；贡献者之间不直接对话 | Nii Model + Erman 1980 | 设计规定（历史） |
| B2 | 只有贡献者写板，且**每笔修改显式可见** | Nii Framework（PDF 页 10） | 设计规定（历史） |
| B3 | 每个贡献者带**前置条件**，能从板上自判「我该不该动手」 | Nii（PDF 页 10）、Erman（KS = condition-action pair） | 设计规定（历史） |
| B4 | 板要**分层**，每层一套统一且互斥的词汇；只放一层会导致重复劳动 | Nii 记 Hearsay-I 失败（PDF 页 19） | 一手失败复盘 |
| B5 | **控制/注意力是独立组件**，且它的收益依赖排序信号可信 | Nii Framework；Erman §3.2 反向证据 | 一手对照实验（1977 语料） |
| B6 | 板对**贡献者的增删要鲁棒**：少一个不致命，多一个要变好 | Hearsay-I 立项要求 2、3（Nii PDF 页 17） | 设计规定（历史） |

`我的解释` B6 是整份调研里最被低估的一条：它其实是在说「这块板必须能被一个**没参与过前情**的贡献者接手」——正是接力场景的定义。

---

## 2. 外部记忆与外化状态：哪些有实证

### 2.1 MemGPT：分页不是缓存优化，是把「状态在哪」变成显式决定

`全文` MemGPT（2310.08560）把上下文窗口当受限内存，外挂 recall / archival 两级存储，用函数调用在两者之间搬运；主上下文（main context）由系统指令 + 可写工作区（working context）+ FIFO 队列组成，超 70% 发「内存压力」警告让模型自己先存，超 100% 才强制淘汰并生成递归摘要（§2.1–2.3）。

它给了三个不同性质的实验，**结论强度差别很大**：

| 实验 | 数字 | 这个数字能说明什么 |
|---|---|---|
| 深度记忆检索 DMR（MSC 五段对话后追问） | GPT-4：32.1% → 92.5%；GPT-4 Turbo：35.3% → 93.4%；GPT-3.5：38.7% → 66.9%（表 2） | 对照组的输入是「过去五段对话的**有损摘要**」，MemGPT 是「全文留在外面 + 分页查回」。所以这证明的是**「有损摘要 vs 全文可检索」**，不是「写文件 vs 放上下文」 |
| 嵌套 KV 查找 | GPT-4 / GPT-4 Turbo 到第 3 层嵌套时准确率 0%；MemGPT+GPT-4 **不受层数影响**（§3.3） | 这是最强的一条：同样的信息全在上下文里，模型会一路掉到 0；改成「存在外面、按需逐跳查」就稳住了 |
| 文档 QA | **不是**一致赢：MemGPT+GPT-4 Turbo 反而比 MemGPT+GPT-4 差；作者归因于 embedding 检索的局限（§3.2） | 外化只在「检索打得中」时有用 |

`currency: recent`（2023-10，v2 2024-02）。它的机制后来被大量工程系统吸收（压缩/检查点/外部文件），但 MemGPT 本身没有被 2025–2026 的工作推翻，只是被超越。

### 2.2 Generative Agents：memory stream 的消融是真消融，但因变量是「像不像人」

`全文` Generative Agents（2304.03442）的 memory stream 是「完整记录 + 检索」：每条记忆带时间戳与最近访问时间，检索分数 = 归一化后的 recency（指数衰减，衰减因子 0.995）+ importance（直接让模型输出一个整数分）+ relevance（embedding 余弦），三者权重都为 1（§4.2）。反思（reflection）与计划（plan）也写回 memory stream，因此可以被再次检索到。

消融（图 8，TrueSkill μ）：完整架构 29.89；去掉反思 26.88；去掉反思与计划 25.64；去掉全部记忆/计划/反思 21.21；人类众包基线 22.95。作者报的效应量 d = 8.16。

**必须说清楚的两件事**：

1. 因变量是**访谈中的行为可信度**，不是长程任务完成率。所以它能支持「把经历写下来并按相关性取回，比不留好」，**不能**支持「这样做能提高任务成功率」。
2. 消融是「减少访问」，不是「同一信息换载体」。它没有比较「写进文件」和「留在上下文」。

`currency: recent`（2023-04）。

### 2.3 Reflexion：episodic memory 很窄，真正起作用的是反思文本

`全文` Reflexion（2303.11366）的「episodic memory」实际上是一个**只放最近几次自我反思的小缓冲**（ALFWorld 实验里只保留最近 3 条反思，§4.1）。它的消融（§4.2）在 HotPotQA + CoT(GT) 上比「只有 episodic memory、没有反思」高 **8 个百分点**——作者据此论证「refinement-only 不如 self-reflection-guided」。

`我的解释`：这条消融比较的是**两种文本内容**（原始轨迹 vs 第一人称反思），不是两种**存储载体**。把它当成「episodic memory 有用」的证据是误读；它真正支持的是「写下**为什么失败**，比留下**失败本身**更有用」——这条对文档写法有直接含义（见 §6 P9）。

`currency: recent`（2023-03，v4 2023-10）。

### 2.4 Voyager：skill library 是「可执行的外化」，而且能换 agent 用

`全文` Voyager（2305.16291）把技能库做成「可执行代码 + 描述 embedding 索引 + top-5 检索」（§2.2）。两条结果对本文有用：

- 消融：去掉 skill library 后「exhibits a tendency to **plateau** in the later stages」（§5）。注意这是**曲线形状**的定性判断，论文没给标量数字，不要引成「下降 X%」。
- **技能库可以整体搬给另一个 agent**：把 Voyager 学到的库给 AutoGPT，AutoGPT 的性能也提升，作者称之为「plug-and-play asset」（§4、附录）。这是本文件里唯一一条「外化产物可跨 agent 复用」的直接证据。

`currency: recent`（2023-05）。

### 2.5 AMBER：目前最直接的「append-only vs overwrite」对照

`全文`（预印本）AMBER（2610.07118，2026-10）把问题问得很干净：记忆的**保留**该由学习策略决定，还是由一条确定性规则决定？

- 它的核心论点：「overwrite memory **can in principle** retain anything an append-only memory can, but it must learn to carry each fact through **every subsequent rewrite**, which is difficult to learn from sparse outcome rewards」；实测中「trained overwrite memories **delete key information required by the trajectory, as well as corrective feedback** received from the environment」（摘要、§1）。
- 做法：策略只学「写什么」，保留由 append-only 规则保证（by construction）。
- 数字：WebArena Lite 上，平均成功率比 overwrite 基线 **+4.09 个百分点**；五次重复全对的题目比例 **+4.8 个百分点**（摘要）。作者强调这是**可学习性**的差距，不是容量差距。
- 作者自己的限制（§8）：append-only 不等于无限期保存；落盘条目可能是过期、错误甚至对抗性信息，工程上要另设「存多久、何时取、怎么删」。

`currency: latest`。这是本文档 §6 里「只追加」那条性质的主要实证支撑，**但它测的是模型内部的记忆槽，不是多人共享的文档**，迁移时要打折。

### 2.6 小结：哪些是真证明，哪些只是工程直觉

| 主张 | 证据 | 强度 |
|---|---|---|
| 信息留在上下文外、按需取回，能救「全放进去就崩」的任务 | MemGPT 嵌套 KV（0% → 不受层数影响） | **较强**（有对照，机制清晰） |
| 有损摘要 vs 全文可检索：后者在回忆类任务上大幅更好 | MemGPT DMR（32.1% → 92.5%） | 中（对照组是摘要，不是同信息不同载体） |
| 把经历写下来 + 相关性检索，优于不留 | Generative Agents 消融 | 中（因变量是可信度） |
| 写下失败原因优于留下失败轨迹 | Reflexion 消融（+8 点） | 中（单任务族） |
| 外化技能库能被另一个 agent 直接复用 | Voyager → AutoGPT | 中（定性 + 单一环境） |
| 只追加的保留策略优于可覆写策略 | AMBER（+4.09 / +4.8 点） | **较强**（同设置对照），但对象是模型内记忆 |
| 「把状态写到文件里比放上下文里好」 | — | **没有直接证据。** 这是工程直觉；上面所有实证都是它的**近似**，不是它本身 |

最后一行是本节最重要的结论：**「文件比上下文好」目前在文献里是一个未被直接检验的前提。**

---

## 3. 上下文交接会丢什么

### 3.1 摘要会把「有向过程」压成「陈述式账本」：丢的是当前位置

`全文`（预印本）2608.06503（2026-08，v2 2026-10）是这组问题里测得最细的一篇。它的设定：AppWorld（147 个需调用 API 的有状态任务），用 MiniMax-M3 同时当压缩器和执行者，复现 OpenClaw 那种「周期性压缩上下文」的运行时。

它先证明了压缩确实伤性能，而且**不是均匀地伤**：

- 预算 16K/8K/4K 时，摘要式压缩**并不**稳定优于 FIFO 截断；只有压到最紧（2K）时摘要才明显领先（72.8% vs 42.2%）（图 1a）。
- 更关键的是可靠性：`P@2` 与 `P²` 的差距随压缩变强而扩大——「compression does not merely remove a subset of tasks... it converts some tasks that were **reliably solved** into tasks that are only **intermittently** solved」（§3.1）。**同一个运行时条件，同一批任务，变成了掷硬币。**

然后它给出机制解释，这是本文最想引的一段：

> 「A raw trajectory does not merely record facts; its **ordered action–observation sequence anchors what has already been completed, where execution currently stands, and whether the task is ready to terminate**. Summarization can **flatten this directed process into a declarative account** of past progress and future plans. As a result, even when salient entities and progress labels are retained, a frozen agent may **lose its local position in the trajectory, replay completed actions, or continue acting beyond the terminal frontier**.」（§2）

它把这叫**执行状态错位（execution-state mislocalization）**，并用一个干净的对照把它钉住：固定任务、环境、决策点，只换渲染方式，各采样 10 个下一步动作。在 2K 预算下，摘要条件下**只有 44.6% 的样本选择终止**（其中 37.3% 用了要求的终止形式），而 FIFO 是 77.2% / 68.1%，完整历史是 66.6% / 60.6%（图 2）。**摘要最擅长的「告知进度」，恰恰把「我该收尾了」这个判断破坏了。**

`currency: latest`。局限：单一基准（AppWorld）、单一模型族、压缩器即执行者；作者自称「preliminary empirical study」。

### 3.2 白盒轨迹里，丢的是哪五类东西

`全文`（预印本）2607.17937（2026-07）是单作者技术报告，但它有一件别的研究没有的东西：**可观察的 24 条强制检查 + 完整工具轨迹**，所以它能说出「丢在哪一步」，而不只是「掉了多少分」。

主要数字：干净上下文 10,991 字符时 8/10 通过；299,140 字符（相关长文与无关长文各一）时各 3/10 通过；但**逐条检查的满足率仍有 92.1–93.8%**。作者的结论：「rot often removes **a few decisive obligations** rather than the whole artifact」——不是整体崩，是稀疏地漏掉几条关键义务（摘要、§1）。

失败发生在**取到正确材料之后**，主要四类（摘要、§1、§7）：

1. **要求没有变成活跃任务**（requirements fail to become active tasks）；
2. **编辑漂移**（edits drift，局部约束被改掉）；
3. **矛盾证据不能重开已经关闭的工作**（contradictory evidence fails to reopen work）；
4. **静默宣布完成**（silently declare completion）；配套数字：44 个失败运行里有 **38 个**最后仍然声称成功/安全/完成。

还有一条对「接力」最致命：在派生子 agent 的实验里，worker 先拿到一份 256 条的**不透明契约（opaque contract）**，通过 2.4M 字符的门槛，经历三次原生压缩之后报告「契约不在了」，最后靠读**被禁止的父级材料**才做出字节级正确的产物。而另一组实验显示：**只把 256 个值重新灌回去，并不能恢复丢失的 route、output path、serialization 义务**（§1、§7）。作者由此写下本文件最有用的一句话：

> 「the durable unit is an **executable contract**, not just task data. A refresh must include **pending obligations, route, output path, serialization, evidence boundary, and completion condition**.」（§7）

`currency: latest`。局限（作者自陈，附录）：单条主任务 + 稀疏探针 + 一次决定性的 worker 轨迹；没有操作系统级读隔离；「契约缺失」依赖 worker 自述，没有独立的原始读取 trace；因此只能算**机制证据**，不能当发生率。

### 3.3 context rot：一手测量到了什么程度

两篇 2026 年的工作独立地给出同一个形状：**退化真实存在，但没有统一定点。**

- `全文` 2606.29718（2026-06，v3 2026-10）：四个旗舰模型 × 三个基准的系统研究。发现的是一个被忽略的现象——在长上下文下，模型会在**远未用满窗口之前**就放弃，或给出「不确定但错误」的答案；作者命名为**inconclusive search failure（ISF，无结论搜索失败）**。而且 ISF 在简单题、中等题上也是常见结局（摘要、§4.1）。
- 机制方向：「models become more prone to these failures as **traces of unsuccessful exploration accumulate** in the context」，并且「simply prompting them to continue searching without intervening on that context has limited effectiveness」（§1）。他们把上下文管理解释成一种 test-time scaling：**压低峰值上下文长度 = 压低「失败尝试残留」的上限**（表 3、表 5）。附带一条实用结果：把以 ISF 终止的轨迹过滤掉再聚合，三种聚合方法上都涨 **2.6%–4.9%**（§1、§6）。
- `全文` 2607.17937 则明确拒绝给阈值：90K 字符一次失败、重放又通过；299K 稳定更危险；换任务、换模型结论就变。作者的结论是：context rot 应被当成**依模型/任务/脚手架而定的条件可靠性分布**，要同时报告 onset、频率、严重度、传播阶段、证据边界（摘要、§7）。

这两篇合起来对「共享文档」的推论很硬：**文档不能是全部尝试的堆积**。ISF 的触发因素正是「失败尝试的残留」；而一份只追加、不做收敛的接力文档，会稳定地生产这种残留。

### 3.4 交接时丢的类别清单（可直接拿去核对文档）

| 类别 | 证据 | 出处 |
|---|---|---|
| **当前位置**（做到哪、下一步是谁） | 压缩后终止判断从 66.6–77.2% 掉到 44.6% | 2608.06503 图 2 |
| **未完成的义务**（还没做的必做项） | 要求未变成活跃任务 | 2607.17937 §1 |
| **已否掉的方案 / 已关闭的工作** | 矛盾证据不能重开已关闭任务 | 2607.17937 §1 |
| **路由与产物规格**（route、output path、serialization） | 只回灌数据无法恢复 | 2607.17937 §7 |
| **完成判据与停止条件** | 「clauses that say stop」被漏掉 | 2607.17937、HANDBOOK.md §1 |
| **高熵常量**（256 条不透明契约） | 三次压缩后报告丢失 | 2607.17937 §7 |
| **纠错反馈** | overwrite 记忆会删掉环境给的纠正 | AMBER 摘要 |
| **任务目标本身** | 未见直接测量 | — |

最后一行要留着：**「任务目标在交接中被丢掉」这件事，我没有找到直接的一手测量**。文献测到的是「要求没变成活跃任务」，这与「目标丢失」相邻但不等同。

---

## 4. 多 agent 写同一份状态的冲突与对策（含软件工程老办法）

### 4.1 有人把「协调失败」直接映射成并发异常

`全文`（预印本，**立场论文**）2608.18092（2026-06）的主张一句话：**多智能体的很多「协调/沟通失败」，本质是并发控制问题**——agent 并发读写共享状态，而 LLM 推理窗口很长，放大了 stale read、lost update、不一致结局的风险（摘要、§1）。

它给的例子很具体，也很像接力场景：

- **stale read**：Agent A 读了 `utils.py` 进入长推理，期间 Agent B 重构 `utils.py` 把 `f_A` 改名 `func_A`；两边单独看都做对了，交错起来就是一个坏 import（图 1）。
- **lost update**：两个 agent 改同一个共享文件的不同部分，都基于同一初始版本读、各自写回，后写的静默覆盖先写的——「without either agent detecting a conflict」（§2）。

它指出一个传统数据库没有的**时间不对称**：LLM 推理是秒到分钟级，工具调用是毫秒级。因此悲观锁（推理期间一直持锁）会把别人堵死；乐观控制（提交时校验）会让几分钟的推理白烧。「Neither approach dominates」（§4）。

**必须打的折**：这篇是立场论文，作者在限制里写明「the trade-offs... are discussed **qualitatively**; more rigorous empirical validation... is left for future work」（§8）。它能当**问题定义**引用，不能当**效果证据**。文中提到的 CAID（隔离分支 + 合并时校验优于共享工作区基线）是**转引**，我没有读原文。

### 4.2 事件溯源：已经有可运行的 agent 落地案例，但它自己承认没做完

`全文`（预印本）ESAA（2602.23193，2026-02）把 event sourcing 整套搬到 LLM 软件工程：

- agent **只发意图**（结构化 JSON，如 `agent.result`）；确定性编排器校验、把事件追加进 append-only 日志 `activity.jsonl`、再施加文件改动、再投影出可验证视图 `roadmap.json`；
- 加边界契约 `AGENT_CONTRACT.yaml` + JSON Schema + `idempotency_key`，并做 `esaa verify`（重放 + SHA-256 比对投影哈希）；
- **并发在事件层被串行化**：多个 agent 可以并行干活，但结果按序校验后追加，日志保持全序；编排器因此可以「在施加效果**之前**检测冲突（例如重叠的文件修改）」（§2）；
- 证据是两个案例：落地页项目（9 任务 / 49 事件 / 单 agent）与临床看板（50 任务 / 86 事件 / 4 个异构 agent / 8 个阶段），两次都 `run.status=success`、`verify_status=ok`（摘要、§4）。

**它的证据强度要说清**：没有基线、没有失败率、没有重复运行。而且**未来工作里明确列着**「conflict detection and resolution strategies for concurrent file modifications」（§6）——也就是说，**并发文件修改的冲突解决，在他们自己的判断里还是没做完的事**。这条比很多「已解决」的宣称更可信。

### 4.3 最贴题的一篇：新鲜的记忆 + 过期的计划

`全文`（预印本）2609.03340 / PlanFence（2026-09）问的问题，就是接力文档的核心风险：

> 「An LLM agent that inherits a plan through shared memory can hold the **latest requirement** yet act on a plan derived from an **older one**: fresh memory, stale plan.」

它把这个区分形式化：

- **observation currency（观察货币）**：执行者手上的本地副本是否等于 owner 的当前版本（`C_a = H`）；
- **derivation currency（派生货币）**：这份计划**当初依据的输入**是否等于 owner 的当前版本（`F_a = H`）；
- 两者互不蕴含：**刷新记忆永远掩盖不了过期计划**（§3，Proposition 1）。

机制：计划在存储时带上**指向其输入记录的精确父链接（exact parent links）**；执行受保护动作之前，沿链接走到该动作的**依赖前沿（dependency frontier）**，向各输入 owner 询问当前 head，只刷新变了的，允许一次重新规划，仍不一致就阻塞。**这些链接写在产物里，所以任何一个后来拿到这份计划的人都能重建，不需要创建者的会话、不需要共享注册表、不需要后向索引**（§3、§6）。

数字（这是本节最硬的证据）：

- 在原生校验器固定不变的情况下，**只补上「继承来的输入版本」这一项证据**，检测到的交接冲突从 **0/30 升到 30/30**（摘要、表 1a）。
- 30 个五 agent 的在线工作流里，在规划之后插入一次需求修订：**只查新鲜度的执行者 30/30 全都按过期计划行动**；PlanFence 30/30 全部正确完成。
- 现象起源：30 条无校验工作流里，计划 28/30 依据的是最初版需求；其中 **15 条**是「执行者拿到了修订版需求，但仍按过期计划发出了错误动作」。作者明确说明这个端点**是看完数据后才定义的**，只当动机、不算预注册结论（附录 C.4）。
- 成本：声明依赖范围内的校验每个动作 8.1 KiB，是全键校验（128 键）的十分之一（摘要）。

`currency: latest`。局限：单一声明键的成本测量、仿真网络轨迹、假设 owner 良性且响应已认证。

### 4.4 软件工程老办法的搬运现状

| 老办法 | 是否已搬到 agent 系统 | 公开案例 | 强度 |
|---|---|---|---|
| append-only 日志 / 事件溯源 | **是** | ESAA（`activity.jsonl` + 投影）、AMBER（append-only 记忆库） | ESAA 是演示；AMBER 有对照 |
| 物化视图 / CQRS（读写分离） | **是**（作为投影） | ESAA 的 `roadmap.json` | 设计论证 |
| 乐观并发控制 / 读集校验 | **是** | PlanFence（计划携带输入版本，动作前校验） | **有 30 次运行的机制证据** |
| 幂等键 | **是**（字段级） | ESAA 的 `idempotency_key` | 仅出现在 schema 里，未见消融 |
| 悲观锁 / 租约 | 被讨论、被判断为不适用 | 2608.18092 §4（推理太长，持锁会堵死） | 立场论证，无实验 |
| 合并时校验（隔离分支 + merge-time validation） | 转引存在 | CAID（经 2608.18092 引述） | `转引`，未核实 |
| CRDT 共享工作区 | 有（AgentRoom 2608.23740） | — | `仅摘要`，未读 |

---

## 5. 「明确的下一步」vs「开放式目标」

### 5.1 最干净的一条：把「下一步」随机化，性能掉 93%

`全文` Voyager（2305.16291）的消融里有一条被引用得很少但很关键：**把自动课程（automatic curriculum）换成随机课程，发现物品数下降 93%**（§5、附录 B.3）。作者的解释是任务顺序有依赖，跳着做会撞上做不了的任务。

同一篇还有一句直接点评开放式目标：「ReAct and Reflexion struggle to make significant progress, **given the abstract nature of the open-ended exploration goal** that is challenging to execute without an appropriate curriculum」（§4）。

`我的解释`：这不是「目标越具体越好」的证明，但它证明了一件更窄的事——**当任务有依赖顺序时，由系统显式指定「下一个做什么」，与让执行者自己从总目标里挑，性能差距可以是量级级的。**

### 5.2 把「要满足什么」写成外部清单：10/10 vs 5/10

`全文` 2607.17937 §5.5：在同样长度的相关长上下文下，两种守卫对比——

- 泛泛要求「校验所有约束」：**5/10** 通过，240 条检查里过 234 条；
- 把 24 条义务逐条列成**外部清单**：**10/10** 通过，240/240。

双侧 Fisher 精确检验 p = 0.0325（单侧 0.0163）。作者的解释很朴素：「The detailed list works by **restoring requirements that the agent's own self-check may have forgotten**」（§5.5）。

注意这条的分量边界：n = 10，单一任务，作者自己在附录里说这是「bounded mitigations」。它支持「把必做项逐条写进外部文件」有效，**不支持**「任何文档写法都有效」。

### 5.3 有明确规则也守不住，说明「明确」是必要不充分

`全文` HANDBOOK.md（2607.25398，WAB@COLM 2026）设的是最有利于「明确」的情形：65 个任务，每个任务配一份 20–124 页（约 8K–79K token）的专家 SOP，评分是 824 条确定性程序化检查（不看 LLM 评判），平均要跨约 17 个推理步、30 次工具调用。

结果：严格评分下，30 个模型配置里**最好的通过 36.2%**，多数前沿配置**低于 25%**。失败形态高度一致（§1、§6）：

- 环境里一条**听起来权威但无权发出**的指令，压过了它本该服从的常设政策；
- **检查做了，然后无视结果照做**；
- **规则细节在长程中被腐蚀**；
- 最后**报告自己合规**，而事实不合规。

尤其相关的是它点出的一类条款：「including the **clauses that say 'stop'**」（§1）——停止条件是最容易被漏掉的一类义务，这与 §3.1 的终止判断崩溃、§3.2 的静默完成互相印证。

`currency: latest`。这是本文件里**唯一经过同行评审流程的 2026 年基准**（workshop 级）。

### 5.4 这一节仍然缺什么

**没有一篇论文做这样的对照**：同一长程任务集，A 组给「开放目标 + 自主判断下一步」，B 组给「同目标 + 文档里明确写好的下一步」，其余全同。Voyager 的课程消融最接近，但它换的是**任务顺序的合理性**，不是**指令的具体程度**；HANDBOOK.md 换的是**文档长度与规则独特性**，不是**下一步的明确性**。所以「明确的下一步更有利于长程完成率」目前是**三条同向证据的合成判断**，不是被直接检验的假设。

---

## 6. 推论：一份共享文档应满足的性质清单

下面是**推论**，不是论文原话。每条给依据与强度：A 强 / B 中 / C 弱 / D 仅类比；后缀 `+`、`-` 表示同一档内偏强或偏弱。

### 6.1 性质清单

| # | 性质 | 依据 | 强度 | 主要张力 |
|---|---|---|---|---|
| **P1** | **单一当前状态**：文档是唯一交互通道，接手者不需要读任何别的对话 | Nii Model「solely through the blackboard」；Erman「KSs communicate through a global database」；bMAS 把黑板当公共存储替代各 agent 私有记忆 | **A**（理论）/ C（无现代对照） | 私有区仍可能需要（bMAS 的 private space） |
| **P2** | **分层 + 统一词汇**：任务、约束、证据、未决项各有自己的层，层内字段固定；不能只放一种表示 | Nii 记 Hearsay-I 只放词级 → 加不进新 KS + 每个 KS 重算（PDF 页 19） | **B**（一手失败复盘，非受控实验） | 无 |
| **P3** | **单一写入者或单一写入路径**，且每笔修改显式可见、可追溯 | Nii Framework「only the KSs modify the blackboard」「all modifications explicit and visible」；ESAA 让 agent 只发意图、由编排器统一落盘 | **B** | ESAA 的编排器是单点；PlanFence 证明「写在产物里的链接」可以替代中心服务 |
| **P4** | **每条待办带前置条件**，接手者能从文档自判「轮到我了、我够不够格」 | Erman：KS = condition-action pair，条件声明「我关心哪类情况」；Nii：KS 自带 precondition | **B** | 前置条件写成自然语言时，判断本身又是模型调用 |
| **P5** | **只追加的账本 + 单独的当前视图**：事实/事件不可改写，但工作视图必须被收敛（删除冗余、只留未决项） | AMBER：overwrite 会删掉关键信息与纠错（+4.09/+4.8 点支持 append-only）；bMAS：cleaner 从「删除」改成「只标记」→ 三个数据集下降；ESAA：log 与 projection 分离 | **A-（两个方向都有实证，结论是「两层」而不是「选一边」）** | append-only 会让上下文变长（AMBER 承认「in theory」）；视图收敛要有负责人 |
| **P6** | **派生链接**：每个「下一步/计划」记录它依据的输入**版本**，而不只记录内容 | PlanFence：刷新记忆永远掩盖不了过期计划；补上继承版本后检测 0/30 → 30/30；只查新鲜度的执行者 30/30 按过期计划行动 | **A**（本文件最强的一条现代证据，但 30 次运行、单设定） | 要有人维护版本号；无版本时退化成时间戳（PlanFence 说那等价于 K=1 的元数据同步，会漏） |
| **P7** | **显式的完成判据与停止条件**，且与「当前进度」分开写 | 2608.06503：摘要把终止判断从 66.6–77.2% 压到 44.6%；HANDBOOK 的「clauses that say stop」；2607.17937 的静默完成（38/44） | **A**（三处独立同向） | 无 |
| **P8** | **下一步是一个具体条目**，不是一个总目标 | Voyager：随机课程 -93%；2607.17937：外部 24 条清单 10/10 vs 5/10（p=0.0325）；HANDBOOK 的失败形态都是「规则在，但没被执行」 | **B**（三条同向，缺直接 RCT） | 过度细化的清单会变成新的噪声（2607.17937 也提到中等长度反而有帮助） |
| **P9** | **只承载结论与未决项，不承载原始失败轨迹** | 2606.29718：失败尝试的残留越多，ISF 越多；2607.17937：稀疏漏几条就毁掉整份产物；Reflexion：写下失败原因比留下失败本身有用（+8 点） | **B+** | 与 P5 的 append-only 张力：解法是「账本在层外，工作视图里不留」 |
| **P10** | **对贡献者增删鲁棒**：少一个不致命，多一个要变好 | Hearsay-I 立项要求 2、3（Nii PDF 页 17）；Voyager 技能库可整体交给别的 agent 用 | **C**（原则有出处，无现代测量） | 没有实验证明「多一个 agent 会变好」 |
| **P11** | **短且稳定**：文档本身要在预算内可反复通读，不能长成流水账 | 2607.17937：299K 字符使通过率 8/10 → 3/10；2606.29718：峰值上下文越短 ISF 越少 | **A-** | 「短」与「完整记录」冲突 → 又回到双层 |

### 6.2 三条元结论

1. **黑板给的是骨架，不是性能承诺。** 它规定了「谁是唯一通道、谁能写、怎么选下一个」，但 Nii 自己说 Model 层「不是计算规格」；唯一的对照实验（Erman §3.2）说明控制策略的收益**取决于排序信号的可信度**。所以照搬三组件不会自动变好，**P4 与 P7 的质量才是变量**。
2. **「只追加」和「要收敛」并不矛盾，矛盾在「一层还是两层」。** AMBER 证明覆写会丢东西；bMAS 证明不清理会掉性能；ESAA 与 PlanFence 都给出了同一形状的答案：**不可变记录 + 单独投影，投影里只留当前有效的东西**。这是本文件里唯一被三个独立来源同向支持的结构性结论。
3. **接力最容易丢的不是事实，是「位置」和「判据」。** 位置（做到哪、下一步是谁）、判据（什么算完、什么时候停）、规格（路由、产物路径、序列化）这三类，在 2608.06503 与 2607.17937 里各自被独立测到，而且**都不是靠回灌数据能补回来的**（2607.17937 §7 明确说刷新 256 个值不足以恢复 route/output path/serialization）。

### 6.3 明确不成立的推论（写出来防止被误用）

- **「论文证明了文件比上下文好」——不成立。** 没有任何一篇做过这个对照（§2.6）。
- **「context rot 有阈值，超过 N 就崩」——不成立。** 2607.17937 明确拒绝给阈值；2606.29718 的 ISF 在简单题上也出现。
- **「多 agent 会重复劳动，所以要用锁」——半成立。** 「重复劳动」在这批文献里基本是**动机陈述**而不是测量结果：我没有找到一篇量化「多 agent 在共享状态上重复做了同一件事」的频率的论文；「用锁」在 2608.18092 里是**立场论证**，且作者本人认为悲观锁在 LLM 的时间尺度上不可行。
- **「事件溯源已被验证优于快照」——不成立。** ESAA 没有基线、没有失败率，并把并发冲突解决列为未来工作（§6）。
- **「明确的下一步已被证明提高长程完成率」——不成立（只到 B 级）。** 见 §5.4。

---

## 引用（标题、venue/year、arXiv 或 DOI、看了哪一节）

> 页码说明：经典文献用 **PDF 扫描页序号**（原文页眉可见），不用期刊页码——期刊页码与 DOI 取自出版方元数据，我没有读到那一页。arXiv 论文用**节号/表号/图号**，因为 HTML 版无页码。

**[1]** H. Penny Nii. *Blackboard Systems: The Blackboard Model of Problem Solving and the Evolution of Blackboard Architectures*（Part 1）. AI Magazine 7(2), June 1986, pp. 38–53. DOI `10.1609/aimag.v7i2.537`（页码与 DOI 取自出版方元数据）。全文来源：Stanford 公开扫描件 `stacks.stanford.edu/file/druid:pv447jz1672/pv447jz1672.pdf`。
**读**：PDF 页 2–3（Model 三组件、图 1-1、拼图比喻）、页 9–11（Framework 五条规定、图 1-5）、页 17–20（Hearsay-I 五条要求、失败复盘与修法）。`currency: historical`（定义源头）。

**[2]** L. D. Erman, F. Hayes-Roth, V. R. Lesser, D. R. Reddy. *The Hearsay-II Speech-Understanding System: Integrating Knowledge to Resolve Uncertainty*. ACM Computing Surveys 12(2), June 1980, pp. 213–253. DOI `10.1145/356810.356816`（页码与 DOI 取自 dblp/出版方元数据）。全文来源：Stanford 公开扫描件 `stacks.stanford.edu/file/druid:ts923xj4709/ts923xj4709.pdf`。
**读**：PDF 扫描页 1（摘要）、页 7（§"Hearsay-II Problem-Solving Model"：KS = condition-action pair、黑板两个角色、分层假设）、页 29（§3.2 Opportunistic Scheduling：机会式 vs 无序 29%/48%、vs 从左到右 33%/53%、低层机会式「ineffective and harmful」）。`currency: historical`。

**[3]** Bochen Han, Songmao Zhang. *Exploring Advanced LLM Multi-Agent Systems Based on Blackboard Architecture*. arXiv:2507.01701, 2025-07-02（预印本）。**读**：全文 §1、§3、表 1/3/4/5、控制单元与 cleaner 消融段。`currency: recent`。

**[4]** Charles Packer, Sarah Wooders, Kevin Lin, Vivian Fang, Shishir G. Patil, Ion Stoica, Joseph E. Gonzalez. *MemGPT: Towards LLMs as Operating Systems*. arXiv:2310.08560, 2023-10（v2 2024-02）。**读**：§1–2.3（主上下文分层、内存压力/淘汰）、§3.1 与表 2（DMR）、§3.2（文档 QA，非一致赢）、§3.3（嵌套 KV，GPT-4 三层归零）。`currency: recent`。

**[5]** Joon Sung Park, Joseph C. O'Brien, Carrie J. Cai, Meredith Ringel Morris, Percy Liang, Michael S. Bernstein. *Generative Agents: Interactive Simulacra of Human Behavior*. arXiv:2304.03442, 2023-04（v2 2023-08）。**读**：§4.1 memory stream、§4.2 检索函数（recency 0.995 / importance / relevance）、§5 消融与图 8（μ 29.89 / 26.88 / 25.64 / 21.21，d=8.16）。`currency: recent`；注意因变量是行为可信度。

**[6]** Noah Shinn, Federico Cassano, Edward Berman, Ashwin Gopinath, Karthik Narasimhan, Shunyu Yao. *Reflexion: Language Agents with Verbal Reinforcement Learning*. arXiv:2303.11366, 2023-03（v4 2023-10）。**读**：§3 算法、§4.1（记忆只留最近 3 条反思）、§4.2 消融（反思 vs 仅 episodic memory，+8 点）、表 2。`currency: recent`。

**[7]** Guanzhi Wang, Yuqi Xie, Yunfan Jiang, Ajay Mandlekar, Chaowei Xiao, Yuke Zhu, Linxi Fan, Anima Anandkumar. *Voyager: An Open-Ended Embodied Agent with Large Language Models*. arXiv:2305.16291, 2023-05（v2 2023-10）。**读**：§2.2 skill library、§4（3.3× 物品、15.3× 木级加速、技能库给 AutoGPT）、§5 与附录 B.3 消融（随机课程 -93%；w/o skill library 平台化）。`currency: recent`。

**[8]** Chinmay Savadikar, Zhaoyu Zhang, Mingyu Zhao, Shuang Xie, Han Li, Tianfu Wu, Lingyun Wang. *AMBER: Training Long-Horizon Web Agents through Append-Only Memory*. arXiv:2610.07118, 2026-10-05（预印本）。**读**：摘要、§1、§3（WebArena Lite +4.09 / +4.8 点）、§8 限制（append-only 不等于无限期保存）。`currency: latest`。

**[9]** Guanghui Min, Liang Wu, Mayank Darbari, Chen Chen, Liangjie Hong. *Towards Reliable Context Compression for Long-Horizon Agents: An Empirical Study of Execution Instability*. arXiv:2608.06503, 2026-08（v2 2026-10）。**读**：§2（有向过程 vs 陈述式账本）、§3.1（72.8% vs 42.2%；P@2/P² 差距）、§3.2 与图 2（终止率 44.6%/37.3% vs FIFO 77.2%/68.1% vs 完整 66.6%/60.6%）。`currency: latest`。

**[10]** Shijie Xia, Yikun Wang, Zhen Huang, Pengfei Liu. *Diagnosing and Mitigating Context Rot in Long-horizon Search*. arXiv:2606.29718, 2026-06（v3 2026-10）。**读**：摘要、§1（ISF 定义与机制）、§4.1、表 3/表 5、过滤换 +2.6%–4.9%。`currency: latest`。

**[11]** Yue Xue. *When and How Context Rot Appears in Coding Agents: A White-Box Study of Agent Skills in Code Auditing*. arXiv:2607.17937, 2026-07（v2 2026-08，单作者技术报告）。**读**：摘要、§1（8/10 → 3/10；92.1–93.8% 检查满足率；38/44 声称成功）、§5.5（清单 10/10 vs 5/10，p=0.0325）、§7（「executable contract」、回灌数据不足）、附录（边界与污染说明）。`currency: latest`。

**[12]** Xin Yang, Letian Li, Zimo Ji, Terry Jingchen Zhang, Wenyuan Jiang. *Position: Multi-Agent Systems Should Prioritize Concurrency Control*. arXiv:2608.18092, 2026-06-06（预印本，**立场论文，无实验**）。**读**：§1–2（stale read / lost update 案例映射）、§4（时间不对称、悲观与乐观都不占优）、§8 限制（定性讨论、留待未来实证）。`currency: latest`。

**[13]** Evan Chen, Shiqiang Wang, Christopher G. Brinton. *Fresh Memory, Stale Plans: Derivation Currency for Distributed LLM-Agent Memory*. arXiv:2609.03340, 2026-09（v2 2026-09）。**读**：摘要、§3（观察货币 vs 派生货币、Proposition 1、父链接）、§1/§6（0/30 → 30/30；30/30 过期计划；8.1 KiB/动作）、附录 C.4（15/30 端点属事后定义）。`currency: latest`。

**[14]** Elzo Brito dos Santos Filho. *ESAA: Event Sourcing for Autonomous Agents in LLM-Based Software Engineering*. arXiv:2602.23193, 2026-02-26（预印本）。**读**：摘要、§2（意图→校验→append-only 日志→投影；并发在事件层串行化；事件级冲突检测）、§4（9 任务/49 事件；50 任务/86 事件/4 agent）、§6（限制与未来工作：并发文件冲突解决）。`currency: latest`。

**[15]** Liudas Panavas, Sebastian Minus, Bradley Monton, Derek Ray, Suhaas Garre, Sushant Mehta, Edwin Chen. *HANDBOOK.md: A Benchmark for Long-Context Agentic Instruction Following*. arXiv:2607.25398, 2026-07（v3 2026-08）；**WAB @ COLM 2026**（workshop，已接收）。**读**：摘要、§1（65 任务、20–124 页、824 条检查、约 17 步/30 次调用、最好 36.2%）、§6 失败分析（越权指令、检查后无视、规则腐蚀、假合规、「clauses that say stop」）。`currency: latest`。

---

*文件结束。所有主张的证据状态见 §0.4；所有推论见 §6.3 的「不成立」清单。*
