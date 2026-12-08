const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HOME } from './config.mjs';
import { threadStats } from './books.mjs';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { fastChat } from './mouth.mjs';
import { splitHuman } from './harvest.mjs';

// 说话体检（2026-11-27，看了别人那套「每天 21:55 量句长标点、跟真人基线比」）
//
// 不写「风格画像」那种 220 字的大段（提示词已经快九千字，再加一段只会变成套话），
// 只算三组数字：她 / 他（真人原话库）/ 差多少 —— 差得明显的那几条，变成明天她自己看得见的一句话。

export const SPEECH_FILE = path.join(HOME, 'fish-runtime', 'state', 'speech.json');
const SOUL_DB = (__CYBER_HOME + '/fish-soul/soul.db');

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function stripDecor(s) {
  return String(s ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // 表情包 markdown
    .replace(/\[[^\]]{1,8}\]/g, '')      // [表情] 之类
    .replace(/\s+/g, ' ')
    .trim();
}

function sentences(s) {
  return String(s)
    .split(/[。！？!?…；;\n]+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
}

/** 一组文本的四个指标 */
export function metricsOf(texts) {
  const list = (texts || []).filter((s) => String(s ?? '').trim().length > 0);
  if (list.length === 0) return null;
  let chars = 0;
  let sents = 0;
  let punct = 0;
  let q = 0;
  let ex = 0;
  let bubbles = 0;
  for (const t of list) {
    // 一条日志里可能塞了好几段（她分条发的时候按换行拆：一个换行 = 一个气泡）
    const bubblesOf = String(t).split(/\n+/).map((x) => stripDecor(x)).filter((x) => x.length > 0);
    for (const b of bubblesOf.length > 0 ? bubblesOf : [t]) {
      bubbles += 1;
      chars += b.length;
      const ss = sentences(b);
      sents += Math.max(1, ss.length);
      punct += (b.match(/[，、；：…—]/g) || []).length;
      if (/[？?]/.test(b)) q += 1;
      if (/[！!]/.test(b)) ex += 1;
    }
  }
  return {
    n: bubbles,
    avgBubble: Number((chars / bubbles).toFixed(1)),
    avgSentence: Number((chars / sents).toFixed(1)),
    sentencesPerBubble: Number((sents / bubbles).toFixed(2)),
    punctPer100: Number(((punct / Math.max(1, chars)) * 100).toFixed(1)),
    questionRate: Number((q / bubbles).toFixed(2)),
    exclaimRate: Number((ex / bubbles).toFixed(2)),
  };
}

function herRecentLines(db, days = 7, limit = 800) {
  try {
    return db
      .prepare("SELECT text FROM behavior_log WHERE kind='sent' AND at >= ? AND text != '' ORDER BY at DESC LIMIT ?")
      .all(Date.now() - days * 86400_000, limit)
      .map((r) => String(r.text));
  } catch {
    return [];
  }
}

function humanBaseline(limit = 800) {
  try {
    const db = new DatabaseSync(SOUL_DB, { readOnly: true });
    const rows = db.prepare("SELECT text FROM imitation WHERE quality='good' AND length(text) BETWEEN 5 AND 40 ORDER BY RANDOM() LIMIT ?").all(limit);
    db.close();
    return rows.map((r) => String(r.text));
  } catch {
    return [];
  }
}

/** 差得明显的那几条 → 一句人话（明天她自己在提示词里看见） */
function gapsOf(mine, base) {
  if (!mine || !base) return [];
  const out = [];
  const cmp = (label, a, b, unit, lowHint, highHint, tol = 0.25) => {
    if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return;
    const ratio = a / b;
    if (ratio < 1 - tol) out.push({ label, mine: a, base: b, unit, hint: lowHint });
    else if (ratio > 1 + tol) out.push({ label, mine: a, base: b, unit, hint: highHint });
  };
  cmp('一气泡几个字', mine.avgBubble, base.avgBubble, '字', '我回话太短了，一句就掐断，他得追着问', '我一口气塞太多，正常人一条不写这么长');
  cmp('一句几个字', mine.avgSentence, base.avgSentence, '字', '我句子太碎，逗号都省了', '我句子太长，一口气读不完');
  cmp('百字逗号', mine.punctPer100, base.punctPer100, '个', '我断句太齐，全是句号', '我逗号太多，喘不上气');
  cmp('问句率', mine.questionRate, base.questionRate, '', '我光答不问，话都停在我这边', '我问得太多，像在查岗');
  return out;
}

export function readSpeech() {
  try {
    return JSON.parse(fs.readFileSync(SPEECH_FILE, 'utf8'));
  } catch {
    return null;
  }
}

/** 八股率：元评论开头 / 心路自述 / 表决心 / 三段以上 —— 每天量一次，看有没有真降 */
const BAGU_META = /^(这话我认|这话在理|你说得对|说得对|说得在理|是这个理|我明白了|我懂你意思|懂了|我认|认了|行吧|好吧)/;
const BAGU_SELF = /我(先前|原来|以前|之前|本来|当时)|那股|心里那点|端着了/;
const BAGU_PLEDGE = /^(那就|从明天|以后|下次|我以后|我会|我保证)/;

export function baguStats(db = null, days = 7) {
  let conn = db;
  let opened = null;
  try {
    if (!conn) { opened = new DatabaseSync(SOUL_DB, { readOnly: true }); conn = opened; }
    const rows = conn
      .prepare("SELECT text FROM behavior_log WHERE kind='sent' AND at > ?")
      .all(Date.now() - days * 86400_000);
    let n = 0, meta = 0, self = 0, pledge = 0, multi = 0;
    for (const r of rows) {
      const t = String(r.text || '').trim();
      if (!t || t.startsWith('[')) continue;
      n += 1;
      const paras = t.split('\n').map((s) => s.trim()).filter(Boolean);
      if (BAGU_META.test(paras[0] || '')) meta += 1;
      if (paras.length >= 2 && BAGU_SELF.test(t)) self += 1;
      if (BAGU_PLEDGE.test(paras[paras.length - 1] || '')) pledge += 1;
      if (paras.length >= 3) multi += 1;
    }
    const p = (x) => (n === 0 ? 0 : Math.round((x / n) * 100));
    return { n, metaPct: p(meta), selfPct: p(self), pledgePct: p(pledge), multiPct: p(multi) };
  } catch {
    return null;
  } finally {
    try { opened?.close(); } catch {}
  }
}

/** 体检一次，落盘 */
export function runSpeechCheck({ db = null, now = Date.now(), days = 7 } = {}) {
  let conn = db;
  let opened = null;
  try {
    if (!conn) { opened = new DatabaseSync(SOUL_DB, { readOnly: true }); conn = opened; }
    const mine = metricsOf(herRecentLines(conn, days));
    const base = metricsOf(humanBaseline());
    if (!mine || !base) return { ok: false, why: '样本不够' };
    const gaps = gapsOf(mine, base);
    const bagu = baguStats(conn, days);
    // 念头复读：同一件事 24 小时内被想了三次以上，说明它在她那儿没推进（2026-11-28）
    let threads = null;
    try { threads = threadStats(now, 24); } catch {}
    const rec = { at: now, day: dayKey(now), days, mine, base, gaps, bagu, threads };
    fs.mkdirSync(path.dirname(SPEECH_FILE), { recursive: true });
    fs.writeFileSync(SPEECH_FILE, JSON.stringify(rec, null, 1), 'utf8');
    return { ok: true, ...rec };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e) };
  } finally {
    try { opened?.close(); } catch {}
  }
}

/** 进提示词：最多两条最明显的偏差 + 一句对照（当天有效，陈旧就不说了） */
export function speechLines(now = Date.now()) {
  try {
    const rec = readSpeech();
    if (!rec || !Array.isArray(rec.gaps) || rec.gaps.length === 0) return [];
    const ageDays = (now - Number(rec.at || 0)) / 86400_000;
    if (!(ageDays <= 3)) return [];
    const top = rec.gaps.slice(0, 2);
    const lines = ['[我说话的样子，对照他真人的样子]'];
    for (const g of top) {
      const m = g.unit ? `${g.mine}${g.unit}` : g.mine;
      const b = g.unit ? `${g.base}${g.unit}` : g.base;
      lines.push(`- ${g.label}：我 ${m}，他那样的真人 ${b} —— ${g.hint}`);
    }
    lines.push('（不是要我照着改，是我自己听出来哪儿不对。）');
    return lines;
  } catch {
    return [];
  }
}

/** 到点该体检了吗：每天 21:55 之后一次 */
export function speechDue(now = Date.now()) {
  const rec = readSpeech();
  const d = new Date(now);
  const today = d.toISOString().slice(0, 10);
  const hm = d.getHours() * 60 + d.getMinutes();
  if (hm < 21 * 60 + 55) return false;
  return String(rec?.day ?? '') !== today;
}

/** 给看板/日志的一句话 */
export function speechSummary(rec) {
  if (!rec?.ok) return '说话体检没跑成';
  const m = rec.mine;
  const b = rec.base;
  const g = rec.bagu ? `；八股率 元评论 ${rec.bagu.metaPct}% / 心路 ${rec.bagu.selfPct}% / 三段 ${rec.bagu.multiPct}%` : '';
  const th = rec.threads && rec.threads.total
    ? `；念头复读 ${rec.threads.total} 件里 ${rec.threads.repeated} 件想超三次（${rec.threads.repeatRate}%）`
    : '';
  return `我一条 ${m.avgBubble} 字 / 他 ${b.avgBubble}；我一句 ${m.avgSentence} / 他 ${b.avgSentence}；百字逗号我 ${m.punctPer100} / 他 ${b.punctPer100}（${rec.gaps.length} 处偏差）${g}${th}`;
}


// ===== 原 humanline.mjs（2026-12-02 并进这里）=====
const __humanline = (() => {
  // 真话库（2026-11-29）
  // 主人问：「有没有记跟她说过话的所有人的真话」。
  // 以前只有 400 条混杂的（314 条 B站弹幕 + 60 条他的聊天 + 26 条贴吧），别人对她说的原话根本没留。
  // 这个模块只干一件事：把「人随口说的那句」存下来，供滤嘴当尺子用。
  // 只存别人的话，不存她自己的；去重；太短的不要（「嗯」「好」没有句法信息）。

  const LIMITS = { minChars: 3, maxChars: 80, keepDays: 400 };

  function ensureTable(db) {
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS humanline (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        who TEXT, platform TEXT, channel_id TEXT, text TEXT, hash TEXT UNIQUE, at INTEGER
      )`);
      db.exec('CREATE INDEX IF NOT EXISTS humanline_at ON humanline(at)');
      db.exec('CREATE INDEX IF NOT EXISTS humanline_who ON humanline(who)');
      return true;
    } catch {
      return false;
    }
  }

  function hashOf(who, text) {
    let h = 2166136261;
    const s = String(who || '') + '|' + String(text || '');
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  /** 记一句别人的真话。她自己说的话会被调用方挡在外面。
   *  2026-12-05：太长的不再整条丢掉，先拆成几句再说（「只要是人话，越多越好」）。 */
  function addLine(db, { who = '', platform = 'qq', channelId = '', text = '', now = Date.now() } = {}) {
    const t0 = String(text || '').trim().replace(/\s+/g, ' ');
    if (t0.length > LIMITS.maxChars) {
      // 拆开收：一句一句进库，能收几条收几条
      let n = 0;
      let last = null;
      for (const line of splitHuman(t0)) {
        const r = addLine(db, { who, platform, channelId, text: line, now });
        if (r?.ok) { n += 1; last = r; }
      }
      return n > 0 ? { ok: true, id: last?.id, split: n } : { ok: false, why: 'length' };
    }
    const t = t0;
    if (t.length < LIMITS.minChars) return { ok: false, why: 'length' };
    if (/^\[CQ:|^https?:\/\//.test(t)) return { ok: false, why: 'cq' };
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(t)) return { ok: false, why: 'no-letter' };
    try {
      ensureTable(db);
      const st = db.prepare('INSERT OR IGNORE INTO humanline (who, platform, channel_id, text, hash, at) VALUES (?,?,?,?,?,?)');
      const r = st.run(String(who).slice(0, 40), String(platform), String(channelId).slice(0, 60), t, hashOf(who, t), now);
      return { ok: r.changes > 0, id: r.lastInsertRowid };
    } catch (e) {
      return { ok: false, why: String(e?.message ?? e).slice(0, 80) };
    }
  }

  function stats(db, { days = 30 } = {}) {
    try {
      const from = Date.now() - days * 86400_000;
      const total = db.prepare('SELECT COUNT(*) AS c FROM humanline WHERE at >= ?').get(from)?.c ?? 0;
      const byWho = db.prepare('SELECT who, COUNT(*) AS c FROM humanline WHERE at >= ? GROUP BY who ORDER BY c DESC LIMIT 10').all(from);
      const byPlat = db.prepare('SELECT platform, COUNT(*) AS c FROM humanline WHERE at >= ? GROUP BY platform').all(from);
      const avg = db.prepare('SELECT AVG(LENGTH(text)) AS a FROM humanline WHERE at >= ?').get(from)?.a ?? 0;
      return { total, byWho, byPlat, avgChars: Math.round(Number(avg) * 10) / 10 };
    } catch {
      return { total: 0, byWho: [], byPlat: [], avgChars: 0 };
    }
  }

  /** 种子式的采样：按人取最近几句，给滤嘴当「另一个人怎么说话」的参照 */
  function sampleByWho(db, who, { limit = 5 } = {}) {
    try {
      return db
        .prepare('SELECT text FROM humanline WHERE who = ? ORDER BY at DESC LIMIT ?')
        .all(String(who), limit)
        .map((r) => r.text);
    } catch {
      return [];
    }
  }

  const HUMANLINE = { LIMITS, DIR: path.join(HOME, 'fish-soul') };

  // ── 以下由 shots.mjs 并入（2026-11-30 查重合并）──
  // 语感对照库：把 Gemini 改好的「原句 → 人话」存起来，给快模型当示例（2026-11-29）

  const FILE = path.join(HOME, 'fish-runtime', 'state', 'reword-shots.json');
  const CAP = 400;

  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (j && Array.isArray(j.items)) return j;
    } catch {}
    return { updatedAt: 0, items: [] };
  }

  function save(db) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1), 'utf8');
    fs.renameSync(tmp, FILE);
  }

  function hash(s) {
    let h = 0;
    const t = String(s || '').replace(/\s+/g, '');
    for (let i = 0; i < t.length; i += 1) h = (h * 31 + t.charCodeAt(i)) | 0;
    return Math.abs(h).toString(36);
  }

  /** 存一组对照；同源句只留最新 */
  function addShot(src, dst, { score = 0, scene = '', by = 'gemini', now = Date.now() } = {}) {
    const s = String(src || '').trim();
    const d = String(dst || '').trim();
    if (s.length < 8 || d.length < 2) return { ok: false, why: '太短' };
    if (d.length > s.length + 1) return { ok: false, why: '变长了' };
    const db = load();
    const id = hash(s);
    db.items = (db.items || []).filter((x) => x.id !== id);
    db.items.push({ id, src: s.slice(0, 160), dst: d.slice(0, 160), score, scene, by, at: now });
    if (db.items.length > CAP) db.items = db.items.slice(-CAP);
    db.updatedAt = now;
    save(db);
    return { ok: true, total: db.items.length };
  }

  /** 挑几组最像当前场景的示例 */
  function pickShots({ n = 5, scene = '', seed = 0 } = {}) {
    const db = load();
    const items = db.items || [];
    if (!items.length) return [];
    const same = scene ? items.filter((x) => x.scene === scene) : [];
    const pool = [...same, ...items.filter((x) => !same.includes(x))];
    const out = [];
    const seen = new Set();
    // 固定顺序打散（不用 Math.random，测试可复现）
    // 2026-12-05 体检 bug 17：原来 `(i*7+seed)%pool.length` 不是排列——池子长度和 7 有公约数时
    // 永远只转到其中一部分，示例池就那么几张。改成带种子的 Fisher-Yates，能走遍全池且可复现。
    let __s = (Number(seed) || 0) >>> 0 || 12345;
    const rnd = () => { __s = (__s * 1664525 + 1013904223) >>> 0; return __s / 4294967296; };
    const idxs = pool.map((_, i) => i);
    for (let i = idxs.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rnd() * (i + 1));
      const t = idxs[i]; idxs[i] = idxs[j]; idxs[j] = t;
    }
    for (const idx of idxs) {
      if (out.length >= n) break;
      const it = pool[idx];
      if (!it || seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
    }
    return out;
  }

  function shotsStats() {
    const db = load();
    const items = db.items || [];
    return { total: items.length, updatedAt: db.updatedAt, by: new Set(items.map((x) => x.by)).size };
  }

  function shotsPromptBlock({ n = 5, scene = '' } = {}) {
    const items = pickShots({ n, scene });
    if (!items.length) return '';
    const lines = items.map((x) => `- 「${x.src}」→「${x.dst.replace(/\n/g, ' / ')}」`);
    return ['下面是我以前那些话被改成的样子，照这个手感改（不是照抄内容）：', ...lines].join('\n');
  }


  return { ensureTable, addLine, stats, sampleByWho, addShot, pickShots, shotsStats, shotsPromptBlock, HUMANLINE };
})();

// ===== 原 readvoice.mjs（2026-12-02 并进这里）=====
const __readvoice = (() => {
  // 每天夜里多一层思考：人说的话是怎么带感情的（2026-11-29 他要的）
  // ——真话/假话/反话/客套/撒娇/抱怨，什么样的话招人喜欢，她自己语库里的话到底是什么。
  // 做法：从真人语料里抽一批，逐条读（便宜的 qwen-flash），再把读出来的规矩交给主模型归成几句能照着用的。

  const DIR = path.join(HOME, 'fish-runtime', 'state');
  const FILE = path.join(DIR, 'voice-notes.json');
  const LOG = path.join(DIR, 'voice-notes.jsonl');
  const LIMITS = { perNight: 10, keepSamples: 120, ruleMax: 6, minChars: 3, maxChars: 90 };

  function load() {
    try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch {}
    return {};
  }
  function save(o) {
    try { mkdirSync(DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(o, null, 2)); } catch {}
  }

  const SYS_READ = [
    '你在读一个人随口说的一句话（聊天里的原话），判断它底下是什么。',
    '只输出 JSON，不要解释，不要代码块。字段：',
    'real: "真"真话 / "假"假话或客套 / "半"半真半掩 / "试"在试探',
    'feel: 一句话说他的情绪（高兴/烦/敷衍/亲近/心虚/想要安慰/逗你/失望/认真…）',
    'device: "直说" / "反话" / "客套" / "撒娇" / "抱怨" / "玩笑" / "试探" / "催" 里选一个',
    'why: 二十字内说清你是怎么读出来的（哪个词、什么句式、有没有省略号问号）',
    'reply: 十五字内，这时候最该接的一句是什么（不是让他满意，是接得对）',
  ].join('\n');

  function pickLines(db, n = LIMITS.perNight, now = Date.now()) {
    const rows = [];
    try {
      const sql = `select text, who, platform from humanline
        where length(text) between ${LIMITS.minChars} and ${LIMITS.maxChars}
          and text not like '%http%' and text not like '%[CQ:%'
        order by random() limit ${Math.max(n * 4, 40)}`;
      for (const r of db.prepare(sql).all()) rows.push({ text: String(r.text), who: String(r.who || ''), platform: String(r.platform || '') });
    } catch {}
    // 尽量不重复读同一句（最近 500 条读过的记在 jsonl 里）
    const done = new Set();
    try {
      for (const line of readFileSync(LOG, 'utf8').split('\n').slice(-800)) {
        if (!line.trim()) continue;
        try { done.add(String(JSON.parse(line).text || '')); } catch {}
      }
    } catch {}
    const out = [];
    for (const r of rows) {
      if (done.has(r.text)) continue;
      out.push(r);
      if (out.length >= n) break;
    }
    // 不够就允许重复
    for (const r of rows) {
      if (out.length >= n) break;
      if (!out.some((x) => x.text === r.text)) out.push(r);
    }
    return out;
  }

  async function readOne(it) {
    const r = await fastChat(SYS_READ, '这句话：' + it.text, { maxTokens: 220, temperature: 0.3, timeoutMs: 12000 });
    if (!r?.ok || !String(r.text || '').trim()) return { ...it, error: '读不出来' };
    let o = null;
    try {
      const m = String(r.text).match(/\{[\s\S]*\}/);
      o = JSON.parse(m ? m[0] : r.text);
    } catch { return { ...it, error: '不是 JSON' }; }
    return {
      ...it,
      real: String(o.real || '').slice(0, 2),
      feel: String(o.feel || '').slice(0, 20),
      device: String(o.device || '').slice(0, 6),
      why: String(o.why || '').slice(0, 40),
      reply: String(o.reply || '').slice(0, 30),
    };
  }

  const SYS_RULES = [
    '下面是今晚从真人聊天里逐条读出来的结果（原话 → 真/假/反话/客套等 → 情绪 → 为什么）。',
    '请归纳成 3~5 条「人说话到底怎么带的感情」的规矩，给她自己照着用。',
    '要求：每条一行，二十到四十字，写成第一人称能直接用的判断句，要具体（带词或句式），不要写「人们常说」「要注意语气」这种空话。',
    '可以带一个反例说明怎么看错。只输出那几行，不要编号以外的解释。',
  ].join('\n');

  /** 第二层：只读「话是怎么说出来的」——省字、搭配、断句，不是读意思。 */
  const SYS_LOGIC = [
    '下面是真人随口说的话。请只看它们在「怎么说」上的习惯，给我 3~4 条能照着改的动作。',
    '要具体到字和位置，例如「主语常省，动作直接开头」「一句话里最多一个转折词，多数干脆不用」「句尾爱用两三个字收（倒装、语气词、短判断）」「并列的事各起一句，不用分号」。',
    '不许写「要自然」「要口语化」这种空话；每条一行，十五到四十字。只输出那几行。',
  ].join('\n');

  /** 今晚读一遍。force=true 忽略「今晚读过了」。 */
  async function readVoices({ db, n = LIMITS.perNight, now = Date.now(), chat, log = () => {}, force = false } = {}) {
    const o = load();
    const day = dayKey(now);
    if (!force && o.lastDay === day) return { ok: true, skipped: '今晚已经读过' };
    const lines = pickLines(db, n, now);
    if (!lines.length) return { ok: false, error: '语料里挑不出话' };
    const reads = [];
    for (const it of lines) {
      const r = await readOne(it);
      reads.push(r);
      try { appendFileSync(LOG, JSON.stringify({ at: now, ...r }) + '\n', 'utf8'); } catch {}
    }
    const ok = reads.filter((r) => !r.error);
    // 归成规矩（主模型一次；失败就保留上一版）
    let rules = o.rules || [];
    if (ok.length >= 4 && typeof chat === 'function') {
      const body = ok.map((r) => `「${r.text}」→ ${r.real}｜${r.feel}｜${r.device}｜${r.why}`).join('\n');
      try {
        const res = await chat({
          messages: [{ role: 'system', content: SYS_RULES }, { role: 'user', content: body }],
          maxTokens: 700, temperature: 0.5,
        });
        if (res?.ok && String(res.text || '').trim()) {
          rules = String(res.text).split('\n').map((s) => s.replace(/^\s*[\d一二三四五]+[.、)]\s*/, '').trim())
            .filter((s) => s.length >= 8 && s.length <= 80).slice(0, LIMITS.ruleMax);
        }
      } catch (e) { log('读话归规矩失败：' + String(e?.message ?? e).slice(0, 80)); }
    }
    const counters = o.counters || {};
    // 2026-11-29 他要的：「把语言库跟每天加一层的思考连一起，推敲说话逻辑、搭配技巧、哪个字该省」
    // 单独再读一层：不是「什么意思」，而是「怎么说出来的」——省字、搭配、断句。
    let logic = o.logic || [];
    if (ok.length >= 4) {
      const body = ok.map((r) => `「${r.text}」`).join('\n');
      try {
        const R = await import('./reword.mjs');
        const fromApi = await (async () => {
          const M = await import('./mouth.mjs');
          return M.fastChat(SYS_LOGIC, body, { maxTokens: 400, timeoutMs: 8000 });
        })();
        if (fromApi?.ok && String(fromApi.text || '').trim()) {
          const got = String(fromApi.text)
            .split('\n')
            .map((s) => s.replace(/^\s*[\d一二三四五六七八九十]+[.、)]\s*/, '').replace(/^[-·*]\s*/, '').trim())
            .filter((s) => s.length >= 6 && s.length <= 80)
            .slice(0, 4);
          if (got.length) logic = R.saveLogic(got, { now });
        }
      } catch (e) { log('读说话逻辑失败：' + String(e?.message ?? e).slice(0, 80)); }
    }
    for (const r of ok) {
      const k = r.device || '其他';
      counters[k] = (counters[k] || 0) + 1;
    }
    const samples = [...(o.samples || []), ...ok].slice(-LIMITS.keepSamples);
    save({ lastDay: day, lastAt: now, rules, logic, samples, counters, total: (o.total || 0) + ok.length });
    log('读了 ' + ok.length + ' 句，规矩 ' + rules.length + ' 条');
    return { ok: true, read: ok.length, failed: reads.length - ok.length, rules, samples: ok.slice(0, 3) };
  }

  /** 一夜最多读一次；21 点后、且今天还没读。 */
  function voiceDue(now = Date.now()) {
    const o = load();
    const day = dayKey(now);
    const h = new Date(now).getHours();
    if (o.lastDay === day) return false;
    return h >= 21 || h < 4;
  }

  /** 提示词：我读出来的说话规矩 + 两个最近的例子。 */
  function spokenNoteLines(now = Date.now()) {
    const o = load();
    const rules = (o.rules || []).slice(0, 5);
    if (!rules.length) return '';
    const lines = ['[我读人话读出来的]', ...rules.map((r) => '· ' + r)];
    const ex = (o.samples || []).slice(-2);
    if (ex.length) {
      lines.push('（最近读的：「' + ex[0].text.slice(0, 24) + '」——' + (ex[0].feel || '?') + '，' + (ex[0].device || '?') + '，' + (ex[0].why || '') + '）');
    }
    lines.push('这些不是要我照着演的规矩，是我听人说话时该有的那点分寸。');
    return lines.join('\n');
  }

  function voiceStats(now = Date.now()) {
    const o = load();
    return { lastDay: o.lastDay || '', total: o.total || 0, counters: o.counters || {}, rules: (o.rules || []).length, samples: (o.samples || []).length };
  }

  return { readVoices, voiceDue, spokenNoteLines, voiceStats };
})();

// ===== 对外导出 =====
export const ensureTable = __humanline.ensureTable;
export const addLine = __humanline.addLine;
export const stats = __humanline.stats;
export const sampleByWho = __humanline.sampleByWho;
export const addShot = __humanline.addShot;
export const pickShots = __humanline.pickShots;
export const shotsStats = __humanline.shotsStats;
export const shotsPromptBlock = __humanline.shotsPromptBlock;
export const HUMANLINE = __humanline.HUMANLINE;
export const readVoices = __readvoice.readVoices;
export const voiceDue = __readvoice.voiceDue;
export const spokenNoteLines = __readvoice.spokenNoteLines;
export const voiceStats = __readvoice.voiceStats;
