// Web 半身：右侧边栏里的「轮次循环」页签。
//
// 入口只有右栏（设计 7）：会话标题栏右角的展开按钮 → 指南 → 轮次循环；不再注册中央整页（main），
// 也不再注册左栏图标（sidebar.panellist）。页签按会话隔离：每个会话一块自己的面板、自己的页签布局，
// 布局由右栏自己持久化，插件不存「面板开着没」。
//
// 两段式注册（宿主事实，见 design 的 Context）：
//   ① 页签类型进 ctx.sidebarRightTabs：{ id, kind, title, guide }；
//   ② body 进槽 sidebar.right.pane.tab，key 是类型 id；inject(sessionId, actions) 把会话送进组件。
//
// 信息层级（本版重排，规范「面板主要操作优先展示」）：
//   工作区 → 文档路径与只读校验 → 文档列表 → 当前文档与主要操作 → 新对话设置 → 任务指令。
//   开场句与收尾句常驻可见；颗粒度、终验命令、轮数上限收进次级设置区。
//
// 数据全部走 Host 的 /round-loop/api：工作区、文档列表、轮次状态、宿主目录都以 Host 读到的为准。
// 面板只记「这个会话选过哪个工作区、哪份文档」，键带 sessionId（决策 4）。
//
// 启动纪律：客户端半身只要有一个异常逃出 apply，DSH 的 web boot 就判整页失败。
// 所以每一条注册都单独兜住，失败只记日志 + 上报 Host，绝不向外抛。

const BASE = '/round-loop/api';
const BUILD = '0.2.0';
const TAB_ID = 'dsh-round-loop';
const TAB_KIND = 'round-loop';
const LEGACY_DOC_KEY = 'dsh-round-loop:doc';
const SELECTION_PREFIX = 'dsh.round-loop.panel.v1.';

const STATE_TEXT = {
  ready: '排队等开跑',
  running: '跑着',
  worked: '活干完了，等收尾',
  closing: '收尾中',
  done: '做完了',
  blocked: '停住了',
};

const ROOT_FROM_TEXT = {
  panel: '面板选的',
  session: '跟着当前对话',
  none: '还没有工作区',
};

const SESSION_FROM_TEXT = {
  plan: '这份计划保存的',
  template: '来自模板',
  default: '默认模板',
  none: '跟随宿主默认',
};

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

// ---------- 按会话记住的选择（决策 4） ----------

function storage() {
  try {
    if (typeof window !== 'undefined' && window && window.localStorage) return window.localStorage;
  } catch {}
  return null;
}

/** 选择键带 sessionId：切对话换页签时各是各的。 */
function selectionKey(sessionId) {
  return SELECTION_PREFIX + (String(sessionId ?? '') || 'unknown');
}

function readSelection(sessionId) {
  const store = storage();
  if (!store) return { stored: false, root: '', doc: '' };
  try {
    const raw = store.getItem(selectionKey(sessionId));
    if (!raw) return { stored: false, root: '', doc: '' };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { stored: false, root: '', doc: '' };
    return { stored: true, root: String(parsed.root ?? ''), doc: String(parsed.doc ?? '') };
  } catch {
    return { stored: false, root: '', doc: '' };
  }
}

function writeSelection(sessionId, value) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(
      selectionKey(sessionId),
      JSON.stringify({ root: String(value?.root ?? ''), doc: String(value?.doc ?? '') }),
    );
  } catch {
    // 存不了就算了，下一次手选
  }
}

function readLegacyDoc() {
  const store = storage();
  if (!store) return '';
  try {
    return String(store.getItem(LEGACY_DOC_KEY) || '');
  } catch {
    return '';
  }
}

/** 第一次打开：有本会话的选择就用它；没有就把旧键升级成 panel.v1.<sessionId>（只读一次，不删旧键）。 */
function initialSelection(sessionId) {
  const stored = readSelection(sessionId);
  if (stored.stored) return { root: stored.root, doc: stored.doc };
  const upgraded = { root: '', doc: readLegacyDoc() };
  writeSelection(sessionId, upgraded);
  return upgraded;
}

// ---------- 纯函数：面板逻辑里能单测的那几块 ----------
//
// 这些函数不碰 React、不碰 fetch：面板自己的规矩（路径比较、设置载荷）都在这里，
// 测试直接调它们，不需要 DOM。

function normalizePathText(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').replace(/\/+$/, '');
}

/** 两个工作区路径是不是同一个（浏览器不知道宿主是什么系统，按大小写不敏感比较）。 */
function samePath(left, right) {
  const a = normalizePathText(left).toLowerCase();
  const b = normalizePathText(right).toLowerCase();
  return Boolean(a) && a === b;
}

/**
 * 选区清理：手动选的工作区必须还在宿主登记表里，否则回到「跟随当前对话」。
 * 旧版面板存下来的任意目录路径就在这里被丢掉（设计 1 的 Migration）。
 */
function sanitizeSelection(selection, workspaces) {
  const root = String(selection?.root ?? '');
  const doc = String(selection?.doc ?? '');
  if (!root) return { root: '', doc };
  const found = (workspaces || []).find((workspace) => samePath(workspace?.path, root));
  return { root: found ? String(found.path ?? root) : '', doc };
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
          '盯着一份任务文档的一轮：工作区、只读校验、格式化副本、当前状态与新对话设置。',
      },
    ],
  };
}

function createPlugin(require) {
  const React = require('react');
  const h = React.createElement;
  const { useCallback, useEffect, useState } = React;

  const styles = {
    page: { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, height: '100%', overflow: 'auto' },
    card: { border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.24))', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 },
    innerCard: { border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.24))', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--dsw-alias-bg-secondary, transparent)' },
    row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    column: { display: 'flex', flexDirection: 'column', gap: 6 },
    label: { fontSize: 12, opacity: 0.7, minWidth: 58 },
    input: { flex: 1, minWidth: 120, width: '100%', boxSizing: 'border-box', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit' },
    select: { flex: 1, minWidth: 120, width: '100%', boxSizing: 'border-box', padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit' },
    textarea: { width: '100%', boxSizing: 'border-box', minHeight: 56, padding: '7px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit', resize: 'vertical' },
    button: { padding: '5px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
    primary: { padding: '5px 10px', borderRadius: 6, border: '1px solid transparent', background: 'var(--dsw-alias-brand-primary, #2f6fed)', color: '#fff', cursor: 'pointer', font: 'inherit' },
    error: { color: 'var(--dsw-alias-state-error, #d95050)', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
    message: { fontSize: 12, whiteSpace: 'pre-wrap', opacity: 0.85 },
    badge: { fontSize: 11, padding: '1px 7px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))' },
    muted: { opacity: 0.65, fontSize: 12 },
    mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12, wordBreak: 'break-all' },
    pre: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 11, opacity: 0.9 },
    list: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 },
    listItem: { margin: 0, padding: 0 },
    rowButton: { width: '100%', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 3, padding: '6px 8px', borderRadius: 8, border: '1px solid transparent', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
    rowSelected: { border: '1px solid var(--dsw-alias-brand-primary, #2f6fed)', background: 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.06))' },
    details: { borderTop: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.2))', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 },
    summary: { cursor: 'pointer', fontSize: 12, opacity: 0.8 },
    sectionTitle: { fontSize: 13 },
  };

  function Field({ label, children }) {
    return h('div', { style: styles.column }, h('span', { style: styles.label }, label), children);
  }

  function Panel({ sessionId = '' }) {
    const [selection, setSelection] = useState(() => initialSelection(sessionId));
    const [workspaces, setWorkspaces] = useState([]);
    const [list, setList] = useState({ root: '', rootFrom: '', rows: [], others: [] });
    const [draft, setDraft] = useState(null);
    const [sessionDraft, setSessionDraft] = useState(null);
    const [settingsView, setSettingsView] = useState(null);
    const [settingsError, setSettingsError] = useState('');
    const [templateId, setTemplateId] = useState('');
    const [templateName, setTemplateName] = useState('');
    const [pathDraft, setPathDraft] = useState('');
    const [pathCheck, setPathCheck] = useState(null);
    const [copy, setCopy] = useState(null);
    const [check, setCheck] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [revision, setRevision] = useState(0);

    // 选择按会话存：root 空串表示「跟着当前对话走」，由 Host 解析。
    useEffect(() => {
      writeSelection(sessionId, selection);
    }, [sessionId, selection.root, selection.doc]);

    const applyDocs = useCallback((payload) => {
      if (!payload) return;
      if (payload.ok === false) {
        if (payload.error) setError(String(payload.error));
        return;
      }
      setList({
        root: String(payload.root ?? ''),
        rootFrom: String(payload.rootFrom ?? ''),
        rows: Array.isArray(payload.rows) ? payload.rows : [],
        others: Array.isArray(payload.others) ? payload.others : [],
      });
    }, []);

    // 一次拿全：文档列表 + 工作区下拉；顺手把旧版存下来的非登记路径清掉。
    useEffect(() => {
      let cancelled = false;
      (async () => {
        try {
          const docs = await api(
            '/docs?sessionId=' + encodeURIComponent(sessionId) + '&root=' + encodeURIComponent(selection.root || ''),
          );
          if (cancelled) return;
          applyDocs(docs);
          setError('');
        } catch (failure) {
          if (!cancelled) setError(describeError(failure));
        }
        try {
          const payload = await api('/workspaces?sessionId=' + encodeURIComponent(sessionId));
          if (cancelled) return;
          const rows = Array.isArray(payload?.workspaces) ? payload.workspaces : [];
          setWorkspaces(rows);
          setSelection((current) => sanitizeSelection(current, rows));
        } catch {
          // 工作区下拉拿不到就只留「跟着当前对话」一项，不把整块面板判成故障。
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [sessionId, selection.root, revision, applyDocs]);

    // 列表走一条 SSE：每 2 秒一帧 { root, rootFrom, rows, others }。
    useEffect(() => {
      if (typeof window === 'undefined' || typeof window.EventSource !== 'function') return undefined;
      let source;
      try {
        source = new window.EventSource(
          BASE + '/events?sessionId=' + encodeURIComponent(sessionId) + '&root=' + encodeURIComponent(selection.root || ''),
        );
      } catch (failure) {
        reportClientError('events', failure);
        return undefined;
      }
      source.onmessage = (event) => {
        try {
          applyDocs(JSON.parse(event.data));
        } catch (failure) {
          reportClientError('events:parse', failure);
        }
      };
      source.onerror = () => {
        // 断开就退回手动刷新，不刷屏报错。
      };
      return () => {
        try {
          source.close();
        } catch {}
      };
    }, [sessionId, selection.root, revision, applyDocs]);

    const selectedRow =
      list.rows.find((row) => row.doc === selection.doc) ||
      list.others.find((row) => row.doc === selection.doc) ||
      null;
    const selectedDoc = selectedRow ? selectedRow.doc : '';

    // 什么都没选时自动接管第一份；只补一次，不覆盖人已经选过的那一份。
    useEffect(() => {
      if (selection.doc) return;
      const first = list.rows[0] || list.others[0];
      if (first) setSelection((current) => (current.doc ? current : { ...current, doc: first.doc }));
    }, [list, selection.doc]);

    // 换一份文档才重置草稿与两个动作区；轮询刷新不打断正在编辑的配置。
    useEffect(() => {
      const row =
        list.rows.find((entry) => entry.doc === selection.doc) ||
        list.others.find((entry) => entry.doc === selection.doc) ||
        null;
      setDraft(row ? planConfigOf(row.config) : null);
      setSessionDraft(row ? sessionOf(row.config) : null);
      setCopy(null);
      setCheck(null);
      setMessage('');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedDoc]);

    // 宿主目录 + 模板 + 这份计划的设置视图。provider/model 变化时顺带取该模型的思考强度。
    useEffect(() => {
      let cancelled = false;
      (async () => {
        try {
          const payload = await api(
            '/settings?doc=' +
              encodeURIComponent(selectedDoc || '') +
              '&provider=' +
              encodeURIComponent(String(sessionDraft?.provider || '')) +
              '&model=' +
              encodeURIComponent(String(sessionDraft?.model || '')),
          );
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
    }, [selectedDoc, revision, sessionDraft?.provider, sessionDraft?.model, sessionId]);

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

    const runAction = useCallback(
      async (action, extra = {}, options = {}) => {
        const doc = options.doc !== undefined ? options.doc : selectedDoc;
        if (!doc) {
          setError('先点一份文档。');
          return null;
        }
        setBusy(true);
        setError('');
        if (!options.quiet) setMessage('');
        try {
          const payload = await post({ action, doc, ...extra });
          if (payload?.text && !options.quiet) setMessage(String(payload.text));
          if (payload?.error) setError(String(payload.error));
          return payload;
        } catch (failure) {
          setError(describeError(failure));
          return null;
        } finally {
          setBusy(false);
        }
      },
      [selectedDoc, post],
    );

    const runSimpleAction = useCallback(
      async (action) => {
        const payload = await runAction(action, action === 'start' ? { config: planConfigOf(draft || selectedRow?.config) } : {});
        if (payload?.ok) refresh();
      },
      [runAction, draft, selectedRow, refresh],
    );

    const runCheck = useCallback(async () => {
      setCheck({ phase: 'loading' });
      const payload = await runAction('check', {}, { quiet: true });
      if (!payload) {
        setCheck(null);
        return;
      }
      setCheck({
        phase: 'done',
        passed: Boolean(payload.passed),
        text: String(payload.text || ''),
        problems: Array.isArray(payload.problems) ? payload.problems : [],
        warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
        next: String(payload.next || ''),
      });
    }, [runAction]);

    // 只读校验一个路径：状态与问题都进 pathCheck，不登记任何东西。
    const runPathCheck = useCallback(
      async (doc) => {
        const target = String(doc || '').trim();
        if (!target) return;
        setPathCheck({ phase: 'loading', doc: target });
        try {
          const payload = await post({ action: 'check', doc: target });
          setPathCheck({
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
          setPathCheck({ phase: 'error', doc: target, text: describeError(failure) });
        }
      },
      [post],
    );

    // 路径输入：只读校验。400ms 防抖 + 取消，不登记任何东西。
    useEffect(() => {
      const value = String(pathDraft || '').trim();
      if (!value) {
        setPathCheck(null);
        return undefined;
      }
      const absolute = /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\');
      if (!absolute) {
        setPathCheck({ phase: 'idle', doc: value, text: '要一个绝对路径，例如 C:\\docs\\plan.md' });
        return undefined;
      }
      let cancelled = false;
      setPathCheck({ phase: 'loading', doc: value });
      const timer = setTimeout(() => {
        if (cancelled) return;
        runPathCheck(value);
      }, 400);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [pathDraft, runPathCheck]);

    const registerDoc = useCallback(
      async (doc) => {
        const target = String(doc || '').trim();
        if (!target) return null;
        setBusy(true);
        setError('');
        try {
          const payload = await post({ action: 'register', doc: target });
          if (payload?.ok) {
            setSelection((current) => ({ ...current, doc: target }));
            setPathDraft('');
            setPathCheck(null);
            setCopy(null);
            setMessage(String(payload.text || '已使用这份文档。'));
            refresh();
          } else {
            setError(String(payload?.text || payload?.error || '这份文档没有通过校验，不能登记。'));
          }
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

    const previewCopy = useCallback(
      async (items, sourceDoc) => {
        const source = String(sourceDoc || selectedDoc || '').trim();
        if (!source) {
          setError('先选一份文档，或粘一个绝对路径。');
          return;
        }
        setError('');
        setCopy({ phase: 'loading', source });
        try {
          const payload = await post({
            action: 'format-copy',
            doc: source,
            // 落点是「当前工作区/round-loop/plan.md」：把解析出来的工作区一起带上。
            root: String(list.root || selection.root || ''),
            dryRun: true,
            items: items || [],
          });
          if (payload?.reason === 'need-items') {
            setCopy({ phase: 'need-items', source, text: String(payload.text || ''), itemsText: itemsText(items) });
            return;
          }
          if (!payload?.ok) {
            setCopy({ phase: 'error', source, text: String(payload?.text || '预览没成功。') });
            return;
          }
          setCopy({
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
          setCopy({ phase: 'error', source, text: describeError(failure) });
        }
      },
      [post, selectedDoc, list.root, selection.root],
    );

    const confirmCopy = useCallback(async () => {
      const current = copy;
      if (!current || current.phase !== 'preview') return;
      setBusy(true);
      setError('');
      try {
        const payload = await post({
          action: 'format-copy',
          doc: current.source,
          root: String(list.root || selection.root || ''),
          items: current.items || [],
          expectSourceHash: current.sourceHash,
        });
        if (!payload?.ok) {
          setCopy({ ...current, phase: 'error', text: String(payload?.text || '没生成副本。') });
          return;
        }
        setCopy({
          phase: 'done',
          source: current.source,
          target: String(payload.target || ''),
          canUse: Boolean(payload.canUse),
          check: payload.check,
          text: String(payload.text || ''),
        });
        refresh();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [copy, post, refresh, list.root, selection.root]);

    const savePlan = useCallback(async () => {
      if (!draft) return;
      const payload = await runAction('save', { config: planConfigOf(draft) });
      if (payload?.ok) refresh();
    }, [draft, runAction, refresh]);

    const saveSession = useCallback(
      async (options = {}) => {
        if (!selectedDoc || !sessionDraft) return;
        const payload = await runAction(
          'save',
          options.templateId ? { templateId: options.templateId } : { session: sessionDraft },
        );
        if (payload?.ok && payload.config) {
          setSessionDraft(sessionOf(payload.config));
          setTemplateId('');
          refresh();
        }
      },
      [selectedDoc, sessionDraft, runAction, refresh],
    );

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
          if (payload?.settings) {
            setSettingsView((current) => ({
              ...(current || {}),
              templates: payload.settings.templates,
              defaultTemplateId: payload.settings.defaultTemplateId,
            }));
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

    const saveAsTemplate = useCallback(async () => {
      const name = String(templateName || '').trim();
      if (!name) {
        setError('先给模板起个名字。');
        return;
      }
      const payload = await templateAction(
        { action: 'save-template', name, session: sessionDraft || sessionOf({}) },
        '模板「' + name + '」已保存。',
      );
      if (payload?.ok) setTemplateName('');
    }, [templateName, sessionDraft, templateAction]);

    const setDefaultTemplate = useCallback(async () => {
      if (!templateId) {
        setError('先在下拉里选一个模板。');
        return;
      }
      await templateAction({ action: 'set-default-template', id: templateId }, '默认模板已更新。');
    }, [templateId, templateAction]);

    const deleteTemplate = useCallback(async () => {
      if (!templateId) {
        setError('先在下拉里选一个模板。');
        return;
      }
      const payload = await templateAction({ action: 'delete-template', id: templateId }, '模板已删除。');
      if (payload?.ok) setTemplateId('');
    }, [templateId, templateAction]);

    const change = (key) => (event) => {
      const value = event?.target?.value ?? '';
      setDraft((current) => ({ ...(current || {}), [key]: value }));
    };

    const changeSession = (key) => (event) => {
      const value = event?.target?.value ?? '';
      setSessionDraft((current) => {
        const next = { ...(current || sessionOf({})), [key]: value };
        if (key === 'provider') next.model = '';
        return next;
      });
    };

    const stateText = (row) => {
      if (!row) return '没有状态块';
      if (row.ok === false) return '读不到';
      return STATE_TEXT[row.state] || (row.hasBlock === false ? '没有状态块' : row.state || '没有状态块');
    };

    /** Host 给的当前轮对照视图：文档阶段 + 会话阶段 + 对齐结果。没有就不画，不在面板里另推一份。 */
    const rowMonitor = (row) =>
      row && row.ok !== false && row.monitor && typeof row.monitor === 'object' ? row.monitor : null;

    const sessionLabelOf = (monitor) => String(monitor?.session?.label || '无当前会话');
    const sessionDetailOf = (monitor) => String(monitor?.session?.detail || '');
    const alignmentTextOf = (monitor) => String(monitor?.alignment?.text || '');
    const alignmentAttention = (monitor) => Boolean(monitor?.alignment?.attention);
    /** 未对齐 / 未知才用高对比色；正常运行沿用普通徽标。 */
    const alignmentBadgeStyle = (monitor) =>
      alignmentAttention(monitor) ? { ...styles.badge, color: 'var(--dsw-alias-state-error, #d95050)' } : styles.badge;

    const renderRow = (row, inOthers) =>
      h(
        'li',
        { key: row.doc, style: styles.listItem },
        h(
          'button',
          {
            type: 'button',
            onClick: () => setSelection((current) => ({ ...current, doc: row.doc })),
            style: { ...styles.rowButton, ...(row.doc === selectedDoc ? styles.rowSelected : {}) },
          },
          h(
            'div',
            { style: styles.row },
            row.ok ? h('span', { style: styles.badge }, '第 ' + (row.round ?? 0) + ' 轮') : h('span', { style: styles.badge }, '读不到'),
            h('span', { style: styles.badge }, stateText(row)),
            row.ok && rowMonitor(row)
              ? h('span', { style: styles.badge }, sessionLabelOf(rowMonitor(row)))
              : null,
            row.ok && rowMonitor(row)
              ? h('span', { style: alignmentBadgeStyle(rowMonitor(row)) }, alignmentTextOf(rowMonitor(row)))
              : null,
            row.ok ? h('span', { style: styles.badge }, '清单 ' + row.done + '/' + row.total) : null,
            row.ok && row.format !== 2 ? h('span', { style: styles.badge }, 'format: ' + (row.format ?? '?') + '（旧）') : null,
            h('span', { style: styles.mono }, inOthers ? row.doc : row.rel || row.name),
          ),
          row.ok && row.state === 'blocked' && row.reasonText
            ? h('div', { style: styles.error }, '停住：' + row.reasonText)
            : null,
          row.ok ? null : h('div', { style: styles.error }, row.error),
        ),
      );

    /**
     * 当前轮对照：文档阶段、对应会话、对齐结果三行。
     * 只读：这里没有自动停止 / 恢复 / 重试按钮，发现未对齐也只提示，等现有动作按原规则处理。
     */
    const renderMonitorCard = (row) => {
      const monitor = rowMonitor(row);
      if (!monitor) return null;
      const line = (label, value, style) =>
        h(
          'div',
          { style: styles.row, key: label },
          h('span', { style: styles.label }, label),
          h('span', { style: style || { fontSize: 12 } }, value),
        );
      const detail = sessionDetailOf(monitor);
      const sessionText = detail ? sessionLabelOf(monitor) + '（' + detail + '）' : sessionLabelOf(monitor);
      return h(
        'div',
        { style: styles.innerCard },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: { fontSize: 12 } }, '当前轮对照'),
          h('span', { style: styles.badge }, '第 ' + (monitor.round ?? 0) + ' 轮'),
        ),
        line('文档阶段', monitor.docStage?.text || stateText(row)),
        line('对应会话', sessionText),
        line('对齐结果', alignmentTextOf(monitor), alignmentAttention(monitor) ? styles.error : { fontSize: 12 }),
        monitor.alignment?.hint ? h('div', { style: styles.muted }, monitor.alignment.hint) : null,
        monitor.sampledAt ? h('div', { style: styles.muted }, '会话采样：' + monitor.sampledAt) : null,
      );
    };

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

    const renderCopy = () => {
      if (!copy) return null;
      const items = copy.itemsText ?? '';
      return h(
        'div',
        { style: styles.innerCard },
        h('strong', { style: { fontSize: 12 } }, '格式化副本'),
        copy.phase === 'loading' ? h('div', { style: styles.muted }, '正在生成预览…') : null,
        copy.target && copy.phase !== 'loading'
          ? h('div', { style: styles.mono }, '目标：' + copy.target)
          : null,
        copy.text ? h('pre', { style: styles.pre }, copy.text) : null,
        copy.phase === 'need-items'
          ? h(
              'div',
              { style: styles.column },
              h('div', { style: styles.label }, '清单：一行一项，已经做完的用 - [x] 开头'),
              h('textarea', {
                style: styles.textarea,
                value: items,
                placeholder: '- [ ] 第一件事\n- [x] 已经做完的那件',
                onChange: (event) =>
                  setCopy((current) => (current ? { ...current, itemsText: event.target.value } : current)),
              }),
            )
          : null,
        copy.phase === 'need-items' || copy.phase === 'preview'
          ? h(
              'div',
              { style: styles.row },
              copy.phase === 'need-items'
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
                        previewCopy(parsed, copy.source);
                      },
                    },
                    '用这份清单预览',
                  )
                : h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: confirmCopy }, '确认生成副本'),
              h(
                'button',
                { type: 'button', style: styles.button, disabled: busy, onClick: () => setCopy(null) },
                '取消',
              ),
            )
          : null,
        copy.phase === 'done'
          ? h(
              'div',
              { style: styles.column },
              h('div', { style: styles.mono }, copy.target || ''),
              copy.check
                ? h(
                    'div',
                    { style: copy.check.ok ? styles.muted : styles.error },
                    copy.check.ok ? '副本校验通过（退出码 0）。' : '副本校验没过，先按问题修。',
                  )
                : null,
              h(
                'div',
                { style: styles.row },
                copy.canUse
                  ? h(
                      'button',
                      {
                        type: 'button',
                        style: styles.primary,
                        disabled: busy,
                        onClick: () => registerDoc(copy.target),
                      },
                      '使用此文档',
                    )
                  : null,
                h(
                  'button',
                  { type: 'button', style: styles.button, disabled: busy, onClick: () => setCopy(null) },
                  '知道了',
                ),
              ),
            )
          : null,
        copy.phase === 'error'
          ? h(
              'div',
              { style: styles.row },
              h('span', { style: styles.muted }, '源文件一个字节都没改。'),
              h('span', { style: { flex: 1 } }),
              h('button', { type: 'button', style: styles.button, onClick: () => setCopy(null) }, '知道了'),
            )
          : null,
      );
    };

    const renderPathCheck = () => {
      if (!pathCheck) return null;
      const source = pathCheck.doc || '';
      // 同一份文档在详情卡里也有一份副本面板；这里只在「路径框里的不是当前选中项」时显示，避免重复。
      const copyHere = copy && copy.source === source && copy.source !== selectedDoc;
      if (pathCheck.phase === 'loading') return h('div', { style: styles.muted }, '正在只读校验…');
      if (pathCheck.phase === 'idle' || pathCheck.phase === 'error') {
        return h('div', { style: styles.muted }, pathCheck.text || '');
      }
      return h(
        'div',
        { style: styles.innerCard },
        h('strong', { style: { fontSize: 12 } }, pathCheck.passed ? '格式符合，可以使用' : '格式不符合，需要格式化'),
        h('div', { style: styles.mono }, source),
        pathCheck.passed ? null : renderProblems(pathCheck.problems, pathCheck.warnings),
        ['running', 'worked', 'closing'].includes(pathCheck.state)
          ? h('div', { style: styles.muted }, '这份文档正在跑（' + pathCheck.state + '），格式化副本先禁用，先停再洗。')
          : null,
        pathCheck.next ? h('div', { style: styles.muted }, '下一步：' + pathCheck.next) : null,
        h(
          'div',
          { style: styles.row },
          pathCheck.passed
            ? h(
                'button',
                { type: 'button', style: styles.primary, disabled: busy, onClick: () => registerDoc(source) },
                '使用此文档',
              )
            : h(
                'button',
                {
                  type: 'button',
                  style: styles.button,
                  disabled: busy || ['running', 'worked', 'closing'].includes(pathCheck.state),
                  title: ['running', 'worked', 'closing'].includes(pathCheck.state)
                    ? '这份文档正在跑（' + pathCheck.state + '），先停再洗。'
                    : '先预览，再确认写入工作区的 round-loop/plan.md',
                  onClick: () => previewCopy([], source),
                },
                '格式化副本',
              ),
          h(
            'button',
            { type: 'button', style: styles.button, disabled: busy, onClick: () => runPathCheck(source) },
            '重新校验',
          ),
        ),
        copyHere ? renderCopy() : null,
      );
    };

    const renderCheck = () => {
      if (!check) return null;
      return h(
        'div',
        { style: styles.innerCard },
        h(
          'strong',
          { style: { fontSize: 12 } },
          check.phase === 'loading' ? '正在检验…' : check.passed ? '检验通过' : '检验没过',
        ),
        renderProblems(check.problems, check.warnings),
        check.next ? h('div', { style: styles.muted }, '下一步：' + check.next) : null,
        h(
          'div',
          { style: styles.row },
          h('span', { style: styles.muted }, '检验只读：文档字节与 mtime 都没动。'),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.button, onClick: () => setCheck(null) }, '关闭'),
        ),
      );
    };

    const renderSessionSettings = () => {
      const catalogs = settingsView?.catalogs || {};
      const providers = Array.isArray(catalogs.providers) ? catalogs.providers : [];
      const presets = Array.isArray(catalogs.presets) ? catalogs.presets : [];
      const efforts = effortsOf(settingsView?.modelInfo);
      const plan = settingsView?.plan || null;
      const sourceText = plan ? SESSION_FROM_TEXT[plan.from] || plan.from : '';
      const session = sessionDraft || sessionOf({});
      const models = modelOptionsOf(catalogs, session.provider);
      const providerLabel = session.provider
        ? providers.find((entry) => String(entry.id) === session.provider)?.name || session.provider
        : '跟随宿主默认';
      const selectedModel = models.find((entry) => entry.id === session.model);
      return h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: styles.sectionTitle }, '新对话设置'),
          plan ? h('span', { style: styles.badge }, sourceText) : null,
          plan?.template ? h('span', { style: styles.badge }, '模板：' + plan.template.name) : null,
        ),
        h(
          'div',
          { style: styles.muted },
          '名单全部来自当前 DSH 宿主；留空就是跟随宿主默认，不会写死任何模式或模型。',
        ),
        h(
          Field,
          { label: '对话模式' },
          h(
            'select',
            {
              style: styles.select,
              value: session.preset,
              disabled: !selectedRow || busy,
              onChange: changeSession('preset'),
            },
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
            {
              style: styles.select,
              value: session.provider,
              disabled: !selectedRow || busy,
              onChange: changeSession('provider'),
            },
            h('option', { value: '' }, '跟随宿主默认'),
            ...providers.map((provider) =>
              h('option', { key: provider.id, value: provider.id }, provider.name),
            ),
          ),
        ),
        h(
          Field,
          { label: '模型' },
          h(
            'select',
            {
              style: styles.select,
              value: session.model,
              disabled: !selectedRow || busy,
              onChange: (event) => {
                const value = event?.target?.value ?? '';
                const found = models.find((entry) => entry.id === value);
                setSessionDraft((current) => ({
                  ...(current || sessionOf({})),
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
                (session.provider ? '' : model.providerName + ' / ') + model.name,
              ),
            ),
          ),
        ),
        selectedModel && !session.provider ? h('div', { style: styles.muted }, '运营商：' + providerLabel) : null,
        h(
          Field,
          { label: '思考强度' },
          h(
            'select',
            {
              style: styles.select,
              value: session.effort,
              disabled: !selectedRow || busy || !session.model,
              onChange: changeSession('effort'),
            },
            h('option', { value: '' }, session.model ? '跟随模型默认' : '先选模型'),
            ...efforts.map((effort) => h('option', { key: effort.id, value: effort.id }, effort.name)),
          ),
        ),
        settingsView?.modelInfo?.error
          ? h('div', { style: styles.muted }, settingsView.modelInfo.error)
          : session.model && efforts.length === 0
            ? h('div', { style: styles.muted }, '这个模型没有宿主提供的思考强度。')
            : null,
        catalogs.providerError ? h('div', { style: styles.muted }, catalogs.providerError) : null,
        h(
          'div',
          { style: styles.row },
          h(
            'button',
            { type: 'button', style: styles.primary, disabled: busy || !selectedRow, onClick: () => saveSession({}) },
            '保存为这份计划',
          ),
          h(
            'span',
            { style: styles.muted },
            '保存后这份计划优先用自己的值；空值也算显式选择。',
          ),
        ),
        h(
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
              ...(Array.isArray(settingsView?.templates) ? settingsView.templates : []).map((template) =>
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
                disabled: busy || !selectedRow || !templateId,
                onClick: () => saveSession({ templateId }),
              },
              '套用到这份计划',
            ),
            h(
              'button',
              {
                type: 'button',
                style: styles.button,
                disabled: busy || !templateId,
                onClick: setDefaultTemplate,
              },
              '设为默认',
            ),
            h(
              'button',
              {
                type: 'button',
                style: styles.button,
                disabled: busy || !templateId,
                onClick: deleteTemplate,
              },
              '删除',
            ),
          ),
          h(
            'div',
            { style: styles.row },
            h('input', {
              style: styles.input,
              placeholder: '模板名字（保存当前四项为新模板）',
              value: templateName,
              onChange: (event) => setTemplateName(event.target.value),
            }),
            h(
              'button',
              {
                type: 'button',
                style: styles.button,
                disabled: busy || !templateName.trim(),
                onClick: saveAsTemplate,
              },
              '保存为模板',
            ),
          ),
          h(
            'div',
            { style: styles.muted },
            '默认模板只给「没保存过设置」的计划用；已经保存过设置的计划不会被改写。',
          ),
        ),
      );
    };

    const renderInstructions = () => {
      if (!draft) {
        return h(
          'div',
          { style: styles.card },
          h('strong', { style: styles.sectionTitle }, '任务指令'),
          h('div', { style: styles.muted }, '先选一份文档：开场句与收尾句是每一轮要发的那两句话。'),
        );
      }
      return h(
        'div',
        { style: styles.card },
        h('strong', { style: styles.sectionTitle }, '任务指令'),
        h(Field, { label: '开场句' }, h('textarea', { style: styles.textarea, value: draft.open, onChange: change('open') })),
        h(Field, { label: '收尾句' }, h('textarea', { style: styles.textarea, value: draft.close, onChange: change('close') })),
        h(
          'div',
          { style: styles.row },
          h('span', { style: styles.muted }, '两句常驻可见：它们就是每一轮实际发出去的话。'),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.primary, onClick: savePlan, disabled: busy }, '保存任务指令'),
        ),
        h(
          'details',
          { style: styles.details },
          h('summary', { style: styles.summary }, '次级设置：颗粒度 / 终验命令 / 轮数上限'),
          h(
            Field,
            { label: '颗粒度' },
            h('input', {
              style: styles.input,
              value: draft.granularity,
              placeholder: '一句话，例如：一次 1–2 个 change',
              onChange: change('granularity'),
            }),
          ),
          h(
            Field,
            { label: '终验命令' },
            h('input', {
              style: styles.input,
              value: draft.gate,
              placeholder: '例如：pnpm test（清单清空后才跑）',
              onChange: change('gate'),
            }),
          ),
          h(
            Field,
            { label: '轮数上限' },
            h('input', { style: styles.input, type: 'number', min: 1, value: draft.maxRounds, onChange: change('maxRounds') }),
          ),
          h(
            'div',
            { style: styles.row },
            h('span', { style: styles.muted }, '配置只写 ~/.dsh/round-loop/，不写进任务文档；终验命令的执行权限等于你的权限。'),
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: styles.button, onClick: savePlan, disabled: busy }, '保存次级设置'),
          ),
        ),
      );
    };

    const renderWorkspace = () =>
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: styles.sectionTitle }, '工作区'),
          h('span', { style: styles.badge }, ROOT_FROM_TEXT[list.rootFrom] || '还没有工作区'),
          h('span', { style: { flex: 1 } }),
          selection.root
            ? h(
                'button',
                {
                  type: 'button',
                  style: styles.button,
                  disabled: busy,
                  onClick: () => {
                    setSelection((current) => ({ ...current, root: '' }));
                    setCopy(null);
                    setCheck(null);
                  },
                },
                '跟随当前对话',
              )
            : null,
        ),
        h('div', { style: styles.mono }, list.root || '（还没解析出工作区）'),
        h(
          'select',
          {
            style: styles.select,
            value: selection.root || '',
            onChange: (event) => {
              setSelection({ root: event?.target?.value ?? '', doc: '' });
              setCopy(null);
              setCheck(null);
            },
          },
          h('option', { value: '' }, '跟着当前对话'),
          ...workspaces.map((workspace) =>
            h(
              'option',
              { key: workspace.id || workspace.path, value: workspace.path },
              (workspace.title || workspace.path) +
                (workspace.current ? '（当前对话）' : '') +
                (workspace.running ? '（跑着）' : '') +
                (workspace.hasDocs ? '' : '（没有文档）'),
            ),
          ),
        ),
        h(
          'div',
          { style: styles.muted },
          '下拉只列宿主登记的工作区。切换它只改下面列出的文档范围；新对话仍用计划保存的工作区（没配就用文档所在目录）。',
        ),
      );

    const renderPath = () =>
      h(
        'div',
        { style: styles.card },
        h('strong', { style: styles.sectionTitle }, '文档路径'),
        h(
          'div',
          { style: styles.muted },
          '粘一份任务文档的绝对路径：先做只读校验，通过之后点「使用此文档」才登记。',
        ),
        h('input', {
          style: styles.input,
          placeholder: '任务文档的绝对路径',
          value: pathDraft,
          spellCheck: false,
          onChange: (event) => setPathDraft(event.target.value),
        }),
        renderPathCheck(),
      );

    const renderList = () => {
      const emptyText = list.root
        ? '这个工作区里还没有已登记的轮次文档。把绝对路径粘到上面「文档路径」，校验通过后点「使用此文档」。'
        : '还没有解析出工作区。把绝对路径粘到上面「文档路径」，或选一个工作区。';
      return h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: styles.sectionTitle }, '文档 ' + list.rows.length),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.button, onClick: refresh, disabled: busy }, '刷新'),
        ),
        list.rows.length === 0
          ? h('div', { style: styles.muted }, emptyText)
          : h('ul', { style: styles.list }, ...list.rows.map((row) => renderRow(row, false))),
      );
    };

    const renderDetail = (row) =>
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: styles.sectionTitle }, row.rel || row.name),
          row.foreign ? h('span', { style: styles.badge }, '别处正在跑') : null,
          row.ok && row.format !== 2
            ? h('span', { style: styles.badge }, 'format: ' + (row.format ?? '?') + '（旧）')
            : null,
        ),
        h('div', { style: styles.mono }, row.doc),
        row.ok
          ? h(
              'div',
              { style: styles.row },
              h('span', { style: styles.badge }, '第 ' + row.round + ' 轮'),
              h('span', { style: styles.badge }, stateText(row)),
              h('span', { style: styles.badge }, '清单 ' + row.done + '/' + row.total + '，剩 ' + row.remaining),
              row.gateConfigured
                ? h('span', { style: styles.badge }, '终验已配置')
                : h('span', { style: styles.badge }, '没有终验命令'),
            )
          : h('div', { style: styles.error }, row.error),
        row.ok ? renderMonitorCard(row) : null,
        row.state === 'blocked' && row.reason
          ? h(
              'div',
              { style: styles.error },
              '卡住原因：' + (row.reasonText || row.reason) + (row.next ? '\n' + row.next : ''),
            )
          : null,
        row.session
          ? h(
              'div',
              { style: styles.muted },
              '会话：' + row.session + (row.updated ? '；状态块更新：' + row.updated : ''),
            )
          : null,
        h(
          'div',
          { style: styles.row },
          h('button', { type: 'button', style: styles.primary, onClick: () => runSimpleAction('start'), disabled: busy || !row.ok }, '开始'),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              onClick: () => runSimpleAction('stop'),
              disabled: busy || !row.ok || !row.state || row.state === 'blocked' || row.state === 'done',
            },
            '停',
          ),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              onClick: () => runSimpleAction('resume'),
              disabled: busy || !row.ok || row.state !== 'blocked',
            },
            '恢复',
          ),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.button, onClick: runCheck, disabled: busy || !row.ok }, '检验'),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              onClick: () => previewCopy([]),
              disabled: busy || !row.ok || !row.canCopy,
              title: row.canCopy ? '先预览，再确认写入工作区的 round-loop/plan.md' : row.formatBlockedReason,
            },
            '格式化副本',
          ),
        ),
        row.canCopy ? null : h('div', { style: styles.muted }, row.formatBlockedReason || ''),
        renderCheck(),
        copy && copy.source === row.doc ? renderCopy() : null,
      );

    return h(
      'div',
      { style: styles.page },
      h(
        'div',
        { style: styles.row },
        h('strong', { style: { fontSize: 15 } }, '轮次循环'),
        h('span', { style: styles.muted }, '构建 ' + BUILD),
        h('span', { style: { flex: 1 } }),
        h('span', { style: styles.muted }, sessionId ? '会话 ' + String(sessionId).slice(0, 8) : '没有会话'),
      ),
      error ? h('div', { style: styles.error }, error) : null,
      message ? h('div', { style: styles.message }, message) : null,
      settingsError ? h('div', { style: styles.muted }, settingsError) : null,
      renderWorkspace(),
      renderPath(),
      renderList(),
      list.others.length > 0
        ? h(
            'div',
            { style: styles.card },
            h(
              'div',
              { style: styles.row },
              h('strong', { style: styles.sectionTitle }, '其它 ' + list.others.length),
              h('span', { style: styles.muted }, '不在任何已登记工作区里'),
            ),
            h('ul', { style: styles.list }, ...list.others.map((row) => renderRow(row, true))),
          )
        : null,
      selectedRow
        ? renderDetail(selectedRow)
        : h(
            'div',
            { style: styles.card },
            h(
              'div',
              { style: styles.muted },
              list.rows.length > 0
                ? '点一行接管它，再开始 / 停 / 恢复 / 检验 / 格式化副本。'
                : '这里还没有文档。',
            ),
          ),
      renderSessionSettings(),
      renderInstructions(),
      h(
        'div',
        { style: styles.muted },
        '轮次状态只存在任务文档顶部；面板每次刷新都重新读文件，没有第二份缓存。',
      ),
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
    selectionKey,
    initialSelection,
    parseItems,
    itemsText,
    sanitizeSelection,
    sessionOf,
    planConfigOf,
    effortsOf,
    modelOptionsOf,
    samePath,
    normalizePathText,
    BUILD,
    TAB_ID,
    TAB_KIND,
    LEGACY_DOC_KEY,
    ROOT_FROM_TEXT,
    SESSION_FROM_TEXT,
  };
} catch {
  // 没有 globalThis 就不给测试留后门，不影响浏览器
}
