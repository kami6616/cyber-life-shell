// harvest.mjs — 把「身边真出现过的人话」收进语库（humanline）
//
// 2026-12-05：他说「只要是人话，肯定越多越好，把语库扩的越大越好」。
// 以前只有四个入口在往 humanline 里写字（QQ 消息、私信、两种视频转写），
// 评论、弹幕、转写正文、贴吧语料都只存在各自的表里，从来没进过语库。
// 这个文件只做一件事：把那些东西拆成一句一句，写进 humanline。
//
// 两条原则：
//   1. 只要别人说的话，不要她说的话（她的口吻样本会把语库带歪）。
//   2. 一条长话要拆成真说得出口的小句，不能整段塞进去——语库是给「句子」用的，
//      三十个字以上的段落对不上任何一句正常的中文。

import path from 'node:path';

export const SPLIT = { min: 3, max: 40 };

/** 去掉不属于「这句话本身」的东西：@前缀、表情标记、链接、CQ 码、多余空白 */
export function cleanHuman(text) {
  let t = String(text ?? '');
  t = t.replace(/\[CQ:[^\]]*\]/g, ' ');                 // QQ 富文本
  t = t.replace(/\[[^\]\n]{1,8}\]/g, ' ');              // [表情] [图片] [续火花] 之类
  t = t.replace(/https?:\/\/\S+/g, ' ');                // 链接
  t = t.replace(/^\s*回复\s*@[^:：\n]{1,24}\s*[:：]\s*/, ''); // 「回复 @某人：」前缀
  t = t.replace(/^\s*@[^\s:：]{1,24}\s*/g, '');          // 开头 @某人
  t = t.replace(/[\u200b-\u200f\ufeff]/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

/** 能不能算一句人话 */
export function looksHuman(t) {
  if (!t) return false;
  if (t.length < SPLIT.min || t.length > 400) return false;
  if (!/[\u4e00-\u9fa5]/.test(t)) return false;         // 至少有汉字
  if (/^[\d\s.,:：+\-*/=%()（）]+$/.test(t)) return false; // 纯数字符号
  if (/(?:https?|www\.)/i.test(t)) return false;
  return true;
}

/**
 * 一段话 → 几句人话。
 * 先按句末标点切，太长的再按逗号顿号切，切完还太长就丢掉（不硬砍，硬砍出来的半句没有语感价值）。
 */
export function splitHuman(text, { min = SPLIT.min, max = SPLIT.max } = {}) {
  const base = cleanHuman(text);
  if (!base) return [];
  const out = [];
  const seen = new Set();
  const push = (s) => {
    const t = String(s ?? '').replace(/^[\s、，,。.!！?？；;：:]+|[\s、，,。.!！?？；;：:]+$/g, '').trim();
    if (!looksHuman(t) || t.length < min || t.length > max) return;
    if (seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const seg of base.split(/[。！？!?；;…\n\r]+/)) {
    const s = seg.trim();
    if (!s) continue;
    if (s.length <= max) { push(s); continue; }
    for (const piece of s.split(/[，,、]/)) {
      const p = piece.trim();
      if (!p) continue;
      if (p.length <= max) push(p);
      // 还是太长：这条不用了。宁可少一句，不要半句。
    }
  }
  return out;
}

/** 写一批进 humanline（走 speech.mjs 的 addLine，去重和长度限制都在那边） */
export async function writeLines(db, HL, { who, platform = 'web', channelId = '', lines, now = Date.now() }) {
  let added = 0;
  for (const text of lines) {
    try {
      const r = HL.addLine(db, { who: String(who || '').slice(0, 40), platform, channelId, text, now });
      if (r?.ok) added += 1;
    } catch { /* 单条失败不影响整批 */ }
  }
  return added;
}

/**
 * 补收：把已经躺在别的表里、但一直没进语库的人话，一次性搬过来。
 * 幂等——重复跑只会因为有 hash 去重而不长重影。
 */
export async function harvestStored(db, HL, { now = Date.now(), batch = 500, limit = 0 } = {}) {
  const got = {};
  const cap = limit > 0 ? limit : Infinity;
  let scanned = 0;
  let added = 0;

  const take = (who, platform, channelId, raw) => {
    if (added >= cap) return;
    const lines = splitHuman(raw);
    if (!lines.length) return;
    scanned += 1;
    for (const line of lines) {
      if (added >= cap) break;
      try {
        const r = HL.addLine(db, {
          who: String(who || '').slice(0, 40),
          platform,
          channelId: String(channelId || '').slice(0, 60),
          text: line,
          now,
        });
        if (r?.ok) {
          added += 1;
          got[platform] = (got[platform] || 0) + 1;
        }
      } catch { /* 单条失败跳过 */ }
    }
  };

  // 1) 站内评论/私信：content 是对方说的话；reply 是她说的话，不要
  try {
    const rows = db.prepare('SELECT platform, from_name, subject, content, created_real_at FROM social_reply ORDER BY created_real_at ASC').all();
    for (const r of rows.slice(0, batch)) {
      const who = r.from_name || '网友';
      take(who, String(r.platform || 'bili'), `social:${who}`, r.content);
      // 对方那条通知的标题常常也是一整句人话（「@某人 一万三千份资料…」），去 @ 之后收
      take(who, String(r.platform || 'bili'), `social:${who}`, r.subject);
    }
  } catch { /* 表不在就算了 */ }

  // 2) 抖音私信
  try {
    const rows = db.prepare('SELECT payload FROM douyin_inbox ORDER BY created_at ASC').all();
    for (const r of rows.slice(0, batch)) {
      let o = null;
      try { o = JSON.parse(String(r.payload || '{}')); } catch { continue; }
      const who = o.nickname || o.peerName || '网友';
      take(who, 'douyin', String(o.channelId || 'douyin'), o.text);
    }
  } catch { /* 同上 */ }

  // 3) 贴吧语料（imitation 里存的就是真人回帖）
  try {
    const rows = db.prepare('SELECT text, source FROM imitation ORDER BY id ASC').all();
    for (const r of rows.slice(0, batch)) {
      const src = String(r.source || 'tieba');
      const plat = src.startsWith('tieba') ? 'bili' : 'web';
      take(src, plat, `imit:${src}`, r.text);
    }
  } catch { /* 同上 */ }

  return { added, scanned, byPlatform: got };
}

/**
 * 实时收：从列表里挑一批评论/弹幕，拆句写库。
 * 评论对象统一成 { author, text } 的形状，调用方自己负责拿到。
 */
export async function harvestComments(db, HL, comments, { platform = 'bili', where = '', now = Date.now(), cap = 200 } = {}) {
  let added = 0;
  let scanned = 0;
  for (const c of Array.isArray(comments) ? comments : []) {
    if (added >= cap) break;
    const who = String(c?.author || c?.name || c?.nickname || '').slice(0, 40);
    const raw = String(c?.text ?? c?.content ?? '');
    if (!raw) continue;
    scanned += 1;
    for (const line of splitHuman(raw)) {
      if (added >= cap) break;
      try {
        const r = HL.addLine(db, { who, platform, channelId: where, text: line, now });
        if (r?.ok) added += 1;
      } catch { /* 跳过 */ }
    }
  }
  return { added, scanned };
}

/**
 * 收一条视频的弹幕：弹幕是真人对着画面脱口而出的短句，比评论更像「怎么说」，
 * 所以单独一条路。需要 cid（/x/player/pagelist 拿），client 是 BiliClient。
 * 只取前 cap 条不同的，重复的弹幕（刷屏）只留一次。
 */
export async function harvestDanmaku(db, HL, client, { bvid = '', cap = 200, now = Date.now() } = {}) {
  try {
    if (!bvid || !client?.danmaku) return { ok: false, added: 0, error: '没有 client 或 bvid' };
    const pages = await client.call('api', '/x/player/pagelist', { params: { bvid } }).catch(() => null);
    const cid = Number(pages?.data?.[0]?.cid ?? 0);
    if (!cid) return { ok: false, added: 0, error: '拿不到 cid' };
    // danmaku(cid, n) 内部会按时间均匀抽样、同样的话只留一条
    const lines = await client.danmaku(cid, Math.min(300, Math.max(40, cap)));
    let added = 0;
    for (const t of Array.isArray(lines) ? lines : []) {
      for (const line of splitHuman(t)) {
        if (added >= cap) break;
        try {
          const r = HL.addLine(db, { who: '弹幕', platform: 'bili-dm', channelId: String(bvid).slice(0, 60), text: line, now });
          if (r?.ok) added += 1;
        } catch { /* 跳过 */ }
      }
    }
    return { ok: true, added, cid };
  } catch (e) {
    return { ok: false, added: 0, error: String(e?.message ?? e).slice(0, 80) };
  }
}

/** 语库体检：总量、长度分布、谁的句子最多 */export function harvestStats(db) {
  try {
    const total = db.prepare('SELECT COUNT(*) AS c FROM humanline').get()?.c ?? 0;
    const byWho = db.prepare('SELECT who, COUNT(*) AS c FROM humanline GROUP BY who ORDER BY c DESC LIMIT 8').all();
    const byPlat = db.prepare('SELECT platform, COUNT(*) AS c FROM humanline GROUP BY platform ORDER BY c DESC').all();
    const avg = db.prepare('SELECT AVG(LENGTH(text)) AS a FROM humanline').get()?.a ?? 0;
    const usable = db.prepare('SELECT COUNT(*) AS c FROM humanline WHERE length(text) BETWEEN 5 AND 34').get()?.c ?? 0;
    return {
      total,
      usable,
      avgChars: Math.round(Number(avg) * 10) / 10,
      byWho,
      byPlat,
    };
  } catch (e) {
    return { total: 0, usable: 0, avgChars: 0, byWho: [], byPlat: [], error: String(e?.message ?? e).slice(0, 80) };
  }
}
