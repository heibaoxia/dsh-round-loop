# Tasks

## 1. 右栏页签骨架

- [x] 1.1 注册页签类型（`id`/`kind`/`title`/指南卡片）与 body 到 `sidebar.right.pane.tab`，body 从 `inject(sessionId, actions)` 拿到会话；验证：起 DSH 后从右栏指南卡片能打开面板，两个对话各开一块
- [x] 1.2 移除 `sidebar.panellist` 与 `main` 两个注册，保留「注册失败只丢面板、不影响 ticker」的兜底；验证：`node --test test/panel-isolation.test.mjs` 全绿，且左栏不再出现「轮次循环」图标
- [x] 1.3 body 的 `apply` 在任何异常下都不向外抛；验证：沿用既有客户端注册失败的用例（slots 被占）断言返回清理函数且不抛

## 2. Host：工作区与文档列表

- [x] 2.1 `/api/workspaces` 返回登记过的工作区（id/title/path、是否有文档、是否有轮次在跑）；验证：用例喂两个假工作区，断言标记正确
- [x] 2.2 `/api/docs?root=&sessionId=` 按「面板选的 > 会话所在 > 上次打开」解析 `root` 并回 `rootFrom`；当前会话工作区没有文档时落到上一次打开的；验证：三条用例对应三种 `rootFrom`
- [x] 2.3 文档归组：扫描配置目录，按规范化路径最长前缀归到工作区，匹配不到进「其它」；验证：用例造 3 份不同目录的配置，断言分组与相对路径
- [x] 2.4 `/events?root=` 每 2 秒推 `{ root, rootFrom, rows }`，`rows` 含轮次/状态/进度/原因/能否格式化；旧 `?doc=` 保持可用；验证：用例读两帧 SSE，断言帧是合法 JSON 且行数正确

## 3. 面板交互

- [x] 3.1 工作区下拉（标「跑着」「当前对话」）+ 直接粘路径 + 空工作区空状态；验证：手点三种路径，面板显示与设计一致
- [x] 3.2 文档列表：一行一轮次/状态/进度，点一行接管并记住（按 sessionId 存）；验证：切对话再切回来，选中的还是那一份
- [x] 3.3 旧键 `dsh-round-loop:doc` 首次升级成 `panel.v1.<sessionId>`；验证：预置旧键后打开面板，选中项来自旧键
- [x] 3.4 配置区折叠进「设置」，四个字段仍可保存；验证：`node --test test/routes.test.mjs` 保存用例通过，手点折叠展开正常

## 4. 格式化与检验两个按钮

- [x] 4.1 「格式化」两步：dryRun 摘要 → 确认后写入；`running`/`worked`/`closing` 时禁用并说明原因；验证：对一份无清单文档点格式化，先出现清单输入与摘要，确认前后字节比对正确
- [x] 4.2 「检验」只读：逐条列出 `check` 问题与下一步；验证：对缺 `## 清单` 的文档点检验，列出问题且 mtime 不变
- [x] 4.3 格式化成功后列表立刻刷新（不靠等下一帧）；验证：确认写入后面板出现 `blocked` 与「清单 N 条」

## 5. 文档与回归

- [x] 5.1 README 面板章节重写：入口路径、工作区解析顺序、文档列表、两个按钮、旧入口移除（标 BREAKING）；验证：照 README 走一遍能打开面板并完成一次格式化
- [x] 5.2 `node --test test/*.test.mjs` 全绿；验证：命令退出 0

> 验收说明（2026-11-22）：本机不能重启 DSH（面板跑在正在用的 Desktop 会话里），所以 1.1 / 3.1 /
> 3.2 / 4.1 / 5.1 里「起 DSH 手点一遍」这半条**没有做**，报告中写明「UI 未验」。替代证据：
> 右栏注册与无 DOM 渲染见 `test/panel-isolation.test.mjs`（只注册 `sidebar.right.pane.tab`、key 是本插件 id、
> 空状态有「添加文档」、旧键升级）；工作区三级回退、归组、两帧 SSE、`check` 只读、`format` dryRun 不写盘
> 见 `test/routes.test.mjs`。`npm test`、`node --test test/panel-isolation.test.mjs`、
> `node --test test/routes.test.mjs` 三条命令均退出 0。
