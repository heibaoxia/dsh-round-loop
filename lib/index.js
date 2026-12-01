// Host 半身：注册 round_loop 工具与面板路由，并把 ticker 挂上。
//
// 两条纪律（照抄 ../dsh-openspec-pipeline 已经踩过的坑）：
//   · apply 外面永远套一层 try —— Host 半身抛异常会让整机起不来；
//   · 每个注册各自兜底 —— 工具有问题只让工具消失，不该拦住 Host 启动。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import { createRunner, configEchoLines } from './runner.mjs';
import { loadPlan, planPaths, readPlan } from './plan-store.mjs';
import {
  roundLoopDir,
  normalizePath,
  pathKey,
  isUnder,
  readConfig,
  writeConfig,
  savePlanSession,
  saveTemplate,
  deleteTemplate,
  setDefaultTemplate,
  writeSchedule,
} from './config-store.mjs';
import { FORMAT_SKILL, FORMAT_SKILL_NAME } from './format-rules.mjs';
import { formatScheduleView } from './core/schedule.mjs';

export const inject = ['tools', 'webServer'];

const ROUTE = '/round-loop/api';
const DEFAULT_INTERVAL_MS = 1500;
const MAX_INTERVAL_MS = 2000;
const MIN_INTERVAL_MS = 50;

// 十个动作，不多不少（规范：十个动作，不多不少）。顺序就是枚举与错误提示里的顺序。
const ACTIONS = Object.freeze(['start', 'status', 'stop', 'resume', 'tell', 'peek', 'format', 'load', 'save', 'check']);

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
  // 解析顺序固定：① 面板选的已登记工作区 ② 当前会话所在。
  // 没有 ③「上次打开的」：当前工作区空着也要留在原地显示空状态，不许悄悄跳到别的仓库。
  // 解析结果只用来决定「面板看哪里」，不参与任何轮次判定，也不写计划配置。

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

  // ---------- 宿主目录：对话模式 / 运营商 / 模型 / 思考强度 ----------
  //
  // 一律问宿主，不维护第二份名单。任何一个目录读不到都只影响那一个下拉：
  // 返回空名单 + 可解释的 error，绝不让整条路由或面板的其他部分失败。

  const CATALOG_TIMEOUT_MS = 3000;
  let modelsCache = { at: 0, value: [] };

  function withTimeout(pending, fallback, timeoutMs = CATALOG_TIMEOUT_MS) {
    let timer = null;
    try {
      const promise = Promise.resolve(pending);
      promise.catch(() => {});
      // 超时后原请求自己失败也要有人接住，否则会变成 unhandled rejection。
      const guarded = promise.finally(() => {
        if (timer) clearTimeout(timer);
      });
      guarded.catch(() => {});
      return Promise.race([
        guarded,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(fallback), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } catch {
      return Promise.resolve(fallback);
    }
  }

  /** 对话模式：只列这台宿主真装了的。 */
  async function listPresets() {
    let raw = [];
    let error = '';
    try {
      const service = ctx.get?.('agentPresets');
      if (!service || typeof service.list !== 'function') {
        error = '这台宿主的插件接口里没有 agentPresets，列不出对话模式。';
      } else {
        const result = await withTimeout(service.list(), null);
        raw = Array.isArray(result) ? result : Array.isArray(result?.presets) ? result.presets : [];
        if (raw.length === 0) error = '这台机器上还没有装任何对话模式。';
      }
    } catch (failure) {
      error = `读不到对话模式：${errorText(failure)}`;
    }
    const presets = raw
      .filter((preset) => preset && preset.id)
      .map((preset) => ({
        id: String(preset.id),
        name: String(preset.name || preset.id),
        description: String(preset.description || ''),
        isDefault: Boolean(preset.isDefault),
        broken: String(preset.broken || ''),
      }));
    return { presets, error: presets.length > 0 ? '' : error };
  }

  /** 运营商 / 模型目录；只缓存读到的结果，空目录不缓存（适配器可能还没挂上）。 */
  async function listModelDirectory(force = false) {
    if (!force && Date.now() - modelsCache.at < 60_000) return { providers: modelsCache.value, error: '' };
    let llm = null;
    try {
      llm = ctx.get?.('llm') || null;
    } catch (failure) {
      return { providers: [], error: `读不到模型目录：${errorText(failure)}` };
    }
    if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
      return { providers: [], error: '这台宿主的插件接口里没有 llm，列不出运营商与模型。' };
    }
    let providers = [];
    try {
      providers = llm.listProviders() || [];
    } catch (failure) {
      return { providers: [], error: `读运营商目录失败：${errorText(failure)}` };
    }
    const rows = await Promise.all(
      providers.map(async (provider) => {
        const id = String(provider?.id || '');
        let models = [];
        try {
          models = (await withTimeout(llm.listModels(id), [])) || [];
        } catch (failure) {
          log(`读 ${id} 的模型失败：${errorText(failure)}`);
          models = [];
        }
        return {
          id,
          name: String(provider?.name || id),
          models: (models || [])
            .filter((model) => model && model.id)
            .map((model) => ({ id: String(model.id), name: String(model.name || model.id) })),
        };
      }),
    );
    const value = rows.filter((row) => row.id);
    if (value.length > 0) modelsCache = { at: Date.now(), value };
    return { providers: value, error: value.length > 0 ? '' : '这台机器上还没有可用的模型。' };
  }

  /** 某个模型支持哪些思考强度：问适配器，别猜。 */
  async function resolveModelEfforts(provider, model) {
    if (!provider || !model) return null;
    let llm = null;
    try {
      llm = ctx.get?.('llm') || null;
    } catch (failure) {
      return { efforts: [], defaultEffort: '', error: `读不到思考强度：${errorText(failure)}` };
    }
    if (!llm || typeof llm.resolveModelInfo !== 'function') {
      return { efforts: [], defaultEffort: '', error: '这台宿主的 llm 服务不提供模型信息，列不出思考强度。' };
    }
    try {
      const info = await withTimeout(llm.resolveModelInfo(provider, model), null);
      return {
        efforts: (info?.reasoning?.efforts || []).map((entry) => ({
          id: String(entry.id),
          name: String(entry.name || entry.id),
        })),
        defaultEffort: String(info?.reasoning?.defaultEffort || ''),
        error: '',
      };
    } catch (failure) {
      return { efforts: [], defaultEffort: '', error: `读不到这个模型的思考强度：${errorText(failure)}` };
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
   * 按「面板选的已登记工作区 > 当前会话所在」解析这次要看哪个工作区。
   * 没手动选、会话又没有工作目录时回空串（面板显示空状态），不回退到任何历史路径。
   * @param {{root?: string, sessionId?: string}} request - 客户端带的两样东西。
   * @returns {Promise<{root: string, rootFrom: string, workspaces: Array<object>}>} 解析结果与来源。
   */
  async function resolveRoot(request = {}) {
    const workspaces = await listWorkspaces();
    const picked = normalizePath(request?.root);
    // 只认宿主登记过的工作区：旧版本存下来的任意目录路径一律不认，回到跟随当前对话。
    const pickedWorkspace = picked
      ? workspaces.find((workspace) => pathKey(workspace?.path) === pathKey(picked))
      : null;
    if (pickedWorkspace) {
      return { root: normalizePath(pickedWorkspace.path), rootFrom: 'panel', workspaces };
    }
    const cwd = sessionCwd(request?.sessionId);
    if (cwd) {
      const workspace = workspaceFor(cwd, workspaces);
      // 当前工作区里一份文档都没有也要留在原地：空列表是正确结果，不是回退信号。
      return { root: workspace ? normalizePath(workspace.path) : cwd, rootFrom: 'session', workspaces };
    }
    return { root: '', rootFrom: 'none', workspaces };
  }

  // ---------- 单计划视图 ----------
  //
  // 面板只盯一份计划：<工作区>/round-loop/plan.md。
  // 三种状态（已加载 / 空 / 读不了）全部在这里判定，客户端只负责画，不再自己拼。
  // 工作区只跟随当前对话，没有「面板选的」这一级：面板不带 root 来，谁也不用猜。

  /** 工作区显示名：先问宿主登记表，没有就用目录名。 */
  function workspaceNameOf(root, workspaces) {
    const target = normalizePath(root);
    if (!target) return '';
    const found = (workspaces ?? []).find((workspace) => pathKey(workspace?.path) === pathKey(target));
    const title = String(found?.title ?? '').trim();
    return title || path.basename(target) || target;
  }

  // 原生文件对话框：宿主有 dialog 服务就先用它；否则只在 Electron 主进程里问 electron。
  // 探一次就记住（null 也算结论），别每个面板帧都去 require 一次。
  let dialogProbe;
  async function nativeDialog() {
    if (dialogProbe !== undefined) return dialogProbe;
    dialogProbe = await probeNativeDialog();
    return dialogProbe;
  }

  async function probeNativeDialog() {
    try {
      const service = ctx.get?.('dialog');
      if (service && typeof service.showOpenDialog === 'function') return service;
    } catch {
      // 服务取不到就当没有，接着问 electron
    }
    if (!process.versions?.electron) return null;
    try {
      const electron = createRequire(import.meta.url)('electron');
      if (electron && typeof electron.dialog?.showOpenDialog === 'function') return electron.dialog;
    } catch {
      // 拿不到 electron 就等于没有原生对话框
    }
    return null;
  }

  function emptyPlanInfo(root, message) {
    const paths = planPaths(root || '.');
    return {
      state: 'none',
      path: root ? paths.plan : '',
      dir: root ? paths.dir : '',
      archive: root ? paths.archive : '',
      exists: false,
      readable: false,
      reason: 'missing',
      message,
      backup: '',
      source: '',
      formattedAt: '',
      snapshot: null,
      config: null,
    };
  }

  /**
   * 面板要的那一份快照：工作区 + 计划的三种状态。
   * 失败也只回结构化结果，不 throw（面板拿不到数据时显示原因，不是白屏）。
   * @param {string} sessionId - 当前对话；工作区跟着它走。
   * @returns {Promise<object>} { ok, root, rootFrom, workspaceName, dialogAvailable, plan }
   */
  async function planView(sessionId = '') {
    let resolved;
    try {
      resolved = await resolveRoot({ sessionId });
    } catch (error) {
      return {
        ok: false,
        root: '',
        rootFrom: 'none',
        workspaceName: '',
        dialogAvailable: false,
        plan: emptyPlanInfo('', `解析工作区失败：${errorText(error)}`),
        error: `解析工作区失败：${errorText(error)}`,
      };
    }
    const root = resolved.root;
    const base = {
      ok: true,
      root,
      rootFrom: resolved.rootFrom,
      workspaceName: workspaceNameOf(root, resolved.workspaces),
      dialogAvailable: Boolean(await nativeDialog()),
    };
    if (!root) {
      return { ...base, plan: emptyPlanInfo('', '还没有解析出工作区：先在左边打开一个对话。') };
    }

    let plan;
    try {
      plan = readPlan(root);
    } catch (error) {
      const paths = planPaths(root);
      return {
        ...base,
        plan: {
          ...emptyPlanInfo(root, `读不了这份计划：${errorText(error)}`),
          state: 'unreadable',
          path: paths.plan,
          exists: true,
        },
      };
    }

    const info = {
      state: 'empty',
      path: plan.plan,
      dir: plan.dir,
      archive: plan.archive,
      exists: Boolean(plan.exists),
      readable: Boolean(plan.ok),
      reason: String(plan.reason ?? ''),
      message: String(plan.message ?? ''),
      backup: String(plan.backup ?? ''),
      source: String(plan.source ?? ''),
      formattedAt: String(plan.formattedAt ?? ''),
      snapshot: null,
      config: null,
    };
    if (!plan.ok) {
      // 「读不了」与「还没有」是两回事：前者要给出原因和最近一份备份。
      return { ...base, plan: { ...info, state: plan.reason === 'missing' ? 'empty' : 'unreadable' } };
    }

    const snap = runner.snapshot(plan.plan);
    if (!snap.ok) {
      return {
        ...base,
        plan: {
          ...info,
          state: 'unreadable',
          readable: false,
          message: String(snap.error || info.message),
        },
      };
    }
    return {
      ...base,
      plan: { ...info, state: 'loaded', snapshot: snap, config: snap.config ?? {} },
    };
  }

  // ---------- 工具 ----------

  /** 终验命令只能由人配：工具动作里传了 gate 就当没传，并在返回里说明一句。 */
  function withGateNote(text, input) {
    const gate = input?.gate;
    if (gate === undefined || String(gate ?? '').trim() === '') return text;
    return `${text}\n终验命令（gate）只能由人在面板里配置：这次传的 gate 被忽略了，配置没动。`;
  }

  /** 工作时间表同理：它是成本边界，agent 不能自己把窗口放宽（与 gate 同一条边界）。 */
  function withScheduleNote(text, input) {
    if (input?.schedule === undefined) return text;
    return `${text}\n工作时间表（schedule）只能由人在面板里配置：这次传的 schedule 被忽略了，配置没动。`;
  }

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
        // 当前配置原文：模型刚写进去的，它需要读回来核对（终验命令只回「配了没有」）。
        ...configEchoLines(snapshot.config, {
          configExists: snapshot.configExists,
          configFile: snapshot.configFile,
          gateConfigured: snapshot.gateConfigured,
        }),
        // 工作时间只回摘要：不回显整份节假日列表（规范：最多说条数）。
        formatScheduleView(snapshot.window),
        snapshot.foreignNote ? snapshot.foreignNote + '。' : '',
        snapshot.updated ? `状态块最后更新：${snapshot.updated}` : '',
        snapshot.note ? `面板备注：${snapshot.note.text}` : '',
        snapshot.next ? `下一步：${snapshot.next}` : '',
      ];
      return lines.filter(Boolean).join('\n');
    }
    if (action === 'load') return runner.load(args.doc, { workspace: args.workspace }).text;
    if (action === 'save') return runner.save(args.doc, args).text;
    if (action === 'check') return runner.check(args.doc).text;
    if (action === 'start') return runner.start(args.doc, args).then((result) => result.text);
    if (action === 'stop') return runner.stop(args.doc, { force: Boolean(args.force) }).then((result) => result.text);
    if (action === 'resume') return runner.resume(args.doc).then((result) => result.text);
    if (action === 'tell') return runner.tell(args.doc, args.text).then((result) => result.text);
    if (action === 'format') {
      return runner.format(args.doc, { items: args.items, dryRun: Boolean(args.dryRun) }).then((result) => result.text);
    }
    return `不认识的动作：${action}。可用的有 ${ACTIONS.join(' / ')}。`;
  }

  try {
    const dispose = ctx.tools.register({
      name: 'round_loop',
      description:
        '按一份任务文档顶部的状态块，一轮一轮开对话把它推下去。文档是唯一真相：start 挂上之后由 ticker 自动跑，' +
        '每一轮在工作区里新建一个顶层会话、发开场句；每个新 Agent 自己重读目标、活跃清单和最近轮次记录，按颗粒度自选这一轮做什么。' +
        '等状态写成 worked 且安静下来再发收尾句；收尾事务自动把已勾项移进 ## 已归档、追加一条事件并推进状态（一次原子写）。' +
        'ready 开一轮；running 等；worked 安静了就收尾；两个累计量（完成项、计划项）都没增加直接 blocked（假完成，不重试）；' +
        '活跃清单清空且终验命令退出 0 才写 done（终验命令只从面板配置读，不从文档、也不从参数读）；blocked 不自己起来。' +
        '写一份 Loop 的顺序：check → load → format → save →（人点开始）。' +
        'action：check 只读自检，逐条给问题与下一步；' +
        'load 把一份自查通过的文档放进工作区的计划位（workspace 指定工作区，不写就用文档所在目录），源文件不动；' +
        'save 只写配置（两句模板、颗粒度、轮数、等待超时、会话设置），不改文档状态；' +
        'start = save + 上膛（校验通过才写配置，再把状态写成 ready，下一拍自动开跑）；' +
        'status 看第几轮、状态、清单、卡住原因，并回显当前配置；' +
        'stop 排「本轮结束后停」：这一轮照常收完，下一轮不开；带 force 立刻停住（会话不动）；' +
        'resume 只从 blocked 回到 ready（面板上叫「重跑这一轮」）；tell 给当前轮的会话说一句话；peek 只读，不发消息；' +
        'format 用你拆好的清单把文档洗成这个格式（清单由你给，规则见 round-loop-format；dryRun 只预演不写盘）。' +
        '终验命令只能由人在面板里配置，传了也会被忽略。' +
        '用户说「把这份文档一轮一轮跑完」「让它自己往下推」就是指这个工具。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [...ACTIONS],
            description:
              'check 只读自检；load 放进计划位；save 只写配置；start 挂上这份文档；status 看进度并回显配置；' +
              'stop 排本轮结束后停（force 立刻停住，会话不动）；resume 从 blocked 回到 ready（面板上叫「重跑这一轮」）；' +
              'tell 给当前轮说话；peek 只看；' +
              'format 用你给的清单洗文档（清单由你给，规则见 round-loop-format）。',
          },
          doc: { type: 'string', description: '任务文档的绝对路径。每个动作都要。' },
          title: { type: 'string', description: 'save / start 用：面板上显示的名字，不写就用文件名。' },
          open: { type: 'string', description: 'save / start 用：开场句模板，认 {{doc}} {{round}} {{granularity}} {{prev}}。' },
          close: { type: 'string', description: 'save / start 用：收尾句模板，认同样的四个变量。' },
          granularity: { type: 'string', description: 'save / start 用：颗粒度，一句自然语言，原样拼进开场句。' },
          maxRounds: { type: 'number', description: 'save / start 用：轮数上限，默认 20。终验命令不在这里配——它只能由人在面板设置里写。' },
          waitTimeoutMinutes: { type: 'number', description: 'save / start 用：一轮最多等外部条件多久（分钟），默认 720。' },
          preset: { type: 'string', description: 'save / start 用：每轮新会话用的对话模式 id，不写就跟随默认。' },
          provider: { type: 'string', description: 'save / start 用：模型运营商，和 model 一起写才生效。' },
          model: { type: 'string', description: 'save / start 用：模型 id。' },
          effort: { type: 'string', description: 'save / start 用：思考强度。' },
          workspace: {
            type: 'string',
            description: 'load / start 用：工作区绝对路径。load 不写就用文档所在目录；start 决定会话挂在哪里。',
          },
          force: {
            type: 'boolean',
            description:
              'stop 用：默认软停（这一轮照常收完再停）；true = 强制停，立刻写 blocked(human-force-stop)，会话不取消、不打断。',
          },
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
          if (!ACTIONS.includes(action)) {
            return { text: `不认识的动作：${action || '（空）'}。可用的有 ${ACTIONS.join(' / ')}。` };
          }
          if (!input.doc) return { text: '没给文档路径：doc 要一个绝对路径。' };
          const text = await toolText(action, input);
          return { text: withScheduleNote(withGateNote(String(text ?? ''), input), input) };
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

  /**
   * `/plan/events?sessionId=`：每 2 秒推一帧「当前对话所在工作区的这一份计划」。
   * 每帧都重新解析一次工作区，所以左边切对话（sessionId 变了就换一条连接）或换工作区都能自己跟上。
   */
  function openPlanEvents(req, res, sessionId) {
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
        const payload = await planView(sessionId);
        if (closed) return;
        res.write?.(`data: ${JSON.stringify(payload)}\n\n`);
      } catch (error) {
        log(`计划 SSE 取数失败：${errorText(error)}`);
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

      if (url.pathname === `${ROUTE}/settings` && req.method === 'GET') {
        const docPath = url.searchParams.get('doc') || '';
        const provider = url.searchParams.get('provider') || '';
        const model = url.searchParams.get('model') || '';
        let catalogs = { presets: [], presetError: '', providers: [], providerError: '' };
        try {
          const [presetRoster, modelRoster] = await Promise.all([listPresets(), listModelDirectory()]);
          catalogs = {
            presets: presetRoster.presets,
            presetError: presetRoster.error,
            providers: modelRoster.providers,
            providerError: modelRoster.error,
          };
        } catch (failure) {
          log(`读会话设置目录失败：${errorText(failure)}`);
          catalogs.presetError = `读不到对话模式：${errorText(failure)}`;
        }
        let modelInfo = null;
        try {
          modelInfo = await resolveModelEfforts(provider, model);
        } catch (failure) {
          modelInfo = { efforts: [], defaultEffort: '', error: `读不到思考强度：${errorText(failure)}` };
        }
        const view = runner.settingsView(docPath);
        return send(res, 200, { ok: true, ...view, catalogs, modelInfo });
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

      if (url.pathname === `${ROUTE}/plan` && req.method === 'GET') {
        // 面板只盯这一份：当前对话所在工作区的 round-loop/plan.md。
        const view = await planView(url.searchParams.get('sessionId') || '');
        return send(res, 200, view);
      }

      if (url.pathname === `${ROUTE}/plan/events` && req.method === 'GET') {
        return openPlanEvents(req, res, url.searchParams.get('sessionId') || '');
      }

      if (url.pathname === `${ROUTE}/dialog` && req.method === 'POST') {
        // 桌面端的系统文件对话框：只列 .md。拿不到原生对话框就明文说不可用，
        // 客户端据此禁用「浏览…」——手填路径永远可用。
        const dialog = await nativeDialog();
        if (!dialog) {
          return send(res, 200, {
            ok: false,
            available: false,
            canceled: false,
            path: '',
            error: '这台宿主没有原生文件对话框：在路径框里手填绝对路径。',
          });
        }
        try {
          const picked = await dialog.showOpenDialog({
            title: '选择任务文档',
            properties: ['openFile'],
            filters: [{ name: 'Markdown', extensions: ['md'] }],
          });
          const filePath = Array.isArray(picked?.filePaths) ? String(picked.filePaths[0] ?? '') : '';
          if (picked?.canceled || !filePath) {
            return send(res, 200, { ok: true, available: true, canceled: true, path: '' });
          }
          return send(res, 200, { ok: true, available: true, canceled: false, path: filePath });
        } catch (error) {
          return send(res, 200, {
            ok: false,
            available: true,
            canceled: false,
            path: '',
            error: `打不开系统对话框：${errorText(error)}`,
          });
        }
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
        const DOC_FREE_ACTIONS = new Set(['save-template', 'delete-template', 'set-default-template', 'save-schedule']);
        if (!docPath && !DOC_FREE_ACTIONS.has(action)) {
          return send(res, 400, { ok: false, error: '这个动作需要一个文档路径（doc）' });
        }
        if (action === 'register') {
          // 显式登记：先只读校验，通过才写配置。校验失败时一个字节都不写。
          const checked = runner.check(docPath);
          if (!checked.passed) {
            return send(res, 200, {
              ok: false,
              registered: false,
              exitCode: checked.exitCode ?? 1,
              problems: checked.problems ?? [],
              warnings: checked.warnings ?? [],
              next: checked.next ?? '',
              text: checked.text,
            });
          }
          const saved = writeConfig(docPath, {}, { dir: configDir });
          return send(res, 200, {
            ok: true,
            registered: true,
            text: `已使用 ${docPath}`,
            config: saved.config,
            snapshot: runner.snapshot(docPath),
          });
        }
        if (action === 'save-schedule') {
          // 工作时间表是全局的一份：不需要 doc，校验不过就整次拒绝，settings.json 一个字节不动。
          const saved = writeSchedule(body?.schedule, { dir: configDir });
          if (!saved.ok) {
            return send(res, 200, { ok: false, error: saved.error, errors: saved.errors, file: saved.file });
          }
          return send(res, 200, {
            ok: true,
            text: '工作时间表已保存（全局设置，所有计划共用；plan.md 没动）。',
            file: saved.file,
            schedule: saved.schedule,
            scheduleView: runner.scheduleView(),
          });
        }
        if (action === 'save') {
          // 保存设置不负责登记：没登记过的文档必须先走「加载这份文档」（load-plan）。
          const current = readConfig(docPath, { dir: configDir });
          if (!current.exists) {
            return send(res, 200, {
              ok: false,
              registered: false,
              error: '这份文档还没加载进来：先在「选择文档」里加载它，再保存设置。',
            });
          }
          // 一个保存按钮写两处：任务指令进计划配置，四项会话设置进 ~/.dsh/round-loop/settings.json。
          const wantsSession = body?.session !== undefined || body?.templateId !== undefined;
          const wantsConfig = body?.config !== undefined;
          if (!wantsSession && !wantsConfig) {
            return send(res, 200, { ok: false, error: '没给要保存的内容：至少要 config 或 session 其中一项。' });
          }
          let config = current.config;
          let template = null;
          let settingsFile = '';
          let configFile = '';
          if (wantsSession) {
            const saved = savePlanSession(
              docPath,
              { values: body?.session, templateId: body?.templateId },
              { dir: configDir },
            );
            if (!saved.ok) return send(res, 200, { ok: false, error: saved.error });
            config = saved.config;
            template = saved.template ?? null;
            settingsFile = saved.file;
          }
          if (wantsConfig) {
            const saved = writeConfig(docPath, body?.config ?? {}, { dir: configDir });
            config = saved.config;
            configFile = saved.file;
          }
          const text = [
            wantsSession
              ? template
                ? `已套用模板「${template.name}」，会话设置保存到 ${settingsFile}`
                : `会话设置已保存到 ${settingsFile}`
              : '',
            wantsConfig ? `任务指令已保存到 ${configFile}` : '',
          ]
            .filter(Boolean)
            .join('；');
          return send(res, 200, { ok: true, text, config, template });
        }
        if (action === 'load-plan') {
          // 把一份通过校验的文档放进当前工作区的计划位。
          // 落点由 Host 按 sessionId 解析，客户端不能自己指定目录；源文件一个字节都不动。
          const resolved = await resolveRoot({ sessionId: String(body?.sessionId ?? '') });
          if (!resolved.root) {
            return send(res, 200, { ok: false, error: '还没有解析出工作区：先在左边打开一个对话。' });
          }
          const loaded = loadPlan(resolved.root, docPath);
          let registered = null;
          if (loaded.ok) {
            try {
              registered = writeConfig(loaded.target, {}, { dir: configDir });
            } catch (error) {
              log(`登记计划失败：${errorText(error)}`);
            }
          }
          return send(res, 200, {
            ...loaded,
            ok: Boolean(loaded.ok),
            registered: Boolean(registered),
            configFile: registered?.file ?? '',
            plan: (await planView(String(body?.sessionId ?? ''))).plan,
          });
        }
        if (action === 'save-template') {
          const saved = saveTemplate({ id: body?.id, name: body?.name, settings: body?.session }, { dir: configDir });
          if (!saved.ok) return send(res, 200, { ok: false, error: saved.error });
          return send(res, 200, { ok: true, text: `模板「${saved.template.name}」已保存`, ...saved });
        }
        if (action === 'delete-template') {
          const saved = deleteTemplate(body?.id, { dir: configDir });
          return send(res, 200, { ok: true, removed: saved.removed, settings: saved.settings, file: saved.file });
        }
        if (action === 'set-default-template') {
          const saved = setDefaultTemplate(body?.id, { dir: configDir });
          if (!saved.ok) return send(res, 200, { ok: false, error: saved.error, settings: saved.settings });
          return send(res, 200, { ok: true, settings: saved.settings, file: saved.file });
        }
        if (action === 'start') {
          const result = await runner.start(docPath, body?.config ?? body ?? {});
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'stop') {
          // 软停：这一轮照常收完，下一轮不开；force：立刻停住，会话不动。
          // 面板只看快照里的 stopAfter（没有 cancel 这条路）。
          const result = await runner.stop(docPath, { force: Boolean(body?.force) });
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'resume') {
          const result = await runner.resume(docPath);
          return send(res, 200, { ok: result.ok, text: result.text, snapshot: runner.snapshot(docPath) });
        }
        if (action === 'skip-wait') {
          // 人不想等了：清掉这一轮的 wait 与探针记录，状态仍是 worked，静默窗过后照常收尾。
          const result = await runner.skipWait(docPath);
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
        if (action === 'format-copy') {
          // 预览与落盘走同一条只读源文件路径；写只写这个工作区的 round-loop/plan.md（覆盖前归档）。
          // root 由面板带上（它解析出来的工作区）；没带就按源文件推工作区，落在 <工作区>/round-loop/。
          const result = await runner.formatCopy(docPath, {
            items: body?.items,
            dryRun: Boolean(body?.dryRun),
            expectSourceHash: body?.expectSourceHash,
            root: body?.root,
          });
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
