// 她的手机（里世界）：只收、只存、只挂红点，不调模型、不写记忆。
// 主人 2026-12-02 定的：采集和「知道」要分开。手机负责听，脑子负责想。
// 一个独立进程（src/phone-run.mjs）按各自的间隔去外面收：私信、@、门铃、数据变动、作品状态。
// 收进来的东西落在 mailbox（items）里，她要看才翻；不看就只有一行红点。
import fs from 'node:fs';
import path from 'node:path';
import * as MB from './mailbox.mjs';

const ROOT = ((process.env.DSH_HOME || '.') + '/fish-runtime');
const DIR = path.join(ROOT, 'state', 'phone');
const STATUS = path.join(DIR, 'status.json');
const CURSOR = path.join(DIR, 'cursor.json');

// 每一面多久收一次（分钟）。2026-12-06：私信从 10 分钟缩短到 3 分钟，兼顾防风控与外联响应速度
export const PHONE = {
  douyinStatsMin: 20,
  biliStatsMin: 30,
  biliDmMin: 3,
  douyinDmMin: 3,
  tiebaAtMin: 20,
  worksMin: 60,
  tickSec: 60,
};

function ensure() { try { fs.mkdirSync(DIR, { recursive: true }); } catch {} }
function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, data) {
  try {
    ensure();
    const t = file + '.tmp';
    fs.writeFileSync(t, JSON.stringify(data, null, 1), 'utf8');
    fs.renameSync(t, file);
  } catch {}
}
const loadStatus = () => loadJson(STATUS, { at: 0, parts: {}, errors: [] });
const saveStatus = (s) => saveJson(STATUS, s);
const loadCursor = () => loadJson(CURSOR, {});
const saveCursor = (c) => saveJson(CURSOR, c);

const short = (e) => String(e?.message ?? e ?? '').slice(0, 160);

function due(status, key, minutes, now) {
  const part = status.parts?.[key];
  const at = Number(part?.at || 0);
  if (!at) return true;
  // 2026-12-06：未配置/未登录的渠道自动退避到至少 30 分钟查一次，避免新机器空跑刷屏或反复拉浏览器
  const effMin = part?.unconfigured ? Math.max(minutes, 30) : minutes;
  return now - at >= effMin * 60_000;
}

// —— 粉丝 / 赞 / 评论的增量（内部自己按 20/30 分钟判，这里只是常来问一声）——
async function collectStats(now) {
  const L = await import('./lookout.mjs');
  const r = await L.lookoutTick({});
  const did = r && Object.keys(r).length > 0;
  return { ok: did ? !!(r?.douyin?.ok || r?.bili?.ok) : true, skipped: !did, parts: r };
}

// —— B站私信：只读会话列表，不改已读 ——
async function collectBiliDm(now) {
  const cur = loadCursor();
  const since = Number(cur.biliDmTs || 0) || now - 60 * 60_000;
  const mod = await import(('file:///' + (process.env.DSH_HOME || '.') + '/fish-runtime/src/vendor/channels/bilibili.js'));
  const client = new mod.BiliClient({ log: () => {} });
  try { await client.restore?.(); } catch {}
  if (!client.loggedIn || client.authInvalid) return { ok: true, skipped: true, unconfigured: true, error: 'B站未配置登录' };
  const list = await client.newSessions(since);
  let n = 0;
  let maxTs = since;
  for (const s of [...(list || [])].reverse()) {
    const ts = Number(s?.session_ts ?? 0) || 0;
    if (ts > maxTs) maxTs = ts;
    if (Number(s?.session_type ?? 0) !== 1) continue;
    if (Number(s?.system_msg_type ?? 0) !== 0) continue;
    const talker = String(s?.talker_id ?? '');
    if (!talker || talker === String(client.uid || '')) continue;
    n += 1;
    MB.put({
      kind: 'dm',
      from: 'B站 ' + (String(s?.name || s?.talker_name || talker)).slice(0, 20),
      text: String(s?.content || s?.msg_content || '（有新私信，点开才看得见写的什么）').slice(0, 200),
      meta: { platform: 'bili', uid: talker, ts },
      at: ts ? ts * 1000 : now,
    });
  }
  if (maxTs > since) { cur.biliDmTs = maxTs; saveCursor(cur); }
  return { ok: true, fresh: n, total: (list || []).length };
}

// 去掉空白和标点再比，省得「，」和空格差一个就认不出来
const norm = (s) => String(s || '').replace(/[\s\p{P}\p{S}]/gu, '');

/** 她用自己的抖音号发出去过的私信原话（重复守卫 repeat.json 里按会话存着） */
export function myDouyinOutTexts() {
  const rep = loadJson(path.join(ROOT, 'state', 'repeat.json'), {});
  const bag = [];
  for (const [k, v] of Object.entries(rep?.out || {})) {
    if (!String(k).startsWith('douyin-dm|')) continue;
    const t0 = norm(v?.text);
    if (t0) bag.push(t0);
    for (const x of (Array.isArray(v?.recent) ? v.recent : [])) {
      const t = norm(x?.text);
      if (t) bag.push(t);
    }
  }
  return bag;
}

export function looksLikeMyOut(desc, bag) {
  const t = norm(desc);
  if (t.length < 6) return false;
  return bag.some((m) => m.length >= 6 && (m === t || m.startsWith(t) || t.startsWith(m)));
}

// —— 抖音私信：只读会话列表的预览 ——
// 2026-12-06：抖音会话项没有 uid，同一人有时显示昵称、有时显示纯数字 id。
// 拿头像地址当稳定锚，把人名认回来，省得她把陌生人当成主人。
const PEOPLE = path.join(ROOT, 'state', 'douyin-people.json');
function rememberPerson(ava, name) {
  if (!ava || !name) return;
  const all = loadJson(PEOPLE, {});
  if (all[ava]?.name === name) return;
  all[ava] = { name, at: Date.now() };
  saveJson(PEOPLE, all);
}
function personLabel(ava, name) {
  if (!ava) return '';
  const all = loadJson(PEOPLE, {});
  return String(all[ava]?.name || '');
}

async function collectDouyinDm(now) {
  const B = await import('./browser.mjs');
  if (!B.isDouyinBrowserConfigured()) {
    return { ok: true, skipped: true, unconfigured: true, error: '抖音渠道未配置' };
  }
  const W = await import('./douyin-web.mjs');
  const r = await W.douyinDmList();
  if (!r?.ok) return { ok: false, error: r?.error || 'dm-list 失败' };
  const cur = loadCursor();
  const seen = cur.douyinDm || {};
  const myBag = myDouyinOutTexts();
  let n = 0;
  for (const conv of (r.list || []).slice(0, 10)) {
    const name = String(conv?.name || '').trim();
    if (!name) continue;
    const desc = String(conv?.desc || conv?.lastText || '').trim();
    // 2026-12-06 踩过：会话预览的最后一句常常是她自己刚发出去的，
    // 被当成「他发来的私信」收进信箱，她回了也清不掉，红点一直挂着。
    // 两条闸：① 会话上得挂着未读角标；② 预览不能是她自己发过的原话。
    if (conv?.unread !== true) continue;
    if (looksLikeMyOut(desc, myBag)) continue;
    const key = name + '|' + desc.slice(0, 40);
    if (seen[key]) continue;
    // 预演常是「在线」「4小时内在线」这种状态字，不当成她的话
    if (/^(\d+小时|\d+分钟|在线|刚刚)/.test(desc) && desc.length <= 10) continue;
    seen[key] = Date.now();
    n += 1;
    const ava = String(conv?.ava || '');
    const numName = /^\d{6,}$/.test(name);
    // 昵称是人名就记进头像表；纯数字名先从表里找回真名
    if (!numName) rememberPerson(ava, name);
    const alias = numName ? personLabel(ava, name) : '';
    const shown = alias || name;
    MB.put({
      kind: 'dm',
      from: '抖音 ' + shown.slice(0, 20),
      text: desc.slice(0, 200) || '（有新私信）',
      meta: { platform: 'douyin', name, alias: alias || undefined, ava: ava || undefined, uidLike: numName || undefined },
      at: now,
    });
  }
  // 只留最近 400 个指纹
  const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 400);
  cur.douyinDm = Object.fromEntries(entries);
  saveCursor(cur);
  return { ok: true, fresh: n, total: (r.list || []).length };
}

// —— 贴吧：有人 @ 我 / 回我 ——
async function collectTiebaAts(now) {
  const t = await import(('file:///' + (process.env.DSH_HOME || '.') + '/fish-runtime/src/vendor/tieba.js'));
  const cur = loadCursor();
  const seen = cur.tiebaAt || {};
  let list = [];
  try { list = (await t.getAts({ pn: 1 })) || []; } catch (e) { return { ok: false, error: short(e) }; }
  let n = 0;
  for (const a of list) {
    const id = String(a?.postId || a?.pid || a?.tid || a?.id || '');
    if (!id || seen[id]) continue;
    seen[id] = Date.now();
    n += 1;
    MB.put({
      kind: 'reply',
      from: '贴吧 ' + String(a?.fname || a?.barName || '').slice(0, 12),
      text: String(a?.content || a?.text || a?.title || '（有人 @ 你）').slice(0, 240),
      meta: { platform: 'tieba', tid: a?.tid ?? null, pid: a?.pid ?? null },
      at: now,
    });
  }
  const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 500);
  cur.tiebaAt = Object.fromEntries(entries);
  saveCursor(cur);
  return { ok: true, fresh: n, total: list.length };
}

// —— 自己作品的状态：列表里多了什么、少了什么（B站走 HTTP，不动她的浏览器）——
async function collectWorks(now) {
  const cur = loadCursor();
  const mod = await import(('file:///' + (process.env.DSH_HOME || '.') + '/fish-runtime/src/vendor/channels/bilibili.js'));
  const client = new mod.BiliClient({ log: () => {} });
  try { await client.restore?.(); } catch {}
  if (!client.loggedIn || client.authInvalid) return { ok: true, skipped: true, unconfigured: true, error: 'B站未配置登录' };
  const r = await client.myVideos({ count: 8 });
  if (!r?.ok) return { ok: false, error: r?.error || '拿不到投稿列表' };
  const titles = (r.list || []).map((v) => String(v?.title ?? '').trim()).filter(Boolean);
  const before = Array.isArray(cur.biliWorks) ? cur.biliWorks : null;
  let fresh = 0;
  let gone = 0;
  if (before) {
    for (const t of titles) if (!before.includes(t)) { fresh += 1; MB.put({ kind: 'other', from: 'B站', text: `列表里多了《${t.slice(0, 40)}》（发出去了）`, at: now }); }
    for (const t of before) if (!titles.includes(t)) { gone += 1; MB.put({ kind: 'other', from: 'B站', text: `《${t.slice(0, 40)}》从列表里不见了（被删/下架？）`, at: now }); }
  }
  cur.biliWorks = titles;
  saveCursor(cur);
  return { ok: true, fresh, gone, total: titles.length };
}

const PARTS = [
  ['stats', PHONE.douyinStatsMin, collectStats],
  ['biliDm', PHONE.biliDmMin, collectBiliDm],
  ['douyinDm', PHONE.douyinDmMin, collectDouyinDm],
  ['tiebaAt', PHONE.tiebaAtMin, collectTiebaAts],
  ['works', PHONE.worksMin, collectWorks],
];

/** 走一遍：到点的才收。force=true 全收（调试用）。 */
export async function phoneTick({ force = false, now = Date.now(), log = () => {} } = {}) {
  const st = loadStatus();
  st.parts = st.parts || {};
  st.errors = [];
  const out = {};
  for (const [key, minutes, fn] of PARTS) {
    if (!force && !due(st, key, minutes, now)) continue;
    try {
      const r = await fn(now);
      out[key] = r;
      st.parts[key] = { at: now, ok: r?.ok !== false, skipped: !!r?.skipped, unconfigured: !!r?.unconfigured, note: r?.error || '', fresh: r?.fresh ?? null };
      if (r?.ok === false) st.errors.push(key + '：' + (r?.error || '没有原因'));
    } catch (e) {
      out[key] = { ok: false, error: short(e) };
      st.parts[key] = { at: now, ok: false, note: short(e) };
      st.errors.push(key + '：' + short(e));
    }
    log(`${key} ${out[key]?.ok === false ? 'FAIL ' + (out[key].error || '') : (out[key]?.skipped ? 'skip(' + (out[key].error || 'idle') + ')' : 'ok')}`);
  }
  try {
    const SB = await import('./sensory-bus.mjs');
    const TH = await import('./thalamus.mjs');
    const deltas = await SB.collectSensoryDeltas(now);
    if (deltas.length) {
      const thRes = await TH.processSensoryEvents(deltas, { now });
      out.sensory = { ok: true, count: deltas.length, potential: thRes.potential };
    }
  } catch {}
  st.at = now;
  saveStatus(st);
  return out;
}

export function phoneStatus() {
  const st = loadStatus();
  const c = MB.counts();
  return { at: st.at, parts: st.parts || {}, errors: st.errors || [], unread: c };
}

/** 表世界那一行：只有数字和最要紧的一句。 */
export function phoneLine() {
  const c = MB.counts();
  if (!c.total) return '';
  const NAME = { dm: '私信', comment: '评论', qq_group: 'QQ群聊', friend: '有人加你', like: '新关注/新赞', reply: '@ 你的', other: '别的', job: '后台任务' };
  const parts = Object.entries(c.byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => (NAME[k] ?? k) + ' ' + n);
  return '[手机上有 ' + c.total + ' 条没看（' + parts.join('、') + '）——想翻就翻，不想翻就先搁着]';
}

/** 她真去翻手机：默认优先看未读消息，并把它们标成看过；没有未读时才翻最近旧消息。 */
export function phoneOpen({ kind = null, limit = 10, marks = true, unseen = true } = {}) {
  const cap = Math.max(1, Math.min(30, Number(limit) || 10));
  let items = MB.list({ kind, unseen, limit: cap });
  if (!items.length && unseen) items = MB.list({ kind, unseen: false, limit: Math.min(cap, 5) });
  if (marks && items.some((x) => !x.seen)) MB.markSeen(items.map((x) => x.id));
  return items.map((x) => ({ id: x.id, kind: x.kind, from: x.from, text: x.text, at: x.at, seen: x.seen, meta: x.meta }));
}

export function phoneMark(ids) { return MB.markSeen(ids); }

/** 按需立刻实时拉一次平台最新私信（解决 3~10 分钟轮询间隔内「主人刚让去回抖音/B站，但信箱还没刷到」的问题） */
export async function phoneRefresh({ platform = 'all', now = Date.now() } = {}) {
  const p = String(platform || 'all').trim().toLowerCase();
  const out = {};
  if (p === 'all' || p === 'douyin') {
    try { out.douyin = await collectDouyinDm(now); } catch (e) { out.douyin = { ok: false, error: short(e) }; }
  }
  if (p === 'all' || p === 'bili') {
    try { out.bili = await collectBiliDm(now); } catch (e) { out.bili = { ok: false, error: short(e) }; }
  }
  return out;
}
