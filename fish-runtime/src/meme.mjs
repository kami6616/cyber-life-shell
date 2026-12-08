const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 梗库（2026-11-30）：从 dsh-memewiki 扒出来，直接读本地那份 sqlite（6939 条）。
// 只读，不开写连接——她查梗不该动别人的库。
import { DatabaseSync } from 'node:sqlite';

const DB = (__CYBER_HOME + '/fish-soul/memory/memes.db');
let db = null;
function open() {
  if (db) return db;
  db = new DatabaseSync(DB, { readOnly: true });
  return db;
}

function clip(s, n = 900) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

// 分节提取：库里写的是「来源 … 用法 …」这种整段，抽出来更省字
function sections(text) {
  const out = {};
  const s = String(text || '');
  const re = /(来源|用法|演化|出处|解释)\s*/g;
  const marks = [];
  let m;
  while ((m = re.exec(s))) marks.push({ name: m[1], at: m.index });
  if (!marks.length) return out;
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].at + marks[i].name.length;
    const end = i + 1 < marks.length ? marks[i + 1].at : s.length;
    out[marks[i].name] = s.slice(start, end).trim();
  }
  return out;
}

export function memeSearch(query, { limit = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: '要查哪个词？' };
  try {
    const d = open();
    const like = `%${q}%`;
    const rows = d.prepare(`
      select title, summary, tags, aliases from memes
      where title like ? or aliases like ? or summary like ? or tags like ?
      order by (case when lower(title)=lower(?) then 0 when title like ? then 1 else 2 end), length(title)
      limit ?
    `).all(like, like, like, like, q, `${q}%`, Math.max(1, Math.min(20, Number(limit) || 5)));
    return { ok: true, query: q, count: rows.length, list: rows.map((r) => ({ title: r.title, tags: r.tags || '', summary: clip(r.summary) })) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export function memeExplain(title) {
  const t = String(title || '').trim();
  if (!t) return { ok: false, error: '要解释哪个梗？' };
  try {
    const d = open();
    const row = d.prepare('select title, tags, usage, origin, other, summary, aliases from memes where title = ? or slug = ? or aliases like ? limit 1').get(t, t, `%${t}%`);
    if (!row) {
      const near = memeSearch(t, { limit: 3 });
      return { ok: false, error: `库里没有「${t}」`, near: near.list || [] };
    }
    const sec = sections(row.summary);
    return {
      ok: true,
      title: row.title,
      tags: row.tags || '',
      aliases: row.aliases || '',
      origin: clip(sec['来源'] || sec['出处'] || row.origin || '', 400),
      usage: clip(sec['用法'] || row.usage || '', 400),
      explain: clip(sec['解释'] || sec['演化'] || sec['其他'] || row.summary, 900),
      raw: clip(row.summary, 1400),
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export function memeRandom(n = 1) {
  try {
    const d = open();
    const rows = d.prepare('select title, summary, tags from memes order by random() limit ?').all(Math.max(1, Math.min(5, Number(n) || 1)));
    return { ok: true, list: rows.map((r) => ({ title: r.title, tags: r.tags || '', summary: clip(r.summary, 500) })) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export function memeStats() {
  try {
    const d = open();
    const c = d.prepare('select count(*) c from memes').get().c;
    return { ok: true, count: c };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}
