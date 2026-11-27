# Tasks

## 1. save：写配置不改状态

- [x] 1.1 `lib/runner.mjs` 抽出 `save(docPath, patch)`：校验文档存在、有状态块、`format: 2`、`check` 通过、两句模板非空、状态不在 `running/worked/closing`；全部通过才 `writeConfig`，不改文档字节。验收：`node --test test/tool-save.test.mjs`，覆盖「保存成功不改状态」「模板缺失拒绝且配置文件不变」「正在跑拒绝」「文档不合法拒绝」四条
- [x] 1.2 `start` 改为先 `save` 再上膛；被拒绝时不写配置。验收：`node --test test/tool-start.test.mjs` 全过，新增「模板缺失时配置文件不变」一条

## 2. load：把文档放进计划位

- [x] 2.1 `lib/runner.mjs` 增加 `load(docPath, { workspace })`：先 `check`，再用 `plan-store.loadPlan(root, docPath)`；`root` 取参数的绝对路径，缺省用 `workspaceRootOf(doc)`；源就是计划本身时返回「已经是这份计划」。验收：`node --test test/tool-load.test.mjs`，覆盖「新计划」「换计划留备份」「源文件不变」「不合法拒绝」「同一份文档」五条
- [x] 2.2 返回文本里 MUST 带最终路径与备份路径（有的话）；失败时逐条带 `check` 的问题。验收：`node --test test/tool-load.test.mjs` 断言文本含路径

## 3. check：只读自检

- [x] 3.1 工具动作 `check` 复用 `runner.check`，返回退出码、问题、警告、疑似清单行与下一步；不写盘。验收：`node --test test/tool-actions.test.mjs`，新增「check 返回问题清单」「调用后 mtime 不变」两条

## 4. status 回显配置

- [x] 4.1 `status` 文本补：开场句、收尾句、颗粒度、轮数上限、等待超时、四项会话设置；终验命令只说配没配。验收：`node --test test/tool-actions.test.mjs`，新增「回显两句模板原文」「不回显 gate 原文」两条

## 5. 工具 schema 与描述

- [x] 5.1 `lib/index.js` 的 `round_loop` 增加 `workspace` 参数与三个动作；`enum` 变十项；不认识的动作提示里列全。验收：`node --test test/tool-register.test.mjs` 与 `test/tool-actions.test.mjs` 全过，新增「十个动作」「传 gate 被忽略并说明」两条
- [x] 5.2 描述仍要一屏内读完：十个动作各一句，长规则指向随包 skill。验收：人工读一遍描述，确认没有把拆清单规则写进去；`node --test test/manifest.test.mjs` 全过

## 6. 文档与回归

- [x] 6.1 `README.md` 增一节「让 Agent 帮你写一份 Loop」：`check` → `load` → `format` → `save` → 人点开始；写清 `workspace` 参数与「gate 仍由人配」。验收：照文档在真机上走一遍，步骤与返回文本一致
  - 已按文档在临时工作区把 `check` → `format` → `load` → `save` → `status` 走了一遍（同一套 `execute`，不是 GUI），返回文本与 README 示例一致；面板里那一步见 6.3
- [x] 6.2 全量离线回归与规范校验：`node --test test/*.test.mjs` 全过；`openspec validate round-loop-agent-api --strict` 通过
- [ ] 6.3 真机：新开一个对话，把一份普通 Markdown 丢给它，让它自己 `load` → `format` → `save`；在面板里确认计划、清单、两句模板都对，点「恢复」跑起第一轮。验证：截图或录屏
  - 未验证：这次会话拿不到面板与 GUI（不能新开对话、点按钮、截图），也做不了 DSH 重启；当前进程里加载的还是改动前的插件模块（调 `round_loop({ action: 'check' })` 回「不认识的动作」，说明没有热重载），新动作在宿主里要重启后才可见。
  - 替代检查：`test/tool-load.test.mjs`、`test/tool-save.test.mjs`、`test/tool-actions.test.mjs` 把上面每一步的返回文本与副作用都锁住了；离「面板里确认 + 点恢复跑第一轮」仍差 GUI 那一步，没有伪造截图。
