# dsh-round-loop

一份任务文档，一个对话干不完。这个插件让文档「一轮一轮」被推进：每轮新建一个对话，先发开场句（自己读目标、
活跃清单与最近轮次记录，按颗粒度自选一小块），等这一块真的做完、安静下来，再发收尾句（把结果写回文档）；
收尾事务把已勾项自动移进 `## 已归档`，然后判 `done` 或回到 `ready` 开下一轮。

文档是 v2 五段：状态块、`## 目标`、`## 清单`、`## 已归档`、`## 轮次记录`。没有 `## 下一步`：
每个新 Agent 自己重读最新文档选这一轮做什么，插件不维护指路指针。

插件不持有执行队列，也没有「进行中」的轮次表：**轮次只在文档里**。它每 1.5 秒读一次文档顶部的状态块，
按六个状态各自决定动作；重启从文档接着跑，不需要图文件，也不需要进度数据库。

两半：
- **Host 半身**（`lib/index.js`）：ticker、`round_loop` 工具、面板路由；
- **Web 半身**（`lib/client.js`）：右侧边栏的「轮次循环」页签——一个会话一块，盯着它所在工作区的那一份计划
  （钉住的工作区与标题、单计划监控窗口的三态与三个动作按钮、当前轮对照；选文档与新对话设置各是一个弹窗）。

另有一条不依赖 DSH 的命令行（`bin/round-loop.mjs`）：文档的格式化、判定、勾选、写状态都能离线跑，
CI 也能调。下面先讲怎么装、怎么跑，再讲命令行与文档格式。

---

## 装进 DSH、启用、回滚

只依赖 Node.js >= 20（ESM，无第三方依赖，无构建步骤）。没有依赖要装，**不用 `npm install`**。

插件是一个 DSH bundle（`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`dsh.plugin: true`）。
三种装法，效果一样。

**从 GitHub 地址装**（推荐，不用克隆）：

桌面端：侧栏「插件」→「添加插件」，粘贴：

```
https://github.com/heibaoxia/dsh-round-loop
```

Web / CLI：

```
dsh plugin --profile web add github:heibaoxia/dsh-round-loop
```

**从本地源码装**：

```powershell
git clone https://github.com/heibaoxia/dsh-round-loop.git
```

```
plugin_manager install_bundle target = "<克隆下来的目录>"
```

**从 npm 装**（包发到 npm 之后）：

```
plugin_manager install_bundle target = "dsh-round-loop"
```

装完重启 DSH（桌面端重启应用，CLI 重跑 `dsh web`），再刷新页面，确认：

```
plugin_manager list_plugins                 # 看 "轮次循环" 那一行，确认已启用
```

- **启用 / 停用**：`plugin_manager set_plugin`（或 `set_bundle`）按 `list_plugins` 给出的 id 切换。
  装完通常会通过 HMR 直接生效；替换已安装的同名包要重启 DSH 才会加载新的 JS。
- **回滚**：停用插件即可。文档里的状态块无害：`round-loop status` 仍能读，`round-loop state` 仍能改；
  插件不会在停用期间动任何文件。
- **面板在哪**：右边栏。会话标题栏右角的展开按钮 → 指南 → 「轮次循环」；**左栏图标与中央整页已经移除**
  （见下面「面板」一节，**BREAKING**）。

---

## 一轮在代码里怎么走

```
                 ┌──────────────────────────── 人点停（stop）───────────────────────────┐
                 │                                                                       ▼
  ready ──开一轮──▶ running ──模型写──▶ worked ──安静──▶ closing ──安静──▶ 复核
    ▲  ①写 running     │ ②建会话      │       ③写 closing   │       ④清单 + 终验
    │    ③发开场句      │   发开场句    │         发收尾句     │
    │                  └──── 超时/失败 ─────┐               ├─ 有未勾项 ──▶ ready（round+1）
    │                                     ▼               ├─ 清单空 + 终验 0 ──▶ done
    └────────── 人点恢复（resume） ── blocked ◀── 假完成 ──┘
                                    ▲   ▲   ▲   ▲
                        终验没过 ───┘   │   │   └─── 到轮数上限 / 连续 2 轮空转 / 单轮超时
                                       └───┴── 会话建不出来 / 话发不出去 / 写不进文档
```

代码里的一轮（`lib/runner.mjs` 的 `tickOne`）：

1. **读**：只读文件（状态块 + `## 清单` 的行）。文档是唯一真相，内存里不存进度。
2. **判文档**：每一拍先用刚解析出来的模型跑一次 `check`（不额外读盘）。`ready` / `worked` / `closing`
   不合法就写 `blocked`（原因 `check-failed`），不开对话、不发收尾句、不判 `done`；`running` 不判
   （中间态可能短暂缺行），`done` 只提示不改写，别的 Host 正在跑的只记备注。
3. **判动作**：`lib/core/decide.mjs` 是纯函数，输入「状态 + 清单计数 + 多久没动静」，输出开一轮 / 等 / 发收尾 / 判 done / 写 blocked。
4. **开**：`ready` 先以比较交换写 `running`（带 `owner` 与 `baseline`），写成功才建会话、发开场句；
   两个 Host 同时看到 `ready` 时只有一个能写进去，另一个只读。
5. **等**：只认文档里的 `state`，不看模型说了什么。`worked` 之后要**又安静又没被改**：
   `settleSeconds`（默认 60）内既没有新回合、文档 mtime 也没动，才判这一轮有没有进展、才发收尾句。
   刚写完 `worked` 的那几秒里，清单和轮次记录可能还在下一笔写；插件不会把这种中间态判成假完成。
   状态块里声明了 `wait` 时，先等那条命令退出 0（见下面「外部等待」一节），再走静默窗。
6. **收**：发收尾句之前先把 `worked` 写成 `closing`；写不进去就不发。收尾回合也安静之后重新读文档，
   **再判一次合法性**，再判这一轮有没有进展（`completedTotal` 或 `planTotal` 增加）。有进展就把已勾项移进
   `## 已归档`、追加一条事件、更新两个哈希与下一轮基线、推进状态——**一次原子写**；还有未勾项 → `ready` 并
   把 `round` 加一，清单清空且终验通过 → `done`。两个累计量都没增加 → `blocked(false-done)`；复核没过就写
   `blocked(check-failed)`，不跑终验、不签字完成。

**为什么 `worked` 与 `closing` 分两格**：`worked` 是「执行方说它做完了」，`closing` 是「插件已经决定收尾、正在等它把结果写回」。
分两格是因为这两句话的可信度不同：`worked` 可能撒谎（所以要查清单哈希），`closing` 是插件自己写的（所以只等回写安静）。
合成一格就分不清「它说做完了」和「我们已经在收尾」，假完成也没法在发第二句之前拦住。

`done` 只由 runner 在复核清单与终验之后写；执行方自己的写权限只有 `running → worked` 与 `worked → done`。

---

## 命令行怎么装

只依赖 Node.js >= 20（ESM，无第三方依赖，无构建步骤）。没有依赖要装，**不用 `npm install`**。

```powershell
# 直接用（把 round-loop 换成 node bin/round-loop.mjs）
node bin/round-loop.mjs --help

# 或者把 CLI 挂到 PATH 上（可选，会建一个全局软链）
npm link
round-loop --help

# 不想要了就摘掉
npm unlink -g dsh-round-loop
```

`--help` 退出码 0，列出六条命令（`archive` 是维护入口，正常自动接力不需要人调用）；每条命令也有自己的帮助：

```powershell
node bin/round-loop.mjs adopt --help
node bin/round-loop.mjs check --help
node bin/round-loop.mjs status --help
node bin/round-loop.mjs tick --help
node bin/round-loop.mjs state --help
node bin/round-loop.mjs archive --help
```

---

## 六条命令

文档路径放在命令名后面，选项放在最后。每条命令都支持 `--json`（一个可 `JSON.parse` 的对象，字段名稳定）。

### 1. `adopt`：把一份随便写的 Markdown 转成任务文档格式

```powershell
node bin/round-loop.mjs adopt <文档> --dry-run     # 先看 diff，不写盘
node bin/round-loop.mjs adopt <文档>               # 真写（原子写：临时文件 + 改名）
node bin/round-loop.mjs adopt <文档> --items <清单文件>   # 清单由你给，一行一项
node bin/round-loop.mjs adopt <文档> --dry-run --json
```

- 只插入顶部状态块与 v2 五段 `## 目标` / `## 清单` / `## 已归档` / `## 轮次记录`，**原文每一行按原顺序逐字节保留**；
  原文一段结构小节都没有时整套骨架插在最前面、原文整体沉到下面；已经有部分小节时，只把缺的插在它该在的位置；
- `format: 1` 的存量文档**原地升级**：只把格式号改成 2，并在 `## 清单` 之后插入空的 `## 已归档`；
  清单勾选状态、轮次记录与其他正文逐字节保留（不会替人自动归档已有 `[x]` 项）；
  注意这是 CLI 的迁移命令；面板里的「格式化」不原地改源文件，只写工作区的 `round-loop/plan.md`。
  `format: 1` 文档在面板里不能直接加载或开跑；
- 清单来源固定顺序：① 原文 `## 清单` 已有的条目 → ② `--items` 给的清单 → ③ 正文里第一段勾选项。
  ②③ 都没有时 **退出码 3**，stderr 写「需要人给一份清单」；它不会自己编一份「你做过什么」；
- `--items <清单文件>`：一行一项，`- [ ]` / `- [x]` 前缀可带可不带（不带按未勾），空行忽略；
  顺序、文本、勾选状态原样落盘。文件读不到、或者有一条是空的 → **退出码 1**，文档一个字节不改；
- 原文 `## 清单` 已经有条目时，`--items` 给的整份被忽略（不会替换正在用的清单）；
- `suspect`：`--json` 里列出「看起来是清单但不会被算」的行——缩进子项、`*` / `+` 列表符、有序列表、
  表格里的勾选、`-[]` 这类少空格的写法，逐行给 `line` / `text` / `reason`。**只报不改**；
  不带 `--json` 时这些行逐行打到 stderr，退出 3 也会打，让人看得见还差哪几行；
- 幂等：对已经是 v2 目标格式的文档再跑一次，输出与原文件逐字节相同，退出 0；
- 状态块写坏了（`format: 99` 之类）只重写状态块，正文与清单一行不动；
- 写完状态是 `blocked`、理由「adopt 完成，等人确认」。**格式化是准备，不是批准**：要开跑得人手动
  `state --expect blocked --set ready`。

清单文件长这样（`items.txt`）：

```
[x] 建 package.json
- [x] 写 bin/round-loop.mjs 骨架
- [ ] 实现 parseDoc
```

`--json` 里新增两个字段：`suspect`（上面说的可疑行数组）与 `ignoredItems`（`--items` 被忽略的条数），
还有 `provided: { count, checked }` 说明这次收到几条、其中几条已勾。

### 2. `check`：机械判定（只读，不改 mtime）

```powershell
node bin/round-loop.mjs check <文档>
node bin/round-loop.mjs check <文档> --prev <上一份文档>     # 再比一轮单调约束
node bin/round-loop.mjs check <文档> --prev <上一份文档> --allow-remove
node bin/round-loop.mjs check <文档> --json
```

判定分两层：

| 层 | 判什么 | 退出码 |
|---|---|---|
| 格式 | 状态块在不在、`format` 必须是 2（`1` 是迁移输入，不是当前文档）、`state` 合不合法、`round` 是不是整数、v2 五段齐不齐 / 顺序 / 重复、`## 下一步`、归档区带勾选框、`archiveHash` 不一致、`progressBaseline` 格式 | 1 |
| 证据 | `done` 但清单未勾不为 0；`worked` 但两个累计量都没增加（假完成）；给了 `--prev` 时的条目身份与归档转移 | 2 |

`format: 1` 不再算当前文档：`check` 退出 1，说明只接受 `format: 2`，并指向「格式化」（或 `adopt`）生成 v2 文档；
源文件保持原样。`suspect`（`- [~]` 这类第三态标记）只报不改，本身不改退出码。

`check --prev` 把活跃清单与归档区当成一个条目多重集比：旧未勾项必须还在、旧已勾项可以留在清单或进归档区、
旧归档项不许被替换、新条目必须从未勾开始。删项要人显式放行（`--allow-remove`）。

### 3. `status`：现在在哪一步

```powershell
node bin/round-loop.mjs status <文档>
node bin/round-loop.mjs status <文档> --json
```

人看的样子：

```
state: ready
round: 2
total: 5
done: 2
remaining: 3
archived: 10
completedTotal: 12
planTotal: 15
hash: a479823f1badeb13
archiveHash: 0123456789abcdef
```

`--json` 还给出 `format`、`baseline`、`progressBaseline` 与 `path`。`total` / `done` / `remaining` 只算活跃清单，
归档项单独进 `archivedTotal`；`completedTotal = archivedTotal + 活跃已勾`，`planTotal = archivedTotal + 活跃全部`。
正文里写着「已完成 8 项」不算数：只按 `## 清单` 的行数。

### 4. `tick`：勾选一项，或撤销勾选

```powershell
node bin/round-loop.mjs tick <文档> --item 3
node bin/round-loop.mjs tick <文档> --item 5 --undo
node bin/round-loop.mjs tick <文档> --item 3 --json
```

- `--item N` 是 1-based 序号，按 `## 清单` 里的顺序数；
- 只改清单里对应的那一行：其余字节一个不动（行尾风格、缩进、正文都保留）；
- `--undo` 把一项改回 `- [ ]`，并在 `## 轮次记录` 追加一行「撤销勾选 #N」——撤销是要人看见的事件；
- 序号不存在、已经勾过、撤销没勾的项：退出 1，不写盘。

### 5. `state`：带比较交换地写状态

```powershell
node bin/round-loop.mjs state <文档> --expect ready --set running
node bin/round-loop.mjs state <文档> --expect running --set blocked --reason "终验命令退出 1"
node bin/round-loop.mjs state <文档> --expect ready --set running --json
```

- **必须**同时给 `--expect <旧状态>` 与 `--set <新状态>`；旧值对不上退出 **4**，文件一个字节都不动；
- `--set` 只接受六个状态之一，而且转移要合法（这张表就是所有权）：

  ```
  ready    → running | blocked
  running  → worked  | blocked
  worked   → closing | done | ready | blocked
  closing  → ready   | blocked
  blocked  → ready
  done     → （空：只进不出）
  ```

  所以 `closing → done`、`running → done` 都会被拒（退出 2）：`done` 只能在 `worked` 之后；
- 写 `done` 还要求清单未勾为 0（退出 2），由插件复核，不是模型自己签字；
- 写 `running` 时顺手把 `baseline` 更新成当前清单哈希（新一轮从这里算「有没有推进」）；
- `--reason` 给 `blocked` 写原因；不带 `--reason` 且离开 `blocked` 时会把旧理由清掉。

### 6. `archive`：维护入口（正常接力不需要人调）

```powershell
node bin/round-loop.mjs archive <文档> --dry-run
node bin/round-loop.mjs archive <文档>
node bin/round-loop.mjs archive <文档> --json
```

- runner 在每轮收尾事务里**自动归档**：把活跃清单里已勾的项移进 `## 已归档`（去掉勾选框）、追加一条事件、
  更新 `archiveHash` 与活跃清单哈希、推进状态——同一次原子写。日常跑不要求人调 `archive`；
- 这条命令给旧文档迁移、预演和故障恢复用：只在状态是 `ready` / `done` / `blocked` 时执行，
  `running` / `worked` / `closing` 时拒绝，文件一个字节都不动；
- 没有已勾项 → 退出 0，不追加空归档行、不追加轮次记录；`--dry-run` 只报告会移动哪些行；
- 归档**不改变** `completedTotal` / `planTotal`（条目只是从活跃队列移出），也不把维护动作算成 Agent 的进度；
- `format: 1` 文档先跑 `adopt` 升级，`archive` 不擅自改格式；
- 写盘在同一个文件锁内重读并比较状态、活跃清单哈希、归档哈希；对不上退出 **4**，不覆盖别人的修改。

### 并发：写锁 + 比较交换

会改文件的命令（`adopt` / `tick` / `state` / `archive`）都会先拿同目录的 `<文档>.round-loop.lock`，拿到之后**重读一遍**再判再写：

- 两个进程同时用 `--expect ready` 把状态改成 `running` → 一个退出 0，另一个退出 **4**（它重读时已经是 `running`）；
- 进程被 kill 留下的锁超过 10 秒会被当成过期锁清掉，不会永久卡住；
- 写锁拿不到（等 3 秒）也退出 4。

`tick` / `adopt` 不带 `--expect`：它们不动状态块，靠锁 + 写前重读保证不会把别人刚写的状态盖回去。

---

## 文档格式

```markdown
<!-- round-loop
format: 2
state: ready
round: 2
baseline: a479823f1badeb13
progressBaseline: 12/15
archiveHash: 0123456789abcdef
-->

## 目标

- 一句话：什么样的活算这一块

## 清单

- [x] 建 package.json
- [ ] 实现 adopt

## 已归档

- 写 bin/round-loop.mjs 骨架
- 实现 parseDoc

## 轮次记录

- 2026-11-21 15:00 第 2 轮 · 清单 2/3 · 归档 1 项 · → ready
```

- v2 固定五段，按上面的顺序：状态块、`## 目标`、`## 清单`、`## 已归档`、`## 轮次记录`。
  没有 `## 下一步`（出现即格式错）；**当前可运行的任务文档只有 `format: 2`**：`format: 1` 仍能解析、能 `status`，
  但 `check` 退出 1、runner 不开轮，只能作为「格式化」或 `adopt` 的迁移输入；
- 状态块是文件开头的一段 HTML 注释（允许 BOM 与空行），Markdown 渲染时不可见；插件只认这种注释，
  别人写的 `<!-- prettier-ignore -->` 不会被误读；
- 必填字段 `format`（必须是 `2`）/ `state` / `round`；可选 `owner` / `session` / `baseline` /
  `progressBaseline` / `archiveHash` / `reason` / `updated`；多出来的字段原样保留、不影响判定；
- 六个状态：`ready`（待下一轮）/ `running`（正在执行）/ `worked`（待收尾）/ `closing`（正在回写）/
  `done`（这份文档的活做完了）/ `blocked`（卡住等你）；
- 执行方只有两个写权限：`running → worked`、`worked → done`，其余转移由插件收口（`done` 风险最高，要复核）；
- 除状态块、清单勾选符、归档投影与插件自己追加的轮次记录，插件不改文档任何字节。

**两个累计量**：`completedTotal = 已归档条目数 + 活跃清单已勾数`，`planTotal = 已归档条目数 + 活跃清单全部数`。
runner 在写 `running` 时把当时的值存进 `progressBaseline`（`12/15`），收尾时只认这两个数有没有增加：
完成一条已有项 → `completedTotal` 增；保留原条目并追加未勾细化项 → `planTotal` 增。只改正文、只改条目文字、
只改排序都不算推进（`blocked(false-done)`）；任一累计量回退 → `blocked(progress-regression)`。

`baseline` = 活跃清单行（去掉首尾空白、`\n` 连接）的 sha256 前 16 位，只做变化指纹与并发保护；
`archiveHash` = `## 已归档` 行的同款哈希，对不上时 `check` 失败、runner 停住。**哈希不是完成证明**，
两个累计量的增加才是本轮推进证据；`done` 只说明这份任务文档的活跃清单已清空（配置了终验命令时还要求它退出 0），
不代替对文档范围以外结果的判断。

---

## 停止条件

停下来的每一条都写 `blocked` 并在 `## 轮次记录` 留一行；`blocked` 之后**不会自己起来**，接着跑只能靠人
（面板「重跑这一轮」或工具 `resume`），或者人手工把状态改回 `ready`。

**文档合法性先于其余各条判定**：每一拍先拿当前解析结果跑一次 `check`（不额外读盘），退出码非 0
（缺状态块 / 缺小节 / `format` 不认识 / `state` 自造 / 证据不符）就写 `blocked(check-failed)`，
不开对话、不发收尾句、不判 `done`。停住之后文档仍然不合法时**只记面板备注、不重写状态块**，
所以 `updated` 与 `## 轮次记录` 不会被每 1.5 秒刷一次。

| 层 | 什么时候停 | 谁判 | 文档里的原因 |
|---|---|---|---|
| 文档不合法 | 每拍 `check` 退出码非 0（含 `closing` 安静后的收尾复核） | ticker | `check-failed`（文档 check 没过） |
| 本轮结束后停 | 面板「下一轮停止」/ 工具 `stop`：跑着三态只排停，这一轮收尾事务里生效；`ready` 时立刻停住 | 插件 | `human-stop`（人叫停） |
| 强制停止 | 面板「强制停止」/ 工具 `stop` 带 `force: true`：跑着三态按下那一刻立刻生效；`ready` 时仍立刻停住 | 插件 | `human-force-stop`（人强制停止） |
| 轮数上限 | 已收 `maxRounds`（默认 20）轮、清单还有未勾项 | ticker | `max-rounds`（到轮数上限） |
| 连续 2 轮空转 | 收尾时两个累计量连续两轮都没有增加 | ticker | `idle-rounds`（连续 2 轮空转） |
| 终验非 0 | 清单清空后终验命令退出码非 0 / 超时（默认 600 秒） | ticker | `gate-failed`（终验没过） |
| 外部等待条件坏了 | `wait` 命令退出码既不是 0 也不是 1、命令起不来、或单次超时（默认 60 秒） | ticker | `wait-broken`（外部等待条件坏了） |
| 等外部事件超时 | 这一轮等 `wait` 已经超过 `waitTimeoutMinutes`（默认 720 分钟） | ticker | `wait-timeout`（等外部事件超时） |

跑着三态（`running` / `worked` / `closing`）和 `blocked` 的面板上是同一档的三个按钮：
`下一轮停止` / `强制停止` / `重跑这一轮`。跑着时前两个可点、重跑禁用；停住时只有重跑可点（还要求会话没在跑）。
三个按钮等宽、同一行，启用状态用颜色区分：软停中性、强制停止危险色、重跑主色。

**软停（默认）**：**这一轮照常收完，下一轮不开**。跑着的三种状态（`running` / `worked` / `closing`）
按下「下一轮停止」不改状态、不打断当前这一轮，只给状态块加一行 `stopAfter`（`worked` 还在等外部事件时顺手清掉 `wait`）：
这一轮该归档的归档、该记账的记账，收尾事务那一刻才把本该写 `ready` 的地方改写成 `blocked(human-stop)`。
`ready` 时没有正在跑的轮次，按下就立刻停住。反悔的路径是「等这一轮收完 → 停住 → 点重跑这一轮」，已归档的活不重做。
`stopAfter` 不参与任何判定：假完成 / 进度回退 / 空转 / 终验没过照样按更具体的原因停。

**强制停止（`force: true`）**：给「这一轮已经不可能自己收尾」用 —— 会话被删了、卡死了、找不回来。
跑着三态按下的那一刻就写 `blocked(human-force-stop)`，**这一轮作废**：不等收尾、不归档已勾项、不加轮号、
不跑终验；同一次写入清掉 `session` / `wait` / `stopAfter` / `activeSince`，被放弃的轮号留在 `extras.active`
（`round` 仍是已收完的轮数）。它**不碰会话**：不取消、不发消息、不打断，原来的对话还活着就随它去；
之后它再把文档写成 `worked`，因为 `session` 已清，最多落 `blocked(no-session)`，不会被当成收尾信号开下一轮。
点击它先在原地展开一次确认（这一轮不等收尾、已勾项不会归档、会话不会被停掉），确认后才发请求。

**重跑这一轮**：只在文档 `blocked`、且当前绑定会话不是 `active` / `unknown` 时可点。它等价于 `resume`：
用新会话重跑被放弃的那一轮，清单与正文不动、已勾项不归档、轮号不前进。停住但旧会话还在跑时按钮是灰的，
面板会写「会话还在运行：等它停下来」；要彻底停掉那个对话，得自己去会话里结束它。

**会话被归档 / 删掉之后**：这一轮不会自己收尾。文档还是 `running`，会话却已经不活动，`stopAfter`
排着也永远等不到收尾事务；不处理只能等单轮超时（默认 360 分钟）。面板会显示「文档与会话未对齐」，
并提示：先点「强制停止」停住，再点「重跑这一轮」用新会话重新跑。这两步都是人点的；插件不会自动停、也不会自动重跑。

两条豁免：`done` 只进不出，被人改坏只在面板提示、一个字节都不写；`running` 且 `owner` 不是本 Host
（别的 Host 正在跑）时不判、也不写 `blocked`，只在自己的面板备注里说明。`running` 期间不判，
是因为 Agent 正在写文档时中间态可能短暂缺行；`worked` 期间也先等安静窗，再判这一轮有没有进展。

另有三条保险丝，落在同一个 `blocked` 上、原因各不相同：单轮超时（`round-timeout`，默认 360 分钟没有变化）、
会话建不出来（`create-failed`）、话发不出去（`prompt-failed`、`closing-failed`）、写不进文档（`write-fail`）。
「假完成」（两个累计量都没增加，哪怕清单哈希变了）在安静窗过后由收尾判定写 `blocked(false-done)`；条目被删或被替换
写 `blocked(progress-regression)`。删项只能由人用 `--allow-remove` 显式放行。归档区被手工改过
（`archiveHash` 对不上）时由 `check` 的证据层按第一条写成 `check-failed`——文档合法性先判，所以它不会绕过判定继续收尾。

---

## 工作时间：只在人指定的时段开下一轮

DeepSeek 的价格按时段走：工作日白天是峰时，其余时段（含周末、节假日）是谷时。白天不想烧钱，
就配一张**工作时间表**：它只决定「现在开不开下一轮」，不是第六种停止条件。

- **全局一份**：存在 `~/.dsh/round-loop/settings.json` 的 `schedule` 字段里，所有计划共用；
  不写进任务文档，也不按计划各存一份。改表只影响之后的判断，不碰正在跑的那一轮。
- **只有人能配**：面板顶部的「工作时间」按钮；工具 `save` / `start` 传了 `schedule` 会被忽略并说明。
  和终验命令同一条边界：agent 不能自己把窗口放宽。
- **窗口内才开**：状态是 `ready` 时，窗口外只等——不写状态、不写 `blocked`、不建会话；
  窗口开始后的下一拍自己开，不用人点。
- **窗口结束不打断**：`running` / `worked` / `closing` 照常跑完、照常收尾；收尾后是 `ready`
  就停在窗口外等下一个窗口。窗口到点 MUST NOT 写 `stopAfter`、MUST NOT 写 `blocked`。
- **`blocked` 不自动恢复**：窗口开始不会把 `blocked` 改回 `ready`；真失败、人叫停仍等人。
- **没有表 = 不限制**：没配 `schedule`，或 `enabled: false`，行为与没有这个能力时完全一样。

### 三类日与窗口写法

一天按这个顺序归类：日期在 `holidayDates` 里 → 节假日；否则周六日 → 周末；否则工作日。
调休上班的周六仍算周末（不设「补班日」），节假日日期由人维护。

```json
{
  "enabled": true,
  "workday": ["12:00-13:50", "18:00-23:30"],
  "weekend": [],
  "holiday": ["00:00-24:00"],
  "holidayDates": ["2027-01-01"]
}
```

- **一行一个** `HH:MM-HH:MM`；面板上是三个多行框，一行写一个窗口。
- **起点算在内、终点算在外**：`12:00-13:50` 表示 12:00:00 在窗口内、13:50:00 已经在窗口外。
- **`00:00-24:00` 是整天**；`24:00` 只能当结束时刻。
- **空列表 = 这一类日不跑**（例如周末一条都不写，就整个周末不开新轮）。
- **跨夜要拆成两条**：写 `22:00-06:00` 会被拒绝，改成 `22:00-24:00` 与 `00:00-06:00`。
- **按 Host 本地时间判定**（Host 在 Asia/Shanghai 时就是北京时间），日期键也是本地日期。

### 配置写坏了按窗口外

保存时逐条校验：任何一条非法就拒绝整次保存，面板指出第几行，`settings.json` 一个字节不变。
读的时候再校验一次：表被手改坏、或 `settings.json` 整个读不出来，一律按**窗口外**处理，
面板上写明原因——宁可少跑，也不在峰时偷偷跑。重新打开「工作时间」保存一次就能修好。

### 面板怎么用

顶部固定行（标题 + 工作区名 + **工作时间** + 选择文档）里点「工作时间」，打开的是独立的弹窗
（不是「新对话设置」）：开关、工作日 / 周末 / 节假日三块窗口输入、节假日日期，以及只读摘要
（今天算哪类、现在在不在窗口内、下一个边界）。没有加载任何计划时这个按钮仍然可用。

- `ready` 且窗口外：主按钮位换成「窗口外：18:00 自动开跑」，点不动。
- 跑着且窗口已经结束：动作行下面多一行「窗口已结束：这一轮照常收完，下一轮等 18:00」，下一轮停止还在。
- `blocked`：照旧只显示原因与重跑这一轮，不用窗口文案暗示会自动恢复。
- 工具 `status` 多一行摘要（开 / 关、今天哪类、在不在窗口内、下一个边界）；不回显整份节假日列表。

验收命令（离线，不需要起 DSH）：

```powershell
node --test test/schedule.test.mjs test/window-gate.test.mjs
node --test test/panel-schedule.test.mjs
# 活的 Host 半身 + 真时钟 + 真 ticker 的冒烟（约两分钟，会真等到一分钟边界）
node test/manual/work-schedule-smoke.mjs
```

冒烟脚本把四件事都跑一遍：窗口外不开轮、窗口到点自己开一轮、窗口结束不打断正在跑的那一轮、
`blocked` 不因窗口开始自动恢复；截图或文字记录见 [`docs/real-run-2026-11-28/work-schedule-smoke.txt`](docs/real-run-2026-11-28/work-schedule-smoke.txt)。

---

## 外部等待：让一轮等你派出去的活

有些活是「派出去」的：让别的会话写提案、把 change 排进流水线、点开跑，真正的执行要几十分钟到几小时。
让 Agent 自己守着会撑爆上下文；而且它一停，插件按「安静 60 秒」就认为该收尾了。

这时候由**执行方**在本轮状态块里多写一行：

```text
wait: node tools/wait-pipeline.mjs
```

- **谁写**：只有执行方（本轮会话）写；插件不生成、不补全、不改写。不写就是不等，行为与以前完全一样。
- **什么时候生效**：只在状态是 `worked` 之后。`running` 期间插件不跑任何命令（那会和 Agent 抢工作区）。
- **多久探一次**：每 `waitEverySeconds`（默认 30 秒）最多一次；同一拍的面板 / 状态查询复用结果，不重复起进程。
  命令在**工作区根目录**下执行（计划在 `<工作区>/round-loop/plan.md`，相对路径按工作区根算），单次最多 60 秒，超时杀进程树。
- **探针能看到什么**：子进程多两个环境变量——`ROUND_STARTED_MS`（本轮开始的毫秒时间戳，取自状态块的 `activeSince`，没有就是空串）
  与 `ROUND_DOC`（任务文档绝对路径）。条件常是「某个归档目录 / 完成标记出现」，**早于本轮开始的标记不算**，
  否则上一次留下的归档会让条件瞬间成立。
- **退出码三档**：`0` 已满足 → 走原有静默窗再发收尾句；`1` 还没满足 → 继续等，不改状态、不发收尾句；
  其他、命令起不来、超时 → 条件坏了，写 `blocked(wait-broken)`，面板上带退出码与最后几行输出。
- **等停不等成**：等多久都换不来「完成」。`worked` 的语义、`done` 的三票、清单两个累计量一个字没动；
  等满足之后这一轮没有可追踪进展，照样判 `false-done`。
- **等太久**：超过 `waitTimeoutMinutes`（默认 720，面板「更多」里能改）写 `blocked(wait-timeout)`。
- **跳过等待**：等待块里有一个「跳过等待」：清掉这一轮的 `wait`、在 `## 轮次记录` 留一行，状态仍是 `worked`，
  静默窗过后照常收尾。
- **下一轮**：收尾事务（写 `ready` / `done`）会清掉 `wait`；要等什么，下一轮必须自己重新声明。

面板在有 `wait` 时多画一块「等待外部条件」：命令原文、已等多久、上次退出码与时间、三态
（还在等 / 已满足 / 条件坏了）；没有 `wait` 时不渲染。`check` 不管这个字段：它是一条命令，不是枚举。

### 想先看看等起来长什么样

不想先造一份计划？[`docs/wait.md`](docs/wait.md) 是一份五分钟走查：造一份最小计划、写一行 `wait`、
看面板三态（还在等 / 已满足 / 条件坏了）、点一次「跳过等待」，再故意把命令写错一次——
每一步都写清「你应该看到什么」。
两个可以照抄的探针在 [`docs/examples/`](docs/examples/)：`wait-demo.mjs`（等一个标记文件）与
`wait-changes.mjs`（等若干 change 归档，自己处理 `ROUND_STARTED_MS`）。它们是给仓库读者抄的示例，
**插件不读它们**，也不随 npm 包发布。

---

## 面板

面板住在**右侧边栏**，一个会话一块。

> **BREAKING（0.2 → 右栏版）**：入口变了。
> 旧版的「左栏图标 → 中央整页」已经移除（不再注册 `sidebar.panellist` 与 `main`）。
> 新入口是 **会话标题栏右角的展开按钮 → 指南卡片「轮次循环」**；没有会话时右边栏是空的
> （宿主行为，插件不补偿）。页签布局由右栏自己按会话持久化，插件不记「面板开着没」。
> 回滚：恢复旧版插件即可；右栏页签留着也不冲突。

> **BREAKING（0.3 · 单计划）**：面板不再列工作区里的文档，也不再让人选工作区。
> 一个工作区只盯一份计划 `<工作区>/round-loop/plan.md`；选文档与新对话设置各搬进一个弹窗，
> 开场句与收尾句不再常驻可见。回滚只需回滚客户端脚本：Host 侧的 `/docs`、`/workspaces` 路由没删。

### 工作区只跟随当前对话

面板看的是**当前对话所在的工作区**，只显示名字、不提供切换：要在别的仓库里跑，就在那个仓库的对话里打开面板。
解析只有一级：当前会话创建时的目录（Host 侧解析，面板只显示结果）。
当前工作区里没有 `round-loop/plan.md` 时显示空状态，**不会**跳到上次打开的工作区。

旧版按会话存在 localStorage 里的「选了哪个工作区、哪份文档」不再读取：打开面板时清掉，渲染路径里没有它。

### 钉住的那一行

外层是两层：第一行钉住（标题 + 工作区名 + 「工作时间」+「选择文档」），第二层是可滚的状态区。
滚轮只让状态区动，顶部那一行位置与内容都不变；工作区名太长时中间省略，仍然可辨认。
窄右侧边栏单列显示，不出现横向滚动。

### 单计划监控窗口

一个工作区只盯一份计划 `<工作区>/round-loop/plan.md`。状态区只回答「这一份现在到哪了、为什么停住、接下来点哪个」。
只有三种状态：

| 状态 | 判据 | 显示 |
|---|---|---|
| 已加载 | `round-loop/plan.md` 存在且通过格式校验 | 第几轮、状态、清单 `已勾/总数`、卡住原因与下一步、**三个动作按钮**、**逐条清单**（已完成 / 待做）、**当前轮对照** |
| 空 | `round-loop/plan.md` 不存在 | 「还没有加载进文档」+ 选择文档入口；「新对话设置」禁用并写明原因 |
| 读不了 | 存在但校验不过 / 读不到 | 读不了的原因 + 最近一份备份的路径 + 选择文档入口；**不显示动作按钮** |

**三个动作同一档、横向排列**：`下一轮停止` / `强制停止` / `重跑这一轮`，等宽、同一行。
`ready` 仍只有「开始」，`done` 什么都不给（只写「这一份做完了，不再开对话。」）。
可用状态由文档状态加会话状态决定：

| 文档状态 | 下一轮停止 | 强制停止 | 重跑这一轮 |
|---|---|---|---|
| `running` / `worked` / `closing` | 可点（排过停就禁用） | 可点 | 禁用 |
| `blocked`，会话没在跑（`none` / `inactive`） | 禁用 | 禁用 | **可点**（主色） |
| `blocked`，会话还是 `active` 或 `unknown` | 禁用 | 禁用 | 禁用，并写「会话还在运行」 |
| `ready` | 不出现（只有「开始」） | 不出现 | 不出现 |
| `done` | 不出现 | 不出现 | 不出现 |

**首行徽标直接写停法**：`blocked` 时状态徽标旁多一个原因徽标（「人叫停」「人强制停止」等）；
跑着且排了软停时多一个「已排本轮后停」。两种停都叫「停住了」时，不用往下滚就能分清。

**「下一轮停止」**：这一轮照常收完，然后停住，不打断当前这一轮 —— 按钮下面一行写着两种停的差别。
排上之后这一行变成「已排：这一轮收完就停，不再开下一轮」，按钮本身禁用；排没排只看快照里的 `stopAfter`。

**「强制停止」**：跑着的三种状态可点，点开先要一次确认（这一轮不等收尾、已勾项不会归档、会话不会被停掉）；
确认后立刻发 `stop(force)`：这一轮作废、面板显示 `blocked` 与原因「人强制停止」，三个按钮里只有「重跑这一轮」变亮。
它**不打断会话** —— 不取消、不发消息、不打断；要彻底结束那个对话，得自己去会话里操作。

**「重跑这一轮」**：只在文档停住、且会话确实没在跑时可点。它等价于 `resume`：用新会话重跑被放弃的那一轮，
清单与正文不动、已勾项不归档、轮号不前进。会话还在跑或读不到状态时按钮是灰的，面板写「会话还在运行」；
插件不会自己重跑。

面板没有「取消这一轮」「打断」这类入口；「强制停止」就是「不再等这一轮」的整句话。

监控窗口以 Host 每 2 秒推来的那一份快照为准（SSE `/round-loop/api/plan/events`）；
面板不存自己的一份，也不拿上一拍的数据覆盖新快照。

### 面板现在逐条列清单

状态卡片里多了一块**只读清单**，排在动作行之后、当前轮对照之前：顶部的徽标仍旧只报活跃清单的
`已勾/总数`，这块回答「具体是哪几条」。

- **已完成在上**：活跃清单里已经勾掉的（按文档顺序）排最前，接着是 `## 已归档` 的条目，
  按归档顺序倒序（最近完成的离得最近）。每行带勾选符 `✓`、褪色与删除线。
- **待做在下**：按文档顺序列全，一条不省；每行带空心圆 `○`、正常色。
- 已完成超过 5 条时默认只画最近 5 条，多出来的一行「展开全部（共 N 条）」折在下面；
  待做段不折叠。折叠状态只存在面板本地，重开面板回到默认折叠。
- **纯只读**：没有勾选框、没有输入框，点行不发请求；勾选仍然只有执行方改文档或 CLI `tick` 两个入口。
- 一条从未勾变成已勾时有一个 0.9 秒的落定动效；快照没变时 DOM 复用，不会重播。
  系统开着「减少动态效果」时整块不放动效，靠勾选符与删除线照样分得清。
- 老 Host 推来的快照没有 `checklist` / `archive` 字段时，这块整个不画，退回只有徽标的旧样子；
  文档读不了（缺 `## 清单`、`archiveHash` 对不上）时面板按「这份计划读不了」呈现，不渲染清单。

验收命令（离线，不开 DSH）：

```powershell
node --test test/snapshot-checklist.test.mjs   # 快照带上清单与归档；读不了时不产
node --test test/panel-status.test.mjs         # 两段顺序、折叠、只读、动效
```

### 选择文档弹窗

点钉住行（或空状态里）的「选择文档」：

- 填一份任务文档的**绝对路径**，或点「浏览…」走桌面端的系统文件对话框（只列 `.md`）；
  宿主拿不到原生对话框时「浏览…」禁用并说明原因，手填路径始终可用；
- 填完（400ms 防抖）自动发起**只读** `check`（也可以点「检验」重跑）：
  - 通过 → 「格式符合，可以使用」+ **加载这份文档**；
  - 不通过 → 逐条列出缺什么、下一步做什么，并给**格式化**入口；
- **加载这份文档**（`load-plan`）把这份文档原样放进 `<工作区>/round-loop/plan.md`：
  已经在计划位的那份只做校验、一个字节都不写；别处来的先校验、通过才写，旧的一份先改名进 `archive/`。
  源文件全程只读——不修改、不移动、不删除。加载成功后弹窗关掉、监控窗口立刻刷新；
- **格式化副本**不走这条路：它写入成功且复检通过时已经躺在计划位上，面板直接把它当成当前计划、
  弹窗自己关掉，**不会再出现第二次「加载这份文档」**（见下一节）。只有**只通过检验**的源文档
  才要人点「加载这份文档」。

`check` 只读：文档字节与 mtime 都不动；校验通过本身不等于加载——例外是格式化副本：
写入成功且复检通过，就是加载。

### 格式化到 `round-loop/plan.md`

`format: 1` 的老文档、缺状态块或格式不对的文档，都能在同一个弹窗里洗成一份当前格式的计划：

1. 先预览：清单条数、清单来源、将插入几行、状态会写成什么、落点 `<工作区>/round-loop/plan.md`、
   覆盖前的归档位置，以及 `check` 结果；这一步一个字节都不写；
2. 确认后**先把旧的 `plan.md` 改名进** `round-loop/archive/<时间戳>-plan.md`，改名成功才原子写新的；
   备份失败就什么都不写，`plan.md` 一个字节都不动；预览之后源文件被改过也拒绝；
3. 写完回读一遍、再跑一次 `check`：通过时这份副本**就是当前计划**——弹窗自己关掉，状态区写
   「已格式化并加载：<目标>；检查通过；旧计划归档到 <备份>」，监控窗口立刻刷新成它，
   **不会再出现第二次「加载这份文档」**；不通过时弹窗留着、逐条列出问题与最近一份备份的路径，
   面板不把这份计划当成已加载（`plan.md` 已经写进去了，要回滚就用那份备份）。

源文件全程只读：不修改、不移动、不删除。选中文档正在 `running` / `worked` / `closing` 时「格式化」禁用并说明原因；
要替换的那份计划正在跑时也拒绝——替换等于把这一轮的计划挪进 `archive/`。

面板没有解析出工作区时，「格式化」与「加载这份文档」都禁用并写明「还没有解析出工作区：先在左边打开一个对话」；
不会退到源文档所在目录去建 `round-loop/plan.md`（那是另一棵目录树，面板看不到它）。

### 计划目录 `round-loop/`

一个工作区只有一个插件目录，里面只有一份计划：

```
<工作区>/round-loop/
  plan.md              当前计划（插件只读它、只改它）
  plan.json            source（从哪份文档洗出来）与 formattedAt（ISO 时间）
  archive/             每次被替换掉的旧 plan.md，名字 <时间戳>-plan.md
```

- 目录在第一次写入时创建（含 `archive/`），不预建空目录；
- `archive/` 只增不减，插件**不自动清**，攒多了由人自己删；
- `round-loop/` 以外的位置不再产生插件产物：老的 `<计划名>.round-loop.md` 副本**不迁移、不删除、也不认**
  ——重新选一次源文档、洗进新目录就行，源文档一个字节都不动；
- 计划的运行设置（模式、模型、模板、开场句、收尾句……）按 `round-loop/plan.md` 这条固定路径存在
  `~/.dsh/round-loop/`，换计划时**沿用**上一份的设置；要清掉得人显式重置。旧路径的配置键保留不删。

### 当前轮对照：文档与会话

面板把同一轮的两侧并排放着看：**文档阶段**（插件按状态块自己算）和**对应会话**（DSH 的被动会话状态），
外加一个**对齐结果**。轮次仍然只以任务文档为真相；会话观察只用来回答「它现在还在不在跑」。

| 文档阶段 | 对应会话 | 对齐结果 |
|---|---|---|
| `running`，还没绑定会话 | 无当前会话 | 正在创建本轮会话（正常） |
| `running` | 运行中 | 对齐正常 |
| `running` | 未活动 | 文档与会话未对齐（提示，并给一个人点的「重跑这一轮」） |
| `running` | 会话状态未知 | 会话状态未知 |
| `worked` / `closing` | 任意 | 对齐正常（等待静默 / 收尾处理中） |
| `ready` | 不挂上一轮的会话 | 等待下一轮 |
| `done` | 不挂上一轮的会话 | 已完成 |
| `blocked` | 独立显示 | 已阻塞 |

- **`active` 才是主判据**：等待 Subagent、等待宿主输入（提问 / 审批）、有排队消息时，会话仍然显示「运行中」，
  这些只作为细节显示（「等待输入」「有排队消息」「活动但空闲」），不能单独把会话判成停止；
- **「未活动」不等于「已停止」**：`active: false` 只说明当前没有活动 Agent，不证明这条会话永久结束；
- **未知不等于停止**：读取超时、宿主接口不可用、读取出错只显示「会话状态未知」，下一拍重新读；
- **只显示，不自动处置**：未对齐只给提示，不自动改文档、不自动重开会话、不重试、不写 `blocked`；
  开始 / 下一轮停止 / 强制停止 / 重跑这一轮 / 检验仍按原规则工作，监测不新增任何**自动**处置。
  手动出路只有两步：先点「强制停止」停住，再从停住状态点「重跑这一轮」；
- 采样由 ticker 每拍做一次（有界读取 + 短期缓存）：面板每 2 秒刷新读的是最近一次采样，卡片上显示采样时间；
- 文档一旦推进到下一轮，上一轮的会话就不会再挂在新的轮号下面；`ready` / `done` 本来就不绑定会话；
- 本版**没有**通知、第三方监工、自动恢复或纠偏，那属于后续 change。

### 新对话设置弹窗

点状态区底部的「新对话设置」：**对话模式、运营商、模型、思考强度**四个下拉，加**开场句**与**收尾句**两段文本，
再加一个**保存**按钮——一次写盘，不再有「保存任务指令 / 保存次级设置」两个按钮。

开场句输入框上方有一行**只读提示**：写明插件会自动在这句前面加上什么——这份任务文档的绝对路径与「本轮约定」。
所以**开场句只写这一轮的工作要求**，路径不用自己抄；模板里真写了路径也不会出现两遍。这段提示只给人看，
不可编辑、不参与保存，也没有计划时不显示。

- 名单从当前 DSH 宿主读：对话模式来自 `agentPresets`，运营商 / 模型来自 `llm`，思考强度来自所选模型的
  `resolveModelInfo`；读不到时显示可解释的错误，保留「跟随宿主默认」，不影响监控窗口与轮次操作；
- 留空 = 跟随宿主默认；宿主标记为不可用的模式会禁用并写明原因；
- 颗粒度、终验命令、轮数上限收进「更多」折叠；模板（存为模板 / 套用 / 设为默认 / 删除）也在里面；
- 保存过设置的计划优先用自己的值（空值也算显式选择）；只有从没保存过设置的计划才套用默认模板；
- 模板值在保存那一刻复制进计划配置并留下快照，之后再改模板不会回写已经保存的计划；
- 没有计划时这个按钮禁用，旁边写明「先选择文档，才能配置新对话」；
- 有未保存的改动时，关闭（按钮、Esc、点遮罩）先问一句「有未保存的改动」，确认丢弃才关；
- 保存后重新拉一次快照，不用本地草稿覆盖服务端值。

保存只写 `~/.dsh/round-loop/`：每份计划一份 `<路径哈希前 16 位>.json`，全局模板在 `settings.json`。
**不写进 `plan.md`**。

### 任务指令（开场句、收尾句）

弹窗里给你看这一轮实际要发出去的两句话：**开场句**与**收尾句**，直接可改，跟着同一个「保存」写盘。
颗粒度、终验命令、轮数上限收在「更多」里，点开才编辑。

开场句发出去时，前面由插件固定加一段「读哪份文档 + 本轮约定 + 分隔线」；收尾句不加——它在同一个会话里跑，
路径与约定都还在上下文里。

| 字段 | 含义 | 默认 |
|---|---|---|
| 开场句模板 | 每轮开头发给新会话的话，**只写这一轮的工作要求**：插件会自动在这句前面加上这份任务文档的绝对路径与「本轮约定」（`wait` 三档退出码、不写 `wait` 就是不等、先写完清单和轮次记录再写 `worked`、结束回合后不要轮询），模板里再写一遍路径也不会重复。认 `{{doc}}` / `{{round}}` / `{{granularity}}` / `{{prev}}` 四个变量；不认识的变量原样保留 | 空（必须填，否则拒绝开跑） |
| 收尾句模板 | 收尾时发给同一个会话的话，认同样四个变量 | 空（必须填） |
| 颗粒度 | 一句自然语言，原样拼进开场句，不改写、不校验 | `一次做一格` |
| 终验命令 | 可选；**只在清单清空之后**跑，退出 0 才算过 | 空（不跑终验） |
| 轮数上限 | 收满这么多轮还不 done 就写 `blocked` | `20` |

**终验命令的执行权限等于你的权限。** 它是一整条 shell 命令，能做你手动能做的任何事；写之前先读一遍。
它只从 `~/.dsh/round-loop/<sha256(绝对路径) 前 16 位>.json` 读，**不从任务文档读**——文档是 agent 能改的，
如果命令能从文档里读，agent 就可以把它改成 `exit 0` 让自己过关。

### 面板信息层级

按从上到下的顺序组织（窄右侧边栏单列，不出现横向滚动）：

1. 钉住行：标题 + 工作区名 + 选择文档；
2. 状态区：这份计划的三种状态（已加载 / 空 / 读不了）；
3. 已加载时：轮号、状态、清单进度、卡住原因与下一步、**三个动作按钮**（下一轮停止 / 强制停止 / 重跑这一轮，
   同一行等宽）、**逐条清单**（已完成 / 待做，排在动作行之后）、**当前轮对照**（文档阶段 / 对应会话 / 对齐结果）；
4. 状态区底部：新对话设置（没有计划时禁用）。

**首屏不放任何设置表单**；选文档与配设置都是一处点击就能到的弹窗。
当前轮对照带采样时间；清单 `已勾/总数`、是否配了终验命令、会话 id 与状态块更新时间都在同一段里。

面板动作只有「开始」「下一轮停止 / 强制停止 / 重跑这一轮」（跑着时前两个可点，停住时只有重跑可点）、
「选择文档」、「新对话设置」，
**没有**「跳过这一轮」「直接标记完成」这类绕过判定的按钮。
每次刷新都重新读 `plan.md`，没有第二份缓存；人手工把状态改回 `ready`，面板下一次刷新就显示 `ready`。

---

## 工具 `round_loop`

对话里的 Agent 用这一个工具把一份计划写成能跑的 Loop、挂上、查看、叫停、恢复、说话、洗文档：

| action | 做什么 | 拒绝条件 |
|---|---|---|
| `start` | = `save` + 上膛：先校验、后写配置，再把 `blocked → ready`，之后每轮由 ticker 自动接 | 文档不存在 / 没有状态块 / `check` 不过 / 缺开场句或收尾句模板 / 已经在跑（返回当前轮号，不再建会话）。终验命令只能由人在面板配置里写：`start` 的 `gate` 参数会被忽略，不执行 Agent 提供的命令 |
| `status` | 第几轮、状态、清单、卡住原因、下一步 | 只读 |
| `stop` | 默认软停：排「本轮结束后停」，跑着三态（`running` / `worked` / `closing`）只加 `stopAfter`，不改状态、不加轮次记录、不打断这一轮（`worked` 有 `wait` 时一并清掉）；`ready` 时立刻写 `blocked(human-stop)`。带 `force: true` 是强制停：跑着三态立刻写 `blocked(human-force-stop)`（不归档、不加轮号、不跑终验），同一次写入清掉 `session` / `wait` / `stopAfter` / `activeSince`，会话不取消、不发消息；`ready` / `blocked` / `done` 与软停相同。返回第几轮与接下来等谁 | 已经 `blocked` / `done`（只回话，`force` 也一样）；已经排过停且不带 `force`（只回「已经排上了」，不重复写盘） |
| `resume` | 只从 `blocked` 回到 `ready`，清掉原因与空转计数 | 不是 `blocked` |
| `tell` | 给文档里记着的那个会话送一句话 | `session` 为空 / 会话已关 |
| `peek` | 只读：当前轮、清单、最近的轮次记录、面板备注 | 只读，不发消息 |
| `format` | 用 Agent 给的清单把文档洗成任务文档格式（与 CLI `adopt --items` 同一条 core 路径）；返回收到的条数与已勾数、插入摘要、`check` 结果、`suspect` 条数 | 文档状态是 `running` / `worked` / `closing`（格式化会把状态写成 `blocked`，等于停掉当前轮）；缺清单时返回规则要点、不写盘 |
| `load` | 先 `check`，通过后把文档复制进 `<工作区>/round-loop/plan.md`；旧计划先挪进 `archive/`；返回最终路径与备份路径，源文件不动 | `check` 不过（逐条返回问题，计划位一个字节都不动）/ 计划位正在跑（换计划等于停掉当前轮） |
| `save` | 只写配置：开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置；不改文档状态、不改文档字节 | 没有状态块 / `format` 不是 2 / `check` 不过 / 缺一句模板 / 正在跑（`running` / `worked` / `closing`） |
| `check` | 只读自检：退出码、逐条问题、警告、疑似清单行、下一步；不动字节、不动 mtime | 只读 |

三个动作都不接受 `gate`：传了会被忽略并说明一句，终验命令仍然只能由人在面板里配；`status` 也只回「配了没有」，不回显命令原文。

`start` 成功后不用再点第二次：第一轮收尾回到 `ready`，ticker 自己开下一轮。

### 让 Agent 帮你写一份 Loop

一份普通 Markdown 变成能一轮一轮跑的计划，一个普通对话就能做完；人只在最后点「开始」。

| 步骤 | 调什么 | 看什么 |
|---|---|---|
| 1 | `check` | 退出码、逐条问题、警告、疑似清单行、下一步。只读：不动字节，也不动 mtime |
| 2 | `load` | 文档复制进 `<工作区>/round-loop/plan.md`，返回最终路径；旧计划先挪进 `<工作区>/round-loop/archive/`，返回备份路径。源文件一个字节都不动 |
| 3 | `format` | 用 Agent 拆好的清单把计划洗成任务文档格式（规则见 `round-loop-format`） |
| 4 | `save` | 写开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置；文档状态不变，也不会开任何会话 |
| 5 | 人点「开始」 | 面板里确认计划、清单、两句模板，点开始才开第一轮（Agent 也可以调 `start`：它等于 `save` + 上膛） |

想要一份现成的、每轮自己提案并开流水线的模板？见 [`docs/openspec-pipeline-loop.md`](docs/openspec-pipeline-loop.md)：
开场句写「提案 → 排图 → 自己开跑 → 等归档」，收尾句按归档更新计划文档。

`load` 的工作区必须显式给出来，或者能按既有规则推出来：

- 传 `workspace`（绝对路径）就用它；
- 不传就退回「文档所在工作区的根」（文档已经在 `<根>/round-loop/plan.md` 里时就回 `<根>`）；
- 返回文本里总是带最终路径，模型能自己核；不提供「找最近的 openspec 目录」这类猜测。

如果这份文档还是一份普通 Markdown（没有状态块），先调 `format` 把它洗成任务文档格式，再 `check` 一次：
`load` 只接收能通过 `check` 的文档，不会把还没成形的笔记塞进计划位。

```js
round_loop({ action: 'load', doc: 'D:\\work\\plan.md', workspace: 'D:\\work' })
// 已加载：D:\work\round-loop\plan.md
// 来源：D:\work\plan.md（源文件没动）。

round_loop({ action: 'save', doc: 'D:\\work\\round-loop\\plan.md', open: '...', close: '...' })
// 已保存：配置写进 ...；文档状态还是 blocked，一个字节都没动。
```

**终验命令（gate）仍然只能由人在面板里配。** `load` / `save` / `check` 不接受 `gate`；传了会被忽略，
返回文本里说明一句。`status` 只回「终验命令已配置 / 没配置」，不回显命令原文（命令里可能有钥匙）。

`save` 与 `start` 被拒绝时配置文件一个字节都不动：文档不合法、缺一句模板、或者这份文档正在跑
（`running` / `worked` / `closing`：先按「下一轮停止」或「强制停止」，或去会话里结束这一轮，再改）。

```js
// status 会回显当前配置原文，模型写完能自己核一遍：
// 配置：.../round-loop/<hash>.json
// 开场句：继续推进 {{doc}} 的第 {{round}} 轮。
// 收尾句：把这一轮的结果写回 {{doc}}。
// 颗粒度：一次一项
// 轮数上限：5 轮
// 等待超时：90 分钟
// 会话设置：对话模式 preset-a；运营商 deepseek；模型 deepseek-chat；思考强度 high
// 终验命令：已配置（命令原文只在面板里看，这里不回显）
```

```js
round_loop({ action: 'check', doc: 'D:\\work\\plan.md' })
// 检验 D:\work\plan.md：没过（退出码 1）
// - 缺少小节 ## 清单
// 下一步：按上面每一条修好文档（缺哪节补哪节）……
```

### `format` 怎么用

```js
round_loop({
  action: 'format',
  doc: 'D:\\work\\plan.md',
  items: [
    { text: '建 package.json', checked: true },
    { text: '实现 adopt', checked: false },
  ],
  dryRun: true, // 只预演，不写盘；去掉才落盘
})
```

- 清单由 Agent 给：插件永远不编条目、不替人勾（`[x]` 只来自原文、调用方给的清单、或 `tick`）；
- 文档 `## 清单` 已有条目时，Agent 给的整份被忽略，返回文本说清忽略了几条；
- `dryRun: true` 时文档字节与 mtime 都不动，只返回将要插入多少行；
- 缺清单时不报错退出：返回一段能直接照做的规则要点（清单从哪来、怎么切、勾选怎么给），让 Agent 补齐再调一次。

### 规则只有一处

Agent 规则（什么时候洗 / 清单怎么切 / 勾选凭什么给 / 不许做什么 / 洗完看什么）的唯一定义在
`lib/format-rules.mjs`，按宿主能力分发：

| 宿主有没有 `skills` 服务 | 规则怎么送到 Agent |
|---|---|
| 有 | 注册成可加载的 skill `round-loop-format`（内嵌内容，`runtime` 来源） |
| 没有 | 完整规则随包放在 [`docs/format-rules.md`](docs/format-rules.md)；`format` 缺清单时把摘要放进返回文本 |

注册失败只让这份 skill 消失，不影响工具；工具描述里只有一句指向它，不复制规则正文。
`docs/format-rules.md` 是 `lib/format-rules.mjs` 的逐字节镜像（`test/format-rules.test.mjs` 会对比）。

---

## 退出码表

| 码 | 含义 | 谁在用 |
|---:|---|---|
| 0 | 成功 / 通过 | 六条命令 |
| 1 | 文档格式或内容错误（缺状态块、缺小节、小节乱序 / 重复、`format` 不认识、`state` 自造、`round` 缺失、`## 下一步`、归档区带勾选框、`archiveHash` 不一致、序号不存在、读不到文件、状态块不合法、`--items` 清单文件读不到或有空条目、`archive` 时状态正在跑） | 全部 |
| 2 | 声明与证据不符（`done` 但清单未空、`worked` 但两个累计量都没增加、条目身份 / 归档转移被破坏、转移不合法、`done` 时清单没清空） | `check`、`state` |
| 3 | 需要人（`adopt` 找不到清单，等人给一份） | `adopt` |
| 4 | 并发冲突（比较交换的旧状态对不上、归档判定后文档被改过、写锁等不到） | `state`、`tick`、`adopt`、`archive` |

`--json` 只补充细节，不替代退出码：CI 只读 0 / 1 / 2 / 3 / 4 就能决定放行、报错还是等人。
命令失败时 `--json` 也会给出一个 JSON 对象（`{ok:false, exitCode, error}`），不会只吐半句人话。

---

## 怎么跑测试

```powershell
npm test
# 等价于：node --test test/*.test.mjs
```

测试只碰 `test/fixtures/` 的副本与 `os.tmpdir()` 下的临时目录，不写仓库里的任何文件，也不起 DSH。
覆盖三层：

- **文档层（离线 CLI）**：状态块解析与 round-trip、清单解析与哈希、单调约束（含同文多条）、
  六态写入的 CAS 与转移矩阵、两个真进程同时写（一个 0 一个 4）、原子写、adopt 的
  插入/复用/幂等/dry-run/BOM/CRLF，以及 `status` / `check` 的只读性（前后比对文件哈希与 mtime）；
- **判定层（纯函数）**：`transition` 六态全路径、`decide` 六态、`closeRound` 四个分支、`settle` 三种静默情形；
- **执行层（假 Host）**：ticker 不重入、开场句渲染与会话参数、`turn/end` 安静判定、三条失败路径、
  停止条件（含文档不合法：缺清单 / 自造状态 / 不重复写 / `done` 不拉回 / 别处跑不改写；外部等待坏了 / 等超时）、
  `round_loop` 七个动作与四条前置校验、`format` 的 dryRun / 状态白名单 / 缺清单规则摘要、
  规则 skill 在有 / 无 `skills` 服务两种宿主上的注册、面板路由（`/state`、`/action`、`/events`、`/workspaces`、
  `/docs`、`/settings`、`/plan`、`/plan/events`、`/dialog`）、工作区解析（跟着当前会话，不回退）、
  文档按最长前缀归组与「其它」组、`check` 只读（字节与 mtime 不变）、客户端只注册右栏页签、面板故障隔离、
  两个 Host 的 owner 冲突；
- **格式化与计划存储**：`format: 1` 只作迁移输入（`check` 退出 1、runner 不开轮、源文件不变）、格式化副本的预览 /
  并发变化检测 / 覆盖前归档 / 生成后复检与自动登记（`test/format-copy.test.mjs`）、
  计划存储的固定路径 / 归档 / `plan.json` / 写后自检（`test/plan-store.test.mjs`）、
  命名模板与默认模板、设置来源与模板快照（`test/config-store.test.mjs`）、宿主目录与思考强度
  （`test/session-catalog.test.mjs`）；
- **本版（单计划面板）**：`/plan` 的三态（已加载 / 空 / 读不了）与「工作区跟着当前对话」、
  `/plan/events` 的帧、`/dialog` 的有 / 无原生对话框两例、`load-plan` 的原样搬入 / 已就位 / 拒绝坏文档 /
  覆盖前归档、一条 `save` 同时写任务指令与会话设置（`test/routes.test.mjs`）；
  面板的两层结构、没有列表与选择记忆（旧键清一次）、三个动作同档与按状态启用、监控窗口三态与当前轮对照
  （`test/panel-isolation.test.mjs`、`test/panel-status.test.mjs`）；
  两个弹窗的字段、单次保存、未保存改动先确认、校验→加载、格式化四步（`test/panel-settings.test.mjs`）；
- **外部等待**：退出码三档（0 / 1 / 127 / 超时）、一拍只起一次进程、`running` 期间不跑、坏条件与超时都写 `blocked`
  且下一拍不重复写（`test/wait-probe.test.mjs`）；跳过等待只清字段 + 留一行、正文其他字节不变、事后照常收尾
  （`test/wait-skip.test.mjs`）；三档判定与超时出口（`test/decide.test.mjs`）；面板等待块三态与「跳过等待」
  （`test/panel-status.test.mjs`）；收尾清 `wait`（`test/close-round.test.mjs`、`test/runner-auto-archive.test.mjs`）；
- **工作时间**：窗口边界（起点含 / 终点不含 / 全天 / 空表 / 跨夜拒绝）、三类日归类、坏配置失败关闭与
  `nextBoundary` 往后扫（`test/schedule.test.mjs`）；窗口外不开轮、窗口结束不打断、start 文案与快照字段
  （`test/window-gate.test.mjs`）；`settings.json` 的读写透传、面板第三个弹窗与窗口外的主按钮位
  （`test/config-store.test.mjs`、`test/routes.test.mjs`、`test/panel-schedule.test.mjs`）；
- **当前轮对照**：会话状态归一化与文档/会话对齐矩阵、ticker 的被动采样（有界读取、短期缓存、读失败只出 `unknown`）、
  文档换绑会话后不沿用旧样本（`test/session-monitor.test.mjs`）、`/state` / `/docs` / SSE 返回同一份对照
  （`test/routes.test.mjs`）、监控窗口的对照卡（`test/panel-status.test.mjs`，含等待输入、等待下一轮、
  `done`、`blocked`、未对齐与未知七种画面）。

不接 DSH 的手动冒烟（只验两个半身的 `apply` 都不抛）：

```powershell
node test/manual/host-smoke.mjs
```

真文档回归不在 `npm test` 里（它依赖本机的一份外部文档），单独跑：

```powershell
node test/manual/real-doc-regression.mjs
# 或指定另一份文档
node test/manual/real-doc-regression.mjs D:\path\to\plan.md
```

它只读源文件，所有动作都在临时副本上做，输出两条路的实测结果（见下一节）。

---

## 真实文档上手

下面这份 `<文档路径>`（1518 行）是一份真实的大文档，
但**它通篇没有 `- [ ]` / `- [x]` 行**（77 个历史版本都没有过）。按规范，`adopt` 对它的回答是：

```powershell
$tmp = Join-Path $env:TEMP 'code-health-plan.adopt.md'
Copy-Item <文档路径> $tmp
node bin/round-loop.mjs adopt $tmp --dry-run
# 退出码 3，stderr：需要人给一份清单：原文里一条 - [ ] / - [x] 都没有，adopt 不会自己编一份「你做过什么」
```

这不是 bug：清单是唯一进度源，没有清单就没有「一轮推了什么」的判据。要让它跑起来，得人来定这份清单
（哪些算完、哪些没做）：可以写进 `--items` 的清单文件，也可以让 Agent 拆好清单调工具 `format`；
洗完再跑 `check` 把它变成可验证的进度。星号、缩进子项这些不会被算的写法会出现在 `suspect` 里，
逐行告诉你还差哪几行。

```powershell
# 清单从文件来：一行一项，[x] / [ ] 前缀可带可不带
$tmp = Join-Path $env:TEMP 'code-health-plan.adopt.md'
Copy-Item <文档路径> $tmp
@'
[x] 建 package.json
- [x] 写 bin/round-loop.mjs 骨架
- [ ] 实现 parseDoc
'@ | Set-Content -Encoding utf8 $env:TEMP\items.txt
node bin/round-loop.mjs adopt $tmp --items $env:TEMP\items.txt --json
# 退出码 0；JSON 里 checklist.from=items、provided.count=3、suspect=[]
# 文档里得到 ## 清单 的 3 条，原文整段逐字节保留
```

真文档回归脚本会跑两条路，结果（2026-11-21 实测）：

| | 原样副本 | 副本 + 人给的清单（原文 1.4 记分牌 15 行转写） |
|---|---|---|
| `adopt --dry-run` | 退出 3，无 diff | 退出 0，新增 35 行、删 0 行 |
| 落盘 | 退出 3，字节不变 | 退出 0，原文整段逐字节保留 |
| `check` | — | 退出 0（10/15 已勾，剩 5） |
| `status --json` | — | `blocked round=0 total=15 done=10 remaining=5` |

源文档全程只读，指纹不变。

---

## 目录

```
bin/round-loop.mjs      CLI 壳：读文件、调 core、按退出码退出
lib/index.js            Host 半身：ticker / round_loop 工具 / 面板路由 / 工作区解析 / 规则 skill 注册
lib/client.js           Web 半身：右侧边栏页签（钉住行 → 单计划三态 → 当前轮对照 → 动作行；选择文档 / 新对话设置两个弹窗）
lib/runner.mjs          一拍一拍的状态机与会话生命周期（注入服务，测试喂假 Host）；/docs 的行、只读 check、格式化副本（落 plan store）；
                        每拍采样一次会话被动状态，生成当前轮对照视图（只读，不参与判定）
lib/format-rules.mjs    Agent 规则的唯一来源（完整规则 + 摘要 + skill 注册对象）
lib/config-store.mjs    ~/.dsh/round-loop/ 下每份计划的 JSON、settings.json 里的模板与默认模板；设置来源与快照；路径归组
lib/plan-store.mjs      一个工作区一个 round-loop/：plan.md 的读 / 覆盖前归档 / plan.json / 写后自检
lib/gate.mjs            终验命令（shell 子进程、超时杀进程树、最后 20 行）
lib/fsutil.mjs          读 + 原子写（同目录临时文件 + rename）+ 写锁
docs/format-rules.md    完整规则的随包 Markdown（lib/format-rules.mjs 的逐字节镜像）
lib/core/               纯 Node，不认识 DSH、不认识文件系统
  state-block.mjs       状态块解析 / 渲染 / 合法性 / 六态枚举
  transition.mjs        状态转移的唯一实现（插件一张表、人一张表）
  decide.mjs            这一拍做什么（六态各一条出口）
  close.mjs             收尾判定：进展 / 回退 / 空转 / 终验（只算不写）
  progress.mjs          两个累计量、本轮进展判定、check --prev 的条目身份
  archive.mjs           ## 已归档 的解析 / 哈希 / 归档事务（移项 + 事件 + 状态块）
  settle.mjs            「安静」= 会话没新回合 + 文档没被改
  session-monitor.mjs   当前轮对照：会话状态归一化 + 文档/会话对齐判定（纯函数，只显示不处置）
  template.mjs          两句模板的变量替换
  record.mjs            ## 轮次记录的追加与读回
  reasons.mjs           blocked 原因码与中文说法
  checklist.mjs         清单解析 / 哈希 / suspect（第三态标记）
  doc.mjs               五段结构（v1 四段只读兼容）+ 归档区解析
  check.mjs             check 的判定
  status.mjs            status
  tick.mjs              勾选 / 撤销
  state.mjs             带 CAS 的状态写入
  adopt.mjs             把任意 Markdown 转成任务文档格式
  copy.mjs              格式化副本的输入：源文件只读快照（字节指纹用来比对「预览后被改过」）
  diff.mjs              dry-run 的行级 diff
  lines.mjs             行级工具（保留每个字节）
  stamp.mjs             时间戳
cordis.patch.yml        DSH bundle 的插件行
locale/zh.json          插件管理器里的标题与说明
icon.svg                插件图标
test/                   node --test 的离线回归与夹具
```
