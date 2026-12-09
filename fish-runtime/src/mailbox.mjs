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

/**
 * 往里世界丢一条。同一来源同一句话 10 分钟内只留一条（轮询会重复看到同一句）。
 * 2026-12-09：可以传 dedupeKey（比如 comment|<cid>）——图片评论的正文是空的，
 * 只按「来源+正文」去重会把同一个人连发的两条图片评论吞成一条。
 */
export function put({ kind = 'other', from = '', text = '', meta = null, at = Date.now(), dedupeKey = '' } = {}) {
  const d = load();
  const autoId = meta?.cid ? `${kind}|cid:${meta.cid}` : (meta?.rpid ? `${kind}|rpid:${meta.rpid}` : '');
  const key = String(dedupeKey || autoId || (String(kind) + '|' + String(from) + '|' + String(text).slice(0, 120)));
  const dup = d.items.find((x) => x.key === key && at - Number(x.at || 0) < 600_000);
  if (dup) return { ok: true, dup: true, id: dup.id };
  d.seq += 1;
  const item = { id: d.seq, kind: String(kind), from: String(from), text: String(text).slice(0, 1200), at, key, seen: false, meta };
  d.items.push(item);
  if (d.items.length > CAP) d.items = d.items.slice(-CAP);
  save(d);
  return { ok: true, id: item.id };
}

/** 事后补正一条：老版本收的图片评论正文是空的，拿 cid 重新抓到之后补上。（2026-12-09） */
export function updateItem(id, patch = {}) {
  const d = load();
  const x = d.items.find((it) => Number(it.id) === Number(id));
  if (!x) return false;
  for (const [k, v] of Object.entries(patch || {})) if (k !== 'id') x[k] = v;
  save(d);
  return true;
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

/**
 * 2026-12-09 省钱改造③：直接把待办摘要塞进提示词，省掉「查红点」那一轮工具调用。
 * 今天 510 次工具调用里 douyin_comments/dy_reply_log/social_feed 这类「先看有什么」的占了 100 多次，
 * 每次都 20k+ token。这里给数字 + 最近几条正文，够她判断要不要动手；真要回的时候再调用一次
 * douyin_comments（现在是读信箱，不联网，几百字符）。
 * 只给「要回的那几类」（评论/私信/回复），点赞、作品变化这类不用回的只报数字。
 */
export function inboxDigest({ nComment = 3, nDm = 2, maxText = 60, header = true } = {}) {
  const c = counts();
  if (!c.total) return '';
  const parts = Object.entries(c.byKind).map(([k, n]) => (NAME[k] ?? k) + ' ' + n);
  const head = '[手机上有个红点：' + c.total + ' 条没看（' + parts.join('、') + '）]';
  const lines = header ? [head] : [];
  const d = load();
  const pick = (kind, n, label) => {
    const xs = d.items.filter((x) => x.kind === kind && !x.seen && !x.repliedAt).slice(-n * 3).reverse();
    const seenKey = new Set();
    const got = [];
    for (const x of xs) {
      const t = String(x.text || '').trim();
      if (!t) continue;
      const nm = String(x.from || '').replace(/^(抖音|B站|贴吧)\s*/, '').replace(/^·+/, '').trim();
      const k = nm + '|' + t.slice(0, 20);
      if (seenKey.has(k)) continue;
      seenKey.add(k);
      got.push(`${nm}「${t.slice(0, maxText)}」`);
      if (got.length >= n) break;
    }
    if (!got.length) return;
    lines.push(`· ${label}：${got.join('；')}`);
  };
  pick('comment', nComment, `${c.byKind.comment || 0} 条评论没回，最近几条`);
  pick('dm', nDm, `${c.byKind.dm || 0} 条私信没回，最近几条`);
  pick('reply', 2, '有人回我');
  if (lines.length === 0) return header ? head : '';
  lines.push('（要回的时候调 douyin_comments / phone open 拿 cid、会话，别凭记忆回）');
  return lines.join('\n');
}
