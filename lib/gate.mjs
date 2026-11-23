// 终验命令：一条由人填在配置里的 shell 命令，清单清空之后才跑。
//
// 三条纪律：
//   · 命令只从配置文件来（调用方只传 config.gate），不读任务文档；
//   · 默认超时 600 秒，超时就杀进程树，不许挂着；
//   · 失败只返回「退出码 + 最后 20 行」，不把整份输出灌进文档或面板。

import { spawn, spawnSync } from 'node:child_process';

export const DEFAULT_GATE_TIMEOUT_MS = 600_000;
export const GATE_TAIL_LINES = 20;
const MAX_OUTPUT = 64 * 1024;

function tailLines(text, count = GATE_TAIL_LINES) {
  const lines = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.trim() !== '');
  return lines.slice(-count);
}

function killTree(child) {
  if (!child || child.killed || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // 杀不掉也不该盖住真正的失败原因
    }
  }
}

/**
 * @param {string} command 人在面板上填的命令
 * @param {{cwd?: string, timeoutMs?: number, env?: object}} options
 * @returns {Promise<{configured: boolean, ok: boolean, code: number|null, timedOut: boolean,
 *                    missing?: boolean, output: string, lastLines: string[], error?: string}>}
 */
export function runGate(command, { cwd, timeoutMs = DEFAULT_GATE_TIMEOUT_MS, env = process.env } = {}) {
  const text = String(command ?? '').trim();
  if (!text) {
    return Promise.resolve({ configured: false, ok: true, code: 0, timedOut: false, output: '', lastLines: [] });
  }

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(text, {
        cwd: cwd && String(cwd).trim() ? cwd : undefined,
        shell: true,
        windowsHide: true,
        env,
      });
    } catch (error) {
      resolve({
        configured: true,
        ok: false,
        code: null,
        timedOut: false,
        missing: true,
        error: error?.message ?? String(error),
        output: '',
        lastLines: [],
      });
      return;
    }

    let output = '';
    let settled = false;
    let timedOut = false;
    let hardStop = null;

    const finish = (extra = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (hardStop) clearTimeout(hardStop);
      const code = extra.code ?? null;
      resolve({
        configured: true,
        ok: !timedOut && code === 0 && !extra.missing,
        code,
        timedOut,
        missing: Boolean(extra.missing),
        error: extra.error,
        output,
        lastLines: tailLines(output),
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // 进程树万一没死透，也别把 ticker 永远挂在这里。
      hardStop = setTimeout(() => finish({ code: null }), 2000);
    }, Math.max(1, Number(timeoutMs) || DEFAULT_GATE_TIMEOUT_MS));

    const append = (chunk) => {
      output += String(chunk);
      if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (error) => finish({ missing: true, error: error?.message ?? String(error) }));
    child.on('close', (code) => finish({ code }));
  });
}
