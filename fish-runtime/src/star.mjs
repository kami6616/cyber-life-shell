const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 她自己的星图：双线记忆（soul.db 的 memory 表）现算一张图。
// 只读、不写库、不调模型。节点按稀有二字词 + 同一处 + 同一段时间连边。
import { DatabaseSync } from 'node:sqlite';

const DB = (__CYBER_HOME + '/fish-soul/soul.db');
const LIMIT = 460;
const MAX_DEGREE = 5;
const MIN_W = 0.38;

const STOP = new Set(['这个', '那个', '什么', '自己', '现在', '时候', '一个', '一下', '我们', '他们', '可以', '因为', '所以', '没有', '不是', '就是', '还是', '然后', '这样', '那样', '觉得', '知道', '已经', '如果', '但是', '而且', '真的', '一点', '有点', '东西']);

function grams(s) {
  const t = String(s || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ' ');
  const out = new Set();
  for (const chunk of t.split(/\s+/)) {
    if (!chunk) continue;
    if (/^[a-zA-Z0-9]+$/.test(chunk)) { if (chunk.length >= 2) out.add(chunk.toLowerCase()); continue; }
    for (let i = 0; i < chunk.length - 1; i++) {
      const g = chunk.slice(i, i + 2);
      if (!STOP.has(g)) out.add(g);
    }
  }
  return out;
}

function load(limit = LIMIT) {
  const d = new DatabaseSync(DB, { readOnly: true });
  try {
    return d.prepare(`SELECT id, kind, channel_id, content, importance, emotion, created_at
      FROM memory WHERE status = 'active' ORDER BY created_at DESC LIMIT ?`).all(limit);
  } finally { d.close(); }
}

const KIND_COLOR = {
  fact: '#7fd9ff', event: '#ffbe78', episode: '#a99bff', feeling: '#ff8fb1',
  thought: '#8fe3c2', reflection: '#c7b6ff', stance: '#ffd479', lesson: '#9fe08a',
  knowledge: '#9fb6e8', diary: '#ffd0e0', skill: '#8fe0c0',
};

export function buildStar(opts = {}) {
  const rows = load(opts.limit || LIMIT).slice().reverse(); // 从旧到新
  const n = rows.length;
  const toks = rows.map((r) => [...grams(r.content)]);
  const df = new Map();
  for (const list of toks) for (const g of list) df.set(g, (df.get(g) || 0) + 1);
  const nDocs = Math.max(1, n);
  const idf = (g) => Math.log(1 + nDocs / (1 + (df.get(g) || 1)));
  // 每个节点只留最稀有的 26 个词，避免长文本占便宜
  const sets = toks.map((list) => {
    const uniq = [...new Set(list)];
    uniq.sort((a, b) => idf(b) - idf(a));
    return new Set(uniq.slice(0, 26).filter((g) => (df.get(g) || 0) <= Math.max(6, nDocs * 0.16)));
  });
  const nodes = rows.map((r, i) => ({
    i, id: r.id, kind: r.kind || 'fact',
    color: KIND_COLOR[r.kind] || '#8fa6c8',
    at: Number(r.created_at) || 0,
    imp: Number(r.importance) || 1,
    channel: String(r.channel_id || ''),
    text: String(r.content || '').slice(0, 90),
    r: 3 + Math.min(6, (Number(r.importance) || 1) * 1.1) + Math.min(3, sets[i].size / 12),
  }));

  const cand = new Map();
  const put = (a, b, w, type) => {
    if (a === b) return;
    const key = a < b ? a + ':' + b : b + ':' + a;
    const cur = cand.get(key);
    if (!cur || cur.w < w) cand.set(key, { s: a, t: b, w, type });
  };
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const A = sets[a], B = sets[b];
      if (!A.size || !B.size) continue;
      const [small, big] = A.size <= B.size ? [A, B] : [B, A];
      let inter = 0, wa = 0, wb = 0;
      for (const t of A) wa += idf(t);
      for (const t of B) wb += idf(t);
      for (const t of small) if (big.has(t)) inter += idf(t);
      const jac = inter / Math.max(1e-6, wa + wb - inter);
      const sameCh = nodes[a].channel && nodes[a].channel === nodes[b].channel;
      const dt = Math.abs(nodes[a].at - nodes[b].at);
      if (jac >= 0.30) put(a, b, Math.min(1, 0.55 + jac * 0.45), 'keyword');
      else if (sameCh && dt < 2 * 3600e3) put(a, b, 0.34 + Math.min(0.2, inter * 0.05), 'entity');
      else if (dt < 12 * 60e3) put(a, b, 0.36, 'hebbian');
    }
  }
  const edges = [...cand.values()].filter((e) => e.w >= MIN_W).sort((x, y) => y.w - x.w);
  const deg = new Array(n).fill(0);
  const kept = [];
  for (const e of edges) {
    if (deg[e.s] >= MAX_DEGREE || deg[e.t] >= MAX_DEGREE) continue;
    deg[e.s]++; deg[e.t]++; kept.push(e);
  }

  // 布局：按「在哪儿」分组，组摆一圈，组内按时间旋开（不吃 CPU、看得清）
  const W = 1000, H = 1000;
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const ch = nodes[i].channel || '其他地方';
    const key = ch.split(':')[0] || '其他地方';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  const list = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const pos = new Array(n).fill(null);
  const place = (ids, cx, cy, radius) => {
    ids.forEach((id, idx) => {
      const a = idx * 2.399963; // 黄金角，螺旋铺开
      const r = Math.sqrt(idx / Math.max(1, ids.length)) * radius;
      pos[id] = { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
    });
  };
  const dominant = list[0] && list[0][1].length > n * 0.5 ? list.shift() : null;
  // 最大的那一簇摆成三条旋臂（像星系），小簇沿外圈均匀排开
  const arms = (ids, cx, cy, radius) => {
    const total = Math.max(1, ids.length);
    ids.forEach((id, idx) => {
      const f = Math.sqrt((idx + 1) / total);
      const arm = idx % 3;
      const a = (arm * Math.PI * 2) / 3 + f * Math.PI * 5.2;
      const jit = ((idx * 2654435761) % 1000) / 1000 - 0.5;
      const r = f * radius + jit * 12;
      pos[id] = { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.92 };
    });
  };
  if (dominant) arms(dominant[1], W / 2, H / 2, Math.min(330, 80 + Math.sqrt(dominant[1].length) * 12));
  const others = list.length;
  list.forEach(([, ids], g) => {
    const a = (g / Math.max(1, others)) * Math.PI * 2 - Math.PI / 2;
    const rad = (g % 2 === 0 ? 0.40 : 0.47) * W;
    const gx = W / 2 + Math.cos(a) * rad;
    const gy = H / 2 + Math.sin(a) * rad;
    place(ids, gx, gy, Math.min(90, 18 + Math.sqrt(ids.length) * 8));
  });

  return {
    builtAt: Date.now(),
    stats: { nodes: n, edges: kept.length, byKind: countBy(nodes, (x) => x.kind), linked: deg.filter((x) => x > 0).length },
    nodes: nodes.map((x, i) => ({ id: x.id, x: Math.round(pos[i].x), y: Math.round(pos[i].y), r: Math.round(x.r * 10) / 10, c: x.color, k: x.kind, t: x.at, imp: x.imp, x2: x.channel, s: x.text })),
    edges: kept.map((e) => ({ s: e.s, t: e.t, w: Math.round(e.w * 100) / 100, k: e.type })),
  };
}

function countBy(list, fn) {
  const o = {};
  for (const x of list) { const key = fn(x); o[key] = (o[key] || 0) + 1; }
  return o;
}
