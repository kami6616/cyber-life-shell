// 同一个动作连着撞两次，就压它一段时间，别一秒一秒复读同一件（2026-12-06）
// 以前只有「写一篇」有这待遇（noMakeUntil 45 分钟 + mutedTasks 一天）。
// 刷视频、听视频、学东西栽了没人管，下一拍照样挑它，一天能空转十几回。
// 这里做成通用的一本账：按 kind 数连续失败，连撞两次就压 45 分钟；成功一次清零。
import { loadState, saveState } from './state.mjs';

const PENALTY_MS = 45 * 60_000;
const STREAK_TO_BLOCK = 2;

function book(st) {
  const g = st && typeof st.failGuard === 'object' && st.failGuard ? st.failGuard : {};
  return g;
}

/** 记一次失败；返回 {n, until} */
export function noteFail(st, kind, { now = Date.now(), why = '' } = {}) {
  const k = String(kind || '').trim().slice(0, 24);
  if (!k) return { n: 0, until: 0 };
  const g = book(st);
  const rec = g[k] || { n: 0, until: 0, at: 0, why: '' };
  const n = Number(rec.n || 0) + 1;
  g[k] = {
    n,
    until: n >= STREAK_TO_BLOCK ? now + PENALTY_MS : Number(rec.until || 0),
    at: now,
    why: String(why || '').replace(/\s+/g, ' ').slice(0, 80),
  };
  st.failGuard = g;
  return { n, until: g[k].until };
}

/** 成了一次，前面的账清零 */
export function noteOk(st, kind) {
  const k = String(kind || '').trim().slice(0, 24);
  if (!k) return;
  const g = book(st);
  if (!g[k]) return;
  delete g[k];
  st.failGuard = g;
}

/** 这个动作现在是不是被压着；被压着就回剩下的分钟数，否则 0 */
export function blockedMinutes(st, kind, now = Date.now()) {
  const k = String(kind || '').trim().slice(0, 24);
  if (!k) return 0;
  const rec = book(st)[k];
  if (!rec) return 0;
  const until = Number(rec.until || 0);
  if (!(until > now)) return 0;
  return Math.max(1, Math.ceil((until - now) / 60_000));
}

/** 存一下（顺手把过期的清掉，别让账本越积越厚） */
export function saveFailGuard(st, now = Date.now()) {
  try {
    const g = book(st);
    for (const k of Object.keys(g)) {
      const rec = g[k] || {};
      if (!(Number(rec.until || 0) > now) && now - Number(rec.at || 0) > 6 * 3600_000) delete g[k];
    }
    st.failGuard = g;
    saveState(st);
  } catch {}
}

export default { noteFail, noteOk, blockedMinutes, saveFailGuard };
