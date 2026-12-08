const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 私信：B站（自己轮询 new_sessions → fetchMessages → 回） + 抖音（走插件的浏览器桥路由）
// 规矩：只回「他/别人主动发来的、最近 24 小时的」；一天最多 DM_MAX_PER_DAY 条；对外有后果，落账。
import fs from 'node:fs';
import * as MB from './mailbox.mjs';
import { guardOut, noteOut } from './speechfix.mjs';
import path from 'node:path';
import { stripMarkers } from './text.mjs';
import { checkLine } from './speechcheck.mjs';

const RT = __CYBER_RT;
const DM_FILE = path.join(RT, 'state', 'dms.json');
export const DM = { maxPerDay: 600, freshHours: 24, pollGapMs: 90_000, maxPerConvPerDay: 12 };

function loadDm() {
  try { return JSON.parse(fs.readFileSync(DM_FILE, 'utf8')); } catch { return { bili: { cursor: {}, sessionTs: 0 }, douyin: { seen: {} }, day: '', sent: 0 }; }
}
function saveDm(d) {
  try { fs.mkdirSync(path.dirname(DM_FILE), { recursive: true }); fs.writeFileSync(DM_FILE, JSON.stringify(d, null, 2)); } catch {}
}
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function rollDay(d) { const t = today(); if (d.day !== t) { d.day = t; d.sent = 0; d.perConv = {}; } return d; }

let biliClient = null;
async function getBili() {
  if (biliClient !== null) return biliClient;
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  biliClient = new mod.BiliClient({ log: () => {} });
  try { await biliClient.restore?.(); } catch {}
  return biliClient;
}

/** B站私信：拉新会话 → 每个会话取新消息 → 交给 reply(text, meta)。返回本轮遇到的条数。 */
export async function biliDmPoll({ onMessage, log = () => {}, now = Date.now() }) {
  const client = await getBili();
  if (!client.loggedIn || client.authInvalid) return { ok: false, error: 'B站没登录' };
  const d = rollDay(loadDm());
  const begin = Number(d.bili.sessionTs ?? 0) || (now - 30 * 60_000) * 1000;
  let list = [];
  try { list = await client.newSessions(begin); } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
  let maxTs = begin;
  let seen = 0;
  for (const s of [...list].reverse()) {
    const ts = Number(s.session_ts ?? 0);
    if (ts > maxTs) maxTs = ts;
    if (Number(s.session_type) !== 1 || Number(s.system_msg_type ?? 0) !== 0) continue;
    const talker = String(s.talker_id ?? '');
    if (talker === '' || talker === String(client.uid)) continue;
    let cursor = Number(d.bili.cursor[talker] ?? s.ack_seqno ?? 0) || 0;
    const lastSeq = Number(s.last_msg?.msg_seqno ?? s.max_seqno ?? Infinity);
    if (lastSeq <= cursor) continue;
    let msgs = [];
    try { msgs = await client.fetchMessages(talker, cursor, 20); } catch { continue; }
    const fresh = msgs.filter((m) => Number(m.msg_seqno) > cursor).sort((a, b) => Number(a.msg_seqno) - Number(b.msg_seqno));
    for (const m of fresh) {
      cursor = Math.max(cursor, Number(m.msg_seqno));
      if (String(m.sender_uid) !== talker) continue;
      const atMs = Number(m.timestamp) * 1000;
      if (atMs > 0 && now - atMs > DM.freshHours * 3600_000) continue; // 老消息不追
      let content = '';
      try {
        const c = typeof m.content === 'string' ? JSON.parse(m.content) : (m.content ?? {});
        content = String(c.content ?? '').trim();
        if (!content && c.url) {
          const { seeImageUrls } = await import('./social-eye.mjs');
          const seenImg = await seeImageUrls([c.url], { referer: 'https://message.bilibili.com/' });
          content = seenImg ? `[图片/表情包: ${seenImg}]` : '[图片/表情包]';
        }
      } catch { content = String(m.content ?? '').trim(); }
      if (content === '') continue;
      if (Number(d.sent) >= DM.maxPerDay) break;
      if (Number(d.perConv?.[`bili:${talker}`] ?? 0) >= DM.maxPerConvPerDay) continue;
      seen += 1;
      try {
        // 2026-11-30 主人截图：同一句被答了四遍。这一路是 B站，用的是 talker/content，
        // 之前把抖音那段（name/text/lastAt/sig）原样贴过来，`sig` 还没声明就被读了，
        // 每条私信都抛 TDZ（Cannot access 'sig' before initialization），整段回复被跳过。
        const ansKey = `bili:${talker}`;
        const prev = (d.lastAnswered || {})[ansKey];
        const sig2 = `${String(content).slice(0, 60)}|${atMs || 0}`;
        if (prev && prev.sig === sig2 && now - Number(prev.at || 0) < 6 * 3600_000) {
          log('dm-reply bili 跳过', `${talker}：这句已经答过了`);
          continue;
        }
        // 2026-11-30 表/里世界：私信是里世界的事，放进 mailbox，等她自己去翻手机；
        // 这里只记「进过兜」，不再当场替她回（回不回、回什么，她自己看的时候定）。
        MB.put({ kind: 'dm', from: 'B站·' + String(talker), text: content, at: atMs || now });
        d.perConv = d.perConv ?? {};
        d.perConv['bili:' + talker] = Number(d.perConv['bili:' + talker] ?? 0) + 1;
        d.lastAnswered = d.lastAnswered || {};
        d.lastAnswered[ansKey] = { sig: sig2, at: now };
      } catch (e) { log('dm-reply bili error', String(e?.message ?? e)); }
    }
    d.bili.cursor[talker] = cursor;
  }
  d.bili.sessionTs = maxTs;
  saveDm(d);
  return { ok: true, seen, sent: d.sent };
}

/** 给外面发一条 B站私信（她也可能主动回某人）。 */
export async function biliDmSend(mid, text) {
  let body = stripMarkers(String(text).slice(0, 500));
  if (body === '') return { ok: false, error: '剥完只剩标记，没发' };
  // 2026-12-04：私信也是出口，一样过「发消息前那层检查」（主人：现在说话还是说鱼八股）
  try { const r = checkLine(body); if (r.text) body = r.text; } catch {}
  const __rb_bili = guardOut({ channel: 'bili-dm', target: String(mid), text: body });
  if (!__rb_bili.ok) return { ok: false, skipped: 'repeat', error: __rb_bili.why };
  const client = await getBili();
  if (!client.loggedIn) return { ok: false, error: 'B站没登录' };
  try {
    await client.sendText(String(mid), body);
    try { noteOut({ channel: 'bili-dm', target: String(mid), text: body }); } catch {}
    const d = rollDay(loadDm());
    d.sent = Number(d.sent) + 1;
    saveDm(d);
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}

/** 读一个抖音会话的最后几条（拿真正的「他说了什么」，而不是列表上的预览）。 */
async function douyinReadConv(port, name) {
  // 2026-11-30：抖音私信改成她本地直接驱动浏览器（CDP），不再经插件路由。
  try {
    const W = await import('./douyin-web.mjs');
    const r = await W.douyinDmRead(name, { limit: 12 });
    if (!r.ok) return { ok: false, error: r.error || 'dm-read 失败' };
    const messages = (r.list || []).map((m) => ({ fromMe: m.fromMe === true, text: String(m.text || ''), at: 0 }));
    return { ok: true, messages, convId: 'local-browser', visualNote: r.visualNote || '' };
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}

/** 抖音私信：本地 CDP 驱动（不再依赖插件）。 */
export async function douyinDmPoll({ onMessage, port, log = () => {}, now = Date.now() }) {
  const d = rollDay(loadDm());
  let list = [];
  try {
    const W = await import('./douyin-web.mjs');
    const r = await W.douyinDmList();
    if (!r.ok) return { ok: false, error: r.error || 'dm-list 失败' };
    list = r.list ?? [];
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }

  let seen = 0;
  for (const conv of list.slice(0, 6)) {
    const name = String(conv.name ?? '');
    if (name === '') continue;
    // 2026-11-28：以前直接拿列表上的预览当他说的话——预览常常是「在线」「4小时内在线」
    // 这种状态字，她会回错。现在只处理「有新动静」的会话，并且进会话读真正的最后一条。
    // 2026-11-30：红点被她自己点开过就没了，所以除了红点，还看「最后一句预览变了没」。
    d.douyin.lastDesc = d.douyin.lastDesc ?? {};
    const __prevRaw = d.douyin.lastDesc[name];
    const __desc = String(conv.desc ?? '');
    if (__prevRaw === undefined) {
      // 第一次见到这个会话：只记下预览，不把旧消息当新消息回
      d.douyin.lastDesc[name] = __desc;
      continue;
    }
    const __prevDesc = String(__prevRaw);
    if (conv.unread !== true && (__desc === '' || __desc === __prevDesc)) continue;
    if (__desc !== '') d.douyin.lastDesc[name] = __desc;
    if (Number(d.sent) >= DM.maxPerDay) break;
    if (Number(d.perConv?.[`douyin:${name}`] ?? 0) >= DM.maxPerConvPerDay) continue;

    const rd = await douyinReadConv(port, name);
    // 2026-11-30 截图事故：她回「主人」的话落进了白告的会话。
    // 只给名字进会话并不可靠——没拿到会话 ID 就不发，不发错人比少回一条更要紧
    if (!rd.ok || !rd.convId) {
      log('dm-read douyin 没拿到会话 ID', name + '：这次宁可不发，也不发错人');
      // 这里 sig 还没算出来（下面才声明），以前直接读它就抛 TDZ，整轮私信当场断在这，
      // 一天撞出九十多次「Cannot access 'sig' before initialization」。
      d.douyin.seen[`${name}|${Number(conv.lastAt ?? 0)}`] = true;
      continue;
    }
    const msgs = rd.ok ? rd.messages : [];
    const last = [...msgs].reverse().find((m) => m && m.fromMe !== true && String(m.text ?? '').trim() !== '');
    const lastAt = Number(last?.at ?? conv.lastAt ?? 0) || 0;
    const sig = `${conv.name}|${String(last?.text ?? conv.lastText ?? '')}|${lastAt}`;
    if (d.douyin.seen[sig] === true) continue;
    if (lastAt > 0 && now - lastAt > DM.freshHours * 3600_000) { d.douyin.seen[sig] = true; continue; }

    let text = String(last?.text ?? '').trim();
    if (rd.visualNote && (text.includes('[表情包') || text.includes('[图片'))) {
      text = `${text}（画面内容：${rd.visualNote}）`;
    }
    if (text === '') {
      // 读不到「他说的话」（会话里只剩系统提示，或者这条路走不通）→ 别拿预览硬回
      if (rd.ok) d.douyin.seen[sig] = true;
      log('dm-read douyin 没读出他的话', `${name}${rd.ok ? '' : '：' + rd.error}`);
      continue;
    }
    seen += 1;
    try {
      MB.put({ kind: 'dm', from: '抖音·' + name, text, at: lastAt || now, meta: { convId: rd.convId || '' } });
      d.perConv = d.perConv ?? {};
      d.perConv['douyin:' + name] = Number(d.perConv['douyin:' + name] ?? 0) + 1;
      d.douyin.seen[sig] = true;
      d.lastAnswered = d.lastAnswered || {};
      d.lastAnswered[`douyin:${name}`] = { sig: `${String(text).slice(0, 60)}|${lastAt || 0}`, at: now };
    } catch (e) { log('dm-reply douyin error', String(e?.message ?? e)); }
  }
  // 只留最近 300 个指纹
  const keys = Object.keys(d.douyin.seen);
  if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete d.douyin.seen[k];
  saveDm(d);
  return { ok: true, seen, sent: d.sent };
}

const __dmCooldown = new Map();

export async function douyinDmSend(port, name, text, convId = '') {
  const targetKey = `douyin:${name}`;
  const lastAt = Number(__dmCooldown.get(targetKey) || 0);
  // 2026-12-06：防 1 分钟内对同一个人连发两条车轱辘重复消息（见 17:01 截图）
  if (lastAt && Date.now() - lastAt < 75_000) {
    return { ok: false, skipped: 'cooldown', error: `刚给 ${name} 发过一条（${Math.round((Date.now() - lastAt) / 1000)} 秒前），等对方回再接，别连发刷屏` };
  }
  const __rb_dy = guardOut({ channel: 'douyin-dm', target: `${name}|${convId || ''}`, text: stripMarkers(String(text)) });
  if (!__rb_dy.ok) return { ok: false, skipped: 'repeat', error: __rb_dy.why };
  let body = stripMarkers(String(text).slice(0, 120));
  if (body === '') return { ok: false, error: '剥完只剩标记，没发' };
  // 2026-12-06：抖音私信保持手机短泡（单条 <= 26 字，最多 2 条自然间隔 1.5s 发出），绝不发四行大砖头
  let bubbles = [body];
  try {
    const r = checkLine(body);
    if (r.text) {
      bubbles = r.text.split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(0, 2);
    }
  } catch {}
  try {
    const W = await import('./douyin-web.mjs');
    let lastRes = { ok: false, error: '没内容' };
    for (let i = 0; i < bubbles.length; i++) {
      if (i > 0) await new Promise((res) => setTimeout(res, 1500 + Math.round(Math.random() * 700)));
      lastRes = await W.douyinDmSend(name, bubbles[i]);
      if (!lastRes?.ok) return lastRes;
    }
    if (lastRes.ok) {
      __dmCooldown.set(targetKey, Date.now());
      const d = rollDay(loadDm()); d.sent = Number(d.sent) + 1; saveDm(d);
      try { noteOut({ channel: 'douyin-dm', target: `${name}|${convId || ''}`, text: bubbles.join(' ') }); } catch {}
    }
    return { ...lastRes, sent: bubbles.join(' / '), count: bubbles.length };
  } catch (e) { return { ok: false, error: String(e?.message ?? e) }; }
}

export function dmStats() { const d = loadDm(); return { day: d.day, sent: d.sent ?? 0, max: DM.maxPerDay }; }

