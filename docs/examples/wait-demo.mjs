#!/usr/bin/env node
// 等一个标记文件出现：最小、可照抄的外部等待探针。
//
// 用法（在任务文档所属工作区的根目录下执行；插件就是这么跑它的）：
//
//   node tools/wait-demo.mjs                  # 等默认标记 .wait-demo
//   node tools/wait-demo.mjs --marker <路径>  # 等指定的标记文件
//
// 退出码（round-runner 的「收尾句可以等一个外部事件」就是这三档）：
//
//   0  标记已经存在，并且是这个文件在本轮开始之后出现的
//   1  还没出现；或者这个标记在本轮开始之前就有（历史残留不算这一轮的完成）
//   2  条件本身坏了：参数不认识、标记存在但读不到
//
// 插件执行 wait 命令时多给两个环境变量：
//
//   ROUND_STARTED_MS  本轮开始的毫秒时间戳；缺失或不是数字时按 0 算
//   ROUND_DOC         任务文档的绝对路径（这个示例用不到）
//
// 这个文件不属于插件运行时：复制到你自己的项目里（例如 tools/wait-demo.mjs）再改。

import fs from 'node:fs';
import path from 'node:path';

const USAGE = '用法：node tools/wait-demo.mjs [--marker <路径>]（默认标记 .wait-demo）';

/** 本轮开始的毫秒时间戳：读不到就当 0，等于「任何已有标记都算这一轮的」。 */
function startedMs() {
  const raw = String(process.env.ROUND_STARTED_MS ?? '').trim();
  const value = raw === '' ? 0 : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

function main() {
  const args = process.argv.slice(2);
  let marker = '.wait-demo';
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg !== '--marker') {
      console.error(`不认识的参数：${arg}`);
      console.error(USAGE);
      return 2;
    }
    const value = args[index + 1];
    if (value === undefined || value === '' || value.startsWith('--')) {
      console.error('--marker 后面要给一个路径。');
      console.error(USAGE);
      return 2;
    }
    marker = value;
    index += 1;
  }

  const target = path.resolve(marker);
  let stat;
  try {
    stat = fs.statSync(target);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      console.log(`还在等：${target} 还没出现`);
      return 1;
    }
    console.error(`读不到 ${target}：${error?.code ?? error?.message ?? '未知原因'}`);
    return 2;
  }

  // 判据是 >=：本轮开始那一刻出现的标记也算这一轮的。
  if (stat.mtimeMs >= startedMs()) {
    console.log(`已满足：${target} 在本轮开始之后出现过`);
    return 0;
  }
  console.log(`还在等：${target} 是本轮开始之前留下的，不算这一轮`);
  return 1;
}

// 用 exitCode 而不是 process.exit：管道还没冲干净就退出会丢最后一行输出。
process.exitCode = main();
