const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 记性有偏向：被冒犯、被冷落、被纠正，记得比被夸久（2026-11-27）
// 心理学里最稳的一条：坏比好更重。夸我的人 30 天就淡，凶过我的人 90 天还硌手。
import fs from 'node:fs';

const FILE = (__CYBER_RT + '/state/grudge.json');
const HALF_LIFE_DAYS = { harsh: 90, corrected: 90, cold: 90, ignored: 90, praised: 30 };
const LABEL = { harsh: '说话不好听', corrected: '纠正我', cold: '冷着我', ignored: '没理我', praised: '夸我' };

// 语气重/被否定的词面（只在「他说的」内容里找，不扫她自己的话）
export const NEG_RE = /烦|笨|蠢|闭嘴|别说了|你别|够呛|无语|没用|废物|敷衍|随便你|你错了|不对|不是这样|说了多少遍|你怎么又|又来了|失望|懒得/;
export const POS_RE = /喜欢你|爱你|可爱|厉害|真行|说得对|好乖|不错|有进步|想你|抱抱|辛苦了/;
const SYSTEM_PREFIX_RE = /^\s*[（(]?(他发了张图|我看见的是|系统|图片描述|画面中是)/;
const NEG_POS_RE = /(不喜欢|不是我喜欢|别喜欢|才不喜欢|哪有喜欢)/;

function load() {
  try {
    const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(o?.items) ? o.items : [];
  } catch {
    return [];
  }
}

function save(items) {
  try {
    fs.mkdirSync((__CYBER_RT + '/state'), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ items: items.slice(-400) }), 'utf8');
  } catch { /* 记不上不影响说话 */ }
}

function decayed(it, now) {
  const days = Math.max(0, (now - Number(it.at || now)) / 86_400_000);
  const half = HALF_LIFE_DAYS[it.kind] ?? 60;
  return Number(it.w || 1) * Math.pow(0.5, days / half);
}

/** 记一笔。谁、什么性质、原话一小截 */
export function noteEvent({ who = 'master', kind = 'harsh', text = '', w = 1, now = Date.now() }) {
  const t = String(text || '').trim().slice(0, 60);
  if (!t || SYSTEM_PREFIX_RE.test(t)) return;
  if (kind === 'praised' && NEG_POS_RE.test(t)) return;
  const items = load();
  const last = items[items.length - 1];
  if (last && last.kind === kind && String(last.who) === String(who) && now - Number(last.at || 0) < 10 * 60_000) {
    last.w = Math.min(3, Number(last.w || 1) + Number(w || 1) * 0.4);
    last.at = now;
    save(items);
    return;
  }
  items.push({ who: String(who), kind, text: t, w: Math.min(3, Number(w) || 1), at: now });
  save(items);
}

/** 某个人的负面分量（0~3），只用来说明「心里堵着」 */
export function bite(who = 'master', now = Date.now()) {
  return load()
    .filter((it) => String(it.who) === String(who) && it.kind !== 'praised')
    .reduce((s, it) => s + decayed(it, now), 0);
}

export function praise(who = 'master', now = Date.now()) {
  return load()
    .filter((it) => String(it.who) === String(who) && it.kind === 'praised')
    .reduce((s, it) => s + decayed(it, now), 0);
}

/** 进提示词的几行：不命令，只说「我心里有这么件事」 */
export function grudgeLines(now = Date.now(), who = 'master') {
  const items = load().filter((it) => String(it.who) === String(who));
  if (!items.length) return '';
  const neg = items
    .filter((it) => it.kind !== 'praised' && !SYSTEM_PREFIX_RE.test(String(it.text || '')))
    .map((it) => ({ ...it, v: decayed(it, now) }))
    .filter((it) => it.v >= 0.25)
    .sort((a, b) => b.v - a.v)
    .slice(0, 2);
  const pos = items
    .filter((it) => it.kind === 'praised' && !SYSTEM_PREFIX_RE.test(String(it.text || '')) && !NEG_POS_RE.test(String(it.text || '')))
    .map((it) => ({ ...it, v: decayed(it, now) }))
    .filter((it) => it.v >= 0.3)
    .sort((a, b) => b.v - a.v)
    .slice(0, 1);
  const lines = [];
  if (neg.length && neg[0].v >= 0.35) {
    const d = Math.round((now - Number(neg[0].at || now)) / 86_400_000);
    const when = d <= 0 ? '今天' : d === 1 ? '昨天' : d + ' 天前';
    lines.push(`[暗记一笔] ${when}他${LABEL[neg[0].kind] || '说了重话'}（「${String(neg[0].text).slice(0, 24)}」），嘴上未必提，但没那么快翻篇。`);
  }
  if (pos.length && pos[0].v >= 0.38) {
    lines.push(`[记在心里的暖话] 「${String(pos[0].text).slice(0, 24)}」——这句一直记着。`);
  }
  return lines.join('\n');
}
