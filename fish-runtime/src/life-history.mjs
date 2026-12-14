// 不可篡改原始事实库 + 双时间轴认知演进（SQLite 触发器禁改禁删 + SHA-256 哈希链）
import crypto from 'node:crypto';
import { openDb, releaseDb } from './memory.mjs';
import { resolveSpatialOrigin } from './spatiotemporal.mjs';

function sha256(...parts) {
  const h = crypto.createHash('sha256');
  for (const p of parts) {
    h.update(String(p ?? ''));
    h.update('\x1f');
  }
  return h.digest('hex');
}

export function ensureLifeHistoryTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lh_experience (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_time INTEGER NOT NULL,
      source_domain TEXT NOT NULL DEFAULT 'UNKNOWN',
      kind TEXT NOT NULL DEFAULT 'event',
      content TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lh_reframe (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exp_id INTEGER NOT NULL,
      cognition_time INTEGER NOT NULL,
      insight TEXT NOT NULL,
      evidence TEXT NOT NULL DEFAULT '',
      content_hash TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS trg_lh_experience_no_update
    BEFORE UPDATE ON lh_experience
    BEGIN
      SELECT RAISE(ABORT, 'lh_experience is immutable: UPDATE forbidden');
    END;
    CREATE TRIGGER IF NOT EXISTS trg_lh_experience_no_delete
    BEFORE DELETE ON lh_experience
    BEGIN
      SELECT RAISE(ABORT, 'lh_experience is immutable: DELETE forbidden');
    END;
  `);
}

/** 追加一条不可篡改的原始经历（自动串联上一条 SHA-256 哈希） */
export function appendExperience(db, { content, kind = 'event', channelId = '', eventTime = Date.now() } = {}) {
  const txt = String(content || '').trim();
  if (!txt) return { ok: false, error: 'empty' };
  ensureLifeHistoryTables(db);
  const last = db.prepare('SELECT content_hash FROM lh_experience ORDER BY id DESC LIMIT 1').get();
  const prevHash = String(last?.content_hash || 'GENESIS');
  const domain = resolveSpatialOrigin(channelId);
  const ts = Number(eventTime) || Date.now();
  const contentHash = sha256(prevHash, ts, domain, kind, txt);
  const r = db.prepare(
    'INSERT INTO lh_experience (event_time, source_domain, kind, content, prev_hash, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(ts, domain, String(kind), txt, prevHash, contentHash, Date.now());
  return { ok: true, id: Number(r.lastInsertRowid), contentHash };
}

/** 双时间轴认知演进：在任意 cognition_time 为历史经历追加新版第一人称理解，绝不覆写原始经历 */
export function reframeExperience(db, expId, insight, evidence = '', cognitionTime = Date.now()) {
  const txt = String(insight || '').trim();
  if (!expId || !txt) return { ok: false, error: 'invalid' };
  ensureLifeHistoryTables(db);
  const ts = Number(cognitionTime) || Date.now();
  const h = sha256(expId, ts, txt, evidence);
  const r = db.prepare(
    'INSERT INTO lh_reframe (exp_id, cognition_time, insight, evidence, content_hash) VALUES (?, ?, ?, ?, ?)'
  ).run(Number(expId), ts, txt, String(evidence || ''), h);
  return { ok: true, id: Number(r.lastInsertRowid), contentHash: h };
}

/** 校验整条不可变经历哈希链是否完整无断裂 */
export function verifyExperienceChain(db) {
  ensureLifeHistoryTables(db);
  const rows = db.prepare('SELECT * FROM lh_experience ORDER BY id ASC').all();
  let expectedPrev = 'GENESIS';
  for (const r of rows) {
    if (r.prev_hash !== expectedPrev) return { ok: false, brokenAt: r.id, reason: 'prev_hash_mismatch' };
    const expectHash = sha256(r.prev_hash, r.event_time, r.source_domain, r.kind, r.content);
    if (r.content_hash !== expectHash) return { ok: false, brokenAt: r.id, reason: 'content_hash_mismatch' };
    expectedPrev = r.content_hash;
  }
  return { ok: true, count: rows.length };
}

export function recentExperiences(limit = 5) {
  let db = null;
  try {
    db = openDb({ write: false });
    ensureLifeHistoryTables(db);
    return db.prepare('SELECT id, event_time, source_domain, kind, content FROM lh_experience ORDER BY id DESC LIMIT ?').all(limit);
  } catch { return []; } finally { try { releaseDb(db); } catch {} }
}
