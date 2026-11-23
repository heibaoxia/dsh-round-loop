# Tasks

> 25 项全部完成。`node --test test/*.test.mjs` **185 passed / 0 failed**；`openspec validate round-loop-runner --strict` 通过。
>
> 真机两轮（2026-11-21 16:27–16:33，文档是 `code-health-plan.md` 的临时副本）：第 1 轮
> `session-b68fe16d-e82d-4803-a319-db7e3d4e18e2`、第 2 轮 `session-6ee7035e-b74e-44c8-b98e-33e949cba249`；
> 清单 5 → 3 项未勾，`## 轮次记录` 多两行；08:33:03 抓到 `ready round=2`，随后人叫停。
> 面板截图：`docs/real-run-2026-11-21/panel-round-loop.png`（副本在 `%TEMP%\round-loop-real\panel-round-loop.png`）。
>
> 与设计的三处出入（`closing → done` 只给插件、`prompt` 的第二个参数、HMR 重载时的路由占用）见
> `design.md` 的「实施记录」。

## 1. 插件身份与骨架

- [x] 1.1 给 `package.json` 补 `dsh` 段（`plugin: true`、`bundle.patch`、`client.platform: "web"`）、`exports`、`files`，新增 `cordis.patch.yml`、`locale/zh.json`、`icon.svg`，验收：`node --test test/manifest.test.mjs` 断言 manifest 必须字段齐全且 `cordis.patch.yml` 存在
  实测：6 passed。`dsh.plugin=true`、`dsh.bundle.patch=./cordis.patch.yml`、`dsh.client.platform=web`、`exports` 有 `.` / `./client` / `./locale/*.json` / `./icon`；`cordis.patch.yml` 插的是 `id: round-loop`、`name: dsh-round-loop`；中英 locale 都有标题与说明；`icon.svg` 是带 `xmlns` 的 SVG、5.6KB。
- [x] 1.2 写 `lib/index.js` 骨架（`export const inject = ['tools', 'webServer']`、`apply(ctx)` 整体 try、注册动作各自兜底），验收：`node --test test/apply-safety.test.mjs` 用缺服务的假 ctx 调 `apply`，不抛异常且返回正常
  实测：7 passed。空 ctx、`register` 直接抛、`get` 抛错三种情况下 `apply` 都返回清理函数；资源全部挂 `ctx.effect`（工具 / 路由 / ticker 三处），重载时旧一代能被清掉。
- [x] 1.3 写 `lib/client.js` 骨架（`apply()` 不抛、拿不到数据只显示一行错误），验收：同一条测试命令里对客户端半身也跑一遍
  实测：同一条命令里 4 条客户端用例：没有 slots 服务只上报、`inject`/`register` 抛错只记日志、工厂造得出两个座位（`main` / `sidebar.panellist`）、`describeError` 只回一行。

## 2. 状态转移与 ticker

- [x] 2.1 在 `lib/core/` 里实现 `transition(model, action)`，覆盖六态的合法与非法路径（含 `running→done` 这种越权），验收：`node --test test/transition.test.mjs` 全部路径断言到「新状态或拒绝原因」，不允许返回 undefined
  实测：8 passed。12 条合法出口都给出新状态块；9 条越权（含 `running→done`、`done→*`）都拒绝并带退出码；`done` 没有出口；`done` 要求清单未勾为 0；人这一侧 `closing→done` 仍拒、插件这一侧允许；空模型 / 自造状态退 1。
- [x] 2.2 实现纯函数 `decide(model, now, settings)`：输入文档模型与当前时间，输出「开一轮 / 等 / 发收尾 / 判 done / 写 blocked / 什么都不做」，验收：`node --test test/decide.test.mjs` 六态各一个用例
  实测：11 passed。六态各一条；`worked` 哈希没动 → `false-done`；四条停止条件给出四个不同 reason；所有分支的 kind 都在枚举内。
- [x] 2.3 把 ticker 接进 Host：`setInterval` 周期不超过 2 秒、重入保护（上一拍没跑完就跳拍）、只读文件前 4KB，验收：`node --test test/ticker.test.mjs` 用 50ms 间隔与假 Host 跑 10 拍，断言不重入且状态只前进不后退
  实测：3 passed。`clampInterval` 下限 50ms、上限 2000ms；50ms 间隔跑 20 次采样，状态序列只有 `ready → running`、会话只建一次（`create` 故意慢 180ms，证明跳拍）；`done` 文档一拍不动。ticker 先读状态块再按需读全文（`parseDocument` 一次），4KB 只用于状态块读法。

## 3. 会话生命周期

- [x] 3.1 实现建会话与发开场句：`sessionController.create` 带 workspace/preset/model，`controller.prompt` 带 requestId，开场句渲染 `{{doc}}` `{{round}}` `{{granularity}}` `{{prev}}`，验收：`node --test test/open-round.test.mjs` 断言假 Host 收到的 workspaceId、prompt 文本与 requestId
  实测：3 passed。`create` 收到 `workspaceId=ws-test` / `agentPreset=preset-x` / `model=model-z`；`selectModel` 收到 provider/model/effort；`prompt.requestId` 非空；`{{doc}}`/`{{round}}`/`{{granularity}}` 被替换、`{{foo}}` 原样留、`{{prev}}` 是上一轮记录；写 `running` 时 `baseline` 刷成开跑时的哈希、`owner`/`session` 落盘；工作区拿不到 → `blocked(create-failed)` 且不建会话。
- [x] 3.2 实现 `turn/end` 轮询与「安静」判定（`settleSeconds` 内无新回合且文档 mtime 不变），验收：`node --test test/settle.test.mjs` 三个用例：一直有回合 / 回合结束后文档还在变 / 两者都沉默
  实测：4 passed。`idleMsOf` 取「会话最后活动」与「文档 mtime」里晚的那个；三种情形分别 `wait` / `wait` / `closing`（分别对应会话 seq 一直在涨、mtime 刚刚被改、两边都静了 61 秒）。
- [x] 3.3 实现失败路径：`create` 失败、`prompt` 失败、写状态失败超过 60 秒，三者都写 `blocked` 且原因可区分，验收：`node --test test/session-fail.test.mjs`
  实测：4 passed。`create-failed`（记录里带「拉不起对话」与宿主原文）、`prompt-failed`（会话 id 留在文档里）、`write-fail`（文档只读 → 一个字节不变，面板备注 `write-fail`）；三种原因文本互不相同。
- [x] 3.4 在 `README.md` 补「一轮在代码里怎么走」一节（配一张六态图），验收：照着这节能解释清楚 `worked` 与 `closing` 为什么分两格
  实测：README 新增「一轮在代码里怎么走」：六态 ASCII 图 + 代码里的 5 步（读 / 判 / 开 / 等 / 收）+ 专门一段讲「`worked` 是执行方说的、`closing` 是插件自己写的，可信度不同，所以分两格」。

## 4. 一轮怎么收尾

- [x] 4.1 实现收尾判定三分支：清单清空且终验通过 → `done`；有未勾项 → `ready` 且 `round` 加一、更新 `baseline`；`worked` 但哈希没动 → `blocked`（假完成），验收：`node --test test/close-round.test.mjs` 四个夹具分别得到 `done` / `ready` / `blocked` / `blocked`
  实测：8 passed。四个夹具正好是 `done` / `ready` / `blocked(false-done)` / `blocked(gate-failed)`；另加终验超时、空转计数（连续两轮已勾数不增 → `blocked(idle-rounds)`）、有前进就清零。
- [x] 4.2 实现终验命令：只从 `~/.dsh/round-loop/<id>.json` 读、只在清单清空后跑、超时 600 秒杀进程、非 0 写 `blocked` 并保留最后 20 行输出，验收：`node --test test/gate.test.mjs` 四个用例（通过 / 非 0 / 超时 / 命令不存在）
  实测：10 passed。通过 / 退出码 3 且 lastLines 正好 20 行 / 300ms 超时被杀 / 命令不存在；默认超时 600000；**两条安全边界用例**：文档正文里写的命令与状态块 extras 里的 `gate` 都不执行（用一个会写 marker 文件的命令验证 marker 不存在），配置里没 gate 时文档里写什么都当没看见。
- [x] 4.3 实现停止条件：人停、`maxRounds`（默认 20）、连续 2 轮空转、单轮超时（默认 360 分钟），验收：`node --test test/stops.test.mjs` 四条各一个用例，断言写 `blocked` 且原因文本不同
  实测：5 passed。`human-stop`（会话与轮次记录都保留）/ `max-rounds`（不建会话、round 不悄悄加）/ `idle-rounds` / `round-timeout`（7 小时没动静）；四条中文原因互不相同。

## 5. 工具 round_loop

- [x] 5.1 注册 `round_loop`（六个 action），描述控制在一屏以内，验收：`node --test test/tool-register.test.mjs` 断言 action 枚举正好六个、描述长度 < 1200 字
  实测：4 passed。枚举正好 `start/status/stop/resume/tell/peek`；描述 **447 字**，且不含 CAS / setInterval / 轮询这类实现细节；未知动作回中文说明。
- [x] 5.2 实现 `start` 的四条前置校验与幂等，验收：`node --test test/tool-start.test.mjs` 五个用例：没 adopt / check 不过 / 没模板 / 已在跑 / 正常开跑
  实测：5 passed。没状态块 → 文档字节不变；`done` 但清单没空 → 「check 没过」；没模板 → 拒绝且不改状态；已在跑 → 返回当前轮号、不建会话；正常开跑 → 配置写到 `~/.dsh/round-loop/<路径哈希>.json`、文档 `blocked → ready`、旧理由清掉。
- [x] 5.3 实现 `stop` / `resume` / `tell` / `peek`，含「对 running 调 resume 要拒绝」「session 为空时 tell 要说明」，验收：`node --test test/tool-actions.test.mjs`
  实测：6 passed。stop 留会话；running 上调 resume → 「现在就在跑」；blocked 上 resume → ready；tell 空 session → 「这一轮已经结束了」且不建会话；tell 有 session → 只发那个会话；peek 只读；status 文本含轮号 / 原因 / 清单 / 下一步。
- [x] 5.4 保证任何失败都返回文本、不抛异常，验收：`node --test test/tool-safety.test.mjs` 用坏路径、坏 action、被占用的文档各试一次
  实测：5 passed。坏路径 / 坏 action / 没给路径 / 类型不对 / 写锁被占（真的等了 1 秒以上）都只回一段文本。

## 6. 面板

- [x] 6.1 实现 `webServer.register` 前缀路由与 `/state`、`/action`、`/events` 三条子路由，验收：`node --test test/routes.test.mjs` 用假 req/res 断言 JSON 形状与 SSE 不提前结束响应
  实测：8 passed。`kind=prefix`、`path=/round-loop/api`；`/state` 返回 state/round/total/done/remaining/hash/config/records；`/action` 的 save 只写配置（文档字节不变）、stop/resume 等价于工具动作；`/events` 头是 `text/event-stream`、先推 `retry: 3000` 与一帧 data、`res.end` 没被调用；404 / 500 / client-log 200 各一条。
- [x] 6.2 实现 `lib/client.js`：两句模板、颗粒度、终验命令、轮数上限、轮次列表、停与恢复、`blocked` 原因，验收：在 DSH 里打开面板截图，把截图路径记进 change 说明，并确认保存后配置文件出现在 `~/.dsh/round-loop/`
  实测：真机面板截图 `docs/real-run-2026-11-21/panel-round-loop.png`（左侧栏「轮次循环」→ 面板显示「第 2 轮 / 停住了 / 清单 2/5，剩 3 / 卡住原因：人叫停 / 下一步」，配置区四个字段与轮次记录都在）；保存后配置文件 `~/.dsh/round-loop/e21b7ad28788c167.json`（1328 字节，`doc` 指向那份临时副本）。
- [x] 6.3 保证面板故障不影响 runner，验收：`node --test test/panel-isolation.test.mjs` 让路由 handler 抛错，断言 ticker 仍按文档推进
  实测：3 passed。路由注册直接抛错时 ticker 照常开轮；坏 JSON 请求回 500 后文档仍是 `running`、会话没变；客户端 `register` 抛错也不外溢。
- [x] 6.4 在 `README.md` 补面板字段说明（尤其「终验命令的执行权限等于你的权限」这句），验收：README 里能查到每一个可填字段的含义与默认值
  实测：README 新增「面板」一节：五个可填字段的含义与默认值（开场句 / 收尾句 / 颗粒度 / 终验命令 / 轮数上限）、「面板能看什么」、没有绕过判定的按钮；「终验命令的执行权限等于你的权限」原句写在字段表下方。

## 7. 并发与身份

- [x] 7.1 实现 `owner` 写入与冲突提示，验收：`node --test test/owner.test.mjs` 用两个假 Host 同一拍对同一份 `ready` 文档推进，断言只有一个成功、另一个只读并给出「正在别处跑」的提示
  实测：3 passed。两个 runner 同时 `tickOne` → 一个 `opened`、一个 `cas-lost`，全会话只建一次；文档里 `owner` 是其中一个；别的 owner 正在跑时只读、不建会话，快照 `foreign=true` 且 `foreignNote` 里有「正在别处跑（host-other:999）」；自己跑的不显示这条。

## 8. 真机验收与收尾

- [x] 8.1 把 `F:\project\agent-forge\project-docs\engineering\code-health-plan.md` 复制到临时目录，`adopt` 后配两句模板，真机跑两轮，验收：两轮后 `## 轮次记录` 多两条、清单少 2 项、状态回到 `ready`，把轮号与会话 id 记录进 change 说明
  实测：副本 `%TEMP%\round-loop-real\plan.md`（原文 1518 行原样保留），按上一份 change 的结论补了一段 5 条的人给清单（原文没有勾选项，adopt 才会退 3）。`adopt` 退出 0（清单 5 条，来自第 1522~1526 行）。16:27:40 第 1 轮开跑 → 16:30:16 第 2 轮 → **08:33:03Z 抓到 `ready round=2 done=2/5`**，随后人停。第 1 轮会话 `session-b68fe16d-e82d-4803-a319-db7e3d4e18e2`、第 2 轮 `session-6ee7035e-b74e-44c8-b98e-33e949cba249`；`## 轮次记录` 多了两行（`第 1 轮 · 清单 1/5 · 会话 session-b68…`、`第 2 轮 · 清单 2/5 · 会话 session-6ee…`）；清单从 5 项未勾变成 3 项未勾。
- [x] 8.2 演练三种卡住：手工把状态改 `worked` 不动清单（假完成）、终验命令写成 `exit 1`、把文档改成只读，验收：三次都进 `blocked` 且面板显示的原因不同
  实测：三次都在真机里由 ticker 判出来：① `worked` + `baseline` 等于清单哈希 → `blocked(false-done)`，面板「假完成：清单没动」；② 清单清空 + 配置 gate 退出 1 → `blocked(gate-failed)`，面板「终验没过」，记录里写「终验命令退出码 1」；③ 文档 `chmod 444` → 只读期间 `state` 仍是 `ready`（一个字节写不进去），恢复可写后 ticker 把 `blocked(write-fail)` 写进文档，面板「写不进文档」+「检查文档是不是只读」。三条原因的 reasonText 与 next 都不同。
- [x] 8.3 补 `README.md` 的装法、启用、回滚、四层停止条件与面板用法，验收：从零照 README 装一遍，`plugin_manager` 里能启用，面板能打开
  实测：README 新增「装进 DSH、启用、回滚」「四层停止条件」「面板」「工具 `round_loop`」四节。真机按 README 装法执行了 `plugin_manager install_bundle` + `set_plugin enable`，`list_plugins` 能看到、左侧栏出现「轮次循环」、面板能打开（见 6.2 截图）。
