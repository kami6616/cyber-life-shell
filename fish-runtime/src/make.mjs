const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
/**
 * 「做东西」——她这一天真的留下一个可以拿得出手的成品。
 *
 * 为什么单独做一个动作：刷、听、想都是**消费**，一天下来只有日志没有东西。
 * 人过日子会留下能给别人看的东西：一段笔记、一篇短评、一个小脚本、一张图、
 * 一份整理好的清单。这里先做最稳的一种——**写一篇短的、真的能读的东西，落盘**。
 *
 * 规矩：
 * - 不让她写"感想/总结/心得"这类空话，必须有具体对象（某条视频、某个梗、某个问题）。
 * - 写完落 `notes/made/<日期>-<slug>.md`，并在 `notes/made.jsonl` 记一行。
 * - 字数 200~900；写不出来就明说"这次没写出来"，不硬凑。
 */
import { challengeOf } from './echo.mjs';
import fs from 'node:fs';
import path from 'node:path';

const HOME = __CYBER_RT;
const MADE_DIR = path.join(HOME, 'notes', 'made');
const INDEX = path.join(HOME, 'notes', 'made.jsonl');

export const MAKE = {
  maxPerDay: 3, // 主人要求浓缩成一两篇就够，绝不一天灌水 24 篇
  minChars: 200,
  maxChars: 900,
  maxTokens: 2600,
};

function dayStr(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function madeToday(now = Date.now()) {
  const day = dayStr(now);
  try {
    const lines = fs.readFileSync(INDEX, 'utf8').trim().split('\n').filter(Boolean);
    return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((x) => x && String(x.day) === day).length;
  } catch { return 0; }
}

function recentSeeds(n = 6) {
  const out = [];
  const grab = (f, key) => {
    try {
      const lines = fs.readFileSync(path.join(HOME, 'notes', f), 'utf8').trim().split('\n').filter(Boolean).slice(-40);
      for (const l of lines) {
        try {
          const j = JSON.parse(l);
          const t = String(j.text ?? j.note ?? j.title ?? '').slice(0, 90);
          if (t) out.push({ kind: key, text: t, at: Number(j.at ?? 0) });
        } catch { /* 坏行跳过 */ }
      }
    } catch { /* 没这个文件 */ }
  };
  grab('learned.jsonl', '学到');
  grab('seen.jsonl', '看见');
  grab('heard.jsonl', '听见');
  return out.sort((a, b) => b.at - a.at).slice(0, n);
}

function recentTitles(n = 8) {
  try {
    const lines = fs.readFileSync(INDEX, 'utf8').trim().split('\n').filter(Boolean).slice(-n);
    return lines.map((l) => { try { return String(JSON.parse(l)?.title || '').trim(); } catch { return ''; } }).filter(Boolean);
  } catch { return []; }
}

function titleTooSimilar(title, prevList) {
  const norm = (s) => String(s || '').replace(/[\s，。！？、：；,.!?:;"'「」（）()《》\-]/g, '');
  const a = norm(title);
  if (a.length < 3) return false;
  for (const prev of prevList) {
    const b = norm(prev);
    if (!b) continue;
    if (a === b || a.includes(b) || b.includes(a)) return true;
    // 2-gram 重叠率过高也算同题
    const set = new Set();
    for (let i = 0; i + 2 <= a.length; i++) set.add(a.slice(i, i + 2));
    let hit = 0;
    for (let i = 0; i + 2 <= b.length; i++) if (set.has(b.slice(i, i + 2))) hit++;
    if (hit / Math.max(1, Math.min(a.length, b.length) - 1) >= 0.6) return true;
  }
  return false;
}

export function makePrompt({ state, seeds, now, avoidTitles = [] }) {
  const when = new Date(now);
  const hhmm = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  const seedText = seeds.length
    ? seeds.map((s, i) => `${i + 1}. （${s.kind}）${s.text}`).join('\n')
    : '（今天还没什么现成的料——那就写一件你自己真正在乎的小事，别编大道理）';
  const avoidText = avoidTitles.length
    ? `\n最近已经写过这些题目，**不许再炒冷饭**：${avoidTitles.map((t) => `《${t}》`).join('、')}\n`
    : '';
  const ch = (() => { try { return challengeOf(state); } catch { return { level: 1, hint: '', basic: '' }; } })();
  return [
    '你现在想留下点什么——不是感想，是一篇别人能读的东西。',
    ch.hint ? `这一档我想写成这样：${ch.hint}${ch.basic || ''}` : '',
    ch.level > 1 ? '（比上一档更进一层：别退回安全的老写法，也别硬撑到写不出。）' : '',
    '',
    `现在是 ${hhmm}。你手上有的料：`,
    seedText,
    avoidText,
    '规矩：',
    '- 挑**一件具体的东西**写，比如某条视频里的一句话、某个梗为什么好笑、一个问题你查到的答案。',
    '- 三百字到一千二百字之间，按上面那一档的深度；宁可短得扎实，不要长得空。开头直接说事，不要「今天我想谈谈」这种开场。',
    '- 不要写感想、总结、鸡汤、鼓励。可以写你的判断、你不服气的地方、你查到的细节。',
    '- 只输出 JSON 一行：{"title":"不超过 16 字","body":"正文"}',
    '- 写不出来或没有新东西可写就回 {"title":"","body":""}，不要硬凑。',
  ].join('\n');
}

export function parseMade(raw) {
  const s = String(raw ?? '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const title = String(j.title ?? '').trim().slice(0, 40);
    const body = String(j.body ?? '').trim();
    if (!title || body.length < MAKE.minChars) return null;
    return { title, body: body.slice(0, MAKE.maxChars * 2) };
  } catch { return null; }
}

function slugify(title) {
  return String(title).replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'note';
}

export async function makeSomething({ state, now = Date.now(), callLlm, session = null }) {
  const day = dayStr(now);
  const today = madeToday(now);
  if (today >= MAKE.maxPerDay) return { ok: false, why: `今天已经写了 ${today} 篇，够了` };
  const seeds = recentSeeds(6);
  const avoidTitles = recentTitles(8);
  const prompt = makePrompt({ state, seeds, now, avoidTitles });
  let raw = '';
  try {
    const res = await callLlm([
      { role: 'system', content: session || '你是小鱼。写东西时用第一人称，句子别齐，具体、有点脾气。' },
      { role: 'user', content: prompt },
    ], { maxTokens: MAKE.maxTokens, temperature: 0.9 });
    // callLlm 可能回纯文本（别的模块那样），也可能回 {ok,text} 这种结果对象——两种都吃
    raw = typeof res === 'string' ? res : String(res?.text ?? res?.content ?? '');
  } catch (e) {
    return { ok: false, why: '模型没接上：' + String(e?.message ?? e).slice(0, 60) };
  }
  const made = parseMade(raw);
  if (!made) return { ok: false, why: '这次没写出来（不是硬凑的那种）' };
  if (titleTooSimilar(made.title, avoidTitles)) {
    return { ok: false, why: `和最近写过的《${made.title}》撞题了，不重复灌水` };
  }
  try {
    fs.mkdirSync(MADE_DIR, { recursive: true });
    const file = path.join(MADE_DIR, `${day}-${slugify(made.title)}.md`);
    const head = `# ${made.title}\n\n> ${day}｜小鱼自己写的第 ${today + 1} 篇\n\n`;
    fs.writeFileSync(file, head + made.body + '\n', 'utf8');
    fs.appendFileSync(INDEX, JSON.stringify({
      day, at: now, title: made.title, chars: made.body.length,
      file: file.replace(/\\/g, '/'), seeds: seeds.slice(0, 3).map((s) => s.text.slice(0, 40)),
    }) + '\n', 'utf8');
    return { ok: true, title: made.title, chars: made.body.length, body: made.body, file: file.replace(/\\/g, '/') };
  } catch (e) {
    return { ok: false, why: '落盘失败：' + String(e?.message ?? e).slice(0, 60) };
  }
}

export function madeLines({ limit = 3, now = Date.now() } = {}) {
  try {
    const lines = fs.readFileSync(INDEX, 'utf8').trim().split('\n').filter(Boolean).slice(-limit);
    return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
      .map((x) => `- ${x.day} 《${x.title}》（${x.chars} 字）`);
  } catch { return []; }
}

export function madeStats() {
  try {
    const lines = fs.readFileSync(INDEX, 'utf8').trim().split('\n').filter(Boolean);
    const rows = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const today = madeToday();
    return { total: rows.length, today, chars: rows.reduce((a, x) => a + Number(x.chars || 0), 0) };
  } catch { return { total: 0, today: 0, chars: 0 }; }
}
