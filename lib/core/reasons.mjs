// blocked 的原因码与中文说法。
//
// 文档里只存码（`reason: gate-failed`）：码是稳定的、能被测试断言的；
// 中文说法只活在面板与工具回话里，改措辞不用改文档。

export const REASONS = Object.freeze({
  'human-stop': '人叫停',
  'human-force-stop': '人强制停止',
  'false-done': '假完成：这一轮没有可追踪的进展',
  'progress-regression': '进度回退：条目被删或被替换',
  'gate-failed': '终验没过',
  'round-timeout': '单轮超时',
  'max-rounds': '到轮数上限',
  'idle-rounds': '连续 2 轮空转',
  'write-fail': '写不进文档',
  'create-failed': '会话建不出来',
  'prompt-failed': '开场句没发出去',
  'closing-failed': '收尾句没发出去',
  'no-template': '没有开场句模板',
  'no-close-template': '没有收尾句模板',
  'not-adopted': '还没有状态块',
  'check-failed': '文档 check 没过',
  'no-session': '会话找不到了',
  'wait-broken': '外部等待条件坏了',
  'wait-timeout': '等外部事件超时',
});

export function reasonText(code) {
  if (!code) return '';
  return REASONS[code] ?? String(code);
}

/** 面板上「人能做的下一步」。 */
export function nextStepFor(reason) {
  switch (reason) {
    case 'human-stop':
      return '想接着跑就点「重跑这一轮」。';
    case 'human-force-stop':
      return '这一轮被放弃了：没归档、没加轮号。想接着跑就点「重跑这一轮」，会用新会话重跑这一轮。';
    case 'false-done':
      return '看一眼那一轮的会话，确认它到底做了什么；真的做了活就把对应条目勾上，再点「重跑这一轮」。';
    case 'progress-regression':
      return '清单里有条目被删或被改写了。把原来的条目补回去（确实要删就用 --allow-remove），再点「重跑这一轮」。';
    case 'gate-failed':
      return '看一眼终验命令的最后几行输出；修好之后点「重跑这一轮」。';
    case 'round-timeout':
      return '看一眼会话是不是卡住了；要接着跑就点「重跑这一轮」。';
    case 'max-rounds':
      return '清单还有活，但这轮已经到上限。改大轮数上限，或手工把状态改回 ready。';
    case 'idle-rounds':
      return '连着两轮清单没前进。先看会话，别直接重跑。';
    case 'write-fail':
      return '检查文档是不是只读、或者被别的程序占着。';
    case 'check-failed':
      return '按 `round-loop check` 报的行修好文档（缺哪节补哪节），再点「重跑这一轮」。';
    case 'wait-broken':
      return '看一眼面板上的退出码与最后几行输出；wait 那条命令本身写错了（它只在 0 / 1 时不算坏）。把命令改对，或点「跳过等待」先收尾。';
    case 'wait-timeout':
      return '外部事件一直没停下来。确认那边是不是卡住了；要接着跑就点「重跑这一轮」，不想再等就点「跳过等待」。';
    default:
      return '看一眼会话，再点「重跑这一轮」。';
  }
}
