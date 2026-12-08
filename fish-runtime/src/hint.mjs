const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 主人要的「暗示 → 中转站 → 后台执行」那条线。
// 她脑子里只冒出一句人话（「我要睡了」「这件我不做了」），落到这个队列里；
// 她看不见代码、也不需要知道怎么改状态——搬运和翻译是后台的事。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.FISH_RUNTIME_ROOT || __CYBER_RT;
const Q = path.join(ROOT, 'state', 'hints.json');
const LOG = path.join(ROOT, 'state', 'hints.jsonl');

function load() { try { return JSON.parse(fs.readFileSync(Q, 'utf8')); } catch { return { seq: 0, pending: [] }; } }
function save(q) { fs.writeFileSync(Q, JSON.stringify(q), 'utf8'); }

export function pushHint(what, { why = '', from = 'self', now = Date.now() } = {}) {
  const t = String(what || '').trim();
  if (!t) return { ok: false, why: '空的' };
  const q = load();
  const same = q.pending.find((h) => h.what.slice(0, 8) === t.slice(0, 8));
  if (same) { same.tries = (same.tries || 1) + 1; save(q); return { ok: true, id: same.id, dup: true }; }
  q.seq += 1;
  const h = { id: 'h' + q.seq, what: t.slice(0, 120), why: String(why).slice(0, 80), from, at: now, tries: 0 };
  q.pending.push(h);
  if (q.pending.length > 30) q.pending = q.pending.slice(-30);
  save(q);
  try { fs.appendFileSync(LOG, JSON.stringify({ at: now, kind: 'push', ...h }) + '\n', 'utf8'); } catch { /* 记账失败不挡事 */ }
  return { ok: true, id: h.id };
}

export function takeHints(n = 5) {
  const q = load();
  return q.pending.slice(0, n);
}

export function finishHint(id, { how = '', ok = true, now = Date.now() } = {}) {
  const q = load();
  const i = q.pending.findIndex((h) => h.id === id);
  if (i >= 0) q.pending.splice(i, 1);
  save(q);
  try { fs.appendFileSync(LOG, JSON.stringify({ at: now, kind: 'done', id, ok, how }) + '\n', 'utf8'); } catch { /* 同上 */ }
}

export function pendingCount() { return load().pending.length; }

export function hintLines() {
  const list = takeHints(3);
  if (!list.length) return '';
  return ['[心里冒出来、还没被身子接上的]', ...list.map((h) => `- ${h.what}`)].join('\n');
}
