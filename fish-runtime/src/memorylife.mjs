// 2026-11-30 第 3 层：记忆也要有新陈代谢。
// 以前 faded = 0——只有进没有出，三千多条里大半从没被读过。
// 这里做两件保守的事：合并近重复（同日同开头）、让真淡的沉下去（只动「没人翻过、又老、又不重要」的）。
const _HL = { core: 365, diary: 90, weekly: 60, fact: 45, event: 30, episode: 20, feeling: 14, knowledge: 180 };

const LIMITS = { mergePrefix: 16, mergeWindowDays: 3, fadeDays: 60, fadeStrength: 0.24, maxFadePerRun: 200 };

function strengthOf(importance, createdAt, recallCount, halfLifeDays, now) {
  const days = Math.max(0, (now - Number(createdAt || now)) / 86400000);
  const imp = Math.max(0.45, Math.min(1.35, 0.45 + (Number(importance || 2) - 1) * 0.3));
  const decay = Math.pow(0.5, days / Math.max(1, halfLifeDays));
  const use = 1 + 0.15 * Math.log(1 + Number(recallCount || 0));
  return imp * decay * use;
}

export function sweepDuplicates(db, { now = Date.now() } = {}) {
  const since = now - LIMITS.mergeWindowDays * 86400000;
  const rows = db.prepare(`SELECT id, kind, channel_id, content, created_at FROM memory
    WHERE status = 'active' AND created_at > ? ORDER BY created_at DESC`).all(since);
  const seen = new Map();
  let merged = 0;
  for (const r of rows) {
    const head = String(r.content || '').replace(/[\s，。、；：""''（）()【】\[\]！？!?,.]/g, '').slice(0, LIMITS.mergePrefix);
    if (head.length < 6) continue;
    const key = r.kind + '|' + (r.channel_id || '') + '|' + head;
    if (!seen.has(key)) { seen.set(key, r.id); continue; }
    try {
      db.prepare(`UPDATE memory SET status = 'archived', invalid_kind = 'merged-duplicate' WHERE id = ?`).run(r.id);
      merged++;
    } catch {}
  }
  return { merged, scanned: rows.length };
}

export function fadeOld(db, { now = Date.now() } = {}) {
  const cutoff = now - LIMITS.fadeDays * 86400000;
  const rows = db.prepare(`SELECT id, kind, importance, created_at, recall_count FROM memory
    WHERE status = 'active' AND created_at < ? AND recall_count = 0
      AND kind NOT IN ('core', 'knowledge')
      AND COALESCE(importance, 2) <= 3
    LIMIT ${LIMITS.maxFadePerRun}`).all(cutoff);
  let faded = 0;
  for (const r of rows) {
    const half = Number(_HL?.[r.kind] ?? 30);
    const st = strengthOf(r.importance, r.created_at, r.recall_count, half, now);
    if (st >= LIMITS.fadeStrength) continue;
    try {
      db.prepare(`UPDATE memory SET status = 'faded' WHERE id = ?`).run(r.id);
      faded++;
    } catch {}
  }
  return { faded, scanned: rows.length };
}

export function weeklySweep(db, { now = Date.now(), log = null } = {}) {
  const dup = sweepDuplicates(db, { now });
  const fade = fadeOld(db, { now });
  const cap = capByKind(db, { now });
  if (log) log({ mode: 'memsweep', ...dup, ...fade, ...cap });
  return { ...dup, ...fade, ...cap };
}

// 2026-11-30：她的库才 17 天，「60 天前」根本没东西可沉（faded 一直 0）。
// 所以再加一道按量封顶：每类留多少条，超了就把「没人翻过、又不重要、又老」的先沉下去。
const CAP = { event: 1200, fact: 900, feeling: 300, weekly: 220, episode: 320, reflection: 200 };
export function capByKind(db, { now = Date.now() } = {}) {
  let archived = 0;
  for (const [kind, cap] of Object.entries(CAP)) {
    try {
      const n = Number(db.prepare(`SELECT COUNT(*) c FROM memory WHERE status='active' AND kind=?`).get(kind)?.c || 0);
      if (n <= cap) continue;
      const over = n - cap;
      const rows = db.prepare(`SELECT id FROM memory WHERE status='active' AND kind=?
        AND recall_count = 0 AND COALESCE(importance,2) <= 2
        ORDER BY created_at ASC LIMIT ?`).all(kind, over);
      for (const r of rows) {
        try { db.prepare(`UPDATE memory SET status='archived', invalid_kind='over-cap' WHERE id=?`).run(r.id); archived++; } catch {}
      }
    } catch {}
  }
  return { capped: archived };
}

export const LIMIT_TABLE = LIMITS;

