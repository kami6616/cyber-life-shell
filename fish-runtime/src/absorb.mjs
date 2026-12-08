const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';

/**
 * 2026-11-29 他第 1 条：她读完文章、看完视频，学到的概念要自己记住。
 * 做法：拿到一段材料（正文/字幕/分镜说明）→ 让快的那个模型挑 1~2 个「值得记住的概念」
 * → 写进 knowledge（importance_locked，不吃遗忘衰减）。
 * 只在材料够长（>300 字）时做，一天不超过 8 次，失败静默。
 */

const HOME = __CYBER_RT;
const STATE = path.join(HOME, 'state', 'absorb.json');
const LIMITS = { maxPerDay: 8, minChars: 300, maxSourceChars: 6000 };

function today() {
  return dayKey();
}

function loadState() {
  try {
    const j = JSON.parse(readFileSync(STATE, 'utf8'));
    if (j.day === today()) return j;
    return { day: today(), count: 0, items: [] };
  } catch {
    return { day: today(), count: 0, items: [] };
  }
}

function saveState(s) {
  try {
    writeFileSync(STATE, JSON.stringify(s, null, 2), 'utf8');
  } catch {}
}

const SYS = [
  '下面是我刚看完的一段东西（文章或视频的字幕/画面描述）。',
  '从里面挑出 1~2 个「以后还用得上」的概念或说法——是能被我拿去用的，不是复述全文。',
  '只输出 JSON 数组，不要解释。每一项：{"concept":"不超过十二个字的名字","definition":"一句到两句，二十到五十五个字，说清它是什么、怎么用","keywords":["三个以内的口语词"]}',
  '如果这段东西其实没什么可记的，就输出 []。不要编，不要凑数。',
].join('\n');

export function canAbsorb(now = Date.now()) {
  const s = loadState();
  return s.count < LIMITS.maxPerDay;
}

export async function absorbFrom(text, { source = '阅读', session, learn } = {}) {
  const body = String(text || '').trim();
  if (body.length < LIMITS.minChars) return { ok: false, why: '太短，不记' };
  if (!canAbsorb()) return { ok: false, why: '今天记够了' };
  const { fastChat } = await import('./mouth.mjs');
  const r = await fastChat(SYS, body.slice(0, LIMITS.maxSourceChars), { maxTokens: 400, timeoutMs: 12000 });
  if (!r || r.ok === false || !String(r.text || '').trim()) return { ok: false, why: '模型没给出来' };
  let arr = [];
  try {
    const s = String(r.text);
    const a = s.indexOf('[');
    const b = s.lastIndexOf(']');
    arr = JSON.parse(s.slice(a, b + 1));
  } catch {
    return { ok: false, why: '解析不了' };
  }
  if (!Array.isArray(arr) || !arr.length) return { ok: true, got: 0, items: [] };

  const learned = [];
  for (const it of arr.slice(0, 2)) {
    const concept = String(it?.concept || '').trim().slice(0, 24);
    const definition = String(it?.definition || '').trim().slice(0, 160);
    if (concept.length < 2 || definition.length < 8) continue;
    const kws = Array.isArray(it?.keywords) ? it.keywords.map((x) => String(x).trim()).filter(Boolean).slice(0, 4) : [];
    try {
      if (typeof learn === 'function') await learn({ concept, definition, keywords: kws, source });
    } catch {}
    learned.push({ concept, definition });
  }
  if (learned.length) {
    const st = loadState();
    st.count += 1;
    st.items.push({ at: Date.now(), source, learned: learned.map((x) => x.concept) });
    st.items = st.items.slice(-40);
    saveState(st);
  }
  return { ok: true, got: learned.length, items: learned };
}

export function absorbLines() {
  const s = loadState();
  if (!s.items.length) return '';
  const recent = s.items.slice(-3).map((x) => x.learned.join('、')).join('；');
  return `[我这两天看完东西记住的] ${recent}`;
}
