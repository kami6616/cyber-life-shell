// 发出去之前的最后一道：把模型写在正文里的「方括号舞台提示」扫干净。
// 2026-11-28：11-24/25 漏过 7 次「[续火花]」这类标记；日志里还翻到过
// [CQ:at,qq=...] 和 ![得意](_stickers/@得意) 被当成正文发出去。
// 规矩：方括号里的东西是给她自己/给程序看的，不是给对方看的，一律不发。

import { setOverride } from './overrides.mjs';
const BRACKET_RE = /[\[［][^\[\]［］\n]{1,40}[\]］]/g;

/** 剥掉方括号标记、markdown 表情图、[object Object]。全剥光了就返回空串。 */
export function stripMarkers(input) {
  let s = String(input ?? '');
  if (s === '') return '';
  s = s
    // markdown 图：![得意](_stickers/@得意)
    .replace(/!\[[^\]\n]{0,40}\]\([^)\n]{0,300}\)/g, '')
    // [续火花] / [表情：xxx] / [CQ:at,qq=123]
    .replace(BRACKET_RE, '')
    // 有些是先把对象拼成了字符串才漏出来的
    .replace(/[\[［]object Object[\]］]/g, '')
    // 剥完别留空括号（「[object Object]」→「」）
    .replace(/[（(「『【]\s*[）)」』】]/g, '')
    // 剥完别留一地空格和悬空的标点
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([，。！？!?、；;：:）)」』】])/g, '$1')
    .replace(/([（(「『【])[ \t]+/g, '$1')
    .trim();
  return s;
}

/** 这句话是不是只剩标记/空白（剥完就没了，不该发）。 */
export function markerOnly(input) {
  const s = String(input ?? '').trim();
  return s !== '' && stripMarkers(s) === '';
}

// ── 以下由 rawfix.mjs 并入（2026-11-30 查重合并）──
// 他说「分条发」「别用句号」这类话：当场改，不解释、不承诺（2026-11-29）

const RULES = [
  { re: /分条|一条一条|分开发|别记在一块|别记在一坨|别糊一块|别糊成一|拆开说/, apply: () => [['splitBubbles', true], ['noMerge', true], ['bubbleMax', 4]], label: '从现在起一句话一个气泡，最多四条' },
  { re: /别(再)?(用|带|加)句号|不要句号|句号去掉/, apply: () => [['avoidPeriod', true]], label: '句号不打了' },
  { re: /短(一)?点|简略|别那么长|说短|别长篇/, apply: () => [['terse', true]], label: '短着说，一条不超过三十字' },
  { re: /别解释|别说明|别汇报|别跟我讲道理/, apply: () => [['noExplain', true]], label: '不解释了，只说事' },
  { re: /别合并|别并成一条|别拼一起/, apply: () => [['splitBubbles', true], ['noMerge', true]], label: '不合并了，分开说' },
  { re: /最多(两|二|三|四|五|\d+)条/, apply: (m) => [['bubbleMax', Math.max(1, Math.min(6, { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 }[m[1]] || Number(m[1]) || 3))]], label: '气泡数按你说的来' },
];

/** 他的话里有没有「当场改」的指令 */
export function detectFix(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 60) return null;
  for (const r of RULES) {
    const m = t.match(r.re);
    if (m) {
      const pairs = r.apply(m);
      return { pairs, label: r.label, said: t.slice(0, 40) };
    }
  }
  return null;
}

export function applyFix(fix, { now = Date.now(), by = 'he' } = {}) {
  if (!fix) return { ok: false };
  const done = [];
  for (const [k, v] of fix.pairs) {
    const r = setOverride(k, v, { why: fix.said, now, by });
    if (r.ok) done.push(`${k}=${v}`);
  }
  return { ok: done.length > 0, applied: done, label: fix.label };
}

