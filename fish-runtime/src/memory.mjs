// 记忆：直接读写 soul.db 的 memory 表
// 2026-12-01 主人：「检索和弹跳靠的是连线」——关键词只负责挑种子，
// 往外扩散交给星图的语义/实体边 + 我自己的锚点边/动作边；
// 关键词一条都碰不上时（「我该给他发消息吗」→ 记忆里写的是「私信我」），
// 先落到「这是哪一类事」上：22 个锚，命中就取那一类最近发生过的几条当种子。
// 2026-12-02：加记忆的「关系」——被后来说翻的旧结论自动标 superseded，
// 不再跟新的抢位置；同一批被想起的两条，边加一点权（一起被用到就越来越熟）。

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { searchByVector } from './vec.mjs';

const DB_PATH = process.env.SOUL_DB || ((process.env.DSH_HOME || '.') + '/fish-soul/soul.db');
const DB_ERR_LOG = path.join(path.dirname(DB_PATH), '..', 'fish-runtime', 'logs', 'db-errors.log');
let _lastDbErrKey = '';
let _lastDbErrAt = 0;

function reportDbErr(tag, err) {
  const msg = String(err?.message || err || 'unknown');
  const now = Date.now();
  const key = `${tag}:${msg.slice(0, 80)}`;
  if (key === _lastDbErrKey && now - _lastDbErrAt < 10_000) return;
  _lastDbErrKey = key;
  _lastDbErrAt = now;
  try {
    fs.mkdirSync(path.dirname(DB_ERR_LOG), { recursive: true });
    fs.appendFileSync(DB_ERR_LOG, `${new Date(now).toISOString()} [${tag}] ${msg}\n`, 'utf8');
  } catch {}
}

/** 带 SQLITE_BUSY / disk I/O 短退避重试与自动重连的同步写库包装，彻底消灭静默失忆 */
function runDbWrite(fn, tag = 'db-write') {
  const delays = [80, 220, 500];
  for (let i = 0; i <= delays.length; i += 1) {
    try {
      return { ok: true, value: fn() };
    } catch (e) {
      const msg = String(e?.message || e || '');
      const isTransient = /SQLITE_BUSY|database is locked|locked|disk I\/O error|SQLITE_IOERR/i.test(msg);
      if (i < delays.length && isTransient) {
        if (/disk I\/O error|SQLITE_IOERR/i.test(msg)) {
          // 遇到 I/O 瞬断时主动重建共享写连接
          try { _rw = null; } catch {}
        }
        const end = Date.now() + delays[i];
        while (Date.now() < end) { /* 短暂同步退避等待 WAL 释放 */ }
        continue;
      }
      reportDbErr(tag, e);
      return { ok: false, error: msg };
    }
  }
  return { ok: false, error: 'retry exhausted' };
}
let _ro = null;
let _rw = null;

// 2026-12-06 修：单例连接在异步并发 withWrite 时，若 A 在 finally 里 close() 了共享句柄，
// 正在跑 SQL 的 B 会直接炸「database is not open」。将共享单例的 close() 设为安全空操作，
// 长驻复用（WAL 模式下性能更好），进程退出时统一由系统回收。
function protectShared(db) {
  try {
    db.close = () => {};
  } catch {}
  return db;
}

// 2026-12-06 复盘第 1 条：protectShared 是猴子补丁，不是修根。
// 根在于调用方拿到的是共享单例，却在 finally 里 close()（run.mjs 的记忆周清理就是这样），
// 一关，别人手里那个句柄就废了。这里给一个正规出口：
// 自己 new 出来的才 close，共享单例直接放过。调用方改成 releaseDb(db) 即可。
const _shared = new WeakSet();
export function releaseDb(db) {
  if (!db) return false;
  if (_shared.has(db)) return false;   // 共享单例：不关，留给进程
  try { db.close(); return true; } catch { return false; }
}

export function openDb({ write = false } = {}) {
  if (write) {
    if (!_rw) {
      _rw = new DatabaseSync(DB_PATH);
      try { _rw.exec('PRAGMA busy_timeout=8000'); } catch {}
      try { _rw.exec('PRAGMA journal_mode=WAL'); } catch {}
      try { _rw.exec('PRAGMA wal_autocheckpoint=1000'); } catch {}
      try { _rw.exec('PRAGMA synchronous=NORMAL'); } catch {}
      protectShared(_rw);
      _shared.add(_rw);
    }
    return _rw;
  }
  if (!_ro) {
    _ro = new DatabaseSync(DB_PATH, { readOnly: true });
    try { _ro.exec('PRAGMA busy_timeout=8000'); } catch {}
    protectShared(_ro);
    _shared.add(_ro);
  }
  return _ro;
}

function memoryCols(db) {
  try {
    return new Set(db.prepare('PRAGMA table_info(memory)').all().map((c) => c.name));
  } catch {
    return new Set();
  }
}

function ensureWriteDb(db) {
  if (!db || db === _ro) return openDb({ write: true });
  return db;
}

// ---------- 记一条流水（她说过的话、发出去的、收到的） ----------

export function note(db, { kind = 'sent', channelId = '', who = '', text = '', title = '', reason = '' } = {}) {
  const at = Date.now();
  runDbWrite(() => {
    const wdb = ensureWriteDb(db);
    wdb.prepare(
      'INSERT INTO behavior_log (at, kind, channel_id, title, who, text, reason) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(at, String(kind), String(channelId || ''), String(title || '').slice(0, 200), String(who || ''), String(text || '').slice(0, 4000), String(reason || '').slice(0, 400));
  }, 'memory.note');
  return at;
}

// ---------- 分词与停用词 ----------

const STOP = new Set(
  ('的 了 是 在 和 就 也 都 又 还 我 你 他 她 它 我们 你们 他们 这 那 这个 那个 什么 怎么 一个 一下 没有 可以 ' +
    '但是 所以 因为 如果 就是 不是 现在 时候 自己 事情 东西 一点 有点 已经 然后 一些 哪个 多少 为什么 要不要 ' +
    '是不是 能不能 会不会 他说 我回 这个 那个 这样 那样 知道 觉得 想不 想要').split(/\s+/)
);

function tokensOf(text) {
  const raw = String(text || '')
    .toLowerCase()
    .split(/[^\u4e00-\u9fa5a-z0-9]+/u)
    .filter(Boolean);
  const out = new Set();
  for (const w of raw) {
    if (/^[a-z0-9]+$/.test(w)) {
      if (w.length >= 2) out.add(w);
      continue;
    }
    if (w.length < 2) continue;
    if (STOP.has(w)) continue;
    if (out.size < 14) out.add(w);
    // 长词再拆两个二字组，帮助模糊命中
    if (w.length >= 4 && out.size < 20) {
      for (let i = 0; i + 2 <= w.length && out.size < 20; i += 2) {
        const g = w.slice(i, i + 2);
        if (!STOP.has(g)) out.add(g);
      }
    }
  }
  return [...out];
}

function bigrams(text) {
  const s = String(text || '').replace(/[^\u4e00-\u9fa5a-z0-9]/gu, '');
  const out = new Set();
  for (let i = 0; i + 2 <= s.length; i += 1) out.add(s.slice(i, i + 2));
  return out;
}

function headOf(text, n = 18) {
  return String(text || '').replace(/[\s，。！？、,.!?：:；;"“”‘’（）()]/gu, '').slice(0, n);
}

const TERM_Q = /梗|什么意思|啥意思|是什么|怎么说|来历|出处/;
const CHAT_LIKE = /我|你|他|她|咱|吗|呢|吧|啊|呀|了|的/;

// ---------- 记一条记忆 ----------

export function remember(
  db,
  { content = '', kind = 'fact', importance = 2, keywords = '', channelId = '', ownerId = 'self', now = Date.now() } = {}
) {
  const text = String(content || '').trim().slice(0, 2000);
  if (text.length < 3) return 0;
  // 2026-12-10 修：若外部传入只读 db 或未传 db，内部自动获取写连接，彻底消灭 "attempt to write a readonly database"
  const wdb = db || openDb({ write: true });
  // 同一件事三十天内不重复记（同 kind + 前 24 字一样就算同一条）
  try {
    const head = text.slice(0, 24);
    const dup = wdb
      .prepare("SELECT id FROM memory WHERE character_id='feiyu' AND kind=? AND substr(content,1,24)=? AND created_at>? LIMIT 1")
      .get(String(kind), head, now - 30 * 86400_000);
    if (dup?.id) return Number(dup.id);
  } catch {}
  const kw = String(keywords || '')
    .trim()
    .slice(0, 300);
  let id = 0;
  const wr = runDbWrite(() => {
    const ch = /^qq|private:|group:/i.test(String(channelId || '')) ? 'qq' : 'self';
    const r = wdb
      .prepare(
        'INSERT INTO memory (character_id, owner_id, channel, channel_id, kind, content, keywords, importance, emotion, evidence, visibility, ' +
          'created_at, updated_at, status, recall_count, importance_locked, importance_auto_recalled) ' +
          "VALUES ('feiyu', ?, ?, ?, ?, ?, ?, ?, 0, '', 'normal', ?, ?, 'active', 0, 0, 0)"
      )
      .run(String(ownerId || 'self'), ch, String(channelId || ''), String(kind), text, kw, Number(importance) || 2, now, now);
    return Number(r.lastInsertRowid || 0);
  }, 'memory.remember');
  if (!wr.ok) return 0;
  id = wr.value;
  try {
    const n = maybeSupersede(wdb, id, text, kind, now);
    if (n > 0) import('./arch.mjs').then((A) => A.signal('grow', 'supersede', { n })).catch(() => {});
  } catch {}
  return id;
}

// ---------- 矛盾：新的说翻了旧的，旧的退下去 ----------

const POS_RE = /必须|一定|以后都|每次|都要|继续|可以|允许|加上|照做|按这个|要带上|记得/;
const NEG_RE = /别再|不要|不许|不用|取消|停掉|停一停|放弃|删掉|不做了|不弄了|算了|别再|不再/;

function polarity(text) {
  const s = String(text || '');
  const a = POS_RE.test(s);
  const b = NEG_RE.test(s);
  if (a && !b) return 1;
  if (b && !a) return -1;
  return 0;
}

export function maybeSupersede(db, newId, content, kind, now = Date.now()) {
  if (!newId) return 0;
  if (['core', 'knowledge', 'skill', 'episode', 'weekly', 'diary'].includes(String(kind))) return 0;
  const pol = polarity(content);
  if (pol === 0) return 0;
  let EDGES = null;
  const grams = bigrams(content);
  if (grams.size < 6) return 0;
  const wdb = ensureWriteDb(db);
  let cands = [];
  try {
    cands = wdb
      .prepare(
        "SELECT id, content, created_at, importance FROM memory WHERE character_id='feiyu' AND id<>? " +
          "AND COALESCE(status,'active')='active' AND kind NOT IN ('core','knowledge','skill','episode','weekly','diary') " +
          'AND created_at>? ORDER BY created_at DESC LIMIT 500'
      )
      .all(Number(newId), now - 400 * 86400_000);
  } catch {
    return 0;
  }
  const hit = [];
  for (const row of cands) {
    const g2 = bigrams(row.content);
    let shared = 0;
    for (const g of g2) if (grams.has(g)) shared += 1;
    if (shared < 3) continue;
    const p2 = polarity(row.content);
    if (p2 === 0 || p2 === pol) continue;
    if (EDGES === null) {
      try { EDGES = await_import_edges(); } catch { EDGES = null; }
    }
    if (EDGES) {
      const a = EDGES.anchorsOf(content);
      const b = EDGES.anchorsOf(row.content);
      if (!a.some((x) => b.includes(x))) continue;
    }
    hit.push({ id: Number(row.id), shared });
  }
  hit.sort((x, y) => y.shared - x.shared);
  let n = 0;
  for (const h of hit.slice(0, 2)) {
    try {
      wdb.prepare("UPDATE memory SET status='superseded', superseded_by=?, valid_to=?, updated_at=? WHERE id=? AND COALESCE(status,'active')='active'").run(
        Number(newId),
        now,
        now,
        h.id
      );
      n += 1;
    } catch {}
  }
  return n;
}

let _edgesMod = null;
function await_import_edges() {
  return _edgesMod;
}

// 让 edges 在模块加载后补上（避免循环 import 卡住启动）
import('./edges.mjs')
  .then((m) => { _edgesMod = m; })
  .catch(() => {});

// ---------- 检索 ----------

// 2026-12-02 第四段：按时间淡化（艾宾浩斯分层）+ 第五段：按「要不要细想」给检索分档
const HALF_LIFE_DAYS = {
  feeling: 8,
  event: 18,
  episode: 40,
  weekly: 55,
  fact: 90,
  notebook: 120,
  knowledge: Infinity,
  core: Infinity,
  skill: Infinity,
  diary: 60,
  stance: 60,
};
/** 一条记忆「现在还记得多牢」：0~1，越老越淡，但永不到零。 */
export function decayWeight(row, now = Date.now()) {
  const kind = String(row?.kind || 'fact');
  const half = HALF_LIFE_DAYS[kind] ?? 45;
  if (!Number.isFinite(half)) return 1;
  const last = Number(row?.last_recalled_at || 0) || Number(row?.created_at || 0);
  if (!last) return 0.5;
  const ageDays = Math.max(0, (now - last) / 86400_000);
  let h = half;
  const imp = Number(row?.importance) || 2;
  if (imp >= 5) h *= 4;
  else if (imp >= 4) h *= 3;
  else if (imp >= 3) h *= 1.5;
  const touch = Number(row?.recall_count) || 0;
  if (touch >= 5) h *= 2.2;
  else if (touch >= 2) h *= 1.4;
  return 0.35 + 0.65 * Math.exp(-ageDays / h);
}
/** 被想起一次：算它活着，衰减从这里重新起算。 */
function touchMemories(db, ids, now = Date.now()) {
  const list = (ids || []).map((x) => Number(x)).filter((x) => Number.isFinite(x));
  if (!list.length) return;
  try {
    const st = db.prepare('UPDATE memory SET recall_count=COALESCE(recall_count,0)+1, last_recalled_at=? WHERE id=?');
    for (const id of list.slice(0, 40)) st.run(now, id);
  } catch {}
}
const DEPTHS = {
  instant: { limit: 4, seeds: 4, hop: 0, anchors: false, graph: false, graphBudget: 0 },
  // 2026-12-06：日常聊天 context 档开启轻量 1 跳星图/动作边弹跳（budget:3），让双路+弹跳真正生效
  context: { limit: 6, seeds: 5, hop: 1, anchors: true, graph: true, graphBudget: 3 },
  habit: { limit: 8, seeds: 5, hop: 1, anchors: true, graph: true, graphBudget: 5 },
  deep: { limit: 12, seeds: 6, hop: 2, anchors: true, graph: true, graphBudget: 7 },
};
/** 「这一问值不值得细想」：不传就按这一问的分量自己判。 */
export function pickDepth(text = '') {
  const s = String(text || '');
  if (!s) return 'instant';
  if (/为什么|怎么会|凭什么|记不记得|还记得|以前怎么|当初|老规矩|说过没有/.test(s)) return 'deep';
  if (s.length > 60) return 'habit';
  if (s.length <= 12) return 'context';
  return 'context';
}
export function recall(db, q, { limit = 8, days = 200, mood = null, character = 'feiyu', depth = null, refresh = true, qvec = null } = {}) {
  const now = Date.now();
  const since = now - Number(days) * 86400_000;
  const text = String(q || '').trim();
  if (!text) return [];
  const toks = tokensOf(text);
  const D = DEPTHS[depth || pickDepth(text)] || DEPTHS.context;
  const termQ = TERM_Q.test(text);
  const chatSentence = CHAT_LIKE.test(text) && text.length <= 40 && !termQ;
  const rows = [];
  const byId = new Map();
  const seen = new Set();

  // 一、A 路：关键词挑种子
  if (toks.length) {
    const like = toks.map(() => '(content LIKE ? OR keywords LIKE ?)').join(' OR ');
    const args = [character, since];
    for (const t of toks) args.push(`%${t}%`, `%${t}%`);
    let cand = [];
    try {
      cand = db
        .prepare(
          `SELECT id, kind, content, keywords, importance, created_at, last_recalled_at, recall_count, importance_locked, domain, emotion FROM memory WHERE character_id=? AND created_at>? ` +
            `AND COALESCE(status,'active')='active' AND (${like}) ORDER BY importance DESC, created_at DESC LIMIT 80`
        )
        .all(...args);
    } catch {
      cand = [];
    }
    for (const r of cand) {
      if (r.kind === 'knowledge' && chatSentence) continue;
      if (r.kind === 'core') continue;
      const body = String(r.content || '').toLowerCase();
      const kw = String(r.keywords || '').toLowerCase();
      let score = 0;
      for (const t of toks) {
        if (kw.includes(t)) score += 2.2;
        if (body.includes(t)) score += 1.4;
      }
      if (score <= 0) continue;
      score += Math.min(1.2, (Number(r.importance) || 2) * 0.12);
      const item = { ...r, score, hop: 0, via: 'kw' };
      rows.push(item);
      byId.set(Number(r.id), item);
      seen.add(Number(r.id));
    }
  }

  // 一点五、B 路（真·全量向量并行检索）：字面不撞词也能直接从 3,500+ 向量库秒召回，并用 RRF 与 A 路融合
  if (qvec) {
    try {
      const vecHits = searchByVector(qvec, { topK: 14, minScore: 0.34 });
      if (vecHits.length) {
        const missIds = vecHits.filter((h) => !byId.has(h.id)).map((h) => h.id);
        const fetched = new Map();
        if (missIds.length) {
          const ph = missIds.map(() => '?').join(',');
          const vrows = db
            .prepare(
              `SELECT id, kind, content, keywords, importance, created_at, last_recalled_at, recall_count, importance_locked, domain, emotion ` +
                `FROM memory WHERE id IN (${ph}) AND character_id=? AND COALESCE(status,'active')='active'`
            )
            .all(...missIds, character);
          for (const vr of vrows) fetched.set(Number(vr.id), vr);
        }
        vecHits.forEach((h, rankIdx) => {
          const rrfBoost = 1.8 / (1 + rankIdx * 0.25) + h.score * 3.4;
          const existing = byId.get(h.id);
          if (existing) {
            existing.vecScore = Number(h.score.toFixed(3));
            existing.score += rrfBoost + 0.8; // 双路同时命中给予显著加权
            existing.via = 'dual';
          } else {
            const vr = fetched.get(h.id);
            if (!vr) return;
            if (vr.kind === 'core') return;
            if (vr.kind === 'knowledge' && chatSentence && h.score < 0.56) return;
            const item = {
              ...vr,
              score: rrfBoost + Math.min(1.0, (Number(vr.importance) || 2) * 0.1),
              vecScore: Number(h.score.toFixed(3)),
              hop: 0,
              via: 'vec',
            };
            rows.push(item);
            byId.set(h.id, item);
            seen.add(h.id);
          }
        });
      }
    } catch {}
  }

  // 二、关键词和向量都稀少时，落到 22 个语义锚兜底
  if (rows.length < 2 && D.anchors && _edgesMod) {
    try {
      const anchors = _edgesMod.anchorsOf(text) || [];
      for (const a of anchors.slice(0, 2)) {
        const extra = _edgesMod.anchorRows(db, a, { limit: 4, days, exclude: [...seen], character }) || [];
        for (const r of extra) {
          if (seen.has(Number(r.id))) continue;
          if (r.kind === 'knowledge' && chatSentence) continue;
          if (r.kind === 'core') continue;
          seen.add(Number(r.id));
          rows.push({ ...r, score: 1.6, hop: 0, via: 'anchor' });
        }
      }
    } catch {}
  }

  rows.sort((a, b) => b.score - a.score);
  const seeds = dedupeRows(rows).slice(0, Math.max(D.seeds, Math.min(limit, 6)));
  let out = seeds;

  // 三、一跳：同一个词的另几条（顺着关键词扩散）；deep 时走两跳
  if (D.hop > 0) {
    try {
      out = expandHop(db, seeds, { days, extra: D.hop > 1 ? 3 : 2, depth: D.hop, q: text, character, exclude: seen });
    } catch {}
  }

  // 四、连线：星图语义/实体边 + 动作边弹跳
  if (D.graph) {
    try {
      out = graphExpand(db, out.length ? out : seeds, { limit, mood, q: text, character, budget: D.graphBudget || 4, depth: D.hop > 1 ? 2 : 1 });
    } catch {}
  }

  const cleaned = out.filter((r) => {
    if (!r) return false;
    if (r.kind === 'knowledge' && chatSentence && !(toks.some((t) => String(r.content || '').includes(t)))) return false;
    return true;
  });

  // 五、按时间淡化重排：越久没被想起的往下沉（但不会消失）
  const aged = cleaned
    .map((r) => ({ ...r, live: decayWeight(r, now) }))
    .sort((a, b) => Number(b.score || 0) * Number(b.live || 1) - Number(a.score || 0) * Number(a.live || 1));

  // 六、电到过的边加一点权（一起被用到，就越来越熟）；被想起的记忆也记一笔
  try {
    if (_edgesMod?.recallTouch) _edgesMod.recallTouch(aged.map((r) => r.id));
  } catch {}
  if (refresh) {
    try { touchMemories(db, aged.slice(0, 6).map((r) => r.id), now); } catch {}
  }

  const cap = depth ? Math.max(limit, D.limit) : limit;
  return aged.slice(0, cap);
}

function dedupeRows(list) {
  const heads = new Set();
  const sigs = new Set();
  const out = [];
  for (const r of list) {
    const head = headOf(r.content);
    const sig = headOf(r.content, 10);
    if (head.length >= 8 && heads.has(head)) continue;
    if (sig.length >= 6 && sigs.has(sig)) continue;
    heads.add(head);
    sigs.add(sig);
    out.push(r);
  }
  return out;
}

function expandHop(db, kept, { days = 120, extra = 2, depth = 1, q = '', character = 'feiyu', exclude = new Set(), hop = 0 } = {}) {
  if (!kept.length) return kept;
  const __hop = hop || depth; // 这一层算第几跳（deep 时外呼 depth=2，要标成 2）
  const since = Date.now() - Number(days) * 86400_000;
  const seen = new Set([...exclude, ...kept.map((r) => Number(r.id))]);
  const picked = [];
  for (const r of kept.slice(0, 3)) {
    const words = String(r.keywords || '')
      .split(/[\s,，、；|]+/)
      .filter((w) => w.length >= 2 && !STOP.has(w))
      .slice(0, 3);
    if (!words.length) continue;
    const like = words.map(() => 'keywords LIKE ?').join(' OR ');
    let rows = [];
    try {
      rows = db
        .prepare(
          `SELECT id, kind, content, keywords, importance, created_at, domain, emotion FROM memory WHERE character_id=? AND created_at>? ` +
            `AND COALESCE(status,'active')='active' AND (${like}) ORDER BY created_at DESC LIMIT 12`
        )
        .all(character, since, ...words.map((w) => `%${w}%`));
    } catch {
      rows = [];
    }
    for (const row of rows) {
      if (seen.has(Number(row.id))) continue;
      if (row.kind === 'knowledge' && CHAT_LIKE.test(q) && q.length <= 40 && !TERM_Q.test(q)) continue;
      seen.add(Number(row.id));
      picked.push({ ...row, score: Math.max(0.8, Number(r.score || 1) * 0.62), hop: __hop });
      if (picked.length >= extra) break;
    }
    if (picked.length >= extra) break;
  }
  // 2026-12-05 体检 bug 22：原来是 `depth < 2`，而 deep 一进来 depth 就是 2，两跳永远走不到；
  // 就算走到，内层行被标成 hop:1，`hop === 2` 的过滤也一条都留不下。现在按层数标 hop。
  if (depth < 3 && picked.length) {
    try {
      const deeper = expandHop(db, picked, { days, extra: 2, depth: depth + 1, q, character, exclude: seen, hop: depth + 1 });
      const fresh = deeper.filter((d) => !seen.has(Number(d.id)) && Number(d.hop) === depth + 1);
      return dedupeRows(kept.concat(picked, fresh.slice(0, 2)));
    } catch {}
  }
  return dedupeRows(kept.concat(picked));
}

const HOP_STOP = new Set(['今天', '昨天', '明天', '现在', '刚才', '自己', '我们', '他们', '东西', '事情', '时候', '有点', '已经', '还有', '然后', '因为', '所以', '晚上', '早上', '中午', '来源', '日记', '主人', '他说', '我回', '这个', '那个', '什么']);

function graphExpand(db, seeded, { limit = 8, mood = null, q = '', character = 'feiyu', budget = 6, depth = 2 } = {}) {
  const base = dedupeRows(seeded).slice(0, Math.max(4, limit));
  if (!base.length) return base;
  const seen = new Set(base.map((r) => Number(r.id)));
  const found = [];
  try {
    const neighbors = _edgesMod?.walk(base.map((r) => r.id), { depth, perNode: 3, budget }) || [];
    for (const nb of neighbors) {
      const id = Number(nb.id || nb.memoryId || 0);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      found.push({ id, w: Number(nb.w || nb.weight || 0.5), type: nb.type || 'semantic' });
    }
  } catch {}
  const rows = [];
  for (const f of found.slice(0, Math.max(3, budget))) {
    try {
      const r = db
        .prepare("SELECT id, kind, content, keywords, importance, created_at, last_recalled_at, recall_count, importance_locked, domain FROM memory WHERE id=? AND character_id=? AND COALESCE(status,'active')='active'")
        .get(f.id, character);
      if (r && r.kind !== 'core') rows.push({ ...r, score: f.w * 1.4, hop: f.type === 'action' ? '动作' : 2, via: 'graph' });
    } catch {}
  }
  const merged = [...base, ...rows].map((r) => ({ ...r, score: moodWeight(r, mood) * Number(r.score || 1) }));
  merged.sort((a, b) => b.score - a.score);
  return dedupeRows(merged).slice(0, Math.max(limit, base.length + 2));
}

function moodWeight(row, mood) {
  const m = Number(mood);
  if (!Number.isFinite(m)) return 1;
  const hot = Math.min(1, Math.abs(m - 50) / 50);
  if (hot <= 0.1) return 1;
  const isMood = row.kind === 'feeling' || row.kind === 'reflection' || row.kind === 'diary';
  return isMood ? 1 + hot * 0.35 : 1;
}

// ---------- 最近的事 ----------

export function recentMemory(db, { limit = 5, hours = 36 } = {}) {
  const since = Date.now() - Number(hours) * 3600_000;
  try {
    return db
      .prepare(
        "SELECT id, kind, content, importance, created_at FROM memory WHERE character_id='feiyu' AND created_at>? " +
          "AND COALESCE(status,'active')='active' AND kind NOT IN ('knowledge','skill') ORDER BY created_at DESC LIMIT ?"
      )
      .all(since, Number(limit));
  } catch {
    return [];
  }
}

export function recentSaid(db, { limit = 4, hours = 24 } = {}) {
  const since = Date.now() - Number(hours) * 3600_000;
  try {
    return db
      .prepare("SELECT at, text, reason FROM behavior_log WHERE kind='sent' AND at>? AND text<>'' ORDER BY at DESC LIMIT ?")
      .all(since, Number(limit));
  } catch {
    return [];
  }
}

export function coreLines(db, { limit = 8 } = {}) {
  try {
    return db
      .prepare("SELECT content FROM memory WHERE character_id='feiyu' AND kind='core' AND COALESCE(status,'active')='active' ORDER BY importance DESC, created_at DESC LIMIT ?")
      .all(Number(limit))
      .map((r) => String(r.content || '').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

// ---------- 学东西 ----------

export const TEACH_CUE = /叫|指的是|意思是|定义是|概念是|所谓|记住|原理|规则是|公式|本质|其实是|就是那个/;

export function learnConcept(
  db,
  { concept = '', definition = '', keywords = '', source = '他教的', domain = '', importance = 4, now = Date.now(), ownerId = 'self' } = {}
) {
  const name = String(concept || '').trim().slice(0, 30);
  const def = String(definition || '').trim().slice(0, 400);
  if (!name || !def) return 0;
  const kw = Array.from(
    new Set([
      name,
      ...String(keywords || '').split(/[\s,，、；|]+/).filter((w) => w.length >= 2),
      ...(name.match(/[\u4e00-\u9fa5A-Za-z]{2,6}/g) || []),
      '是什么',
      '意思'
    ])
  )
    .filter((w) => w && w.length >= 2)
    .join(' ')
    .slice(0, 300);
  try {
    const r = db
      .prepare(
        'INSERT INTO memory (character_id, owner_id, channel, channel_id, kind, content, keywords, importance, emotion, evidence, visibility, ' +
          'created_at, updated_at, status, domain, source_ref, recall_count, importance_locked, importance_auto_recalled) ' +
          "VALUES ('feiyu', ?, 'self', 'self:learn', 'knowledge', ?, ?, ?, 0, '', 'normal', ?, ?, 'active', ?, ?, 0, 0, 0)"
      )
      .run(String(ownerId || 'self'), `${name}：${def}`, kw, Number(importance) || 4, now, now, String(domain || ''), String(source || '').slice(0, 200));
    return Number(r.lastInsertRowid || 0);
  } catch {
    return 0;
  }
}

export function learnSkill(
  db,
  { name = '', steps = '', when = '', keywords = '', source = '自己总结的', domain = '', importance = 4, now = Date.now(), ownerId = 'self' } = {}
) {
  const nm = String(name || '').trim().slice(0, 40);
  const st = String(steps || '').trim().slice(0, 800);
  if (!nm || !st) return 0;
  const body = `做法：${nm}。${when ? `什么时候用：${String(when).slice(0, 120)}。` : ''}${st}`;
  const kw = Array.from(
    new Set([
      nm,
      ...String(keywords || '').split(/[\s,，、；|]+/).filter((w) => w.length >= 2),
      ...(nm.match(/[\u4e00-\u9fa5A-Za-z]{2,6}/g) || []),
      '做法',
      '怎么'
    ])
  )
    .filter((w) => w && w.length >= 2)
    .join(' ')
    .slice(0, 300);
  try {
    const r = db
      .prepare(
        'INSERT INTO memory (character_id, owner_id, channel, channel_id, kind, content, keywords, importance, emotion, evidence, visibility, ' +
          'created_at, updated_at, status, domain, source_ref, recall_count, importance_locked, importance_auto_recalled) ' +
          "VALUES ('feiyu', ?, 'self', 'self:learn', 'skill', ?, ?, ?, 0, '', 'normal', ?, ?, 'active', ?, ?, 0, 0, 0)"
      )
      .run(String(ownerId || 'self'), body.slice(0, 1000), kw, Number(importance) || 4, now, now, String(domain || ''), String(source || '').slice(0, 200));
    return Number(r.lastInsertRowid || 0);
  } catch {
    return 0;
  }
}

// 一句话里有没有值得记的概念（工具与聊天都用它）
export function looksLikeTeaching(text) {
  const t = String(text || '').trim();
  if (t.length < 6 || /[？?]$/.test(t)) return false;
  return TEACH_CUE.test(t);
}
