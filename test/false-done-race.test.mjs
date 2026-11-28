// 回归：worked 刚写下去、清单还没落盘时，ticker 不能把中间态判成假完成。
//
// 事故：19:45:45.682 写 worked，19:45:46.372 ticker 判 4/10 假完成，
// 19:45:48.626 清单才变成 5/11。这里用假时钟把 0.7 秒的窗口原样摆出来。

import test from 'node:test';
import assert from 'node:assert/strict';

import { makeDoc, makeRunner, saveConfig, setMtime, tempDir, inspect } from './runner-helpers.mjs';

test('worked 刚写完、清单还没落盘：ticker 先等安静，不写 blocked', async () => {
  const ws = tempDir();
  try {
    const now = Date.now();
    const docPath = makeDoc(ws.dir, 'plan.md', {
      state: 'worked',
      round: 1,
      progressBaseline: '4/10',
      items: ['- [ ] 一', '- [ ] 二', '- [ ] 三', '- [ ] 四', '- [ ] 五', '- [ ] 六'],
      archive: ['- 旧一', '- 旧二', '- 旧三', '- 旧四'],
    });
    saveConfig(ws.configDir, docPath, { open: '推进这一轮', close: '收尾', settleSeconds: 60 });
    setMtime(docPath, now - 700);

    const { runner } = makeRunner({ configDir: ws.configDir, now: () => now });
    const result = await runner.tickOne(docPath);

    assert.equal(result.action, 'wait', JSON.stringify(result));
    assert.equal(inspect(docPath).state, 'worked', '中间态不许写成 blocked');
  } finally {
    ws.cleanup();
  }
});
