# Tasks

> 前置：`round-loop-doc-and-cli` 已 apply（`lib/core/` 与 `bin/round-loop.mjs` 可用）。本 change 之前，`package.json` 里没有 `dsh` 段，DSH 不会加载这个包。

## 1. 插件身份与骨架

- [ ] 1.1 给 `package.json` 补 `dsh` 段（`plugin: true`、`bundle.patch`、`client.platform: "web"`）、`exports`、`files`，新增 `cordis.patch.yml`、`locale/zh.json`、`icon.svg`，验收：`node --test test/manifest.test.mjs` 断言 manifest 必须字段齐全且 `cordis.patch.yml` 存在
- [ ] 1.2 写 `lib/index.js` 骨架（`export const inject = ['tools', 'webServer']`、`apply(ctx)` 整体 try、注册动作各自兜底），验收：`node --test test/apply-safety.test.mjs` 用缺服务的假 ctx 调 `apply`，不抛异常且返回正常
- [ ] 1.3 写 `lib/client.js` 骨架（`apply()` 不抛、拿不到数据只显示一行错误），验收：同一条测试命令里对客户端半身也跑一遍

## 2. 状态转移与 ticker

- [ ] 2.1 在 `lib/core/` 里实现 `transition(model, action)`，覆盖六态的合法与非法路径（含 `running→done` 这种越权），验收：`node --test test/transition.test.mjs` 全部路径断言到「新状态或拒绝原因」，不允许返回 undefined
- [ ] 2.2 实现纯函数 `decide(model, now, settings)`：输入文档模型与当前时间，输出「开一轮 / 等 / 发收尾 / 判 done / 写 blocked / 什么都不做」，验收：`node --test test/decide.test.mjs` 六态各一个用例
- [ ] 2.3 把 ticker 接进 Host：`setInterval` 周期不超过 2 秒、重入保护（上一拍没跑完就跳拍）、只读文件前 4KB，验收：`node --test test/ticker.test.mjs` 用 50ms 间隔与假 Host 跑 10 拍，断言不重入且状态只前进不后退

## 3. 会话生命周期

- [ ] 3.1 实现建会话与发开场句：`sessionController.create` 带 workspace/preset/model，`controller.prompt` 带 requestId，开场句渲染 `{{doc}}` `{{round}}` `{{granularity}}` `{{prev}}`，验收：`node --test test/open-round.test.mjs` 断言假 Host 收到的 workspaceId、prompt 文本与 requestId
- [ ] 3.2 实现 `turn/end` 轮询与「安静」判定（`settleSeconds` 内无新回合且文档 mtime 不变），验收：`node --test test/settle.test.mjs` 三个用例：一直有回合 / 回合结束后文档还在变 / 两者都沉默
- [ ] 3.3 实现失败路径：`create` 失败、`prompt` 失败、写状态失败超过 60 秒，三者都写 `blocked` 且原因可区分，验收：`node --test test/session-fail.test.mjs`
- [ ] 3.4 在 `README.md` 补「一轮在代码里怎么走」一节（配一张六态图），验收：照着这节能解释清楚 `worked` 与 `closing` 为什么分两格

## 4. 一轮怎么收尾

- [ ] 4.1 实现收尾判定三分支：清单清空且终验通过 → `done`；有未勾项 → `ready` 且 `round` 加一、更新 `baseline`；`worked` 但哈希没动 → `blocked`（假完成），验收：`node --test test/close-round.test.mjs` 四个夹具分别得到 `done` / `ready` / `blocked` / `blocked`
- [ ] 4.2 实现终验命令：只从 `~/.dsh/round-loop/<id>.json` 读、只在清单清空后跑、超时 600 秒杀进程、非 0 写 `blocked` 并保留最后 20 行输出，验收：`node --test test/gate.test.mjs` 四个用例（通过 / 非 0 / 超时 / 命令不存在）
- [ ] 4.3 实现停止条件：人停、`maxRounds`（默认 20）、连续 2 轮空转、单轮超时（默认 360 分钟），验收：`node --test test/stops.test.mjs` 四条各一个用例，断言写 `blocked` 且原因文本不同

## 5. 工具 round_loop

- [ ] 5.1 注册 `round_loop`（六个 action），描述控制在一屏以内，验收：`node --test test/tool-register.test.mjs` 断言 action 枚举正好六个、描述长度 < 1200 字
- [ ] 5.2 实现 `start` 的四条前置校验与幂等，验收：`node --test test/tool-start.test.mjs` 五个用例：没 adopt / check 不过 / 没模板 / 已在跑 / 正常开跑
- [ ] 5.3 实现 `stop` / `resume` / `tell` / `peek`，含「对 running 调 resume 要拒绝」「session 为空时 tell 要说明」，验收：`node --test test/tool-actions.test.mjs`
- [ ] 5.4 保证任何失败都返回文本、不抛异常，验收：`node --test test/tool-safety.test.mjs` 用坏路径、坏 action、被占用的文档各试一次

## 6. 面板

- [ ] 6.1 实现 `webServer.register` 前缀路由与 `/state`、`/action`、`/events` 三条子路由，验收：`node --test test/routes.test.mjs` 用假 req/res 断言 JSON 形状与 SSE 不提前结束响应
- [ ] 6.2 实现 `lib/client.js`：两句模板、颗粒度、终验命令、轮数上限、轮次列表、停与恢复、`blocked` 原因，验收：在 DSH 里打开面板截图，把截图路径记进 change 说明，并确认保存后配置文件出现在 `~/.dsh/round-loop/`
- [ ] 6.3 保证面板故障不影响 runner，验收：`node --test test/panel-isolation.test.mjs` 让路由 handler 抛错，断言 ticker 仍按文档推进
- [ ] 6.4 在 `README.md` 补面板字段说明（尤其「终验命令的执行权限等于你的权限」这句），验收：README 里能查到每一个可填字段的含义与默认值

## 7. 并发与身份

- [ ] 7.1 实现 `owner` 写入与冲突提示，验收：`node --test test/owner.test.mjs` 用两个假 Host 同一拍对同一份 `ready` 文档推进，断言只有一个成功、另一个只读并给出「正在别处跑」的提示

## 8. 真机验收与收尾

- [ ] 8.1 把 `F:\project\agent-forge\project-docs\engineering\code-health-plan.md` 复制到临时目录，`adopt` 后配两句模板，真机跑两轮，验收：两轮后 `## 轮次记录` 多两条、清单少 2 项、状态回到 `ready`，把轮号与会话 id 记录进 change 说明
- [ ] 8.2 演练三种卡住：手工把状态改 `worked` 不动清单（假完成）、终验命令写成 `exit 1`、把文档改成只读，验收：三次都进 `blocked` 且面板显示的原因不同
- [ ] 8.3 补 `README.md` 的装法、启用、回滚、四层停止条件与面板用法，验收：从零照 README 装一遍，`plugin_manager` 里能启用，面板能打开
