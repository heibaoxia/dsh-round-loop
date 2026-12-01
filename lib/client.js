// Web 半身：右侧边栏里的「轮次循环」页签。
//
// 一个工作区只盯一份计划：<工作区>/round-loop/plan.md（路径由 Host 侧的 plan-store 定）。
// 面板是监控窗口，不是清单：
//   ① 第一行钉住：标题 + 工作区名 + 「选择文档」；不随滚轮移动，永远一行。
//   ② 下面只放这一份计划的状态区：轮号、状态、清单进度、卡住原因、当前轮对照、主按钮。
//   ③ 低频操作离开常驻布局：选择文档 / 新对话设置各是一个弹窗。
//
// 工作区只跟随左边当前对话，只显示不切换。面板不记「选了谁」：
// 旧版按会话存的 selection 读一次就清掉；渲染只用 Host 每 2 秒推来的这一份快照。
//
// 两段式注册（宿主事实，见 design 的 Context）：
//   ① 页签类型进 ctx.sidebarRightTabs：{ id, kind, title, guide }；
//   ② body 进槽 sidebar.right.pane.tab，key 是类型 id；inject(sessionId, actions) 把会话送进组件。
//
// 组件状态顺序（测试按索引喂假 useState，改这里要同步 test/panel-*.test.mjs）：
//   1 snapshot   2 busy        3 error           4 message        5 revision
//   6 dialog     7 pickPath    8 pickCheck       9 pickCopy      10 settingsView
//   11 settingsError 12 draftEdit 13 sessionEdit 14 confirmDiscard 15 templateId 16 templateName
//   17 scheduleEdit 18 forceStop 19 rerun
//
// 启动纪律：客户端半身只要有一个异常逃出 apply，DSH 的 web boot 就判整页失败。
// 所以每一条注册都单独兜住，失败只记日志 + 上报 Host，绝不向外抛。

const BASE = '/round-loop/api';
const BUILD = '0.3.0';
const TAB_ID = 'dsh-round-loop';
const TAB_KIND = 'round-loop';

// 旧版按会话存的两把键：读一次就清掉，之后谁也不再写。
const LEGACY_KEYS = ['dsh-round-loop:doc'];
const LEGACY_PREFIX = 'dsh.round-loop.panel.v1.';

const STATE_TEXT = {
  ready: '排队等开跑',
  running: '跑着',
  worked: '活干完了，等收尾',
  closing: '收尾中',
  done: '做完了',
  blocked: '停住了',
};

// 外部等待的三态（设计 D9）：还在等 / 已满足 / 条件坏了。
const WAIT_TEXT = {
  waiting: '还在等',
  satisfied: '已满足',
  broken: '条件坏了',
};

// 等待块只在这一轮还在等（worked / closing）或「因为没有等到而停住」时出现；
// running 期间状态块里就算有 wait 也不执行，别的理由停住时也不显示（那会显示成「还在等」）。
const WAIT_STOP_REASONS = ['wait-broken', 'wait-timeout'];

const SESSION_FROM_TEXT = {
  plan: '这份计划保存的',
  template: '来自模板',
  default: '默认模板',
  none: '跟随宿主默认',
};

// 一个状态只有一个主按钮：ready 只能开始，跑着只能停，blocked 只能恢复，done 什么都不给。
const MAIN_ACTION = {
  ready: { action: 'start', label: '开始' },
  running: { action: 'stop', label: '停' },
  worked: { action: 'stop', label: '停' },
  closing: { action: 'stop', label: '停' },
  blocked: { action: 'resume', label: '恢复' },
};

// 「停」= 排「本轮结束后停」（设计 D7）：按钮下面这一行把「停的是什么」说清，排上之后换一句。
const STOP_HINT = '这一轮照常收完，然后停住，不打断当前这一轮';
const STOP_HINT_SCHEDULED = '已排：这一轮收完就停，不再开下一轮';

// 「强制停」= 放弃这一轮（设计 D4）：次要入口，点开先要一次确认。
// 确认里说清三件事：不等收尾、已勾项不归档、会话不会被停掉。
const FORCE_STOP_TEXT = '这一轮不等收尾，已勾项不会归档，会话不会被停掉';

// 「重跑这一轮」= 放弃这一轮再重开（设计 D1/D5）：只在 running + 未对齐时出现，点开先要一次确认。
// 确认里说清四件事：放弃这一轮、不归档不占轮号、旧会话不动、用新会话重跑第 N 轮。
const RERUN_TEXT = '这一轮会被放弃：已勾项不归档、不占轮号；旧会话不会被取消；清单与正文不动';

// 格式化会重写状态块：这几态下先停再洗。
const BUSY_STATES = ['running', 'worked', 'closing'];

// 没有工作区根就不猜落点：格式化与加载都先禁用（Host 的 load-plan 也用这句话拒绝）。
const NO_ROOT_TEXT = '还没有解析出工作区：先在左边打开一个对话。';

// 清单块：已完成默认只画最近 5 条，其余折进 <details>；待做一条不省。
const CHECKLIST_VISIBLE = 5;
const CHECKLIST_EMPTY_TEXT = '活跃清单是空的：这一轮的条目都在 ## 已归档 里。';
// 落定动效只挂在不变化的 className 上：DOM 复用，快照不变时不会重播；减少动态效果时整块关掉。
const CHECKLIST_CSS = [
  '@keyframes rl-settle {',
  '  from { transform: scale(0.92); opacity: 0.25; }',
  '  to { transform: none; opacity: 1; }',
  '}',
  '.rl-done { animation: rl-settle .9s ease-out; }',
  '.rl-todo { animation: none; }',
  '@media (prefers-reduced-motion: reduce) {',
  '  .rl-done { animation: none; }',
  '}',
].join('\n');

// 开场句前面由插件自动加的那段（口径与 Host 侧 lib/runner.mjs 的 openingPrefix 一致）：
// 这份任务文档的绝对路径 + 「本轮约定」三条 + 分隔线。只加开场句，收尾句不加。
// 面板上只需要「让人知道前面会多出什么」，所以是一行只读文字，不是可编辑的模板。
const OPEN_PREFIX_HINT =
  '插件会自动在这句前面加上：这份任务文档的绝对路径与「本轮约定」（wait 三档退出码：0 已满足 / 1 继续等 / ' +
  '其他或超时算条件坏了；不写 wait 就是不等；结束回合后不要轮询外部状态），再加一条分隔线。你只写这一轮的工作要求。';

function reportClientError(stage, error) {
  let text;
  try {
    text = '[client] ' + stage + ': ' + String((error && (error.stack || error.message)) || error);
    text = text.slice(0, 2000);
  } catch {
    text = '[client] ' + stage + ': 无法读取错误内容';
  }
  try {
    if (typeof console !== 'undefined' && console.warn) console.warn('[round-loop]', text);
  } catch {}
  try {
    if (typeof fetch === 'function') {
      fetch(BASE + '/client-log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        keepalive: true,
      }).catch(() => {});
    }
  } catch {}
}

/** 面板拿不到数据时只显示这一行。 */
function describeError(error) {
  const message = String((error && (error.message || error)) || '');
  return '拿不到轮次状态：' + (message || '没有回应');
}

// ---------- 旧选择清理（不是记忆功能） ----------
//
// 旧面板把「选了哪个工作区、哪份文档」按会话存在 localStorage 里。
// 这一版不再有选择：键读一次就删掉，渲染路径里没有任何读取它的地方。

function storage() {
  try {
    if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
  } catch {}
  return null;
}

/**
 * 清掉旧版留下的选择键（含旧单键与所有按会话的键）。
 * @returns {number} 删掉几个键。
 */
function clearLegacySelection() {
  const store = storage();
  if (!store) return 0;
  const keys = [];
  try {
    const total = Number(store.length) || 0;
    for (let index = 0; index < total; index += 1) {
      const key = typeof store.key === 'function' ? String(store.key(index) || '') : '';
      if (!key) continue;
      if (LEGACY_KEYS.includes(key) || key.startsWith(LEGACY_PREFIX)) keys.push(key);
    }
  } catch {}
  for (const key of LEGACY_KEYS) {
    try {
      if (store.getItem(key) !== null) keys.push(key);
    } catch {}
  }
  let removed = 0;
  for (const key of new Set(keys)) {
    try {
      store.removeItem(key);
      removed += 1;
    } catch {}
  }
  return removed;
}

// ---------- 纯函数：面板逻辑里能单测的那几块 ----------
//
// 这些函数不碰 React、不碰 fetch：路径比较、设置载荷、状态到主按钮的映射都在这里。

function normalizePathText(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').replace(/\/+$/, '');
}

/** 两个路径是不是同一个（浏览器不知道宿主是什么系统，按大小写不敏感比较）。 */
function samePath(left, right) {
  const a = normalizePathText(left).toLowerCase();
  const b = normalizePathText(right).toLowerCase();
  return Boolean(a) && a === b;
}

/** 计划这一轮的四项会话设置（纯字符串，空串表示跟随宿主默认）。 */
function sessionOf(config) {
  return {
    preset: String(config?.preset ?? ''),
    provider: String(config?.provider ?? ''),
    model: String(config?.model ?? ''),
    effort: String(config?.effort ?? ''),
  };
}

/** 计划配置里跟「任务指令」有关的五项；start 只带这些，不顺手改会话设置。 */
function planConfigOf(config) {
  return {
    open: String(config?.open ?? ''),
    close: String(config?.close ?? ''),
    granularity: String(config?.granularity ?? ''),
    gate: String(config?.gate ?? ''),
    maxRounds: Number(config?.maxRounds) || 20,
    // 等待外部条件最多等多久（分钟）：放在「更多」里，默认 720。
    waitTimeoutMinutes: Number(config?.waitTimeoutMinutes) || 720,
  };
}

/** 宿主给的思考强度名单：只留带 id 的。 */
function effortsOf(modelInfo) {
  const rows = Array.isArray(modelInfo?.efforts) ? modelInfo.efforts : [];
  return rows.filter((row) => row && row.id).map((row) => ({ id: String(row.id), name: String(row.name || row.id) }));
}

/** 面板里「一行一项」的清单输入 → adopt 认识的 items（[x] 算已勾）。 */
function parseItems(text) {
  return String(text ?? '')
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const checked = line.match(/^[-*]\s*\[(x|X)\]\s*(.*)$/);
      if (checked) return { text: checked[2].trim(), checked: true };
      // 空勾也是勾选框：- [ ] 一件事 要把 [ ] 去掉，不能把它当成标题的一部分写进清单。
      const unchecked = line.match(/^[-*]\s*\[[ ]?\]\s*(.*)$/);
      if (unchecked) return { text: unchecked[1].trim(), checked: false };
      const plain = line.match(/^[-*]\s*(.*)$/);
      return { text: (plain ? plain[1] : line).trim(), checked: false };
    })
    .filter((item) => item.text);
}

function itemsText(items) {
  return (items || []).map((item) => '- [' + (item.checked ? 'x' : ' ') + '] ' + item.text).join('\n');
}

/** 宿主目录里的模型选项：选了运营商就只列它的模型，否则按「运营商 / 模型」拉平。 */
function modelOptionsOf(catalogs, providerId) {
  const providers = Array.isArray(catalogs?.providers) ? catalogs.providers : [];
  const rows = [];
  for (const provider of providers) {
    const models = Array.isArray(provider?.models) ? provider.models : [];
    for (const model of models) {
      if (!model || !model.id) continue;
      if (providerId && String(provider.id) !== String(providerId)) continue;
      rows.push({
        id: String(model.id),
        name: String(model.name || model.id),
        provider: String(provider.id || ''),
        providerName: String(provider.name || provider.id || ''),
      });
    }
  }
  return rows;
}

/** 一份编辑草稿里，和基线不一样的键。 */
function changedKeys(edit, base) {
  if (!edit || typeof edit !== 'object') return [];
  return Object.keys(edit).filter((key) => String(edit[key] ?? '') !== String(base?.[key] ?? ''));
}

/** 弹窗里有没有未保存的改动（任务指令与四项会话设置分开比）。 */
function dirtyOf(input) {
  return (
    changedKeys(input?.draftEdit, planConfigOf(input?.config)).length > 0 ||
    changedKeys(input?.sessionEdit, sessionOf(input?.session)).length > 0
  );
}

/** 工作时间表里那一块（数组或多行文本）统一变成「一行一个」的纯文本。 */
function linesOf(value) {
  return Array.isArray(value) ? value.join('\n') : String(value ?? '');
}

/**
 * 工作时间表 → 面板草稿：四块都是纯文本，没有表就是空着 + 关着。
 * @param {object|null} schedule - /settings 给的 schedule 原文。
 * @param {object|null} edit - 用户改过的键。
 * @returns {{enabled: boolean, workday: string, weekend: string, holiday: string, holidayDates: string}}
 */
function scheduleDraftOf(schedule, edit) {
  const base = {
    enabled: schedule ? schedule.enabled !== false : false,
    workday: linesOf(schedule?.workday),
    weekend: linesOf(schedule?.weekend),
    holiday: linesOf(schedule?.holiday),
    holidayDates: linesOf(schedule?.holidayDates),
  };
  return { ...base, ...(edit || {}) };
}

/** 工作时间草稿有没有未保存的改动（布尔也按字符串比）。 */
function scheduleDirtyOf(edit, base) {
  if (!edit || typeof edit !== 'object') return false;
  return Object.keys(edit).some((key) => String(edit[key] ?? '') !== String(base?.[key] ?? ''));
}

/** 工作时间摘要（只读）：今天算哪类、在不在窗口内、下一个边界。 */
function scheduleSummaryText(view) {
  if (!view || typeof view !== 'object') return '正在读工作时间表…';
  if (view.error) return '时间表配置有错：' + view.error + '（按窗口外处理，修好才会开新一轮）';
  if (!view.configured) return '没设，随时可开。';
  const day = { workday: '工作日', weekend: '周末', holiday: '节假日' }[view.dayType] || '没归类';
  const where = view.open ? (view.allDay ? '在窗口内（全天）' : '在窗口内') : '窗口外';
  let next = '没有下一个窗口';
  if (view.open && view.allDay) next = '全天';
  else if (view.nextBoundary) next = String(view.nextBoundary.label) + (view.nextBoundary.kind === 'open' ? ' 开' : ' 关');
  return '今天算' + day + '，' + where + '；下一个边界：' + next;
}

/** 这个状态该给哪个主按钮；没有（done / 未知）就回 null。 */
function mainActionOf(state) {
  return MAIN_ACTION[String(state ?? '')] || null;
}

function stateTextOf(state) {
  const key = String(state ?? '');
  if (!key) return '没有状态';
  return STATE_TEXT[key] || key;
}

async function api(pathname, options) {
  const response = await fetch(BASE + pathname, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'HTTP ' + response.status);
  return payload;
}

/** 页签类型的静态声明：面板只注册在右栏，指南卡片是唯一入口。 */
function tabDefinition() {
  return {
    id: TAB_ID,
    kind: TAB_KIND,
    title: () => '轮次循环',
    guide: [
      {
        id: 'round-loop',
        order: 60,
        title: () => '轮次循环',
        description: () =>
          '盯着一份计划：第几轮、为什么停住、接下来点哪个；选文档与新对话设置各是一个弹窗。',
      },
    ],
  };
}

function createPlugin(require) {
  const React = require('react');
  const h = React.createElement;
  const { useCallback, useEffect, useState } = React;

  const styles = {
    page: {
      display: 'flex',
      flexDirection: 'column',
      height: '100%',
      overflow: 'hidden',
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
    },
    pinned: {
      flex: '0 0 auto',
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '10px 12px',
      borderBottom: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      overflow: 'hidden',
    },
    workspace: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      color: 'var(--dsw-alias-label-secondary)',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    status: {
      flex: 1,
      minHeight: 0,
      minWidth: 0,
      overflowY: 'auto',
      overflowX: 'hidden',
      padding: '10px 12px',
      display: 'flex',
      flexDirection: 'column',
      gap: 10,
    },
    card: {
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 10,
      padding: 10,
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      background: 'var(--dsw-alias-bg-layer-1)',
      minWidth: 0,
    },
    innerCard: {
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: 8,
      padding: 8,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      background: 'var(--dsw-alias-bg-layer-2)',
      minWidth: 0,
    },
    row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 },
    column: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 },
    label: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
    input: {
      flex: 1,
      minWidth: 0,
      width: '100%',
      boxSizing: 'border-box',
      padding: '5px 8px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
      font: 'inherit',
    },
    select: {
      flex: 1,
      minWidth: 0,
      width: '100%',
      boxSizing: 'border-box',
      padding: '5px 8px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
      font: 'inherit',
    },
    textarea: {
      width: '100%',
      boxSizing: 'border-box',
      minHeight: 56,
      padding: '7px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
      font: 'inherit',
      resize: 'vertical',
    },
    button: {
      padding: '5px 10px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'inherit',
      cursor: 'pointer',
      font: 'inherit',
    },
    primary: {
      padding: '5px 10px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-brand-primary)',
      background: 'var(--dsw-alias-brand-primary)',
      color: '#fff',
      cursor: 'pointer',
      font: 'inherit',
    },
    danger: {
      border: '1px solid var(--dsw-alias-state-error-primary)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-state-error-primary)',
      padding: '5px 10px',
      borderRadius: 6,
      cursor: 'pointer',
      font: 'inherit',
    },
    // 次要的文字按钮：不跟主按钮抢位置（「强制停」用它）。
    linkButton: {
      border: 'none',
      background: 'none',
      padding: 0,
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      font: 'inherit',
      fontSize: 12,
      textDecoration: 'underline',
    },
    error: {
      color: 'var(--dsw-alias-state-error-primary)',
      fontSize: 12,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    },
    message: { fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--dsw-alias-label-secondary)' },
    badge: {
      fontSize: 11,
      padding: '1px 7px',
      borderRadius: 999,
      border: '1px solid var(--dsw-alias-border-l1)',
      color: 'var(--dsw-alias-label-secondary)',
      whiteSpace: 'nowrap',
    },
    muted: { opacity: 0.7, fontSize: 12, color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-word' },
    mono: {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 12,
      wordBreak: 'break-all',
    },
    pre: {
      margin: 0,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 11,
      opacity: 0.9,
    },
    list: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 },
    listItem: { margin: 0, padding: 0 },
    // 清单块：已完成置灰 + 删除线，待做正常色；两段都靠勾选符区分。颜色只吃宿主 token。
    checklist: {
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      paddingTop: 8,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      minWidth: 0,
    },
    checklistGroup: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
    checklistTitle: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
    checklistItem: {
      display: 'flex',
      alignItems: 'flex-start',
      gap: 6,
      minWidth: 0,
      whiteSpace: 'normal',
      wordBreak: 'break-word',
      overflowWrap: 'anywhere',
    },
    checklistTodo: { fontSize: 12 },
    checklistDone: { fontSize: 12, opacity: 0.55, textDecoration: 'line-through' },
    checklistMark: { flex: '0 0 auto', fontSize: 11, lineHeight: '17px', color: 'var(--dsw-alias-label-secondary)' },
    checklistText: { flex: 1, minWidth: 0, wordBreak: 'break-word', overflowWrap: 'anywhere' },
    details: {
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      paddingTop: 8,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      minWidth: 0,
    },
    summary: { cursor: 'pointer', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
    sectionTitle: { fontSize: 13 },
    overlay: {
      position: 'fixed',
      inset: 0,
      background: 'rgba(0,0,0,.3)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 60,
    },
    dialog: {
      width: 460,
      maxWidth: '92vw',
      maxHeight: '86vh',
      overflowY: 'auto',
      overflowX: 'hidden',
      background: 'var(--dsw-alias-bg-base)',
      border: '1px solid var(--dsw-alias-border-l2)',
      borderRadius: 12,
      padding: 16,
      display: 'flex',
      flexDirection: 'column',
      gap: 12,
      boxShadow: '0 20px 60px rgba(0,0,0,.3)',
    },
  };

  function Field({ label, children }) {
    return h('div', { style: styles.column }, h('span', { style: styles.label }, label), children);
  }

  function Panel({ sessionId = '' }) {
    const [snapshot, setSnapshot] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [revision, setRevision] = useState(0);
    const [dialog, setDialog] = useState('');
    const [pickPath, setPickPath] = useState('');
    const [pickCheck, setPickCheck] = useState(null);
    const [pickCopy, setPickCopy] = useState(null);
    const [settingsView, setSettingsView] = useState(null);
    const [settingsError, setSettingsError] = useState('');
    const [draftEdit, setDraftEdit] = useState(null);
    const [sessionEdit, setSessionEdit] = useState(null);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [templateId, setTemplateId] = useState('');
    const [templateName, setTemplateName] = useState('');
    const [scheduleEdit, setScheduleEdit] = useState(null);
    // 「强制停」的确认行：只存在面板本地，取消就是把它关掉，不发请求。
    const [forceStop, setForceStop] = useState(false);
    // 「重跑这一轮」的确认行：同上，只在 running + 未对齐时出现。
    const [rerun, setRerun] = useState(false);

    const applyPlan = useCallback((payload) => {
      if (!payload) return;
      if (payload.ok === false) {
        setError(String(payload.error || '拿不到这一份计划。'));
        return;
      }
      setSnapshot(payload);
    }, []);

    // 旧版按会话记的「工作区 + 文档」全部作废：进面板清一次，之后没有任何读取。
    useEffect(() => {
      clearLegacySelection();
    }, []);

    // 计划快照走一条 SSE：每 2 秒一帧 { ok, root, workspaceName, plan }。切对话（新 sessionId）会重连。
    useEffect(() => {
      let cancelled = false;
      (async () => {
        try {
          const payload = await api('/plan?sessionId=' + encodeURIComponent(sessionId));
          if (!cancelled) applyPlan(payload);
        } catch (failure) {
          if (!cancelled) setError(describeError(failure));
        }
      })();
      if (typeof window === 'undefined' || typeof window.EventSource !== 'function') {
        return () => {
          cancelled = true;
        };
      }
      let source;
      try {
        source = new window.EventSource(BASE + '/plan/events?sessionId=' + encodeURIComponent(sessionId));
      } catch (failure) {
        reportClientError('plan-events', failure);
        return () => {
          cancelled = true;
        };
      }
      source.onmessage = (event) => {
        try {
          applyPlan(JSON.parse(event.data));
        } catch (failure) {
          reportClientError('plan-events:parse', failure);
        }
      };
      source.onerror = () => {
        // 断开就退回手动刷新，不刷屏报错。
      };
      return () => {
        cancelled = true;
        try {
          source.close();
        } catch {}
      };
    }, [sessionId, revision, applyPlan]);

    const plan = snapshot?.plan ?? null;
    const planPath = String(plan?.path ?? '');
    const main = plan?.state === 'loaded' && plan?.snapshot?.ok ? plan.snapshot : null;
    const planLoaded = Boolean(main);

    // 设置弹窗：宿主目录 + 这份计划真正会用的四项。只在弹窗开着时拉，关掉就不占着连接。
    // 工作时间板走同一条：它不属于任何一份计划，不带 doc 也能取（设计 D6）。
    useEffect(() => {
      if (dialog !== 'settings' && dialog !== 'schedule') return undefined;
      if (dialog === 'settings' && !planPath) return undefined;
      let cancelled = false;
      (async () => {
        try {
          const query =
            dialog === 'settings'
              ? '?doc=' +
                encodeURIComponent(planPath) +
                '&provider=' +
                encodeURIComponent(String(sessionEdit?.provider || '')) +
                '&model=' +
                encodeURIComponent(String(sessionEdit?.model || ''))
              : '';
          const payload = await api('/settings' + query);
          if (cancelled) return;
          setSettingsView(payload);
          setSettingsError('');
        } catch (failure) {
          if (!cancelled) setSettingsError(describeError(failure));
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [dialog, planPath, revision, sessionEdit?.provider, sessionEdit?.model]);

    const refresh = useCallback(() => {
      setRevision((value) => value + 1);
    }, []);

    const post = useCallback(
      (body) =>
        api('/action', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      [],
    );

    // ---------- 选择文档弹窗 ----------

    const runPickCheck = useCallback(
      async (doc) => {
        const target = String(doc || '').trim();
        if (!target) return;
        setPickCheck({ phase: 'loading', doc: target });
        try {
          const payload = await post({ action: 'check', doc: target });
          setPickCheck({
            phase: 'done',
            doc: target,
            passed: Boolean(payload?.passed),
            state: String(payload?.state || ''),
            text: String(payload?.text || ''),
            problems: Array.isArray(payload?.problems) ? payload.problems : [],
            warnings: Array.isArray(payload?.warnings) ? payload.warnings : [],
            next: String(payload?.next || ''),
          });
        } catch (failure) {
          setPickCheck({ phase: 'error', doc: target, text: describeError(failure) });
        }
      },
      [post],
    );

    // 路径输入：只读校验。400ms 防抖 + 取消，不写任何文件。
    useEffect(() => {
      if (dialog !== 'pick') return undefined;
      const value = String(pickPath || '').trim();
      if (!value) {
        setPickCheck(null);
        return undefined;
      }
      const absolute = /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\');
      if (!absolute) {
        setPickCheck({ phase: 'idle', doc: value, text: '要一个绝对路径，例如 C:\\docs\\plan.md' });
        return undefined;
      }
      let cancelled = false;
      setPickCheck({ phase: 'loading', doc: value });
      const timer = setTimeout(() => {
        if (!cancelled) runPickCheck(value);
      }, 400);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [dialog, pickPath, runPickCheck]);

    /** 桌面端的系统文件对话框；拿不到就只留手填路径。 */
    const browse = useCallback(async () => {
      setError('');
      try {
        const payload = await api('/dialog', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        if (payload?.available === false) {
          setError(String(payload.error || '这台宿主没有原生文件对话框：在路径框里手填绝对路径。'));
          return;
        }
        if (payload?.ok === false) {
          setError(String(payload.error || '打不开系统对话框。'));
          return;
        }
        const picked = String(payload?.path || '');
        if (!picked) return;
        setPickPath(picked);
        await runPickCheck(picked);
      } catch (failure) {
        setError(describeError(failure));
      }
    }, [runPickCheck]);

    const loadPicked = useCallback(
      async (doc) => {
        const target = String(doc || '').trim();
        if (!target) return;
        setBusy(true);
        setError('');
        setMessage('');
        try {
          const payload = await post({ action: 'load-plan', doc: target, sessionId });
          if (payload?.ok === false) {
            setError(String(payload?.error || payload?.message || '没加载成。'));
            return;
          }
          setMessage(String(payload?.message || '已加载这份计划。'));
          setPickCopy(null);
          setDialog('');
          refresh();
        } catch (failure) {
          setError(describeError(failure));
        } finally {
          setBusy(false);
        }
      },
      [post, sessionId, refresh],
    );

    const previewCopy = useCallback(
      async (items, sourceDoc) => {
        const source = String(sourceDoc || pickCheck?.doc || '').trim();
        if (!source) {
          setError('先填一个绝对路径，或点「浏览…」选一份。');
          return;
        }
        // 没有工作区根就不猜落点：format-copy 会退回源文档目录，面板看不到那份文件。
        const root = String(snapshot?.root || '').trim();
        if (!root) {
          setError(NO_ROOT_TEXT);
          return;
        }
        setError('');
        setPickCopy({ phase: 'loading', source });
        try {
          const payload = await post({
            action: 'format-copy',
            doc: source,
            // 落点固定是「当前工作区/round-loop/plan.md」：工作区由 Host 解析，这里只把它的 root 带上。
            root,
            dryRun: true,
            items: items || [],
          });
          if (payload?.reason === 'need-items') {
            setPickCopy({ phase: 'need-items', source, text: String(payload.text || ''), itemsText: itemsText(items) });
            return;
          }
          if (!payload?.ok) {
            setPickCopy({ phase: 'error', source, text: String(payload?.text || '预览没成功。') });
            return;
          }
          setPickCopy({
            phase: 'preview',
            source,
            text: String(payload.text || ''),
            items: items || [],
            target: String(payload.target || ''),
            sourceHash: String(payload.sourceHash || ''),
            canUse: Boolean(payload.canUse),
            check: payload.check,
          });
        } catch (failure) {
          setPickCopy({ phase: 'error', source, text: describeError(failure) });
        }
      },
      [post, pickCheck, snapshot],
    );

    const confirmCopy = useCallback(async () => {
      const current = pickCopy;
      if (!current || current.phase !== 'preview') return;
      const root = String(snapshot?.root || '').trim();
      if (!root) {
        setError(NO_ROOT_TEXT);
        return;
      }
      setBusy(true);
      setError('');
      try {
        const payload = await post({
          action: 'format-copy',
          doc: current.source,
          root,
          items: current.items || [],
          expectSourceHash: current.sourceHash,
        });
        // 写进去了但复检没过：plan.md 已经在盘上，只是这份计划读不了，不自动加载。
        if (!payload?.ok || !payload?.canUse) {
          if (payload?.written) {
            setPickCopy({
              phase: 'done',
              source: current.source,
              target: String(payload?.target || ''),
              canUse: false,
              check: payload?.check ?? null,
              backup: String(payload?.backup || ''),
              text: String(payload?.text || ''),
            });
            return;
          }
          setPickCopy({ ...current, phase: 'error', text: String(payload?.text || '没生成副本。') });
          return;
        }
        // 写入成功、复检通过：这份副本就在计划位，直接当成当前计划，不再要第二次「加载这份文档」。
        const target = String(payload?.target || '');
        const summary = ['已格式化并加载：' + target, '检查通过'];
        if (payload?.archived) summary.push('旧计划归档到 ' + payload.archived);
        setMessage(summary.join('；'));
        setPickCopy(null);
        setDialog('');
        refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [pickCopy, post, refresh, snapshot]);

    // ---------- 三个弹窗的开关 ----------

    const dirty = dirtyOf({
      draftEdit,
      sessionEdit,
      config: main?.config,
      session: settingsView?.plan?.session,
    });
    // 工作时间板：草稿对基线（/settings 返回的原表）比，未保存改动先问一句。
    const scheduleBase = scheduleDraftOf(settingsView?.schedule);
    const scheduleDraft = { ...scheduleBase, ...(scheduleEdit || {}) };
    const scheduleDirty = scheduleDirtyOf(scheduleEdit, scheduleBase);

    const openPick = useCallback(() => {
      setDialog('pick');
      setPickCopy(null);
      setConfirmDiscard(false);
      setError('');
      setMessage('');
    }, []);

    const openSettings = useCallback(() => {
      if (!planLoaded) return;
      setDraftEdit(null);
      setSessionEdit(null);
      setConfirmDiscard(false);
      setTemplateId('');
      setTemplateName('');
      setError('');
      setMessage('');
      setDialog('settings');
    }, [planLoaded]);

    // 工作时间板：没有计划也能打开（它是全局的一份额外配置，设计 D6）。
    const openSchedule = useCallback(() => {
      setScheduleEdit(null);
      setConfirmDiscard(false);
      setError('');
      setMessage('');
      setDialog('schedule');
    }, []);

    // 真关：清掉草稿、把焦点还给打开它的那个按钮。
    const closeNow = useCallback((which) => {
      setDialog('');
      setConfirmDiscard(false);
      setDraftEdit(null);
      setSessionEdit(null);
      setScheduleEdit(null);
      try {
        const selector =
          which === 'settings'
            ? '[data-rl-open-settings]'
            : which === 'schedule'
              ? '[data-rl-open-schedule]'
              : '[data-rl-open-pick]';
        document.querySelector(selector)?.focus?.();
      } catch {}
    }, []);

    // 想关：设置弹窗 / 工作时间板有未保存改动就先问一句。
    const requestClose = useCallback(
      (which) => {
        const unsaved = which === 'settings' ? dirty : which === 'schedule' ? scheduleDirty : false;
        if (unsaved) {
          setConfirmDiscard(true);
          return;
        }
        closeNow(which);
      },
      [dirty, scheduleDirty, closeNow],
    );

    // Esc 关闭：两条退出路径（Esc 与点遮罩）都要有。
    useEffect(() => {
      if (!dialog) return undefined;
      try {
        const onKey = (event) => {
          if (String(event?.key ?? '') !== 'Escape') return;
          requestClose(dialog);
        };
        window.addEventListener('keydown', onKey);
        return () => {
          try {
            window.removeEventListener('keydown', onKey);
          } catch {}
        };
      } catch {
        return undefined;
      }
    }, [dialog, requestClose]);

    // 打开时把焦点放到第一个可编辑控件；关闭回焦在 requestClose 里做。
    useEffect(() => {
      if (!dialog) return;
      try {
        document.querySelector('[data-rl-dialog] [data-rl-focus]')?.focus?.();
      } catch {}
    }, [dialog]);

    // ---------- 其它动作 ----------

    const draft = { ...planConfigOf(main?.config), ...(draftEdit || {}) };
    const baseSession = sessionOf(settingsView?.plan?.session);
    const sessionDraft = { ...baseSession, ...(sessionEdit || {}) };
    // 还没读到这份计划的设置之前不许保存：否则会把四项会话设置写成空，等于偷偷改回「跟随宿主默认」。
    const settingsReady = Boolean(settingsView?.plan);

    const runMainAction = useCallback(async () => {
      const chosen = mainActionOf(main?.state);
      if (!chosen || !planPath) return;
      setForceStop(false);
      setRerun(false);
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const body = { action: chosen.action, doc: planPath };
        if (chosen.action === 'start') body.config = planConfigOf({ ...(main?.config || {}), ...(draftEdit || {}) });
        const payload = await post(body);
        if (payload?.text) setMessage(String(payload.text));
        if (payload?.ok === false || payload?.error) setError(String(payload?.error || payload?.text || '没做成。'));
        if (payload?.ok) refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [main, planPath, draftEdit, post, refresh]);

    // 人不想再等了：清掉这一轮的 wait、轮次记录留一行，然后按原有规则收尾（设计 D8）。
    const skipWait = useCallback(async () => {
      if (!planPath) return;
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const payload = await post({ action: 'skip-wait', doc: planPath });
        if (payload?.ok === false) {
          // 失败时把服务端原文照出来：它说清了为什么这一拍不动盘。
          setError(String(payload?.text || payload?.error || '没跳过。'));
          return;
        }
        if (payload?.text) setMessage(String(payload.text));
        refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [planPath, post, refresh]);

    // 强制停（设计 D4）：确认之后才发 stop(force)。它不取消、不打断会话，只是不再等这一轮。
    const forceStopNow = useCallback(async () => {
      if (!planPath) return;
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const payload = await post({ action: 'stop', doc: planPath, force: true });
        setForceStop(false);
        if (payload?.ok === false) {
          // 失败时把服务端原文照出来：它说清了为什么这一拍不动盘。
          setError(String(payload?.text || payload?.error || '没停下来。'));
          return;
        }
        if (payload?.text) setMessage(String(payload.text));
        refresh();
      } catch (failure) {
        setForceStop(false);
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [planPath, post, refresh]);

    // 一键重跑（设计 D1）：先放弃这一轮，再回到 ready；两步都是既有命令，没有新的 Host 动作。
    // 中间那一步一定落在 blocked，而 blocked 在 decide 里是 noop，ticker 不会插进来开对话。
    const rerunNow = useCallback(async () => {
      if (!planPath) return;
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const stopped = await post({ action: 'stop', doc: planPath, force: true });
        if (stopped?.ok === false) {
          setRerun(false);
          setError(String(stopped?.text || stopped?.error || '没停下来。'));
          return;
        }
        const resumed = await post({ action: 'resume', doc: planPath });
        setRerun(false);
        if (resumed?.ok === false) {
          // 已经停住，只是没回去：文档是 blocked(human-force-stop)，主按钮就是重跑，人可再点一次。
          setError('已经停住，但没恢复：' + String(resumed?.text || resumed?.error || ''));
          refresh();
          return;
        }
        setMessage(String(resumed?.text || stopped?.text || ''));
        refresh();
      } catch (failure) {
        setRerun(false);
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [planPath, post, refresh]);

    const saveSettings = useCallback(async () => {
      if (!planPath) return;
      if (!settingsView?.plan) {
        setError('还没读到这份计划的设置，等一下再保存（现在保存会把四项会话设置写空）。');
        return;
      }
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const payload = await post({
          action: 'save',
          doc: planPath,
          config: planConfigOf(draft),
          session: sessionOf(sessionDraft),
        });
        if (payload?.ok === false) {
          setError(String(payload?.error || '没保存成。'));
          return;
        }
        if (payload?.text) setMessage(String(payload.text));
        setDraftEdit(null);
        setSessionEdit(null);
        setDialog('');
        // 保存后重新拉快照：不用本地草稿覆盖服务端值。
        refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [planPath, settingsView, draft, sessionDraft, post, refresh]);

    const templateAction = useCallback(
      async (body, doneText) => {
        setBusy(true);
        setError('');
        try {
          const payload = await post(body);
          if (payload?.ok === false) {
            setError(String(payload?.error || '没做成。'));
            return null;
          }
          if (doneText) setMessage(doneText);
          refresh();
          return payload;
        } catch (failure) {
          setError(describeError(failure));
          return null;
        } finally {
          setBusy(false);
        }
      },
      [post, refresh],
    );

    const changeDraft = (key) => (event) => {
      const value = event?.target?.value ?? '';
      setDraftEdit((current) => ({ ...(current || {}), [key]: value }));
    };

    const changeSession = (key) => (event) => {
      const value = event?.target?.value ?? '';
      setSessionEdit((current) => {
        const next = { ...(current || {}), [key]: value };
        if (key === 'provider') next.model = '';
        return next;
      });
    };

    const changeSchedule = (key) => (event) => {
      const target = event?.target;
      const value = key === 'enabled' ? Boolean(target?.checked) : (target?.value ?? '');
      setScheduleEdit((current) => ({ ...(current || {}), [key]: value }));
    };

    /** 保存工作时间表：失败时弹窗不关、草稿不丢（非法行由 Host 指出第几行）。 */
    const saveSchedule = useCallback(async () => {
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const payload = await post({
          action: 'save-schedule',
          schedule: {
            enabled: Boolean(scheduleDraft.enabled),
            workday: scheduleDraft.workday,
            weekend: scheduleDraft.weekend,
            holiday: scheduleDraft.holiday,
            holidayDates: scheduleDraft.holidayDates,
          },
        });
        if (payload?.ok === false) {
          setError(String(payload?.error || '没保存成。'));
          return;
        }
        // 成功就用新表刷新摘要：弹窗不关，接着改窗口不用再点开一次。
        setSettingsView((current) => ({
          ...(current || {}),
          schedule: payload?.schedule ?? null,
          scheduleView: payload?.scheduleView ?? null,
        }));
        setScheduleEdit(null);
        setMessage(String(payload?.text || '工作时间表已保存。'));
        refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [scheduleDraft, post, refresh]);

    // ---------- 画 ----------

    const renderProblems = (problems, warnings) =>
      h(
        'div',
        { style: styles.column },
        (problems || []).length > 0
          ? h(
              'ul',
              { style: styles.list },
              ...problems.map((problem, index) =>
                h(
                  'li',
                  { key: 'problem-' + index, style: styles.error },
                  (problem.exitCode === 2 ? '证据：' : '格式：') + String(problem.message || ''),
                ),
              ),
            )
          : null,
        (warnings || []).length > 0
          ? h(
              'ul',
              { style: styles.list },
              ...warnings.map((warning, index) =>
                h('li', { key: 'warning-' + index, style: styles.muted }, '提醒：' + String(warning.message || '')),
              ),
            )
          : null,
      );

    /** 当前轮对照：文档阶段、对应会话、对齐结果三行。只读，不新增任何自动处置入口。 */
    const renderMonitorCard = (row) => {
      const monitor = row?.monitor;
      if (!monitor || typeof monitor !== 'object') return null;
      const line = (label, value, style) =>
        h(
          'div',
          { style: styles.row, key: label },
          h('span', { style: styles.label }, label),
          h('span', { style: style || { fontSize: 12 } }, value),
        );
      const sessionLabel = String(monitor?.session?.label || '无当前会话');
      const sessionDetail = String(monitor?.session?.detail || '');
      const sessionText = sessionDetail ? sessionLabel + '（' + sessionDetail + '）' : sessionLabel;
      const attention = Boolean(monitor?.alignment?.attention);
      return h(
        'div',
        { style: styles.innerCard },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: { fontSize: 12 } }, '当前轮对照'),
          h('span', { style: styles.badge }, '第 ' + (monitor.round ?? 0) + ' 轮'),
        ),
        line('文档阶段', monitor.docStage?.text || stateTextOf(row.state)),
        line('对应会话', sessionText),
        line('对齐结果', String(monitor?.alignment?.text || ''), attention ? styles.error : { fontSize: 12 }),
        monitor.alignment?.hint ? h('div', { style: styles.muted }, monitor.alignment.hint) : null,
        monitor.sampledAt ? h('div', { style: styles.muted }, '会话采样：' + monitor.sampledAt) : null,
      );
    };

    /**
     * 等待块：这一轮在等什么。命令原文、已等时长、上次退出码与时间、三态（设计 D9）。
     * 没有 wait、或这一轮已经没在等的时候不渲染；它不影响任何判定。
     */
    const renderWaitCard = (row) => {
      const wait = row?.wait;
      if (!wait || typeof wait !== 'object' || !wait.configured) return null;
      const rowState = String(row?.state || '');
      const visible =
        rowState === 'worked' ||
        rowState === 'closing' ||
        (rowState === 'blocked' && WAIT_STOP_REASONS.includes(String(row?.reason || '')));
      if (!visible) return null;
      const line = (label, value, style) =>
        h(
          'div',
          { style: styles.row, key: label },
          h('span', { style: styles.label }, label),
          h('span', { style: style || { fontSize: 12 } }, value),
        );
      const state = String(wait.state || 'waiting');
      const stateText = WAIT_TEXT[state] || state;
      const waitedMs = Math.max(0, Number(wait.waitedMs) || 0);
      const minutes = Math.floor(waitedMs / 60_000);
      const waited = minutes >= 1 ? '已等 ' + minutes + ' 分钟' : '刚开始等（不到 1 分钟）';
      let lastAt = '';
      if (wait.lastAt) {
        const when = new Date(Number(wait.lastAt));
        if (Number.isFinite(when.getTime())) lastAt = when.toISOString();
      }
      const last =
        wait.lastCode === null || wait.lastCode === undefined
          ? '还没跑过'
          : '退出码 ' + wait.lastCode + (lastAt ? '（' + lastAt + '）' : '');
      const tail = Array.isArray(wait.lastLines) ? wait.lastLines.filter(Boolean) : [];
      return h(
        'div',
        { style: styles.innerCard, 'data-rl-wait': '1' },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: { fontSize: 12 } }, '等待外部条件'),
          h('span', { style: state === 'broken' ? styles.error : styles.badge }, stateText),
        ),
        line('命令', String(wait.command || ''), styles.mono),
        line('已等', waited),
        line('上次检查', last),
        state === 'broken' && tail.length > 0
          ? h('div', { style: styles.mono }, '最后几行输出：' + tail.join(' / '))
          : null,
        h(
          'div',
          { style: styles.row },
          h(
            'button',
            { type: 'button', style: styles.button, disabled: busy, onClick: skipWait, 'data-rl-skip-wait': '1' },
            '跳过等待',
          ),
          h('div', { style: styles.muted }, '跳过只清掉这一轮的等待条件，状态仍是 worked，照常收尾。'),
        ),
      );
    };

    const renderMainButton = (row) => {
      const chosen = mainActionOf(row?.state);
      if (!chosen) {
        return h('div', { style: styles.muted }, '这一份做完了，不再开对话。');
      }
      // 工作时间窗口：只在「开不开下一轮」这一个按钮上生效，不看别的状态（规范：窗口不是停止条件）。
      const windowView = row?.window && typeof row.window === 'object' ? row.window : null;
      const outside = Boolean(windowView?.configured && !windowView.open);
      const next = String(windowView?.nextBoundary?.label || '下一个窗口');
      // ready 且窗口外：主按钮位换成一句说明，点不动；窗口到了由插件自己开。
      if (chosen.action === 'start' && outside) {
        return h(
          'div',
          { style: styles.column, 'data-rl-window': '1' },
          h('div', { style: styles.label }, '窗口外：' + next + ' 自动开跑'),
          // 表写坏了也是「窗口外」，但原因必须看得见（规范：面板显示可读的原因）。
          windowView?.error
            ? h('div', { style: styles.error }, '工作时间表有错，修好才会开：' + windowView.error)
            : null,
          h('div', { style: styles.muted }, '窗口到了插件自己开，不用点开始；关掉工作时间表或改窗口才会立刻开。'),
        );
      }
      // 停只在跑着三态出现：按钮下面那行说明也只在这三态有（排没排只看快照 stopAfter，设计 D7）。
      const stopHint = chosen.action === 'stop' ? (row?.stopAfter ? STOP_HINT_SCHEDULED : STOP_HINT) : '';
      // 强制停之后主按钮仍走 resume，但行为是「重跑被放弃的那一轮」：把标签和说明说清楚（设计 D4）。
      const forceStopped = chosen.action === 'resume' && String(row?.reason || '') === 'human-force-stop';
      const mainLabel = forceStopped ? '重跑这一轮' : chosen.label;
      const resumedHint = forceStopped
        ? '用新会话重跑第 ' + (row?.round ?? 0) + ' 轮；被放弃的一轮不归档、不占轮号'
        : '';
      // 强制停：跑着三态才有的次要入口。点开在原地展开确认，确认才发请求（设计 D4）。
      // 不占主按钮位：文字按钮，和主按钮不在同一行、样式也不同。
      const forceEntry =
        chosen.action !== 'stop'
          ? null
          : h(
              'div',
              { style: styles.column },
              h(
                'div',
                { style: styles.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: styles.linkButton,
                    disabled: busy,
                    onClick: () => setForceStop(true),
                    'data-rl-force-stop': '1',
                  },
                  '强制停',
                ),
                h('div', { style: styles.muted }, '这一轮不等收尾'),
              ),
              forceStop
                ? h(
                    'div',
                    { style: styles.innerCard, 'data-rl-force-confirm': '1' },
                    h('div', { style: styles.muted }, FORCE_STOP_TEXT),
                    h(
                      'div',
                      { style: styles.row },
                      h(
                        'button',
                        {
                          type: 'button',
                          style: styles.button,
                          disabled: busy,
                          onClick: () => setForceStop(false),
                          'data-rl-force-cancel': '1',
                        },
                        '取消',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          style: styles.danger,
                          disabled: busy,
                          onClick: forceStopNow,
                          'data-rl-force-confirm-button': '1',
                        },
                        '确认强制停',
                      ),
                    ),
                  )
                : null,
            );
      // 跑着的时候窗口已经结束：说清这一轮照常收完，不是需要人处理。
      const windowNote = chosen.action === 'stop' && outside ? '窗口已结束：这一轮照常收完，下一轮等 ' + next : '';
      // 未对齐 = 这一轮不会自己收尾：给一个人点的一次点击重跑（设计 D1 / D2）。
      // 只认 running + mismatch；worked / closing / unknown 都不出现，仍用现有强制停。
      const mismatch =
        String(row?.state || '') === 'running' && String(row?.monitor?.alignment?.code || '') === 'mismatch';
      const rerunEntry = !mismatch
        ? null
        : h(
            'div',
            { style: styles.column },
            h(
              'div',
              { style: styles.row },
              h(
                'button',
                {
                  type: 'button',
                  style: styles.linkButton,
                  disabled: busy,
                  onClick: () => setRerun(true),
                  'data-rl-rerun': '1',
                },
                '重跑这一轮',
              ),
              h('div', { style: styles.muted }, '放弃这一轮，用新会话重开'),
            ),
            rerun
              ? h(
                  'div',
                  { style: styles.innerCard, 'data-rl-rerun-confirm': '1' },
                  h(
                    'div',
                    { style: styles.muted },
                    RERUN_TEXT + '；确认后用新会话重跑第 ' + (row?.round ?? 0) + ' 轮。',
                  ),
                  h(
                    'div',
                    { style: styles.row },
                    h(
                      'button',
                      {
                        type: 'button',
                        style: styles.button,
                        disabled: busy,
                        onClick: () => setRerun(false),
                        'data-rl-rerun-cancel': '1',
                      },
                      '取消',
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        style: styles.danger,
                        disabled: busy,
                        onClick: rerunNow,
                        'data-rl-rerun-confirm-button': '1',
                      },
                      '确认重跑',
                    ),
                  ),
                )
              : null,
          );
      return h(
        'div',
        { style: styles.column },
        h(
          'div',
          { style: styles.row },
          h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: runMainAction }, mainLabel),
        ),
        stopHint ? h('div', { style: styles.muted, 'data-rl-stop-hint': '1' }, stopHint) : null,
        resumedHint ? h('div', { style: styles.muted, 'data-rl-rerun-hint': '1' }, resumedHint) : null,
        forceEntry,
        rerunEntry,
        windowNote ? h('div', { style: styles.muted, 'data-rl-window': '1' }, windowNote) : null,
      );
    };

    /**
     * 清单块：已完成（勾选符 + 褪色 + 删除线）在上，待做（空心圆 + 正常色）在下。
     * 已完成 = 活跃清单里已勾的（文档顺序）+ ## 已归档（归档顺序倒序，最近完成的在近处）。
     * 纯只读：没有勾选框、没有输入框、点行不发请求；默认只画最近 5 条，其余折进 <details>。
     * 老 Host 没有 checklist 字段时返回 null，退回只画徽标。
     */
    const renderChecklist = (row) => {
      const active = Array.isArray(row?.checklist) ? row.checklist : null;
      if (!active) return null;
      const doneActive = active.filter((item) => item && item.checked);
      const todo = active.filter((item) => !item || !item.checked);
      const archived = Array.isArray(row?.archive?.items) ? row.archive.items : [];
      const archiveText = (item) => (typeof item === 'string' ? item : String(item?.text ?? ''));
      const completed = [
        ...doneActive.map((item) => String(item?.text ?? '')),
        ...archived.map(archiveText).reverse(),
      ];
      const visible = completed.slice(0, CHECKLIST_VISIBLE);
      const folded = completed.slice(CHECKLIST_VISIBLE);

      // 一行一项：符号 + 原文。不解析 Markdown，长文本靠换行，不出现横向滚动。
      const itemLine = (text, index, kind) =>
        h(
          'li',
          {
            key: kind + '-' + index,
            className: kind,
            style: kind === 'rl-done' ? styles.checklistDone : styles.checklistTodo,
            'data-rl-item': kind,
          },
          h('span', { style: styles.checklistMark, 'aria-hidden': 'true' }, kind === 'rl-done' ? '✓' : '○'),
          h('span', { style: styles.checklistText }, text),
        );
      const group = (title, lines) =>
        h(
          'div',
          { style: styles.checklistGroup },
          h('div', { style: styles.checklistTitle }, title),
          h('ul', { style: styles.list }, ...lines),
        );

      const children = [h('style', { key: 'rl-checklist-style' }, CHECKLIST_CSS)];
      if (completed.length > 0) {
        children.push(group('已完成 ' + completed.length, visible.map((text, index) => itemLine(text, index, 'rl-done'))));
        if (folded.length > 0) {
          children.push(
            h(
              'details',
              { key: 'rl-checklist-more', style: styles.checklistGroup },
              h('summary', { style: styles.summary }, '展开全部（共 ' + completed.length + ' 条）'),
              h(
                'ul',
                { style: styles.list },
                ...folded.map((text, index) => itemLine(text, visible.length + index, 'rl-done')),
              ),
            ),
          );
        }
      }
      if (active.length === 0) {
        // 只有标题的空段一个都不画；整段没有条目时给一行说明。
        children.push(h('div', { style: styles.muted }, CHECKLIST_EMPTY_TEXT));
      } else if (todo.length > 0) {
        children.push(
          group('待做 ' + todo.length, todo.map((item, index) => itemLine(String(item?.text ?? ''), index, 'rl-todo'))),
        );
      }

      return h(
        'div',
        { style: styles.checklist, 'data-rl-checklist': '1', 'aria-label': '清单（只读）' },
        ...children,
      );
    };

    const renderLoaded = (row) =>
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('span', { style: styles.badge }, '第 ' + (row.round ?? 0) + ' 轮'),
          h('span', { style: styles.badge }, stateTextOf(row.state)),
          // 停法放首行：两种停都叫「停住了」时，靠这个徽标一眼分清（设计 D3）。
          String(row.state || '') === 'blocked' && row.reasonText
            ? h('span', { style: styles.badge, 'data-rl-stop-kind': '1' }, row.reasonText)
            : null,
          row.stopAfter ? h('span', { style: styles.badge, 'data-rl-stop-queued': '1' }, '已排本轮后停') : null,
          h('span', { style: styles.badge }, '清单 ' + (row.done ?? 0) + '/' + (row.total ?? 0) + '，剩 ' + (row.remaining ?? 0)),
          row.gateConfigured ? h('span', { style: styles.badge }, '终验已配置') : h('span', { style: styles.badge }, '没有终验命令'),
          row.foreign ? h('span', { style: styles.badge }, '别处正在跑') : null,
        ),
        row.reasonText
          ? h('div', { style: styles.error }, '卡住原因：' + row.reasonText + (row.next ? '\n' + row.next : ''))
          : null,
        row.foreignNote ? h('div', { style: styles.muted }, row.foreignNote) : null,
        renderMainButton(row),
        // 清单排在主按钮之后：几十项也不把主按钮与卡住原因挤出首屏。
        renderChecklist(row),
        renderMonitorCard(row),
        renderWaitCard(row),
        h(
          'div',
          { style: styles.muted },
          '会话：' + (row.session || '（这一轮没有会话）') + (row.updated ? '；状态块更新：' + row.updated : ''),
        ),
        h('div', { style: styles.mono }, planPath),
      );

    const renderEmpty = (reason) =>
      h(
        'div',
        { style: styles.card },
        h('strong', { style: styles.sectionTitle }, '还没有加载进文档'),
        h(
          'div',
          { style: styles.muted },
          reason || '这个工作区里还没有 round-loop/plan.md。选一份任务文档加载进来，第一轮就从头开始。',
        ),
        plan?.path ? h('div', { style: styles.mono }, plan.path) : null,
        h(
          'div',
          { style: styles.row },
          h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: openPick }, '选择文档'),
        ),
        h('div', { style: styles.muted }, '有了计划才谈得上「新对话设置」：先选文档。'),
      );

    const renderUnreadable = () =>
      h(
        'div',
        { style: styles.card },
        h('strong', { style: styles.sectionTitle }, '这份计划读不了'),
        h('div', { style: styles.error }, String(plan?.message || '格式校验没过。')),
        plan?.backup && !String(plan?.message || '').includes(plan.backup)
          ? h('div', { style: styles.mono }, '最近一份备份：' + plan.backup)
          : null,
        h(
          'div',
          { style: styles.row },
          h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: openPick }, '选择文档'),
        ),
      );

    const renderStatusArea = () => {
      if (!snapshot) return h('div', { style: styles.muted }, '正在读当前工作区的计划…');
      if (main) return renderLoaded(main);
      if (plan?.state === 'unreadable') return renderUnreadable();
      if (plan?.state === 'none') return renderEmpty(plan?.message);
      return renderEmpty();
    };

    // ---------- 选择文档弹窗 ----------

    const renderPickCheck = () => {
      if (!pickCheck) return null;
      if (pickCheck.phase === 'loading') return h('div', { style: styles.muted }, '正在只读校验…');
      if (pickCheck.phase === 'idle' || pickCheck.phase === 'error') {
        return h('div', { style: styles.muted }, pickCheck.text || '');
      }
      const busyState = BUSY_STATES.includes(String(pickCheck.state || ''));
      // 当前这一份计划正在跑：换计划等于把它挪进 archive/，先停再洗。
      const planBusy = BUSY_STATES.includes(String(main?.state || ''));
      const samePlan = samePath(pickCheck.doc, planPath);
      // 没有解析出工作区根：不猜落点，格式化与加载都禁用（否则 format-copy 会写到源文档目录去）。
      const hasRoot = Boolean(String(snapshot?.root || '').trim());
      const loadBlocked = !hasRoot || (planBusy && !samePlan);
      const formatBlocked = !hasRoot || busyState || planBusy;
      const planBusyText = planBusy
        ? '当前计划正在' + stateTextOf(main.state) + '（' + main.state + '）：换计划会把它挪进 archive/，先停再洗。'
        : '';
      const loadTitle = !hasRoot ? NO_ROOT_TEXT : loadBlocked ? planBusyText : '把它原样放进工作区的 round-loop/plan.md';
      const formatTitle = !hasRoot
        ? NO_ROOT_TEXT
        : busyState
          ? '这份文档正在跑（' + pickCheck.state + '），先停再洗。'
          : planBusy
            ? planBusyText
            : '先预览，再确认写入工作区的 round-loop/plan.md';
      return h(
        'div',
        { style: styles.innerCard },
        h('strong', { style: { fontSize: 12 } }, pickCheck.passed ? '格式符合，可以使用' : '格式不符合，需要格式化'),
        h('div', { style: styles.mono }, pickCheck.doc || ''),
        pickCheck.passed ? null : renderProblems(pickCheck.problems, pickCheck.warnings),
        hasRoot ? null : h('div', { style: styles.muted }, NO_ROOT_TEXT),
        busyState
          ? h('div', { style: styles.muted }, '这份文档正在跑（' + pickCheck.state + '），格式化先禁用，先停再洗。')
          : null,
        planBusy ? h('div', { style: styles.muted }, planBusyText) : null,
        pickCheck.next ? h('div', { style: styles.muted }, '下一步：' + pickCheck.next) : null,
        h(
          'div',
          { style: styles.row },
          pickCheck.passed
            ? h(
                'button',
                {
                  type: 'button',
                  style: styles.primary,
                  disabled: busy || loadBlocked,
                  title: loadTitle,
                  onClick: () => loadPicked(pickCheck.doc),
                },
                '加载这份文档',
              )
            : h(
                'button',
                {
                  type: 'button',
                  style: styles.button,
                  disabled: busy || formatBlocked,
                  title: formatTitle,
                  onClick: () => previewCopy([], pickCheck.doc),
                },
                '格式化',
              ),
          h(
            'button',
            { type: 'button', style: styles.button, disabled: busy, onClick: () => runPickCheck(pickCheck.doc) },
            '重新校验',
          ),
        ),
      );
    };

    const renderPickCopy = () => {
      if (!pickCopy) return null;
      const items = pickCopy.itemsText ?? '';
      return h(
        'div',
        { style: styles.innerCard },
        h('strong', { style: { fontSize: 12 } }, '格式化到 round-loop/plan.md'),
        pickCopy.phase === 'loading' ? h('div', { style: styles.muted }, '正在生成预览…') : null,
        pickCopy.target && pickCopy.phase !== 'loading'
          ? h('div', { style: styles.mono }, '目标：' + pickCopy.target)
          : null,
        pickCopy.text ? h('pre', { style: styles.pre }, pickCopy.text) : null,
        pickCopy.phase === 'need-items'
          ? h(
              'div',
              { style: styles.column },
              h('div', { style: styles.label }, '清单：一行一项，已经做完的用 - [x] 开头'),
              h('textarea', {
                style: styles.textarea,
                value: items,
                placeholder: '- [ ] 第一件事\n- [x] 已经做完的那件',
                onChange: (event) =>
                  setPickCopy((current) => (current ? { ...current, itemsText: event.target.value } : current)),
              }),
            )
          : null,
        pickCopy.phase === 'need-items' || pickCopy.phase === 'preview'
          ? h(
              'div',
              { style: styles.row },
              pickCopy.phase === 'need-items'
                ? h(
                    'button',
                    {
                      type: 'button',
                      style: styles.primary,
                      disabled: busy,
                      onClick: () => {
                        const parsed = parseItems(items);
                        if (parsed.length === 0) {
                          setError('先写一条清单：一行一项。');
                          return;
                        }
                        return previewCopy(parsed, pickCopy.source);
                      },
                    },
                    '用这份清单预览',
                  )
                : h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: confirmCopy }, '确认生成'),
              h(
                'button',
                { type: 'button', style: styles.button, disabled: busy, onClick: () => setPickCopy(null) },
                '取消',
              ),
            )
          : null,
        pickCopy.phase === 'done'
          ? h(
              'div',
              { style: styles.column },
              h('div', { style: styles.mono }, pickCopy.target || ''),
              pickCopy.check
                ? h(
                    'div',
                    { style: pickCopy.check.ok ? styles.muted : styles.error },
                    pickCopy.check.ok ? '副本校验通过（退出码 0）。' : '副本校验没过，先按问题修。',
                  )
                : null,
              // 复检没过：逐条列出问题，面板不把这份计划当成已加载，也不给第二次「加载这份文档」。
              pickCopy.check && !pickCopy.check.ok
                ? renderProblems(pickCopy.check.problems, pickCopy.check.warnings)
                : null,
              pickCopy.backup ? h('div', { style: styles.mono }, '最近一份备份：' + pickCopy.backup) : null,
              h(
                'div',
                { style: styles.row },
                h(
                  'button',
                  { type: 'button', style: styles.button, disabled: busy, onClick: () => setPickCopy(null) },
                  '知道了',
                ),
              ),
            )
          : null,
        pickCopy.phase === 'error'
          ? h(
              'div',
              { style: styles.row },
              h('span', { style: styles.muted }, '源文件一个字节都没改。'),
              h('span', { style: { flex: 1 } }),
              h('button', { type: 'button', style: styles.button, onClick: () => setPickCopy(null) }, '知道了'),
            )
          : null,
      );
    };

    const renderPickDialog = () =>
      h(
        'div',
        { style: styles.overlay, onClick: () => requestClose('pick') },
        h(
          'div',
          { style: styles.dialog, 'data-rl-dialog': '1', onClick: (event) => event?.stopPropagation?.() },
          h(
            'div',
            { style: styles.row },
            h('strong', { style: styles.sectionTitle }, '选择文档'),
            h('span', { style: styles.badge }, snapshot?.workspaceName || '还没有工作区'),
          ),
          h('div', { style: styles.muted }, '计划固定放在工作区的 round-loop/plan.md；这里给的是要加载进来的那份文档。'),
          h('input', {
            style: styles.input,
            'data-rl-focus': '1',
            placeholder: '任务文档的绝对路径',
            value: pickPath,
            spellCheck: false,
            onChange: (event) => setPickPath(event.target.value),
          }),
          h(
            'div',
            { style: styles.row },
            h(
              'button',
              {
                type: 'button',
                style: styles.button,
                disabled: busy || snapshot?.dialogAvailable === false,
                title:
                  snapshot?.dialogAvailable === false
                    ? '这台宿主没有原生文件对话框：在路径框里手填绝对路径。'
                    : '打开系统文件对话框（只列 .md）',
                onClick: browse,
              },
              '浏览…',
            ),
            h(
              'button',
              { type: 'button', style: styles.button, disabled: busy || !String(pickPath || '').trim(), onClick: () => runPickCheck(pickPath) },
              '检验',
            ),
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: styles.button, onClick: () => requestClose('pick') }, '关闭'),
          ),
          snapshot?.dialogAvailable === false
            ? h('div', { style: styles.muted }, '这台宿主没有原生文件对话框：在路径框里手填绝对路径。')
            : null,
          error ? h('div', { style: styles.error }, error) : null,
          message ? h('div', { style: styles.message }, message) : null,
          renderPickCheck(),
          renderPickCopy(),
        ),
      );

    // ---------- 新对话设置弹窗 ----------

    const renderTemplates = () => {
      const templates = Array.isArray(settingsView?.templates) ? settingsView.templates : [];
      const name = String(templateName || '').trim();
      return h(
        'div',
        { style: styles.details },
        h('div', { style: styles.label }, '模板'),
        h(
          'div',
          { style: styles.row },
          h(
            'select',
            {
              style: styles.select,
              value: templateId,
              onChange: (event) => setTemplateId(event?.target?.value ?? ''),
            },
            h('option', { value: '' }, '选一个模板'),
            ...templates.map((template) =>
              h(
                'option',
                { key: template.id, value: template.id },
                template.name + (settingsView?.defaultTemplateId === template.id ? '（默认）' : ''),
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !templateId,
              onClick: () =>
                templateAction({ action: 'save', doc: planPath, templateId }, '已套用模板：四项会话设置已写进这份计划。'),
            },
            '套用',
          ),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !templateId,
              onClick: () => templateAction({ action: 'set-default-template', id: templateId }, '默认模板已更新。'),
            },
            '设为默认',
          ),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !templateId,
              onClick: () => templateAction({ action: 'delete-template', id: templateId }, '模板已删除。'),
            },
            '删除',
          ),
        ),
        h(
          'div',
          { style: styles.row },
          h('input', {
            style: styles.input,
            placeholder: '模板名字（把当前四项存成模板）',
            value: templateName,
            onChange: (event) => setTemplateName(event.target.value),
          }),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !name,
              onClick: () => templateAction({ action: 'save-template', name, session: sessionDraft }, '模板「' + name + '」已存下。'),
            },
            '存为模板',
          ),
        ),
        h('div', { style: styles.muted }, '默认模板只给「没保存过设置」的计划用；已经保存过设置的计划不会被改写。'),
      );
    };

    const renderSettingsDialog = () => {
      const catalogs = settingsView?.catalogs || {};
      const providers = Array.isArray(catalogs.providers) ? catalogs.providers : [];
      const presets = Array.isArray(catalogs.presets) ? catalogs.presets : [];
      const efforts = effortsOf(settingsView?.modelInfo);
      const planInfo = settingsView?.plan || null;
      const sourceText = planInfo ? SESSION_FROM_TEXT[planInfo.from] || planInfo.from : '';
      const models = modelOptionsOf(catalogs, sessionDraft.provider);
      const providerLabel = sessionDraft.provider
        ? providers.find((entry) => String(entry.id) === sessionDraft.provider)?.name || sessionDraft.provider
        : '跟随宿主默认';
      return h(
        'div',
        { style: styles.overlay, onClick: () => requestClose('settings') },
        h(
          'div',
          { style: styles.dialog, 'data-rl-dialog': '1', onClick: (event) => event?.stopPropagation?.() },
          h(
            'div',
            { style: styles.row },
            h('strong', { style: styles.sectionTitle }, '新对话设置'),
            main ? h('span', { style: styles.badge }, '第 ' + (main.round ?? 0) + ' 轮 · ' + stateTextOf(main.state)) : null,
            planInfo ? h('span', { style: styles.badge }, sourceText) : null,
          ),
          h('div', { style: styles.muted }, '名单全部来自当前 DSH 宿主；留空就跟随宿主默认。保存只写 ~/.dsh/round-loop/，不改 plan.md。'),
          h(
            Field,
            { label: '对话模式' },
            h(
              'select',
              { style: styles.select, 'data-rl-focus': '1', value: sessionDraft.preset, disabled: busy, onChange: changeSession('preset') },
              h('option', { value: '' }, '跟随宿主默认'),
              ...presets.map((preset) =>
                h(
                  'option',
                  { key: preset.id, value: preset.id, disabled: Boolean(preset.broken) },
                  preset.name + (preset.isDefault ? '（宿主默认）' : '') + (preset.broken ? '（不可用：' + preset.broken + '）' : ''),
                ),
              ),
            ),
          ),
          catalogs.presetError ? h('div', { style: styles.muted }, catalogs.presetError) : null,
          h(
            Field,
            { label: '运营商' },
            h(
              'select',
              { style: styles.select, value: sessionDraft.provider, disabled: busy, onChange: changeSession('provider') },
              h('option', { value: '' }, '跟随宿主默认'),
              ...providers.map((provider) => h('option', { key: provider.id, value: provider.id }, provider.name)),
            ),
          ),
          h(
            Field,
            { label: '模型' },
            h(
              'select',
              {
                style: styles.select,
                value: sessionDraft.model,
                disabled: busy,
                onChange: (event) => {
                  const value = event?.target?.value ?? '';
                  const found = models.find((entry) => entry.id === value);
                  setSessionEdit((current) => ({
                    ...(current || {}),
                    model: value,
                    provider: found ? found.provider : (current || {}).provider || '',
                  }));
                },
              },
              h('option', { value: '' }, '跟随宿主默认'),
              ...models.map((model) =>
                h(
                  'option',
                  { key: model.provider + '/' + model.id, value: model.id },
                  (sessionDraft.provider ? '' : model.providerName + ' / ') + model.name,
                ),
              ),
            ),
          ),
          !sessionDraft.provider && sessionDraft.model ? h('div', { style: styles.muted }, '运营商：' + providerLabel) : null,
          h(
            Field,
            { label: '思考强度' },
            h(
              'select',
              { style: styles.select, value: sessionDraft.effort, disabled: busy, onChange: changeSession('effort') },
              h('option', { value: '' }, sessionDraft.model ? '跟随模型默认' : '先选模型'),
              ...efforts.map((effort) => h('option', { key: effort.id, value: effort.id }, effort.name)),
            ),
          ),
          settingsView?.modelInfo?.error
            ? h('div', { style: styles.muted }, settingsView.modelInfo.error)
            : sessionDraft.model && efforts.length === 0
              ? h('div', { style: styles.muted }, '这个模型没有宿主提供的思考强度。')
              : null,
          catalogs.providerError ? h('div', { style: styles.muted }, catalogs.providerError) : null,
          planInfo?.doc
            ? h('div', { style: styles.muted, 'data-rl-open-prefix': '1' }, OPEN_PREFIX_HINT + '当前计划：' + planInfo.doc)
            : null,
          h(Field, { label: '开场句' }, h('textarea', { style: styles.textarea, value: draft.open, onChange: changeDraft('open') })),
          h(Field, { label: '收尾句' }, h('textarea', { style: styles.textarea, value: draft.close, onChange: changeDraft('close') })),
          h(
            'details',
            { style: styles.details },
            h('summary', { style: styles.summary }, '更多：颗粒度 / 终验命令 / 轮数上限 / 等待超时 / 模板'),
            h(
              Field,
              { label: '颗粒度' },
              h('input', {
                style: styles.input,
                value: draft.granularity,
                placeholder: '一句话，例如：一次 1–2 个 change',
                onChange: changeDraft('granularity'),
              }),
            ),
            h(
              Field,
              { label: '终验命令' },
              h('input', {
                style: styles.input,
                value: draft.gate,
                placeholder: '例如：pnpm test（清单清空后才跑）',
                onChange: changeDraft('gate'),
              }),
            ),
            h(
              Field,
              { label: '轮数上限' },
              h('input', { style: styles.input, type: 'number', min: 1, value: draft.maxRounds, onChange: changeDraft('maxRounds') }),
            ),
            h(
              Field,
              { label: '等待超时（分钟）' },
              h('input', {
                style: styles.input,
                type: 'number',
                min: 1,
                value: draft.waitTimeoutMinutes,
                onChange: changeDraft('waitTimeoutMinutes'),
              }),
            ),
            h(
              'div',
              { style: styles.muted },
              '这一轮写完 wait 之后最多等这么久，超了就停（wait-timeout）。终验命令的执行权限等于你的权限。',
            ),
            renderTemplates(),
          ),
          !settingsReady ? h('div', { style: styles.muted }, '正在读这份计划的设置…读到才能保存（现在保存会把四项会话设置写空）。') : null,
          settingsError ? h('div', { style: styles.error }, settingsError) : null,
          error ? h('div', { style: styles.error }, error) : null,
          message ? h('div', { style: styles.message }, message) : null,
          confirmDiscard
            ? h(
                'div',
                { style: styles.row },
                h('span', { style: styles.error }, '有未保存的改动，确定关掉？'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: styles.danger,
                    onClick: () => closeNow('settings'),
                  },
                  '放弃改动并关闭',
                ),
                h('button', { type: 'button', style: styles.button, onClick: () => setConfirmDiscard(false) }, '继续编辑'),
              )
            : h(
                'div',
                { style: styles.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: styles.primary,
                    disabled: busy || !planLoaded || !settingsReady,
                    title: settingsReady ? '写 ~/.dsh/round-loop/，不改 plan.md' : '正在读这份计划的设置…',
                    onClick: saveSettings,
                  },
                  '保存',
                ),
                h('span', { style: { flex: 1 } }),
                h('button', { type: 'button', style: styles.button, onClick: () => requestClose('settings') }, '关闭'),
              ),
        ),
      );
    };

    // ---------- 工作时间弹窗（第三个弹窗，与「新对话设置」分开） ----------

    const renderScheduleDialog = () => {
      const view = settingsView?.scheduleView || null;
      // 老 Host：/settings 里根本没有 schedule 字段。说清楚，别让人以为保存失败了。
      const unsupported = Boolean(settingsView) && !Object.prototype.hasOwnProperty.call(settingsView, 'schedule');
      const textarea = (key, placeholder) =>
        h('textarea', {
          style: styles.textarea,
          value: scheduleDraft[key],
          placeholder,
          disabled: busy,
          spellCheck: false,
          'data-rl-schedule': key,
          onChange: changeSchedule(key),
        });
      return h(
        'div',
        { style: styles.overlay, onClick: () => requestClose('schedule') },
        h(
          'div',
          { style: styles.dialog, 'data-rl-dialog': '1', onClick: (event) => event?.stopPropagation?.() },
          h('div', { style: styles.row }, h('strong', { style: styles.sectionTitle }, '工作时间')),
          h(
            'div',
            { style: styles.muted },
            '全局一份，所有计划共用；保存只写 ~/.dsh/round-loop/settings.json，不改 plan.md。' +
              '窗口一行一个：起点算在窗口内、终点算在窗口外；00:00-24:00 是整天，跨夜拆成两条。',
          ),
          h(
            'label',
            { style: styles.row },
            h('input', {
              type: 'checkbox',
              'data-rl-focus': '1',
              'data-rl-schedule': 'enabled',
              checked: Boolean(scheduleDraft.enabled),
              disabled: busy,
              onChange: changeSchedule('enabled'),
            }),
            h('span', { style: styles.label }, '启用工作时间表（关掉 = 任何时刻都可以开）'),
          ),
          h(Field, { label: '工作日' }, textarea('workday', '一行一个，例如 12:00-13:50')),
          h(Field, { label: '周末' }, textarea('weekend', '一行一个；空着 = 周末不跑')),
          h(Field, { label: '节假日' }, textarea('holiday', '一行一个，例如 00:00-24:00')),
          h(Field, { label: '节假日日期（YYYY-MM-DD，一行一个）' }, textarea('holidayDates', '例如 2027-01-01')),
          h(
            'div',
            { style: styles.innerCard, 'data-rl-schedule-summary': '1' },
            h('div', { style: styles.label }, '现在'),
            h('div', { style: styles.muted }, scheduleSummaryText(view)),
          ),
          unsupported
            ? h('div', { style: styles.muted }, '这个 Host 还不支持工作时间表（面板与 Host 半身版本不一致）：保存会失败，插件照常跑。')
            : null,
          settingsError ? h('div', { style: styles.error }, settingsError) : null,
          error ? h('div', { style: styles.error }, error) : null,
          message ? h('div', { style: styles.message }, message) : null,
          confirmDiscard
            ? h(
                'div',
                { style: styles.row },
                h('span', { style: styles.error }, '有未保存的改动，确定关掉？'),
                h(
                  'button',
                  { type: 'button', style: styles.danger, onClick: () => closeNow('schedule') },
                  '放弃改动并关闭',
                ),
                h('button', { type: 'button', style: styles.button, onClick: () => setConfirmDiscard(false) }, '继续编辑'),
              )
            : h(
                'div',
                { style: styles.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: styles.primary,
                    disabled: busy,
                    title: '写 ~/.dsh/round-loop/settings.json，不改 plan.md',
                    onClick: saveSchedule,
                  },
                  '保存',
                ),
                h('span', { style: { flex: 1 } }),
                h('button', { type: 'button', style: styles.button, onClick: () => requestClose('schedule') }, '关闭'),
              ),
        ),
      );
    };

    // ---------- 外层：钉住行 + 可滚状态区 + 弹窗 ----------

    const planSummary = main ? '第 ' + (main.round ?? 0) + ' 轮 · ' + stateTextOf(main.state) : '';

    return h(
      'div',
      { style: styles.page },
      h(
        'div',
        { style: styles.pinned, 'data-rl-pinned': '1' },
        h('strong', { style: { fontSize: 14 } }, '轮次循环'),
        h('span', { style: styles.workspace, title: snapshot?.workspaceName || '', 'data-rl-workspace': '1' }, snapshot?.workspaceName || '（还没解析出工作区）'),
        // 工作时间是全局的一份：没有计划也要能点开、能保存。
        h('button', { type: 'button', style: styles.button, disabled: busy, onClick: openSchedule, 'data-rl-open-schedule': '1' }, '工作时间'),
        h('button', { type: 'button', style: styles.button, disabled: busy, onClick: openPick, 'data-rl-open-pick': '1' }, '选择文档'),
      ),
      h(
        'div',
        { style: styles.status, 'data-rl-status': '1' },
        error && !dialog ? h('div', { style: styles.error }, error) : null,
        message && !dialog ? h('div', { style: styles.message }, message) : null,
        renderStatusArea(),
        h(
          'div',
          { style: styles.row },
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !planLoaded,
              title: planLoaded ? '对话模式、运营商、模型、思考强度与两句话' : '还没有计划：先点「选择文档」',
              onClick: openSettings,
              'data-rl-open-settings': '1',
            },
            '新对话设置',
          ),
          h('span', { style: styles.muted }, planLoaded ? planSummary : '先选择文档，才能配置新对话'),
        ),
        h('div', { style: styles.muted }, '轮次状态只存在 plan.md 顶部；面板每次刷新都重新读文件，没有第二份缓存。'),
      ),
      dialog === 'pick' ? renderPickDialog() : null,
      dialog === 'settings' ? renderSettingsDialog() : null,
      dialog === 'schedule' ? renderScheduleDialog() : null,
    );
  }

  return {
    // 右栏的服务是面板的唯一归宿：没有它就没有面板（ticker 在 Host 侧，不受影响）。
    inject: ['slots', 'sidebarRightTabs'],
    apply(ctx) {
      return mount(ctx, { Panel });
    },
  };
}

/**
 * 两段式注册：页签类型 + body。每一条各自兜底，失败只丢面板。
 * @param {object} ctx - 客户端上下文（slots / sidebarRightTabs / effect）。
 * @param {{Panel?: Function}} options - body 组件。
 * @returns {() => void} 清理函数；永远不抛。
 */
function mount(ctx, options = {}) {
  const stops = [];
  const cleanup = () => {
    for (const stop of stops.splice(0)) {
      try {
        stop?.();
      } catch {}
    }
  };
  try {
    const slots = ctx?.slots;
    if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
      reportClientError('slots', new Error('客户端没有可用的 slots 服务'));
      return cleanup;
    }
    const tabs = ctx?.sidebarRightTabs;
    if (!tabs || typeof tabs.register !== 'function') {
      reportClientError('sidebarRightTabs', new Error('这台宿主没有右侧边栏页签注册表；面板不出现，ticker 不受影响'));
      return cleanup;
    }
    // 有 ctx.effect 就交给它的生命周期；没有（测试里的假 ctx）就自己收着返回。
    const effect = (run, label) => {
      try {
        if (typeof ctx.effect === 'function') {
          ctx.effect(run, label);
          return;
        }
        const value = run();
        if (typeof value === 'function') stops.push(value);
      } catch (error) {
        reportClientError('effect:' + label, error);
      }
    };
    // ① 页签类型：id / kind / title / 指南卡片。
    effect(() => tabs.register(tabDefinition()), 'tab-type');
    // ② body：进 sidebar.right.pane.tab，key 是类型 id；会话由 inject 送进来。
    const Body = options.Panel;
    effect(
      () =>
        slots.inject('sidebar.right.pane.tab', () =>
          (() => {
            try {
              return slots.register(
                {
                  name: 'sidebar.right.pane.tab',
                  key: TAB_ID,
                  inject: (sessionId, actions) => ({ sessionId, actions }),
                },
                Body,
              );
            } catch (error) {
              reportClientError('register:sidebar.right.pane.tab', error);
              return undefined;
            }
          })(),
        ),
      'tab-body',
    );
  } catch (error) {
    reportClientError('mount', error);
  }
  return cleanup;
}

// 浏览器里挂进 DSH 的模块表；Node 里把纯函数交给测试，绝不碰 window。
(function register() {
  try {
    const loader = typeof window === 'object' && window ? window.__ModuleLoader__ : null;
    if (loader && typeof loader.load === 'function') {
      loader.load({
        id: 'dsh-round-loop',
        factory(require) {
          try {
            return createPlugin(require);
          } catch (error) {
            reportClientError('factory', error);
            return { apply() {} };
          }
        },
      });
    }
  } catch (error) {
    reportClientError('register', error);
  }
})();

try {
  globalThis.__ROUND_LOOP_CLIENT__ = {
    createPlugin,
    mount,
    describeError,
    reportClientError,
    tabDefinition,
    clearLegacySelection,
    parseItems,
    itemsText,
    sessionOf,
    planConfigOf,
    effortsOf,
    modelOptionsOf,
    samePath,
    normalizePathText,
    mainActionOf,
    stateTextOf,
    dirtyOf,
    scheduleDraftOf,
    scheduleDirtyOf,
    scheduleSummaryText,
    BUILD,
    TAB_ID,
    TAB_KIND,
    LEGACY_KEYS,
    LEGACY_PREFIX,
    STATE_TEXT,
    SESSION_FROM_TEXT,
    BUSY_STATES,
  };
} catch {
  // 没有 globalThis 就不给测试留后门，不影响浏览器
}
