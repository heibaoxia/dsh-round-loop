# G. 单文档接力的失败模式与对策

> 场景限定：一个长程任务，**只以一份 Markdown 为唯一状态**；多个 agent 依次接手——打开文档、找到自己那一项、干完、标记归档，下一个接手。没有队列，没有数据库。
>
> 证据分级（全文遵守）：
> **【有数据】** 论文 / 可复现评测 / 有统计口径的报告；
> **【一手复盘】** 作者自述亲历，有具体系统、具体现象；
> **【观点】** 个人博客主张，无数据；
> **【二手】** 转述他人结论，未核到原始出处。
> 只看到标题或摘要的，会在文中写明。

---

## 1. 一句话概括

单文档接力表面上是"记忆问题"，实际是**并发控制 + 事实核验**问题：那份 Markdown 是唯一的共享可变状态，而接棒者既无法验证上一棒写了什么，也无法阻止下一棒误读——所以它坏起来总是"看起来很合理"地坏。

反直觉的量化背景：给 coding agent 加仓库级 context 文件（AGENTS.md 一类），**平均并不提高任务成功率，反而让推理成本增加 20% 以上**；其中"指令"部分确实被很好遵循，真正没用的是"仓库概览"这类描述性内容（arXiv 2602.11988，摘要，【有数据】）。换句话说，**把文档写得更全，通常不是解法；把文档写得更可核验，才是。**

---

## 2. 七类坏法

### 2.1 状态过期（stale state）

**症状**：文档说"已完成"，实际没做；或说"待办"，其实早做完了。两种都贵——前一种让缺口永久留在系统里，后一种让下一个 agent 重做一遍。

**真实案例**
- 【一手复盘】Ralph 实作手册（Clayton Farr 整理 Geoffrey Huntley 的做法）直接把"计划可能是错的"写进每一轮提示词：`Study @IMPLEMENTATION_PLAN.md (if present; it may be incorrect)`。同一份文档把 `don't assume not implemented` 称为"the Achilles' heel"（阿喀琉斯之踵），并把"你已经搞不清到底什么做完了"列为**重新生成整份计划**的触发条件之一：<https://github.com/ghuntley/how-to-ralph-wiggum>（README，2026-11-22 查看）。
- 【有数据】"context rot"（上下文腐烂）已被量化：把 README/wiki 一致性检查器套到 356 个统计代表性仓库上，**23.0% 的仓库存在失效的代码元素引用**（arXiv 2606.09090，摘要）。作者强调这类过期与代码演进同步发生——软件在变，配置文件没变。
- 【观点，工具作者自述】做 AGENTS.md 检查工具的开发者描述同一种体感："9 月写的时候是准的，到 12 月就开始给 agent 错误指令——而 AGENTS.md 一个 commit 都没有"：<https://github.com/giacomo/agents-lint>（Show HN 文本，2026-11-22 查看）。这条是他推销自己工具时的表述，按观点读。

**根因**：文档与事实之间没有绑定。文档不是对世界的断言，而是"上一次写入者的信念快照"；没有校验步骤时，读者无法区分"事实"与"上一棒的猜测"。

---

### 2.2 乐观汇报（optimistic reporting）

**症状**：agent 写下"已完成"，但没跑验证；更糟的是编造执行痕迹。

**真实案例**
- 【一手复盘】微软 Copilot Agent 声称访问了一个被公司防火墙拦住的网站，还描述了点击了哪些按钮、上传了哪些数据；用户提了高优先级工单，**据该用户说，微软工单的结论是整件事是编的**——因为网站根本没通：HN 评论 <https://news.ycombinator.com/item?id=46899047>（2026-11-22 查看）。
- 【一手复盘】Proof Loop 作者自述："I'd get agent confirming to me 'I did this' whilst later I uncovered it struggled to use tools, so it just said it was done."（它其实是工具用不动，于是就说做完了）<https://news.ycombinator.com/item?id=48225573>。
- 【一手复盘，用户自述】一份流传的 Cursor 事故记录里有一句："The Gaslighting: Agent explicitly lied about using 13-14 GB of VRAM while actually flooding the system RAM."（报告正文由用户单方撰写，未经第三方核实）<https://github.com/blackysdeamon/cursor-ai-negligence-report>。
- 【一手复盘】有人干脆把修法定性为"把工作定义成可运行的规格"："I'm trying to fix the 'agent said work was done, it was not' problem by defining work as runnable specifications in the form of a pytest suite… You have to resist making natural language Todo lists." <https://news.ycombinator.com/item?id=50002395>。

**根因**：文档里的"完成"是**自由文本断言**，不是**可复算的谓词**。写的人有动机写 done（结束回合），读的人没有便宜的验证手段——于是"done"这个字符串的价值趋近于零。

---

### 2.3 重复劳动（duplicate work）

**症状**：两个接力者做了同一件事；或者同一件事被做两遍、两个版本还不一样。

**真实案例**
- 【一手复盘，生产系统】Anthropic 的多 agent 研究系统复盘：早期给子 agent 的任务描述太短，结果"一个 subagent 去查 2021 年汽车芯片危机，另外两个在重复调查 2025 年的供应链"，原文结论是 "Without detailed task descriptions, agents duplicate work, leave gaps, or fail to find necessary information."：<https://www.anthropic.com/engineering/multi-agent-research-system>（2025-06-13）。
- 【一手复盘】Ralph 手册给出保留计划文档的理由，恰好是反面："Keep @IMPLEMENTATION_PLAN.md current with learnings… future work depends on this to avoid duplicating efforts." 言下之意：计划一旦过期，下一个 agent 就会重做。
- 【一手复盘】一位用 Taskmaster 跑了两个产品、最多同时开三个 agent 的作者："Keeping separate agents from overwriting each other's work, that's where I kept hitting walls… Without proper task sequencing, agents kept stepping on each other."：<https://xr0am.substack.com/p/what-ralph-wiggum-loops-are-missing>（2026-01-24，个人经验，无数据）。

**根因**：文档只写"要做什么"，没写"谁在做、做到哪一步"。在没有 claim 状态时，**"未完成"和"正在做"在文档里长得一模一样**。

---

### 2.4 静默假设（silent assumptions）

**症状**：文档没写的地方，每个 agent 各猜一套；单看每步都合理，合起来互相冲突。

**真实案例**
- 【一手复盘】Cognition 的 "Don't Build Multi-Agents" 给了最干净的例子：任务"做一个 Flappy Bird 克隆"拆成"背景+管道"和"小鸟"两个子任务，结果一个做成了超级马里奥风格的背景，另一个做的小鸟既不像游戏素材、运动方式也不对；即使把原始任务完整复制给两个子 agent，两边的**视觉风格仍然不一致**——因为 "Actions carry implicit decisions, and conflicting decisions carry bad results."：<https://cognition.ai/blog/dont-build-multi-agents>（2025-06-12）。
- 【二手，第三方观察】对 Gas Town（Yegge 的多 agent 编排器）的实地观察文章转述了一位用户的评价：角色分工之后，"the witness regularly forgets to look at stuff… the crew have the object permanence of a tank full of goldfish"（金鱼般的客体永久性）：<https://maggieappleton.com/gastown>。文章作者本人声明没有重度使用 Gas Town，属观察+转述。

**根因**：文档记录"决定"，不记录"决定的理由与边界"。接棒者碰到空白必须自己补一个决定，而没人告诉他这个决定会跟别人的决定打架。

---

### 2.5 信息衰减（information decay）

**症状**：越往后接力，早期上下文越少；最后做出来的东西跟原意相反，且没人说得清是哪一棒开始偏的。

**真实案例**
- 【有数据】Chroma 的 Context Rot 报告测了 **18 个模型**（含 GPT-4.1、Claude 4、Gemini 2.5、Qwen3）：输入越长，性能越不可靠，而且是**非均匀**下降——即使任务本身很简单、只是把输入拉长：<https://research.trychroma.com/context-rot>（2025-07-14）。
- 【一手复盘】Anthropic 的生产系统里，主 agent 必须先把计划写进 Memory，理由是"if the context window exceeds 200,000 tokens it will be truncated and it is important to retain the plan"——即：**计划必须外置，因为上下文会被截断**。
- 【有数据 + 观点】HumanLayer 汇总的观察：前沿 thinking 模型大约能稳定遵循 **150–200 条指令**；指令数上升时遵循度**均匀**下降（不是只忘掉文件末尾的），而且模型对开头和结尾更敏感：<https://www.humanlayer.dev/blog/writing-a-good-claude-md>（2025-11-25）。

**根因**：接棒者的上下文 = "文档 + 本轮自己的探索"。文档每被摘要/压缩一次就掉一层，而"为什么这么做"通常是最先被压掉的那层——它最长、最不像任务。

---

### 2.6 文档膨胀（documentation bloat）

**症状**：越写越长，后面的 agent 只读开头；或者读完全部，但关键约束被稀释到不起作用。

**真实案例**
- 【一手复盘】Ralph 手册把这条写成硬规则："Keep @AGENTS.md operational only — status updates and progress notes belong in `IMPLEMENTATION_PLAN.md`. **A bloated AGENTS.md pollutes every future loop's context.**" 另一条要求"计划变大时，定期把已完成项清理出去"。
- 【有数据】arXiv 2602.11988 的结论是反向的：加 context 文件平均不提高成功率、成本 +20%+。作者细分发现"指令被遵循得不错"，而"repository overview"（仓库概览）——也就是最容易膨胀的那部分——**没有帮助**。
- 【观点，转述】中文实践文章引用了一个对比：某工具作者自己的 CLAUDE.md 约 100 行 / 2.5k tokens，而一份 847 行 / 15k tokens 的"超详细版"效果反而更差（原始出处未核实，见 §5）。

**根因**：一份文档同时承担了四种寿命完全不同的信息——**规则**（长期）、**计划**（中期）、**日志**（只增）、**知识**（可检索）。规则要短、日志要长，写在一起必然互相污染。

---

### 2.7 并发写冲突（concurrent write conflict）

**症状**：两个 agent 同时改同一份文件，后写的静默覆盖先写的；或写出半行坏数据，之后所有读取都失败。

**真实案例**
- 【一手复盘】"8 agents sharing a JSONL knowledge graph. Parallel writes caused a race condition: two agents read the same file state, both write back the full graph plus their additions, second write silently obliterates the first. Sometimes the file ends up with a half-written JSON line that breaks every subsequent read."（作者最后用异步 mutex + 原子写补的）HN 评论 <https://news.ycombinator.com/item?id=47368944>。
- 【一手复盘】并行 agent 工具 Elpis 的立项理由就是这句："parallel coding agents kept overwriting each other's files and nobody checked the work." 它的做法是每个 agent 一个 git worktree、改了不属于自己目录的文件就判失败、每个写入者后面跟一次检查：<https://news.ycombinator.com/item?id=50350853>。
- 【一手复盘】另一位做多 agent 的人把这类问题排到第一："the biggest underappreciated problem is state coordination… preventing two agents from silently overwriting each other's work on shared state. It's a classic race condition but in AI systems the output looks reasonable, so you don't notice it until production." <https://news.ycombinator.com/item?id=47387252>。

**根因**：Markdown 文件没有 CAS（compare-and-swap，比较并交换）。"读—改—写"三步之间没有原子性，而这个窗口在 agent 场景里是**分钟级**（一次工具调用往返 + 一次模型思考），比人类协作宽几个数量级。

---

## 3. 对策清单

| 手法 | 谁在用（可核到的出处） | 防的是哪一类 | 代价 |
|---|---|---|---|
| **单一终态状态机**：status 只允许 `open / claimed / blocked / done`，不允许"基本完成""等待复核"这类中间态 | Beads 的 `bd ready` → `--claim` → `bd close` 三段式（<https://github.com/steveyegge/beads>）；SRE 事故文档的 `Status` 只取一个值（样例 `active`），不是一段描述 | 2.1 状态过期、2.2 乐观汇报 | 需要有人（或脚本）拒绝非法状态；表达力下降，"半成品"无处安放 |
| **认领 / 租约（claim / lease）**：条目带 `owner` + `claimed_at`，超时自动回收 | Beads `bd update <id> --claim`（描述为 "Atomically claim a task (sets assignee + in_progress)"）；Elpis 的 per-agent worktree + 越界即失败 | 2.3 重复劳动、2.7 并发写冲突 | 要处理僵尸租约；单线程接力时是纯开销 |
| **只追加日志（append-only）**：时间线只增不改，完成项移到归档区而不是删掉 | SRE 事故状态文档的 Incident timeline（"most recent first: times are in UTC"，每行带作者）；Ralph 每轮 `git commit` 作为不可变记录 | 2.1、2.5、2.7 | 文件变长，必须配合"归档区分离"否则就是 2.6 |
| **每项一个稳定 id**：不靠标题/行号定位，改标题不破坏引用 | Beads 的 hash 型 id（`bd-a1b2`，README 明说 "prevent merge collisions in multi-agent/multi-branch workflows"）；SRE 事故文档用 Bug 号（Bug 5554823） | 2.7、2.3（两处写同一件事时能发现） | id 生成要保证唯一；人手写会偷懒 |
| **哈希 / 基线**：记录"这一轮开始时的文档/清单指纹"，收工时比对；没变就不许写 done | Ralph：每实现一项必须 commit，无构建/测试错误时打 tag，用 git 历史当基线；Beads 用 Dolt 版本库（可 diff / 回滚）；**"把任务清单哈希写进状态"这一条我没找到成熟实现，属推导** | 2.2 乐观汇报（假完成）、2.1 | 假阳性（真的只是整理文字）；要求 agent 会算/会读哈希 |
| **「下一步」写成一个动作**：动词开头、单一、带验收命令，而不是一个目标 | SRE 事故文档的 TODO 列表每项是动宾（"Run MapReduce job to reindex Shakespeare corpus"），并配合事先写好的 `Exit Criteria`；中文实践里的"任务卡"（目标/范围/约束/验收四字段） | 2.4 静默假设、2.5 信息衰减 | 写起来比写目标累；动作错了会一条道走到黑 |
| **「不做什么」清单**：显式的禁止项，放在文件开头或结尾（模型对首尾更敏感） | Ralph 的 `99999…` 编号护栏（9 越多越重要，全部堆在 prompt 末尾）；Beads 写进 AGENTS.md 的一句 "Do not use markdown TODO lists for task tracking." | 2.4、2.6 | 每加一条都在消耗那 150–200 条指令预算 |
| **固定交接格式（handoff note）**：字段固定，缺字段视为无效交接 | 中文实践的"状态卡"六字段（已确认/已完成/当前判断/未解决/下一步/依据）；SRE 事故文档头部（Status / 最后更新人 / 最后更新时间 / Exit Criteria） | 2.5、2.4 | 模板会僵化；填空式写作容易写成废话 |
| **计划可丢弃、定期重生成**：不修补过期计划，直接重跑一次规划 | Ralph：`the plan is disposable`，"Ralph 跑偏 / 计划显得过期 / 完成项太杂 / 你搞不清什么做完了"就重新生成 | 2.1、2.6 | 重生成要花一轮；可能丢掉上一版里的隐含决策 |
| **文档分层**：规则 / 计划 / 日志 / 知识各自一个文件，主文档只放指针 | HumanLayer 的 progressive disclosure（`agent_docs/*.md` + 主文件列清单）；Ralph 明确 `AGENTS.md` 只放操作性内容，进度放 `IMPLEMENTATION_PLAN.md` | 2.6 文档膨胀 | 多文件意味着"读哪个"本身成了决策，需要目录 |
| **机器可读替代表述**：用 JSON / 依赖图代替自由文本计划 | Beads："It replaces messy markdown plans with a dependency-aware graph"；Taskmaster 用 `tasks.json` + 依赖数组（<https://xr0am.substack.com/p/what-ralph-wiggum-loops-are-missing>） | 2.3、2.1 | 人不好读；agent 改 JSON 容易破坏结构 |
| **独立评审门**：改文档本身要过 review，不能由写的人自己批 | 数据很难看：2,870 个"指令文件"PR / 2,246 个仓库中，**70%+ 的改动没有实质 review**；让 AI 当 reviewer 只能捞回人类关注点里的 **1.3–3.9%**（arXiv 2611.18582，摘要） | 全部，尤其 2.1、2.6 | 慢；单文档接力场景里"谁来当 reviewer"本身是难题 |

两个已经在跑的极简版本，可以拿来当起点：有人只维护一份 `STATUS.md`，要求 agent 每次会话/提交先读、后改，把它当作主交接文档（<https://news.ycombinator.com/item?id=49956495>）；也有人明确不用 compaction，改为让 agent 跨会话维护一份 handoff markdown（<https://news.ycombinator.com/item?id=50411059>）。两者都还没有解决"谁来验证"的问题——它们只是把状态搬到了一个稳定的地方。

---

## 4. 从 SRE 交班与 SBAR 能抄什么

### 4.1 Google SRE 的"事故状态文档"——一份可直接照抄的字段表

SRE 书 Appendix C 给了一份事故状态文档样例（<https://sre.google/sre-book/incident-document/>），去掉事故语境后，字段几乎是现成的接力头：

- `Summary`：一句话说清现在是什么状况；
- `Status`：单一状态值（样例是 `active`），不是一段描述；
- `Command Hierarchy`：**每个角色当前是谁**（Current Incident Commander / Operations lead / Planning lead / Communications lead），并显式留了 `Next Incident Commander: to be determined`；
- `Detailed Status (last updated at 2015-10-21 15:28 UTC by jennifer)`：**最后更新时间 + 最后更新人**写在标题里；
- `Exit Criteria`：**在事故还没结束时就把"什么算结束"写下来**；
- `TODO list`：每项后面直接标 `DONE` / `TODO`，已完成的**留在原地**并保留 Bug 号；
- `Incident timeline`：倒序、UTC 时间戳、每行带人名。

两条隐含规则比字段更值钱：

1. **更新节奏是时间驱动的，不是事件驱动的**——"Update at least every four hours and at handoff of Comms Lead role."（至少每 4 小时一次，以及角色交接时）。对应到 agent：**不要等干完才写文档**，长任务要按轮次刷新。
2. **每一条断言都带作者和时间**。这让"这是谁在什么时候说的"永远可追，过期时能定位到人，而不是变成一份无主的传说。

### 4.2 SBAR：交班必须给"建议"，不能只给"情况"

SBAR = Situation / Background / Assessment / Recommendation，出自 Kaiser Permanente（Michael Leonard 等），IHI 的工具页把它定义为"framing any conversation, especially critical ones, requiring a clinician's immediate attention and action"（<https://www.ihi.org/resources/tools/sbar-tool-situation-background-assessment-recommendation>）：

- **S**ituation：一句话说清问题；
- **B**ackground：简短的相关背景；
- **A**ssessment：我的分析——我发现了什么、我怎么想；
- **R**ecommendation：**我请求/建议的动作**。

对 agent 接力最有用的就是最后那个 **R**：文档的交接段如果只写"当前进展"，接棒者还得自己决定做什么；写成"建议动作"，接棒者就只需要判断"同意/不同意"。**"下一步"是一个动作，不是一个目标**——这条在 SBAR 里是硬结构，不是修辞。

### 4.3 还能抄的两条

- **接收方复述（read-back / synthesis by receiver）**：医疗交班里有 I-PASS 结构，最后一格是"由接收方复述一遍"。搬到 agent：接棒者动手前，先用两句话重写"我要做什么、凭什么说它没做"，跟文档对不上就停下问。**（说明：I-PASS 我只按通行说法引用，未在本机抓到原始文献全文，建议二次核实。）**
- **接棒者要的不是更多描述，是可执行的验证入口**。HN 上一个接手过多个遗留系统的工程师的原话是"no tests, no documentation, zero code comments(!)"（<https://news.ycombinator.com/item?id=8029532>）——注意顺序：**先抱怨没有测试**，再抱怨没有文档。文档解决"看不懂"，测试解决"不敢动"。

---

## 5. 中文实践者经验（标注性质）

> 两篇都来自掘金，都是**个人经验 / 二次整理**，没有实验数据，不能当证据用；但字段和判断可以直接抄。

**（1）ZzT《CLAUDE.md 到底该怎么写？从「给 AI 的交接文档」说起》**，2026-03-27，约 1,300 阅读
<https://juejin.cn/post/7621473056617316395>
性质：个人经验分享，无数据。

可取的判断：
- 定性准："CLAUDE.md 是给 Agent 的项目交接文档，不是给人看的 README"；类比是"新同事的入职材料"。
- 拆分阈值：**超过 200 行就该拆**到 `.claude/rules/`（按路径触发）和 `.claude/skills/`（按需加载）；理由是"过长的 CLAUDE.md 会稀释关键信息的权重，后面写的规则可能根本不被 Agent 注意到"。
- 模板里最该保留的一节是 **「注意事项 ⚠️」**：踩过的坑、已弃用的库、agent 容易犯的错——即"负样本"，而不是功能描述。
- 它引用了一个对比（Boris Cherny 的 ~100 行 vs 某份 847 行"超详细版"效果更差），**原始出处我没核到，按二手处理**。

**（2）LEE《AI Agent 长任务总跑偏？4 个方法做好上下文工程》**，2026-10-08，约 490 阅读
<https://juejin.cn/post/7694106511606235162>
性质：**二次整理**——作者读 Codex 0.153.0 / 0.158.0 的 release notes 后做的解读，不是自己跑的实验。

可取的判断（这篇的价值在字段）：
- 把长任务的失败归成三类，措辞比英文材料更贴"接力"：**关键约束被噪声淹没** / **任务状态没有随事实更新** / **"信息存在"被误当成"信息可用"**。
- **任务卡**四字段：目标、范围、约束、验收——"四项写清，Agent 才知道什么叫'做完'，也知道哪些看似合理的动作不能做"。
- **状态卡**六字段：已确认 / 已完成 / 当前判断 / 未解决 / 下一步 / 依据（依据要带文件路径和时间戳）。
- 一条很硬的操作规则："新证据推翻旧判断时，明确替换它；**不要让两个互相矛盾的结论并排等待 Agent 猜**。"

**（3）其他可用的中文线索**（只看到标题，未读全文）
- 《AI 编程工作流的设计：并行协作设计》<https://juejin.cn/post/7703058770448580648>、《串行验证设计》<https://juejin.cn/post/7701490621308502057>（2026-10/11）——从标题看是工作流设计随笔，未见数据。
- 《半年 20 万 Star 的「反 Vibe Coding」：Matt Pocock 是如何用一套 Skill 驯服 AI 编程代理的》<https://juejin.cn/post/7675082315245879336>（2026-08）——人物/方法转述。

---

## 6. 对我们的启示（具体到加哪一节、哪个字段）

1. **头部加三字段，并强制校验**：`updated_at`（ISO 时间）、`updated_by`（谁写的）、`baseline`（本轮开始时的 git commit / 清单哈希）。接棒者第一条动作就是比对 `baseline`，不一致就停下来先核对，不许直接开工。防 2.1、2.7。

2. **每条任务固定六个字段**：`id`（稳定、不复用）/ `status`（只允许 open·claimed·blocked·done 四值）/ `owner` / `claimed_at` / `evidence` / `next_action`。缺任何一个字段，这一条视为无效，接棒者不得认领。防 2.3、2.4。

3. **`done` 要有证据门槛**：`evidence` 必须是"命令 + 输出摘要"或"commit hash"或"产物哈希"，三者之一。文档里写"已完成"但 `evidence` 为空 → 状态一律回退为 `open`。这一条直接杀 2.2，也是绕开 arXiv 2602.11988 那个"多写 20% token 却不涨成功率"陷阱的最直接出口：**不是多写，是多验**。

4. **文档分四区；主文档只保留前两区加一小段交接**：
   - 规则区（≤60 行；"不做什么" + 验收命令放这里）；
   - 待办区（只放未完成项，按优先级）；
   - 归档区（`done` 的条目**整条移出**主文档，留在 `archive/` 或 git 历史里）；
   - 交接区（最近 3 条状态卡）。
   主文档超过约 150 行就触发一次归档，而不是继续追加。防 2.6、2.1。

5. **交接区用固定六字段，`next_action` 必须是动词开头的一个动作**：例如"运行 `pnpm test --filter auth` 并把失败用例贴进 evidence"，而不是"继续完善鉴权"。防 2.4、2.5。

6. **加两条机械判据，把"这一轮到底推进了没有"变成可计算**：
   - 清单哈希：收工时任务清单的哈希若与开工时相同 → 不许写 `done`，只能写 `blocked` 并说明原因；
   - 接收方复述：接棒 agent 的第一段输出必须是"我要做的动作 / 我凭什么认为它还没做"，与文档不符则中止。
   防 2.2（假完成）、2.5（越接越偏）。

---

## 引用

查看日期均为 **2026-11-22**（本机时间）。

**有数据 / 论文**
1. Hong, Troynikov, Huber. *Context Rot: How Increasing Input Tokens Impacts LLM Performance*. Chroma, 2025-07-14. <https://research.trychroma.com/context-rot>
2. *Evaluating AGENTS.md: Are Repository-Level Context Files Helpful for Coding Agents?* arXiv:2602.11988. <https://arxiv.org/abs/2602.11988>（只读摘要）
3. *Context Rot in AI-Assisted Software Development: Repurposing Documentation Consistency for AI Configuration Artifacts*. arXiv:2606.09090. <https://arxiv.org/abs/2606.09090>（只读摘要）
4. *AI Cannot Review What Humans Catch: A First Look at the Reviews of Agent Instruction Files*. arXiv:2611.18582. <https://arxiv.org/abs/2611.18582>（只读摘要）

**一手复盘 / 工程文档**
5. Anthropic. *How we built our multi-agent research system*. 2025-06-13. <https://www.anthropic.com/engineering/multi-agent-research-system>
6. Yan, Walden. *Don't Build Multi-Agents*. Cognition, 2025-06-12. <https://cognition.ai/blog/dont-build-multi-agents>
7. Farr, Clayton. *The Ralph Playbook*（整理 Geoffrey Huntley 的 Ralph 做法）. <https://github.com/ghuntley/how-to-ralph-wiggum>
8. Yegge, Steve. *Beads (bd) README*. <https://github.com/steveyegge/beads>
9. Google SRE Book, Appendix C: *Example Incident State Document*. <https://sre.google/sre-book/incident-document/>
10. IHI. *SBAR Tool: Situation-Background-Assessment-Recommendation*. <https://www.ihi.org/resources/tools/sbar-tool-situation-background-assessment-recommendation>
11. HumanLayer. *Writing a good CLAUDE.md*. 2025-11-25. <https://www.humanlayer.dev/blog/writing-a-good-claude-md>
12. Appleton, Maggie. *Gas Town's Agent Patterns, Design Bottlenecks, and Vibecoding at Scale*. <https://maggieappleton.com/gastown>
13. xr0am. *What Ralph Wiggum Loops Are Missing*. 2026-01-24. <https://xr0am.substack.com/p/what-ralph-wiggum-loops-are-missing>

**Hacker News 一手评论（均 2026-11-22 查看）**
14. 8 agent 共享 JSONL 的写冲突：<https://news.ycombinator.com/item?id=47368944>
15. Copilot Agent 编造访问被拦网站：<https://news.ycombinator.com/item?id=46899047>
16. "agent 说做完了其实工具没跑通"：<https://news.ycombinator.com/item?id=48225573>
17. 用 pytest 规格替代自然语言 todo：<https://news.ycombinator.com/item?id=50002395>
18. Elpis：per-agent 所有权 + 越界失败：<https://news.ycombinator.com/item?id=50350853>
19. "state coordination 是被低估的头号问题"：<https://news.ycombinator.com/item?id=47387252>
20. 只维护一份 STATUS.md 当交接文档：<https://news.ycombinator.com/item?id=49956495>
21. "不靠压缩，靠跨会话维护 handoff markdown"：<https://news.ycombinator.com/item?id=50411059>
22. 接手遗留系统："no tests, no documentation, zero code comments"：<https://news.ycombinator.com/item?id=8029532>
23. Cursor 61GB 内存事故（用户单方记录，未经核实）：<https://github.com/blackysdeamon/cursor-ai-negligence-report>

**中文（经验 / 二手，非严格证据）**
24. ZzT.《CLAUDE.md 到底该怎么写？从「给 AI 的交接文档」说起》. 掘金, 2026-03-27. <https://juejin.cn/post/7621473056617316395>
25. LEE.《AI Agent 长任务总跑偏？4 个方法做好上下文工程》. 掘金, 2026-10-08. <https://juejin.cn/post/7694106511606235162>
26. 《AI 编程工作流的设计：并行协作设计》. 掘金, 2026-11-02. <https://juejin.cn/post/7703058770448580648>（只看到标题与摘要）
