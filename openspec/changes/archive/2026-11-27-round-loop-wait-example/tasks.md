# Tasks

## 1. 示例探针

- [x] 1.1 新增 `docs/examples/wait-demo.mjs`：`--marker <路径>`（默认 `.wait-demo`）。标记不存在退 1；存在且 `mtime >= ROUND_STARTED_MS` 退 0；参数不认识退 2；读不到 `ROUND_STARTED_MS` 按 0 算。文件头写明用法与三档退出码。验收：`node --test test/wait-example.test.mjs` 的 demo 用例通过
  实测：`node --test test/wait-example.test.mjs` 的 6 条 demo 用例全过：没标记退 1、创建后退 0；一小时前的标记在 `ROUND_STARTED_MS` 之下退 1、把 mtime 拨到本轮之后才退 0；mtime 正好等于 `ROUND_STARTED_MS` 退 0（判据是 `>=`）；`--marker` 指定别处的标记只认那一个；参数不认识、`--marker` 缺值都退 2；`ROUND_STARTED_MS` 空串 / 乱写 / 没给都按 0 算。脚本用 `process.exitCode` 而不是 `process.exit`，管道不会丢最后一行输出；不认识的参数先把话写到 stderr 再退 2，不会静默等到超时。
- [x] 1.2 新增 `docs/examples/wait-changes.mjs`：`node wait-changes.mjs <change> [...]`。每个 change 都要在 `openspec/changes/archive/` 下找到等于它、或以 `-<change>` 结尾的目录，且 `mtime >= ROUND_STARTED_MS`，全部满足退 0；有一个不满足退 1；没给参数或读不到归档目录退 2。验收：`node --test test/wait-example.test.mjs` 的 changes 用例通过
  实测：同文件的 5 条 changes 用例全过：名字相等与 `-<change>` 后缀都算归档；一个没归档就退 1，stdout 点名在等的那个；早于 `ROUND_STARTED_MS` 的归档不算，把目录 mtime 拨到本轮之后再跑才退 0；没给参数、读不到归档目录都退 2；`--help` 这类选项退 2（它只收 change 名字）。两个脚本都被拷进临时工作区的 `tools/` 再跑，命令在「工作区根目录」下执行——与插件跑 `wait` 的形状一致。
  附注：`openspec archive` 主要是把 change 目录改名搬进 `archive/`，改名通常不刷新目录 mtime。示例照 round-runner 的规格只认 mtime（判据一字不差），这个限制写进脚本头与 `docs/wait.md` 的「要注意的地方」，不替使用方做适配。

## 2. 走查文档

- [x] 2.1 新增 `docs/wait.md`，五步：① 造最小计划（给一段可直接复制的 `format: 2` 文档）；② 写 `wait: node tools/wait-demo.mjs`；③ 开一轮，看面板「还在等」；④ 创建标记文件，看「已满足」与收尾句；⑤ 重开一轮点「跳过等待」，再故意把命令写错看「条件坏了」。每步都要写「你应该看到什么」。验收：把文档里的每条命令复制出来在临时目录跑一遍，能跑通；`rg -c "你应该看到" docs/wait.md` 至少 5 处
  实测：五步各有一段「你应该看到什么」（全文件 7 处：五步 + 5a / 5b + wait-changes 小节；`Select-String` 记到第 86、127、146、161、178、197、232 行）。文档里的命令在临时工作区逐条跑过：setup 的两条 `Copy-Item`（目标写成 `tools\`）落进 `tools/`；第 1 步的 here-string 写出 `demo-plan.md`，`check` 输出 `check: 通过（state=blocked round=0 活跃清单 0/1 已勾，剩 1；归档 0 项）`、退出码 0；第 2 步依次 exit 1 → 0 → 1 → 0 → 2；第 5b 的 `Replace` 生成 `demo-broken.md`，`check` 仍退出 0；wait-changes 小节的 0 → 1 → 1 与 `--help` 退 2 都对。`Remove-Item Env:\ROUND_STARTED_MS` 之后确认变量确实没了。
- [x] 2.2 README 加一段「想先看看等起来长什么样」，指到 `docs/wait.md`。验收：读 README 对应段落，链接目标存在
  实测：README 的「外部等待」一节末尾新增 `### 想先看看等起来长什么样`，链接 `docs/wait.md`（文件已存在），并点名两个示例与「插件不读它们、不随 npm 包发布」；段落里的两个短句与示例脚本的文件头一致。

## 3. 回归

- [x] 3.1 全量离线回归：`node --test test/*.test.mjs` 全过
  实测：`node --test test/*.test.mjs` → 500 项全过（0 失败，约 8.9 秒；本 change 新增 12 项：两个示例各 6 / 5 条，加一条文档漂移检查）。
- [x] 3.2 规范校验：`openspec validate round-loop-wait-example --strict` 通过
  实测：`openspec validate round-loop-wait-example --strict` → `Change 'round-loop-wait-example' is valid`，退出码 0（`skip_specs` 的 INFO 说明零 delta 被接受）。
- [ ] 3.3 真机那一条（可选）：按 `docs/wait.md` 在真实计划上走一遍，确认面板三态与「跳过等待」都对。做不到就写「未验证 + 原因」，不要伪造
  未验证（真机 GUI 这一步）：面板三态与「跳过等待」要人在右侧边栏里点，本会话没有可点的 GUI（面板动作没有命令行入口）。做了两件替代，都不冒充面板截图：① 真 runner + 假 Host 起 ticker，`wait` 指向 `docs/examples/wait-demo.mjs`：第一拍 `wait`（`lastCode 1`、文档字节不变、收尾消息 0 条）；造 `.wait-demo` 后下一拍 `closing`（`lastCode 0`、收尾句已发到那一轮会话）；`skipWait` 清掉 `wait`、轮次记录留「第 1 轮 人跳过等待：node tools/wait-demo.mjs」，再一拍照常 `closing`。② 等待块三态与「跳过等待」按钮的渲染仍由 `test/panel-status.test.mjs` 覆盖（本 change 不改面板，全量回归里这些用例全过）。要真机确认，得在桌面版右侧边栏按 `docs/wait.md` 亲手点一遍。
