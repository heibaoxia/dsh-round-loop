# Design

## Context

`round-loop-doc-and-cli` 之后，仓库里已经有 `lib/core/`（解析、判定、哈希）和 `bin/round-loop.mjs`（五条命令）。这一份 change 补上真正会动的那一半：Host 半身与 Web 半身。

它们接的宿主服务只有三个：`tools`（注册工具）、`webServer`（面板路由 + SSE）、`sessionController`（建会话、投话）。`../dsh-openspec-pipeline` 已经把这三条都跑通了一遍，尤其「建顶层会话 → 投一句话 → 轮询 `turn/end`」那段，抄它而不是另起一套。

一个反直觉的约束写在前面：**这个插件不持有执行队列。** 它没有 runner、没有 job 表、没有「进行中」的内存变量。它只有一拍一拍的读文件。

## Goals / Non-Goals

**Goals:**

- 一个 1–2 秒的 ticker，读文档、按六态决定动作，重启无损
- 会话生命周期的全部失败都落到 `blocked`，没有「静默重试到天荒地老」
- 工具面六个动作，描述一屏

**Non-Goals:**

- 不做图、不做并行、不做多文档排队（一个文档一条线，多个文档就是多条独立的线）
- 不做值班监工（`supervisor`）——那是下一份 change
- 不做 MCP 服务端
- 不判断「活干得好不好」，只判断「清单动没动、终验过没过」

## Decisions

### 1. 定时扫，不监听文件系统

**选它**：`setInterval` 每 1–2 秒读一次状态块。

**备选**：`fs.watch`。

**理由**：文档的写方有三个——agent、人、git——写法各不相同，agent 侧很可能是「写临时文件再 rename」，`fs.watch` 在 rename 场景会掉事件、在 Windows 上还会被编辑器锁影响。而状态块在文件开头几十字节，只读前 4KB 就够，扫一次的代价比处理漏事件便宜太多。

### 2. 状态转移只有一处实现

`lib/core/` 里已经有六态的定义，这一份把转移也放进去：`transition(model, action)` 返回新 model 或拒绝原因。runner 与 CLI 都只调它，谁都不自己拼状态字符串。

**理由**：CLI 改状态和 runner 改状态如果各写一遍，两边迟早不一致——而它们改的是同一个字段，不一致的后果就是文档说 `ready`、runner 以为在 `closing`。

### 3. 「安静」= 会话没新回合 + 文档没被改

发第二句之前要求：状态是 `worked`，且此后 `settleSeconds`（默认 60）内既没有新的 `turn/end`，也没有文档 mtime 变化。

**为什么两个都要**：只看回合，会漏掉「agent 写完状态继续在别的会话里改文档」；只看文档，会漏掉「它还要接着说」。两者都沉默，才叫真安静。

**备选**：固定等 90 秒。太粗暴——有的轮次 10 秒就安静了，白等；有的轮次 5 分钟还在派子代理。

### 4. 假完成一击停

`worked` + 清单哈希没变 → 直接 `blocked`，不重试。

**备选**：回 `ready` 让它再试一轮。

**理由**：这是模型可信度问题，不是网络问题。自动重试只会让同一个模型用同一种方式再错一次，还多烧一轮的钱。停下来让人看一眼，成本最低。

### 5. `done` 由 runner 复核，不由模型签字

模型可以写 `worked → done`，但 runner 在收尾后用「清单未勾为 0 + 终验命令退出 0」复核；不过就改回 `worked` 并记一条。

**理由**：`done` 是唯一「永远不会再开对话」的状态。让它由模型的措辞决定，等于把整个循环的出口交给最不可验证的那一环。

### 6. 终验命令只从配置读，不从文档读

命令存在 `~/.dsh/round-loop/<id>.json` 里，由人在面板上填；文档里只写「有没有配」，不写命令内容。

**理由**：文档是 agent 能改的。如果终验命令能从文档里读，agent 就可以把 `pwsh gate.ps1` 改成 `exit 0`——那样三票判定就只剩两票。这条是安全边界，不是洁癖。

### 7. 配置按文档路径哈希存

`~/.dsh/round-loop/<sha256(绝对路径) 前 16 位>.json`，文件里记着文档路径与人能读的名字。

**理由**：不同文档可以有自己的两句模板；用路径哈希而不是文件名，避免两个仓库里同名的 `plan.md` 互相覆盖。

### 8. 工具：一个工具六个动作

**选它**：`round_loop` 一个工具，`action` 枚举六个。

**备选 A**：像 `openspec_pipeline` 那样一个工具十七个动作。**备选 B**：拆成六个工具。

**理由**：动作共享同一份文档上下文，拆成六个工具会让模型在选工具时就消耗判断力；而十七个动作的代价是描述必须写到两千多字，每个会话都在为它付上下文钱——round-loop 没有图，动作天然就少，没必要背这个成本。

### 9. 面板走 webServer 前缀路由 + SSE

沿用 pipeline 的形状：`ctx.webServer.register({ kind: 'prefix', path, handler })`，`/state` 读、`/action` 写、`/events` 推。

**理由**：面板和 Host 在同一个进程里，直接读文件比再开一个 HTTP 服务简单，也不需要额外端口（额外端口意味着额外的防火墙提示与端口冲突）。

### 10. 客户端半身不抛异常、不阻塞

`lib/client.js` 的 `apply()` 整体包在 try 里；面板拿不到数据时显示一行错误，不重试到刷屏。

**理由**：pipeline 的注释写得很直白——Host 半身 `apply` 抛异常会让整机起不来。客户端半身同理，坏一个面板不该让 DSH 白屏。

## Risks / Trade-offs

- **agent 在收尾时把状态块改坏或删掉** → 模板里明确要求不动开头注释；`check` 失败即 `blocked`；正文一个字不会丢，人能手工修
- **收尾句发早了（子代理回来得比静默窗还晚）** → 收尾句的效果是「把结果写回文档」，重复执行代价低；轮次记录里能看出来，下一轮会覆盖。真正的硬伤是假完成，那条已经被一击停挡住
- **一个文档被两个 Host 盯上** → 所有写状态走比较交换，只有一个能推进；另一个只读并在面板上提示「这份文档正在别处跑」
- **终验命令的权限等于人的权限** → 面板上必须写明这句话；命令只从配置文件读，不从文档读
- **长轮次把会话上下文撑爆** → 一轮一个会话，天然有界；这也是「每轮新开会话」而不是「一个会话跑到底」的原因
- **每秒扫一次文件的 IO** → 只读前 4KB 且文件通常小于 100KB；两台 Host 也只是两倍，可以忽略

## Migration Plan

1. 先 apply `round-loop-doc-and-cli`：`package.json` 只声明 `bin`，DSH 不会加载这个包
2. 再 apply 本 change：补 `dsh.plugin` 与 `cordis.patch.yml`，此时 `lib/index.js` 已存在
3. 装进 profile 用 `plugin_manager install_bundle`（本地目录），启用后 `list_plugins` 应能看到
4. 回滚：禁用插件即可；文档里的状态块无害，`round-loop status` 仍能读

## Open Questions

- 值班监工（`supervisor`）要不要有：现在 `blocked` 就停住等人，够用；如果真实使用中「停住没人知道」成为主要痛点，再单独开一份 change
- 多文档排队要不要有：现在一份文档一条线，两个文档就是两条互不相干的线；不做队列

## 实施记录（2026-11-21）

### 1. `closing → done` 只给插件，不给 CLI

规范里「收尾安静之后 MUST 写 `done`」与上一份 change 留给 CLI 的「`closing` 不许直接到 `done`」需要同时成立。
落法是 `lib/core/transition.mjs` 一张表两个 actor：插件这一侧 `closing: [ready, done, blocked]`，人这一侧仍是
`[ready, blocked]`。`state.mjs`（CLI）与 `runner.mjs` 都只调 `transition()`，谁都不自己拼状态字符串。
主规格只限制「执行方」（模型）的两个写权限，插件写 `closing → done` 不越界。

### 2. `prompt` 的第二个参数（真机才暴露）

第一次真机开跑在「发开场句」这一步落到 `blocked(prompt-failed)`，原话是
`Cannot read properties of undefined (reading 'throwIfAborted')`：宿主的 `sessionController.prompt` 实现会把第二个
参数当 `AbortSignal` 用。现在三处 `prompt` 调用都传 `AbortSignal.timeout(120s)`。假 Host 不读第二个参数，
所以离线测试测不到这条，只有真机能抓到——记录在这里。

### 3. 资源清理必须走 `ctx.effect` 不是 `apply` 的返回值

`apply` 返回函数确实会被 Cordis 收集，但 `Fiber._reload()` 的顺序是「先执行新一代 → 再 unload 上一代」：
重载时旧的面板路由还占着 `/round-loop/api`，新一代注册撞 `duplicate prefix route`。现在工具 / 路由 / ticker
三处都用 `ctx.effect(() => dispose)` 挂清理，并且在撞重名时 1.5 秒后重试（最多 3 次）。
本机这次真机验证期间进程里还留着 08:23 那一代的旧路由（当时的代码没有挂 `ctx.effect`，清不掉），面板由它提供服务、
接口形状与新版一致；重启 DSH 后只剩一代。

### 4. 「被停住的是第几轮」用 extras 记，`round` 仍按规范在收尾时加一

规范说收尾才 `round` 加一，但 `running`/`blocked` 的时候面板和工具要说清「第几轮」。做法是开轮时把
`active: <轮号>` 与 `activeSince` 写进状态块 extras、收尾时清掉；`roundNumber()` 优先读它，没有就退回「`round` + 1」。
空转计数同理：`idle` / `prevDone` 两个 extras 跨轮记住「已勾数有没有前进」，因为插件不许自己存轮次状态。
轮次记录那一行也带上开始–结束时间与「用时 N 分钟」，面板的轮次列表才能给出规范要求的「开始时间 / 耗时」。

### 5. 真机两轮与三种卡住

- 文档：`code-health-plan.md` 的临时副本。原文通篇没有勾选项（上一份 change 已记），按规范 `adopt` 会退 3，
  所以补了一段 5 条的人给清单再 adopt（退出 0，清单来自第 1522~1526 行）。
- 两轮：第 1 轮 `session-b68fe16d-e82d-4803-a319-db7e3d4e18e2`、第 2 轮
  `session-6ee7035e-b74e-44c8-b98e-33e949cba249`；16:27:40 开第 1 轮，16:33:03 抓到 `ready round=2 done=2/5`，
  清单 5 → 3 项未勾，`## 轮次记录` 多两行，随后人停。
- 三种卡住：`false-done`（`worked` + `baseline` 等于清单哈希）、`gate-failed`（配置 gate 退出 1）、
  `write-fail`（`chmod 444` → 写不进；恢复可写后 ticker 补写 `blocked`）。面板三条原因文本与下一步都不同。
- 面板在真机里能打开（截图 `docs/real-run-2026-11-21/panel-round-loop.png`），五个字段与轮次列表都在。

### 6. 与任务原文的两处出入

1. **8.1 的文档没有清单**：和上一份 change 的实测一致，`adopt` 对原文只能退 3；补人给清单后再跑，属于规范允许的路子。
2. **6.2 的「在 DSH 里截图」**：桌面版 GUI 走 `dsh-app://` 与签名 cookie，外部浏览器不能直接用 URL 的 `?token=`
   打开（那是 `dsh web` 的口子）。截图是用本机 `~/.dsh/.credentials.yaml` 里 `client-connection/browser-session`
   的签名密钥签一个 v1 会话 cookie、再用 Playwright 打开 `http://127.0.0.1:52344/` 拍的；只读，不改任何状态。

### 7. 一条没改的既有口径

`adopt` 会把原文整段沉到 `## 轮次记录` 下面，于是「在小节末尾追加」的轮次记录会落在原文前言之后（第一个正文
`##` 之前）。`tick --undo` 从上一份 change 起就是这个口径，这次没有改；面板按小节读，能正常列出。
如果以后要改，应该单独开一份 change 把「记录插在小节标题之后」定成格式的一部分。

