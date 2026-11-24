# Tasks

## 1. 当前格式校验与安全副本迁移

- [x] 1.1 将当前可运行文档统一限制为 `format: 2`，保留 `format: 1` 作为迁移输入；更新 core、CLI、runner 与既有兼容测试，验证 `node --test test/state-block.test.mjs test/check.test.mjs test/check-exit.test.mjs test/v1-compat.test.mjs test/ticker.test.mjs` 全部通过。
- [x] 1.2 增加格式化副本的预览、同目录命名、源文件并发变化检测、目标路径原子且不覆盖写入、生成后复检；新增覆盖冲突和源文件字节/mtime 保持不变的测试，验证 `node --test test/format-copy.test.mjs test/format-runner.test.mjs test/routes.test.mjs test/adopt-v2.test.mjs` 全部通过。
- [x] 1.3 将绝对路径输入的只读校验与显式登记拆开；为不存在、不可读、v1、格式错误和通过场景补路由测试，验证 `node --test test/routes.test.mjs test/format-copy.test.mjs test/check-exit.test.mjs` 全部通过。

## 2. 会话设置模板与宿主目录

- [x] 2.1 在插件配置目录持久化命名模板与全局默认模板，并为计划配置加入设置来源标记和模板快照；覆盖旧配置迁移、空值覆盖、默认优先级与计划配置隔离，验证 `node --test test/config-store.test.mjs test/open-round.test.mjs` 全部通过。
- [x] 2.2 从 DSH 读取对话模式、运营商、模型和所选模型支持的思考强度；目录不可用时返回可解释状态且不阻断其他路由，验证 `node --test test/session-catalog.test.mjs test/routes.test.mjs test/open-round.test.mjs` 全部通过。

## 3. 工作区跟随与面板浏览范围

- [x] 3.1 默认工作区始终取当前对话；当前工作区为空时不回退；下拉只列已登记工作区，并能恢复跟随。验证当前会话、空工作区、手动固定、切换对话与非登记旧路径清理，运行 `node --test test/routes.test.mjs test/panel-isolation.test.mjs`。
- [x] 3.2 保证面板切换工作区只改变文档浏览范围，不覆盖计划 `config.workspace`；验证新建会话仍使用计划配置或文档目录，运行 `node --test test/routes.test.mjs test/open-round.test.mjs test/panel-isolation.test.mjs`。

## 4. 重排面板并接通文档与设置流程

- [x] 4.1 重排右侧单列面板：工作区、路径校验、当前计划状态、主要操作、新对话设置、任务指令；开场句和收尾句保持可见，低频设置进入次级区域。验证窄栏下无横向溢出并运行 `node --test test/panel-isolation.test.mjs`。
- [x] 4.2 接入校验成功后显式“使用此文档”、失败问题列表、格式化副本预览与生成后确认流程；验证校验和预览阶段不登记文档，运行 `node --test test/panel-isolation.test.mjs test/routes.test.mjs test/format-copy.test.mjs`。
- [x] 4.3 接入默认模板、命名模板、当前计划设置编辑与保存；从宿主目录联动模式、模型及思考强度，并验证每轮新会话收到对应设置，运行 `node --test test/panel-settings.test.mjs test/open-round.test.mjs test/config-store.test.mjs`。

## 5. 使用说明与整体验收

- [x] 5.1 更新 README 的面板操作、文档副本迁移、旧格式规则和会话模板说明；核对每个界面名称与规格一致，并运行 `openspec validate round-loop-panel-redesign --strict`。
- [x] 5.2 运行完整离线回归 `node --test test/*.test.mjs`，修复与本变更相关的失败，并在归档前再次运行 `openspec validate round-loop-panel-redesign --strict`。