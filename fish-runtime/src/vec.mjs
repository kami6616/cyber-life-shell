const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 语义找回与全量向量内存索引（2026-12-06 升级真双路）：
// 合并加载 soul.db 的 vec 表（Float32Array BLOB）+ state/vectors.json + 增量 state/vectors-delta.jsonl，
// 全部预归一化为 Float32Array：3,500+ 条 1024 维全量余弦点积扫描仅需 < 3ms，且新向量只追加 delta 不再整写 40MB JSON。
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const RT = __CYBER_RT;
const FILE = join(RT, 'state', 'vectors.json');
const DELTA_FILE = join(RT, 'state', 'vectors-delta.jsonl');
const SOUL_DB = process.env.SOUL_DB || (__CYBER_HOME + '/fish-soul/soul.db');
const CFG = (__CYBER_HOME + '/fish-soul-config.json');
const BATCH = 6; // 百炼一批最多 10 条，留点余量

let index = null; // { model, dim, map: Map<number, Float32Array>, ids: number[], vecs: Float32Array[] }

function cfg() {
  try {
    const c = JSON.parse(readFileSync(CFG, 'utf-8'));
    const e = c.embedding ?? {};
    return {
      baseURL: String(e.baseURL || 'https://maas.qianwenaiapi.com/compatible-mode/v1').replace(/\/+$/, ''),
      apiKey: String(e.apiKey || ''),
      model: String(e.model || 'text-embedding-v4'),
    };
  } catch {
    return { baseURL: '', apiKey: '', model: 'text-embedding-v4' };
  }
}

function normalizeF32(arr) {
  if (!arr || !arr.length) return null;
  const f = arr instanceof Float32Array ? new Float32Array(arr) : Float32Array.from(arr);
  let norm = 0;
  for (let i = 0; i < f.length; i++) norm += f[i] * f[i];
  if (norm <= 1e-12) return null;
  const inv = 1 / Math.sqrt(norm);
  for (let i = 0; i < f.length; i++) f[i] *= inv;
  return f;
}

function addToIndex(idx, id, vec) {
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) return false;
  const f = normalizeF32(vec);
  if (!f) return false;
  if (idx.dim && f.length !== idx.dim) return false;
  if (!idx.dim) idx.dim = f.length;
  if (!idx.map.has(numId)) {
    idx.ids.push(numId);
    idx.vecs.push(f);
  } else {
    const pos = idx.ids.indexOf(numId);
    if (pos >= 0) idx.vecs[pos] = f;
  }
  idx.map.set(numId, f);
  return true;
}

function load() {
  if (index) return index;
  const m = cfg();
  const idx = { model: m.model, dim: 0, map: new Map(), ids: [], vecs: [], sources: { db: 0, json: 0, delta: 0 } };

  // 1. 优先从 soul.db 的 vec 表读取 Float32Array BLOB（2,941+ 条，速度极快）
  try {
    if (existsSync(SOUL_DB)) {
      const db = new DatabaseSync(SOUL_DB, { readOnly: true });
      try {
        const rows = db.prepare('SELECT memory_id, dim, blob FROM vec WHERE model_id=?').all(m.model);
        for (const r of rows) {
          if (!r?.blob || !(r.blob instanceof Uint8Array)) continue;
          const byteLen = r.blob.byteLength;
          if (byteLen < 16 || byteLen % 4 !== 0) continue;
          const copy = new Uint8Array(byteLen);
          copy.set(r.blob);
          const f32 = new Float32Array(copy.buffer);
          if (addToIndex(idx, r.memory_id, f32)) idx.sources.db += 1;
        }
      } finally {
        try { db.close(); } catch {}
      }
    }
  } catch {}

  // 2. 合并历史 state/vectors.json（补齐 vec 表里没有的条目）
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf-8'));
      if (!j.model || j.model === m.model) {
        const items = j.items || {};
        for (const [k, v] of Object.entries(items)) {
          if (idx.map.has(Number(k))) continue;
          if (addToIndex(idx, k, v)) idx.sources.json += 1;
        }
      }
    }
  } catch {}

  // 3. 合并新增增量 state/vectors-delta.jsonl（新记忆增量落盘）
  try {
    if (existsSync(DELTA_FILE)) {
      const lines = readFileSync(DELTA_FILE, 'utf-8').split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const o = JSON.parse(line);
          if (o?.id && Array.isArray(o.v) && addToIndex(idx, o.id, o.v)) idx.sources.delta += 1;
        } catch {}
      }
    }
  } catch {}

  index = idx;
  return index;
}

export function saveVectors() {
  // 新向量已通过 appendDelta 增量落盘，不再整写 40MB vectors.json 阻塞主线程
  return true;
}

function appendDelta(id, vec) {
  try {
    mkdirSync(dirname(DELTA_FILE), { recursive: true });
    // 保留 5 位小数减小文件体积约 45%，精度无损
    const compact = Array.from(vec, (x) => Math.round(x * 1e5) / 1e5);
    appendFileSync(DELTA_FILE, JSON.stringify({ id: Number(id), v: compact }) + '\n', 'utf-8');
  } catch {}
}

async function embedBatch(texts) {
  const c = cfg();
  if (c.apiKey === '') return { ok: false, error: '没配 embedding key' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  timer.unref?.();
  try {
    const r = await fetch(c.baseURL + '/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.apiKey },
      body: JSON.stringify({ model: c.model, input: texts, encoding_format: 'float' }),
      signal: ctrl.signal,
    });
    const j = await r.json();
    if (!r.ok || !Array.isArray(j?.data)) {
      const v = j?.message ?? j?.error ?? ('HTTP ' + r.status);
      const why = typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return 'HTTP ' + r.status; } })();
      return { ok: false, error: String(why).slice(0, 120) };
    }
    return { ok: true, vectors: j.data.map((d) => d.embedding), model: c.model };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error).slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

function dotNormalized(a, b) {
  const len = a.length;
  if (!b || b.length !== len) return 0;
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

/** 全量向量检索（B 路）：单次扫全库返回 Top-K，纯 Float32 点积 < 3ms */
export function searchByVector(qvec, { topK = 12, minScore = 0.33, exclude = null } = {}) {
  const q = normalizeF32(qvec);
  if (!q) return [];
  const idx = load();
  if (!idx.ids.length || idx.dim !== q.length) return [];
  const skip = exclude instanceof Set ? exclude : null;
  const hits = [];
  const ids = idx.ids;
  const vecs = idx.vecs;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (skip && skip.has(id)) continue;
    const score = dotNormalized(q, vecs[i]);
    if (score >= minScore) hits.push({ id, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

/** 给一批记忆补上向量（只算缺的，增量追加落盘） */
export async function ensureVectors(rows, { maxNew = 18 } = {}) {
  const idx = load();
  const need = rows.filter((r) => r && r.id && !idx.map.has(Number(r.id))).slice(0, maxNew);
  if (need.length === 0) return { ok: true, added: 0 };
  let added = 0;
  for (let i = 0; i < need.length; i += BATCH) {
    const part = need.slice(i, i + BATCH);
    const texts = part.map((r) => String(r.content ?? '').slice(0, 500));
    const res = await embedBatch(texts);
    if (!res.ok) return { ok: false, error: res.error, added };
    part.forEach((r, k) => {
      if (addToIndex(idx, r.id, res.vectors[k])) {
        appendDelta(r.id, idx.map.get(Number(r.id)));
        added++;
      }
    });
  }
  return { ok: true, added };
}

/** 用语义把候选再排一遍；没向量就按原顺序 */
export async function rerankByVector(query, rows, { weight = 0.45, maxNew = 18 } = {}) {
  if (!query || rows.length <= 1) return rows;
  const res = await ensureVectors(rows, { maxNew });
  if (!res.ok) return rows;
  const qv = await embedBatch([String(query).slice(0, 200)]);
  if (!qv.ok) return rows;
  const q = normalizeF32(qv.vectors[0]);
  if (!q) return rows;
  const idx = load();
  const scored = rows.map((r) => {
    const v = idx.map.get(Number(r.id));
    const cos = v ? dotNormalized(q, v) : 0;
    const base = Number(r.score ?? 0);
    return { row: r, mixed: base * (1 - weight) + cos * weight, cos };
  });
  scored.sort((a, b) => b.mixed - a.mixed);
  return scored.map((s) => ({ ...s.row, vec: Math.round(s.cos * 100) / 100 }));
}

export function vectorStats() {
  const idx = load();
  return { model: idx.model, count: idx.map.size, dim: idx.dim, sources: idx.sources };
}

// ── 查询向量缓存（LRU 限制 200 条，防 queryvec.json 膨胀到 8MB+） ──
const QFILE = join(RT, 'state', 'queryvec.json');
let qcache = null;

function loadQ() {
  if (qcache) return qcache;
  try {
    if (existsSync(QFILE)) {
      const raw = JSON.parse(readFileSync(QFILE, 'utf-8'));
      // 启动时精简过老缓存只留最近 180 条
      const entries = Object.entries(raw || {}).sort((a, b) => Number(b[1]?.at || 0) - Number(a[1]?.at || 0)).slice(0, 180);
      qcache = Object.fromEntries(entries);
      return qcache;
    }
  } catch {}
  qcache = {};
  return qcache;
}

/** 这句话的向量（同一句复用；算不出来就返回 null，提示词照旧走） */
export async function queryVector(text) {
  const key = String(text ?? '').trim().slice(0, 120);
  if (key === '') return null;
  const q = loadQ();
  if (q[key] && Array.isArray(q[key].v)) return q[key].v;
  const r = await embedBatch([key]);
  if (!r.ok) return null;
  const compact = Array.from(r.vectors[0], (x) => Math.round(x * 1e5) / 1e5);
  q[key] = { v: compact, at: Date.now() };
  const keys = Object.keys(q);
  if (keys.length > 180) {
    const drop = keys.sort((a, b) => Number(q[a]?.at || 0) - Number(q[b]?.at || 0)).slice(0, keys.length - 180);
    for (const k of drop) delete q[k];
  }
  qcache = q;
  try { writeFileSync(QFILE, JSON.stringify(q), 'utf-8'); } catch {}
  return compact;
}

/** 这条记忆和这句话有多像（没算过向量就是 null） */
export function cachedCosine(id, qvec) {
  const q = normalizeF32(qvec);
  if (!q) return null;
  const idx = load();
  const item = idx.map.get(Number(id));
  return item ? dotNormalized(q, item) : null;
}

/** 一批文本的向量（语料挑砖用；失败返回 null，别把调用方拖死） */
export async function embedTexts(texts) {
  const r = await embedBatch(texts);
  return r.ok ? r.vectors : null;
}

/** 给一批记忆补向量（提示词阶段用，最多几条） */
export async function warmVectors(rows, maxNew = 8) {
  return ensureVectors(rows, { maxNew });
}
