# Tasks

## 1. 格式化成功即加载

- [x] 1.1 改 `confirmCopy` 的成功分支：`format-copy` 返回 `ok: true` 且 `canUse: true` 时，关闭「选择文档」弹窗、把「已格式化并加载：<目标>；检查通过；旧计划归档到 <备份>」写进状态区并 `refresh()`，不再发 `load-plan`；`done` 卡片不再渲染「加载这份文档」。验收：`node --test test/panel-settings.test.mjs`，3.4 改成断言弹窗关闭、状态区出现「已格式化并加载」、请求里没有 `load-plan`
- [x] 1.2 写入成功但复检不通过时保留弹窗：`done` 卡片列出 `check.problems`，不出现「加载这份文档」，也不把面板刷新成已加载。验收：`node --test test/panel-settings.test.mjs` 新增一条复检失败用例
- [x] 1.3 README 的「选择文档弹窗」与「格式化到 `round-loop/plan.md`」两节按新行为改写：格式化成功即成为当前计划，复检失败保留问题，只通过检验的源文档仍需显式「加载这份文档」。验收：`rg "加载这份文档|格式化" README.md` 对照两节读一遍，步骤里不再有「校验通过后才出现加载按钮」

## 2. 没有工作区根时不猜落点

- [x] 2.1 统一要求 `snapshot.root`：`renderPickCheck` 在根为空时禁用「格式化」和「加载这份文档」，`previewCopy` / `confirmCopy` 入口也直接拒绝并提示「还没有解析出工作区：先在左边打开一个对话」。验收：`node --test test/panel-settings.test.mjs`，新增「没有根：格式化禁用」「没有根：加载禁用」两条断言
- [x] 2.2 README 的「格式化到 `round-loop/plan.md`」补一句：面板没有解析出工作区时两个按钮都禁用，不会按源文档目录猜落点。验收：读对应段落，确认有这句且与代码提示一致

## 3. 回归与验收

- [x] 3.1 全量离线回归：`node --test test/*.test.mjs` 全过
  实测：`node --test test/*.test.mjs` → 433 项全过（0 失败，8.2 秒）。
- [x] 3.2 规范校验：`openspec validate round-loop-format-autoload --strict` 通过
  实测：输出 `Change 'round-loop-format-autoload' is valid`（退出码 0）。
- [x] 3.3 真机：右侧面板选一份格式不对的文档 → 校验失败 → 点「格式化」→ 看预览 → 点「确认生成」；确认后弹窗关闭、状态区出现「已格式化并加载：…」、计划卡片显示这份计划的轮次状态，并且没有第二次「加载这份文档」；验证：截图或录屏留证
  实测：桌面版 GUI（`http://127.0.0.1:58395`，Playwright 用 `~/.dsh/.credentials.yaml` 里 `client-connection/browser-session` 的密钥签 v1 cookie 打开；工作区 `dsh-round-loop`）里点「选择文档」填 `v1-four-sections.md` 的副本 → check 失败（格式不符合，需要格式化）→「格式化」出预览（目标 `F:\project\dsh\plugins\dsh-round-loop\round-loop\plan.md`，明写「预演（没有写盘）」）→「确认生成」后弹窗关闭、状态区「已格式化并加载：F:\project\dsh\plugins\dsh-round-loop\round-loop\plan.md；检查通过」、计划卡片「第 2 轮 / 停住了 / 清单 1/2，剩 1」、页面上没有「加载这份文档」；面板这一路只发了 check → format-copy(dryRun) → format-copy 三条请求，没有 load-plan。截图 `docs/real-run-2026-11-27/panel-format-check.png`、`panel-format-preview.png`、`panel-format-autoload.png`；写进仓库的 `round-loop/` 在截图后删掉，留证的是截图。
- [x] 3.4 真机：在没有解析出工作区的会话里打开面板，确认「格式化」与「加载这份文档」都禁用并写明原因，工作区磁盘上没有多出 `round-loop/plan.md`
  实测：本机 GUI 的会话都带工作目录（点「新会话」也会预填上次的工作区），造不出字面意义的「没有工作区的会话」；改用 Host 对未知 sessionId 的真实 `/plan` 响应（`root: ""`、`rootFrom: "none"`、`message: "还没有解析出工作区：先在左边打开一个对话。"`，直接读自 `127.0.0.1:58395`）在真机面板里渲染这一态：徽标「（还没解析出工作区）」，两份文档分别确认「格式化」「加载这份文档」都禁用、`title` 与面板上都写着同一句原因；请求只有两条只读 `check`，没有 format-copy / load-plan，仓库里没有多出 `round-loop/`。截图 `docs/real-run-2026-11-27/panel-no-root-format-disabled.png`、`panel-no-root-load-disabled.png`。
