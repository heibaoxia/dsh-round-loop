# Tasks

## 1. 判定：view 带等待结果，decide 给出出口

- [x] 1.1 `lib/core/decide.mjs` 的 `worked` 分支在读进度之后、静默窗之前先看 `view.wait`：`{ configured: true, ok: false }` 时返回 `wait`，`ok: true` 时照旧走静默窗；增加 `waitTimeoutMinutes` 超时出口。验收：`node --test test/decide.test.mjs`，新增「等未满足不发收尾」「等满足但清单没动仍判假完成」「等超时」三条
  实测：`node --test test/decide.test.mjs` → 23 项全过。新增「等外部条件没满足：不发收尾句」「等满足但清单没动：仍判假完成」「等超过 waitTimeoutMinutes：block(wait-timeout)」「条件坏了：block(wait-broken)」以及「等满足且清单有进展：照旧走静默窗」；判定顺序是「进展 → 外部条件 → 静默窗」，所以「等也可能白等」那条自动成立。另配了两组纯函数用例：`classifyWait`（退出码三档）与 `waitViewOf`（命令换过旧结论不算数、坏条件带退出码与最后几行）。
- [x] 1.2 `lib/core/reasons.mjs` 增加 `wait-broken`、`wait-timeout` 的中文说明与下一步；`test/decide.test.mjs` 断言理由文案不是空串
  实测：`REASONS` 加「外部等待条件坏了」「等外部事件超时」；`nextStepFor` 各给一条下一步（前者指向退出码与「跳过等待」，后者指向「恢复」与「跳过等待」）。`test/decide.test.mjs` 新增「两条新停止条件的理由文案都不是空串」：两条都非空、各不相同、不是把码回显。

## 2. 探针：跑命令、三档退出码

- [x] 2.1 `lib/runner.mjs` 增加探针：只在状态 `worked`、存在 `extras.wait` 时执行，每 `waitEverySeconds` 最多一次，单次 60 秒超时并杀进程树，cwd 用 `workspaceRootOf(doc)`；把 `{ command, since, lastCode, lastAt, ok }` 放进 `snapshot` 与 `view`。验收：`node --test test/wait-probe.test.mjs`，覆盖 0 / 1 / 127 / 超时四种退出
  实测：`node --test test/wait-probe.test.mjs` → 8 项全过。四条退出用例都真起子进程（`node -e "process.exit(N)"`）：0 → `closing`、面板 `satisfied`；1 → `wait`、文档一个字节不改；127 → `blocked(wait-broken)`，轮次记录带「退出码 127」与最后几行输出；超时（`waitCommandTimeoutMs: 250` + 一个睡 10 秒的脚本）→ `blocked(wait-broken)`、面板 `timedOut: true`，整拍 250ms 左右收手。cwd 用 `workspaceRootOf(doc)`：测试里相对路径的 `wait-count.txt` 落在工作区根上，正好证明这一点。
  附注（实现中发现、必须一起修的一处）：状态块的写入器 `renderStateBlock` 会把带引号的值转义成 `\"`，而读取器 `parseDoc` 的 `unquote` 只脱外层引号、不还原转义——于是任何以引号开头的值（例如 `"C:\Program Files\nodejs\node.exe" tools\wait.mjs` 这种命令）每写一次就多一层反斜杠，插件改写状态块时会把 `wait` 改坏。按 `formatValue` 的转义方向在 `lib/core/state-block.mjs` 的 `unquote` 里补了对称还原（只影响「整值被引号包住」的情况），`test/wait-probe.test.mjs` 的命令就带引号，直接覆盖了这条往返。
- [x] 2.2 缓存与重复执行：同一拍的 `snapshot`、`status`、`tickOne` 复用一次结果，不重复起进程；进程起不来只算「坏」，不让 ticker 抛异常。验收：`node --test test/wait-probe.test.mjs`，断言一次 tick 只 spawn 一次
  实测：探针结果按文档缓存在内存（`waitProbes`），`snapshot` / `status` 只读缓存、`tickOne` 到点才起进程；用例用「被执行的脚本自己往 `wait-count.txt` 记一笔」来数真实进程数：第一拍 1 次、紧接着的第二拍仍是 1 次、两次 `snapshot` 仍是 1 次、29 秒时仍是 1 次、满 30 秒才 2 次。探针自身抛错被 catch 成「条件坏了」，ticker 不抛。
- [x] 2.3 探针执行时 MUST 给子进程两个环境变量：`ROUND_STARTED_MS`（本轮开始的毫秒时间戳，取自状态块 `extras.activeSince`，取不到传空串）与 `ROUND_DOC`（任务文档绝对路径）；历史归档不许让条件瞬间成立。验收：`node --test test/wait-probe.test.mjs` 新增「归档目录 mtime 早于 ROUND_STARTED_MS 时不判满足」，并断言两个环境变量真的送到了子进程
  实测：`runWaitCommand` 的环境是 `{ ...process.env, ROUND_STARTED_MS, ROUND_DOC }`（进程本身要靠 PATH 跑起来，别的宿主内部状态一概不外传）。用例在工作区里放一个 `archive/pipeline` 目录、mtime 设成「本轮开始前一小时」，探针按「归档 mtime 晚于 `ROUND_STARTED_MS` 才算满足」判：第一拍退 1、状态仍是 worked（历史归档没有让条件瞬间成立）；把目录 mtime 刷到现在、时钟推 30 秒后再拍，退 0、进 closing。同一用例读回子进程写的 `probe-env.txt`，逐字断言 `ROUND_STARTED_MS` 等于 `Date.parse(activeSince)`、`ROUND_DOC` 等于文档绝对路径。`node --test test/wait-probe.test.mjs` → 9 项全过。

## 3. 停止条件：坏条件与超时

- [x] 3.1 条件坏了写 `blocked`（`wait-broken`），带上退出码与最后几行输出；不动清单、不归档。验收：`node --test test/wait-probe.test.mjs` 断言状态块与轮次记录
  实测：`state: blocked` / `reason: wait-broken`；轮次记录一行「卡住（外部等待条件坏了） · 外部等待条件坏了：退出码 127；最后几行输出：boom: 没有这个工具」，detail 收成一行（换行会破坏「一行一条记录」）；清单与 `## 已归档` 一个字没动（`noisy(127)` 用例断言）。面板 `snapshot.wait` 同时给出 `state: broken`、`lastCode`、`lastLines`。
- [x] 3.2 等待超过 `waitTimeoutMinutes` 写 `blocked`（`wait-timeout`），不重复写（已经 blocked 就不再刷）。验收：`node --test test/wait-probe.test.mjs` 的连续两拍用例
  实测：`waitTimeoutMinutes: 5` 的用例里，第一拍 `wait`，把时钟推 5 分钟后第二拍 `blocked(wait-timeout)`；第三拍 `noop`，状态块 `updated` 与轮次记录条数都不变（`blocked` 之后 decide 直接 noop，所以不会刷）。

## 4. 跳过等待

- [x] 4.1 `lib/runner.mjs` 增加 `skipWait(doc)`：CAS 清掉 `extras.wait`、状态保持 `worked`、`## 轮次记录` 追加「人跳过等待」。验收：`node --test test/wait-skip.test.mjs`，断言字段被清、正文其他字节不变、事后仍能正常收尾
  实测：`node --test test/wait-skip.test.mjs` → 4 项全过。走的还是 `writeState` 那条 CAS 路（`expect: worked` → `to: worked` + `extras: { wait: null }`）；断言按行比对：去掉状态块之后，除新增的那一行外逐行与原文件相同；随后 `tickOne` 先 `closing`、再 `ready`，收尾照常。不在 `worked`、没写 `wait`、没有状态块三种情况都只回说明、文件字节不变。
  附注：`writeState` 原来用 `cleanExtras` 把 `null` 一起丢掉，等于 `{ wait: null }` 什么都不删；改成「只丢 undefined 与空串，null 留着」（`null` 本来就是 `transition` 约定的「清掉这个字段」写法），其它调用方没有传 null 的，行为不变。
- [x] 4.2 `lib/index.js` 的面板动作接上 `skip-wait`，只允许在 `worked` 且存在 `wait` 时生效，其他状态返回说明而不写盘。验收：`node --test test/routes.test.mjs` 新增一条
  实测：`POST /round-loop/api/action {action:'skip-wait'}` → `{ok:true, text, snapshot}`；应答里的 snapshot 已经是清掉 `wait` 的那一份（`wait.configured: false`、`extras.wait` 为空）。再点一次回 `ok:false` + 「没有声明 wait …一个字节都没动」，文件字节前后一致。

## 5. 收尾清字段

- [x] 5.1 收尾事务（`writeCloseTransaction` / `transition` 那一路）在写 `ready` / `done` 时 MUST 清掉 `extras.wait`；下一轮状态块里没有它。验收：`node --test test/close-round.test.mjs` 与 `test/runner-auto-archive.test.mjs` 全过，新增一条断言
  实测：清字段放在 `transition`（写 `ready` / `done` 就 `delete next.extras.wait`），收尾事务与「恢复」「开始」都走这一处。`test/close-round.test.mjs` 新增「收尾事务写 ready / done 时清掉 wait，别的 extras 不动」（blocked 不删，面板还要说清在等什么）；`test/runner-auto-archive.test.mjs` 新增一条端到端：worked + wait → 满足 → closing → done，`extras.wait` 消失且 `check` 仍退出 0。两个文件 21 项全过。
- [x] 5.2 文档规则同步：`docs/format-rules.md` 增一节「外部等待」，写清三档退出码、等停不等成、插件会在收尾时清掉；`README.md` 补一段用法。验收：读这两处，确认与实现一致；`node --test test/format-rules.test.mjs` 全过
  实测：规则正文的唯一来源 `lib/format-rules.mjs` 加了第六节 `## 外部等待`（`FORMAT_RULE_SECTIONS` 同步），`docs/format-rules.md` 由它重新生成（逐字节镜像，`test/format-rules.test.mjs` 8 项全过）；README 新增「外部等待：让一轮等你派出去的活」一节，停止条件表加 `wait-broken` / `wait-timeout` 两行，并把「一轮在代码里怎么走」第 5 步与测试覆盖清单补上。

## 6. 面板：等待块与跳过按钮

- [x] 6.1 `lib/client.js` 在「当前轮对照」下增加等待块：命令原文、已等时长、上次退出码与时间、「还在等 / 已满足 / 条件坏了」三态；没有 `wait` 时不渲染。验收：`node --test test/panel-status.test.mjs` 新增两条渲染断言
  实测：`node --test test/panel-status.test.mjs` → 14 项全过。新增三条：「命令原文 / 已等 12 分钟 / 退出码 1 / 还在等」并且主按钮仍是「停」；「已满足」；「条件坏了」带最后几行输出；以及「没有 wait 或状态是 running 时不渲染」。数据只来自 `snapshot.wait`，面板不自己读文件、不参与判定（只画）。
- [x] 6.2 等待块里加「跳过等待」按钮，点击后调 `skip-wait` 并刷新；失败时把服务端原文显示出来。验收：`node --test test/panel-status.test.mjs` 与 `test/panel-settings.test.mjs` 全过
  实测：两条用例都跑通。按钮只发一条 `{action:'skip-wait', doc}`，成功后把服务端那句话显示出来并 `refresh()`；`ok:false` 时把服务端的原文（「没有声明 wait ……一个字节都没动」）显示在错误位，不做本地猜测。面板设置弹窗的载荷多了一个 `waitTimeoutMinutes`，`test/panel-settings.test.mjs` 与 `test/panel-isolation.test.mjs` 里断言载荷键名的那两处同步更新。

## 7. 配置与回归

- [x] 7.1 `lib/config-store.mjs` 增加 `waitTimeoutMinutes: 720`、`waitEverySeconds: 30`、`waitCommandTimeoutMs: 60000`，并在面板「更多」里放出超时一项。验收：`node --test test/config-store.test.mjs` 全过，新增默认值断言
  实测：三个字段进 `CONFIG_DEFAULTS` 与 `NUMBER_FIELDS`（存进文件是数字）；`test/config-store.test.mjs` 新增一条：三个默认值对得上，写 `'5' / 10 / 2000` 读回来是数字 5 / 10 / 2000。面板「更多」里多了「等待超时（分钟）」输入框，随 `planConfigOf` 一起保存（`start` 的 `pickConfigPatch` 也认这个键）。
- [x] 7.2 全量离线回归与规范校验：`node --test test/*.test.mjs` 全过；`openspec validate round-loop-wait --strict` 通过
  实测：`node --test test/*.test.mjs` → 461 项全过（0 失败，8.0 秒；本次 change 前是 433 项，新增 28 项）。`openspec validate round-loop-wait --strict` → `Change 'round-loop-wait' is valid`（退出码 0）。随后补 2.3（探针环境变量）又加一条用例，全量回归是 462 项，同样全过。
- [ ] 7.3 真机一条：写一份测试计划，`wait` 指向一个先退 1、再退 0 的脚本，确认面板从「还在等」变「已满足」、收尾句在满足后才到达；再点一次「跳过等待」，确认不等也能收尾。验证：录屏或截图，写进任务记录
  未验证（真机 GUI 那一步）：本机桌面版 DSH 仍在跑本 change 之前的插件代码——`~/.dsh/round-loop/round-loop.log` 最后一次「工具注册成功」是 2026-11-27T08:31:41Z（本地 16:31），而这次改动落在本地 17:24–17:26；宿主不重载 `lib/*.js`，面板也就不会渲染新的等待块。要真机看，得重启桌面版宿主（它同时托管着用户正在用的会话），这一轮不做，也不冒充做过。
  实际做了的（不是面板截图，但每一步都是真的）：`node` 起一个临时工作区，写 `round-loop/plan.md`（state=worked、`wait: node tools/wait-pipeline.mjs`），`tools/wait-pipeline.mjs` 只有 `pipeline.done` 存在时才退 0；用真的 `apply()` 挂 ticker（200ms 一拍、`waitEverySeconds=1`、`settleSeconds=2`），只把宿主的 sessionController 换成假的。实测输出：
  ```text
  [ 0.0s] snapshot: state=worked | wait=waiting   | lastCode=- | waited=0s | 收尾消息数=0
  [ 0.5s] snapshot: state=worked | wait=waiting   | lastCode=1 | waited=0s | 收尾消息数=0
  [ 0.5s]   → 模拟流水线跑完（写 pipeline.done）
  [ 1.4s] snapshot: state=worked | wait=satisfied | lastCode=0 | waited=1s | 收尾消息数=0
  [ 1.4s]   → 已满足（lastCode=0）；收尾消息数仍是 0，先走静默窗
  [ 2.1s] snapshot: state=closing | wait=satisfied | lastCode=0 | waited=2s | 收尾消息数=1
  [ 2.1s]   → closing：收尾句已发，收尾消息数=1
  [ 4.2s] snapshot: state=ready  | wait=none      | lastCode=- | waited=0s | 收尾消息数=1
  [ 4.2s] 结果：满足于 1.4s，closing 于 2.1s；收尾消息共 1 条
  [ 4.2s] 收尾后状态块：state=ready | wait=undefined
  [ 4.2s] 轮次记录最后一行：- 2026-11-27 17:30 第 2 轮 · 清单 1/2 · 会话 session-demo · 归档 1 项 · → ready
  [ 4.6s] 跳过之前：state=worked | wait=waiting | lastCode=1 | 收尾消息数=0
  [ 4.7s] POST /action skip-wait → ok=true｜已跳过等待（node tools/wait-pipeline.mjs）：状态还是 worked，安静 60 秒后照常发收尾句。
  [ 6.7s] 跳过后：state=closing | wait.configured=false | 收尾消息数=1
  [ 6.7s] 轮次记录：- 2026-11-27 17:30 第 2 轮 人跳过等待：node tools/wait-pipeline.mjs
  ```
  再用**同一份 `lib/client.js`** 把这两份真快照画成面板（不装 DOM，测试用的假 React），等待块的输出是：
  ```text
  还在等：等待外部条件 · 还在等 · 命令 node tools/wait-pipeline.mjs · 已等刚开始等（不到 1 分钟） · 上次检查 退出码 1（2026-11-27T09:30:36.105Z） · 跳过等待
  已满足：等待外部条件 · 已满足 · 命令 node tools/wait-pipeline.mjs · 已等刚开始等（不到 1 分钟） · 上次检查 退出码 0（2026-11-27T09:30:37.111Z） · 跳过等待
  跳过之后：这份快照里已经没有等待块（wait.configured=false，面板不渲染）
  ```
  结论：`wait` 从 1 变 0、收尾句只在满足并走完静默窗之后才发、跳过等待不等也能收尾——这三条在真 ticker + 真子进程 + 真文件 + 真路由上成立；**真机 GUI 的等待块与「跳过等待」按钮尚未在桌面版面板里点过**，原因是宿主还在跑旧代码、重启不在本轮范围内。
