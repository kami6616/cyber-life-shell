const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 让她能自己往记忆库里写东西（A1）
import { DatabaseSync } from 'node:sqlite';

export const MEMDB = (__CYBER_HOME + '/fish-soul/soul.db');
export const CHARACTER = 'feiyu';
export const OWNER = 'user:p_829e294d';

const DAY = 86400000;

function kw(text) {
  const stops = new Set('的了是我你他她它们这那在和就跟把被让给对从到个一不有也都很还吧吗呢啊呀哦嗯什么怎么为什么'.split(''));
  const grams = new Set();
  const s = String(text).replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ' ');
  for (const piece of s.split(/\s+/)) {
    if (!piece) continue;
    for (let i = 0; i < piece.length; i += 1) {
      const g = piece.slice(i, i + 2);
      if (g.length === 2 && !stops.has(g[0]) && !stops.has(g[1])) grams.add(g);
    }
  }
  return [...grams].slice(0, 24).join(' ');
}

/**
 * 写一条记忆进 soul.db。重复（同前 24 字、30 天内）不再写。
 */
export function rememberMemory(db, { text, kind = 'event', importance = 2, why = '', channel = 'runtime', channelId = 'runtime:self', when = 0 } = {}) {
  const content = String(text ?? '').trim();
  if (content.length < 4) return { ok: false, error: '太短了，记不住东西' };
  if (content.length > 400) return { ok: false, error: '太长了，拆成一条具体的事再记' };
  const now = when || Date.now();
  const head = content.slice(0, 24);
  const dup = db.prepare(`SELECT id FROM memory WHERE character_id=? AND kind=? AND substr(content,1,24)=? AND created_at > ? LIMIT 1`)
    .get(CHARACTER, kind, head, now - 30 * DAY);
  if (dup) return { ok: true, skipped: true, id: dup.id, text: `这条我记过了（#${dup.id}）` };

  const iso = new Date(now).toISOString();
  const info = db.prepare(`INSERT INTO memory
    (character_id, owner_id, channel, channel_id, kind, content, keywords, importance, emotion,
     created_at, updated_at, status, evidence, visibility, recall_count, importance_locked, importance_auto_recalled, sort_date, source_ref)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    CHARACTER, OWNER, channel, channelId, kind, content, kw(content),
    Math.max(1, Math.min(5, Number(importance) || 2)), 0,
    now, now, 'active', String(why ?? ''), 'normal', 0, 0, 0, iso, 'runtime-remember',
  );
  const id = Number(info.lastInsertRowid);
  return { ok: true, id, text: `记住了（#${id}，${kind}）：${content}` };
}

export function forgetApply(db, { now = Date.now(), floor = 0.22 } = {}) {
  // C9：把「只剩个影子」的那些真正落盘成 faded
  const r = db.prepare(`UPDATE memory SET status='faded', updated_at=?
    WHERE character_id=? AND status='active' AND kind IN ('fact','event','episode','feeling')
      AND importance <= 2 AND last_recalled_at IS NOT NULL
      AND last_recalled_at < ? AND created_at < ?`).run(now, CHARACTER, now - 60 * DAY, now - 45 * DAY);
  return { ok: true, faded: Number(r.changes ?? 0) };
}

export function openWrite() {
  const db = new DatabaseSync(MEMDB);
  db.exec('PRAGMA busy_timeout = 8000');
  return db;
}
