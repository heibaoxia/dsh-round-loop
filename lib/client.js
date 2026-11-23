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
// 数据全部走 Host 的 /round-loop/api：工作区、文档列表、轮次状态都以 Host 读到的文件为准。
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
  last: '上次打开的',
  none: '还没有工作区',
};

const FORMAT_BLOCKED_TEXT = {
  running: '会停掉当前轮（状态 running），先停再洗。',
  worked: '会停掉这一轮的收尾（状态 worked），先停再洗。',
  closing: '会停掉正在回写的这一轮（状态 closing），先停再洗。',
};

function reportClientError(stage, error) {
  let text;
  try {
    text = `[client] ${stage}: ${String((error && (error.stack || error.message)) || error)}`.slice(0, 2000);
  } catch {
    text = `[client] ${stage}: 无法读取错误内容`;
  }
  try {
    if (typeof console !== 'undefined' && console.warn) console.warn('[round-loop]', text);
  } catch {}
  try {
    if (typeof fetch === 'function') {
      fetch(`${BASE}/client-log`, {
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
  return `拿不到轮次状态：${message || '没有回应'}`;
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
  return `${SELECTION_PREFIX}${String(sessionId ?? '') || 'unknown'}`;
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

async function api(pathname, options) {
  const response = await fetch(`${BASE}${pathname}`, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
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
        description: () => '盯着一份任务文档的一轮：工作区里的文档列表、状态、格式化与检验。',
      },
    ],
  };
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
  return (items || []).map((item) => `- [${item.checked ? 'x' : ' '}] ${item.text}`).join('\n');
}

function configOf(source) {
  return {
    open: String(source?.open ?? ''),
    close: String(source?.close ?? ''),
    granularity: String(source?.granularity ?? ''),
    gate: String(source?.gate ?? ''),
    maxRounds: Number(source?.maxRounds) || 20,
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
    label: { fontSize: 12, opacity: 0.7, minWidth: 58 },
    input: { flex: 1, minWidth: 140, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit' },
    select: { flex: 1, minWidth: 140, padding: '5px 8px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit' },
    textarea: { width: '100%', minHeight: 56, padding: '7px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'var(--dsw-alias-bg-secondary, transparent)', color: 'inherit', font: 'inherit', resize: 'vertical' },
    button: { padding: '5px 10px', borderRadius: 6, border: '1px solid var(--dsw-alias-border-secondary, rgba(127,127,127,0.3))', background: 'transparent', color: 'inherit', cursor: 'pointer', font: 'inherit' },
    primary: { padding: '5px 10px', borderRadius: 6, border: '1px solid transparent', background: 'var(--dsw-alias-brand-primary, #2f6fed)', color: '#fff', cursor: 'pointer', font: 'inherit' },
    error: { color: 'var(--dsw-alias-state-error, #d95050)', fontSize: 12, whiteSpace: 'pre-wrap' },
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
  };

  function Field({ label, children }) {
    return h('div', { style: styles.row }, h('span', { style: styles.label }, label), children);
  }

  function Panel({ sessionId = '' }) {
    const [selection, setSelection] = useState(() => initialSelection(sessionId));
    const [workspaces, setWorkspaces] = useState([]);
    const [list, setList] = useState({ root: '', rootFrom: '', rows: [], others: [] });
    const [draft, setDraft] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [format, setFormat] = useState(null);
    const [check, setCheck] = useState(null);
    const [pathDraft, setPathDraft] = useState('');
    const [addDraft, setAddDraft] = useState('');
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

    // 一次拿全：文档列表 + 工作区下拉。
    useEffect(() => {
      let cancelled = false;
      (async () => {
        try {
          const docs = await api(
            `/docs?sessionId=${encodeURIComponent(sessionId)}&root=${encodeURIComponent(selection.root || '')}`,
          );
          if (cancelled) return;
          applyDocs(docs);
          setError('');
        } catch (failure) {
          if (!cancelled) setError(describeError(failure));
        }
        try {
          const payload = await api(`/workspaces?sessionId=${encodeURIComponent(sessionId)}`);
          if (cancelled) return;
          setWorkspaces(Array.isArray(payload?.workspaces) ? payload.workspaces : []);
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
          `${BASE}/events?sessionId=${encodeURIComponent(sessionId)}&root=${encodeURIComponent(selection.root || '')}`,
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
      setDraft(selectedRow ? configOf(selectedRow.config) : null);
      setFormat(null);
      setCheck(null);
      setMessage('');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedDoc]);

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
        if (!selectedDoc) {
          setError('先点一份文档。');
          return null;
        }
        setBusy(true);
        setError('');
        if (!options.quiet) setMessage('');
        try {
          const payload = await post({ action, doc: selectedDoc, ...extra });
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

    const configPayload = useCallback(
      () => configOf(draft || (selectedRow && selectedRow.config) || {}),
      [draft, selectedRow],
    );

    const runSimpleAction = useCallback(
      async (action) => {
        const payload = await runAction(action, action === 'start' ? { config: configPayload() } : {});
        if (payload?.ok) refresh();
      },
      [runAction, configPayload, refresh],
    );

    const dryRun = useCallback(
      async (items) => {
        setFormat((current) => ({ ...(current || {}), phase: 'loading' }));
        const payload = await runAction('format', { dryRun: true, items: items || [] }, { quiet: true });
        if (!payload) {
          setFormat(null);
          return;
        }
        if (payload.reason === 'need-items') {
          setFormat({ phase: 'need-items', text: String(payload.text || ''), itemsText: itemsText(items) });
          return;
        }
        if (!payload.ok) {
          setFormat({ phase: 'error', text: String(payload.text || '预演没成功。') });
          return;
        }
        setFormat({
          phase: 'confirm',
          text: String(payload.text || ''),
          items: items || [],
          summary: {
            changed: Boolean(payload.changed),
            insertedLines: Number(payload.insertedLines) || 0,
            state: payload.state,
            provided: payload.provided,
            check: payload.check,
          },
        });
      },
      [runAction],
    );

    const confirmWrite = useCallback(async () => {
      const items = format?.items || [];
      const payload = await runAction('format', { dryRun: false, items });
      if (payload?.ok) {
        setFormat(null);
        // 4.3：写完立刻再拉一次列表，不靠等下一帧 SSE。
        refresh();
      } else if (payload) {
        setFormat({ phase: 'error', text: String(payload.text || '没洗成。') });
      }
    }, [format, runAction, refresh]);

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

    const saveConfig = useCallback(async () => {
      if (!draft) return;
      const payload = await runAction('save', { config: configPayload() });
      if (payload?.ok) refresh();
    }, [draft, runAction, configPayload, refresh]);

    const addDoc = useCallback(async () => {
      const doc = addDraft.trim();
      if (!doc) {
        setError('先粘一份任务文档的绝对路径。');
        return;
      }
      setBusy(true);
      setError('');
      setMessage('');
      try {
        const payload = await post({ action: 'save', doc, config: {} });
        if (payload?.ok) {
          setMessage(String(payload.text || '已加入列表。'));
          setAddDraft('');
          setSelection((current) => ({ ...current, doc }));
          refresh();
        } else {
          setError(String(payload?.error || '没加进去。'));
        }
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    }, [addDraft, post, refresh]);

    const change = (key) => (event) => {
      const value = event?.target?.value ?? '';
      setDraft((current) => ({ ...(current || {}), [key]: value }));
    };

    const stateText = (row) => {
      if (!row) return '没有状态块';
      if (row.ok === false) return '读不到';
      return STATE_TEXT[row.state] || (row.hasBlock === false ? '没有状态块' : row.state || '没有状态块');
    };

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
            row.ok
              ? h('span', { style: styles.badge }, `第 ${row.round ?? 0} 轮`)
              : h('span', { style: styles.badge }, '读不到'),
            h('span', { style: styles.badge }, stateText(row)),
            row.ok ? h('span', { style: styles.badge }, `清单 ${row.done}/${row.total}`) : null,
            h('span', { style: styles.mono }, inOthers ? row.doc : row.rel || row.name),
          ),
          row.ok && row.state === 'blocked' && row.reasonText
            ? h('div', { style: styles.error }, `停住：${row.reasonText}`)
            : null,
          row.ok ? null : h('div', { style: styles.error }, row.error),
        ),
      );

    const renderFormat = () => {
      if (!format) return null;
      const items = format.itemsText ?? '';
      return h(
        'div',
        { style: styles.innerCard },
        format.phase === 'loading' ? h('div', { style: styles.muted }, '正在预演…') : null,
        format.text ? h('pre', { style: styles.pre }, format.text) : null,
        format.phase === 'need-items'
          ? h(
              'div',
              null,
              h('div', { style: styles.label }, '清单：一行一项，已经做完的用 - [x] 开头'),
              h('textarea', {
                style: styles.textarea,
                value: items,
                placeholder: '- [ ] 第一件事\n- [x] 已经做完的那件',
                onChange: (event) =>
                  setFormat((current) => (current ? { ...current, itemsText: event.target.value } : current)),
              }),
            )
          : null,
        format.phase === 'need-items' || format.phase === 'confirm'
          ? h(
              'div',
              { style: styles.row },
              format.phase === 'need-items'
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
                        dryRun(parsed);
                      },
                    },
                    '用这份清单预演',
                  )
                : h('button', { type: 'button', style: styles.primary, disabled: busy, onClick: confirmWrite }, '确认写入'),
              h('button', { type: 'button', style: styles.button, disabled: busy, onClick: () => setFormat(null) }, '取消'),
            )
          : null,
        format.phase === 'error'
          ? h(
              'div',
              { style: styles.row },
              h('span', { style: styles.muted }, '文档一个字节都没改。'),
              h('span', { style: { flex: 1 } }),
              h('button', { type: 'button', style: styles.button, onClick: () => setFormat(null) }, '知道了'),
            )
          : null,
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
        check.problems && check.problems.length > 0
          ? h(
              'ul',
              { style: styles.list },
              ...check.problems.map((problem, index) =>
                h(
                  'li',
                  { key: `${problem.code || 'problem'}-${index}`, style: styles.error },
                  `${problem.exitCode === 2 ? '证据' : '格式'}：${problem.message}`,
                ),
              ),
            )
          : null,
        check.warnings && check.warnings.length > 0
          ? h(
              'ul',
              { style: styles.list },
              ...check.warnings.map((warning, index) =>
                h('li', { key: `warning-${index}`, style: styles.muted }, `提醒：${warning.message}`),
              ),
            )
          : null,
        check.next ? h('div', { style: styles.muted }, `下一步：${check.next}`) : null,
        h(
          'div',
          { style: styles.row },
          h('span', { style: styles.muted }, '检验只读：文档字节与 mtime 都没动。'),
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.button, onClick: () => setCheck(null) }, '关闭'),
        ),
      );
    };

    const renderSettings = () => {
      if (!draft) return null;
      return h(
        'details',
        { style: styles.details },
        h('summary', { style: styles.summary }, '设置（两句模板、颗粒度、终验命令、轮数上限）'),
        h(Field, { label: '开场句' }, h('textarea', { style: styles.textarea, value: draft.open, onChange: change('open') })),
        h(Field, { label: '收尾句' }, h('textarea', { style: styles.textarea, value: draft.close, onChange: change('close') })),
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
          h('button', { type: 'button', style: styles.primary, onClick: saveConfig, disabled: busy }, '保存'),
        ),
      );
    };

    const renderAddRow = () =>
      h(
        'div',
        { style: styles.row },
        h('input', {
          style: styles.input,
          placeholder: '任务文档的绝对路径（先跑 round-loop adopt）',
          value: addDraft,
          spellCheck: false,
          onChange: (event) => setAddDraft(event.target.value),
        }),
        h('button', { type: 'button', style: styles.button, onClick: addDoc, disabled: busy }, '添加文档'),
      );

    const renderDetail = (row) =>
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: { fontSize: 13 } }, row.rel || row.name),
          row.foreign ? h('span', { style: styles.badge }, '别处正在跑') : null,
        ),
        h('div', { style: styles.mono }, row.doc),
        row.ok
          ? h(
              'div',
              { style: styles.row },
              h('span', { style: styles.badge }, `第 ${row.round} 轮`),
              h('span', { style: styles.badge }, stateText(row)),
              h('span', { style: styles.badge }, `清单 ${row.done}/${row.total}，剩 ${row.remaining}`),
              row.gateConfigured
                ? h('span', { style: styles.badge }, '终验已配置')
                : h('span', { style: styles.badge }, '没有终验命令'),
            )
          : h('div', { style: styles.error }, row.error),
        row.state === 'blocked' && row.reason
          ? h(
              'div',
              { style: styles.error },
              `卡住原因：${row.reasonText || row.reason}${row.next ? `\n${row.next}` : ''}`,
            )
          : null,
        row.session
          ? h(
              'div',
              { style: styles.muted },
              `会话：${row.session}${row.updated ? `；状态块更新：${row.updated}` : ''}`,
            )
          : null,
        h(
          'div',
          { style: styles.row },
          h('button', { type: 'button', style: styles.button, onClick: () => runSimpleAction('start'), disabled: busy || !row.ok }, '开始'),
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
              style: styles.primary,
              onClick: () => runSimpleAction('resume'),
              disabled: busy || !row.ok || row.state !== 'blocked',
            },
            '恢复',
          ),
          h('span', { style: { flex: 1 } }),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              onClick: () => dryRun([]),
              disabled: busy || !row.ok || !row.canFormat,
              title: row.canFormat ? '先预演，再确认写入' : row.formatBlockedReason,
            },
            '格式化',
          ),
          h('button', { type: 'button', style: styles.button, onClick: runCheck, disabled: busy || !row.ok }, '检验'),
        ),
        row.canFormat ? null : h('div', { style: styles.muted }, row.formatBlockedReason || FORMAT_BLOCKED_TEXT[row.state] || ''),
        renderFormat(),
        renderCheck(),
        renderSettings(),
      );

    const renderList = () =>
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('strong', { style: { fontSize: 13 } }, `文档 ${list.rows.length}`),
          list.rootFrom ? h('span', { style: styles.badge }, ROOT_FROM_TEXT[list.rootFrom] || list.rootFrom) : null,
          h('span', { style: { flex: 1 } }),
          h('button', { type: 'button', style: styles.button, onClick: refresh, disabled: busy }, '刷新'),
        ),
        list.rows.length === 0
          ? h(
              'div',
              { style: styles.muted },
              '这里还没有文档。',
              list.root
                ? '先跑 round-loop adopt，或者把已有文档的路径粘到下面。'
                : '还没解析出工作区：先选一个，或者粘一个目录路径。',
            )
          : h('ul', { style: styles.list }, ...list.rows.map((row) => renderRow(row, false))),
        renderAddRow(),
      );

    return h(
      'div',
      { style: styles.page },
      h(
        'div',
        { style: styles.row },
        h('strong', { style: { fontSize: 15 } }, '轮次循环'),
        h('span', { style: styles.muted }, `构建 ${BUILD}`),
        h('span', { style: { flex: 1 } }),
        h('span', { style: styles.muted }, sessionId ? `会话 ${String(sessionId).slice(0, 8)}` : '没有会话'),
      ),
      h(
        'div',
        { style: styles.card },
        h(
          'div',
          { style: styles.row },
          h('span', { style: styles.label }, '工作区'),
          h('span', { style: styles.mono }, list.root || '（还没解析出来）'),
          list.rootFrom ? h('span', { style: styles.badge }, ROOT_FROM_TEXT[list.rootFrom] || list.rootFrom) : null,
        ),
        h(
          'div',
          { style: styles.row },
          h(
            'select',
            {
              style: styles.select,
              value: selection.root || '',
              onChange: (event) => {
                setSelection({ root: event?.target?.value ?? '', doc: '' });
                setFormat(null);
                setCheck(null);
              },
            },
            h('option', { value: '' }, '跟着当前对话'),
            // 直接粘进来的目录不在宿主登记表里时，也要在下拉里占一行，否则看起来像没选中。
            selection.root && !workspaces.some((workspace) => workspace.path === selection.root)
              ? h('option', { value: selection.root }, selection.root)
              : null,
            ...workspaces.map((workspace) =>
              h(
                'option',
                { key: workspace.id || workspace.path, value: workspace.path },
                `${workspace.title || workspace.path}${workspace.current ? '（当前对话）' : ''}` +
                  `${workspace.running ? '（跑着）' : ''}${workspace.hasDocs ? '' : '（没有文档）'}`,
              ),
            ),
          ),
        ),
        h(
          'div',
          { style: styles.row },
          h('input', {
            style: styles.input,
            placeholder: '或直接粘一个目录路径',
            value: pathDraft,
            spellCheck: false,
            onChange: (event) => setPathDraft(event.target.value),
          }),
          h(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy,
              onClick: () => {
                const target = pathDraft.trim();
                if (!target) {
                  setError('先粘一个目录路径。');
                  return;
                }
                setSelection({ root: target, doc: '' });
                setPathDraft('');
                setFormat(null);
                setCheck(null);
              },
            },
            '切到这个目录',
          ),
        ),
      ),
      error ? h('div', { style: styles.error }, error) : null,
      message ? h('div', { style: styles.message }, message) : null,
      renderList(),
      list.others.length > 0
        ? h(
            'div',
            { style: styles.card },
            h(
              'div',
              { style: styles.row },
              h('strong', { style: { fontSize: 13 } }, `其它 ${list.others.length}`),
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
                ? '点一行接管它，再开始 / 停 / 恢复 / 格式化 / 检验。'
                : '这里还没有文档：先在下面添加一份，或者去工作区里跑 round-loop adopt。',
            ),
            h(
              'div',
              { style: styles.row },
              h('button', { type: 'button', style: styles.button, disabled: true, title: '先点一份文档' }, '开始'),
              h('button', { type: 'button', style: styles.button, disabled: true, title: '先点一份文档' }, '停'),
              h('button', { type: 'button', style: styles.button, disabled: true, title: '先点一份文档' }, '恢复'),
              h('button', { type: 'button', style: styles.button, disabled: true, title: '先点一份文档' }, '格式化'),
              h('button', { type: 'button', style: styles.button, disabled: true, title: '先点一份文档' }, '检验'),
            ),
          ),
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
        reportClientError(`effect:${label}`, error);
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
    BUILD,
    TAB_ID,
    TAB_KIND,
    LEGACY_DOC_KEY,
  };
} catch {
  // 没有 globalThis 就不给测试留后门，不影响浏览器
}
