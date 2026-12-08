// 时钟：下一拍什么时候醒，只由这里写。
// 2026-11-30 主人：「下一拍没有单一作者」——以前 run.mjs 里十个地方各写各的，
// 谁最后写谁赢，面板上的时间永远对不上。现在所有写入都必须经过 setNext()。
import { loadState, saveState } from './state.mjs';

let last = { at: 0, why: '', source: '', at3: 0 };

/** 唯一的写入口。传了 state 就用那一份（调用者手里可能是刚改完的对象），否则现读。 */
export function setNext(at, { why = '', source = 'unknown', state = null } = {}) {
  const s = state || loadState();
  const n = Number(at) || Date.now();
  s.nextAt = n;
  s.nextWhy = why;
  s.nextSource = source;
  s.nextSetAt = Date.now();
  try { saveState(s); } catch { /* 写盘失败不影响内存里的时间 */ }
  last = { at: n, why, source, at3: Date.now() };
  return n;
}

export function getNext(state) {
  const s = state || loadState();
  return Number(s?.nextAt ?? 0) || 0;
}

/** 别的模块只能"提议"，最后仍由 run.mjs 调 setNext 落盘。 */
export function propose({ at, why = '', source = 'unknown' }) {
  return { at: Number(at) || 0, why, source };
}

export function nextLine(state) {
  const s = state || loadState();
  const at = Number(s?.nextAt ?? 0);
  if (!at) return '下一拍：没排';
  const mins = Math.round((at - Date.now()) / 60_000);
  const when = mins >= 0 ? `${mins} 分钟后` : `已经过了 ${-mins} 分钟`;
  return `下一拍：${when}（${s.nextWhy || s.rhythm?.why || ''}｜${s.nextSource || s.rhythm?.source || ''}）`;
}

export function lastWrite() {
  return { ...last };
}
