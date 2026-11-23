# Spec Delta

## Purpose

让对话里的 Agent 用一句话把一份任务文档挂上循环，也能中途看进度、叫停、改一句——人不用记命令，Agent 不用猜状态。

## ADDED Requirements

### Requirement: 六个动作，不多不少

工具 MUST 只提供六个动作：`start`、`status`、`stop`、`resume`、`tell`、`peek`。工具描述 MUST 能在一屏以内读完，MUST NOT 把内部实现细节（CAS、ticker 周期、轮询方式）写进描述。

#### Scenario: 模型挑动作

- **WHEN** 用户说「这份文档按我的两句模板跑起来」
- **THEN** 模型调用 `start`，参数里带文档路径，不需要它自己判断状态

#### Scenario: 调用不认识的动作

- **WHEN** 传入 `action: "run"`
- **THEN** 返回一条说明可用动作的中文错误文本，MUST NOT 抛异常

### Requirement: start 的前置校验

`start` MUST 在做任何事之前逐条校验：文档存在且 adopt 过、`check` 退出码为 0、开场句与收尾句模板都不为空、这份文档没有被别的 owner 正在跑。任一条不成立时 MUST 拒绝，并在返回文本里写明差的是哪一条。

#### Scenario: 文档没格式化过

- **WHEN** 对一份没有状态块的 Markdown 调 `start`
- **THEN** 返回「这份文档还没有状态块，先跑 round-loop adopt」，文档一个字节不变

#### Scenario: 已经在跑

- **WHEN** 文档状态是 `running` 时再调一次 `start`
- **THEN** 返回当前轮号与状态，MUST NOT 再建一个会话

### Requirement: start 之后不用再点第二次

`start` 成功时 MUST 只负责把文档推到第一轮（写 `ready` 或直接进 `running`），之后的每一轮由 ticker 自动接，MUST NOT 要求人再调一次工具。

#### Scenario: 第二轮自动开

- **WHEN** 第一轮收尾完成、状态回到 `ready`
- **THEN** 下一轮由 ticker 自己开，用户这一侧不会再看到一次工具调用

### Requirement: stop 只停不加锁

`stop` MUST 把状态写成 `blocked`、原因 `human-stop`，并 MUST NOT 删除会话、MUST NOT 清理轮次记录。已经在跑的那一轮 MUST 被允许自然结束（可选 `cancel: true` 取消它）。

#### Scenario: 半路收手

- **WHEN** 第二轮跑着的时候人叫停
- **THEN** 状态 `blocked`，会话还在，文档里的轮次记录完整保留

### Requirement: resume 只从 blocked 恢复

`resume` MUST 只在状态为 `blocked` 时生效，MUST 清掉 `reason` 并写回 `ready`；状态不是 `blocked` 时 MUST 拒绝并说明当前状态。

#### Scenario: 对 running 调 resume

- **WHEN** 文档状态是 `running`
- **THEN** 返回「现在就在跑，不用恢复」，状态不变

### Requirement: tell 与 peek 只碰当前轮

`tell` MUST 只把消息送到文档里记着的那个 `session`；`session` 为空或会话已不存在时 MUST 返回一句说明，MUST NOT 新开一个会话顶替。`peek` MUST 只读，MUST NOT 发任何消息。

#### Scenario: tell 时这一轮已经结束

- **WHEN** 文档状态是 `ready`、`session` 已被清空
- **THEN** `tell` 返回「这一轮已经结束了，等下一轮开了再说话」

### Requirement: 返回的是给人看的文本

每个动作 MUST 返回一段中文文本，说清「发生了什么、现在第几轮、状态是什么、下一步等谁」。MUST NOT 返回未格式化的 JSON 或堆砌内部字段。

#### Scenario: status 的回答

- **WHEN** 调用 `status`
- **THEN** 返回类似「第 7 轮，待归档：活干完了、第二句还没发；清单 9/12；这一轮已经跑了 41 分钟」的一段话

### Requirement: 工具不许把 Host 弄挂

工具的每一次调用 MUST NOT 抛出未捕获异常；所有失败 MUST 转成一条说明性的返回文本。注册动作 MUST 单独兜底，注册失败只让工具消失，MUST NOT 拦住 Host 启动。

#### Scenario: 文档路径写错

- **WHEN** 传了一个不存在的路径
- **THEN** 返回「这个路径下没有文件：…」，Host 不受影响
