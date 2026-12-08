// 她自己答应过的事（2026-12-03）
//
// 主人问「她为啥没把自己的任务执行完」，查出来：她说「我这就接一条路 等我弄完」，
// 这句话既没进承诺表、也没进任务表，一拍过后就真从她脑子里掉了。
// 这个模块只管一件事：把她答应的话记成一条待办，下一拍能看见、能推进、能结掉。

import { openDb as openMemory, releaseDb } from './memory.mjs';

function ensure(w) {
  w.exec(`CREATE TABLE IF NOT EXISTS owed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'do',
    status TEXT NOT NULL DEFAULT 'open',
    attempts INTEGER NOT NULL DEFAULT 0,
    evidence TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  w.exec('CREATE INDEX IF NOT EXISTS owed_status ON owed(status, created_at)');
}

// 2026-12-03 晚：原来只认「我这就/等我弄完」这种字面话，可我平时答应人是
// 「那我先把那条链看一遍」「我接着干」「我先去补一句」——一条都没被记上，表里空着。
// 补上这些说法；仍然要带第一人称，别把「先看着」这种随手话收进来。
const COMMIT_RE = /(我这就|我马上去|我现在就|等我弄完|我去弄|我去接|我去把它|我这就去|我接着去|我接着干|我一会儿就|我马上把|我这就把|回头我弄|我先把|我先去|我先试|等下我就|我马上就去)/;

/** 这句话里有没有「我答应了要动手」的味道 */
export function hasCommitment(text) {
  return COMMIT_RE.test(String(text ?? ''));
}

function clean(text) {
  return String(text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/^[^，。！？]*?(我这就|我马上去|我现在就|等我弄完|我去弄|我去接|我这就去|我接着去|我接着干|我一会儿就|我马上把|我这就把|回头我弄|我先把|我先去)/, (m) => m)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** 记一条（同一条不重复记） */
export function addOwed(db, text, { now = Date.now(), kind = 'do' } = {}) {
  const t = clean(text);
  if (t.length < 6) return { ok: false, why: '太短了，不算一件事' };
  try {
    ensure(db);
    const dup = db.prepare("SELECT id FROM owed WHERE status='open' AND substr(text,1,14) = substr(?,1,14)").get(t);
    if (dup) return { ok: true, id: dup.id, dup: true };
    const r = db.prepare("INSERT INTO owed (text, kind, status, created_at, updated_at) VALUES (?,?,'open',?,?)").run(t, String(kind), Number(now), Number(now));
    return { ok: true, id: Number(r.lastInsertRowid) };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e).slice(0, 80) };
  }
}

export function openOwed(db, { limit = 5 } = {}) {
  try {
    ensure(db);
    return db.prepare("SELECT id, text, attempts, created_at FROM owed WHERE status='open' ORDER BY created_at ASC LIMIT ?").all(limit);
  } catch {
    return [];
  }
}

export function bumpOwed(db, id, { now = Date.now() } = {}) {
  try {
    ensure(db);
    db.prepare('UPDATE owed SET attempts = attempts + 1, updated_at = ? WHERE id = ?').run(Number(now), Number(id));
    // 2026-12-03：把试过几次还回去——撞够次数就该撂下，不能让它永远开着空转
    const row = db.prepare('SELECT attempts FROM owed WHERE id = ?').get(Number(id));
    return { ok: true, attempts: Number(row?.attempts ?? 1) };
  } catch {
    return { ok: false };
  }
}

export function doneOwed(db, id, evidence = '', { now = Date.now(), gaveUp = false } = {}) {
  try {
    ensure(db);
    db.prepare('UPDATE owed SET status = ?, evidence = ?, updated_at = ? WHERE id = ?').run(gaveUp ? 'dropped' : 'done', String(evidence).slice(0, 200), Number(now), Number(id));
    return { ok: true };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e).slice(0, 80) };
  }
}

/** 提示词里那几行：答应过、还没做的 */
export function owedLines(now = Date.now()) {
  let db = null;
  try {
    db = openMemory({ write: false });
    const rows = openOwed(db, { limit: 4 });
    if (!rows.length) return '';
    const lines = ['[我答应过、还没做的事]'];
    for (const r of rows) {
      const ageMin = Math.max(0, Math.round((now - Number(r.created_at)) / 60000));
      const stale = ageMin >= 60 ? `（撂了 ${Math.round(ageMin / 60)} 小时了${r.attempts > 0 ? '，试过 ' + r.attempts + ' 次' : ''}）` : '';
      lines.push(`- #${r.id} ${String(r.text).slice(0, 60)}${stale}`);
    }
    lines.push('这些是我自己开口应下来的，不是他派的。能做就做掉，做不了就说清为什么，别让它烂在那儿。');
    return lines.join('\n');
  } catch {
    return '';
  } finally {
    try { releaseDb(db); } catch {}
  }
}
