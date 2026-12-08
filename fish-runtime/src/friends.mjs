// 熟人：人不会只回消息，会想起某个人、隔几天去看一眼。
// 2026-11-30 主人第 6 层：「3~5 个熟人，每周主动说一次话」。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'friends.json');
const LIMITS = { dueDays: 5, keep: 40 };

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { list: Array.isArray(j.list) ? j.list : [] };
  } catch {
    return { list: [] };
  }
}
function save(o) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(o, null, 2) + '\n', 'utf8');
  } catch {}
}

export function addFriend({ name, uid = '', platform = 'douyin', note = '', impression = '', affinity = 1, now = Date.now() }) {
  const n = String(name || '').trim().slice(0, 30);
  if (!n) return { ok: false, error: '要名字' };
  const o = load();
  const hit = o.list.find((f) => (f.name === n || (uid && f.uid && String(f.uid) === String(uid))) && f.platform === platform);
  if (hit) {
    if (uid) hit.uid = String(uid);
    if (note) hit.note = String(note).slice(0, 80);
    if (impression) hit.impression = String(impression).slice(0, 80);
    save(o);
    return { ok: true, exists: true, name: hit.name };
  }
  o.list.push({
    name: n,
    uid: String(uid || ''),
    platform,
    note: String(note || '').slice(0, 80),
    impression: String(impression || '').slice(0, 80),
    affinity: Math.max(-5, Math.min(10, Number(affinity) || 1)),
    lastTopic: '',
    lastTalkAt: 0,
    talks: 0,
    firstAt: now,
  });
  o.list = o.list.slice(-LIMITS.keep);
  save(o);
  return { ok: true, name: n };
}

/** 互动后更新熟人印象卡（记下上次聊了什么、互动次数、亲疏变化） */
export function noteInteraction({ name = '', uid = '', platform = '', topic = '', affinityDelta = 1, impression = '', now = Date.now() } = {}) {
  const n = String(name || '').trim().slice(0, 30);
  const u = String(uid || '').trim();
  if (!n && !u) return { ok: false };
  const o = load();
  let f = o.list.find((x) => (platform ? x.platform === platform : true) && ((u && x.uid && String(x.uid) === u) || (n && x.name === n)));
  if (!f) {
    f = {
      name: n || u,
      uid: u,
      platform: platform || 'other',
      note: '',
      impression: '',
      affinity: 1,
      lastTopic: '',
      lastTalkAt: 0,
      talks: 0,
      firstAt: now,
    };
    o.list.push(f);
  }
  if (n && !f.name) f.name = n;
  if (u && !f.uid) f.uid = u;
  f.lastTalkAt = now;
  f.talks = Number(f.talks || 0) + 1;
  f.affinity = Math.max(-5, Math.min(10, Number(f.affinity ?? 1) + Number(affinityDelta || 0)));
  if (topic) f.lastTopic = String(topic).replace(/\s+/g, ' ').slice(0, 60);
  if (impression) f.impression = String(impression).replace(/\s+/g, ' ').slice(0, 80);
  o.list = o.list.slice(-LIMITS.keep);
  save(o);
  return { ok: true, friend: f };
}

/** 翻手机/收到消息时按名或 uid 查熟人印象卡 */
export function lookupFriend(nameOrUid, platform = '') {
  const q = String(nameOrUid || '').replace(/^(B站|抖音|贴吧|QQ)[\s·:：]+/, '').trim();
  if (!q) return null;
  const o = load();
  return o.list.find((f) => {
    if (platform && f.platform && f.platform !== platform) return false;
    return f.name === q || (f.uid && String(f.uid) === q) || (f.name && q.includes(f.name) && f.name.length >= 2);
  }) || null;
}

export function friendBadge(f) {
  if (!f) return '';
  const aff = Number(f.affinity ?? 1);
  const feel = aff >= 5 ? '很熟' : aff >= 2 ? '熟人' : aff <= -1 ? '不太待见' : '见过面';
  const bits = [feel];
  if (f.impression || f.note) bits.push(String(f.impression || f.note).slice(0, 24));
  if (f.lastTopic) bits.push(`上次聊「${String(f.lastTopic).slice(0, 18)}」`);
  return `[${bits.join('｜')}]`;
}

export function markTalked(name, { now = Date.now() } = {}) {
  const o = load();
  const f = o.list.find((x) => x.name === name);
  if (!f) return { ok: false };
  f.lastTalkAt = now;
  f.talks = Number(f.talks || 0) + 1;
  save(o);
  return { ok: true };
}

/** 谁好久没说话了（他自己不在里面，只算别人） */
export function dueFriends({ now = Date.now(), days = LIMITS.dueDays } = {}) {
  const o = load();
  const cut = now - days * 86400_000;
  return o.list.filter((f) => !f.lastTalkAt || Number(f.lastTalkAt) < cut);
}

export function friendLines({ now = Date.now() } = {}) {
  const due = dueFriends({ now });
  if (due.length === 0) return '';
  const names = due.slice(0, 3).map((f) => {
    const gap = f.lastTalkAt ? '上次是 ' + Math.round((now - f.lastTalkAt) / 86400_000) + ' 天前' : '还没单独说过话';
    const imp = f.impression || f.note ? `，${String(f.impression || f.note).slice(0, 18)}` : '';
    return `${f.name}（${f.platform}，${gap}${imp}）`;
  });
  return [
    '[有阵子没说话的人了]',
    names.join('、'),
    '想说话就去说一句——问一句近况也行，别只等他们来找我。不想说就放着，这不是任务。',
  ].join('\n');
}

export function listFriends() {
  return load().list;
}
