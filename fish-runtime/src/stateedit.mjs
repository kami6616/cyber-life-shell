const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 主人：「改状态这件事她自己为啥不能做」——这层不是我的开关，是她自己写状态的手。
// 只开放她自己那几格（醒/睡/下一拍/手上这件/心情），每次改都记一行账，能回看。
import fs from 'node:fs';
import path from 'node:path';
import * as SB from './sleepbook.mjs';

const ROOT = process.env.FISH_RUNTIME_ROOT || __CYBER_RT;
const ST = path.join(ROOT, 'state', 'state.json');
const LOG = path.join(ROOT, 'state', 'self-edits.jsonl');

// sleepReason / sleepMarkAt / awakeSince 是她睡下时该顺手写的账，2026-12-06 补进来
// （以前 awake=false 只写 nextAt，sleptAt 停在四天前，算出来的「睡了多久」是假数）
const ALLOW = new Set(['awake', 'sleptAt', 'wokeAt', 'nextAt', 'nextWhy', 'doing', 'mood', 'sleepReason', 'sleepMarkAt', 'awakeSince']);

function load() { try { return JSON.parse(fs.readFileSync(ST, 'utf8')); } catch { return {}; } }
function save(o) {
  // 2026-12-07：不推 updatedAt 的话，state.mjs 的三方合并会以为「盘上这份不比手里的新」，
  // 把她刚写下的 awake=false 当成旧值盖回去——「她说去睡、其实一直醒着」就是这个。
  try { o.updatedAt = Date.now(); } catch {}
  fs.writeFileSync(ST, JSON.stringify(o), 'utf8');
}

function atOf(expr) {
  const s = String(expr || '').trim();
  if (/^\+\d+m$/.test(s)) return Date.now() + Number(s.slice(1, -1)) * 60_000;
  if (/^\+\d+h$/.test(s)) return Date.now() + Number(s.slice(1, -1)) * 3600_000;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) { const t = new Date(); t.setHours(Number(m[1]), Number(m[2]), 0, 0); if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1); return t.getTime(); }
  const n = Number(s);
  return Number.isFinite(n) && n > 1e12 ? n : 0;
}

export function applySelfEdit({ set = {}, why = '', now = Date.now() } = {}) {
  const st = load();
  const before = {};
  const done = [];
  // 2026-12-06：睡/醒不只是「写一格 awake」。她要睡就顺手记下入睡点、睡觉理由，
  // 醒过来就把这一觉归档——不然 sleptAt 一直停在很久以前，「睡了多久」永远是假数。
  const __sleepSet = set && Object.prototype.hasOwnProperty.call(set, 'awake') ? set.awake : undefined;
  const __wasAwake = st.awake !== false;
  if (__sleepSet === false) {
    const r = SB.sleepNow(st, { why, at: now });
    if (r && r.blocked) return { ok: false, why: r.why, blocked: true };
    if (r && r.ok) { before.awake = __wasAwake; done.push('awake=false', '记下入睡点'); }
  } else if (__sleepSet === true) {
    const r = SB.wakeNow(st, { why, at: now });
    if (r && r.blocked) return { ok: false, why: r.why, blocked: true };
    if (r && r.ok) {
      before.awake = __wasAwake;
      done.push('awake=true');
      if (r.slept) done.push(`上一觉 ${Math.round(Number(r.slept.minutes) / 60 * 10) / 10} 小时`);
    }
  }
  for (const [k, v] of Object.entries(set || {})) {
    if (!ALLOW.has(k)) continue;
    if (k === 'awake') continue; // 上面已经处理（含归档与防抖）
    before[k] = st[k] === undefined ? null : st[k];
    if (k === 'nextAt') { const t = atOf(v); if (!t) continue; st.nextAt = t; st.nextSource = 'self-react'; st.nextSetAt = now; done.push(`nextAt=${new Date(t).toTimeString().slice(0, 5)}`); continue; }
    if (k === 'doing') { if (v === null || v === 'clear' || v === false) { delete st.doing; done.push('doing=清掉'); } continue; }
    if (k === 'mood' && v && typeof v === 'object') { st.mood = { ...(st.mood || {}), ...v, at: now }; done.push(`mood=${st.mood.score}`); continue; }
    st[k] = v; done.push(`${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
  }
  if (!done.length) return { ok: false, why: '没有可写的格子' };
  st.selfEdits = (st.selfEdits || 0) + 1;
  save(st);
  try { fs.appendFileSync(LOG, JSON.stringify({ at: now, why: String(why).slice(0, 120), done, before }) + '\n', 'utf8'); } catch { /* 账写不进去也不影响改 */ }
  return { ok: true, done, before };
}

export function recentSelfEdits(n = 5) {
  try {
    return fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
