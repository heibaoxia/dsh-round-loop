# Tasks

## 1. v2 分段与状态字段

- [x] 1.1 让解析器和格式检查同时支持 `format: 1`、`format: 2`；v2 固定识别五段（目标、清单、已归档、轮次记录），拒绝 `## 下一步`、缺段、乱序和重复任务标题，v1 仍给升级提示。验证：`node --test test/v2-format.test.mjs` 覆盖五段、缺段、乱序、重复标题、v1 兼容和下一步拒绝。
- [x] 1.2 增加 `progressBaseline`（`非负整数/非负整数`）与 `archiveHash`（16 位小写十六进制）字段的解析和校验；旧文档缺字段时仍可读。验证：`node --test test/state-block.test.mjs test/v2-format.test.mjs` 全绿，并手跑坏字段 fixture 的 `check` 退出 1。
- [x] 1.3 检查归档区勾选框、未知清单标记和归档哈希不一致；问题带行号或字段名进入 `suspect` / `problems`，不把可疑行当成完成项。验证：`node --test test/v2-format.test.mjs test/check.test.mjs` 覆盖 `- [~]`、归档勾选框和哈希不一致。

## 2. 活跃清单、归档投影与进度

- [x] 2.1 解析 `## 已归档`，让 `status` 分开返回活跃 `total` / `done` / `remaining` 与 `archivedTotal`，并分别计算活跃清单哈希和归档哈希。验证：`node --test test/archive-view.test.mjs` 断言 5 条活跃项与 10 条归档项不会混计。
- [x] 2.2 实现 `completedTotal = archivedTotal + activeDone` 与 `planTotal = archivedTotal + activeTotal`，在状态块保存本轮 `progressBaseline`。验证：`node --test test/progress.test.mjs` 覆盖完成已有项、新增未勾细化项、只改文字和计数回退。
- [x] 2.3 更新单调检查：保留旧未勾项并追加未勾细化项合法；旧未勾项被替换或删除、归档条目被替换、累计量回退时退出 2。验证：`node --test test/monotonic.test.mjs test/progress.test.mjs` 全绿。

## 3. adopt 与旧格式迁移

- [x] 3.1 `format: 1` → `format: 2` 只改格式号并插入一个空的 `## 已归档`，不插入 `## 下一步`，原清单、轮次记录和其他正文逐字节保留。验证：新增 v1 fixture，运行 `round-loop adopt` 后与期望文件逐字节比较。
- [x] 3.2 新文档一律生成 v2 五段结构；连续执行 `adopt` 幂等，不能重复插入归档段或修改已勾项。验证：`node --test test/adopt.test.mjs test/adopt-v2.test.mjs` 全绿。
- [x] 3.3 v1 文档已有 `[x]` 时升级不自动归档；runner 第一次开轮能从文档初始化进度基线。验证：`node --test test/adopt-v2.test.mjs test/progress.test.mjs` 覆盖升级后清单内容与基线。

## 4. runner 自动收尾与自动归档

- [x] 4.1 更新开场句和收尾句模板：开场要求新 Agent 阅读目标、活跃清单和最近轮次记录，必要时查阅归档历史，再按颗粒度自行选一块；收尾只记录事实、决定、验证和遗留，不要求写下一步。验证：`node --test test/template.test.mjs test/open-round.test.mjs test/close-round.test.mjs` 断言发送文本不含 `## 下一步` 依赖。
- [x] 4.2 runner 写入 `running` 时记录 `progressBaseline`；`worked` 收尾前按两个累计量判断进展，清单哈希变化但累计量未增加时写 `blocked(false-done)`。验证：`node --test test/decide.test.mjs test/close-round.test.mjs test/progress.test.mjs` 覆盖只改正文、只改条目文字和新增细化项。
- [x] 4.3 在收尾复核事务中自动移动全部已勾项、追加插件归档事件、更新两个哈希和下一轮基线，并原子写成 `ready` / `done` / `blocked`。验证：`node --test test/runner-auto-archive.test.mjs` 覆盖中间轮、最后一轮、通用 gate 失败和无勾项。
- [x] 4.4 自动归档与并发修改、进程重启、写入失败安全协作；不得留下只移动清单或只更新状态的半成品。验证：`node --test test/runner-auto-archive.test.mjs test/cas.test.mjs test/session-fail.test.mjs` 全绿。

## 5. CLI 维护入口与输出

- [x] 5.1 `--help` 保持六条命令，并明确 `archive` 是维护 / 预演入口，正常 runner 不要求人调用。验证：`node --test test/cli-help.test.mjs` 或 `node bin/round-loop.mjs --help` 的输出检查通过。
- [x] 5.2 实现 CLI `archive` 的 ready / done / blocked 白名单、dry-run、JSON、重读 CAS 和原子写；它移动条目但不把维护动作当作 Agent 本轮进度。验证：`node --test test/archive-cli.test.mjs` 覆盖运行中拒绝、空归档不写盘、dry-run、CAS 冲突和 JSON 字段。
- [x] 5.3 `status --json` 返回 `archivedTotal`、`completedTotal`、`planTotal`、`progressBaseline`、`archiveHash`；`check --prev` 能识别合法归档转移；`start` 传入的 gate 参数不能覆盖人已配置的 gate。验证：`node --test test/status.test.mjs test/check-prev.test.mjs test/tool-start.test.mjs` 全绿。

## 6. 规则文档与仓库说明

- [x] 6.1 更新 `lib/format-rules.mjs` 与 `docs/format-rules.md` 镜像：五段结构、无 `## 下一步`、归档不带框、二态、自动归档、哈希不等于完成。验证：`node --test test/format-rules.test.mjs` 逐字节镜像通过。
- [x] 6.2 更新 README 的五段结构、状态和命令说明；明确计划文档的 `done` 只表示本任务文档已完成。验证：人工对照 `round-loop --help`，并运行 `openspec validate round-loop-doc-format-v2 --strict`。

## 7. 回归

- [x] 7.1 全量离线回归绿。验证：`node --test test/*.test.mjs` 退出 0。
- [x] 7.2 v1 存量文档不升级也能跑：`check`、`status`、`state --set ready` 和 runner 开轮都通过；升级前 `check` 不改文件字节。验证：`node --test test/v1-compat.test.mjs` 退出 0。