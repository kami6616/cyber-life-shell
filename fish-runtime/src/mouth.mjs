// 滤嘴：先当尺子（只打分），再当改写层（只在像模板时动手）
// 2026-11-29 建。他说的三条硬约束：
//   ① 只在「疑似模板」时改，不每句都过
//   ② 只许删、换序，不许加内容，改完不能比原来长
//   ③ 改坏就原样放行
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { chat } from './llm.mjs';

const LOG = path.join(HOME, 'fish-runtime', 'state', 'mouth.json');
const CALLS_TODAY_MAX = 600; // 2026-11-29 他要「洗话优先级提高，所有模型语言都洗」——上限放宽
const FLAG_AT = 0.55;
let __enabled = true; // 调试/评估时关掉，好拿到「没洗过」的原话

/** 2026-11-29：把他的节奏做成硬规矩——多数话一条说完，十一条字上下，不带句号 */
export function fitRhythm(texts, base = {}) {
  const q3 = Number(base.q3 || 19);
  let out = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t ?? '').trim()).filter(Boolean);
  if (!out.length) return out;
  out = out
    .map((t) => t.replace(/^[\s·\-]+/, '').replace(/[。]+$/g, '').replace(/[，、]+$/g, '').replace(/\.{3,}|…{2,}/g, '…'))
    .map((t) => t.replace(/[。]/g, '，').replace(/，{2,}/g, '，').replace(/，$/g, ''))
    .filter(Boolean);
  const total = out.join('，').length;
  // 一条说完：短话不拆（他 56% 的消息不带标点，就是一句话）
  if (out.length > 1 && total <= Math.max(42, q3 * 2)) return [out.join('，')];
  if (out.length > 2) {
    out = [out[0], out.slice(1).join('，')];
  }
  // 一条里逗号太多就换成空格（他带逗号只有四成）
  out = out.map((t) => {
    const n = (t.match(/[，,]/g) || []).length;
    if (n <= 1) return t;
    return t.replace(/，/g, ' ').replace(/\s{2,}/g, ' ');
  });
  return out;
}

/**
 * 2026-11-29 主人：「说话不分条了」+「我说分条发她就得当场改」。
 * 出门前的最后一道整形：按当时生效的开关决定拆不拆、几条、要不要留句号。
 */
export function shapeBubbles(texts, { db = null, now = Date.now() } = {}) {
  let o = {};
  try {
    // 同步读开关（overrides 是纯文件读，没副作用）
    const fsx = fs;
    const j = JSON.parse(fsx.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'state', 'overrides.json'), 'utf8'));
    for (const [k, it] of Object.entries(j.items || {})) {
      if (it.until && now > it.until) continue;
      o[k] = it.value;
    }
  } catch { o = {}; }
  const split = Boolean(o.splitBubbles);
  const maxB = Math.max(1, Math.min(6, Number(o.bubbleMax) || 4));
  const terse = Boolean(o.terse);

  let arr = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t ?? '').trim()).filter(Boolean);

  if (!split) {
    arr = fitRhythm(arr, humanBaseline(db));
  } else {
    // 一句话一个气泡：段落各占一条；一段太长才按句末切成两条（最多 maxB 条）
    const outB = [];
    for (const t of arr) {
      const plainAll = t.replace(/[。]+/g, '').trim();
      if (!plainAll) continue;
      const parts = plainAll.split(/(?<=[！？!?…；;])\s*|\s{2,}/).map((s) => s.trim()).filter(Boolean);
      if (plainAll.length <= 34 || parts.length <= 1) { outB.push(plainAll); continue; }
      // 太长：按句子对半分成两条，别一口气塞
      const mid = Math.ceil(parts.length / 2);
      outB.push(parts.slice(0, mid).join(''));
      outB.push(parts.slice(mid).join(''));
    }
    arr = outB.slice(0, maxB);
  }

  const avoidPeriod = Boolean(o.avoidPeriod);
  const noExplain = Boolean(o.noExplain);
  arr = arr
    .map((t) => {
      let x = t;
      if (avoidPeriod) x = x.replace(/。/g, split ? '' : '，');
      if (terse && x.length > 30) {
        // 2026-12-05 体检 bug 16a：原来切到 30 字后找不到逗号就硬砍在中间（半句话）。
        // 现在只在逗号/顿号/句末/空格处切；找不到就不切，宁长一句也不说半句。
        const cut = x.slice(0, 30);
        const p = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'), cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf(' '));
        if (p > 10) x = x.slice(0, p);
      }
      if (noExplain) {
        // 2026-12-05 体检 bug 16b：原来把「所以/因此/也就是说」后面**整句**删掉，
        // 那句往往才是要说的内容。现在只把连接词换成逗号，内容留着。
        x = x
          .replace(/^(因为|之所以|原因是|之所以会|主要是)[，,\s]*/, '')
          .replace(/([，,])\s*(所以|因此|也就是说|换句话说)\s*/g, '$1');
      }
      return x.trim();
    })
    .filter(Boolean);
  return arr.length ? arr.slice(0, maxB) : (Array.isArray(texts) ? texts : []).filter(Boolean);
}

export function setMouthEnabled(v) { __enabled = Boolean(v); }
export function mouthEnabled() { return __enabled; }

function readLog() {
  try { return JSON.parse(fs.readFileSync(LOG, 'utf8')); } catch { return { day: '', calls: 0, changed: 0, kept: 0, samples: [] }; }
}
function writeLog(j) {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.writeFileSync(LOG, JSON.stringify(j, null, 2), 'utf8');
  } catch {}
}
function today() {
  const d = new Date(Date.now() + 8 * 3600e3);
  return d.toISOString().slice(0, 10);
}

// ── 尺子 ─────────────────────────────────────────────────────────────
const META_OPEN = /^(这话我认|你说得对|我认了?|认了|懂了|行吧|好吧|嗯，你说得对)/;
const SELF_EXPLAIN = /(我(先前|原来|以前|之前|本来|当时)|那股|心里那点|这么顺|这句太齐)/;
const RESOLVE = /(那就从|从明天|以后我|我这就去|我会|我要开始|接下来我)/;
const TECH = /(补丁|插件|日志|接口|报错|配置|端口|版本|缓存|脚本|数据库|进程|参数|提示词)/;
const BOOKISH = /(而且|因此|所以我觉得|不过话说回来|其实我觉得|总的来说|换句话说|首先|其次)/;

export function humanBaseline(db) {
  try {
    // 2026-11-29：尺子只量「他本人」的话（以前混了弹幕和评论），并带上他的节奏
    const rows = db.prepare(
      "SELECT text FROM humanline WHERE platform='qq' AND who LIKE '主人%' AND length(text) BETWEEN 2 AND 80 ORDER BY id DESC LIMIT 1500"
    ).all();
    const lens = rows.map((r) => String(r.text || '').replace(/\s/g, '').length).filter((n) => n > 0);
    if (!lens.length) return { n: 0, avgChars: 15, medChars: 11, q3: 19, noPunct: 0.56, comma: 0.4, period: 0.04 };
    lens.sort((a, b) => a - b);
    const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
    const list = rows.map((r) => String(r.text || ''));
    const rate = (re) => Math.round((list.filter((t) => re.test(t)).length / list.length) * 100) / 100;
    return {
      n: lens.length,
      avgChars: Math.round(avg * 10) / 10,
      medChars: lens[Math.floor(lens.length / 2)],
      q3: lens[Math.floor(lens.length * 0.75)],
      noPunct: rate(/^[^，。？！,.?!]*$/),
      comma: rate(/[，,]/),
      period: rate(/[。]/),
    };
  } catch {
    return { n: 0, avgChars: 15, medChars: 14, q3: 24 };
  }
}

// 给一句话打分：0 像真人，1 像模板。纯规则，不花钱。
export function scoreLine(text, base = { avgChars: 15, q3: 24 }) {
  const t = String(text || '').trim();
  const body = t.replace(/\s/g, '');
  const chars = body.length;
  const reasons = [];
  let s = 0;

  // 长：真人中位 10 字、3/4 分位 17 字。她是它的三倍多，这是最大的一处不像人。
  const q3 = base.q3 || 17;
  if (chars > q3 * 2.5) { s += 0.42; reasons.push('太长'); }
  else if (chars > q3 * 1.6) { s += 0.3; reasons.push('太长'); }
  else if (chars > q3) { s += 0.14; reasons.push('偏长'); }

  const sentences = (t.match(/[。！？!?…]/g) || []).length;
  if (sentences >= 3) { s += 0.25; reasons.push('句子太多'); }
  else if (sentences === 2) { s += 0.12; reasons.push('两句'); }

  if (META_OPEN.test(t)) { s += 0.3; reasons.push('元评论开头'); }
  if (SELF_EXPLAIN.test(t)) { s += 0.25; reasons.push('自我剖析'); }
  if (RESOLVE.test(t)) { s += 0.18; reasons.push('表决心'); }
  if (TECH.test(t)) { s += 0.2; reasons.push('技术词'); }
  if (BOOKISH.test(t)) { s += 0.18; reasons.push('书面语'); }

  const commas = (t.match(/[，,、]/g) || []).length;
  if (chars >= 10 && commas / chars > 0.09) { s += 0.1; reasons.push('逗号密'); }

  return { score: Math.min(1, Math.round(s * 100) / 100), chars, reasons };
}

// ── 改写层 ───────────────────────────────────────────────────────────
const REWRITE_SYS = [
  '你在替一个人改她刚要说出口的一句话，让它更像人随口说的。',
  '硬规矩：只许删词、删半句、调顺序。不许加任何新内容、不许换意思、不许添语气词凑数。',
  '改完必须比原文短。原文的意思是判断和态度，要留着。',
  '只输出改完的那一句，不加引号、不加解释、不加序号。',
].join('\n');

function tooDifferent(a, b) {
  const A = a.replace(/\s/g, '');
  const B = b.replace(/\s/g, '');
  if (!B) return true;
  if (B.length > A.length + 1) return true;          // 变长了
  if (B.length < Math.max(4, A.length * 0.35)) return true; // 砍太狠
  const setB = new Set(B.split(''));
  let hit = 0;
  for (const ch of new Set(A.split(''))) if (setB.has(ch)) hit += 1;
  const overlap = hit / new Set(A.split('')).size;
  if (overlap < 0.4) return true;                    // 换了个意思
  return false;
}

function fastKey() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(HOME, 'fish-soul-config.json'), 'utf8'));
    return String(c?.embedding?.apiKey ?? '').trim();
  } catch { return ''; }
}

// 改写走百炼 qwen-flash：同样一句 0.5 秒，主模型（带推理）要 6~8 秒——放在发送路径上等不起。
export async function fastChat(system, user, { maxTokens = 200, timeoutMs = 8000 } = {}) {
  const key = fastKey();
  if (!key) return { ok: false, error: 'no-key' };
  const r = await fetch('https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model: 'qwen-flash',
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      max_tokens: maxTokens,
      temperature: 0.4,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) return { ok: false, error: 'http ' + r.status };
  const j = await r.json();
  const text = String(j?.choices?.[0]?.message?.content ?? '').trim();
  return { ok: text.length > 0, text, error: text ? '' : 'empty' };
}

let __webCache = { at: 0, lines: [] };

/** 2026-11-29 他第 6 条：语料库里现在有贴吧「开智的鱼」的真话，拿几条口气给她当参照。 */
export function webStyle(db, n = 3) {
  try {
    const now = Date.now();
    if (!__webCache.lines.length || now - __webCache.at > 10 * 60_000) {
      const rows = db.prepare("SELECT text FROM humanline WHERE platform='web' ORDER BY RANDOM() LIMIT 30").all();
      __webCache = { at: now, lines: rows.map((r) => String(r.text || '').trim()).filter((t) => t.length >= 4 && t.length <= 60) };
    }
    if (!__webCache.lines.length) return [];
    const out = [];
    for (let i = 0; i < n && i < __webCache.lines.length; i += 1) {
      out.push(__webCache.lines[(Math.floor(Math.random() * __webCache.lines.length) + i) % __webCache.lines.length]);
    }
    return [...new Set(out)];
  } catch { return []; }
}

export async function rewriteLine(text, { base, session, samples = [] } = {}) {
  const before = String(text || '').trim();
  if (!before) return before;
  let sys = REWRITE_SYS;
  if (Array.isArray(samples) && samples.length) {
    sys += '\n\n别人平时说话是这个样子（只学口气：短、直、带点情绪、不解释；不许照抄内容）：\n' + samples.map((s) => '- ' + s).join('\n');
  }
  const user = '原句：' + before;
  let r = await fastChat(sys, user).catch((e) => ({ ok: false, error: e.message }));
  if (!r.ok) {
    // 百炼不通才退回主模型（慢，但不至于没尺子）
    r = await chat({ messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], maxTokens: 200, temperature: 0.4, timeoutMs: 15000 });
    r = { ok: Boolean(r.ok), text: String(r.text || ''), error: r.error ?? '' };
  }
  if (!r.ok) return before;
  let out = String(r.text || '').trim().replace(/^["“「']|["”」']$/g, '').trim();
  out = out.replace(/^(改后|改写后|句子)[：:]\s*/, '');
  if (!out) return before;
  if (tooDifferent(before, out)) return before;
  if (META_OPEN.test(out) && !META_OPEN.test(before)) return before;
  return out;
}

// 对一批气泡跑尺子；命中就改，改坏就原样
export async function polishReplies(texts, { db, where = '', session } = {}) {
  const arr = Array.isArray(texts) ? texts.slice() : [];
  if (!arr.length) return arr;
  if (!__enabled) return arr;
  let base = { avgChars: 15, q3: 24 };
  try { base = humanBaseline(db); } catch {}
  const samples = db ? webStyle(db, 3) : [];

  const log = readLog();
  if (log.day !== today()) { log.day = today(); log.calls = 0; log.changed = 0; log.kept = 0; log.samples = []; }

  for (let i = 0; i < arr.length; i += 1) {
    const t = arr[i];
    const sc = scoreLine(t, base);
    if (sc.score < FLAG_AT) continue;
    if (log.calls >= CALLS_TODAY_MAX) break;
    log.calls += 1;
    let out = t;
    try {
      // 2026-11-29 他要的：「按语料里的吐字逻辑重构整句」，不是删词
      const R = await import('./reword.mjs');
      out = await R.rewordLine(t, { db });
    } catch {
      out = t;
    }
    if (out === t) {
      try {
        out = await rewriteLine(t, { base, session, samples });
      } catch {
        out = t;
      }
    }
    if (out !== t) {
      log.changed += 1;
      if (log.samples.length < 40) log.samples.push({ at: Date.now(), where, score: sc.score, before: t, after: out });
      arr[i] = out;
    } else {
      log.kept += 1;
    }
  }
  writeLog(log);
  return arr;
}

export function mouthReport() {
  const log = readLog();
  return { ...log, samples: (log.samples || []).slice(-10) };
}

export function mouthStats(log = readLog()) {
  const total = (log.changed || 0) + (log.kept || 0);
  return {
    calls: log.calls || 0,
    changed: log.changed || 0,
    kept: log.kept || 0,
    keptRate: total ? Math.round(((log.kept || 0) / total) * 100) : 0,
  };
}


