// 格式化副本：把源文档转换成 v2，写到同目录的新文件，源文件一个字节都不动。
//
// 三条硬规矩：
//   ① 目标名固定 <stem>.round-loop.md，和源文件同目录；目标已存在就拒绝，绝不覆盖、不自动改名。
//   ② 先预览、后写入；写入前重读源文件比对字节哈希，预览之后源文件被改过就拒绝。
//   ③ 新文件用「同目录临时文件 + 独占创建」落盘：并发或已存在都只会失败（EEXIST），不会悄悄覆盖。

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';

export const COPY_SUFFIX = '.round-loop.md';

/**
 * 源文件对应的副本路径：同目录、同 stem、固定后缀。
 * @param {string} sourcePath - 源文档绝对路径。
 * @returns {string} 副本路径。
 */
export function copyPathFor(sourcePath) {
  const resolved = path.resolve(String(sourcePath));
  const ext = path.extname(resolved);
  const stem = ext ? resolved.slice(0, -ext.length) : resolved;
  return `${stem}${COPY_SUFFIX}`;
}

/**
 * 读一份源文件并记下它的字节指纹；预览和落盘用同一个指纹比对「文件有没有被改过」。
 * @param {string} filePath - 文件路径。
 * @returns {{text: string, hash: string, size: number, mtimeMs: number}}
 */
export function readSourceSnapshot(filePath) {
  const buffer = fs.readFileSync(filePath);
  return {
    text: buffer.toString('utf8'),
    hash: createHash('sha256').update(buffer).digest('hex'),
    size: buffer.length,
    mtimeMs: fs.statSync(filePath).mtimeMs,
  };
}

/**
 * 原子且不覆盖地新建一个文件。
 * 失败码：TARGET_EXISTS 表示目标已经存在（一个字节都没写）。
 * @param {string} targetPath - 目标路径。
 * @param {string} content - UTF-8 文本。
 * @returns {{ok: true, path: string}}
 */
export function writeNewFile(targetPath, content) {
  const target = path.resolve(String(targetPath));
  const dir = path.dirname(target);
  const temp = path.join(dir, `.round-loop-copy.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  let handle;
  try {
    handle = fs.openSync(temp, 'wx');
    fs.writeFileSync(handle, content, 'utf8');
    try {
      fs.fsyncSync(handle);
    } catch {
      // 有的文件系统不支持 fsync：写成功就够了
    }
    fs.closeSync(handle);
    handle = undefined;
    // COPYFILE_EXCL 是「目标存在就失败」的原子语义（POSIX O_EXCL / Windows CREATE_NEW）。
    fs.copyFileSync(temp, target, fs.constants.COPYFILE_EXCL);
    return { ok: true, path: target };
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const conflict = new Error(`目标文件已经存在：${target}`);
      conflict.code = 'TARGET_EXISTS';
      conflict.target = target;
      throw conflict;
    }
    throw error;
  } finally {
    if (handle !== undefined) {
      try {
        fs.closeSync(handle);
      } catch {}
    }
    try {
      fs.unlinkSync(temp);
    } catch {}
  }
}
