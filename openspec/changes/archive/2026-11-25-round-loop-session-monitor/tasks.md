# Tasks

## 1. 当前轮会话对照模型

- [x] 1.1 增加可独立测试的会话状态归一化与文档/会话对齐判定：以 `active` 作为活动主判据，区分 `none`、`active`、`inactive`、`unknown`，覆盖 `running` 创建会话窗口、`worked` / `closing` 静默收尾、`ready` 下一轮、`done`、`blocked`、等待输入和等待 Subagent；验收：新增的纯函数测试覆盖全部矩阵并通过 `node --test test/session-monitor.test.mjs`。
- [x] 1.2 在 runner 的 ticker 观测中读取绑定会话的被动状态，使用有界读取和短期观测缓存，把文档当前 `session` 作为绑定依据；读取失败只能生成 `unknown`，不得写状态或触发纠偏；验收：`node --test test/session-monitor.test.mjs test/decide.test.mjs test/settle.test.mjs`，并验证既有状态转移测试仍通过。
- [x] 1.3 将统一对照视图接入 `snapshot`、工作区文档列表和 SSE 返回，包含轮号、文档阶段、会话主状态、会话细节、采样时间和对齐结果；验收：扩展 `test/routes.test.mjs` 与 runner 快照测试，运行 `node --test test/routes.test.mjs test/session-monitor.test.mjs`。

## 2. 面板当前轮监测视图

- [x] 2.1 更新文档列表行和当前文档详情卡，分别显示文档阶段、会话阶段和对齐结果；覆盖正常运行、会话活动但等待输入、上一轮收尾后等待下一轮、`done`、`blocked`、未活动未对齐和状态未知；验收：新增或扩展面板渲染测试，运行 `node --test test/panel-status.test.mjs test/panel-settings.test.mjs test/panel-isolation.test.mjs`。
- [x] 2.2 保持窄右栏单列、现有主题 token、会话入口和开始/停止/恢复/检验动作不变，且监测结果不新增自动处置按钮；验收：运行 `node --test test/panel-status.test.mjs test/panel-isolation.test.mjs`，并通过 `node test/manual/host-smoke.mjs`。

## 3. 交付说明与集成验收

- [x] 3.1 更新 README 的面板说明，写清当前轮以文档为真相、`active` 会话（含等待 Subagent / 待输入）仍显示活动、非活动只显示对齐结果、未知不等于停止，以及本 change 不包含通知和纠偏；验收：按 README 中的测试命令运行 `node --test test/*.test.mjs`。
- [x] 3.2 运行完整离线回归与 Host smoke，确认旧的轮次推进、自动归档、终验、阻塞和面板启动行为没有改变；验收：`node --test test/*.test.mjs` 与 `node test/manual/host-smoke.mjs` 均退出 0。