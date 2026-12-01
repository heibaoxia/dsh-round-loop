# 五分钟看看「等」长什么样

这份走查不读源码、不讲设计：造一份最小计划，让一轮去等一个标记文件，亲眼看面板从「还在等」走到「已满足」，再依次看收尾句、跳过等待和「条件坏了」。

全程大约 5–10 分钟，时间主要花在等每一轮的新会话跑完（取决于模型）。它只用一个**随便建的临时工作区**，做完把目录删掉就行。

> 两个示例探针（`docs/examples/wait-demo.mjs`、`docs/examples/wait-changes.mjs`）是给你照抄的，**不是插件运行时的一部分**：插件不读 `docs/`，`package.json` 的 `files` 里也没有它。复制到你自己的项目里（例如 `tools/`）再改。
>
> 下面的命令按 PowerShell 写（这个仓库的 README 也是）；bash 里把 `Copy-Item` / `New-Item` 换成 `cp` / `mkdir -p`，其余相同。

## 先记住：三档退出码

| 退出码 | 意思 | 插件随后做什么 |
|---:|---|---|
| `0` | 条件已满足 | 走完静默窗（默认 60 秒）再发收尾句 |
| `1` | 还没满足 | 继续等：不进 `closing`、不发收尾句、文档一个字节都不改 |
| 其他（`2`、`127`…） | 条件本身坏了 | 写 `blocked(wait-broken)`，面板上带退出码与最后几行输出 |

只有两档是不够的：命令名拼错如果也退 `1`，插件会安静地等到 `waitTimeoutMinutes`（默认 720 分钟）；`2` 让它在第一拍就停下来给你看。

执行方要等外部事件，就在本轮状态块里多写一行（没写就是不等的，行为与以前一样）：

```text
wait: node tools/wait-demo.mjs
```

插件执行这条命令时会多给两个环境变量：

- `ROUND_STARTED_MS`：本轮开始的毫秒时间戳（状态块里取不到时是空串）；
- `ROUND_DOC`：任务文档的绝对路径。

**早于本轮开始的标记不算这一轮的完成。** 这一条是整份走查的主线：没有它，上一次留下的标记 / 归档会让条件在第一拍就成立。

## 准备：一个临时工作区

```powershell
# 1. 一个临时工作区。演示完整个删掉，不碰你真正的项目。
$repo = 'F:\project\dsh\plugins\dsh-round-loop'    # 改成你放这个仓库的地方
$demo = Join-Path $env:TEMP 'round-loop-wait-demo'
Remove-Item $demo -Recurse -Force -ErrorAction Ignore
New-Item -ItemType Directory -Force $demo | Out-Null
Set-Location $demo

# 2. 把两个示例探针抄进 tools/（插件也是在「工作区根目录」下跑它们）
New-Item -ItemType Directory -Force tools | Out-Null
Copy-Item (Join-Path $repo 'docs\examples\wait-demo.mjs') tools\
Copy-Item (Join-Path $repo 'docs\examples\wait-changes.mjs') tools\
```

然后在这个目录（`$demo`）里开一个对话，右边栏打开「轮次循环」（会话标题栏右角的展开按钮 → 指南 → 「轮次循环」）。面板看的是**当前对话所在的工作区**，所以它盯的就是 `$demo` 里的那份计划。下面的 `node ...` 命令都在这个目录下跑。

> 第一次打开时面板是空状态：「还没有 `round-loop/plan.md`」。正常，第一步就会给它一份。

## 第 1 步：造一份最小计划

把下面这段原样存成 `demo-plan.md`：

```powershell
@'
<!-- round-loop
format: 2
state: blocked
round: 0
reason: 演示计划，先填两句模板再点恢复
wait: node tools/wait-demo.mjs
-->

## 目标

- 演示外部等待：本轮在 `demo-log.md` 追加一行，把清单那一项勾上（`- [ ]` → `- [x]`），再把状态块里的 `state: running` 改成 `state: worked`；`wait:` 那一行原样留着。

## 清单

- [ ] 在 `demo-log.md` 里追加一行，然后勾上本项

## 已归档

## 轮次记录
'@ | Set-Content -Encoding utf8 demo-plan.md

node "$repo\bin\round-loop.mjs" check demo-plan.md
```

然后在面板里：**选择文档** → 粘贴 `demo-plan.md` 的绝对路径 → **检验** → **加载这份文档**。

**你应该看到什么**：

- 命令输出 `check: 通过（state=blocked round=0 活跃清单 0/1 已勾，剩 1；归档 0 项）`，退出码 0。
- 面板进入「已加载」这一态（不是空状态，也不是「读不了」）：第 0 轮、状态「停住了」，卡住原因就是那句「演示计划，先填两句模板再点恢复」，主按钮是「恢复」。
- **还没有等待块**。状态块里虽然有 `wait:`，但它只在 `worked` 之后才生效——`blocked` / `running` 期间插件一条命令都不跑。

## 第 2 步：把 wait 写进状态块（先手动跑一遍）

真实使用里，`wait:` 那一行是**执行方**在收尾前自己写的；上面这份计划为了少跑一轮，先替它写好了。你可以在状态块里看到它：

```text
wait: node tools/wait-demo.mjs
```

在让插件跑它之前，先手动跑一遍——面板上那三态就是这条命令的退出码：

```powershell
# 标记不存在：退 1，插件会继续等
node tools/wait-demo.mjs

# 创建标记：退 0，条件满足
New-Item .wait-demo -ItemType File -Force | Out-Null
node tools/wait-demo.mjs

# 假装这一轮是 5 分钟前开始的：一小时前的旧标记不算这一轮，又回到 1
$env:ROUND_STARTED_MS = [string]([DateTimeOffset]::UtcNow.AddMinutes(-5).ToUnixTimeMilliseconds())
(Get-Item .wait-demo).LastWriteTime = (Get-Date).AddHours(-1)
node tools/wait-demo.mjs

# 碰一下这个标记（mtime 变成现在），同一个 ROUND_STARTED_MS 下就满足了
(Get-Item .wait-demo).LastWriteTime = Get-Date
node tools/wait-demo.mjs

# 参数写错：退 2。这不是「还没好」，是「条件本身坏了」
node tools/wait-demo.mjs --marker

# 清理：把标记和临时环境变量都去掉，第 3 步要用「标记不存在」的状态
Remove-Item .wait-demo
Remove-Item Env:\ROUND_STARTED_MS -ErrorAction Ignore
```

**你应该看到什么**：

- 五次运行依次 exit `1` → `0` → `1` → `0` → `2`；每次 stdout 一行「还在等」或「已满足」，参数错时 stderr 一行「--marker 后面要给一个路径」加用法。
- 第 3 次和第 4 次唯一的变化是标记的 mtime：同一个 `ROUND_STARTED_MS`，旧标记不算、新标记算。
- 没有标记时脚本只读不写：跑多少次都不会创建任何文件。

## 第 3 步：开一轮，看「还在等」

先在面板上点「新对话设置」，把两句话填进去并**保存**（不填的话插件会停在「没有开场句模板」）：

```text
开场句：做这一轮的最小一块工作，做完按本轮约定把状态写成 worked。
收尾句：把这一轮的结果写回文档。
```

然后点「恢复」，插件下一拍（1.5 秒）就会开第 1 轮：新建一个对话，把开场句发过去。那个对话是新开出来的，任务文档的绝对路径与「本轮约定」由插件自动加在人话前面。

等那个对话把这一轮做完——它会读计划、往 `demo-log.md` 写一行、把清单那一项勾上、再把状态块写成 `state: worked`。

**你应该看到什么**：

- 点「恢复」后，面板上出现「第 1 轮」与「跑着」，主按钮变「停」，**还没有等待块**。
- 新会话里能看到插件的开场句；它做完之后，状态块里 `state` 从 `running` 变成 `worked`。
- 状态变 `worked`（面板：「活干完了，等收尾」）之后，多出一块「等待外部条件」：命令 `node tools/wait-demo.mjs`、已等「刚开始等（不到 1 分钟）」、上次检查「退出码 1」、三态是「**还在等**」。
- 这时**收尾句还没发**：那一轮的会话里没有新消息。标记文件不存在，条件就是没满足。

> 如果过了几拍也没有等待块：多半是执行方把 `wait:` 那一行改掉了（真实使用里它得自己写回来）。把那一行补进状态块，下一拍就会出现。

## 第 4 步：造标记，看「已满足」与收尾句

```powershell
New-Item .wait-demo -ItemType File -Force | Out-Null
```

**你应该看到什么**：

- 最多 30 秒（`waitEverySeconds` 的默认值）后，等待块的「上次检查」变成「退出码 0」，三态变「**已满足**」。
- 这一轮安静够 60 秒（`settleSeconds`）后，状态变「收尾中」，收尾句这时才发到那一轮的会话；等待块还挂在「已满足」。
- 收尾事务跑完：已勾项移进 `## 已归档`、`## 轮次记录` 多一行、状态变「做完了」，面板写「这一份做完了，不再开对话。」；等待块消失——`wait` 已经随收尾清掉了。
- 如果这一轮在你造标记之前就已经安静超过 60 秒，「已满足」和「收尾中」可能挨得很近（同一拍）：等待块在收尾期间仍然显示「已满足」，一直到收尾事务结束才消失。

## 第 5 步：跳过等待，再故意把命令写错

### 5a 跳过等待：不等了，也能收尾

重新加载同一份源计划（源文件一直没动，还是 `blocked`）：面板 **选择文档** → `demo-plan.md` → **检验** → **加载这份文档**，再点「恢复」。

**别删 `.wait-demo`**：它还在上一次的位置，mtime 早于这一轮开始，所以新的一轮照样是「还在等」——这就是 `ROUND_STARTED_MS` 在面板上的样子。

等状态变成 `worked`、等待块出现后，点等待块里的「跳过等待」。

**你应该看到什么**：

- 点完，等待块立刻消失，面板提示「已跳过等待（node tools/wait-demo.mjs）：状态还是 worked，安静 60 秒后照常发收尾句。」
- `## 轮次记录` 多一行「第 1 轮 人跳过等待：node tools/wait-demo.mjs」；状态仍是 `worked`，标记文件始终没有重新创建。
- 安静窗过后，收尾句照常发到那一轮的会话，这一轮照常收尾到「做完了」。

### 5b 故意写坏命令：条件坏了，不是「还在等」

再造一份计划，只把 `wait:` 那一行改坏（`--marker` 后面没给路径，我们的示例会退 2）：

```powershell
(Get-Content demo-plan.md -Raw).Replace(
  'wait: node tools/wait-demo.mjs',
  'wait: node tools/wait-demo.mjs --marker'
) | Set-Content -Encoding utf8 demo-broken.md
```

面板：**选择文档** → `demo-broken.md` → **检验** → **加载这份文档** → **恢复**。等执行方把状态写成 `worked`。

**你应该看到什么**：

- 第一拍探针就退 2：等待块三态是「**条件坏了**」，「上次检查」写「退出码 2」，下面列出「最后几行输出：--marker 后面要给一个路径。 / 用法：…」。
- 状态变「停住了」，文档里 `reason: wait-broken`，`## 轮次记录` 多一行「卡住（外部等待条件坏了）…」；收尾句不会发。
- 主按钮变「恢复」：把命令改对再恢复，或者加载一份好的计划重新来。

## 在 OpenSpec 项目里等归档：`wait-changes.mjs`

真实用法通常是「等几个 change 归档」，这就是 `docs/examples/wait-changes.mjs`：

```text
wait: node tools/wait-changes.mjs change-a change-b
```

判据：每个 change 都要在 `openspec/changes/archive/` 下有一个目录，**名字等于它，或以 `-<change>` 结尾**（归档会加日期前缀，例如 `2026-11-27-change-a`），并且那个目录的 mtime 不早于本轮开始。全部满足退 0，有一个没满足退 1，没给参数或读不到归档目录退 2。

在刚才的演示工作区里也能跑：

```powershell
# 造一个「已经归档」的 change
New-Item -ItemType Directory -Force openspec\changes\archive\2026-11-27-demo-change | Out-Null
node tools/wait-changes.mjs demo-change

# 把它拨到一小时前，再假装本轮是 5 分钟前开始的：早于本轮的归档不算，退 1
(Get-Item openspec\changes\archive\2026-11-27-demo-change).LastWriteTime = (Get-Date).AddHours(-1)
$env:ROUND_STARTED_MS = [string]([DateTimeOffset]::UtcNow.AddMinutes(-5).ToUnixTimeMilliseconds())
node tools/wait-changes.mjs demo-change

# 把 demo-change 拨回现在，好让它满足；再带一个没归档的：退 1，并说清在等谁
(Get-Item openspec\changes\archive\2026-11-27-demo-change).LastWriteTime = Get-Date
node tools/wait-changes.mjs demo-change not-archived-yet

Remove-Item Env:\ROUND_STARTED_MS -ErrorAction Ignore
```

**你应该看到什么**：

- 第一次 exit 0（没设 `ROUND_STARTED_MS` 等于 0，任何已有归档都算）；第二次 exit 1（早于本轮开始的归档不算）；第三次 exit 1，stdout 写「还在等：not-archived-yet」。
- 参数错（例如 `--help`）exit 2：它只收 change 名字，不收选项。

> 一个要知道的地方：`openspec archive` 主要是把 change 目录**改名**搬进 `archive/`，改名通常不会刷新目录的 mtime。所以如果某个 change 归档前长时间没被动过，它的归档目录 mtime 可能还停在老时间，这条命令会一直判「还在等」。示例照 round-runner 的规格只看 mtime；真遇到这种情况，换一个「归档那一刻自己的信号」（例如归档后写一个标记文件，或改用目录的 ctime）。

完整的「每轮自己提案 → 排图 → 开跑 → 等归档」模板见 [`openspec-pipeline-loop.md`](openspec-pipeline-loop.md)。

## 跑不通时先看这几条

| 看到的 | 多半是 |
|---|---|
| `running` / `worked` 但**没有等待块** | 状态块里没有 `wait`（执行方没写，或被改掉了）；`running` 期间本来就不跑命令 |
| 一直「还在等」 | 命令退 1 是正常的；看「上次检查」的退出码与时间，别只看等待块在不在 |
| 「已满足」一闪而过 | 正常：安静够 60 秒就进收尾，等待块到收尾事务结束才消失 |
| 停在「没有开场句模板」/「没有收尾句模板」 | 第 3 步的「新对话设置」没保存；存完再点一次「恢复」 |
| 停住了、`reason: wait-broken` | 条件坏了：面板带退出码与最后几行输出；改对命令再恢复，或点「跳过等待」先收尾 |
| 停住了、`reason: wait-timeout` | 等太久了（默认 720 分钟）；确认那边是不是卡住，再恢复或跳过 |
| 面板「读不了」/ `check-failed` | 文档被改坏了：`node <仓库>\bin\round-loop.mjs check demo-plan.md` 逐条看 |

想改探一次的频率、单次超时或等待上限：面板「新对话设置 → 更多」里只有「等待超时（分钟）」；`waitEverySeconds`（默认 30 秒）与 `waitCommandTimeoutMs`（默认 60 秒）在配置文件里，不在界面上。

## 收尾

演示目录整个删掉就行：

```powershell
Set-Location $env:TEMP
Remove-Item $demo -Recurse -Force
```

那份演示计划的配置还留在 `~/.dsh/round-loop/` 里（按绝对路径哈希命名），删了目录它就再也读不到文档，插件只会在面板上记一条「读不到」，不会写任何文件。想彻底干净就把它删掉：文件名是计划绝对路径的 sha256 前 16 位加 `.json`。
