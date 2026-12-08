const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 看自己发出去的东西有没有回响（A2）：B站 稿件播放/评论、抖音 作品与评论数，并记下差值
import fs from 'node:fs';
import path from 'node:path';

const RT = __CYBER_RT;
const SNAP = path.join(RT, 'state', 'stats.json');

function loadSnap() {
  try { return JSON.parse(fs.readFileSync(SNAP, 'utf8')); } catch { return {}; }
}
function saveSnap(v) {
  try { fs.writeFileSync(SNAP, JSON.stringify(v, null, 1)); } catch { /* 记不上不影响读 */ }
}

async function biliWorks() {
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  const BiliClient = mod.BiliClient ?? mod.default;
  const c = new BiliClient({ log: () => {} });
  const r = await c.myVideos({ count: 5 });
  if (!r?.ok) return { ok: false, error: r?.error ?? '读不到稿件' };
  return {
    ok: true,
    total: r.total,
    list: (r.list ?? []).map((v) => ({ id: v.bvid, title: v.title, play: Number(v.play ?? 0), comment: Number(v.comment ?? 0), at: v.created })),
  };
}

// 2026-11-30：抖音这半边也搬回本地——主页数字走她自己的浏览器，评论数走接口（按 cid 签名那份）
async function douyinWorks() {
  try {
    const W = await import('./douyin-web.mjs');
    const p = await W.douyinProfile();
    if (!p?.ok) return { ok: false, error: String(p?.error ?? '抖音浏览器没连上').slice(0, 80) };
    const own = await W.douyinWorks({ limit: 8 });
    const list = own?.ok ? (own.list ?? []) : [];
    let cli = null;
    try {
      const { DouyinHttp } = await import(new URL('./vendor/douyin-http.js', import.meta.url).href);
      const { loadConfig } = await import('./config.mjs');
      const cfg = loadConfig();
      cli = new DouyinHttp({ getConfig: () => cfg.douyin ?? {}, log: () => {} });
    } catch {}
    const works = [];
    for (const w of list.slice(0, 5)) {
      let total = 0, got = 0, replyGot = 0;
      try {
        const r = await cli?.commentsDeep(w.id, { pages: 1 });
        total = Number(r?.total ?? 0);
        got = Number(r?.got ?? (r?.list ?? []).length ?? 0);
        replyGot = Number(r?.replyGot ?? 0);
      } catch {}
      works.push({ id: w.id, total, got, replyGot });
    }
    return {
      ok: true,
      fans: p.fans || null,
      likes: p.likes || null,
      worksCount: list.length,
      works,
    };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 80) };
  }
}

export async function myStats({ now = Date.now() } = {}) {
  const prev = loadSnap();
  const [b, d] = await Promise.all([biliWorks().catch((e) => ({ ok: false, error: String(e?.message ?? e) })), douyinWorks().catch((e) => ({ ok: false, error: String(e?.message ?? e) }))]);
  const lines = [];
  if (b.ok) {
    lines.push(`B站：${b.total} 条稿子`);
    for (const v of b.list) {
      const before = prev?.bili?.[v.id];
      const dPlay = before ? v.play - before.play : null;
      const dCmt = before ? v.comment - before.comment : null;
      const delta = before ? `（比上次 ${dPlay >= 0 ? '+' : ''}${dPlay} 播放 / ${dCmt >= 0 ? '+' : ''}${dCmt} 评论）` : '';
      lines.push(`- ${v.title}：${v.play} 播放 / ${v.comment} 评论${delta}`);
    }
  } else lines.push(`B站：${b.error}`);
  if (d.ok) {
    lines.push(`抖音：粉丝 ${d.fans ?? '?'} / 获赞 ${d.likes ?? '?'} / 作品 ${d.worksCount ?? '?'} 条`);
    for (const w of d.works) {
      const before = prev?.douyin?.works?.[w.id];
      const delta = before && before.total !== w.total ? `（新增 ${w.total - before.total} 条评论）` : '';
      lines.push(`- 作品 ${w.id}：${w.total} 条评论（能看到 ${w.got}，其中作者回复 ${w.replyGot}）${delta}`);
    }
  } else lines.push(`抖音：${d.error}`);

  const snap = { at: now, bili: prev?.bili ?? {}, douyin: prev?.douyin ?? { works: {} } };
  if (b.ok) for (const v of b.list) snap.bili[v.id] = { play: v.play, comment: v.comment, at: now };
  if (d.ok) {
    snap.douyin.fans = d.fans;
    snap.douyin.likes = d.likes;
    snap.douyin.works = snap.douyin.works ?? {};
    for (const w of d.works) snap.douyin.works[w.id] = { total: w.total, at: now };
  }
  saveSnap(snap);
  // 结构化回给上游（回响环要算差值，不能只吃文本）
  const biliPlay = b.ok ? b.list.reduce((n, v) => n + (Number(v.play) || 0), 0) : 0;
  const biliComment = b.ok ? b.list.reduce((n, v) => n + (Number(v.comment) || 0), 0) : 0;
  const douyinComments = d.ok ? d.works.reduce((n, w) => n + (Number(w.total) || 0), 0) : 0;
  const structured = {
    ok: true,
    text: lines.join('\n'),
    bili: { ok: !!b.ok, works: b.ok ? Number(b.total || 0) : 0, plays: biliPlay, comments: biliComment, list: b.ok ? b.list : [] },
    douyin: { ok: !!d.ok, fans: d.fans ?? null, likes: Number(d.likes || 0), works: d.ok ? Number(d.worksCount || 0) : 0, comments: douyinComments },
  };
  return structured;
}
