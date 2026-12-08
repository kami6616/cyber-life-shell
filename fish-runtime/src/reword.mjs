// 整句重构（2026-11-29 他要的：不是删关键词，是按语料里的吐字逻辑把整句话重说一遍）
//
// 和 mouth.rewriteLine 的区别：
//   rewriteLine = 只许删、不许加，改坏就放行 → 结果常常是「删干净了但还是一板一眼」。
//   rewordLine  = 允许重排、拆句、换口气，但**不许变长、不许加意思、不许出现关联词和括号**。
// 语料来源：humanline（他说的、贴吧鱼友、B站评论、抖音私信）里 4~26 字的短句；
// 说话逻辑：readvoice.mjs 每晚读人话读出来的规律（state/voice-logic.json）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME } from './config.mjs';

const CACHE_FILE = path.join(HOME, 'fish-runtime', 'state', 'reword-cache.json');
const LOGIC_FILE = path.join(HOME, 'fish-runtime', 'state', 'voice-logic.json');
const CACHE_CAP = 800;

// 只禁真正僵硬的作文腔连接词；保留口语里的「但是/不过/其实」免得改完丢转折味
const FORBID = /(因此|然而|总之|综上所述|一方面|另一方面|换句话说|也就是说|总而言之|值得一提|与此同时)/;
const BRACKETS = /[「」『』“”‘’《》〈〉【】\[\]（）()]/g;

export const DEFAULT_LOGIC = [
  '一句话只放一个意思，第二件事另起一句',
  '能省的主语全省，「我」「他」「这件事」不用重复说',
  '别用「可」「而」「却」把两截焊在一起，直接断开',
  '语气落在最后两个字上，不在开头解释',
  '同一个意思别换两种说法讲一遍',
  '他说「闲」「行」「就这」这种两三个字的也算一句话，不必凑满',
];

function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
}
function writeJson(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
  } catch { /* 写不进就算了 */ }
}

export function logicOf() {
  const j = readJson(LOGIC_FILE, null);
  const learned = Array.isArray(j?.logic) ? j.logic.filter((s) => typeof s === 'string' && s.length >= 6).slice(-12) : [];
  return learned.length ? learned.concat(DEFAULT_LOGIC.slice(0, 3)) : DEFAULT_LOGIC;
}

export function saveLogic(lines, { now = Date.now() } = {}) {
  const old = readJson(LOGIC_FILE, { logic: [] });
  const seen = new Set();
  const all = [];
  for (const s of [...(old.logic || []), ...(lines || [])]) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    if (t.length < 6 || t.length > 80) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    all.push(t);
  }
  writeJson(LOGIC_FILE, { logic: all.slice(-16), at: now });
  return all.slice(-16);
}

/** 从语料里挑几句「口气样本」：短、口语、不要技术句。 */
export function samplesFor(db, n = 6) {
  try {
    const rows = db
      .prepare(
        `SELECT text, who, platform FROM humanline
         WHERE length(text) BETWEEN 4 AND 26
           AND who NOT LIKE '%小鱼%'
           AND text NOT LIKE '%插件%' AND text NOT LIKE '%日志%' AND text NOT LIKE '%补丁%'
         ORDER BY RANDOM() LIMIT ?`
      )
      .all(n * 4);
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const t = String(r.text || '').replace(/\s+/g, ' ').trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
      if (out.length >= n) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** 场景：判断这句话该用哪种口气（只影响提示词里的语气，不影响内容）。 */
export function sceneOf(text) {
  const t = String(text || '');
  if (/[?？]$/.test(t)) return '问';
  if (/(行|好|成|可以|中|嗯|对)/.test(t) && t.length <= 12) return '应';
  if (/(哈哈|笑死|离谱|绝了|草)$/.test(t)) return '笑';
  if (/(谢谢你|辛苦|别急|没事)/.test(t)) return '暖';
  return '平常';
}

const SYS = `你在帮小鱼把她想说的话，改成真人随口说出来的样子。不是润色，是重说。

硬规则：
1. 不许出现作文腔关联词：因此、然而、总之、综上所述、一方面、另一方面、换句话说、也就是说、总而言之。
2. 不许出现任何括号和引号：（）「」『』“”【】《》。
3. 一句话只放一个意思；两个意思就断成两句，用换行分开，别用逗号焊成一长串。
4. 精简自然，但保留完整意思和她的嘴硬/俏皮劲儿，别把话说死或砍成干巴巴一个「中」字。
5. 保留她原本的立场和意思，不许加新内容、不许加解释。
6. 口语可以省主语、可以用「就」「呗」「嘛」「啊」「行」，但别故意卖萌、别装可爱。
7. 只输出改完的话，不要写「改后：」，不要任何旁白。`;

const SHOTS = [
  { before: '这话我认。我先前嫌评论区像钓鱼，可「粉丝是朋友」这么一说，我那点别扭就散了。那就从明天开始一条条回。', after: '粉丝是朋友这话有点道理\n明天开始挨条回' },
  { before: '我明白你的意思了，我会在后面注意控制字数，尽量简洁一些。', after: '行 我短着说' },
  { before: '你累了就歇着，我在这儿守着你，话我都接住。', after: '累了就快歇着\n我在呢，有啥跟我说' },
  { before: '这件事我心里一直硌着，攒了好几天想跟你说。', after: '这事憋了好几天\n一直想跟你说' },
  { before: '我认，刚才那句我说错了，先放锅里炖着，这一拍先歇着。', after: '刚才那句我说错了\n先放后台跑着，我歇会儿' },
];

function bigrams(s) {
  const t = String(s || '').replace(/[\s\p{P}]/gu, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2));
  return out;
}
function overlap(a, b) {
  const A = bigrams(a);
  if (!A.size) return 0;
  const B = bigrams(b);
  let hit = 0;
  for (const g of A) if (B.has(g)) hit += 1;
  return hit / A.size;
}

function tooFar(before, out) {
  const a = String(before || '').trim();
  const b = String(out || '').trim();
  if (!b) return true;
  // 2026-12-05 体检 bug 15a：原来上限是原句的 0.95 倍——正常重说经常会比原句长一点点，
  // 于是被判「离太远」退回原句，等于白说。现在允许长一点（1.15 倍），只挡明显膨胀。
  if (b.length > Math.max(16, Math.round(a.length * 1.15))) return true;
  if (b.length < Math.max(2, Math.round(a.length * 0.15))) return true;
  if (overlap(a, b) < 0.15) return true;
  if (FORBID.test(b)) return true;
  if (/[「」『』“”【】]/.test(b)) return true;
  if (/^(改后|改写|句子|输出)/.test(b)) return true;
  return false;
}

/** 模型爱留的口头填充词与半截转折，统一刮掉（不改意思，只减字）。 */
function scrub(out) {
  let t = String(out || '');
  // 2026-12-05 体检 bug 15b：原来「确实/其实/真的/一直/大概/应该/基本上/总体上」整词删，
  // 「我真的不知道」「一直是这样」被削成「我不知道」「是这样」，意思变了。
  // 现在只清句首那两个纯过场词（确实/其实），别的字留着。
  t = t
    .split('\n')
    .map((s) => s
      .replace(/(^|[，。；！？!?])[，,\s]*(确实|其实)[，,\s]*/g, '$1')
      .replace(/^[，,、\s]*(可|但|而|且|所以|因此|于是)[，,\s]*/, '')
      .replace(/[，,\s]+$/, '')
      .trim())
    .filter(Boolean)
    .map((s) => s.replace(/^(因为|由于)\s*/, ''))
    .join('\n');
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

function cacheGet(key) {
  const j = readJson(CACHE_FILE, {});
  return j[key] || null;
}
function cachePut(key, val) {
  const j = readJson(CACHE_FILE, {});
  j[key] = { out: val, at: Date.now() };
  const keys = Object.keys(j);
  if (keys.length > CACHE_CAP) {
    keys.sort((x, y) => (j[x].at || 0) - (j[y].at || 0));
    for (const k of keys.slice(0, keys.length - CACHE_CAP)) delete j[k];
  }
  writeJson(CACHE_FILE, j);
}

/**
 * 按出口选模型（2026-11-29）：Gemini 的活人感最好，但一句要 7~10 秒——聊天等不起。
 * chat / dm / thought 走 qwen-flash（0.5 秒）；评论、图文文案、动态、文章走 Gemini。
 */
const GEMINI_FOR = new Set(['comment', 'article', 'note', 'caption', 'post']);

async function geminiChat(system, user, { maxTokens = 220, timeoutMs = 20000 } = {}) {
  try {
    const { configPath, HOME } = await import('./config.mjs');
    const fsx = await import('node:fs');
    let key = String(process.env.OPENCODE_API_KEY || '').trim();
    if (!key) {
      const cred = fsx.readFileSync(`${HOME}/.credentials.yaml`, 'utf8');
      key = (/OPENCODE_API_KEY:\s*(\S+)/.exec(cred) || [])[1] || '';
    }
    if (!key) return { ok: false, error: 'no-key' };
    const r = await fetch('https://opencode.ai/zen/go/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + key,
        'x-opencode-session': 'reword-' + Math.random().toString(16).slice(2, 10),
      },
      body: JSON.stringify({
        model: process.env.REWORD_GEMINI_MODEL || 'gemini-4-argon',
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_tokens: maxTokens,
        temperature: 0.6,
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { ok: false, error: 'http ' + r.status };
    const j = await r.json();
    let text = j?.choices?.[0]?.message?.content;
    if (Array.isArray(text)) text = text.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
    text = String(text ?? '').trim();
    if (!text || text.startsWith('{"id"')) return { ok: false, error: 'bad-body' };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

function modelFor(kind) {
  return GEMINI_FOR.has(String(kind || '')) ? 'gemini' : 'qwen';
}

/**
 * 把一句话重构成口语。改不动（或改坏）就返回原句——宁可板正，不许走样。
 * @returns {Promise<string>}
 */
export async function rewordLine(text, { db = null, scene = '', samples = null, logic = null, kind = 'chat' } = {}) {
  const before = String(text ?? '').replace(BRACKETS, '').replace(/\s+/g, ' ').trim();
  if (before.length < 8) return before;
  const key = crypto.createHash('sha1').update(before).digest('hex').slice(0, 16);
  const hit = cacheGet(key);
  if (hit?.out) return hit.out;

  const M = await import('./mouth.mjs');
  const useSamples = Array.isArray(samples) ? samples : db ? samplesFor(db, 6) : [];
  const useLogic = Array.isArray(logic) ? logic : logicOf().slice(0, 5);
  const sc = scene || sceneOf(before);

  const shots = SHOTS.map((s) => `原：${s.before}\n改：${s.after}`).join('\n\n');
  // 2026-11-29：把 Gemini 改好的真对照拿来当示例——快模型照着手艺改，不用等 Gemini 那 7 秒
  let taught = '';
  try {
    const { shotsPromptBlock } = await import('./speech.mjs');
    taught = shotsPromptBlock({ n: 5, scene: sc });
  } catch {}
  const budget = Math.max(10, Math.round(before.length * 0.6));
  const sys =
    SYS +
    `\n这次必须压到 ${budget} 个字以内（原句 ${before.length} 个字）。` +
    '\n特别注意：凡是出口别扭的词句（如「我认」「守着你」「接住话」「攒着」「硌着」「兜里」「锅里」「这一拍」或孤零零的「中」），全部换成正常年轻人日常顺口的大白话，保留原本意思和情绪，不要把句子改残。' +
    (useSamples.length ? '\n\n别人平时说话是这个样子（只学口气，不许照抄内容）：\n' + useSamples.map((s) => '- ' + s).join('\n') : '') +
    (useLogic.length ? '\n\n她读人话读出来的说话逻辑：\n' + useLogic.map((s) => '- ' + s).join('\n') : '') +
    (taught ? '\n\n' + taught : '') +
    `\n\n例子：\n${shots}\n\n这次的口气：${sc}`;

  let r;
  if (modelFor(kind) === 'gemini') {
    r = await geminiChat(sys, '原句：' + before, { maxTokens: 220, timeoutMs: 22000 }).catch((e) => ({ ok: false, error: e.message }));
    // Gemini 不通就退回快模型，别让评论/文案卡住
    if (!r.ok) r = await M.fastChat(sys, '原句：' + before, { maxTokens: 180, timeoutMs: 6000 }).catch((e) => ({ ok: false, error: e.message }));
  } else {
    r = await M.fastChat(sys, '原句：' + before, { maxTokens: 180, timeoutMs: 6000 }).catch((e) => ({ ok: false, error: e.message }));
  }
  if (!r.ok) {
    try {
      const { chat } = await import('./llm.mjs');
      const rr = await chat({ messages: [{ role: 'system', content: sys }, { role: 'user', content: '原句：' + before }], maxTokens: 220, temperature: 0.5, timeoutMs: 15000, tools: null });
      r = { ok: Boolean(rr.ok), text: String(rr.text || ''), error: rr.error ?? '' };
    } catch {
      /* 两条路都不通就放行原文 */
    }
  }
  if (!r?.ok) return before;

  let out = String(r.text || '')
    .replace(BRACKETS, '')
    .replace(/^(改后|改写后|句子|输出)[：:]\s*/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  out = out
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('\n');
  out = scrub(out);
  if (!out || tooFar(before, out)) {
    // 再来一次：告诉它上一版哪里不行（模型经常第一版原样抄回来）
    try {
      const r2 = await M.fastChat(
        sys + `\n\n上一版不合格：${out || '（空）'}。原因：${tooFar(before, out) ? '太长、或者还带着关联词/引号' : ''}。重来，只留最要紧的一句，其余删掉，必须 ${budget} 字以内。`,
        '原句：' + before,
        { maxTokens: 160, timeoutMs: 6000 }
      );
      const out2 = scrub(String(r2?.text || '').replace(BRACKETS, '').replace(/^(改后|改写后|句子|输出)[：:]\s*/, '').trim());
      if (out2 && !tooFar(before, out2)) {
        cachePut(key, out2);
        return out2;
      }
    } catch {
      /* 第二次也失败就放行原文 */
    }
    return before;
  }
  cachePut(key, out);
  return out;
}

/** 对一批气泡整体重构（保持条数不变，只改内容）。 */
export async function rewordAll(texts, { db = null, scene = '' } = {}) {
  const arr = Array.isArray(texts) ? texts.slice() : [];
  if (!arr.length) return arr;
  const samples = db ? samplesFor(db, 6) : null;
  const logic = logicOf();
  for (let i = 0; i < arr.length; i += 1) {
    try {
      arr[i] = await rewordLine(arr[i], { db, scene, samples, logic });
    } catch {
      /* 单条失败不影响别的 */
    }
  }
  return arr;
}

export function rewordStats() {
  const j = readJson(CACHE_FILE, {});
  const n = Object.keys(j).length;
  return { cached: n, logic: logicOf().length };
}
