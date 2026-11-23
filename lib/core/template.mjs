// 两句模板：开场句与收尾句。
//
// 认四个变量：{{doc}}、{{round}}、{{granularity}}、{{prev}}。
// 不认识的变量原样留着 —— 宁可让 agent 看到 {{foo}} 也不要把模板渲染成空字符串。

export const TEMPLATE_VARS = Object.freeze(['doc', 'round', 'granularity', 'prev']);

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

export function renderTemplate(template, vars = {}) {
  if (typeof template !== 'string') return '';
  return template.replace(PLACEHOLDER, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(vars, name)) return match;
    const value = vars[name];
    if (value === undefined || value === null) return match;
    return String(value);
  });
}

/** 模板缺失或为空时返回原因码，能用时返回 null。 */
export function templateProblem(open, close) {
  const hasOpen = typeof open === 'string' && open.trim() !== '';
  const hasClose = typeof close === 'string' && close.trim() !== '';
  if (!hasOpen) return 'no-template';
  if (!hasClose) return 'no-close-template';
  return null;
}

/**
 * 开场句的默认值只是面板上的示例，`start` 不会替你填。
 * 每个新 Agent 自己重读最新文档、自己选这一轮做什么：插件不维护指路指针。
 */
export const TEMPLATE_HINTS = Object.freeze({
  open:
    '继续推进 {{doc}} 的第 {{round}} 轮。先读文档顶部的状态块、## 目标、活跃的 ## 清单和最近的 ## 轮次记录；' +
    '需要避免重复或确认背景时再查 ## 已归档。按颗粒度「{{granularity}}」自己选一块做，做完把 ## 清单 里完成的项改成 - [x]，' +
    '把 state 写成 worked（round 不动），然后停下来。',
  close:
    '把这一轮的结果写回 {{doc}}：在 ## 轮次记录 追加一条（第几轮、做了什么、验证了什么、留了什么），state 保持 closing，' +
    '不要改别的。已完成项不用自己挪走，插件会在收尾时统一处理。',
});
