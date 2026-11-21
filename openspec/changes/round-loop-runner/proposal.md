# Proposal

## Why

文档现在会自己说「我在第几步」了，但没有人按这句话动起来——那个「人」还是人自己。上一份 change 只解决了「状态可见、可校验」，没解决「谁去开这个对话、谁去发第二句」。

真正的失败模式也都在执行侧，不在判定侧：上一轮还在跑就开了下一轮；第二句发得太早，发到一个还什么都没做的文档上；卡住了没人知道。这些只有 runner 能挡住。

## What Changes

- **ticker，不是 runner**：插件不存轮次状态，每 1 到 2 秒读一次文档的 `state`，按六个状态各自决定动作。重启从文档接着跑，不需要 `pipeline.json` 那种图文件，也不需要常驻内存的执行队列。
- **一轮的执行**：`ready` → 在工作区建顶层对话（预设 / 模型 / 权限可选）→ 发开场句 → 等文档变成 `worked` → 核对清单 → 写 `closing` → 发收尾句 → 等回写完成 → 判 `done`，否则写回 `ready` 并把 `round` 加一。
- **信号在文档，回合结束只用来确认安静**：完成与否只看文档状态与清单变化，不看模型说了什么；`turn/end` 只用来确认「它不再说话了」，避免在模型还在派子代理的时候抢发第二句。
- **假完成**：状态写成 `worked` 但清单哈希没变，不发第二句，直接 `blocked` 并记一条。执行方只有两个写权限，`done` 由插件复核清单与终验命令之后才成立。
- **可选终验命令**：清单清空后跑一条命令，退出码 0 才判 `done`；非 0 停在 `blocked`，不静默进下一轮。
- **停止条件四层**：人点停；轮数上限；连续 2 轮空转；终验命令非 0。前两条由 runner 判，后两条来自文档判定层。
- **DSH 工具 `round_loop`**：六个 action（`start` / `status` / `stop` / `resume` / `tell` / `peek`），描述控制在一屏以内——不学 `openspec_pipeline` 那个 17 个 action、两千多字的写法。
- **面板**：两句模板、颗粒度（自然语言单行，原样拼进开场句）、轮次列表、停按钮、坏状态提示。
- **并发保护**：状态块带 `owner`；每次写状态都带旧值做比较交换，对不上就不动，宁可不写。

## Capabilities

### New Capabilities

- `round-runner`: ticker 与六态转移、会话生命周期（建会话 / 投话 / 等安静 / 收尾）、假完成、终验命令、停止条件、owner 与比较交换
- `round-tool`: `round_loop` 工具的 action 面、参数、返回文本、拒绝条件
- `round-panel`: 面板能改什么、能看什么、停按钮与坏状态提示

### Modified Capabilities

（无。本仓库此前没有已归档的主规格。）

## Impact

- 新增：`lib/index.js`（Host 半身）、`lib/client.js`（Web 半身）、`cordis.patch.yml`、`locale/`、`icon.svg`，以及 `package.json` 的 `dsh` 段与 `exports`
- 依赖：`round-loop-doc-and-cli` 产出的 `lib/core/`；DSH 宿主服务 `tools`、`webServer`、`sessionController`
- 参考 `../dsh-openspec-pipeline` 已经跑通的骨架：建顶层会话、投一句话、轮询 `turn/end`、挂「等你」、推送面板。不另起一套。
- 硬约束沿用：两个半身的 `apply()` 都不许抛异常；`inject` 只声明必然存在的服务；注册动作单独兜底
