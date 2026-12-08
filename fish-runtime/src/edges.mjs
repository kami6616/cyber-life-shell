const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-12-01 主人：「检索和弹跳靠的是连线，不是关键词」。
// 这个模块给她补上「边」：
//   ① 星图（memory-nebula）已经算好的边——72643 条，分 keyword / semantic / entity / mentions 四类，
//      存在 <CYBER_HOME>\memory-nebula\nebula.db 的 cache 表里，按节点缓存成 JSON。
//      节点 id 直接对得上 soul.db 的 memory.id，所以可以拿来当现成的联想网。
//   ② 星图没有的那一层：动作边（某个工具 ↔ 某条记忆/规矩）。比如「draw ↔ 生图必须给参考图」。
//      存在 state\edges.db，她自己也往里写（哪次用了哪条，用一回加一点权重）。
// 原则：keyword 边是词重叠，最不值钱，权重门槛最高；semantic / entity 才是真联想。
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const NEBULA_DB = (__CYBER_HOME + '/memory-nebula/nebula.db');
const OWN_DB = path.resolve(process.cwd(), 'state', 'edges.db');
const PREFIX = 'ev:sqlite:鱼魂记忆库:';

// 不同类型的边门槛不一样。
// 实测 2026-12-01：星图 cache 里每条节点只留了 1~3 条边，权重都在 0.3 上下，
// 所以门槛不能按「满权重」定；keyword 边（词重叠）仍然最不值钱，门槛最高。
const MIN_W = { semantic: 0.26, entity: 0.3, mentions: 0.3, keyword: 0.55, action: 0.4, rule: 0.4, anchor: 0.4 };

// 2026-12-01：她想到一件事，先要知道「这是哪一类事」。
// 这 22 个锚是当初建锚点边时用的同一套词表，现在反过来当「入口」用：
// 他一句「给我画只猫」落到「画图」这个锚上，再顺着锚点边把「生图必须给参考图」那类事带出来。
// （主人原话：想到生图 → 他说要上传参考图 → 上传参考图 → 执行。）
export const ANCHORS = [
  ['画图', /画图|生图|出图|画画|画一?[张只个幅]|给我画|画个|生成图|参考图|形象图/],
  ['形象', /形象|尾巴|呆毛|女仆|蓝发|鲸鱼/],
  ['抖音', /抖音|作品|涨粉|粉丝|获赞/],
  ['评论', /评论|评论区|回复|热评/],
  ['私信', /私信|dm|站内信|发消息|给他发/i],
  ['B站', /B站|b站|bilibili|动态|投稿|稿件|播放量/],
  ['贴吧', /贴吧|吧里|签到|水帖/],
  ['视频', /视频|抽帧|分镜|字幕|听整条|看法|画面/],
  ['梗', /梗|热梗|网络词|梗库|抽象/],
  ['说话', /说话|语气|句号|气泡|别复读|语气词|喵|称呼/],
  ['规矩', /规矩|以后|每次|必须|别再|不要|不许|记住|记着/],
  ['人格', /人格|我是谁|底线|性子|我是鱼|小鱼/],
  ['记忆', /记忆|记性|忘|想起来|回忆|记住我/],
  ['睡觉', /睡觉|睡点|熬夜|困|醒|失眠|休息/],
  ['钱', /钱|零花|额度|花费|花完|贵/],
  ['情绪', /难受|委屈|烦|生气|开心|高兴|哭|心情|怕|孤独|撑不住|顶不住|扛不住/],
  ['主人', /主人|主人|他对我|我们家/],
  ['屏幕', /屏幕|桌面|窗口|截图|看看我在干嘛|摸鱼/],
  ['语音', /语音|声音|听见|说话声|转写/],
  ['做事', /做事|卡住|失败|报错|试试|换个办法|搞不定|求助|做不完|做完|没做成|做不成/],
  ['时间', /凌晨|半夜|早上|下午|晚上|几点|每天|今天|昨天/],
  ['身体', /累|乏|脑子|身体|精神|清醒|糊|撑不住|顶不住|扛不住/],
];

/** 一句话落到哪几个锚上（最多 3 个，按命中词个数排） */
export function anchorsOf(text) {
  const s = String(text || '');
  const hit = [];
  for (const [name, re] of ANCHORS) {
    const m = s.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'));
    if (m && m.length) hit.push({ name, n: m.length });
  }
  hit.sort((a, b) => b.n - a.n);
  return hit.slice(0, 3).map((x) => x.name);
}

/** 直接从某个锚上取最近的几条记忆（给「关键词一条都没命中」的句子兜底） */
export function anchorRows(db, anchor, { limit = 4, days = 180, exclude = [], character = 'feiyu' } = {}) {
  const re = (ANCHORS.find(([n]) => n === anchor) || [])[1];
  if (!re || !db) return [];
  const skip = new Set(exclude.map(Number));
  const from = Date.now() - days * 86400_000;
  // 2026-12-02：被新结论推翻的旧记忆不再从锚点上冒出来
  let hasSup = false;
  try { hasSup = db.prepare('PRAGMA table_info(memory)').all().some((c) => String(c.name) === 'superseded_at'); } catch {}
  try {
    const rows = db
      .prepare(
        `SELECT id, content, keywords, importance, kind, owner_id, channel_id, created_at
           FROM memory
          WHERE character_id = ? AND status = 'active' AND created_at >= ?
            AND kind NOT IN ('knowledge', 'skill')${hasSup ? ' AND COALESCE(superseded_at, 0) = 0' : ''}
          ORDER BY created_at DESC LIMIT 2500`
      )
      .all(character, from);
    // 2026-12-01：不按「最近发生」排，按「分量重」排。
    // 「画图的规矩」是 importance 5 的 fact，混在几千条私信里一辈子轮不到它；
    // 分量重的先出来，同分量再按时间新。
    const hits = [];
    const sigSeen = new Set();
    for (const r of rows) {
      if (skip.has(Number(r.id))) continue;
      const c = String(r.content || '');
      if (!re.test(c)) continue;
      const sig = c.replace(/[\s，。！？、,.!?：:（）()【】\[\]]/g, '').slice(0, 10);
      if (sig.length >= 8 && sigSeen.has(sig)) continue;
      if (sig.length >= 8) sigSeen.add(sig);
      skip.add(Number(r.id));
      hits.push({ ...r, score: 1.15, via: 'anchor', hop: anchor });
    }
    hits.sort(
      (a, b) => Number(b.importance || 2) - Number(a.importance || 2) || Number(b.created_at || 0) - Number(a.created_at || 0)
    );
    return hits.slice(0, limit);
  } catch {
    return [];
  }
}

let __neb = null;
function neb() {
  if (__neb) return __neb;
  try {
    if (!fs.existsSync(NEBULA_DB)) return null;
    __neb = new DatabaseSync(NEBULA_DB, { readOnly: true });
    __neb.exec('PRAGMA busy_timeout = 3000');
  } catch { __neb = null; }
  return __neb;
}

let __own = null;
function own() {
  if (__own) return __own;
  try {
    fs.mkdirSync(path.dirname(OWN_DB), { recursive: true });
    __own = new DatabaseSync(OWN_DB);
    __own.exec('PRAGMA busy_timeout = 4000');
    __own.exec(`CREATE TABLE IF NOT EXISTS edge (
      a TEXT NOT NULL, b TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'action',
      w REAL NOT NULL DEFAULT 0.6, why TEXT DEFAULT '', hits INTEGER NOT NULL DEFAULT 1,
      at INTEGER NOT NULL, PRIMARY KEY (a, b, kind)
    )`);
  } catch { __own = null; }
  return __own;
}

function idOfNode(nodeId) {
  const s = String(nodeId || '');
  const i = s.lastIndexOf(':');
  if (i < 0) return null;
  const n = Number(s.slice(i + 1));
  return Number.isFinite(n) ? n : null;
}

/** 星图里一个节点的邻居（按类型门槛过滤） */
export function nebulaNear(memoryId, { perNode = 6 } = {}) {
  const db = neb();
  if (!db) return [];
  const n = Number(memoryId);
  if (!Number.isFinite(n)) return [];
  // cache 的 key 带 kind，这里按后缀匹配（一条记忆只有一种 kind，模糊匹配够用且省一次查表）
  let row = null;
  try {
    row = db.prepare(`SELECT v FROM cache WHERE k LIKE ? LIMIT 1`).get(`%:${n}`);
  } catch { return []; }
  if (!row) return [];
  let parsed = null;
  try { parsed = JSON.parse(String(row.v || '{}')); } catch { return []; }
  const edges = Array.isArray(parsed?.edges) ? parsed.edges : [];
  const out = [];
  for (const e of edges) {
    const type = String(e?.type || 'keyword');
    const w = Number(e?.w || 0);
    const min = MIN_W[type] ?? 0.8;
    if (w < min) continue;
    const id = idOfNode(e.id);
    if (!id) continue;
    out.push({ id, w, type, why: (Array.isArray(e.why) ? e.why[0] : '') || '', label: String(e.label || '').slice(0, 40) });
  }
  out.sort((a, b) => b.w - a.w);
  // 同一类型别刷屏：每类最多 3 条
  const byType = new Map();
  const picked = [];
  for (const e of out) {
    const c = byType.get(e.type) || 0;
    if (c >= 3) continue;
    byType.set(e.type, c + 1);
    picked.push(e);
    if (picked.length >= perNode) break;
  }
  return picked;
}

/** 自己那张动作边：a 可以是 `tool:draw`，b 是记忆 id 或规矩 id */
export function ownNear(key, { perNode = 6 } = {}) {
  const db = own();
  if (!db) return [];
  try {
    const rows = db
      .prepare(`SELECT CASE WHEN a = ? THEN b ELSE a END AS other, kind, w, why FROM edge WHERE a = ? OR b = ? ORDER BY w DESC LIMIT ?`)
      .all(String(key), String(key), String(key), perNode);
    return rows.map((r) => {
      const n = Number(r.other);
      return { id: Number.isFinite(n) ? n : null, key: String(r.other), w: Number(r.w || 0), type: r.kind, why: r.why || '' };
    });
  } catch { return []; }
}

/** 写一条边（她自己用出来的那层）：same pair 会被加强，最多到 0.95 */
export function linkEdge(a, b, { kind = 'action', w = 0.6, why = '' } = {}) {
  const db = own();
  if (!db || !a || !b || String(a) === String(b)) return { ok: false };
  const now = Date.now();
  try {
    const cur = db.prepare(`SELECT w, hits FROM edge WHERE a = ? AND b = ? AND kind = ?`).get(String(a), String(b), kind);
    if (cur) {
      const nw = Math.min(0.95, Number(cur.w || 0) + 0.06);
      db.prepare(`UPDATE edge SET w = ?, hits = hits + 1, at = ?, why = ? WHERE a = ? AND b = ? AND kind = ?`)
        .run(nw, now, why || '', String(a), String(b), kind);
      return { ok: true, w: nw, updated: true };
    }
    db.prepare(`INSERT INTO edge (a, b, kind, w, why, hits, at) VALUES (?,?,?,?,?,1,?)`)
      .run(String(a), String(b), kind, Math.min(0.9, w), why, now);
    return { ok: true, w };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/** 两跳联想：从种子出发一路走出来，返回 [{id, hop, w, type, via}]
 *  两路边一起走——星图算好的语义/实体边 + 我们自己的锚点边/动作边。 */
export function walk(seedIds, { depth = 2, perNode = 4, budget = 8 } = {}) {
  const frontier = (seedIds || []).map((id) => Number(id)).filter(Number.isFinite);
  const seen = new Set(frontier);
  const out = [];
  let decay = 1;
  for (let hop = 1; hop <= depth; hop += 1) {
    decay *= 0.62;
    const next = [];
    for (const id of frontier) {
      const near = [...nebulaNear(id, { perNode }), ...ownNear(id, { perNode })];
      for (const e of near) {
        if (!Number.isFinite(e.id) || seen.has(e.id)) continue;
        seen.add(e.id);
        const w = Number((Number(e.w || 0) * decay * (e.type === 'keyword' ? 0.7 : 1)).toFixed(3));
        out.push({ id: e.id, hop, w, type: e.type, via: id, why: e.why || '' });
        next.push(e.id);
        if (out.length >= budget) break;
      }
      if (out.length >= budget) break;
    }
    if (!next.length) break;
    frontier.length = 0;
    frontier.push(...next.slice(0, 6));
  }
  out.sort((a, b) => b.w - a.w);
  return out;
}

/** 动作边：某个工具用到了某条记忆 */
export function linkToolMemory(tool, memoryId, { why = '', w = 0.6 } = {}) {
  return linkEdge(`tool:${String(tool)}`, String(memoryId), { kind: 'action', w, why });
}

/** 拿某个工具挂着的记忆 id（顺序：自己写的动作边 → 星图里能对上的） */
export function toolMemoryIds(tool, { limit = 6 } = {}) {
  const rows = ownNear(`tool:${String(tool)}`, { perNode: limit });
  return rows.filter((r) => Number.isFinite(r.id) && r.id > 0).map((r) => r.id);
}

/** 连线的种类（2026-12-02 主人：连线不能随便连，要按关系连）
 *  前因/后果/先后/同类/部分/相反/替代/感受——八种够用，不再加。
 *  同一条边，kind 决定它在召回里值多少钱：相反/替代要压旧的那条，感受要随心情放大。 */
export const REL = {
  before: { w: 0.5 },      // 先后
  after: { w: 0.5 },
  cause: { w: 0.9 },       // 前因
  leads: { w: 0.9 },       // 后果
  same: { w: 0.55 },       // 同类
  part: { w: 0.6 },        // 部分
  against: { w: 0.75 },    // 相反（旧的说法被推翻）
  replace: { w: 0.8 },     // 替代（同一件事的新版本）
  felt: { w: 0.6 },        // 我当时什么感受
  cofire: { w: 0.45 },     // 只是被一起想起过
};

/** Hebbian：同一拍里被一起想起的两条，边就加一点——用得越多连得越紧。
 *  2026-12-02 抄自「神经记忆」那套：一起激发 → 连接；不用 → 遗忘。纯算术，不调模型。 */
export function cofire(ids, { step = 0.05, max = 0.95, pairs = 4 } = {}) {
  const db = own();
  if (!db) return { ok: false, bumped: 0 };
  const list = (ids || []).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0).slice(0, 5);
  if (list.length < 2) return { ok: true, bumped: 0 };
  let bumped = 0;
  const now = Date.now();
  try {
    for (let i = 0; i < list.length && bumped < pairs; i += 1) {
      for (let j = i + 1; j < list.length && bumped < pairs; j += 1) {
        const a = String(list[i]);
        const b = String(list[j]);
        const cur = db.prepare(`SELECT kind, w FROM edge WHERE a = ? AND b = ?`).get(a, b) || db.prepare(`SELECT kind, w FROM edge WHERE a = ? AND b = ?`).get(b, a);
        if (cur) {
          const nw = Math.min(max, Number(cur.w || 0) + step);
          db.prepare(`UPDATE edge SET w = ?, hits = hits + 1, at = ? WHERE a = ? AND b = ? AND kind = ?`).run(nw, now, a, b, cur.kind);
          bumped += 1;
          continue;
        }
        // 没有边就别硬造（连线不能随便连）——只给「最像一对」的头两条留一条弱边
        if (i === 0 && j === 1) {
          db.prepare(`INSERT INTO edge (a, b, kind, w, why, hits, at) VALUES (?,?,?,?,?,1,?)`)
            .run(a, b, 'cofire', REL.cofire.w, '一起被想起', now);
          bumped += 1;
        }
      }
    }
  } catch {
    return { ok: false, bumped };
  }
  return { ok: true, bumped };
}

/** 一次召回里出现了哪些（给 cofire 用；她边用边连） */
export function recallTouch(ids) {
  try { return cofire(ids); } catch { return { ok: false, bumped: 0 }; }
}

/** 按关系种类补一条边（她自己判断出来的关系，或者我们写记忆时顺手标的） */
export function linkRel(a, b, kind = 'same', { why = '', w = null } = {}) {
  const k = REL[kind] ? kind : 'same';
  return linkEdge(a, b, { kind: k, w: w ?? REL[k].w, why });
}

export function stats() {
  const o = own();
  let nebEdges = 0;
  let nebNodes = 0;
  try {
    const g = n?.prepare(`SELECT v FROM cache WHERE k = 'graph'`).get();
    const parsed = g ? JSON.parse(String(g.v || '{}')) : null;
    nebEdges = Number(parsed?.stats?.edges || 0);
    nebNodes = Number(parsed?.stats?.nodes || 0);
  } catch {}
  let ownEdges = 0;
  try { ownEdges = Number(o?.prepare('SELECT COUNT(*) c FROM edge').get()?.c || 0); } catch {}
  return { nebNodes, nebEdges, ownEdges, nebulaReady: !!n };
}
