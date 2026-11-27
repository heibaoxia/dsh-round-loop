# Tasks

## 1. 前缀拼装

- [ ] 1.1 `lib/runner.mjs` 增加一个纯函数 `openingPrefix(docPath, { rendered })`：返回路径行 + 三条约定 + 分隔线；`rendered` 里已含路径时省略路径两行。验收：`node --test test/template.test.mjs`，新增「含路径」「不含路径」「空路径报错」三条
- [ ] 1.2 开场句改为 `openingPrefix(...) + renderTemplate(config.open, vars)`；路径取自 `docPath` 而非模板。验收：`node --test test/open-round.test.mjs`，断言发给会话的第一条消息以前缀开头、且路径等于文档绝对路径
- [ ] 1.3 收尾句不加前缀：`sendClosing` 仍只发 `renderTemplate(config.close, vars)`。验收：`node --test test/open-round.test.mjs` 新增一条收尾句断言

## 2. 面板预览

- [ ] 2.1 `lib/client.js` 在「新对话设置」的开场句输入框上方渲染只读提示，取当前计划路径；没有计划时不渲染。验收：`node --test test/panel-settings.test.mjs` 新增「有计划显示提示路径」「没有计划不渲染」两条
- [ ] 2.2 提示文案与实际前缀保持一致：两处引用同一个常量或同一段文本说明。验收：`node --test test/panel-settings.test.mjs` 断言提示里出现路径

## 3. 文档与回归

- [ ] 3.1 `README.md` 的「新对话设置」一节改写：开场句只写工作要求，路径与本轮约定由插件加；`docs/format-rules.md` 增一句指向该行为。验收：读两处，确认与实现一致
- [ ] 3.2 全量离线回归与规范校验：`node --test test/*.test.mjs` 全过；`openspec validate round-loop-open-prefix --strict` 通过
- [ ] 3.3 真机：在面板里把开场句改成一句不含路径的话，开一轮，确认会话第一条消息以「请阅读这份任务文档」开头且路径正确；再换一份计划重复一次，确认路径跟着换。验证：截图或录屏
