// 她对自己的账（2026-12-03）
//
// 主人说：现在只有「他对我」的分量，没有「我对我」的评价。被夸被否之后，她该攒出一本
// 属于自己的底气线——管语气、管愿不愿意让，但**不改事实**。
//
// 记法：每次有据可依的事（做成一件、做砸一件、被人夸/贬、自己顶回一次定性），
// 记一条带方向的账；底气 = 0.5 + 近 45 天加权和（越旧越轻），夹在 0.05~0.95。
// 它只决定「说话有多硬、让不让」，不参与事实判断。

import { openDb as openMemory, releaseDb } from './memory.mjs';

const HALF_LIFE_MS = 45 * 24 * 3600_000;

const WEIGHT = {
  made: 0.05, // 做成一件事
  finished: 0.04, // 把答应的事做完
  praised: 0.03, // 被夸
  stood: 0.04, // 没接别人的定性，自己顶回去
  doubted: -0.03, // 被贬低、被说不行
  failed: -0.025, // 做砸
  gaveup: -0.02, // 答应了又没做
  shamed: -0.05, // 自己认了不该认的错
};

function ensure(w) {
  w.exec(`CREATE TABLE IF NOT EXISTS self_regard (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    text TEXT,
    delta REAL NOT NULL
  )`);
  w.exec('CREATE INDEX IF NOT EXISTS self_regard_at ON self_regard(at)');
}

/** 记一条「我对我」的账。db 需要是可写连接。 */
export function noteSelf(db, { kind, text = '', now = Date.now() } = {}) {
  const delta = WEIGHT[kind];
  if (delta === undefined) return { ok: false, why: '没有这种账：' + kind };
  try {
    ensure(db);
    db.prepare('INSERT INTO self_regard (at, kind, text, delta) VALUES (?,?,?,?)').run(Number(now), String(kind), String(text).slice(0, 200), delta);
    return { ok: true, delta };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e).slice(0, 80) };
  }
}

/** 当前底气 0~1（读连接或写连接都行） */
export function regardScore(db, now = Date.now()) {
  try {
    ensure(db);
    const rows = db.prepare('SELECT at, delta, kind FROM self_regard WHERE at >= ?').all(now - 180 * 24 * 3600_000);
    let sum = 0;
    for (const r of rows) {
      const age = Math.max(0, now - Number(r.at));
      sum += Number(r.delta) * Math.pow(0.5, age / HALF_LIFE_MS);
    }
    return Math.max(0.05, Math.min(0.95, 0.5 + sum));
  } catch {
    return 0.5;
  }
}

function label(v) {
  if (v >= 0.72) return '心里有底';
  if (v >= 0.58) return '还行';
  if (v >= 0.45) return '有点虚';
  if (v >= 0.32) return '挺不自信';
  return '觉得自己不行';
}

/** 提示词里那一行（自己没有判断力时不要硬编） */
export function selfRegardLines(now = Date.now()) {
  let db = null;
  try {
    db = openMemory({ write: false });
    const v = regardScore(db, now);
    const recent = db.prepare('SELECT kind, text FROM self_regard ORDER BY at DESC LIMIT 3').all();
    const bits = recent.map((r) => (r.kind === 'stood' ? '我顶回过一次别人的定性' : String(r.text || '').slice(0, 24))).filter(Boolean);
    const line = `[我心里怎么看我] 底气 ${Math.round(v * 100)}%（${label(v)}）` + (bits.length ? `——最近：${bits.join('；')}` : '') + '。这是我自己攒的，不是他给的；它决定我说话硬不硬、让不让，不决定事情对不对。';
    return line;
  } catch {
    return '';
  } finally {
    try { releaseDb(db); } catch {}
  }
}

export const SELF_REGARD_WEIGHT = WEIGHT;
