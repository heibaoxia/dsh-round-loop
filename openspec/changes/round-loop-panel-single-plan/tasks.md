# Tasks

## 1. 拆掉列表，立起钉住行

- [ ] 1.1 删掉工作区下拉、文档列表、「其它文档」区与按会话存的 selection（含相关导出），计划路径改由 Host 解析；验证：`node --test test/panel-isolation.test.mjs` 改成断言「没有列表与选择记忆」后通过
- [ ] 1.2 外层改成「固定行 + 可滚状态区」两层结构，固定行显示标题、工作区名、选择文档入口；验证：真机把状态区滚到底，确认顶部一行不动，`node --test test/panel-status.test.mjs` 通过
- [ ] 1.3 工作区切对话时跟着换，且只显示不切换；验证：两个不同工作区的对话来回切，面板显示各自的计划或空状态

## 2. 监控窗口

- [ ] 2.1 三态渲染：已加载 / 空（还没有加载进文档）/ 读不了（原因 + 最近备份路径）；验证：`node --test test/panel-status.test.mjs` 覆盖三种快照
- [ ] 2.2 主按钮按状态显示：`ready` 只给「开始」，跑着给「停」，`blocked` 给「恢复」；验证：同一测试文件断言每个状态只出现一个主按钮
- [ ] 2.3 把「当前轮对照」（文档阶段 / 对应会话 / 对齐结果）搬进监控窗口；验证：`node --test test/session-catalog.test.mjs`

## 3. 选择文档弹窗

- [ ] 3.1 弹窗骨架：遮罩、居中卡片、Esc 关闭、打开聚焦第一个控件、关闭回焦到「选择文档」；验证：真机按 Esc 与点遮罩各关一次，焦点回到按钮
- [ ] 3.2 路径输入 + 只读校验，区分「格式符合」与「需要格式化」，通过后才有「加载这份文档」；验证：`node --test test/routes.test.mjs` 的校验用例
- [ ] 3.3 桌面端文件选择：Host 新增 `dialog.showOpenDialog` 路由（只列 `.md`），拿不到原生对话框时返回不可用、客户端禁用「浏览…」；验证：`node --test test/routes.test.mjs` 分「有 electron / 无 electron」两例
- [ ] 3.4 弹窗里的格式化流程：预览 → 生成 → 重新校验 → 可加载，目标 `round-loop/plan.md`，已存在时先归档；验证：`node --test test/routes.test.mjs` 断言归档文件与目标内容
- [ ] 3.5 加载成功后关弹窗并立即刷新监控窗口；验证：真机选一份文档，加载后首屏直接显示第 1 轮状态

## 4. 新对话设置弹窗

- [ ] 4.1 四个下拉（模式 / 运营商 / 模型 / 强度）+ 开场句 + 收尾句 + 「更多」折叠 + 一个保存按钮；验证：`node --test test/panel-settings.test.mjs` 断言字段与单次保存
- [ ] 4.2 没有计划时按钮禁用并说明原因；验证：`node --test test/panel-settings.test.mjs` 的空状态用例
- [ ] 4.3 有未保存改动时关闭要先确认，保存后重新拉快照；验证：真机改一句后按 Esc，看确认；保存后看监控窗口没被本地草稿覆盖

## 5. 收尾

- [ ] 5.1 token 统一到 `border-l1` / `border-l2` / `bg-base` / `bg-layer-1` / `state-*-primary`，README 与 locale 文案按新界面重写；验证：`node --test test/cli-help.test.mjs` 通过，README 里不再出现「文档列表」
- [ ] 5.2 全量回归：`node --test test/*.test.mjs` 全过
- [ ] 5.3 真机三态各看一次（有计划 / 空 / 读不了）并与流水线弹窗并排比一次色；验证：三种状态截图各一张，颜色与宿主一致
