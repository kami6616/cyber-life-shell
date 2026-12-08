const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 一条输入队列：QQ / 抖音 / B站 / 贴吧 / 定时器 / 她自己的暗示，全进这一个口子。
// 优先级：他说的话最高（100），别人私信评论（70），活儿与提醒（50），心跳与定时（20），她自己的念头（10）。
// 目的：不再「谁先到谁先答」，也不会因为一拍占着就吞掉消息。队列本身很薄，取的是「排队 + 优先级 + 一条一条来」。
import fs from 'node:fs';
import path from 'node:path';

const HOME = process.env.FISH_HOME || __CYBER_HOME;
const DIR = path.join(HOME, 'fish-runtime', 'state');
const FILE = path.join(DIR, 'inbox.json');
const LIMITS = { max: 200, keepDone: 40 };

const PRIO = { master: 100, dm: 70, comment: 65, task: 50, beat: 20, hint: 10 };

function read() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || { seq: 0, items: [], done: [] }; } catch { return { seq: 0, items: [], done: [] }; }
}
function write(q) {
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(q, null, 1), 'utf8'); } catch {}
}

/** 投一条进来。kind: qq|douyin|bili|tieba|beat|hint|system；prio 不给就按 kind 推。 */
export function enqueue({ kind = 'system', prio, payload = {}, label = '', now = Date.now() } = {}) {
  const q = read();
  q.seq = (q.seq || 0) + 1;
  const p = Number.isFinite(prio) ? prio : (PRIO[kind] ?? PRIO.system ?? 30);
  const it = { id: `q${q.seq}`, kind, prio: p, payload, label: String(label).slice(0, 80), at: now, tries: 0 };
  q.items.push(it);
  // 容量保护：挤掉最不重要的
  if (q.items.length > LIMITS.max) {
    q.items.sort((a, b) => b.prio - a.prio || a.at - b.at);
    q.items = q.items.slice(0, LIMITS.max);
  }
  write(q);
  return it;
}

/** 取下一条该处理的：优先级高者优先；同优先级先进先出。 */
export function take(now = Date.now()) {
  const q = read();
  if (!q.items.length) return null;
  // 2026-11-30：取的时候不删，只标「正在处理」。进程半路死掉，重启后还能捡回来。
  const STALE = 120_000;
  for (const x of q.items) if (x.takenAt && now - x.takenAt > STALE) delete x.takenAt;
  q.items.sort((a, b) => b.prio - a.prio || a.at - b.at);
  const it = q.items.find((x) => !x.takenAt);
  if (!it) { write(q); return null; }
  it.takenAt = now;
  write(q);
  return it;
}

/** 启动时用：把「拿起来但没做完」的放回队列（包括上一任进程留下的）。 */
export function recover({ staleMs = 0, now = Date.now() } = {}) {
  const q = read();
  let n = 0;
  for (const x of q.items) {
    if (x.takenAt && now - x.takenAt >= staleMs) { delete x.takenAt; x.retried = (x.retried || 0) + 1; n++; }
  }
  if (n) write(q);
  return n;
}

export function peek(limit = 5) {
  const q = read();
  return q.items.slice().sort((a, b) => b.prio - a.prio || a.at - b.at).slice(0, limit);
}

export function finish(it, { ok = true, why = '' } = {}) {
  const q = read();
  q.items = q.items.filter((x) => x.id !== it.id);
  q.done.push({ id: it.id, kind: it.kind, prio: it.prio, ok, why: String(why).slice(0, 120), at: Date.now() });
  if (q.done.length > LIMITS.keepDone) q.done = q.done.slice(-LIMITS.keepDone);
  write(q);
}

export function requeue(it, { delayMs = 0, why = '' } = {}) {
  const q = read();
  const old = q.items.find((x) => x.id === it.id);
  const n = { ...it, tries: (it.tries || 0) + 1, at: Date.now() + delayMs, why: String(why).slice(0, 80) };
  if (old) Object.assign(old, n); else q.items.push(n);
  write(q);
}

export function size() { const q = read(); return q.items.filter((x) => !x.takenAt).length; }
export function isEmpty() { return read().items.filter((x) => !x.takenAt).length === 0; }
export function stats(now = Date.now()) {
  const q = read();
  const by = {};
  for (const it of q.items) by[it.kind] = (by[it.kind] || 0) + 1;
  return { waiting: q.items.length, by, top: q.items.slice().sort((a, b) => b.prio - a.prio)[0] || null, lastDone: q.done.slice(-3), now };
}
export function clear() { const q = read(); q.items = []; write(q); return { ok: true }; }
export const PRIORITIES = PRIO;

// —— 单一处理口：谁把活儿投进来，都由这里一条一条取、按优先级交给 handler ——
let HANDLERS = null; // { master, dm, hint, beat, default }
let RUNNING = false;
export function setHandlers(h) { HANDLERS = h || null; }

/** 取一条处理一条；连续处理到空（或处理了 N 条）就返回。 */
export async function drain({ max = 6, now = Date.now() } = {}) {
  if (RUNNING || !HANDLERS) return 0;
  RUNNING = true;
  let n = 0;
  try {
    while (n < max) {
      const it = take(now);
      if (!it) break;
      n++;
      const fn = HANDLERS[it.kind] || HANDLERS.default;
      if (typeof fn !== 'function') { finish(it, { ok: false, why: '没有处理器：' + it.kind }); continue; }
      try {
        const r = await fn(it);
        finish(it, { ok: r !== false, why: (r && r.why) || '' });
      } catch (e) {
        finish(it, { ok: false, why: String((e && e.message) || e).slice(0, 120) });
      }
    }
  } finally { RUNNING = false; }
  return n;
}
export function busy() { return RUNNING; }

