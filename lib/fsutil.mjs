// 文件系统这一侧：读、原子写、写锁。core 不认识 fs，所有落盘都从这里走。

import fs from 'node:fs';
import path from 'node:path';

let temporaryCounter = 0;

const LOCK_SUFFIX = '.round-loop.lock';
const TEMP_PREFIX = (base) => `.${base}.round-loop-`;
const TEMP_SUFFIX = '.tmp';
const STALE_TEMPORARY_MS = 10 * 60 * 1000;

export function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function sleepSync(milliseconds) {
  // 同步等待，不阻塞事件循环之外的东西；只在拿写锁的短窗口里用。
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, milliseconds);
}

function isStale(lockPath, staleMs) {
  try {
    return Date.now() - fs.statSync(lockPath).mtimeMs > staleMs;
  } catch {
    return false;
  }
}

/**
 * 写锁：同目录的 `<文档>.round-loop.lock`（open 'wx' 是原子的）。
 * 拿不到就等一小会儿；等超时抛 ROUND_LOOP_LOCK_TIMEOUT。
 * 上一个进程被 kill 留下的老锁（默认 10 秒）会被当成过期锁清掉。
 */
export function withFileLock(filePath, action, { timeoutMs = 3000, intervalMs = 20, staleMs = 10_000 } = {}) {
  const lockPath = `${filePath}${LOCK_SUFFIX}`;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    let handle;
    try {
      handle = fs.openSync(lockPath, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (isStale(lockPath, staleMs)) {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          // 别人先清掉了，继续重试
        }
        continue;
      }
      if (Date.now() >= deadline) {
        const timeout = new Error(`等待 ${filePath} 的写锁超时`);
        timeout.code = 'ROUND_LOOP_LOCK_TIMEOUT';
        throw timeout;
      }
      sleepSync(intervalMs);
      continue;
    }
    try {
      fs.writeSync(handle, `${process.pid}\n`);
    } finally {
      fs.closeSync(handle);
    }
    break;
  }

  try {
    return action();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // 锁文件删不掉不该盖住 action 的结果
    }
  }
}

/** 清掉上一个进程被 kill 时留下的老临时文件；新文件（可能属于正在写的别人）不碰。 */
function sweepStaleTemporaries(directory, base) {
  let names;
  try {
    names = fs.readdirSync(directory);
  } catch {
    return;
  }
  const prefix = TEMP_PREFIX(base);
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(TEMP_SUFFIX)) continue;
    const full = path.join(directory, name);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > STALE_TEMPORARY_MS) fs.unlinkSync(full);
    } catch {
      // 清不掉就算了，不该盖住真正的写入结果
    }
  }
}

/**
 * 原子写：同目录临时文件 + rename。
 * 中途失败时原文件保持不变，临时文件当场删掉（不留孤儿）。
 *
 * @param {string} filePath
 * @param {string} content
 * @param {{beforeRename?: (temporaryPath: string) => void}} options 测试用钩子：在改名之前跑
 */
export function writeFileAtomic(filePath, content, { beforeRename } = {}) {
  const directory = path.dirname(filePath);
  const base = path.basename(filePath);
  sweepStaleTemporaries(directory, base);

  temporaryCounter += 1;
  const temporaryPath = path.join(directory, TEMP_PREFIX(base) + `${process.pid}-${temporaryCounter}${TEMP_SUFFIX}`);

  let renamed = false;
  try {
    fs.writeFileSync(temporaryPath, content, 'utf8');
    if (typeof beforeRename === 'function') beforeRename(temporaryPath);
    fs.renameSync(temporaryPath, filePath);
    renamed = true;
  } finally {
    if (!renamed) {
      try {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      } catch {
        // 删不掉临时文件不该盖住真正的失败原因
      }
    }
  }
}

export function listTemporaryFiles(directory) {
  return fs.readdirSync(directory).filter((name) => name.includes('.round-loop-') && name.endsWith(TEMP_SUFFIX));
}

export function listLockFiles(directory) {
  return fs.readdirSync(directory).filter((name) => name.endsWith(LOCK_SUFFIX));
}
