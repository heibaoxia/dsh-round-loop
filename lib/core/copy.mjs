// 格式化副本的输入：源文档的只读快照，源文件一个字节都不动。
//
// 落点是计划存储那边的事（lib/plan-store.mjs）：一个工作区一个 round-loop/plan.md，
// 覆盖前归档。这里只负责读源文件、记下它的字节指纹，预览与落盘之间比对同一个指纹。

import fs from 'node:fs';
import { createHash } from 'node:crypto';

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
