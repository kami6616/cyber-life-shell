// 里世界的哨兵：粉丝、点赞、评论、回复——只更新兜里的数字，不叫醒她。
// 2026-11-30 主人：「外界动静感知器照这个做：增量只更新 mailbox 计数，红点数字变了是她唯一能感觉到的提示。」
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.mjs';
import * as MB from './mailbox.mjs';

const DIR = join(HOME, 'fish-runtime', 'state');
const FILE = join(DIR, 'lookout.json');
const EVERY = { douyinMin: 20, biliMin: 30 };

function load() { try { return JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } }
function save(d) {
  try { mkdirSync(DIR, { recursive: true }); const t = FILE + '.tmp'; writeFileSync(t, JSON.stringify(d, null, 1), 'utf8'); renameSync(t, FILE); } catch {}
}

/** 图片/表情评论没有正文，给个占位，不然信箱里只剩一个空引号，她没法判断要不要回 */
function commentBody(x = {}) {
  const t = String(x.text ?? '').trim();
  if (t) return t;
  if (x.sticker) return '[表情]';
  if (Array.isArray(x.images) && x.images.length) return '[图片]';
  return '[空]';
}

/**
 * 从一页评论里挑出「还没见过、而且是这轮之后新出现的」。
 * 2026-12-09 改：
 *  - 以前要等 total 变大才收，删评论/回复会让总数不动甚至变小，新评论就漏了；
 *  - 以前 .slice(0,3)，热评一多就只收三条，剩下的永远进不了信箱；
 *  - 现在纯按 cid 游标，老评论只补游标、不吵她（since 之前的一律记为已见）。
 * @returns {{rows: Array, seen: Set<string>, fresh: number, old: number}}
 */
export function pickFreshComments({ rows = [], replies = [], seen = new Set(), since = 0, awemeId = '', cap = 60, now = Date.now() } = {}) {
  const out = [];
  let old = 0;
  const tooOld = (at) => Number(since) > 0 && Number(at) > 0 && Number(at) < Number(since) - 60_000;
  const push = (x, cid, parent = '') => {
    if (!cid || seen.has(cid)) return;
    seen.add(cid);
    if (tooOld(x?.at)) { old += 1; return; }        // 部署前的老评论：只进游标，不塞信箱
    if (out.length >= cap) return;
    out.push({
      kind: 'comment',
      from: '抖音·' + (x?.author || '有人'),
      text: commentBody(x).slice(0, 200),
      meta: { awemeId: String(awemeId), cid, ...(parent ? { parent: String(parent) } : {}), at: Number(x?.at || 0) },
      dedupeKey: 'comment|' + cid,
    });
  };
  for (const x of rows) push(x, String(x?.cid ?? ''));
  for (const x of rows) for (const rp of (Array.isArray(x?.replies) ? x.replies : [])) push(rp, String(rp?.cid ?? ''), String(x?.cid ?? ''));
  return { rows: out, seen, fresh: out.length, old, now };
}

async function douyinOnce(s, log) {
  const W = await import('./douyin-web.mjs');
  const DH = await import('./vendor/douyin-http.js');
  const HV = await import('./harvest.mjs');
  const SP = await import('./speech.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(HOME, 'fish-soul', 'soul.db'));
  try { db.exec('PRAGMA busy_timeout = 5000'); } catch {}
  let p = null;
  try {
    p = await W.douyinProfile();
  } catch (e) {
    try { db.close(); } catch {}
    return { ok: false, error: String(e?.message ?? e).slice(0, 80) };
  }
  if (!p || p.ok === false) { try { db.close(); } catch {} return { ok: false, error: p?.error || '主页没读到' }; }
  const fans = Number(p.fans) || 0;
  const likes = Number(p.likes) || 0;
  const before = s.douyin || {};
  if (before.fans && fans > before.fans) MB.put({ kind: 'like', from: '抖音', text: `粉丝 ${before.fans} → ${fans}` });
  if (before.likes && likes - before.likes >= 5) MB.put({ kind: 'like', from: '抖音', text: `获赞 ${before.likes} → ${likes}` });
  const wr = await W.douyinWorks({ limit: 5 });
  const works = Array.isArray(wr) ? wr : (wr?.list || []);
  const seen = new Set(before.commentSeen || []);
  const totals = { ...(before.works || {}) };
  const since = Number(before.at || 0);
  const cli = new DH.DouyinHttp({ log: () => {} });
  let harvested = 0;
  let freshCount = 0;
  let oldCount = 0;
  for (const w of works) {
    const id = String(w.id || '');
    if (!id) continue;
    try {
      // pages:1 + withReplies:false —— 哨兵只负责「有没有新的」，正文细节留给她真要回的时候再抓
      const r = await cli.commentsDeep(id, { pages: 1, withReplies: false });
      const total = Number(r?.total) || 0;
      const picked = pickFreshComments({ rows: Array.isArray(r?.list) ? r.list : [], seen, since, awemeId: id, cap: 60 });
      for (const it of picked.rows) MB.put(it);
      freshCount += picked.fresh;
      oldCount += picked.old;
      // 2026-12-05：评论区真人说的话全收进语库（不只收新评论）
      try {
        const got = await HV.harvestComments(db, SP, r?.list || [], { platform: 'douyin', where: `douyin:${id}`, cap: 150 });
        harvested += got.added;
      } catch {}
      totals[id] = total;
    } catch {}
  }
  try { db.close(); } catch {}
  if (harvested) log(`[语库] 抖音评论区收了 ${harvested} 句人话`);
  if (freshCount || oldCount) log(`[评论] 新收 ${freshCount} 条${oldCount ? `，老评论补游标 ${oldCount} 条` : ''}`);
  // 游标放宽到 1200：以前只记 200 个 cid，作品一多就滚掉，老评论会被当成新评论反复塞
  s.douyin = { at: Date.now(), fans, likes, works: totals, commentSeen: [...seen].slice(-1200) };
  return { ok: true, fans, likes, freshComments: freshCount };
}

async function biliOnce(s, log) {
  const { BiliClient } = await import('./vendor/channels/bilibili.js');
  const cli = new BiliClient({ log: () => {} });
  await cli.nav();
  let follower = 0;
  try {
    const uid = String(cli.uid || '');
    const j = await (await fetch('https://api.bilibili.com/x/relation/stat?vmid=' + encodeURIComponent(uid), { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.bilibili.com/' } })).json();
    follower = Number(j?.data?.follower) || 0;
  } catch {}
  const before = s.bili || {};
  if (before.follower && follower > before.follower) MB.put({ kind: 'like', from: 'B站', text: `粉丝 ${before.follower} → ${follower}` });
  const seen = new Set(before.replySeen || []);
  let harvested = 0;
  try {
    const feed = await cli.replyFeed();
    for (const x of Array.isArray(feed) ? feed.slice(0, 8) : []) {
      const id = String(x?.rpid ?? '');
      if (!id || seen.has(id)) continue;
      MB.put({ kind: 'reply', from: `B站·${x?.name || x?.user?.uname || x?.uname || '有人'}`, text: String(x?.message || x?.content || '').slice(0, 200), meta: { rpid: id, oid: x?.oid } });
      seen.add(id);
    }
    // 2026-12-05：B站回复里真人说的话也收进语库（不只是当未读红点）
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const HV = await import('./harvest.mjs');
      const SP = await import('./speech.mjs');
      const db = new DatabaseSync(join(HOME, 'fish-soul', 'soul.db'));
  try { db.exec('PRAGMA busy_timeout = 5000'); } catch {}
      try {
        const got = await HV.harvestComments(
          db,
          SP,
          (Array.isArray(feed) ? feed : []).map((x) => ({
            author: x?.member?.uname || x?.user?.uname || x?.uname || '',
            text: x?.content?.message ?? x?.message ?? x?.content ?? '',
          })),
          { platform: 'bili', where: 'bili:replyfeed', cap: 120 },
        );
        harvested = got.added;
      } finally { try { db.close(); } catch {} }
    } catch {}
  } catch {}
  if (harvested) log(`[语库] B站回复收了 ${harvested} 句人话`);
  s.bili = { at: Date.now(), follower, replySeen: [...seen].slice(-200) };
  return { ok: true, follower };
}

/** 该看的时候看一眼。due 内的才跑；返回做了什么，供日志。 */
export async function lookoutTick({ force = false, now = Date.now(), log = () => {} } = {}) {
  const s = load();
  const out = {};
  const dueD = force || !s.douyin?.at || now - s.douyin.at >= EVERY.douyinMin * 60_000;
  const dueB = force || !s.bili?.at || now - s.bili.at >= EVERY.biliMin * 60_000;
  if (dueD) { try { out.douyin = await douyinOnce(s, log); } catch (e) { out.douyin = { ok: false, error: String(e?.message ?? e).slice(0, 80) }; } }
  if (dueB) { try { out.bili = await biliOnce(s, log); } catch (e) { out.bili = { ok: false, error: String(e?.message ?? e).slice(0, 80) }; } }
  if (dueD || dueB) save(s);
  return out;
}

export function lookoutLine() {
  const s = load();
  const c = MB.counts();
  const parts = [];
  if (c.byKind.like) parts.push('新关注/新赞 ' + c.byKind.like);
  if (c.byKind.comment) parts.push('新评论 ' + c.byKind.comment);
  if (c.byKind.reply) parts.push('有人回我 ' + c.byKind.reply);
  return parts.join('、');
}
