// Host 半身：注册 round_loop 工具与面板路由，并把 ticker 挂上。
//
// 两条纪律（照抄 ../dsh-openspec-pipeline 已经踩过的坑）：
//   · apply 外面永远套一层 try —— Host 半身抛异常会让整机起不来；
//   · 每个注册各自兜底 —— 工具有问题只让工具消失，不该拦住 Host 启动。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createRunner } from './runner.mjs';
import { roundLoopDir, normalizePath, pathKey, isUnder } from './config-store.mjs';
import { FORMAT_SKILL, FORMAT_SKILL_NAME } from './format-rules.mjs';

export const inject = ['tools', 'webServer'];

const ROUTE = '/round-loop/api';
const DEFAULT_INTERVAL_MS = 1500;
const MAX_INTERVAL_MS = 2000;
const MIN_INTERVAL_MS = 50;

const STATE_TEXT = {
  ready: '排队，等下一拍开跑',
  running: '跑着，等它写 worked',
  worked: '活干完了，等安静后发收尾句',
  closing: '收尾句发出去了，等回写',
  done: '做完了，不再开对话',
  blocked: '停住了',
};

/** ticker 周期：1–2 秒（规范上限 2 秒），测试可以压到 50 毫秒。 */
export function clampInterval(value) {
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Number(value) || DEFAULT_INTERVAL_MS));
}

function errorText(error) {
  try {
    return String((error && (error.stack || error.message)) || error).slice(0, 2000);
  } catch {
    return 'unknown error';
  }
}

export function apply(ctx, config) {
  try {
    return mount(ctx, config ?? {});
  } catch (error) {
    try {
      console.warn('[round-loop] apply 失败（不影响启动）', errorText(error));
    } catch {}
    return () => {};
  }
}

function mount(ctx, config) {
  const configDir = config.dir ? path.resolve(String(config.dir)) : roundLoopDir();
  const intervalMs = clampInterval(config.intervalMs ?? DEFAULT_INTERVAL_MS);

  function log(message) {
    try {
      fs.mkdirSync(configDir, { recursive: true });
      fs.appendFileSync(path.join(configDir, 'round-loop.log'), `${new Date().toISOString()} ${message}\n`);
    } catch {
      // 日志写不进去不影响跑
    }
  }

  function getController() {
    try {
      return ctx.get?.('sessionController') || ctx.sessionController || null;
    } catch {
      return null;
    }
  }

  function getSession(sessionId) {
    try {
      const agent = ctx.get?.('agents')?.get?.(sessionId);
      if (agent?.session) return agent.session;
      return ctx.get?.('sessions')?.get?.(sessionId) || null;
    } catch {
      return null;
    }
  }

  async function getWorkspace(target) {
    const registry = (() => {
      try {
        return ctx.get?.('workspaceRegistry') || null;
      } catch {
        return null;
      }
    })();
    const normalize = (value) => String(value ?? '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
    if (registry && typeof registry.list === 'function') {
      try {
        const rows = await registry.list();
        const found = (rows ?? []).find((row) => normalize(row?.path) === normalize(target));
        if (found?.id) return found;
      } catch (error) {
        log(`读工作区列表失败：${errorText(error)}`);
      }
    }
    if (registry && typeof registry.create === 'function') {
      try {
        const created = await registry.create(target, path.basename(target) || target);
        return created?.id ? created : null;
      } catch (error) {
        log(`登记工作区失败：${errorText(error)}`);
        return null;
      }
    }
    return null;
  }

  const runner = createRunner({
    hostId: `${os.hostname()}:${process.pid}`,
    configDir,
    getController,
    getSession,
    getWorkspace,
    log,
    settings: config.settings ?? {},
  });

  const disposers = [];

  // ---------- 工作区解析（设计 1 / 决策 1） ----------
  //
  // 客户端只带 sessionId 与自己选过的 root；工作区与会话的对应关系只有 Host 读得到。
  // 解析顺序固定：① 面板选过的 ② 当前会话所在（且那里至少有一份文档）③ 上一次打开的。
  // 解析结果只用来决定「面板看哪里」，不参与任何轮次判定。

  /** 上一次解析出来的工作区：③ 的兜底。只活在这一次 Host 生命周期里。 */
  let lastRoot = '';

  async function listWorkspaces() {
    try {
      const registry = ctx.get?.('workspaceRegistry');
      if (!registry || typeof registry.list !== 'function') return [];
      const rows = await registry.list();
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      log(`读工作区列表失败：${errorText(error)}`);
      return [];
    }
  }

  /** 当前会话创建时所在的目录（header.cwd）。读不到就回空串。 */
  function sessionCwd(sessionId) {
    if (!sessionId) return '';
    try {
      const session = getSession(sessionId);
      const cwd = session?.header?.cwd;
      return cwd ? normalizePath(cwd) : '';
    } catch (error) {
      log(`读会话 ${sessionId} 的工作目录失败：${errorText(error)}`);
      return '';
    }
  }

  /** 落在路径里的工作区，最长前缀获胜；没有就回 null。 */
  function workspaceFor(target, workspaces) {
    let best = null;
    let bestLength = -1;
    for (const workspace of workspaces ?? []) {
      const workspacePath = normalizePath(workspace?.path);
      if (!workspacePath || !isUnder(target, workspacePath)) continue;
      const length = pathKey(workspacePath).length;
      if (length > bestLength) {
        best = workspace;
        bestLength = length;
      }
    }
    return best;
  }

  /**
   * 按「面板选的 > 会话所在 > 上次打开的」解析这次要看哪个工作区。
   * @param {{root?: string, sessionId?: string}} request - 客户端带的两样东西。
   * @returns {Promise<{root: string, rootFrom: string, workspaces: Array<object>}>} 解析结果与来源。
   */
  async function resolveRoot(request = {}) {
    const workspaces = await listWorkspaces();
    const picked = normalizePath(request?.root);
    if (picked) {
      lastRoot = picked;
      return { root: picked, rootFrom: 'panel', workspaces };
    }
    const cwd = sessionCwd(request?.sessionId);
    if (cwd) {
      const workspace = workspaceFor(cwd, workspaces);
      const candidate = workspace ? normalizePath(workspace.path) : cwd;
      // ② 只在这个工作区里确实有文档时才成立；否则交给 ③（规范里的「当前工作区没有文档」）。
      if (runner.listDocs(candidate, workspaces).rows.length > 0) {
        lastRoot = candidate;
        return { root: candidate, rootFrom: 'session', workspaces };
      }
    }
    if (lastRoot) return { root: lastRoot, rootFrom: 'last', workspaces };
    return { root: '', rootFrom: 'none', workspaces };
  }

  // ---------- 工具 ----------

  function toolText(action, args) {
    if (action === 'status' || action === 'peek') {
      const snapshot = runner.snapshot(args.doc);
      if (!snapshot.ok) return snapshot.error;
      if (action === 'peek') return runner.peek(args.doc, { maxChars: args.maxChars }).text;
      const lines = [
        `第 ${snapshot.round} 轮：${STATE_TEXT[snapshot.state] ?? snapshot.state}${snapshot.reasonText ? `（${snapshot.reasonText}）` : ''}。`,
        `活跃清单 ${snapshot.done}/${snapshot.total}，剩 ${snapshot.remaining} 项；已归档 ${snapshot.archivedTotal ?? 0} 项（累计 ${snapshot.completedTotal ?? 0}/${snapshot.planTotal ?? 0}）。`,
        `清单哈希 ${snapshot.hash}；归档哈希 ${snapshot.archiveHash ?? '-'}。`,
        snapshot.session ? `会话 ${snapshot.session}。` : '这一轮没有会话。',
        snapshot.gateConfigured ? '终验命令已配置（清单清空后才会跑）。' : '没有配置终验命令。',
        snapshot.foreignNote ? snapshot.foreignNote + '。' : '',
        snapshot.updated ? `状态块最后更新：${snapshot.updated}` : '',
        snapshot.note ? `面板备注：${snapshot.note.text}` : '',
        snapshot.next ? `下一步：${snapshot.next}` : '',
      ];
      return lines.filter(Boolean).join('\n');
    }
    if (action === 'start') return runner.start(args.doc, args).then((result) => result.text);
    if (action === 'stop') return runner.stop(args.doc, { cancel: Boolean(args.cancel) }).then((result) => result.text);
    if (action === 'resume') return runner.resume(args.doc).then((result) => result.text);
    if (action === 'tell') return runner.tell(args.doc, args.text).then((result) => result.text);
    if (action === 'format') {
      return runner.format(args.doc, { items: args.items, dryRun: Boolean(args.dryRun) }).then((result) => result.text);
    }
    return `不认识的动作：${action}。可用的有 start / status / stop / resume / tell / peek / format。`;
  }

  try {
    const dispose = ctx.tools.register({
      name: 'round_loop',
      description:
        '按一份任务文档顶部的状态块，一轮一轮开对话把它推下去。文档是唯一真相：start 挂上之后由 ticker 自动跑，' +
        '每一轮在工作区里新建一个顶层会话、发开场句；每个新 Agent 自己重读目标、活跃清单和最近轮次记录，按颗粒度自选这一轮做什么。' +
        '等状态写成 worked 且安静下来再发收尾句；收尾事务自动把已勾项移进 ## 已归档、追加一条事件并推进状态（一次原子写）。' +
        'ready 开一轮；running 等；worked 安静了就收尾；两个累计量（完成项、计划项）都没增加直接 blocked（假完成，不重试）；' +
        '活跃清单清空且终验命令退出 0 才写 done（终验命令只从面板配置读，不从文档、也不从 start 参数读）；blocked 不自己起来。' +
        'action：start 校验并挂上（文档存在且 adopt 过 / check 通过 / 两句模板都不为空 / 没在跑）；' +
        'status 看第几轮、状态、清单和卡住的原因；stop 写 blocked（人叫停），不删会话；resume 只从 blocked 回到 ready；' +
        'tell 给当前轮的会话说一句话；peek 只读，不发消息。' +
        'format 用你拆好的清单把文档洗成这个格式（清单由你给，规则见 round-loop-format；dryRun 只预演不写盘）。' +
        '用户说「把这份文档一轮一轮跑完」「让它自己往下推」就是指这个工具。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['start', 'status', 'stop', 'resume', 'tell', 'peek', 'format'],
            description:
              'start 挂上这份文档；status 看进度；stop 停；resume 从 blocked 恢复；tell 给当前轮说话；' +
              'peek 只看；format 用你给的清单洗文档（清单由你给，规则见 round-loop-format）。',
          },
          doc: { type: 'string', description: '任务文档的绝对路径。每个动作都要。' },
          title: { type: 'string', description: 'start 用：面板上显示的名字，不写就用文件名。' },
          open: { type: 'string', description: 'start 用：开场句模板，认 {{doc}} {{round}} {{granularity}} {{prev}}。' },
          close: { type: 'string', description: 'start 用：收尾句模板，认同样的四个变量。' },
          granularity: { type: 'string', description: 'start 用：颗粒度，一句自然语言，原样拼进开场句。' },
          maxRounds: { type: 'number', description: 'start 用：轮数上限，默认 20。终验命令不在这里配——它只能由人在面板设置里写。' },
          preset: { type: 'string', description: 'start 用：每轮新会话用的对话模式 id，不写就跟随默认。' },
          provider: { type: 'string', description: 'start 用：模型运营商，和 model 一起写才生效。' },
          model: { type: 'string', description: 'start 用：模型 id。' },
          effort: { type: 'string', description: 'start 用：思考强度。' },
          workspace: { type: 'string', description: 'start 用：会话挂到哪个工作区，默认是文档所在目录。' },
          cancel: { type: 'boolean', description: 'stop 用：顺带取消正在跑的那一轮（默认让它自然结束）。' },
          text: { type: 'string', description: 'tell 用：要送进当前轮会话的话。' },
          maxChars: { type: 'number', description: 'peek 用：最多返回多少字，默认 2000。' },
          items: {
            type: 'array',
            description:
              'format 用：你拆好的清单，一条一项 { text, checked }。文档 ## 清单 已有条目时会被忽略（返回里说几条）。',
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: '这一条要做的事，一句话，可判完成。' },
                checked: { type: 'boolean', description: '有没有证据证明已经做完；没有就 false。' },
              },
              required: ['text'],
            },
          },
          dryRun: { type: 'boolean', description: 'format 用：只预演，不写盘，返回将要插入的摘要。' },
        },
        required: ['action'],
      },
      output: {
        schema: { type: 'object', properties: { text: { type: 'string' } } },
        render(_args, value) {
          return [{ type: 'text', text: String(value?.text ?? '') }];
        },
      },
      async execute(args) {
        const input = args && typeof args === 'object' ? args : {};
        const action = String(input.action ?? '');
        try {
          if (!['start', 'status', 'stop', 'resume', 'tell', 'peek', 'format'].includes(action)) {
            return { text: `不认识的动作：${action || '（空）'}。可用的有 start / status / stop / resume / tell / peek / format。` };
          }
          if (!input.doc) return { text: '没给文档路径：doc 要一个绝对路径。' };
          const text = await toolText(action, input);
          return { text: String(text ?? '') };
        } catch (error) {
          return { text: `没做成：${error?.message ?? error}` };
        }
      },
    });
    tie(dispose);
    log(`工具注册成功（配置目录 ${configDir}）`);
  } catch (error) {
    log(`工具注册失败（不影响启动）：${errorText(error)}`);
  }

  // ---------- 规则 skill ----------
  // 规则只有一处来源（lib/format-rules.mjs）。宿主有 skills 服务就注册成可加载的 skill；
  // 没有就只随包提供，工具缺清单时把摘要放进返回文本。
  // 注册失败只让这份 skill 消失，不影响工具——沿用「每个注册各自兜底」的纪律。
  try {
    const skills = (() => {
      try {
        return ctx.get?.('skills') || null;
      } catch {
        return null;
      }
    })();
    if (skills && typeof skills.register === 'function') {
      tie(skills.register(FORMAT_SKILL));
      log(`规则 skill 注册成功（${FORMAT_SKILL_NAME}）`);
    } else {
      log('这台宿主没有 skills 服务：规则随包提供（docs/format-rules.md），工具缺清单时返回摘要');
    }
  } catch (error) {
    log(`规则 skill 注册失败（不影响工具）：${errorText(error)}`);
  }

  // ---------- 面板路由 ----------

  function send(res, code, value) {
    const body = JSON.stringify(value);
    res.statusCode = code;
    res.setHeader?.('content-type', 'application/json; charset=utf-8');
    res.setHeader?.('cache-control', 'no-store');
    res.end(body);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 2 << 20) throw new Error('请求太大');
      chunks.push(chunk);
    }
    if (chunks.length === 0) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  function openEvents(req, res, docPath) {
    res.statusCode = 200;
    res.setHeader?.('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader?.('cache-control', 'no-cache, no-transform');
    res.setHeader?.('connection', 'keep-alive');
    res.setHeader?.('x-accel-buffering', 'no');
    try {
      res.flushHeaders?.();
    } catch {}
    res.write?.('retry: 3000\n\n');
    const push = () => {
      try {
        res.write?.(`data: ${JSON.stringify(runner.snapshot(docPath))}\n\n`);
      } catch {
        // 面板断了就算了，不影响 ticker
      }
    };
    push();
    const timer = setInterval(push, 2000);
    if (typeof timer.unref === 'function') timer.unref();
    const close = () => clearInterval(timer);
    req.on?.('close', close);
    req.on?.('error', close);
    res.on?.('close', close);
  }

  /**
   * `/events?root=&sessionId=`：每 2 秒推一帧「这个工作区的文档列表」。
   * 每帧都重新解析一次 root，这样切对话（sessionId 没变、工作区变了）也能自己跟上。
   */
  function openRootEvents(req, res, request) {
    res.statusCode = 200;
    res.setHeader?.('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader?.('cache-control', 'no-cache, no-transform');
    res.setHeader?.('connection', 'keep-alive');
    res.setHeader?.('x-accel-buffering', 'no');
    try {
      res.flushHeaders?.();
    } catch {}
    res.write?.('retry: 3000\n\n');
    let closed = false;
    const push = async () => {
      if (closed) return;
      try {
        const resolved = await resolveRoot(request);
        const docs = runner.listDocs(resolved.root, resolved.workspaces);
        if (closed) return;
        res.write?.(
          `data: ${JSON.stringify({
            ok: true,
            root: resolved.root,
            rootFrom: resolved.rootFrom,
            rows: docs.rows,
            others: docs.others,
          })}\n\n`,
        );
      } catch (error) {
        log(`列表 SSE 取数失败：${errorText(error)}`);
        try {
          if (!closed) res.write?.(`data: ${JSON.stringify({ ok: false, error: error?.message ?? String(error) })}\n\n`);
        } catch {}
      }
    };
    const timer = setInterval(() => {
      push().catch(() => {});
    }, 2000);
    if (typeof timer.unref === 'function') timer.unref();
    const close = () => {
      closed = true;
      clearInterval(timer);
    };
    req.on?.('close', close);
    req.on?.('error', close);
    res.on?.('close', close);
    push().catch(() => {});
  }

  async function handleRoute(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    try {
      if (url.pathname === `${ROUTE}/client-log` && req.method === 'POST') {
        const body = await readBody(req);
        log(`[web] ${String(body?.text || '').slice(0, 2000)}`);
        return send(res, 200, { ok: true });
      }

      if (url.pathname === `${ROUTE}/state` && req.method === 'GET') {
        const docPath = url.searchParams.get('doc') || '';
        return send(res, 200, { ok: true, ...runner.snapshot(docPath) });
      }

      if (url.pathname === `${ROUTE}/workspaces` && req.method === 'GET') {
        const sessionId = url.searchParams.get('sessionId') || '';
        const workspaces = await listWorkspaces();
        const cwd = sessionCwd(sessionId);
        const rows = workspaces.map((workspace) => {
          const workspacePath = normalizePath(workspace?.path);
          const docs = runner.listDocs(workspacePath, workspaces).rows;
          return {
            id: String(workspace?.id ?? ''),
            title: String(workspace?.title || path.basename(workspacePath) || workspacePath),
            path: workspacePath,
            hasDocs: docs.length > 0,
            running: docs.some((row) => row.state === 'running' || row.state === 'closing'),
            current: Boolean(cwd) && isUnder(cwd, workspacePath),
          };
        });
        return send(res, 200, { ok: true, workspaces: rows });
      }

      if (url.pathname === `${ROUTE}/docs` && req.method === 'GET') {
        const resolved = await resolveRoot({
          root: url.searchParams.get('root') || '',
          sessionId: url.searchParams.get('sessionId') || '',
        });
        const docs = runner.listDocs(resolved.root, resolved.workspaces);
        return send(res, 200, {
          ok: true,
          root: resolved.root,
          rootFrom: resolved.rootFrom,
          rows: docs.rows,
          others: docs.others,
        });
      }

      if (url.pathname === `${ROUTE}/events` && req.method === 'GET') {
        const docPath = url.searchParams.get('doc') || '';
        // 旧入口（?doc=）保持可用；新面板用 ?root=&sessionId= 拿列表。
        if (docPath) return openEvents(req, res, docPath);
        return openRootEvents(req, res, {
          root: url.searchParams.get('root') || '',
          sessionId: url.searchParams.get('sessionId') || '',
        });
      }

      if (url.pathname === `${ROUTE}/action` && req.method === 'POST') {
        const body = await readBody(req);
        const docPath = String(body?.doc || '');
        const action = String(body?.action || '');
        if (action === 'save') {
          const { writeConfig } = await import('./config-store.mjs');
          const saved = writeConfig(docPath, body?.config ?? {}, { dir: configDir });
          return send(res, 200, { ok: true, text: `配置已保存到 ${saved.file}`, config: saved.config });
        }
        if (action === 'start') {
          const result = await runner.start(docPath, body?.config ?? body ?? {});
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'stop') {
          const result = await runner.stop(docPath, { cancel: Boolean(body?.cancel) });
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'resume') {
          const result = await runner.resume(docPath);
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'tell') {
          const result = await runner.tell(docPath, body?.text);
          return send(res, 200, { ok: result.ok, text: result.text });
        }
        if (action === 'check') {
          // 只读：逐条返回 check 的问题与下一步，一个字节都不写。
          const result = runner.check(docPath);
          return send(res, 200, { ...result });
        }
        if (action === 'format') {
          const result = await runner.format(docPath, { items: body?.items, dryRun: Boolean(body?.dryRun) });
          return send(res, 200, { ...result, ok: Boolean(result.ok) });
        }
        return send(res, 400, { ok: false, error: `不认识的 action：${action || '（空）'}` });
      }

      return send(res, 404, { ok: false, error: '没有这条路由' });
    } catch (error) {
      log(`面板请求失败：${errorText(error)}`);
      try {
        return send(res, 500, { ok: false, error: error?.message ?? String(error) });
      } catch {
        try {
          res.destroy?.();
        } catch {}
      }
    }
  }

  // 资源一律挂到 ctx.effect 上：Cordis 用「新一代先 apply、上一代后 unload」的顺序重载，
  // 返回清理函数的写法在 reload 时会漏掉（上一代的路由/工具会留在服务里）。
  function tie(dispose) {
    if (typeof dispose !== 'function') return;
    if (typeof ctx.effect === 'function') {
      try {
        ctx.effect(() => dispose);
        return;
      } catch (error) {
        log(`挂清理钩子失败：${errorText(error)}`);
      }
    }
    disposers.push(dispose);
  }

  function registerRoute(attempt = 0) {
    try {
      const dispose = ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE,
        handler: (req, res) => {
          // 面板这条路径自己不能把异常抛给上层：吞掉、记日志、回 500。
          Promise.resolve(handleRoute(req, res)).catch((error) => {
            log(`面板请求异常：${errorText(error)}`);
          });
        },
      });
      tie(dispose);
      if (attempt > 0) log(`面板路由重试注册成功（第 ${attempt} 次）`);
    } catch (error) {
      const text = String(error?.message ?? error);
      // 重载窗口里上一代还占着这个前缀：等它 unload 完再试。只重试有限次，不刷屏。
      if (text.includes('duplicate') && attempt < 3) {
        const timer = setTimeout(() => registerRoute(attempt + 1), 1500);
        timer.unref?.();
        return;
      }
      log(`面板路由注册失败（不影响 runner）：${errorText(error)}`);
    }
  }

  registerRoute();

  // ---------- ticker ----------

  let timer = null;
  try {
    timer = setInterval(() => {
      runner.tickAll().catch((error) => log(`tick 失败：${errorText(error)}`));
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    const stopTicker = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    disposers.push(stopTicker);
    tie(stopTicker);
    log(`ticker 启动：每 ${intervalMs} 毫秒读一次 ${configDir}`);
  } catch (error) {
    log(`ticker 启动失败：${errorText(error)}`);
  }

  return () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose?.();
      } catch {
        // 清理失败不影响退出
      }
    }
  };
}

export { ROUTE as ROUND_LOOP_ROUTE };
