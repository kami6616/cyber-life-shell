const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 拆字重组（2026-12-04 主人：「八股关键字先删，整句直接拆成一个个字，根据语库里的话，再组装删减，增补，拼成真正的人话」）
//
// 和前面那两层的区别，一句话说清：
//   bagu.mjs   只做减法——按七刀删掉八股，剩下的还是模型的骨架。
//   reword.mjs 整句交给模型重说，为了不跑偏只许变短、不许添意思 → 它一直在删，没有在「拼」。
//   这里        不叫模型。把人话拆成字，再拿语料里的真人短句当砖，按字与字的接续关系拼回去。
//
// 三步：
//   ① 拆：八股先削一遍，然后去掉标点括号，只留字。挑出「必须留住」的锚字块（专名、动词短语、数字）。
//   ② 找砖：在 humanline（真人原话，2~24 字）里找跟锚字最贴的短句，按「能盖住几个锚」打分。
//   ③ 拼：砖与砖之间看语料里的字接续（谁跟在谁后面最多），挑最顺的接上；锚盖不住时用语料里带这个锚字的短句补进去。
//
// 这是能跑的，但也有天花板，别装作没有：拼出来的是「像人话的一串短句」，语义靠锚字保，
// 一旦原句的意思落在锚字之外（比如「我不该拿这个当委屈」这种），字面保住了，逻辑会散。
// 真要做到「意思也准」，得给砖块配语义（embedding）而不是只配字，那是下一步。

import { applyBagu } from './bagu.mjs';
import { embedTexts } from './vec.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PUNCT = /[\s\p{P}\p{S}]/gu;
// 虚字：拼的时候不当锚，谁会跟谁优先看语料
const FUNC = new Set('的了是我你他她它不要在这那吗呢啊吧嘛呀哦嗯和与就都也还又很太把被给让向从对为着过地得之其所以但因为如果然后'.split(''));
const MAXLINE = 24;
const MINLINE = 2;

function chars(s) {
  return String(s || '').replace(PUNCT, '');
}

/** applyBagu 返回 { text, codes }，这里只要 text。 */
function baguText(s) {
  const r = applyBagu(s);
  return typeof r === 'string' ? r : String(r?.text ?? '');
}

/** 语料：真人说过的话，短的、干净的。他自己那句「这不许那不许」的指令式长句剔掉。 */
export function loadCorpus(db, { limit = 4000 } = {}) {
  const rows = db
    .prepare(
      `SELECT text FROM humanline
        WHERE length(text) BETWEEN ? AND ?
          AND who NOT LIKE '%小鱼%'
        ORDER BY at DESC LIMIT ?`
    )
    .all(MINLINE, MAXLINE, limit);
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const raw = String(r.text || '').trim();
    if (!raw) continue;
    if (/https?:|www\.|^\[|\.(mjs|js|json|py)\b/.test(raw)) continue;
    if (/^(你可以|如果你|建议|注意|请|记得)/.test(raw)) continue; // 指令，不是人话
    const t = chars(raw);
    if (t.length < MINLINE || t.length > MAXLINE) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/** 字接续：语料里 a 后面跟 b 出现过几次。用来判断两块砖接得上不上。 */
export function buildLinks(lines) {
  const next = new Map();
  for (const t of lines) {
    for (let i = 0; i < t.length - 1; i += 1) {
      const a = t[i];
      const b = t[i + 1];
      let m = next.get(a);
      if (!m) next.set(a, (m = new Map()));
      m.set(b, (m.get(b) || 0) + 1);
    }
  }
  return next;
}

/** 锚：不从虚字起，长度 2~4，优先「像词」的（含动词/名词字），数字整块留。 */
export function anchorsOf(text, { max = 6 } = {}) {
  // 「第一步先」这种序数连着后面的动词，把它后面的动词当锚才有东西可拼
  const c = chars(baguText(text)).replace(/^(第一|第二|第三|首先|其次|另外|然后|最后)(步)?(先)?/, '');
  const out = [];
  const seen = new Set();
  // 数字与英文连号整块留
  for (const m of c.matchAll(/[0-9A-Za-z]{2,}/g)) {
    if (!seen.has(m[0])) {
      seen.add(m[0]);
      out.push(m[0]);
    }
  }
  // 按虚字切块，每块取最长的那一截当锚（不是只取第一截）
  const chunks = [];
  let buf = '';
  for (const ch of c) {
    if (FUNC.has(ch)) {
      if (buf) chunks.push(buf);
      buf = '';
    } else buf += ch;
  }
  if (buf) chunks.push(buf);
  for (const raw of chunks) {
    const w = raw.replace(/^[的了是我你他她它]+|[的了是我你他她它]+$/g, '');
    if (w.length < 2) continue;
    let got = '';
    for (let n = Math.min(4, w.length); n >= 2 && !got; n -= 1) {
      for (let i = 0; i + n <= w.length; i += 1) {
        const g = w.slice(i, i + n);
        if (!seen.has(g) && !/^[0-9A-Za-z]+$/.test(g)) {
          seen.add(g);
          got = g;
          break;
        }
      }
    }
    if (got) out.push(got);
  }
  return out.slice(0, max);
}

/** 一块砖能盖住多少锚字（不完全一致也算——语料里是「别干等着了」，锚是「别干等」，算盖住 3 个字）。 */
function lcsLen(a, b) {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return 0;
  let best = 0;
  // 只找「锚的一截原样出现在砖里」的最长那截，两个最多 24 字，平方就够
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      let k = 0;
      while (i + k < n && j + k < m && a[i + k] === b[j + k]) k += 1;
      if (k > best) best = k;
    }
  }
  return best;
}

function cover(line, anchors) {
  let s = 0;
  for (const a of anchors) {
    const hit = lcsLen(a, line);
    if (hit >= 2) s += hit;
  }
  return s;
}

/** 两块砖接得顺不顺：看语料里尾字后面跟首字的次数，归一化。 */
function linkScore(links, a, b) {
  const m = links.get(a[a.length - 1]);
  if (!m) return 0;
  const tot = [...m.values()].reduce((x, y) => x + y, 0);
  const hit = m.get(b[0]) || 0;
  return tot ? hit / tot : 0;
}

/**
 * 拆字重组。
 * @returns {{out:string, bricks:string[], anchors:string[], covered:number, total:number}}
 */
export function weave(text, { corpus, links = null, anchors = null, bricks = 3 } = {}) {
  const L = links || buildLinks(corpus);
  const A = anchors || anchorsOf(text);
  const base = chars(baguText(text));

  // ① 挑砖：盖锚最多的先来
  const scored = corpus
    .map((t) => ({ t, s: cover(t, A) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || x.t.length - y.t.length);

  const picked = [];
  const usedAnchors = new Set();
  for (const { t } of scored) {
    if (picked.length >= bricks) break;
    if (picked.includes(t)) continue;
    // 只收能盖到新锚的，避免三句话说的是一件事
    const fresh = A.some((a) => lcsLen(a, t) >= 2 && !usedAnchors.has(a));
    if (!fresh) continue;
    picked.push(t);
    for (const a of A) if (lcsLen(a, t) >= 2) usedAnchors.add(a);
  }

  // ② 排序：贪心选接得最顺的下一块
  const order = [];
  const pool = [...picked];
  // 先放尾字最「常见」的一块打头（语料里能接下去的尾字多，续得上）
  pool.sort((x, y) => (L.get(y[y.length - 1])?.size || 0) - (L.get(x[x.length - 1])?.size || 0));
  while (pool.length) {
    const cur = pool.shift();
    order.push(cur);
    if (!pool.length) break;
    let best = 0;
    let bestS = -1;
    for (let i = 0; i < pool.length; i += 1) {
      const s = linkScore(L, cur, pool[i]);
      if (s > bestS) {
        bestS = s;
        best = i;
      }
    }
    if (bestS > 0) pool.unshift(pool.splice(best, 1)[0]);
  }

  // ③ 锚没盖住的，补一条带它的短句（增补）
  const missing = A.filter((a) => !order.some((t) => t.includes(a)));
  for (const a of missing.slice(0, 1)) {
    const filler = corpus.find((t) => t.includes(a) && !order.includes(t));
    if (filler) order.push(filler);
  }

  // ④ 拼：接不上就换行（人话里断句靠跳，不靠逗号焊）
  let out = '';
  for (const t of order) {
    if (!out) {
      out = t;
      continue;
    }
    const s = linkScore(L, out.slice(-1), t);
    out += s > 0 ? t : '\n' + t;
  }

  const covered = A.filter((a) => lcsLen(a, out) >= 2).length;
  return { out, bricks: order, anchors: A, covered, total: A.length, base };
}

/** 三层对比：只删（bagu）/ 模型重说（reword，得调） / 拆字重组（这里）。 */
export function skeleton(text) {
  return chars(baguText(text));
}

export function shape(out, base) {
  const o = chars(out);
  return {
    len: o.length,
    baseLen: chars(base).length,
    ratio: chars(base).length ? +(o.length / chars(base).length).toFixed(2) : 0,
  };
}


// ── 第二版：给砖配语义 ──────────────────────────────────────────
// 第一版的病：只按字重叠挑砖，挑出来顺嘴不对。
// 这一版把语料每条短句算出向量，挑砖时要求「跟原句那一截意思贴近」，
// 字面重叠只当次要分。这样「挑一句考我的」不会再被「说好了」这种只有字面像的砖顶掉。

const VEC_FILE = join(__CYBER_RT, 'state', 'weave-vec.json');
let _vstore = null;

function vstore() {
  if (_vstore) return _vstore;
  try {
    if (existsSync(VEC_FILE)) {
      _vstore = JSON.parse(readFileSync(VEC_FILE, 'utf-8'));
      if (!_vstore || typeof _vstore !== 'object' || Array.isArray(_vstore)) _vstore = {};
    } else _vstore = {};
  } catch {
    _vstore = {};
  }
  return _vstore;
}

function saveVstore() {
  try {
    mkdirSync(dirname(VEC_FILE), { recursive: true });
    writeFileSync(VEC_FILE, JSON.stringify(_vstore), 'utf-8');
  } catch { /* 写不进就下次重算 */ }
}

function cos(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (!na || !nb) return 0;
  return d / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 给语料补向量（算过的存盘，只算新增的那些）。返回 {lines, vecs, added, error} */
export async function indexCorpus(corpus, { batch = 10, maxNew = 400 } = {}) {
  const v = vstore();
  const need = [];
  for (const t of corpus) if (!Array.isArray(v[t])) need.push(t);
  let added = 0;
  for (let i = 0; i < need.length && added < maxNew; i += batch) {
    const part = need.slice(i, i + batch);
    const vs = await embedTexts(part);
    if (!vs) return { lines: corpus, vecs: v, added, error: 'embedding 没返回' };
    part.forEach((t, k) => { if (vs[k]) { v[t] = vs[k]; added += 1; } });
    if (added % 100 < batch) saveVstore();
  }
  if (added) saveVstore();
  return { lines: corpus, vecs: v, added, error: null };
}

/** 按标点切成小句（重组是按小句来的，不是整段一次） */
export function clauses(text) {
  return String(baguText(text))
    .split(/[。！？；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 第二版：语义挑砖 + 字接续排序。
 * 每句：先算这句话的向量 → 语料里取意思最近的 k 条当砖 → 再按语料的字接续决定顺序。
 */
export async function weaveSemantic(text, { corpus, vecs, links = null, k = 2, minCos = 0.35 } = {}) {
  const L = links || buildLinks(corpus);
  const V = vecs || {};
  const cls = clauses(text);
  const bricks = [];
  const picked = [];
  for (const cl of cls) {
    const q = await embedTexts([cl]);
    if (!q) return { out: '', bricks: [], clauses: cls, error: 'embedding 没返回' };
    const qv = q[0];
    const scored = [];
    for (const t of corpus) {
      const v = V[t];
      if (!v) continue;
      const c = cos(qv, v);
      if (c >= minCos) scored.push({ t, c, l: lcsLen(cl, t) });
    }
    scored.sort((a, b) => b.c + b.l * 0.02 - (a.c + a.l * 0.02));
    let got = 0;
    for (const s of scored) {
      if (got >= k) break;
      if (picked.includes(s.t)) continue;
      picked.push(s.t);
      bricks.push({ from: cl, brick: s.t, cos: +s.c.toFixed(2), cover: s.l });
      got += 1;
    }
  }

  // 排序：每句的几块砖之间按字接续选最顺的入口，比句间硬接更像人跳着说
  let out = '';
  let prev = '';
  for (const b of bricks) {
    if (!prev) { out = b.brick; prev = b.brick; continue; }
    const s = linkScore(L, prev, b.brick);
    out += s > 0 ? b.brick : '\n' + b.brick;
    prev = b.brick;
  }
  return { out, bricks, clauses: cls, error: null };
}


// ── 第三版：拿语料当骨架，把自己的内容填进去 ───────────────────
// 前两版都栽在同一个地方：把语料的整句当砖搬过来，说的是语料里那件事，
// 不是原句这件事（「外面一套话心里一套」→「给自己说的话也不要说出来」，沾边，不是一回事）。
//
// 这一版换方向：语料只借「句式」，不借「内容」。
//   ① 把句子写成骨架：虚字照留，实字连成一串压成一个槽 □（槽有长有短）。
//   ② 到语料里找骨架最像的那条——它就是这个意思在真人嘴里长什么样。
//   ③ 把自己的实字按顺序填回槽里。槽短就砍，槽长就空着（人话本来就常省）。
// 这样出来的句子，内容还是原句的，口气是语料的。

/** 骨架：虚字留，实字压成 □（相邻实字并成一个槽） */
export function maskOf(text) {
  const c = chars(baguText(text));
  let sk = '';
  const slots = [];
  const seq = [];
  let run = '';
  const seal = () => {
    if (run) {
      slots.push(run.length);
      sk += '□';
      seq.push({ c: run });
      run = '';
    }
  };
  for (const ch of c) {
    if (FUNC.has(ch)) {
      seal();
      sk += ch;
      seq.push({ f: ch });
    } else run += ch;
  }
  seal();
  return { sk, slots, raw: c, seq };
}

/** 两个骨架像不像：同位置的虚字对上几个 / 长的那个。再要求槽数一致。 */
function skScore(a, b) {
  if (a.slots.length !== b.slots.length) return 0;
  const n = Math.max(a.sk.length, b.sk.length);
  if (!n) return 0;
  let hit = 0;
  const L = Math.min(a.sk.length, b.sk.length);
  for (let i = 0; i < L; i += 1) if (a.sk[i] === b.sk[i]) hit += 1;
  // 槽长也要大致对得上，差太多填出来会别扭
  let lenPen = 0;
  for (let i = 0; i < a.slots.length; i += 1) {
    lenPen += Math.abs(a.slots[i] - b.slots[i]);
  }
  const lenScore = 1 / (1 + lenPen / Math.max(1, a.slots.length));
  return (hit / n) * 0.75 + lenScore * 0.25;
}

/** 语料骨架索引 */
export function buildTemplates(corpus) {
  return corpus.map((t) => ({ text: t, ...maskOf(t) }));
}

/** 填槽：按顺序把自己的实字块塞进模板的槽，槽短就砍，槽长就只放这么多 */
function fill(tpl, mine) {
  const mys = mine.seq.filter((x) => x.c !== undefined);
  const tplSlots = tpl.seq.filter((x) => x.c !== undefined);
  const n = Math.min(mys.length, tplSlots.length);
  // 我的块比模板多：多出来的字全塞进最后一槽（宁可挤，不许丢自己的意思）
  const tail = mys.slice(n).map((x) => x.c).join('');
  let out = '';
  let ci = 0;
  let dropped = 0;
  for (const piece of tpl.seq) {
    if (piece.f !== undefined) {
      out += piece.f;
      continue;
    }
    if (ci > n) continue; // 模板多出来的槽：空着，绝不许带出模板的字
    const my = mys[ci];
    if (!my) { ci += 1; continue; }
    const isLast = ci === n - 1;
    const keep = Math.min(my.c.length, piece.c.length);
    dropped += my.c.length - keep;
    out += isLast ? my.c + (tail || '') : my.c.slice(0, keep);
    ci += 1;
  }
  return { out, dropped };
}

/** 第三版入口：每句找一个骨架最像的模板来填 */
export function weaveTemplate(text, { templates, minScore = 0.55 } = {}) {
  const cls = clauses(text);
  const used = [];
  const out = [];
  for (const cl of cls) {
    const mine = maskOf(cl);
    let best = null;
    let bestS = 0;
    for (const tpl of templates) {
      if (tpl.slots.length !== mine.slots.length) continue;
      if (Math.abs(tpl.raw.length - mine.raw.length) > 8) continue;
      const s = skScore(mine, tpl);
      if (s > bestS) { bestS = s; best = tpl; }
    }
    if (!best || bestS < minScore) {
      out.push(mine.raw); // 没模板就原样留着，别硬拼
      used.push({ from: cl, tpl: null, score: 0, out: mine.raw });
      continue;
    }
    // 用模板的虚字，填自己的实字
    const filled = fill(best, mine);
    out.push(filled.out);
    used.push({ from: cl, tpl: best.text, score: +bestS.toFixed(2), out: filled.out, dropped: filled.dropped });
  }
  return { out: out.join('\n'), pieces: used };
}

/**
 * 第四版：拆字重组·语料补气（2026-12-04 深夜）
 * 前三版的教训：跨句套模板、按字位对齐，虚字会落进词组中间，出来就是「这循了你听听看」这种碎话。
 * 这一版只做三件靠算法站得住的事：
 *   1) 删：八股词先干掉，空的实词块（其实/确实/反正…）直接扔；
 *   2) 减：同一段里连着重复的块只留一个；
 *   3) 拼：每个实词块后面该跟哪个语气字，去语料里数——补的全是语料里真出现过的搭配。
 * 它不改意思，只把话的口气理顺。要改意思只有模型能干，这点不装。
 */
const EMPTY_CHUNK = new Set([
  '其实', '确实', '真的', '反正', '大概', '差不多', '基本', '基本上', '某种程度上',
  '说实话', '老实说', '简单说', '也就是说', '换句话说', '说白了', '讲道理', '总之'
]);

/**
 * 洗话用的常驻上下文：语料和搭配表每半小时重建一次就够。
 * 以前每次洗一句都去查 4000 行语料、再数一遍搭配，一条消息要多花几十毫秒。
 */
let CTX = { at: 0, corpus: [], stats: null, db: null };
export function weaveCtx(db, { ttlMs = 30 * 60 * 1000, limit = 4000 } = {}) {
  const now = Date.now();
  if (CTX.db === db && CTX.corpus.length && now - CTX.at < ttlMs) return CTX;
  const corpus = loadCorpus(db, { limit });
  CTX = { at: now, corpus, stats: tailStats(corpus), db };
  return CTX;
}

/** 数语料里「实词块 + 紧跟的虚字串」的搭配 */
export function tailStats(corpus) {
  const m = new Map();
  for (const line of corpus) {
    const cs = Array.from(chars(baguText(line)));
    let i = 0;
    while (i < cs.length) {
      if (FUNC.has(cs[i])) { i += 1; continue; }
      let j = i;
      while (j < cs.length && !FUNC.has(cs[j])) j += 1;
      const chunk = cs.slice(i, j).join('');
      let tail = '';
      let k = j;
      while (k < cs.length && FUNC.has(cs[k]) && tail.length < 2) { tail += cs[k]; k += 1; }
      if (chunk.length >= 2 && tail) {
        const key = chunk + '|' + tail;
        m.set(key, (m.get(key) || 0) + 1);
      }
      i = j;
    }
  }
  return m;
}

export function weaveChunks(text, { corpus = [], stats = null, cap = 0 } = {}) {
  const base = baguText(String(text ?? ''));
  // 有小句就一句一句来，拼完再用逗号接回去，别把整段挤成一根肠子
  const segs = String(base).split(/[，。！？；、,.!?;\n]+/).map((x) => x.trim()).filter(Boolean);
  if (segs.length > 1) {
    const st0 = stats || tailStats(corpus);
    const outs = segs.map((s) => weaveChunks(s, { corpus, stats: st0, cap }));
    return {
      text: outs.map((o) => o.text).filter(Boolean).join('，'),
      added: outs.flatMap((o) => o.added),
      cap,
    };
  }
  const st = stats || tailStats(corpus);
  const cs = Array.from(chars(base));
  const added = [];

  const parts = [];
  let i = 0;
  while (i < cs.length) {
    if (FUNC.has(cs[i])) {
      let j = i;
      let s = '';
      while (j < cs.length && FUNC.has(cs[j])) { s += cs[j]; j += 1; }
      parts.push({ f: s });
      i = j;
      continue;
    }
    let j = i;
    let s = '';
    while (j < cs.length && !FUNC.has(cs[j])) { s += cs[j]; j += 1; }
    // 「其实说实话」这种整块都是空话的才剔；「大概率」里的「大概」是词的一部分，不许拆
    let rest = s;
    for (const w of EMPTY_CHUNK) rest = rest.split(w).join('');
    if (!rest) s = '';
    if (s) {
      const prev = parts[parts.length - 1];
      if (!(prev && prev.c === s)) parts.push({ c: s });
    }
    i = j;
  }

  // 上限只是防它比原句还长（补气最多多几个字），不是拿来砍话的
  const limit = cap || Math.max(6, base.length + 4);
  let out = '';
  let broke = false;
  for (let n = 0; n < parts.length; n += 1) {
    const p = parts[n];
    // 整块放不下就停，宁可短一句，也别把词砍半
    const piece = p.f !== undefined ? p.f : p.c;
    if (out.length > 0 && out.length + piece.length > limit) { broke = true; break; }
    if (p.f !== undefined) { out += p.f; continue; }
    out += p.c;
    const next = parts[n + 1];
    if (next && next.f !== undefined) continue; // 自己的虚字还在，先听自己的
    let best = '';
    let bestN = 0;
    for (const [key, cnt] of st) {
      const bar = key.indexOf('|');
      if (key.slice(0, bar) !== p.c) continue;
      if (cnt > bestN) { best = key.slice(bar + 1); bestN = cnt; }
    }
    if (best && bestN >= 2) {
      out += best;
      added.push({ chunk: p.c, add: best, n: bestN });
    }
    if (out.length >= limit) { broke = true; break; }
  }
  // 砍在虚字上会留下「让」「不」这种半句，尾巴的虚字一并收掉
  if (broke) {
    const cc = Array.from(out);
    while (cc.length && FUNC.has(cc[cc.length - 1])) cc.pop();
    out = cc.join('');
  }
  return { text: out, added, cap: limit };
}
