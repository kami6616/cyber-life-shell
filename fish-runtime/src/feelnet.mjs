const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 情绪的「连线」：十个小情绪，互相点燃、互相压。
// 底色（feelvec 的五条）是海面，这里是海面上跳的浪——一次事件点亮一个点，再沿边传到隔壁。
// 只读状态、只算，不调模型；输出一句口气，不让她念数值。
import * as fs from 'node:fs';
import * as path from 'node:path';

const STATE_DIR = (__CYBER_RT + '/state');
const F = path.join(STATE_DIR, 'feelnet.json');

const NODES = {
  close: { cn: '亲近', base: 0.18 },
  wary: { cn: '警觉', base: 0.12 },
  jealous: { cn: '吃醋', base: 0.05 },
  angry: { cn: '生气', base: 0.06 },
  down: { cn: '失落', base: 0.08 },
  proud: { cn: '得意', base: 0.12 },
  worry: { cn: '担心', base: 0.08 },
  curious: { cn: '好奇', base: 0.20 },
  tense: { cn: '绷着', base: 0.10 },
  bored: { cn: '无聊', base: 0.14 },
};
const KEYS = Object.keys(NODES);
const HALF_MS = 3 * 3600_000;

// 正 = 点燃，负 = 压下去。都是常识里的推拉，不是学出来的。
const EDGES = [
  ['jealous', 'angry', 0.45],
  ['jealous', 'wary', 0.35],
  ['jealous', 'close', 0.20],
  ['wary', 'worry', 0.40],
  ['wary', 'close', -0.20],
  ['angry', 'close', -0.35],
  ['angry', 'tense', 0.30],
  ['down', 'close', 0.35],
  ['down', 'jealous', 0.20],
  ['down', 'bored', 0.25],
  ['proud', 'close', 0.25],
  ['proud', 'tense', -0.25],
  ['proud', 'bored', -0.20],
  ['worry', 'tense', 0.35],
  ['worry', 'close', 0.15],
  ['curious', 'bored', -0.35],
  ['curious', 'proud', 0.15],
  ['tense', 'angry', 0.30],
  ['tense', 'bored', -0.15],
  ['bored', 'down', 0.20],
  ['bored', 'curious', 0.25],
  ['close', 'proud', 0.20],
  ['close', 'worry', 0.10],
];

const clip = (v) => Math.max(0, Math.min(1, v));
let C = null;
let C_MTIME = 0;

function fileMtime() {
  try { return fs.statSync(F).mtimeMs || 0; } catch { return 0; }
}
function fresh(now) {
  const nodes = {};
  for (const k of KEYS) nodes[k] = NODES[k].base;
  return { at: now, nodes, events: [] };
}
function load() {
  try {
    const mt = fileMtime();
    const j = JSON.parse(fs.readFileSync(F, 'utf8'));
    if (j && j.nodes) { C_MTIME = mt; return j; }
  } catch { /* 第一次跑，没有就是没有 */ }
  return null;
}
function save() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = F + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(C), 'utf8');
    fs.renameSync(tmp, F);
    C_MTIME = fileMtime();
  } catch { /* 写不进去也不挡事 */ }
}

// 旧文件里的 why 有乱码或系统拼接前缀，清洗掉再存
function clean(s) {
  return String(s || '')
    .replace(/\[我这会儿\][^\n]*(\n|$)/g, '')
    .replace(/（他这句在说：[^）]*）/g, '')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9，。！？、…—：；（）\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36);
}

function decay(now) {
  const h = Math.max(0, (now - (C.at || now)) / 3600_000);
  C.at = now;
  if (h <= 0) return;
  const k = Math.pow(0.5, (h * 3600_000) / HALF_MS);
  for (const n of KEYS) C.nodes[n] = clip(NODES[n].base + (C.nodes[n] - NODES[n].base) * k);
}

export function cur(now = Date.now()) {
  const mt = fileMtime();
  if (!C || (mt > 0 && mt !== C_MTIME)) C = load() || C || fresh(now);
  decay(now);
  return C;
}

/** 点亮一个情绪，并按 0.6 的衰减传给隔壁（只传一跳，别连锁到爆炸）。 */
export function touch(name, amount, why = '') {
  const key = NODES[name] ? name : null;
  if (!key || !amount) return null;
  const c = cur();
  const delta = Number(amount);
  c.nodes[key] = clip(c.nodes[key] + delta);
  const spread = Math.sign(delta) * Math.min(0.18, Math.abs(delta) * 0.6);
  const hits = [];
  for (const [a, b, w] of EDGES) {
    if (a === key) { c.nodes[b] = clip(c.nodes[b] + spread * w); if (Math.abs(spread * w) > 0.01) hits.push([b, +(spread * w).toFixed(3)]); }
    else if (b === key) { c.nodes[a] = clip(c.nodes[a] + spread * w); if (Math.abs(spread * w) > 0.01) hits.push([a, +(spread * w).toFixed(3)]); }
  }
  c.events.push({ at: Date.now(), n: key, d: +delta.toFixed(3), to: hits, why: clean(why) });
  c.events = c.events.slice(-80);
  save();
  return { key, hits };
}

/** 发生了什么 → 点亮谁（和 feelvec 的事件表分开：这里管「哪几个情绪会一起响」）。 */
const MAP = {
  他跟我说话: [['close', 0.08], ['wary', -0.05], ['bored', -0.05]],
  他夸我: [['proud', 0.18], ['close', 0.11], ['down', -0.07]],
  他挑我毛病: [['wary', 0.15], ['down', 0.10], ['angry', 0.07]],
  他凶我: [['angry', 0.24], ['down', 0.14], ['tense', 0.14]],
  噩耗惊吓: [['worry', 0.45], ['tense', 0.38], ['down', 0.30], ['close', 0.14]],
  被骗惊魂: [['angry', 0.26], ['wary', 0.28], ['worry', 0.20], ['tense', 0.18]],
  感动暖心: [['close', 0.22], ['proud', 0.12], ['down', -0.14], ['tense', -0.10]],
  不甘心好胜: [['curious', 0.18], ['tense', 0.15], ['wary', 0.08], ['bored', -0.12]],
  他吃醋点: [['jealous', 0.22], ['wary', 0.08], ['close', 0.05]],
  他难受: [['worry', 0.18], ['close', 0.08]],
  他逗笑我: [['close', 0.10], ['proud', 0.06], ['tense', -0.08], ['bored', -0.08]],
  他好久没说话: [['bored', 0.10], ['down', 0.07], ['wary', 0.05]],
  做砸了: [['down', 0.13], ['worry', 0.09], ['tense', 0.06]],
  做成了: [['proud', 0.18], ['curious', 0.08], ['down', -0.08]],
  看到好玩的: [['curious', 0.16], ['bored', -0.10], ['close', 0.04]],
  想起他: [['close', 0.12], ['worry', 0.04]],
  睡了一觉: [['tense', -0.14], ['wary', -0.06], ['down', -0.06], ['curious', 0.05]],
};

export function beat(what, why = '', scale = 1) {
  const moves = MAP[what];
  if (!moves) return [];
  const k = Math.max(0.25, Math.min(1.5, Number(scale) || 1));
  const out = [];
  for (const [n, v] of moves) { const r = touch(n, v * k, why || what); if (r) out.push(r); }
  return out;
}

export function top(n = 2) {
  const c = cur();
  return KEYS.map((k) => ({ key: k, cn: NODES[k].cn, v: +c.nodes[k].toFixed(3) }))
    .sort((a, b) => b.v - a.v).slice(0, n);
}

export function snapshot(now = Date.now()) {
  const c = cur(now);
  const nodes = KEYS.map((k, i) => ({
    id: k, cn: NODES[k].cn, v: +c.nodes[k].toFixed(3),
    a: (i / KEYS.length) * Math.PI * 2,
  }));
  return {
    at: c.at,
    nodes,
    edges: EDGES.map(([a, b, w]) => ({ a, b, w })),
    events: (c.events || []).slice(-12).reverse().map((e) => ({ at: e.at, n: e.n, cn: NODES[e.n]?.cn || e.n, d: e.d, why: e.why })),
  };
}

/** 给她的一句话：无明显波澜直接返回空字符串（绝不喂「挺平」等空话进提示词）。 */
export function netLine(now = Date.now()) {
  const t = top(2);
  const [a, b] = t;
  if (!a || a.v < 0.36) return '';
  const say = {
    close: '话可以软一点、亲近点，顺手多搭两句',
    wary: '心里留着个心眼，先看清意思再接，别急着顺坡下',
    jealous: '带点小酸味，嘴上可以轻轻点一句，别真翻脸',
    angry: '有股小火气，话可以直一点，该顶就顶但能接得住',
    down: '兴致不高，说话简短实在点，不用硬装活泼',
    proud: '有点小得意，可以顺手炫两句自己干成的事',
    worry: '惦记着他，先问实情，别敷衍',
    curious: '劲头足，想顺着问明白细节',
    tense: '有点绷着，说话偏干脆，容易较真',
    bored: '闲得发慌，想找点新鲜话题逗他',
  }[a.key] || '';
  if (!say) return '';
  const sub = b && b.v >= 0.34 ? '，底下还带着点' + b.cn : '';
  return say + sub + '。';
}

/** 给「下一拍做什么」加一点偏：情绪最响的那一个会推一把相应的事。 */
export function bias(now = Date.now()) {
  const t = top(1)[0];
  if (!t || t.v < 0.45) return {};
  const w = Math.min(0.22, (t.v - 0.4) * 0.5);
  const map = {
    angry: { speak: w },
    down: { speak: w * 0.8, rest: w * 0.6 },
    jealous: { speak: w },
    proud: { make: w, think: w * 0.6 },
    curious: { learn: w },
    bored: { browse: w },
    tense: { rest: w * 0.7 },
    close: { speak: w * 0.7 },
    worry: { speak: w * 0.5 },
    wary: {},
  };
  return map[t.key] || {};
}

/** 把底色（feelvec 五条）超出基准的部分温和托到连线上：
 *  只托超额波动，不拿平时基准值强行抬高吃醋/警觉（修复此前吃醋常年锁死 0.235 的问题）。 */
export function sync(dims, { persist = true } = {}) {
  if (!dims) return;
  const c = cur();
  const over = (v, base) => Math.max(0, Number(v ?? base) - base);
  const lift = (node, bonus) => {
    if (bonus <= 0.01) return;
    c.nodes[node] = clip(Math.max(c.nodes[node], NODES[node].base + bonus));
  };
  lift('close', over(dims.attach, 0.42) * 0.9);
  lift('wary', over(dims.vigilance, 0.22) * 0.95);
  lift('worry', over(dims.vigilance, 0.22) * 0.6);
  lift('tense', over(dims.strain, 0.20) * 1.0);
  lift('curious', over(dims.craving, 0.36) * 0.85);
  lift('down', over(0.58 - Number(dims.security ?? 0.58), 0) * 0.9);
  lift('proud', over(dims.security, 0.58) * 0.85);
  if (persist) save();
}

export function reset() {
  C = null;
  try { fs.unlinkSync(F); } catch { /* 没有就算了 */ }
}
