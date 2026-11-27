#!/usr/bin/env node
// 等若干个 OpenSpec change 归档：OpenSpec 场景下真用的那个探针。
//
// 用法（在任务文档所属工作区的根目录下执行；插件就是这么跑它的）：
//
//   node tools/wait-changes.mjs <change> [<change> ...]
//
// 判据：每个 change 都要在 openspec/changes/archive/ 下有一个目录——
//
//   · 名字等于 <change>，或者以 -<change> 结尾（归档会加日期前缀，例如 2026-11-27-<change>）；
//   · 并且这个目录的 mtime 不早于本轮开始（ROUND_STARTED_MS）。
//
// 退出码（与插件那三档一致）：
//
//   0  全部满足
//   1  至少一个还没满足：没有匹配的归档目录，或者那个目录早于本轮开始
//   2  条件本身坏了：没给 change 名字、参数看不懂、读不到归档目录
//
// 环境变量：
//
//   ROUND_STARTED_MS  本轮开始的毫秒时间戳；缺失或不是数字时按 0 算
//   ROUND_DOC         任务文档的绝对路径（这个示例用不到）
//
// 为什么要 ROUND_STARTED_MS：archive/ 里的归档会一直躺着。上一轮留下的归档如果也算数，
// 条件在第一拍就会成立，「等」就白等了。
//
// 一个要注意的地方：openspec archive 主要是把 change 目录改名搬进 archive/，改名通常不会
// 刷新目录的 mtime。如果这条命令在你的项目里一直判「还在等」，先看一眼归档目录的 mtime
// 是不是还停在这个 change 创建时的时间；是的话，判据得换成「归档那一刻自己的信号」
// （例如归档后写一个标记文件，或改用目录的 ctime）。示例照 round-runner 的规格用 mtime，
// 不替你的项目做这个适配。
//
// 这个文件不属于插件运行时：复制到你自己的项目里（例如 tools/wait-changes.mjs）再改。

import fs from 'node:fs';
import path from 'node:path';

const USAGE = '用法：node tools/wait-changes.mjs <change> [<change> ...]';
const ARCHIVE = path.resolve('openspec', 'changes', 'archive');

/** 本轮开始的毫秒时间戳：读不到就当 0，等于「archive/ 里已有的归档都算」。 */
function startedMs() {
  const raw = String(process.env.ROUND_STARTED_MS ?? '').trim();
  const value = raw === '' ? 0 : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function main() {
  const changes = process.argv.slice(2).filter((arg) => arg.trim() !== '');
  const flag = changes.find((arg) => arg.startsWith('-'));
  if (flag) {
    console.error(`不认识的参数：${flag}（这里只收 change 名字）`);
    console.error(USAGE);
    return 2;
  }
  if (changes.length === 0) {
    console.error('至少给一个 change 名字。');
    console.error(USAGE);
    return 2;
  }

  let entries;
  try {
    entries = fs.readdirSync(ARCHIVE, { withFileTypes: true });
  } catch (error) {
    console.error(`读不到归档目录 ${ARCHIVE}：${error?.code ?? error?.message ?? '未知原因'}`);
    console.error('这条命令要在项目的根目录下跑（`node tools/wait-changes.mjs ...`）。');
    return 2;
  }

  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const started = startedMs();
  const pending = [];
  for (const change of changes) {
    const candidates = names.filter((name) => name === change || name.endsWith(`-${change}`));
    const fresh = candidates.some((name) => {
      try {
        return fs.statSync(path.join(ARCHIVE, name)).mtimeMs >= started;
      } catch {
        return false;
      }
    });
    if (!fresh) pending.push(change);
  }

  if (pending.length === 0) {
    console.log(`已满足：${changes.join('、')} 都在本轮开始之后归档了`);
    return 0;
  }
  console.log(`还在等：${pending.join('、')}`);
  return 1;
}

// 用 exitCode 而不是 process.exit：管道还没冲干净就退出会丢最后一行输出。
process.exitCode = main();
