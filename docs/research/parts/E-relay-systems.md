# E. 真实系统：一份文档怎么当任务队列

> 写作口径：只写**我实际读到原文**的东西。凡是从二手描述推的，明写「未读到原文」。
> `planning-with-files` 读的是本机安装副本 `C:\Users\Maxingyu\.agents\skills\planning-with-files\`（`SKILL.md` 32,639 字节，frontmatter `version: "3.10.0"`），并对照了 GitHub `master` 上的 README / templates / docs（仓库默认分支是 `master`，不是 `main`；2026-11-22 查询时 28,193 stars，最后 push 2026-11-21）。
> 查证日期统一 **2026-11-22**，下文不再逐条重复。

---

## 1. 一句话概括

我读过的每一套「文件即状态」系统里，**没有一套是让多个 agent 并发编辑同一份文档的**：`planning-with-files` 明确写死「单写者（single-writer）」——一个 orchestrator 拥有 `task_plan.md`，worker 只能往自己的 ledger 追加；Anthropic 的长程 harness 和 Ralph 也是「一个会话/一轮一个 agent，读同一份文件，写完退出」。

真正被复用的「接力」发生在**会话之间**（session-to-session），不是**代理之间**（agent-to-agent）。让文档能当队列的，从来不是文档本身，而是外面三件东西：**脚本能解析的固定标记**（`**Status:** complete`、`"passes": false`）、**一条指向上一步的 `Next Step` 指针**、和**一个文档之外的完成判定**（Stop gate / 循环脚本 / 人的眼睛）。

这条结论直接决定我们要不要做「多 agent 同时写」——现成系统全部选择「不」。

---

## 2. `planning-with-files` 的完整结构（逐节拆）

### 2.1 它是什么、规模多大

- 仓库：<https://github.com/OthmanAdi/planning-with-files>，描述自称 "Persistent file-based planning for AI coding agents and long-running tasks. Crash-proof markdown plans, session recovery after `/clear` and compaction, per-turn re-injection against context rot, deterministic completion gate. Manus-style."
- 当前是 **v3.10.0**（本机 SKILL.md frontmatter）；`master` 上的 README 已写到 v3.11.0 / v3.14.0（OpenCode 命令），**本机副本略落后**，下文凡涉及版本差异我都标出来源。
- 三件套之外还有 `.planning/` 目录、ledger、attestation、Stop gate。README 一句话定位：

> "Most harnesses ship a to-do list that lives inside the context window. planning-with-files ships a plan that lives on disk, is re-injected every turn, is hash-attested, and can hold the agent's stop until the plan reports complete."
> —— <https://github.com/OthmanAdi/planning-with-files>

### 2.2 三件套的分工（原文表格）

SKILL.md 的 `## File Purposes`：

| File | Purpose | When to Update |
|------|---------|----------------|
| `task_plan.md` | Phases, progress, decisions | After each phase |
| `findings.md` | Research, discoveries | After ANY discovery |
| `progress.md` | Session log, test results | Throughout session |

README 的对应说法更具体，并且点明「并行任务换目录而不是换文件」：

> "`task_plan.md` ← phases + checkboxes; the resume point after `/clear`
> `findings.md` ← research notes and decisions, appended as you go
> `progress.md` ← session log and test results
> Parallel tasks get isolated directories instead: `.planning/YYYY-MM-DD-slug/` with the same three files, selected via `.active_plan` (v2.36.0+). Plain markdown, gitignored by default, no runtime state anywhere else."

### 2.3 `task_plan.md`：固定小节 + 固定状态词

模板原文（<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/task_plan.md>，140 行），骨架是：

```markdown
# Task Plan: [Brief Description]

## Goal            <- 一句话的终态
## Next Step       <- 单个祈使句，"the single next action you are about to take"
## Current Phase   <- e.g. "Phase 1"
## Phases
### Phase 1: Requirements & Discovery
- [ ] Understand user intent
- [ ] Identify constraints and requirements
- [ ] Document findings in findings.md
- **Status:** in_progress          <- pending / in_progress / complete
### Phase 2: Planning & Structure
...
## Key Questions   <- 编号问题，边做边答
## Decisions Made  <- | Decision | Rationale |
## Errors Encountered
| Error | Attempt | Resolution |
## Notes
```

三个设计点值得抄：

1. **`Next Step` 紧跟 `Goal`，且被排在第 2 位**。模板注释解释得很直白：`"Sits right after the goal, so every hook injection carries the immediate action."` —— 因为注入是按行截断的（见 2.6），位置就是优先级。
2. **状态是固定词表，不是自然语言**：`pending` / `in_progress` / `complete`。`scripts/check-complete.sh` 靠数 `**Status:** complete` 判定完成。
3. **`Errors Encountered` 带 `Attempt` 列**，这是「Never repeat failures」的落地形式（见 2.7）。

### 2.4 自主版模板（`task_plan_autonomous.md`）多出来的小节

同一目录下还有 228 行的 `task_plan_autonomous.md`，注释自称 "for long-running, multi-agent, or unattended runs"，**在标准模板之外**加了：

```markdown
## Run Contract
- **Mode:** gated
- **Gate cap:** 20
- **Stall window:** 1 tick
- **Attestation policy:** default-on
- **Single-writer rule:** the orchestrator owns this file.

## Phases
### Phase 1: ...
- **Status:** in_progress
- **Owner:** orchestrator        <- 多 agent 时"我占了这一项"
### Phase 2: ...
- **DependsOn:** Phase 1        <- 依赖
### Phase 4: ...
- **AcceptanceCheck:** `python -m pytest tests/ -q`   <- 可执行的验收命令

## Model Routing
| Phase kind | Tier | Example model |
```

**`Owner:` 行就是「认领」字段**。模板注释：`"in a multi-agent run the orchestrator claims a phase by writing its Owner line so two workers do not pick up the same phase."` —— 这是我在所有样本里见到的、最接近「队列项归属」的显式字段。

来源：<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/task_plan_autonomous.md>

### 2.5 `findings.md` 与 `progress.md` 的小节

`findings.md`（95 行）：`## Requirements` / `## Research Findings` / `## Technical Decisions`（Decision-Rationale 表）/ `## Issues Encountered`（Issue-Resolution 表）/ `## Resources`（URL、路径）/ `## Visual/Browser Findings`。贯穿全篇的是一条 **2-Action Rule**：`"After every 2 view/browser/search operations, IMMEDIATELY save key findings to text files."` —— 因为多模态内容一进上下文就留不住。

`progress.md`（114 行）：

```markdown
# Progress Log
## Session: [DATE]
### Phase 1: [Title]
- **Status:** in_progress
- **Started:** [timestamp]
- Actions taken: ...
- Files created/modified: ...

## Test Results
| Test | Input | Expected | Actual | Status |
## Error Log
| Timestamp | Error | Attempt | Resolution |
## 5-Question Reboot Check
| Question | Answer |
```

`5-Question Reboot Check` 是给人/模型做的自检表：Where am I / Where am I going / What's the goal / What have I learned / What have I done。SKILL.md 里还有一个「What am I about to do? → Next Step in task_plan.md」的第六问。

### 2.6 hooks 怎么把文档**每轮重新注入**

SKILL.md 的 YAML frontmatter 里直接注册了 5 个 hook（这是它和 AGENTS.md 族长最关键的区别：**注入是被 hook 机械保证的，不靠模型记得去读**）：

| Hook | matcher | 干什么 |
|------|---------|--------|
| `UserPromptSubmit` | — | `inject-plan.sh --context=userprompt`，每轮用户发言时注入计划头部 |
| `PreToolUse` | `Write\|Edit\|Bash\|Read\|Glob\|Grep` | `inject-plan.sh --context=pretool`，每次匹配到的工具调用前再注入一次 |
| `PostToolUse` | `Write\|Edit` | 回显一句提醒：`Update progress.md ... If a phase is now complete, update task_plan.md status.` |
| `Stop` | — | `check-complete` / `gate-stop`：计划没完成时可以拦住「结束」 |
| `PreCompact` | `*` | 压缩前提醒把进度刷到 `progress.md`，并打印 `Plan-SHA256` |

注入是**按行截断**的：

> "The default injection is `head -50` (turn start) and `head -30` (per tool call), which is position-blind: late in a long plan the in_progress phase, the Decisions journal, and the Errors table all sit past the injected window ... Opt in with `PWF_INJECT=smart` ... the injection instead emits: the plan title, the Goal / Next Step / Current Phase sections, a phase count, the full first in_progress phase section, and the last 3 rows of Decisions Made."

**这条是本节最有用的一条**：默认 `head -50` 意味着**文档第 50 行以后的东西，模型每轮都看不到**。所以「哪一节排在最前面」是功能问题，不是排版问题。

不同宿主拿到的 hook 数量不同，README 列了精确数字（Claude Code 插件 6 个、Codex 7、Pi 8、Hermes 3、OpenCode 4）：

> "the DeepSeek Harness plugin runs 4 (`agent/pre-step`, `session/event` for the compaction end, `tools/post-execute`, `agent/turn-stopping`)."

—— 也就是说，**它已经有 DSH 原生插件**（`dsh-planning-with-files`，带 `pwf_*` 工具和 `/pwf` 命令）。我们要做的 round-loop 和它在同一个宿主上，这点必须考虑。（<https://github.com/OthmanAdi/planning-with-files>，README 的 "First-class hosts: native plugins" 表）

### 2.7 「Never repeat failures」具体怎么写

三层，一层比一层硬：

第一层，规则（SKILL.md `### 6. Never Repeat Failures`）：

```
if action_failed:
    next_action != same_action
```
> "Track what you tried. Mutate the approach."

第二层，台账（`## Errors Encountered`，列是 `Error | Attempt | Resolution`），配一条 `### 5. Log ALL Errors`：`"Every error goes in the plan file. This builds knowledge and prevents repetition."`

第三层，**3-Strike 协议**（原文代码块）：

```
ATTEMPT 1: Diagnose & Fix
ATTEMPT 2: Alternative Approach  → NEVER repeat exact same failing action
ATTEMPT 3: Broader Rethink       → Question assumptions / consider updating the plan
AFTER 3 FAILURES: Escalate to User
```

注意它没有写「重试 3 次」，写的是**每次换方法**，且第 3 次之后升级给人。`Attempt` 这一列存在的意义就是让「第几次」可被脚本和模型同时看到。

### 2.8 它有没有「多个 agent 接力」的设计？

**有「交接」，没有「接力编辑」。** README 有专门一节 `## Multi-agent runs: orchestrators, workers and subagents`，开头一句就是契约：

> "**Markdown on disk is the shared state between agents.** One orchestrator owns `task_plan.md` and the shared summaries; every worker appends to its own ledger or assigned file."

同一节里最后一条是唯一像「接力」的表述：

> "**One plan, many hosts.** Claude Code, Codex, Pi, Hermes and OpenCode read the same files, the same `.attestation` and the same gate counters, so a plan can be handed from one agent to another mid-run."

但**单写者**是硬约束，写在模板注释里：

> "The orchestrating agent is the ONLY writer of `task_plan.md`. Worker subagents NEVER edit it; they append to their own per-agent ledger (`.planning/<id>/ledger-<agent>.jsonl`) ... This kills last-writer-wins corruption when multiple agents run in parallel."

为什么必须这样？SKILL.md（v3.10.0）自己交代得很干脆：

> "Two sessions sharing one plan directory can both write `task_plan.md` from the same read. The later write silently discards the earlier one's work, and nothing notices: injection, `plan-doctor` and the Stop gate all read the clobbered file as an ordinary edit. Attestation does not cover this."

它的补丁是 **Parallel-write guard**（v3.10.0，默认开）：在两次 turn-start 之间比较「勾选数 / 完成 phase 数」，**只减不增就是有人覆盖了**，打一行 advisory 并指向 `git diff`。而且明说「它不是锁，也不是合并机制」：`"This is an advisory check after the write, not a lock or merge mechanism."`

**这就是委托人场景的核心风险，被一个 2.8 万星的项目用两段话承认了**：无锁的并发写会静默丢工作，且事后无法区分「覆盖」和「正常编辑」。

还有一个我必须原样转述的坑：

> "Archiving completed phases also trips it."

—— 归档完成的 phase（把已完成项移走/删掉）会被「进展单调性检查」判成数据丢失。任何在文档里做「归档」的设计都要面对这个矛盾（第 6、9 节展开）。

### 2.9 完成判定：不在文档里，在 gate 里

- `scripts/check-complete.sh`："Verify all phases in the active plan are complete."
- gated 模式的 Stop gate 只有 5 个条件**同时**成立才拦人（SKILL.md `Gate decision table`）：`.mode` 含 `gate`、存在 `in_progress` phase、`stop_hook_active` 为 false、block 次数未到上限（默认 20）、ledger 自上次 block 以来有推进。
- 它明确解释为什么门槛这么高：`"This is the lesson from issue #178: an incomplete plan is a normal state, not an error, and accidental blocking infuriates users."`
- 硬的只有 Tier 1 宿主：`"The gate is real enforcement only on Tier 1."`（Tier 1 = Claude Code / Codex CLI / Codex API / Continue，用 `{"decision":"block"}` 或 exit 2；Cursor / Pi / Kiro 只能 follow-up 注入；OpenCode / Gemini CLI 只能 notify。）

来源：<https://github.com/OthmanAdi/planning-with-files/blob/master/skills/planning-with-files/SKILL.md>（本机同版本副本）

### 2.10 成本（它自己的实测）

- 稳态注入：`"about 330 tokens per user turn plus about 90 per matched tool call"`。
- 正式 eval：`"the full workflow averaged roughly 68% more tokens and 17% more time than an unstructured run (19,926 tokens vs 11,899)"`。
- 恢复收益：`"a session resumed after a hard context wipe in 5.0 turns on average against 13.3 for a raw agent"`（作者自测，文中披露了方法局限）。

来源：<https://github.com/OthmanAdi/planning-with-files/blob/master/docs/long-running-agent-tasks.md>

---

## 3. `AGENTS.md` / `CLAUDE.md` 这一族承担什么、不承担什么

### 3.1 `AGENTS.md`

官方站 <https://agents.md/> 的原话：

> "Think of AGENTS.md as a **README for agents**: a dedicated, predictable place to provide the context and instructions to help AI coding agents work on your project."
> "README.md files are for humans ... AGENTS.md complements this by containing the extra, sometimes detailed context coding agents need: build steps, tests, and conventions."

规则细节（FAQ 原文）：

- 没有必填字段：`"No. AGENTS.md is just standard Markdown. Use any headings you like."`
- 冲突时：`"The closest AGENTS.md to the edited file wins; explicit user chat prompts override everything."`
- 嵌套：`"Agents automatically read the nearest file in the directory tree, so the closest one takes precedence ... at time of writing the main OpenAI repo has 88 AGENTS.md files."`
- 生态：`"used by over 60k open-source projects"`；由 Linux Foundation 下的 Agentic AI Foundation 托管（`"AGENTS.md is now stewarded by the Agentic AI Foundation under the Linux Foundation."`）。
- 示例小节的构成就是：`Setup commands` / `Code style` / `Testing instructions` / `PR instructions`。

**它承担**：静态的、可复用的「怎么在这个仓库干活」——命令、约定、坑、PR 格式。
**它不承担**：任何**状态**。它没有「这一项做完了吗」，没有「下一步」，没有「谁在做」。文档里没有 status 语义，模型读完不知道进度——因为**没人往那写**，写了也没人解析。

### 3.2 `CLAUDE.md`

Anthropic 的 memory 文档（<https://docs.claude.com/en/docs/claude-code/memory>）开头把分工说清楚了：

> "Each Claude Code session begins with a fresh context window. CLAUDE.md files and auto memory carry knowledge across sessions."

同一页有一节 `Where AGENTS.md differs from CLAUDE.md`，逐条对比两者在**加载与 hook 行为**上的差异（例如 `InstructionsLoaded` hook 对 `CLAUDE.md` 会 fire、对「通过 Project instructions 设置读到的 AGENTS.md」不会 fire）。我没读到完整表格正文（页面是分段渲染的），**这一点只作为「存在差异、差异在 hook 触发层面」记，不引具体行**。

`CLAUDE.md` 因此是**指令文件**，不是**进度文件**。Ralph 拿它当「每轮 prompt 模板」用（见 7.2），这是把它当指令用，不是当状态用。

### 3.3 Cursor 的 rules

<https://cursor.com/docs/context/rules>：

> "Rules provide persistent, reusable context at the prompt level. When applied, rule contents are included at the start of the model context."
> 项目规则在 `.cursor/rules` 下，是 `.mdc` 文件，正文前必须有 frontmatter 指定 `description` / `globs` / `alwaysApply`；`"A plain `.md` file in `.cursor/rules` is ignored by the rules system because it has no frontmatter"`。
> 而 `AGENTS.md` 被列为 `"Agent instructions in markdown format. Simple alternative to `.cursor/rules`."`

同一族，同一局限：**只有「常驻指令」，没有「任务状态」**。

---

## 4. 产品级做法（Codex / Cursor / Devin / OpenHands / gh issue 驱动）

### 4.1 GitHub Copilot：issue 派活 + markdown 定义自动化

- **派活入口**（<https://docs.github.com/en/copilot/concepts/agent-capabilities/about-agents/about-github-copilot-agents>）：

> "On GitHub, you can delegate asynchronous work to Copilot from entry points such as github.com/copilot, **issues**, and pull requests. The agent works in a cloud environment and can research a repository, create a plan, make changes on a branch, and open a pull request for review."

  第三方 agent 同样走这条路：`"These agents ... return their changes through the same pull request workflow."` —— **PR 是交接件，不是文档**。
- **GitHub Agentic Workflows**（<https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/about-github-agentic-workflows>）：这是「一个 Markdown 文件 = 一件自动化」的官方形态。

> "are AI-powered repository automations that you define in markdown and run as GitHub Actions workflows."
> "Each workflow markdown file has two parts: **Frontmatter** (YAML between `---` markers) ... **Markdown body**: Contains your natural language instructions"；然后 `"Compile the markdown workflow file into a `.lock.yml` GitHub Actions workflow file."`

  注意：这是**作业定义**（会重复执行的一类活），不是**一次性任务队列**；状态不在 md 里，在 Actions 的 run 里。
- **`/fleet`**（<https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/delegating-and-parallelizing-work-with-agents>）：`"Multi-agent work typically has an orchestrator that keeps track of the overall goal ... Each subagent has its own context window"` —— **编排在内存/会话里，不落盘**。

### 4.2 Claude Code Action：`@claude` / issue assignment

<https://github.com/anthropics/claude-code-action>：

> "This action intelligently detects when to activate based on your workflow context—whether responding to **@claude mentions, issue assignments**, or executing automation tasks with explicit prompts."
> "📋 **Progress Tracking**: Visual progress indicators with checkboxes that dynamically update as Claude completes tasks"

—— 「进度」落在 **issue/PR 的评论里**（复选框），不落在一个文件里。所以「一个 issue = 一个 agent 的一次会话」在产品上是**成立的使用约定**，但我没在任何官方文档里读到把它写成规范的句子：**这是观察到的惯例，不是规范**。

### 4.3 Devin

<https://docs.devin.ai/> 首页把任务来源直接写成工单：

> "Ask Devin to tackle **Linear/Jira tickets**, implement entirely new features, repro and fix bugs..."
> 能力清单第一条：`"Tackling many tasks in parallel, before they end up in your backlog"`，第二条就是 `"Linear/Jira tickets"`。

导航里另有 `Your First Session` / `Devin Session Tools` / `Scheduled Sessions` / `Linear` / `Jira`（我读到的是导航与首页正文，**没有**逐页读 Session 的交接细节）。**结论保守说**：Devin 的队列是**外部工单系统**，文档不是状态。

### 4.4 Codex

`AGENTS.md` 生态里 Codex 是发起者之一（agents.md 首页列了 OpenAI Codex）。但 **Codex Cloud 的任务不是仓库里的文件**：

> "Start a new task ... **Each task has its own workspace** and can keep working while your computer is asleep." / "Review the work ... commit or open a pull request when you're ready."

来源：<https://developers.openai.com/codex/cloud/>

即：Codex 读 `AGENTS.md`（指令），任务队列在**产品侧**（task + workspace），**仓库里没有官方推荐的任务队列文件**。

### 4.5 OpenHands

<https://docs.all-hands.dev/usage/prompting/microagents-overview>（老名字 microagents，现在叫 skills）：

> "Skills give OpenHands reusable instructions for specialized tasks ... and adds optional features such as keyword triggers and path-triggered rules."
> "The rule is not advertised to the model and **is injected once per conversation when a matching file is read, edited, or created**."

—— 触发式注入（关键词 / 路径），属于「按需加载的指令」，同样不是任务状态。

**这一节的横向结论**：产品们把「队列」放在**自己的数据库/工单系统**里（issue、task、session），把「指令」放在**仓库里的 md** 里。没有一家让客户在 md 里维护一张会被并发改写的队列表——除了 `planning-with-files` 这一族和 Ralph 这一族，而那两族都靠「单写者 / 单进程循环」回避了并发。

---

## 5. 追加式日志（`progress.md` 族）

### 5.1 谁在写、写成什么样

**（a）Ralph 的 `progress.txt`** —— 格式是硬规定的（<https://github.com/snarktank/ralph/blob/main/CLAUDE.md>）：

> "APPEND to progress.txt (**never replace, always append**):"
> ```
> ## [Date/Time] - [Story ID]
> - What was implemented
> - Files changed
> - **Learnings for future iterations:**
>   - Patterns discovered ...
>   - Gotchas encountered ...
>   - Useful context ...
> ---
> ```

并且有一个**反追加的例外**：文件顶部维护一节 `## Codebase Patterns`，只在发现「可复用模式」时往上加，`"This section should consolidate the most important learnings"`。

> "If you discover a **reusable pattern** that future iterations should know, add it to the `## Codebase Patterns` section at the **TOP** of progress.txt (create it if it doesn't exist)."

—— **这就是「底部追加 + 顶部沉淀」的混合结构**：易变的、一次性的往尾部堆；稳定的、会反复用的提到顶部。这个结构值得直接抄。

**（b）Anthropic 的 `claude-progress.txt`**（<https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents>）：

> "a `claude-progress.txt` file that keeps a log of what agents have done, and an initial git commit that shows what files were added."
> 每个新会话的动作是：`"Read the git logs and progress files to get up to speed on what was recently worked on. Read the features list file and choose the highest-priority feature that's not yet done to work on."`

**（c）`planning-with-files` 的 `progress.md` / `findings.md`**：`findings.md` 是 `"appended as you go"`；`progress.md` 是「会话日志」，v3 之后**原始尾部不再进上下文**：

> "In autonomous and gated mode the raw `progress.md` tail injection is replaced by a synthesized summary from `scripts/ledger-summary.sh`. The summary reports tick count, phase complete/total, the in_progress phase heading, and the last event type per agent. No free text from disk reaches the model context, and the block carries no timestamps, so it is KV-cache stable by construction."

机器台账另存 `.planning/<id>/ledger-<agent>.jsonl`，`append-only, one JSON object per line`。

### 5.2 为什么是追加而不是覆盖

四个理由，都能在原文里找到：

1. **KV-cache**：Manus 原则第 1 条就是「Make context APPEND-ONLY with deterministic serialization」，并给了量级——`"Cached tokens: $0.30/MTok vs Uncached: $3/MTok"`（`reference.md`，转述 Manus 官方文档 <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>）。覆盖写会动前缀，等于每轮全价重算。
2. **上下文会死**：`/clear`、崩溃、压缩之后，唯一的恢复源就是磁盘上的历史。追加 = 不丢任何一次尝试。
3. **「保留错误」本身是策略**：Manus 原则第 5 条 `"Leave the wrong turns in the context."` —— 失败痕迹让模型隐性更新信念，减少重复。
4. **可审计**：`planning-with-files` 的 v3 把 `progress.md` 的**自由文本**从注入里拿掉，理由是安全 —— `progress.md` 不受 attestation 保护，任何指令样式的文本（比如抓来的网页摘要）都会每轮进模型。**追加日志是给人看的，不是给注入用的**；给注入用要另做一份定形的 ledger。

### 5.3 追加的代价（必须一起写进去）

- 文件单调增长；`head -20 / tail -20` 这种截断注入会先把最重要的东西挤出去（pwf 的 `head -50` 问题同源）。
- Markdown 追加日志**容易被整篇重写**。Anthropic 明说他们为此换了格式：

> "After some experimentation, we landed on using JSON for this, as the model is less likely to inappropriately change or overwrite JSON files compared to Markdown files."
> "We prompt coding agents to edit this file **only by changing the status of a `passes` field**"

—— **这是整份调研里最刺我的一条**：他们不是因为 JSON 好解析才用 JSON，是因为**模型不会手贱重写 JSON**。

---

## 6. 「归档」的三种做法与各自理由

### 6.1 原地标记完成（in-place status flip）

- `planning-with-files`：`**Status:** pending → in_progress → complete`，脚本数 `complete` 行判完成。
- Ralph：`prd.json` 里 `"passes": false → true`。
- Anthropic：`feature_list.json` 的 `passes` 字段，且**只准改字段**。

**理由**：可解析、幂等、历史完整、能算出单调量（完成数只增不减 → 可用来检测覆盖写）。**代价**：已完成项永远占着文件空间，注入窗口里有效信息比例越来越低（pwf 的 `head -50` 就是被这个拖死的）。

### 6.2 移到单独的归档处（move to archive）

- **OpenSpec**：`openspec/changes/<change>/`（proposal.md / specs/ / design.md / tasks.md）→ 归档到 `openspec/changes/archive/YYYY-MM-DD-<change>/`，并同时更新 specs：

> "Archived to `openspec/changes/archive/2025-01-23-add-dark-mode/`  ·  Specs updated. Ready for the next feature."

  （<https://github.com/Fission-AI/OpenSpec>，README 的 `/openspec-archive-change` 演示；仓库还提供 `/openspec-bulk-archive-change`）
- **Ralph**：换 feature 分支时自动归档，**复制**而不是移动，然后把 progress 重置：

> "Ralph automatically archives previous runs when you start a new feature (different `branchName`). Archives are saved to `archive/YYYY-MM-DD-feature-name/`."
> `ralph.sh` 里能读到的动作：把 `prd.json` 和 `progress.txt` `cp` 进归档目录，然后 `echo "# Ralph Progress Log" > "$PROGRESS_FILE"`（<https://github.com/snarktank/ralph/blob/main/ralph.sh>）
- **planning-with-files**：`set-active-plan.sh --archive <slug>` 预览 `move` 到 `.planning/.archive/<slug>/`，`--yes` 才执行；`--restore` 反向。README 特别强调 `"Nothing is deleted and nothing is archived automatically."`

**理由**：① 留审计/可回溯（尤其 OpenSpec 要先确认 specs 已合并）；② 让**下一轮从干净状态开始**（Ralph 重置 progress，否则历史无限长）；③ 归档是**移动**而不是删除，可恢复。

### 6.3 直接删掉（delete / clean out）

Geoffrey Huntley 的 Ralph 原文（<https://ghuntley.com/ralph/>）里，`@fix_plan.md` 的维护方式就是**删**：

> "When the issue is resolved, update `@fix_plan.md` and **remove the item** using a subagent."
> "When `@fix_plan.md` becomes large **periodically clean out the items that are completed** from the file using a subagent."
> "Eventually, Ralph will run out of things to do in the TODO list ... Through building of CURSED, I have **deleted the TODO list multiple times**. The TODO list is what I'm watching like a hawk. And I throw it out often."
> "if I throw the TODO list out ... You run a Ralph loop with explicit instructions such as above to **generate a new TODO list**."

**理由**：这份文件**每一轮都被整篇读进上下文**，长度=每轮成本；而且他的判断是「过期的计划比没有计划更糟」，所以宁可整篇重生。注意他是**用 subagent 去删**，且删完立刻由新一轮重新生成 —— 不是「维护」，是「重建」。

### 6.4 三种做法的取舍表

| 做法 | 谁在用 | 解决什么 | 新引入什么 |
|------|--------|----------|------------|
| 原地标记 | pwf / Ralph / Anthropic | 可解析、单调、可审计 | 文件越来越长，注入窗口被完成项占满 |
| 移到归档处 | OpenSpec / Ralph / pwf(`--archive`) | 下一轮干净 + 可回溯 | 多一条路径要维护；归档后的东西默认不在「活跃」视图里，查它要另一个开关（pwf 要 `--list --archived`，OpenSpec 要去看 `changes/archive/`） |
| 删除 / 重建 | Huntley 的 `@fix_plan.md` | 每轮成本恒定 | 丢失历史；需要能重建计划的上游（specs） |

**还有第四种，是「不归档」**：pwf 明说计划文件是 working memory 而非交付物，默认 gitignore、**不自动归档**，下一个任务直接覆盖根目录的 plan。理由：`"Anything worth keeping should be promoted into code, a commit, or a doc."`

### 6.5 一个必须记住的冲突

`planning-with-files` 的 parallel-write guard 会把「归档完成的 phase」判成**数据丢失**：`"Archiving completed phases also trips it."`

原因是它的检测量是「勾选数 / 完成 phase 数只增不减」。**任何「靠单调计数检测异常」的机制，都会和「归档=移除完成项」打架。** 我们要在自己的 round-loop 里同时做这两件事，就必须显式区分：是**runner 主动归档**（合法，记一条事件），还是**agent 覆盖**（非法，告警）。

---

## 7. 单文档样本（2 个，贴结构）

### 7.1 样本 A：`planning-with-files` 自己的 `AGENTS.md`（28 行，维护者规则）

它把「多 agent 场景下谁能写什么」直接写进了给 agent 的指令文件（<https://github.com/OthmanAdi/planning-with-files/blob/master/AGENTS.md>）：

```markdown
# AGENTS.md, planning-with-files maintainer rules

For any agent doing releases, merges or issue work in this repository.
The code and `scripts/` are discoverable; this file holds the decisions that are not.

## Authorship
- Contributor commits keep the contributor as `Author:` ...
- No `--no-verify`. No force push to master ...
## Release flow
1. Read the issue and the PR in full (`gh issue view N`, `gh pr view N`). ...
2. `python -m pytest tests/ -q` is green before and after the merge.
...
## Formats
- CHANGELOG: `## [X.Y.Z] - YYYY-MM-DD`, then `### Added|Fixed|Changed|Security` ...
## Repo contracts (orchestrator architecture, locked 2026-04-22)
- `task_plan.md` and `DESIGN.md` are **user-owned**; agents never edit them directly.
  Subagent returns go to `progress.md`, never `task_plan.md`.
- Markdown on disk is the shared state across agents; no runtime-only state.
```

**可抄的点**：`## Repo contracts` 一节，一行一条不可协商的规矩，其中第一条就是**所有权**（谁能写哪个文件）。这比在 prompt 里反复叮嘱可靠得多——因为它跟着仓库走。

### 7.2 样本 B：`snarktank/ralph` 的 `CLAUDE.md`（104 行，每次新会话的交接契约）

这正是委托人要的「每个 agent 打开文档、找到自己那一项、干完标记」的**最小可用形态**。原文（<https://github.com/snarktank/ralph/blob/main/CLAUDE.md>）：

```markdown
# Ralph Agent Instructions
## Your Task
1. Read the PRD at `prd.json` (in the same directory as this file)
2. Read the progress log at `progress.txt` (check Codebase Patterns section first)
3. Check you're on the correct branch from PRD `branchName` ...
4. Pick the **highest priority** user story where `passes: false`
5. Implement that single user story
6. Run quality checks ...
7. Update CLAUDE.md files if you discover reusable patterns
8. If checks pass, commit ALL changes with message: `feat: [Story ID] - [Story Title]`
9. Update the PRD to set `passes: true` for the completed story
10. Append your progress to `progress.txt`
## Stop Condition
After completing a user story, check if ALL stories have `passes: true`.
If ALL stories are complete and passing, reply with: <promise>COMPLETE</promise>
## Important
- Work on ONE story per iteration
```

配套的队列文件 `prd.json`（<https://github.com/snarktank/ralph/blob/main/prd.json.example>）：

```json
{
  "project": "MyApp",
  "branchName": "ralph/task-priority",
  "userStories": [
    {
      "id": "US-001",
      "title": "Add priority field to database",
      "acceptanceCriteria": ["Add priority column ...", "Generate and run migration successfully", "Typecheck passes"],
      "priority": 1,
      "passes": false,
      "notes": ""
    }
  ]
}
```

**这十步就是一份完整的「接力协议」**，逐个对照委托人场景：

| 委托人的要求 | Ralph 的做法 |
|---|---|
| 找到「自己该干的那一项」 | 第 4 步：优先级最高的 `passes: false` |
| 干完 | 第 5–8 步，**且必须先过 quality checks 才 commit** |
| 标记完成 | 第 9 步：改一个字段。**不改结构、不移动、不删** |
| 交接给下一个 | 第 10 步：追加 progress；循环脚本起新进程（fresh context） |
| 全部完成的判定 | 「Stop Condition」一节：所有人 `passes: true` 才输出 `<promise>COMPLETE</promise>`，脚本 grep 这个串退出（`ralph.sh`） |
| 一次干多少 | `"Work on ONE story per iteration"` |

注意两个「防重复」的机制都不是队列给的：① `passes` 字段由**当前 agent 自己**改，没有锁；② 真正的互斥来自**外层 bash 循环是串行的**（`for i in $(seq 1 $MAX_ITERATIONS)`），同一时刻只有一个 agent。**串行是它唯一的并发控制。**

---

## 8. 横向对比表

| 系统 | 支持多 agent 接力？ | 怎么交接 | 怎么防重复 | 怎么归档 | 谁判定「全完成」 |
|---|---|---|---|---|---|
| **planning-with-files** | 有交接，**禁止并发写**（single-writer：orchestrator 写 plan，worker 只追加 `ledger-<agent>.jsonl`） | 磁盘三件套 + hook 每轮重注入 + `.attestation` 共享；`PLAN_ID` / `PWF_PLAN_ROOT` 隔离任务 | ① `Owner:` 行认领 ② Parallel-write guard（事后告警，不是锁）③ attestation 防篡改 | 原地 `Status: complete`；`--archive` 移到 `.planning/.archive/<slug>/`；**不自动归档** | gated 模式 Stop gate + `check-complete.sh`（仅 Tier 1 宿主硬拦） |
| **Anthropic 长程 harness** | 不支持并发；会话串行 | `claude-progress.txt` + git log + `feature_list.json` | 只准改 `passes` 字段；「不许删测试」的强硬措辞 | 原地改字段（不改结构） | 人工 / 外层循环 |
| **Ralph（snarktank）** | 不支持并发；bash `for` 循环天然串行 | 每轮 fresh context 读 `prd.json` + `progress.txt` + git | 优先级 + `passes` 字段；无锁，靠串行 | 换分支时**复制**到 `archive/<date>-<feature>/` 并重置 progress | 全部 `passes: true` → `<promise>COMPLETE</promise>`，脚本 grep |
| **Ralph（Huntley 原版）** | 不支持；单进程单仓 | `@fix_plan.md`（按优先级排的 bullet）+ `@AGENT.md`（指令） | 「一次一件事」；每轮重读 plan | **删掉完成项**；plan 大了定期清理；整篇重生 | 人的观察 + 循环 |
| **AGENTS.md 一族** | 共享指令，无状态 | 最近文件优先（nearest file wins）；聊天指令覆盖一切 | 无（无状态可重） | 无 | 无 |
| **CLAUDE.md / Cursor rules** | 同上 | 每会话开始注入；`.mdc` 按 glob/description 选中 | 无 | 无 | 无 |
| **OpenSpec** | 无（单人/单会话流程） | `openspec/changes/<change>/` 四件套 | `tasks.md` 勾选 | `changes/archive/YYYY-MM-DD-<change>/` + 更新 specs | `openspec` CLI（`validate --strict` / `list --json`） |
| **Copilot（issue 派活）** | 支持并行，但编排在产品侧 | issue / PR 评论中的复选框进度 | 平台会话隔离 | 关 issue / 合 PR | 人 review PR |
| **Copilot Agentic Workflows** | 每次 run 独立 | markdown(frontmatter+body) 编译成 `.lock.yml` | 触发器 + safe-outputs | run 历史在 Actions | 工作流本身 |
| **Claude Code Action** | 每个 `@claude`/assignment 一次 run | issue / PR 评论 | 平台 | 关 issue / 合 PR | 人 |
| **Devin** | 支持并行 | Linear/Jira 工单 + session | 外部工单系统 | 工单状态 | 人 review PR |
| **Codex Cloud** | 支持并行 | 产品内 task + workspace | 产品侧 | 产品侧 | 人 review PR |
| **OpenHands** | 无队列 | skill / 关键词触发 / 路径触发注入 | — | — | — |

---

## 9. 对我们的启示（具体到「文档里该有哪一节」）

1. **`## Next Step` 必须存在，并且排在前 20 行内。**
   pwf 的注入是 `head -50` / `head -30` 按行截断，模板注释写得很清楚：`"Sits right after the goal, so every hook injection carries the immediate action."`。我们的 round-loop 如果也截断注入，把 `Next Step` 放文件末尾等于不存在。

2. **队列项要有显式认领字段（`Owner:` / `Claimed-At:`），但不要指望它做互斥。**
   pwf 的自主模板用 `Owner:` 保证「两个 worker 不拿同一个 phase」，同时又承认无锁并发写会静默丢工作。结论：认领字段用来**诊断和恢复**，真正的互斥必须由 runner（单写者 / 串行 / 文件锁）提供。

3. **状态词表要固定成英文 token，并且只有三四个值。**
   pwf 的翻译版模板仍然保留英文 `**Status:** complete`，脚本才能解析；Ralph 用 `passes: true/false`。我们的文档里一旦出现 `已完成` / `done` / `✅` 混用，任何 gate 都会失效。

4. **「完成」不能是文档里的一句话，要有文档之外的判定。**
   pwf 的 gate 拦人条件苛刻到 5 条同时成立，并引用 issue #178 的教训：`"an incomplete plan is a normal state, not an error"`。我们的 round-loop 已经有 gate 命令（round_loop 的 `gate`），文档里就不该再写「全部做完」这种自述——写**可执行的验收命令**（pwf 的 `AcceptanceCheck:` 行）比写「完成标准」有用。

5. **归档用「单独一节」而不是「删行」，并且由 runner 写事件。**
   理由见 6.5：单调性检查会把删除当成丢数据（pwf 自己就踩了 `"Archiving completed phases also trips it."`）。具体建议：`## Queue` 里只保留未完成项（短，注入友好），`## Done`（或 `Archive`）里按时间倒序留一行一条的完成记录；**移动这个动作由 runner 做，并写一条带时间戳的事件**，agent 只负责勾选。

6. **把「队列」和「日志」拆成两份，别让一份文件同时承担。**
   Anthropic 是三份（`feature_list.json` 队列 / `claude-progress.txt` 日志 / git 历史），Ralph 是三份（`prd.json` / `progress.txt` / git），pwf 是三份（`task_plan.md` / `progress.md` / `findings.md`）。**没有一个是单文件**。如果委托人坚持「一份文档」，至少要在同一文件里用硬边界拆两区，并且**队列区只放短状态、日志区只追加**——而且要知道这是把 pwf 的三文件压成一文件，代价是并发写风险上升（见 2.8）。

   附带一条安全提醒：pwf 明确规定 `"Write web/search results to findings.md only"`，因为 `task_plan.md` 会被 hook 自动注入、不受 attestation 之外的保护，`"untrusted content there amplifies on every tool call"`。我们的队列区同理：**外部抓来的内容绝不能写进被每轮注入的那一节**。

---

## 引用

**planning-with-files**
- 仓库主页（28,193 stars，`master`，2026-11-21 push）：<https://github.com/OthmanAdi/planning-with-files>
- SKILL.md（本机 v3.10.0 同源）：<https://github.com/OthmanAdi/planning-with-files/blob/master/skills/planning-with-files/SKILL.md>；本机副本 `C:\Users\Maxingyu\.agents\skills\planning-with-files\SKILL.md`
- 标准模板：<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/task_plan.md>
- 自主/多 agent 模板（Run Contract / Owner / DependsOn / AcceptanceCheck）：<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/task_plan_autonomous.md>
- 日志模板：<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/progress.md>、<https://github.com/OthmanAdi/planning-with-files/blob/master/templates/findings.md>
- 长程任务说明（成本、gate、claim）：<https://github.com/OthmanAdi/planning-with-files/blob/master/docs/long-running-agent-tasks.md>
- 它自己的维护者规则（`## Repo contracts`）：<https://github.com/OthmanAdi/planning-with-files/blob/master/AGENTS.md>
- Manus 原则转述（KV-cache / append-only / 保留错误）：本机 `reference.md`，原始出处 <https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>

**Ralph**
- Geoffrey Huntley 原文（一次一件事、`@fix_plan.md` 维护与删除、`@AGENT.md` 是循环的心脏、"DO NOT PLACE STATUS REPORT UPDATES INTO @AGENT.md"）：<https://ghuntley.com/ralph/>
- 可运行实现：<https://github.com/snarktank/ralph>；交接契约 <https://github.com/snarktank/ralph/blob/main/CLAUDE.md>；队列格式 <https://github.com/snarktank/ralph/blob/main/prd.json.example>；循环与归档 <https://github.com/snarktank/ralph/blob/main/ralph.sh>

**Anthropic**
- 《Effective harnesses for long-running agents》（`claude-progress.txt` / `feature_list.json` / 为什么用 JSON / 一次一个 feature）：<https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents>
- Claude Code memory 文档（`CLAUDE.md`、`Where AGENTS.md differs from CLAUDE.md`）：<https://docs.claude.com/en/docs/claude-code/memory>
- Claude Code Action（`@claude` mentions / issue assignments）：<https://github.com/anthropics/claude-code-action>

**AGENTS.md 一族**
- 官方站（60k+ 项目、nearest file wins、Linux Foundation）：<https://agents.md/>
- Cursor rules（`.mdc` frontmatter、`AGENTS.md` 作为简化替代）：<https://cursor.com/docs/context/rules>
- OpenHands skills / microagents（关键词触发、路径触发）：<https://docs.all-hands.dev/usage/prompting/microagents-overview>

**产品侧**
- Copilot 派活（issues/PRs 入口、云环境、PR 回收）：<https://docs.github.com/en/copilot/concepts/agent-capabilities/about-agents/about-github-copilot-agents>
- Copilot 多 agent 编排（`/fleet`，orchestrator 在会话内）：<https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/delegating-and-parallelizing-work-with-agents>
- GitHub Agentic Workflows（markdown + frontmatter → `.lock.yml`）：<https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/about-github-agentic-workflows>
- Codex Cloud（task + workspace 在产品侧）：<https://developers.openai.com/codex/cloud/>
- Devin（Linear/Jira tickets 作为任务来源、parallel sessions）：<https://docs.devin.ai/>

**归档**
- OpenSpec（`changes/archive/YYYY-MM-DD-<change>/` + specs 更新）：<https://github.com/Fission-AI/OpenSpec>
- Ralph 归档（`archive/YYYY-MM-DD-feature-name/`，复制后重置 progress）：<https://github.com/snarktank/ralph/blob/main/ralph.sh>
- pwf 归档（`set-active-plan.sh --archive`，"Nothing is deleted and nothing is archived automatically"）：<https://github.com/OthmanAdi/planning-with-files>

---

### 附：没能读到原文的项（如实标注）

- `CLAUDE.md` 与 `AGENTS.md` 差异表的**完整正文**（`docs.claude.com` 页面分段渲染，只读到表头与「hook 触发不同」这一行的片段）。
- Devin 的 session 交接细节页（只读到首页与导航，未逐页读 "Devin Session Tools" / "Scheduled Sessions"）。
- Copilot coding agent 的「assign issue → draft PR」具体步骤页（`docs.github.com` 该页正文由前端渲染，抓到的 HTML 里没有正文；结论改由 `about-github-copilot-agents` 的原文支撑）。
- 「一个 issue = 一个 agent 的一次会话」我**没有找到任何官方规范句**，它是从 Copilot / Claude Code Action 的用法推出来的惯例，故第 4 节按「惯例」而非「规范」表述。
