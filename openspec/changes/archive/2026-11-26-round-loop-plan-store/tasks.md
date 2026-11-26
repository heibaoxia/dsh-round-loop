# Tasks

## 1. plan store 骨架

- [x] 1.1 新增 `lib/plan-store.mjs`：解析固定路径（`<root>/round-loop/plan.md`、`archive/`、`plan.json`），只认这一份计划，`plan.md` 不存在时报「没有计划」；验证：`node --test test/plan-store.test.mjs` 覆盖「只有别的 md」与「有 plan.md」两种情形
- [x] 1.2 实现覆盖前归档：`rename` 旧的一份到 `archive/<时间戳>-plan.md`，成功后再原子写新的 `plan.md`；验证：同一测试文件里断言 archive 内容等于旧内容、`plan.md` 等于新内容
- [x] 1.3 备份失败时不写新内容：让 archive 不可写，断言 `plan.md` 字节不变且返回失败原因；验证：`node --test test/plan-store.test.mjs`
- [x] 1.4 写/读 `plan.json`（`source`、`formattedAt`），缺失时仍能读出计划状态；验证：删掉 `plan.json` 后读取成功且 `source` 为空
- [x] 1.5 写入后自检：重新跑一次格式校验，不通过时返回「读不了」并带最近一份备份的路径；验证：用坏内容替换后断言返回字段

## 2. 接到洗文档与登记

- [x] 2.1 洗文档副本的目标改成 `round-loop/plan.md`（走 1.2），不再生成同目录副本；验证：`node --test test/routes.test.mjs` 里断言目标路径与源文件 mtime 不变
- [x] 2.2 格式化成功后自动登记这份计划（配置写固定路径），现有面板列表能看到并能开始跑；验证：`node --test test/panel-settings.test.mjs`
- [x] 2.3 面板的校验预览文案显示目标路径 `round-loop/plan.md`（不动布局）；验证：`node --test test/panel-status.test.mjs`

## 3. 配置与文档

- [x] 3.1 计划设置按固定路径存取，换计划沿用旧的，旧键保留不删；验证：`node --test test/config-store.test.mjs` 新增「换计划后模型仍在」
- [x] 3.2 README 与 locale 文案更新（落点、覆盖前归档、老副本不迁移）；验证：README 里「源文件同目录」的说法已消失，`node --test test/cli-help.test.mjs` 仍通过

## 4. 集成

- [x] 4.1 全量回归：`node --test test/*.test.mjs` 全过
- [x] 4.2 真机跑一次：在工作区里格式化一份文档，确认只出现 `round-loop/plan.md`、源文件字节不变、面板能开始这一轮
