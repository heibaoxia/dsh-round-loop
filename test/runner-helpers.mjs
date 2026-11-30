// 新测试公用：假 Host、假会话、临时配置目录。
//
// 这里不碰 DSH：Host 半身与 runner 都按「注入服务」写，测试喂假的就是全部真相。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseDocument, blockRange } from '../lib/core/doc.mjs';
import { statusOf } from '../lib/core/status.mjs';
import { renderStateBlock } from '../lib/core/state-block.mjs';
import { writeConfig, readConfig, configFileFor } from '../lib/config-store.mjs';
import { createRunner } from '../lib/runner.mjs';
import { taskDoc, stateBlock } from './helpers.mjs';

export function tempDir(prefix = 'round-loop-runner-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    path: (name) => path.join(dir, name),
    configDir: path.join(dir, 'config'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function writeDoc(dir, name, text) {
  const target = path.join(dir, name);
  fs.writeFileSync(target, text, 'utf8');
  return target;
}

export function makeDoc(dir, name = 'plan.md', options = {}) {
  return writeDoc(dir, name, taskDoc(options));
}

/** 直接改状态块（模拟人手工改文档 / agent 自己写）。 */
export function stampState(docPath, mutate) {
  const text = fs.readFileSync(docPath, 'utf8');
  const doc = parseDocument(text);
  const model = { ...doc.block, extras: { ...doc.block.extras } };
  mutate(model);
  const range = blockRange(doc);
  const next = text.slice(0, range.start) + renderStateBlock(model, { eol: doc.eol }) + text.slice(range.end);
  fs.writeFileSync(docPath, next, 'utf8');
  return next;
}

export function inspect(docPath) {
  const doc = parseDocument(fs.readFileSync(docPath, 'utf8'));
  return { doc, block: doc.block, ...statusOf(doc) };
}

export function saveConfig(configDir, docPath, patch = {}) {
  return writeConfig(docPath, patch, { dir: configDir }).config;
}

export function loadConfig(configDir, docPath) {
  return readConfig(docPath, { dir: configDir });
}

export function configFile(configDir, docPath) {
  return configFileFor(docPath, { dir: configDir });
}

export function ageFile(filePath, milliseconds) {
  const when = new Date(Date.now() - milliseconds);
  fs.utimesSync(filePath, when, when);
}

export function setMtime(filePath, epochMs) {
  const when = new Date(epochMs);
  fs.utimesSync(filePath, when, when);
}

export function makeReadOnly(filePath) {
  // POSIX 上只读文件照样能被 rename 覆盖，要连目录一起锁，临时文件才落不了地。
  const directory = path.dirname(filePath);
  const lockDirectory = process.platform !== 'win32';
  if (lockDirectory) fs.chmodSync(directory, 0o555);
  fs.chmodSync(filePath, 0o444);
  return () => {
    if (lockDirectory) fs.chmodSync(directory, 0o755);
    fs.chmodSync(filePath, 0o666);
  };
}

export function fakeController(options = {}) {
  const calls = { create: [], prompt: [], selectModel: [], cancel: [], state: [] };
  let counter = 0;
  const controller = {
    async create(args) {
      calls.create.push(args);
      counter += 1;
      if (options.createDelay) await new Promise((resolve) => setTimeout(resolve, options.createDelay));
      if (options.createError) throw new Error(options.createError);
      return { sessionId: options.sessionId ?? `session-${counter}` };
    },
    async prompt(args) {
      calls.prompt.push(args);
      if (options.promptDelay) await new Promise((resolve) => setTimeout(resolve, options.promptDelay));
      if (options.promptError) throw new Error(options.promptError);
      return { ok: true };
    },
    async selectModel(args) {
      calls.selectModel.push(args);
      if (options.selectModelError) throw new Error(options.selectModelError);
      return true;
    },
    cancel(args) {
      calls.cancel.push(args);
      return true;
    },
    /** 宿主的被动会话状态：默认「没有活动 Agent」，够验证 inactive 那条分支。 */
    async state(args) {
      calls.state.push(args);
      if (options.stateDelay) await new Promise((resolve) => setTimeout(resolve, options.stateDelay));
      if (options.stateError) {
        const error = new Error(options.stateError);
        if (options.stateErrorCode) error.code = options.stateErrorCode;
        throw error;
      }
      const value = typeof options.state === 'function' ? options.state(args) : options.state;
      return value ?? { cursor: 0, active: false, running: false, queue: null, pendingInput: [] };
    },
  };
  return { controller, calls };
}

export function fakeSession(seq = 0) {
  return {
    id: 'session-fake',
    seq,
    bump(by = 1) {
      this.seq += by;
    },
    snapshotEvents() {
      return [];
    },
  };
}

/** 假的 skills 服务：记下注册过的 skill，够 index.apply 验证「有就注册、没有就跳过」。 */
export function fakeSkills(options = {}) {
  const skills = [];
  return {
    skills,
    register(definition) {
      if (options.registerError) throw new Error(options.registerError);
      skills.push(definition);
      return () => {};
    },
  };
}

export function makeRunner(options = {}) {
  const controllerBundle = options.controllerBundle ?? fakeController(options.controller);
  const sessions = options.sessions ?? new Map();
  const runner = createRunner({
    hostId: options.hostId ?? 'test-host',
    configDir: options.configDir,
    getController: () => controllerBundle.controller,
    getSession: (id) => sessions.get(id) ?? options.getSession?.(id) ?? null,
    getWorkspace: options.getWorkspace ?? (async (target) => ({ id: options.workspaceId ?? 'ws-test', path: target })),
    log: options.log ?? (() => {}),
    now: options.now,
    clock: options.clock,
    settings: options.settings ?? {},
    sessionSampleTimeoutMs: options.sessionSampleTimeoutMs,
  });
  return { runner, controller: controllerBundle.controller, calls: controllerBundle.calls, sessions };
}

/** 假 Host：捕获工具与路由注册，够 index.apply 跑起来。 */
export function fakeHost(options = {}) {
  const toolDefs = [];
  const routes = [];
  const disposers = [];
  const sessions = options.sessions ?? new Map();
  const controllerBundle = options.controllerBundle ?? fakeController(options.controller);
  const workspaceRegistry =
    options.workspaceRegistry !== undefined
      ? options.workspaceRegistry
      : {
          async list() {
            return options.workspaces ?? [];
          },
          async create(target, title) {
            return { id: 'ws-test', path: target, title };
          },
        };
  const ctx = {
    tools: {
      register(definition) {
        if (options.toolsError) throw new Error('tools 坏了');
        toolDefs.push(definition);
        return () => {};
      },
    },
    webServer: {
      register(entry) {
        if (options.webError) throw new Error('webServer 坏了');
        routes.push(entry);
        return () => {};
      },
    },
    get(name) {
      if (options.getError) throw new Error('get 坏了');
      if (name === 'sessionController') return controllerBundle.controller;
      if (name === 'sessions') return sessions;
      if (name === 'agents') return { get: (id) => sessions.get(id) ?? null };
      if (name === 'skills') return options.skills ?? null;
      if (name === 'workspaceRegistry') return workspaceRegistry;
      if (name === 'agentPresets') return options.agentPresets ?? null;
      if (name === 'llm') return options.llm ?? null;
      if (name === 'dialog') return options.dialog ?? null;
      return null;
    },
    effect(fn) {
      const value = fn();
      if (typeof value === 'function') disposers.push(value);
    },
  };
  return { ctx, toolDefs, routes, disposers, controller: controllerBundle.controller, calls: controllerBundle.calls, sessions };
}

export function fakeRes() {
  const chunks = [];
  const headers = {};
  return {
    statusCode: 0,
    headers,
    chunks,
    ended: false,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    end(chunk) {
      if (chunk !== undefined) chunks.push(String(chunk));
      this.ended = true;
    },
    flushHeaders() {},
    destroy() {},
    body() {
      return chunks.join('');
    },
    json() {
      return JSON.parse(this.body());
    },
  };
}

export function fakeReq({ url = '/', method = 'GET', body, emitter = true } = {}) {
  const listeners = new Map();
  const req = {
    url,
    method,
    headers: {},
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(handler);
      return req;
    },
    emit(event) {
      for (const handler of listeners.get(event) ?? []) handler();
    },
  };
  if (body !== undefined) {
    const buffer = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    req[Symbol.asyncIterator] = async function* iterate() {
      yield buffer;
    };
  } else if (method === 'POST') {
    req[Symbol.asyncIterator] = async function* empty() {};
  }
  if (!emitter) delete req.on;
  return req;
}

export { taskDoc, stateBlock };
