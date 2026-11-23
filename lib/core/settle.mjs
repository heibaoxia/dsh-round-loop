// 「安静」的算法：会话没新回合 + 文档没被改。
//
// 只看回合会漏掉「agent 写完状态又去别的会话改文档」；只看文档会漏掉「它还要接着说」。
// 两者都沉默，才叫真安静。纯函数，测试能直接喂时间。

export function quietSince(mtimeMs, lastEventAt = 0) {
  return Math.max(Number(mtimeMs) || 0, Number(lastEventAt) || 0);
}

export function idleMsOf({ mtimeMs = 0, lastEventAt = 0, nowMs = Date.now() } = {}) {
  return Math.max(0, Number(nowMs) - quietSince(mtimeMs, lastEventAt));
}

export function isQuiet({ mtimeMs, lastEventAt, nowMs, settleSeconds }) {
  return idleMsOf({ mtimeMs, lastEventAt, nowMs }) >= Number(settleSeconds || 0) * 1000;
}
