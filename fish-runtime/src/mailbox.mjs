// 里世界：外面的动静先落在这儿，不在她脸上响。
// 2026-11-30 主人定的表/里世界：轮询、同步、后台锅都是里世界的事，
// 她只有「有意识地去看」（check 工具）才把这些读进脑子；平时只给她一个红点数字。
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.mjs';

const DIR = join(HOME, 'fish-runtime', 'state');
const FILE = join(DIR, 'mailbox.json');
const CAP = 400;

function load() {
  try { return JSON.parse(readFileSync(FILE, 'utf8')) || { items: [], seq: 0 }; } catch { return { items: [], seq: 0 }; }
}
function save(d) {
  try {
    mkdirSync(DIR, { recursive: true });
    const t = FILE + '.tmp';
    writeFileSync(t, JSON.stringify(d, null, 1), 'utf8');
    renameSync(t, FILE);
  } catch {}
}

/** 往里世界丢一条。同一来源同一句话 10 分钟内只留一条（轮询会重复看到同一句）。 */
export function put({ kind = 'other', from = '', text = '', meta = null, at = Date.now() } = {}) {
  const d = load();
  const key = String(kind) + '|' + String(from) + '|' + String(text).slice(0, 120);
  const dup = d.items.find((x) => x.key === key && at - Number(x.at || 0) < 600_000);
  if (dup) return { ok: true, dup: true, id: dup.id };
  d.seq += 1;
  const item = { id: d.seq, kind: String(kind), from: String(from), text: String(text).slice(0, 1200), at, key, seen: false, meta };
  d.items.push(item);
  if (d.items.length > CAP) d.items = d.items.slice(-CAP);
  save(d);
  return { ok: true, id: item.id };
}

export function list({ kind = null, unseen = false, limit = 20 } = {}) {
  const d = load();
  let xs = d.items;
  if (kind) xs = xs.filter((x) => x.kind === kind);
  if (unseen) xs = xs.filter((x) => !x.seen);
  return xs.slice(-Math.max(1, limit));
}

/**
 * 她「看了手机」：只是看过、还没回。
 * 2026-12-06 主人定的反馈链：看手机 → 收到 → 回了 → 才算已读。要回的那几类（私信/评论/@我/门铃）
 * 只记 readAt，红点不消；点赞、作品动静这种不用回的，看了就走 markSeen。
 */
export function markRead(ids) {
  const d = load();
  const set = new Set((ids || []).map(Number));
  let n = 0;
  for (const x of d.items) {
    if (set.has(x.id) && !x.seen && !x.readAt) { x.readAt = Date.now(); n += 1; }
  }
  if (n) save(d);
  return n;
}

export function markSeen(ids) {
  const d = load();
  const set = new Set((ids || []).map(Number));
  let n = 0;
  for (const x of d.items) if (set.has(x.id) && !x.seen) { x.seen = true; n += 1; }
  if (n) save(d);
  return n;
}

/** 她回过私信：那条算「回过了」，记时间，红点消。 */
export function markReplied(ids) {
  const d = load();
  const set = new Set((ids || []).map(Number));
  let n = 0;
  for (const x of d.items) if (set.has(x.id) && !x.seen) { x.seen = true; x.repliedAt = Date.now(); n += 1; }
  if (n) save(d);
  return n;
}

/**
 * 她已经回过之后，把对应的那条痕迹清掉。
 * 2026-12-06 主人报的：B站评论区那条她回了，面板还挂着「未读」，要等她下次 check 才一起标已读。
 * 认三样：B站评论 rpid / 抖音评论 cid / 对方昵称+正文（号码对不上时兜底）。
 */
export function markHandled({ rpid = [], cid = '', name = '', text = '', kinds = ['reply', 'comment'] } = {}) {
  const rps = new Set((Array.isArray(rpid) ? rpid : [rpid]).map((x) => String(x ?? '').trim()).filter(Boolean));
  const cd = String(cid ?? '').trim();
  const nm = String(name ?? '').trim();
  const tx = String(text ?? '').trim().slice(0, 24);
  if (!rps.size && cd === '' && (nm === '' || tx.length < 4)) return 0;
  const d = load();
  const ks = new Set(kinds);
  let n = 0;
  for (const x of d.items) {
    if (x.seen || !ks.has(x.kind)) continue;
    const m = x.meta || {};
    const byId = (rps.size > 0 && rps.has(String(m.rpid ?? '').trim())) || (cd !== '' && String(m.cid ?? '').trim() === cd);
    const byWho = !byId && nm !== '' && tx.length >= 4
      && String(x.from || '').includes(nm)
      && (String(x.text || '').includes(tx) || tx.includes(String(x.text || '').slice(0, 24)));
    if (byId || byWho) { x.seen = true; x.repliedAt = Date.now(); n += 1; }
  }
  if (n) save(d);
  return n;
}

export function counts() {
  const d = load();
  const c = { total: 0, byKind: {} };
  for (const x of d.items) if (!x.seen) { c.total += 1; c.byKind[x.kind] = (c.byKind[x.kind] ?? 0) + 1; }
  return c;
}

const NAME = { dm: '私信', comment: '评论', friend: '门铃', like: '新粉丝', reply: '回复', other: '别的', job: '锅' };

/** 表世界只看得见这一行：数字，不看见内容。 */
export function redDotLine() {
  const c = counts();
  if (!c.total) return '';
  const parts = Object.entries(c.byKind).map(([k, n]) => (NAME[k] ?? k) + ' ' + n);
  return '[手机上有个红点：' + c.total + ' 条没看（' + parts.join('、') + '）]';
}
