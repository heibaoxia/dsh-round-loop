// check：机械判定。只读，不改盘。
//
// 退出码：0 通过、1 格式错（文档长什么样）、2 声明与证据不符（文档说它在哪一步 / 条目被换掉）。
// 判定全按行做，不读正文、不信文档里写的任何数字。

import { validateStateBlock, parseProgressBaseline, CURRENT_FORMAT } from './state-block.mjs';
import { SECTION_HEADINGS, sectionNamesFor } from './doc.mjs';
import { judgeProgress, checkProgress } from './progress.mjs';

export function checkDocument(doc, { prevDoc = null, allowRemove = false } = {}) {
  const problems = [...validateStateBlock(doc.block)];

  // 当前可运行的任务文档只有 format: 2。v1 仍能解析、能读、能转副本，但不能作为当前文档跑。
  if (doc.block.found && doc.block.format === 1) {
    problems.push({
      code: 'FORMAT_NOT_CURRENT',
      exitCode: 1,
      message:
        '这是 format: 1 旧文档：当前可运行的任务文档只接受 format: 2。' +
        '用面板的「格式化副本」（或 round-loop adopt）生成一份 v2 副本，源文件保持不变',
    });
  }

  for (const name of sectionNamesFor(doc.format)) {
    if (!doc.sections[name].present) {
      problems.push({
        code: 'SECTION_MISSING',
        exitCode: 1,
        message: `缺少小节 ${SECTION_HEADINGS[name]}`,
      });
    }
  }

  if (doc.format === 2 && doc.nextStep.present) {
    problems.push({
      code: 'NEXT_STEP_NOT_ALLOWED',
      exitCode: 1,
      message: `第 ${doc.nextStep.lineNumber} 行：format: 2 不再支持 ## 下一步；本轮工作由新一轮自己选，删掉这一节`,
    });
  }

  problems.push(...doc.orderProblems);

  for (const duplicate of doc.duplicateSections) {
    problems.push({
      code: 'SECTION_DUPLICATE',
      exitCode: 1,
      message: `小节 ## ${duplicate.title} 出现了 ${duplicate.lineNumbers.length} 次（第 ${duplicate.lineNumbers.join('、')} 行），只允许一段`,
    });
  }

  problems.push(...doc.archive.problems);

  if (doc.block.archiveHash !== null && doc.block.archiveHash !== doc.archiveHash) {
    problems.push({
      code: 'ARCHIVE_HASH_MISMATCH',
      exitCode: 1,
      message: `archiveHash: ${doc.block.archiveHash} 与归档区当前内容 ${doc.archiveHash} 不一致：归档区被手工改过`,
    });
  }

  const warnings = [...doc.checklist.warnings, ...doc.checklist.suspects];

  const formatProblems = problems.filter((problem) => problem.exitCode === 1);

  if (formatProblems.length > 0) {
    return {
      ok: false,
      exitCode: 1,
      problems,
      warnings,
      suspects: doc.checklist.suspects,
      counts: doc.counts,
      progress: doc.progress,
      hash: doc.hash,
      state: doc.block.state,
    };
  }

  const evidence = [];
  const { state } = doc.block;
  const { remaining } = doc.counts;

  if (state === 'done' && remaining > 0) {
    evidence.push({
      code: 'DONE_WITH_OPEN_ITEMS',
      exitCode: 2,
      message: `done 只能在 worked 之后、且活跃清单未勾为 0 时才成立；现在还有 ${remaining} 项未勾（done 由插件收口，不是模型签字）`,
    });
  }

  if (state === 'worked' && doc.counts.total > 0) {
    const judgement = judgeProgress(doc.progress, parseProgressBaseline(doc.block.progressBaseline), {
      hashUnchanged: Boolean(doc.block.baseline) && doc.block.baseline === doc.hash,
    });
    if (!judgement.ok) {
      evidence.push({
        code: judgement.reason === 'progress-regression' ? 'PROGRESS_REGRESSION' : 'WORKED_WITHOUT_PROGRESS',
        exitCode: 2,
        message: `worked 但这一轮没有推进：${judgement.detail}`,
      });
    }
    if (doc.block.baseline === null && doc.block.progressBaseline === null) {
      warnings.push({
        code: 'WORKED_WITHOUT_BASELINE',
        exitCode: 0,
        message: 'worked 但没有 baseline 也没有 progressBaseline：这一轮到底有没有推进，判不了',
      });
    }
  }

  if (state === 'closing' && remaining === 0) {
    warnings.push({
      code: 'CLOSING_WITH_EMPTY_CHECKLIST',
      exitCode: 0,
      message: 'closing 且清单已空：回写完成后应进 done，不是 ready',
    });
  }

  if (prevDoc) {
    const monotonic = checkProgress(prevDoc, doc, { allowRemove });
    evidence.push(...monotonic.problems);
  }

  const allProblems = [...problems, ...evidence];
  const exitCode = allProblems.some((problem) => problem.exitCode === 2) ? 2 : 0;

  return {
    ok: exitCode === 0,
    exitCode,
    problems: allProblems,
    warnings,
    suspects: doc.checklist.suspects,
    counts: doc.counts,
    progress: doc.progress,
    hash: doc.hash,
    archiveHash: doc.archiveHash,
    state,
  };
}
