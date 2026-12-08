const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 连续视听 · 跟一个人 / 盯一件事
// - 跟一个 UP：记下他是谁，之后每次拍到这拍就去他主页挑一条没看过的
// - 盯一件事：一句话挂在 state.focus 里，注入提示词，想事情的时候先想它
import { readFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { dayKey } from './daykey.mjs';
import { join } from 'node:path';

const RT = __CYBER_RT;
const NOTES = join(RT, 'notes');
const SOUL_LIB = 'file:///<CYBER_HOME>/fish-runtime/src/vendor';
const B64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const DM = {
  dm_img_list: '[]',
  dm_img_str: B64('WebGL 1.0 (OpenGL ES 2.0 Chromium)'),
  dm_cover_img_str: B64('ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)Google Inc. (Intel)'),
  dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
};

let clientRef = null;
export async function biliClient() {
  if (clientRef) return clientRef;
  const { BiliClient } = await import(`${SOUL_LIB}/channels/bilibili.js`);
  clientRef = new BiliClient({ log: () => {} });
  return clientRef;
}

/** 某个 UP 主最近投的稿（不经过插件，直接 wbi 接口） */
export async function upVideos(mid, { count = 8 } = {}) {
  try {
    const c = await biliClient();
    const json = await c.call('api', '/x/space/wbi/arc/search', {
      params: { mid: String(mid), ps: Math.min(20, count), pn: 1, order: 'pubdate', ...DM },
      wbi: true,
    });
    const vlist = json?.data?.list?.vlist ?? [];
    return {
      ok: true,
      mid: String(mid),
      total: Number(json?.data?.page?.count ?? vlist.length),
      list: vlist.map((v) => ({ bvid: String(v.bvid ?? ''), title: String(v.title ?? ''), play: Number(v.play ?? 0), created: Number(v.created ?? 0) })),
    };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error).slice(0, 120) };
  }
}

/** 从一条视频拿到 UP 主的 mid 和名字 */
export async function ownerOf(bvid) {
  try {
    const c = await biliClient();
    // 注意：BiliClient.view() 把 owner 压成了一个名字字符串，拿不到 mid
    // 所以这里直接打原始视图接口，要 data.owner.mid
    const raw = await c.call('api', '/x/web-interface/view', { params: { bvid } });
    const d = raw?.data ?? {};
    const mid = String(d?.owner?.mid ?? '');
    if (mid === '') return { ok: false, error: '拿不到作者' };
    return { ok: true, mid, name: String(d?.owner?.name ?? ''), title: String(d?.title ?? '') };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error).slice(0, 120) };
  }
}

export function followingOf(state) {
  const f = state?.follow;
  if (!f || !f.mid) return null;
  return f;
}

export function startFollow(state, { mid, name, why = '' }) {
  state.follow = { platform: 'bili', mid: String(mid), name: String(name || ''), since: Date.now(), watched: [], why };
  return state.follow;
}

export function stopFollow(state) {
  state.follow = null;
}

/** 这几天盯着一件事 */
export function focusTopic(state, topic, { days = 3 } = {}) {
  const t = String(topic || '').trim();
  if (t === '') { state.focus = null; return null; }
  state.focus = { topic: t.slice(0, 40), since: Date.now(), until: Date.now() + days * 86400_000 };
  return state.focus;
}

export function focusOf(state, now = Date.now()) {
  const f = state?.focus;
  if (!f || !f.topic) return null;
  if (Number(f.until ?? 0) > 0 && now > Number(f.until)) return null;
  return f;
}

/** 挑一条还没看过的 */
export function nextUnwatched(list, follow, limit = 6) {
  const seen = new Set([...(follow?.watched ?? []), ...(follow?.seen ?? [])]);
  for (const v of list.slice(0, limit)) if (!seen.has(v.bvid)) return v;
  return null;
}

export function markWatched(state, bvid) {
  if (!state?.follow) return;
  const w = Array.isArray(state.follow.watched) ? state.follow.watched : [];
  if (!w.includes(bvid)) w.push(bvid);
  state.follow.watched = w.slice(-40);
}

export function appendFollowLog(row) {
  try {
    mkdirSync(NOTES, { recursive: true });
    appendFileSync(join(NOTES, `follow-${dayKey()}.jsonl`), JSON.stringify(row) + '\n', 'utf8');
  } catch { /* 记不上不挡事 */ }
}

/** 给提示词用的两行 */
export function followLines(state, now = Date.now()) {
  const out = [];
  const f = followingOf(state);
  if (f) {
    const days = Math.max(1, Math.round((now - Number(f.since ?? now)) / 86400_000));
    out.push(`[我在跟着一个人] B站「${f.name || f.mid}」${f.why ? '——' + f.why : ''}；跟了 ${days} 天，看过 ${(f.watched ?? []).length} 条。他自己投的稿我会一条条看下去。`);
  }
  const fo = focusOf(state, now);
  if (fo) {
    const left = Math.max(0, Math.round((Number(fo.until) - now) / 3600_000));
    out.push(`[这几天我盯着一件事] ${fo.topic}（还有 ${left} 小时到期；想事情先想它，别每拍都换）`);
  }
  return out;
}
