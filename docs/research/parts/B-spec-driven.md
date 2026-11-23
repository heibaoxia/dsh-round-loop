# B. Spec 驱动阵营：Explore → Propose → Apply

> 调研日期：2026-11-22（Asia/Shanghai）。
> 标注约定：**【原文】**＝本机文件或官方原文（给出路径/链接）；**【片段】**＝只拿到二手或摘要；**【未验证】**＝没拿到原文，不作结论。

---

## 1. 一句话概括这一派的共同做法

先谈成一个**可勾选、可验证的行为合同**（spec / delta spec / requirements），再把它拆成**带编号的勾选清单**（tasks.md / stories），最后按清单逐条实现并在实现时把盒子勾掉；实现期间禁止扩权——发现计划不够用时要**停下来改计划**，而不是把新想法塞进当前任务。

这一派几乎都把「追问」做成了独立的一步，而不是让主流程顺手问两句：

| 阵营 | 追问发生的位置 | 是不是独立一步 |
| --- | --- | --- |
| OpenSpec | `explore` skill（对话态，无产物）→ `propose` | 是，且明确「不是工作流」 |
| spec-kit | `/clarify` 命令（`/specify` 之后、`/plan` 之前） | 是，有编号的命令 |
| Kiro | Quick Spec 的前置提问；Analyze Requirements 把问题流式送进聊天 | 是，可单独调用 |
| BMAD | 在 epic/story 逐步共创时逐条确认 | 是，但嵌在共创里而非单独命令 |
| Agent OS | `shape-spec`，且强制在 plan mode 里跑 | 是 |
| cc-sdd | `/kiro-discovery` 作为入口做路由并写 `brief.md` | 是（但以路由为主） |

---

## 2. OpenSpec（含 explore/propose 拆解、tasks.md 格式）

### 2.1 本机装的是什么

- 本机 CLI：`@fission-ai/openspec` **1.13.2**（`openspec --version` 实测），包内自带 schema `schemas/spec-driven/`（`schema.yaml` + 4 个模板）。
- 本机 skill 由 CLI 生成：`openspec-explore` / `openspec-propose` / `openspec-update-change` / `openspec-apply-change` / `openspec-archive-change` / `openspec-sync-specs` 的 frontmatter 都写着 `generatedBy: "1.13.1"`、`author: openspec`、`license: MIT`。
- 上游最新 release：**v2.1.1**（2026-11-19）。**本机 1.13.2 落后一个大版本**，因此下面引的 schema 正文来自本机 1.13.2；v2.x 的 schema 文本我**没有**抓到，细节可能有差。
- 本机 skill 路径：`C:\Users\Maxingyu\.agents\skills\openspec-*\SKILL.md`（`.claude` / `.codex` 下是同一份镜像）。

### 2.2 `explore` 产出什么？——**默认不产出文件，它是一个"姿态"**

原文第一句就是定性：

> "Enter explore mode. Think deeply. Visualize freely. Follow the conversation wherever it goes."
> "**This is a stance, not a workflow.** There are no fixed steps, no required sequence, no mandatory outputs."
> —— `openspec-explore/SKILL.md`

关于「要不要落文档」，它把界线画得很死：

> "**Keep a conversational record** - Track decisions in the conversation, not in files. Separate confirmed decisions from proposed defaults and unresolved questions. **Silence is not acceptance.**"
> "Capture the artifact(s) the user requested without asking them to invoke another workflow command."

也就是说：**explore 的产物是对话本身**；只有用户明确说「把这个落成一个 change」，才进入捕获（capture）分支。捕获时也不是手写目录，必须 `openspec new change "<name>"` 由 CLI 脚手架，再按 `openspec status --change ... --json` 的依赖顺序逐个 `openspec instructions <artifact> ... --json` 拿模板生成。

它还规定了一条很少见的规矩：**第一次写文件之前必须单独问一次 yes/no**。

> "Before the first write-capable action, name the artifacts or files you would change and what you would do, ask a direct yes/no question, and wait for the user's confirmation in a separate message. Confirmation covers only the scope you described; ask again before expanding it."
> "Answering design or clarifying questions is never consent to write."

**怎么追问**（这是对我们最有价值的一段）：

> "**Follow dependencies** - Resolve the next blocking decision before its dependent details."
> "**Keep questions focused** - Ask one focused question at a time, and briefly explain why it matters and which decision it unlocks. Batch questions only if the user asks for a batch."
> "**Offer grounded recommendations** - ... state your preferred option and why it fits the user's goals."
> "Do not ask the user to repeat facts you can verify."
> "Stop asking when the user has enough clarity."

**explore → propose 之间，人要点头两次（不是一次）**：

1. **写文件前点头**：explore 的 guardrail 要求「第一次能写文件之前，先说清要改哪些文件、要做什么，问一个直接的 yes/no，并在**下一条独立消息**里等确认」（原文见下）。所以从「聊」跨到「建 change」这一步必须有一次明确确认。
2. **proposal 出来后点头**：`propose` 只产出规划件并**停在那里**（"The artifacts are ready for review. When you are ready, run `/openspec-apply-change`"），实现要用户再发一次请求才启动（"Do not start implementation in the same response, even if the initial request asks for it. Wait for a new user request after the artifacts are presented"）。本机 `product-change` 把这一步写得更直白：**「已经能说清谁/画面/成功/不做 → `/openspec-propose`。停下来等人批 proposal。」**

换句话说：**聊完 →（点头）→ 生成计划 →（点头）→ 开工**，中间没有「一句话就把计划和实现一起跑掉」的路径。

它明确**不做**的事（反抗「流程癖」）：

> "## What You Don't Have To Do — Follow a script / Ask the same questions every time / Produce a specific artifact / Reach a conclusion / Be brief (this is time thinking)."

结尾有个可选的收口摘要模板，正好可以当我们「聊完 → 交棒」的格式：

```text
## What We Figured Out
**The problem**: [crystallized understanding]
**The approach**: [if one emerged]
**Open questions**: [if any remain]
**Next steps** (if ready): - Turn this into a change: `/openspec-propose`
```

还有一处硬边界对我们特别相关：explore **绝不实现**，而且把「改工作流配置」也算成实现：

> "**Don't implement** - Never write code or implement features. Workflow configuration counts too: creating or editing schemas, templates, or `openspec/config.yaml` is a change, not thinking."

### 2.3 `propose` 产出哪几个文件

`openspec-propose/SKILL.md` 开头即给默认 schema（spec-driven）的产物集：

> "proposal.md (what & why)
> `specs/<capability-path>/spec.md` (what the system must do - a delta, not the main spec)
> design.md (how)
> tasks.md (implementation steps)"

并且有**规划边界**：

> "**Planning boundary**: This workflow creates planning artifacts only. ... Do not edit project code. After the planning artifacts are complete, stop. Do not start implementation in the same response, even if the initial request asks for it."

四件套各自的写作口径（来自本机 `schemas/spec-driven/schema.yaml` 的 `instruction` 字段，非我改写）：

- **proposal**：`## Why`（1-2 句，为什么现在做）、`## What Changes`（具体到新能力/修改/删除，破坏性变更标 `**BREAKING**`）、`## Capabilities`（新能力 / 被改能力，这一段是 proposal 与 specs 之间的**合同**）、`## Impact`。要求 "Keep it concise (1-2 pages). Focus on the 'why' not the 'how'"。
- **specs**：一句话定性 "A spec is a behavior contract, not an implementation plan."。禁止写类名/函数名/库选择/逐行实现。判断标准给了一句极好用的检验：**"Quick test: if the implementation can change without changing externally visible behavior, it likely does not belong in the spec."** 另外要求 "Use SHALL/MUST for normative requirements (avoid should/may)"。
- **design**：`## Context` / `## Goals / Non-Goals` / `## Decisions`（含被否方案）/ `## Risks / Trade-offs`（`[Risk] → Mitigation` 格式）/ `## Migration Plan` / `## Open Questions`。而且 **design.md 是条件产物**：只在跨模块、有新外部依赖、有安全/性能/迁移复杂度、或存在值得先定的技术分歧时才建。
- **tasks**：见下。

**delta spec 的 ADDED / MODIFIED / REMOVED / RENAMED 格式**（`schema.yaml` 原文 + 本机模板 `templates/spec.md`）：

> Delta operations (use ## headers):
> - **ADDED Requirements**: New capabilities
> - **MODIFIED Requirements**: Changed behavior - MUST include full updated content
> - **REMOVED Requirements**: Deprecated features - MUST include **Reason** and **Migration**
> - **RENAMED Requirements**: Name changes only - use FROM:/TO: format

Requirement / Scenario 的写法是硬性的：

> - Each requirement: `### Requirement: <name>` followed by description
> - Each scenario: `#### Scenario: <name>` with WHEN/THEN format
> - **CRITICAL**: Scenarios MUST use exactly 4 hashtags (`####`). Using 3 hashtags or bullets will fail silently.
> - Every requirement MUST have at least one scenario.

新能力的 delta 首段是 `## Purpose`（50+ 字符，否则 `openspec validate --strict` 报太短）；老能力**不能**加 `## Purpose`（会被忽略）。

模板（`templates/spec.md`，本机原文）：

```markdown
# Spec Delta

## Purpose

## ADDED Requirements

### Requirement: <!-- requirement name -->
<!-- requirement text -->

#### Scenario: <!-- scenario name -->
- **WHEN** <!-- condition -->
- **THEN** <!-- expected outcome -->
```

`MODIFIED` 有个常见坑，原文点名了：

> "Copy the ENTIRE requirement block (from `### Requirement:` through all scenarios) ... **Common pitfall**: Using MODIFIED with partial content loses detail at archive time. If adding new concerns without changing existing behavior, use ADDED instead."

### 2.4 tasks.md：`- [ ]` 勾选清单，且有颗粒度硬规则

模板只有一层结构（`templates/tasks.md`）：

```markdown
# Tasks

## 1. <!-- Task Group Name -->

- [ ] 1.1 <!-- Task description -->
- [ ] 1.2 <!-- Task description -->
```

规则（`schema.yaml` → `artifacts.tasks.instruction`，本机原文节选）：

> - **IMPORTANT: Follow the template below exactly.** The apply phase parses checkbox format to track progress. A box holding only `x` counts as done, upper or lower case and with any spacing, so `- [ x]` is done too. Every other marker, including `- [~]`, `- [-]` and an empty `- []`, reads as unfinished. A line with no checkbox is not tracked at all.
> - Group related tasks under ## numbered headings
> - Each task MUST be a checkbox: `- [ ] X.Y Task description`
> - **Tasks should be small enough to complete in one session**
> - Order tasks by dependency (what must be done first?)
> - **Each task MUST state how to verify completion** (a test, command, observable behavior, or delivered artifact). Put the verification in that task's checkbox description. Use a separate verification task only when it checks broader integration or system behavior that spans multiple implementation tasks.
> - **Each task group MUST land the tests and documentation its own work calls for. Do NOT collect testing or documentation into a final group** - when a late group first exercises work from an early one, the failures cascade back through every group in between and force rework.

注意最后这条：不是「要写测试」，而是**禁止把测试/文档堆到最后一组**。这是针对「一次做完一大块再统一验收」的反模式，跟我们每轮一小块的机制方向一致。

### 2.5 `apply` 与 `archive` 之后发生什么

`apply`（`openspec-apply-change/SKILL.md`）就是「按清单勾」：

> "Mark task complete in the tasks file: `- [ ]` → `- [x]`"
> "**Only mark a task `- [x]` when its specified behavior is fully implemented, not when it is partially done or deferred**"
> "When a task needs work beyond what the spec describes, surface the added scope and pause - never silently narrow, defer, or simplify away specified behavior"

`archive`（`openspec-archive-change/SKILL.md`）做三件事：把 delta spec 合并进 `openspec/specs/<capability-path>/spec.md`、可选地先跑 sync、然后把 change 目录移到 `archive/YYYY-MM-DD-<change-name>/`。它对「什么算勾上」有一个**极严格的解析规则**，很适合抄：

> "A checkbox is complete when its only content is `x` or `X`; spacing inside the brackets does not matter, so `- [ x]` counts as complete too. Every other marker is incomplete - `- [ ]`, an empty `- []`, and markers OpenSpec assigns no meaning to such as `- [~]` or `[-]`. **Never read an unfamiliar marker as complete.**"

归档不是无条件的：有未完成 artifact 或未勾任务时会**警告并要求确认**，不是硬拦（"Don't block archive on warnings - just inform and confirm"），但 sync 失败就**不许**归档（"If the sync failed ... report what differs and stop — do not archive"）。

还有一条「先验证再改变目录位置」的顺序纪律：

> "Do not delegate it to a background task — step 5 would move `changeRoot` out from under a sync that is still reading it, leaving the change archived and the main specs never updated."

### 2.6 增量修订是单独一步

`openspec-update-change` 的定位是「只改已有产物，从不新建」：

> "This workflow revises artifacts that already exist; it never creates missing ones."
> "If they only said 'update' / 'make this coherent', treat it as a coherence review: read the existing artifacts and check them against each other for contradictions, gaps, and duplication."

### 2.7 本机还有一条「强制路径」：`product-change`

委托人本机的 `product-change` skill 把整条链固定成表（原文）：

| 用户在做什么 | 你做什么 |
| --- | --- |
| 还没想清楚 | `/openspec-explore`。只讨论，不写代码。 |
| 已经能说清谁/画面/成功/不做 | `/openspec-propose`。停下来等人批 proposal。 |
| 批准了 proposal | `/openspec-apply-change`。实现时用 ponytail，禁止顺手加功能。 |
| 功能已按产品标准验收 | **必须** `/openspec-archive-change`，把增量合进 `openspec/specs/`。 |

它的硬规则里有一条正好是我们想做的事的反面教材：**禁止**用 `docs/superpowers/`、`project-docs/specs/YYYY-MM-DD-*.md`、`task_plan.md` 当「当前合同」——即「一个仓库只能有一处合同」。另外它规定了向用户要什么（谁在用／看到什么点什么／怎样算成功／**这轮明确不做**），并禁止让用户审文件路径、类名、测试清单（"那些留给 apply"）。

---

## 3. GitHub spec-kit（含 /clarify 与 /tasks 原文规则）

- 仓库：`github/spec-kit`，MIT，Python。
- 最新 release **v1.4.3**（2026-11-19）；`pushed_at` 2026-11-20。
- 原文位置：`templates/commands/*.md`（我逐个下载了 raw 原文，共 7 个：`constitution` / `specify` / `clarify` / `plan` / `tasks` / `implement` / `analyze`，另有 `checklist`、`converge`）。这是 slash command 的**真身**，不是文档复述。

### 3.1 命令链

`/constitution` → `/specify` → `/clarify` → `/plan` → `/tasks` → `/implement`，另有横切的 `/analyze`（只读一致性分析）和 `/checklist`（需求质量检查单）。

`/specify` 只管「写 spec.md」，它自己就带 handoff 到 clarify：

> `handoffs: - label: Clarify Spec Requirements / agent: speckit.clarify`

`/clarify` 的文件头把它的定位写死了：

> "Identify underspecified areas in the current feature spec by asking up to 5 highly targeted clarification questions and **encoding answers back into the spec**."

### 3.2 `/clarify` 怎么问——**有硬上限、硬格式、硬写回**

这是全篇对我们最有用的一段。原文规则（`templates/commands/clarify.md`）：

> "Note: This clarification workflow is expected to run (and be completed) BEFORE invoking `plan`. If the user explicitly states they are skipping clarification (e.g., exploratory spike), you may proceed, but must warn that downstream rework risk increases."

**扫描维度**（10 类，逐类打 Clear / Partial / Missing，不输出原始表）：Functional Scope & Behavior、Domain & Data Model、Interaction & UX Flow、Non-Functional Quality Attributes、Integration & External Dependencies、Edge Cases & Failure Handling、Constraints & Tradeoffs、Terminology & Consistency、Completion Signals、Misc / Placeholders。

**硬规则**：

> "Generate (internally) a prioritized queue of candidate clarification questions (**maximum 5**). Do NOT output them all at once."
> - "**Maximum of 5 total questions across the whole session.**"
> - "Each question must be answerable with EITHER: A short multiple-choice selection (2–5 distinct, mutually exclusive options), OR a one-word / short-phrase answer (explicitly constrain: 'Answer in <=5 words')."
> - "Only include questions whose answers materially impact architecture, data modeling, task decomposition, test design, UX behavior, operational readiness, or compliance validation."
> - "If more than 5 categories remain unresolved, select the top 5 by **(Impact * Uncertainty)** heuristic."

> "**Present EXACTLY ONE question at a time.**"

> "**Never exceed 5 total asked questions** (clarification retries for a single question do not count as new questions)."
> "Never reveal future queued questions in advance."

**提问文字的质量要求**（少见地细）：

> "Lead with `**Question:**` followed by a full interrogative that ends with `?`. ... **NEVER use a topic label, section heading, or requirement id as the question itself.** For example, `Acceptance device/runtime matrix (FR-023)` is INVALID — it is a label, not a question."
> "Immediately after the question line, add one plain-language 'Why it matters' sentence ... before the recommendation/options."

**每题必须先给自己的推荐**：

> "Present your **recommended option prominently** at the top with clear reasoning ... Format as: `**Recommended:** Option [X] - <reasoning>`"
> 之后才渲染 A/B/C 选项表；用户回 "yes"/"recommended"/"suggested" 即采纳推荐。

**答案写回 spec 的具体机制**：

> "For the first integrated answer in this session: Ensure a `## Clarifications` section exists ... Under it, create ... a `### Session YYYY-MM-DD` subheading for today."
> "Append a bullet line immediately after acceptance: `- Q: <question> → A: <final answer>`."
> "**Save the spec file AFTER each integration** to minimize risk of context loss (atomic overwrite)."
> 每类歧义映射到 spec 的具体位置（功能→Functional Requirements；数据→Data Model；非功能→Success Criteria 里换成可测指标；术语冲突→全篇统一并标注 `(formerly referred to as "X")`）。
> "If the clarification invalidates an earlier ambiguous statement, **replace** that statement instead of duplicating; leave no obsolete contradictory text."

收尾要交一份「覆盖表」（Resolved / Deferred / Clear / Outstanding），并在配额用完但仍有高影响项时**显式列在 Deferred 并说明理由**。

### 3.3 `/tasks` 的颗粒度规则

核心是**按用户故事组织**＋严格清单格式（`templates/commands/tasks.md`）：

> "**CRITICAL**: Tasks MUST be organized by user story to enable independent implementation and testing."
> "**Tests are OPTIONAL**: Only generate test tasks if explicitly requested in the feature specification or if user requests TDD approach."

格式（REQUIRED）：

```text
- [ ] [TaskID] [P?] [Story?] Description with file path
```

> 1. **Checkbox**: ALWAYS start with `- [ ]` (markdown checkbox)
> 2. **Task ID**: Sequential number (T001, T002, T003...) in execution order
> 3. **[P] marker**: Include ONLY if task is parallelizable (different files, no dependencies on incomplete tasks)
> 4. **[Story] label**: REQUIRED for user story phase tasks only ... Setup phase: NO story label ... Polish phase: NO story label
> 5. **Description**: Clear action with exact file path

正反例原文直接给了：

> ✅ `- [ ] T012 [P] [US1] Create User model in src/models/user.py`
> ❌ `- [ ] Create User model` (missing ID and Story label)
> ❌ `- [ ] T001 [US1] Create model` (missing file path)

阶段结构固定为：Phase 1 Setup → Phase 2 Foundational（"blocking prerequisites - MUST complete before user stories"）→ Phase 3+ 每个用户故事按优先级一阶段（"Each phase should be a complete, independently testable increment"）→ 最后 Polish。

颗粒度标准给了一句很硬的话：

> "The tasks.md should be immediately executable - **each task must be specific enough that an LLM can complete it without context beyond the feature's design documents.** This does not require copying those documents into task descriptions."

以及那个反「约束复制」的规定：data-model.md 是字段约束的**唯一真源**，任务里用引用（`data-model.md` + `Entity.field`），不要复制约束散文，也不得与真源冲突。

### 3.4 `/implement` 与 `/analyze`：两道防假完成的闸

`/implement` 里两道：

> "**Check checklists status** ... Treat checklist markers as a read-only gate: scan checkbox state, report status, and ask before proceeding when needed; **do NOT modify checklist files or markers**"
> "**IMPORTANT** For completed tasks, make sure to mark the task off as [X] in the tasks file."
> "**Follow TDD approach**: Execute test tasks before their corresponding implementation tasks"

`/analyze` 是只读复查，专门抓「spec 说要的 / plan 打算做的 / tasks 真列的」三者不一致：

> "**STRICTLY READ-ONLY**: Do **not** modify any files."
> 六个检测 pass：Duplication / Ambiguity / Underspecification / ...（原文列到 6 项，限 50 条以内，其余归入 overflow 汇总）
> 它会建 `Task coverage mapping`（每个任务映射到 requirement/story），这正是「假完成」的检测手段：任务勾了但没覆盖任何 requirement，就露馅。

---

## 4. AWS Kiro（EARS 句式、三件套、steering）

来源：`kiro.dev` 官方文档，我抓的是它的 `.md` 端点（如 `https://kiro.dev/docs/specs/feature-specs.md`），是站点给 LLM 的纯文本版本。

### 4.1 三件套

> "Every spec generates three key files ... **requirements.md** (or **bugfix.md**) - Captures user stories, acceptance criteria, or bug analysis in structured notation; **design.md** - Documents technical architecture, sequence diagrams, and implementation considerations; **tasks.md** - Provides a detailed implementation plan with discrete, trackable tasks"
> 落盘位置：`.kiro/specs/<name>/`。

流程是**三阶段＋阶段闸**：Requirements →（人满意）→ Design →（人满意）→ Tasks → 实现。而且有两条变体：**Requirements-First**（先行为、后设计）与 **Design-First**（先架构/伪代码、后反推需求）。官方明确说不能中途换：

> "Can I switch workflows after starting a spec? **No**, you must choose a workflow when creating the spec."

### 4.2 EARS 句式怎么写、为什么这么写

原文（`feature-specs.md` → "Requirements with EARS Notation"）：

> "The `requirements.md` file uses **EARS (Easy Approach to Requirements Syntax)** notation to provide structured, testable requirements. Each requirement follows this pattern:
> ```
> WHEN [condition/event]
> THE SYSTEM SHALL [expected behavior]
> ```
> For example:
> ```
> WHEN a user submits a form with invalid data
> THE SYSTEM SHALL display validation errors next to the relevant fields
> ```"

为什么这么写，官方给的理由正好四条：

> - **Clarity**: Requirements are unambiguous and easy to understand
> - **Testability**: Each requirement can be directly translated into test cases
> - **Traceability**: Individual requirements can be tracked through implementation
> - **Completeness**: The format encourages thinking through all conditions and behaviors

补一条：Kiro 的 Bugfix spec 用的是 EARS 的**保持式**变体，用来防回归——

> "**WHEN** [condition] **THEN** the system **SHALL CONTINUE TO** [existing behavior]"
> "Kiro generates property-based tests that validate both the fix and the preservation of existing behavior"

### 4.3 Kiro 有没有「先问问题」的一步？——**有，两种**

**（a）Quick Spec 把提问前置**：

> "Instead of approving each phase before the next begins, **you answer clarifying questions up front** and land directly on an actionable task list."
> "Kiro asks a set of clarifying questions up front - scope, constraints, edge cases, and anything else that affects the output."
> "**The clarifying questions are the key interaction point.** Instead of reviewing and approving each artifact, you front-load your input so Kiro has enough context to produce high-quality specs autonomously."

**（b）Analyze Requirements 是「生成后、设计前」的追问步**：

> "Before moving from requirements to design, you can ask Kiro to analyze your requirements for logical inconsistencies, ambiguities, and conflicting constraints, and gaps."
> 它抓五类：Logical inconsistencies / Ambiguities / Conflicting constraints / Unstated assumptions / Missing edge cases。
> "As findings are ready, **clarifying questions stream into chat**. Each question includes the requirements involved, a plain-language explanation of the issue, and **suggested fixes you can select**."
> "The analysis takes **minutes, not seconds** - cross-requirement reasoning is more computationally intensive than typical Kiro operations."

这条对我们很有启发：**「问」不一定是开工前的一次性动作，可以是「读完自己的产出后再问一轮」**，而且问题要带「涉及哪几条需求 + 人话解释 + 可选修法」。

### 4.4 steering 文件是什么

> "Steering gives Kiro persistent knowledge about your project through markdown files. Instead of explaining your conventions in every chat, steering files ensure Kiro consistently follows your established patterns, libraries, and standards."

- 作用域：workspace（`.kiro/steering/`）／global（`~/.kiro/steering/`），**冲突时 workspace 优先**；global 还能通过 MDM/组策略下发做团队级 steering。
- 内置三件：`product.md`（目的、目标用户、关键功能、业务目标）、`tech.md`（框架、库、工具、技术约束）、`structure.md`（文件组织、命名、import 模式、架构决策）。
- 性质上等价于 OpenSpec 的 `openspec/config.yaml` 里的 `context`：**约束写作，不入产物**。

### 4.5 tasks.md 的勾选格式

**【未验证】** 我抓的 8 篇官方文档（specs / feature-specs / quick-spec / best-practices / analyze-requirements / correctness / bugfix-specs / steering）里**没有**出现 `- [ ]` 的原始示例。文档只说到"discrete, trackable tasks"、"real-time status updates"、"Run all Tasks"、任务有 in-progress/completed 状态、"some tasks ... are already complete ... **Sync Files** 会自动标记"。**我不据此断言它的 checkbox 语法**。

附带一个值得我们抄的机制：Kiro 跑全部任务时会建**依赖图并分波**——

> "Kiro builds a **dependency graph** of the tasks in your `tasks.md` and groups independent tasks into **waves** ... Waves execute sequentially; tasks within a wave execute concurrently."

---

## 5. BMAD（角色与 story）

- 仓库：`bmad-code-org/BMAD-METHOD`，MIT（GitHub API 的 `license` 报 `NOASSERTION`，README 自述 MIT + 商标声明）。
- 现状有两条线：**稳定版 v6.12**（最新 release **v6.12.4**，2026-10-14），**V7 preview alpha**（README 说 ETA 2026-11 中）。我读的是 `V6.12` 分支原文。
- 一句话定位（README）："Agile Ai Driven Development — turn an idea or change request into working software without giving up the thinking."

### 5.1 角色还在，但形态变了

V6.12 分支上确实还有角色化 agent（每人一个 skill 目录）：

```
src/bmm-skills/agents/bmad-agent-analyst/SKILL.md      # Mary, Business Analyst
src/bmm-skills/agents/bmad-agent-pm/SKILL.md
src/bmm-skills/agents/bmad-agent-architect/SKILL.md
src/bmm-skills/agents/bmad-agent-dev/SKILL.md
src/bmm-skills/agents/bmad-agent-ux-designer/SKILL.md
```

（注意：**没有**单独的 Scrum Master 目录；`bmad-sprint-planning` 是一个 plan skill。）

每个 agent skill 的机制是：解析 `customize.toml` 的 `agent` 块（base → team → user 三层合并）→ 载入 persona（role / identity / communication_style / principles）→ 载 config → 打招呼 → **把 menu 渲染成带编号的表然后停下等人选**。原文：

> "Fully embody this persona so the user gets the best experience. Do not break character until the user dismisses the persona."
> "render `{agent.menu}` as a numbered table: `Code`, `Description`, `Action` ... **Stop and wait for input.**"

也就是说「角色化」不只是换人称，而是**用菜单把可选动作变成显式选择**——这跟 round-loop 每轮一个新对话的形态其实很搭。

### 5.2 PRD → 架构 → story 的流程

V6.12 的 plan skills 全表（路径实测）：

```
plan/bmad-product-brief        plan/bmad-prfaq        plan/bmad-prd
plan/bmad-ux                   plan/bmad-architecture
plan/bmad-create-epics-and-stories
plan/bmad-sprint-planning      plan/bmad-spec
plan/bmad-project-context      plan/bmad-generate-project-context
```

所以顺序大致是：product brief / PRFAQ / PRD → UX → Architecture → **epics & stories** → sprint planning。`bmad-create-epics-and-stories` 的 goal 写得很清楚：

> "Transform PRD requirements and Architecture decisions into comprehensive stories organized by user value, creating detailed, actionable stories with complete acceptance criteria for the Developer agent."

### 5.3 story 的格式与颗粒度规则

模板（`templates/epics-template.md` 原文）：

```markdown
### Story {{N}}.{{M}}: {{story_title_N_M}}

As a {{user_type}},
I want {{capability}},
So that {{value_benefit}}.

**Acceptance Criteria:**

**Given** {{precondition}}
**When** {{action}}
**Then** {{expected_outcome}}
**And** {{additional_criteria}}
```

即 **As a / I want / So that ＋ Given/When/Then 验收条件**（注意：跟 Kiro 的 EARS、spec-kit 的用户故事三分法都不同源，但都是「先固定句式再填内容」）。

颗粒度规则（`steps/step-03-create-stories.md` 原文，这几条很硬）：

> "🚪 **ENSURE each story is completable by a single dev agent**"
> "🔗 **CRITICAL: Stories MUST NOT depend on future stories within the same epic**"
> "**Are sized for single dev agent completion**"
> ❌ WRONG: `Story 1.2 requires Story 1.3 to be completed first`
> ❌ WRONG: `"Set up database"` (no user value) / `"Create all models"` (too large, no user value) / `"Build authentication system"` (too large)
> 🚨 DATABASE/ENTITY CREATION PRINCIPLE: ❌ WRONG: Epic 1 Story 1 creates all 50 database tables ／ ✅ RIGHT: Each story creates/alters ONLY the tables it needs

而「提问」就发生在这一步步的共创里——每个 story 写完都要过三问：

> "Present the story to user. Ask: 'Does this story capture the requirement correctly?' 'Is the scope appropriate for a single dev session?' 'Are the acceptance criteria complete and testable?'"

### 5.4 它的另一层：step-file 状态机

BMAD 每个 workflow 都是「一步一文件」，并且把**状态写进产物 frontmatter**：

> "**Micro-file Design**: Each step toward the overall goal is a self-contained instruction file; adhere to one file at a time"
> "**State Tracking**: Document progress in output file frontmatter using `stepsCompleted` array"
> "**Append-Only Building**: Build documents by appending content as directed"
> "🛑 **NEVER** load multiple step files simultaneously"
> "📋 **NEVER** create mental todo lists from future steps"

`epics-template.md` 的 frontmatter 就是 `status: draft` + `stepsCompleted: []` + `inputDocuments: []`。**这跟 round-loop 的「任务文档顶部状态块」是同一个思路**，只是 BMAD 把它放在每个产物文件里。

**它重在哪儿**（对比其它家）：别家重「文档结构」，BMAD 重**角色分工 + 逐步共创 + 文档内状态机**。它的代价是流程重、人多（analyst/PM/architect/UX/dev），单点小改动不划算——所以 V6 也开始强调 "Right-sized process — Go directly to implementation for clear changes"。

---

## 6. 其它（Agent OS / cc-sdd / plan 模式）

### 6.1 Agent OS（`buildermethods/agent-os`，MIT，5,633★）

真实存在的命令集（`commands/agent-os/`）：`discover-standards`、`inject-standards`、`index-standards`、`plan-product`、`shape-spec`。

`shape-spec` 是全篇里**对「先聊」写得最像产品**的一个：

> "Gather context and structure planning for significant work. **Run this command while in plan mode.**"
> "**Always use AskUserQuestion tool** when asking the user anything"
> "**Offer suggestions** — Present options the user can confirm, adjust, or correct"
> "**Keep it lightweight** — This is shaping, not exhaustive documentation"

它的固定六步（每步都是一次提问 + 一次收敛）：① 要建什么（"ask 1-2 clarifying questions if the scope is unclear"）② 有没有视觉参考 ③ 有没有可参考的现有实现 ④ 读 `agent-os/product/`（mission/roadmap/tech-stack）确认对齐 ⑤ 从 `agent-os/standards/index.yml` 挑出「这次可能适用的规范」让用户确认（"Should I include these in the spec? (yes / adjust: remove 3, add frontend/forms)"）⑥ 生成 spec 目录名 `YYYY-MM-DD-HHMM-{feature-slug}/`。

产物目录是固定的五件：

> "**plan.md** — This full plan; **shape.md** — Shaping notes (scope, decisions, context from our conversation); **standards.md** — Relevant standards that apply to this work; **references.md** — Pointers to reference implementations studied; **visuals/** — Any mockups or screenshots provided"

而且 **Task 1 永远是「保存规格文档」**：

> "Now build the plan with **Task 1 always being 'Save spec documentation'**."
> "Task 1 saves all our shaping work before implementation begins."

这条对我们太对口了：round-loop 的第 1 轮天然就该是「把聊出来的东西写回文档并回读确认」。

### 6.2 cc-sdd（`gotalab/cc-sdd`，MIT，3,774★，v3.0）

这个是最像 round-loop 的同路人，它的副标题就是 **"Long-running spec-driven implementation for AI coding agents"**。自述 **Kiro-inspired**，且「Existing Kiro specs remain compatible and portable」。

流程（skills 模式）：

```
kiro-discovery → kiro-spec-init → kiro-spec-requirements → kiro-spec-design → kiro-spec-tasks → kiro-impl
```

三个机制值得直接看：

1. **入口做路由，并落一份 brief**：
   > "**`/kiro-discovery` as the new entry point.** Discovery routes new work into one of: extend an existing spec, implement directly with no spec, create one new spec, decompose into multiple specs, or mixed decomposition. It writes `brief.md` and, when needed, `roadmap.md`, so you can resume a workstream without re-explaining scope."
   —— 注意它承认了一条重要现实：**不是所有活都该开 spec**（"implement directly with no spec"）。这正好对应委托人说的「计划可能粗也可能细」。

2. **长跑实现用「每任务一个新实现者 + 独立 reviewer + 自动 debug」**：
   > "**`/kiro-impl` for long-running autonomous implementation.** When native subagents are available, each task gets a fresh implementer running TDD (RED → GREEN) ... an independent reviewer, and an auto-debug pass when blocked or after repeated review rejection."
   > "**Each iteration handles one task**; recorded task state supports resumption after checking unfinished work and active workers."
   > "Learnings propagate via `## Implementation Notes` in `tasks.md`."

3. **边界注解进任务**：
   > "Tasks carry `_Boundary:_` and `_Depends:_` annotations. Review and validation look for boundary violations, not just style issues."

**提问机制**：README 只说 discovery 做路由和归档 `brief.md`，**没有描述逐条追问的交互形态**（全文搜 "question" 无命中）。所以：cc-sdd 的「先聊」是**路由式**的，不像 clarify/grilling 那样盘问。

### 6.3 Cursor Plan Mode

官方文档（`cursor.com/docs/agent/plan-mode`，注意 `/docs/agent/modes` 会重定向到同一页）：

> "Plan Mode creates detailed implementation plans **before writing any code**. Agent researches your codebase, **asks clarifying questions**, and generates a reviewable plan you can edit before building. Press Shift+Tab from the chat input to rotate to Plan Mode. Cursor also suggests it automatically when you type keywords that indicate complex tasks."

四步：问 → 摸代码库 → 出计划 → 你改完再建。**关键限制：Plan Mode 没有「产出物落盘」的承诺**（计划是 reviewable/editable，但文档没说要写到某个固定文件），也没有勾选清单——它解决的是「先别动手」，不是「先立合同」。

### 6.4 没写进来的

- **Tessl**：`tessl-labs/tessl` 返回 404，我没找到可引用的官方仓库，**不写**（避免凑数）。
- Windsurf plan 模式：未抓原文，**不写**。

---

## 7. grill-me 出处与做法

### 7.1 出处（本机元数据可直接定案）

本机的 skills 注册表 `C:\Users\Maxingyu\.agents\skills\.skillhub\skills.yml` 里三条记录一致：

```yaml
grill-me:
  category: community
  managed_by: skills-hub
  notes: Community skill from mattpocock/skills; local copy matched checked upstream during classification.
  upstream:
    path: skills/productivity/grill-me
    ref: main
    repo: mattpocock/skills
    sha: 84fdeff
```

`grill-with-docs`（`skills/engineering/grill-with-docs`）与 `grilling`（`skills/productivity/grilling`）同仓库、同 sha。

所以：**grill-me 出自 `mattpocock/skills`**（Matt Pocock 的个人 skills 仓库，MIT，329,975★，pushed 2026-11-19），不是 Superpowers 社区变体。

### 7.2 `grill-me` 本身只有一行

`grill-me/SKILL.md` 全文（154 B）：

```markdown
---
name: grill-me
description: A relentless interview to sharpen a plan or design.
disable-model-invocation: true
---

Run a `/grilling` session.
```

`grill-with-docs` 就是它加一句：

```markdown
Run a `/grilling` session, using the `/domain-modeling` skill.
```

**真身在 `grilling`**（1,926 B）。

### 7.3 `grilling` 怎么工作（原文）

> "Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it."

核心机制是 **frontier + 轮次**：

> "Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are already settled — the questions you can ask _now_ without guessing at answers you haven't heard yet. **Ask the whole frontier in one round**: number each question and give your recommended answer. Then **wait for the user's answers before the next round**."

> "Each round the user answers reshapes the tree — settled decisions push the frontier outward and unblock questions that depended on them. Recompute the frontier and ask the next round. **A question whose answer depends on another question still open in this round belongs to a _later_ round, not this one.**"

格式是固定的两行：

```text
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>
```

「事实不用问用户」写得比 spec-kit 还绝对：

> "**Finding _facts_ is your job, never the user's.** When a frontier question needs a fact from the environment (filesystem, tools, etc.), **dispatch a sub-agent to find it** — don't ask the user for anything you could look up yourself."
> "Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait for the sub-agent to report — **ask the rest of the frontier now**."

终止条件 + 一个我们该抄的护栏：

> "The session is done when the frontier is empty: **every branch of the design tree visited, nothing left silently assumed.**"
> "**Do not act on it until the user confirms you have reached a shared understanding.**"

`grill-with-docs` 额外在盘问过程中产出 **ADR 和 glossary**（通过 `/domain-modeling`）——思路是「盘问顺带把决定沉淀成决策记录与术语表」。

---

## 8. 横向对比表

| 阵营 | 是否追问 | 追问方式 | 产物文件 | 颗粒度 | 可勾选 | 增量修订 | 防假完成 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **OpenSpec** | 是（explore） | 一次一问、按依赖排队、每题带推荐；**默认不入库**，只在对话里记 | `proposal.md` + `specs/<cap>/spec.md`（delta）+ `design.md`（条件）+ `tasks.md` | "small enough to complete in one session"，按依赖排序 | ✅ `- [ ] X.Y`，apply 阶段改 `- [x]` | ✅ 独立的 `update-change`（只改不建） | ✅ 严格解析（只认 `x`/`X`，未知标记一律当未完成）＋ apply 禁止「部分完成就勾」＋ archive 前必须 sync 成功 |
| **spec-kit** | 是（`/clarify` 独立命令） | **最多 5 问**、一次一问、必须 2-5 选项或 ≤5 词、每题先给推荐、"Why it matters" 一句 | `spec.md` + `plan.md` + `tasks.md`（+ `data-model.md` / `contracts/` / `research.md` / `memory/constitution.md`） | 按用户故事分阶段；"specific enough that an LLM can complete it without context beyond the design docs"；每任务带文件路径 | ✅ `- [ ] T001 [P] [US1] ... in src/x.py` | 部分（可重跑 `/tasks`、`/converge`） | ✅ `/implement` 先过 checklist 闸且**不许改 checklist**；`/analyze` 只读做覆盖映射 |
| **Kiro** | 是（两处） | Quick Spec **前置集中问**；Analyze Requirements **生成后流式问**（带涉及需求 + 人话解释 + 可选修法） | `requirements.md`（EARS）+ `design.md` + `tasks.md`，在 `.kiro/specs/<name>/` | "discrete, trackable"；跑全量时按依赖图**分波**并发 | ⚠️ 文档只说"trackable / in-progress / completed / Sync Files"，**未见 `- [ ]` 原文** | ✅ 可改 doc 后 **Sync Files** 重建任务（会顺带补mark已完成项） | 中：Sync Files 会扫代码标已完成；有 property-based 测试（Correctness）但非默认 |
| **BMAD** | 是（嵌在共创里） | 每个 story 写完三问（对不对／单次会话够不够／AC 全不全）；agent 用**编号菜单**等人选 | PRD / PRFAQ / architecture / **epics + stories**（`epics.md`）+ sprint plan | **"completable by a single dev agent"**；story 不得依赖同 epic 内后续 story；不许一次建 50 张表 | ⚠️ story 用 Given/When/Then，**不是勾选清单**（进度靠 frontmatter `stepsCompleted`） | 中（step-file 逐步 append） | 中：靠 "SYSTEM FAILURE" 清单和 AC 可测性，无自动机检 |
| **Agent OS** | 是（`shape-spec`，强制 plan mode） | 六步各一次 `AskUserQuestion`，必须给可确认/可调整的选项 | `specs/YYYY-MM-DD-HHMM-slug/` 下 `plan.md` `shape.md` `standards.md` `references.md` `visuals/` | 计划形式，Task 1 固定为「保存规格文档」 | ⚠️ 未见清单语法规定 | 弱（每次重新 shape） | 弱（靠 standards 注入对齐） |
| **cc-sdd** | 是（discovery 路由） | 路由到 5 种处置之一并写 `brief.md`；**未见逐条盘问** | `brief.md` / `roadmap.md` / Kiro 三件套 | 每轮**一个任务**；任务带 `_Boundary:_` `_Depends:_` | ✅（沿用 Kiro 式任务） | ✅ `## Implementation Notes` 回写 tasks.md 支持续跑 | ✅ 每任务**独立 reviewer** + 阻塞时 auto-debug |
| **Cursor Plan Mode** | 是 | 先问再摸代码库 | 无固定落盘产物（plan 可编辑） | 无规定 | ❌ | 弱 | ❌ |
| **grilling / grill-me** | 是（本身就是追问器） | **一轮问整个 frontier**、编号 + 每题带 `➡️` 推荐、按依赖分层；事实自己查 | 无（可选 `grill-with-docs` 产出 ADR + glossary） | 到 frontier 为空为止 | ❌ | — | ✅「nothing left silently assumed」＋「未确认前不许动手」 |

一句话读这张表：**「追问」和「可勾选合同」是两件独立的事**。追问做得最狠的（grilling）不产物；产物做得最硬的（OpenSpec）追问最轻。round-loop 要的是**两者都要**，所以最接近的组合是 `grilling 的 frontier 提问法` + `OpenSpec 的 tasks.md 与勾选语义`。

---

## 9. 活跃度与可信度（版本、最后提交、star、查看日期）

全部数据为 **2026-11-22** 通过 GitHub REST API 实测（`/repos`、`/releases/latest`、`/commits`），非记忆值。

| 项目 | 版本 / 标识 | 最后提交（pushed_at） | Star | Fork | License | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| `Fission-AI/OpenSpec` | 最新 release **v2.1.1**（2026-11-19） | 2026-11-22 | **75,437** | 5,154 | MIT | TypeScript；本机 CLI 为 **1.13.2**（落后），skill 由 1.13.1 生成 |
| `github/spec-kit` | 最新 release **v1.4.3**（2026-11-19） | 2026-11-20 | **150,970** | 13,560 | MIT | Python；创建于 2025-08-21 |
| Kiro | IDE **1.4.215+**（文档提到该版本号的行为差异） | 不适用（闭源商业产品，`kirodotdev` 组织有 issue tracker） | 不适用 | 不适用 | 商业 | 文档站 `kiro.dev`，有 `.md` 端点 |
| `bmad-code-org/BMAD-METHOD` | 稳定 **v6.12.4**（2026-10-14）；V7 preview alpha | 2026-11-22 | **55,613** | 6,204 | MIT（API 报 NOASSERTION） | 我读的是 `V6.12` 分支 |
| `buildermethods/agent-os` | 未取 release；README 指向站外文档 | 2026-10-07 | **5,633** | 831 | MIT | 更新最慢的一家 |
| `gotalab/cc-sdd` | **v3.0**（README "What's new in v3.0"） | 2026-10-22 | **3,774** | — | MIT | npm `cc-sdd`；8 个宿主、17 个 skill |
| `mattpocock/skills`（含 grill-me） | 本机 sha `84fdeff` | 2026-11-19 | **329,975** | 27,731 | MIT | 创建 2026-02-03，star 数极高，建议当作社区热度而非质量背书 |

可信度分级（我的判断）：

- **高**（本机原文＋上游 raw 原文双证）：OpenSpec 的 schema/tasks/勾选语义、spec-kit 的 clarify/tasks/implement 规则、grill-me 的出处与 grilling 正文、BMAD 的 story 模板与颗粒度规则、Agent OS 的 shape-spec 六步。
- **中**（官方文档原文，但产品行为不可从文档完全验证）：Kiro 的 EARS 与三阶段、Quick Spec 的提问、Analyze Requirements、steering、分波执行。
- **低／未验证**：Kiro `tasks.md` 的 checkbox 语法；cc-sdd 的追问交互细节（README 未描述）；OpenSpec v2.1.1 相对本机 1.13.2 的 schema 差异。

---

## 10. 对我们的可借鉴点

针对 `dsh-round-loop` 的 Skill：**先对话把计划聊清楚，再交给 round-loop 执行**。以下每条都对应上文某段原文，可直接落成规则。

### 10.1 「聊」的阶段默认不写文件，但必须给一份可落盘的交接摘要

OpenSpec explore 把「记录在对话里，不记录在文件里」写成硬规则，同时规定「答案不是写入许可」（`Silence is not acceptance`、`Answering design or clarifying questions is never consent to write`）。而它的收口模板（`## What We Figured Out`：problem / approach / open questions / next steps）恰好就是交接格式。

→ Skill 里分两个动作：**聊**（不碰文档）与 **落**（把摘要写进任务文档的 `## 目标` + `## 清单`）。落之前单独问一次 yes/no，得到 yes 才写。这一条能防止模型在聊天中途偷偷改任务文档、把 round-loop 的合同弄脏。

### 10.2 提问：一次一个、每题带推荐、总共封顶、按依赖排队

三家的规则可以合并成一条最有操作性的：

- 顺序：`Resolve the next blocking decision before its dependent details`（OpenSpec）＝ grilling 的 frontier（**只问前置已定的**，不猜答案）。
- 数量：**全程不超过 5 个**（spec-kit `Maximum of 5 total questions across the whole session`），超出的显式记进 `Deferred` 并说理由。
- 形式：`❓ **Q1** <问题？>` + **一行「为什么重要」** + `➡️ <我的推荐>`（spec-kit 的 "Why it matters" 一句 + grilling 的 `➡️`）。
- 质量红线（spec-kit 原文，直接抄）：不许拿**主题标签或需求编号**当问题（`Acceptance device/runtime matrix (FR-023)` 是 INVALID）。
- 事实自己查：`Finding facts is your job, never the user's`（grilling）——别问「你的仓库里有没有 X」。

### 10.3 清单必须能机器读：编号 + 每条自带验收 + 不许把验证堆到最后一组

OpenSpec 的 `- [ ] X.Y` 与 spec-kit 的 `- [ ] T001 [P] [US1] ... in path` 都证明一件事：**复选框不是给人看的，是给执行器解析的**。三条硬规则：

1. `## 清单` 里每行必须是 `- [ ] N.M 描述`（编号是依赖顺序，不是装饰）。
2. 每条都要写**怎么算做完**：`Each task MUST state how to verify completion (a test, command, observable behavior, or delivered artifact)`。round-loop 已经有终验命令的概念，正好接上。
3. **禁止**把测试/文档收进最后一个组：`Do NOT collect testing or documentation into a final group`（原文理由：晚组一跑早组的东西，失败会沿中间所有组回灌，导致返工）。

### 10.4 勾选语义要写死在 Skill 里，而不是留给模型「理解」

OpenSpec archive 那段是全篇最值得逐字抄的防假完成规则：

> 只认 `x` / `X`（空格无所谓），`- [ ]`、`- []`、`- [~]`、`- [-]` **一律视为未完成**，"Never read an unfamiliar marker as complete"。

再叠上 apply 的两条：`Only mark a task - [x] when its specified behavior is fully implemented, not when it is partially done or deferred`、以及「需要超出 spec 的工作时**上报并暂停**，不许静默缩水」。

→ Skill 给 round-loop 定三条：① 只有跑过该条的验收命令（或拿到可指认的证据）才允许把 `[ ]` 改成 `[x]`；② 不认识的标记当未完成，不许自行解释；③ 发现清单不够用时，**停下来改清单**（进 update 动作），不许在轮次里顺手扩范围。cc-sdd 的做法可以借：每轮加一个**独立复查者**（不是实现者本人）来判这条能不能勾。

### 10.5 「第 1 轮固定是保存计划」，收尾要有显式结项动作

Agent OS 把 `Task 1 always being "Save spec documentation"` 写进了命令本身，理由也给了：先把 shaping 的结果落盘，再开始实现。这对 round-loop 几乎是量身定做——每轮新建对话，第 1 轮如果只做「把聊出来的写进文档并回读确认」，后面每轮就都有稳定输入。

对称地，OpenSpec 的 `archive` 提醒我们**结束也要有动作**：合并增量 → 移到 `archive/YYYY-MM-DD-<name>/`。对应到 round-loop：清单清空 + 终验命令通过之后，应有一个「结项」步骤（把结果与终验输出写进 `## 轮次记录` 末尾，并把文档移出待跑队列），否则下一轮会重新读到旧清单又跑一遍。

### 10.6 允许「不开计划」和「中途改计划」是两条独立出口

cc-sdd 的 discovery 承认 `implement directly with no spec` 是一种正当处置；OpenSpec 的 `update-change` 是独立动作且**只改不建**、改之前先做一致性复查（`check them against each other for contradictions, gaps, and duplication`）。

→ Skill 应显式给三个出口，而不是只有「写计划」一条：**直接做**（小改，round-loop 单轮即可）／**开计划**（写 `## 目标` + `## 清单`）／**改计划**（`update`：只改已有段落，改完必须复查「目标 ↔ 清单 ↔ 轮次记录」三者不矛盾）。委托人说「计划可能粗也可能细」，正好可以用这个三分法承接：粗计划就少写清单条目、把设计留给每轮现做；细计划就按 10.3 写到每轮可执行。

---

## 引用

### 本机原文（最可靠）

- OpenSpec explore skill：`C:\Users\Maxingyu\.agents\skills\openspec-explore\SKILL.md`
- OpenSpec propose skill：`C:\Users\Maxingyu\.agents\skills\openspec-propose\SKILL.md`
- OpenSpec apply skill：`C:\Users\Maxingyu\.agents\skills\openspec-apply-change\SKILL.md`
- OpenSpec archive skill：`C:\Users\Maxingyu\.agents\skills\openspec-archive-change\SKILL.md`
- OpenSpec update skill：`C:\Users\Maxingyu\.agents\skills\openspec-update-change\SKILL.md`
- OpenSpec 默认 schema 与模板：`F:\nvm4w\nodejs\node_modules\@fission-ai\openspec\schemas\spec-driven\schema.yaml`、同目录 `templates\{proposal,spec,design,tasks}.md`
- 本机强制路径 skill：`C:\Users\Maxingyu\.agents\skills\product-change\SKILL.md`
- grill-me / grill-with-docs / grilling：`C:\Users\Maxingyu\.agents\skills\grill-me\SKILL.md`、`...\grill-with-docs\SKILL.md`、`...\grilling\SKILL.md`
- grill 出处元数据：`C:\Users\Maxingyu\.agents\skills\.skillhub\skills.yml`（`repo: mattpocock/skills`，`sha: 84fdeff`）

### 上游原文（raw / 官方文档）

- spec-kit `/clarify`：https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md
- spec-kit `/tasks`：https://github.com/github/spec-kit/blob/main/templates/commands/tasks.md
- spec-kit `/implement`：https://github.com/github/spec-kit/blob/main/templates/commands/implement.md
- spec-kit `/analyze`：https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md
- spec-kit `/specify`：https://github.com/github/spec-kit/blob/main/templates/commands/specify.md
- Kiro Specs 总览：https://kiro.dev/docs/specs/
- Kiro Feature Specs（EARS 原文）：https://kiro.dev/docs/specs/feature-specs/
- Kiro Quick Spec（前置提问）：https://kiro.dev/docs/specs/quick-spec/
- Kiro Analyze Requirements（流式追问）：https://kiro.dev/docs/specs/analyze-requirements/
- Kiro Steering：https://kiro.dev/docs/steering/
- Kiro Best practices（Sync Files / 分波执行）：https://kiro.dev/docs/specs/best-practices/
- BMAD `bmad-create-epics-and-stories`：https://github.com/bmad-code-org/BMAD-METHOD/blob/V6.12/src/bmm-skills/plan/bmad-create-epics-and-stories/SKILL.md
- BMAD story 生成步骤（含颗粒度红线）：https://github.com/bmad-code-org/BMAD-METHOD/blob/V6.12/src/bmm-skills/plan/bmad-create-epics-and-stories/steps/step-03-create-stories.md
- BMAD story 模板：https://github.com/bmad-code-org/BMAD-METHOD/blob/V6.12/src/bmm-skills/plan/bmad-create-epics-and-stories/templates/epics-template.md
- BMAD 角色 agent 示例（Mary）：https://github.com/bmad-code-org/BMAD-METHOD/blob/V6.12/src/bmm-skills/agents/bmad-agent-analyst/SKILL.md
- Agent OS `shape-spec`：https://github.com/buildermethods/agent-os/blob/main/commands/agent-os/shape-spec.md
- cc-sdd README（v3.0）：https://github.com/gotalab/cc-sdd/blob/main/README.md
- Cursor Plan Mode：https://cursor.com/docs/agent/plan-mode

### 活跃度数据来源（均 2026-11-22 实测）

- https://api.github.com/repos/Fission-AI/OpenSpec ｜ `/releases/latest` ｜ `/commits`
- https://api.github.com/repos/github/spec-kit ｜ `/releases/latest`
- https://api.github.com/repos/bmad-code-org/BMAD-METHOD ｜ `/releases/latest`
- https://api.github.com/repos/buildermethods/agent-os
- https://api.github.com/repos/gotalab/cc-sdd
- https://api.github.com/repos/mattpocock/skills

---

### 本次调研的脏数据说明

抓取过程中我在 `docs/research/_tmp/` 下留了若干临时原文（spec-kit 的 7 个命令 md、Kiro 的 7 篇 md、BMAD 的 5 个 md、cc-sdd 与 agent-os 的 README，另有几个抓失败的尝试）。任务边界只允许我写 `docs/research/parts/`，所以已删除该临时目录；上面的引用全部指向上游 URL 或本机 skill 路径，可重新获取。
