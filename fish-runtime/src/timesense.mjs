// 时间感（2026-11-25 主人说「给她灌入时间概念」）
//
// 她原来的提示词里只有一行「[现在] 14:02」——一个数字，不是时间感。
// 人怎么知道时间：①现在几点、今天星期几、这场日子过到哪儿了 ②刚才/早些/昨天（相对位置而不是时间戳）
// ③一件事大概要多久（自己的样本，不是别人给的）④他说的「待会儿」是多久 ⑤自己估的时间准不准（偏差会被记住）
//
// 这个模块只读：state / context / logs/run-*.jsonl。写只写 state.timeSense（偏差样本）。

import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

export const TIMESENSE = {
  fastRefMin: 30, // 半小时以内用「分钟」说
  biasClamp: 0.6, // 偏差最多按 ±60% 算
  minSamples: 3, // 攒够 3 次才说出来
  maxSamples: 60,
};

const LOG_DIR = path.join(HOME, 'fish-runtime', 'logs');
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 口语钟点：下午两点零五 / 晚上十一点半 */
export function clockLine(now = Date.now()) {
  const d = new Date(now);
  const h = d.getHours();
  const m = d.getMinutes();
  const phase =
    h < 5 ? '后半夜' : h < 8 ? '清早' : h < 11 ? '上午' : h < 13 ? '中午' : h < 17 ? '下午' : h < 19 ? '傍晚' : h < 23 ? '晚上' : '夜里';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const cn = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const hh = h12 === 2 ? '两' : h12 <= 10 ? cn[h12] : h12 === 11 ? '十一' : '十二';
  let mm = '';
  if (m === 0) mm = '整';
  else if (m === 30) mm = '半';
  else if (m < 10) mm = '零' + cn[m];
  else mm = (m < 20 ? '十' + (m === 10 ? '' : cn[m - 10]) : cn[Math.floor(m / 10)] + '十' + (m % 10 === 0 ? '' : cn[m % 10]));
  const needFen = m !== 0 && m !== 30;
  return `${phase}${hh}点${mm}${needFen ? '分' : ''}`;
}

/** 多久以前：人说「刚」「刚才」「早些」「昨天」 */
export function agoText(ms) {
  const min = Math.round(Number(ms) / 60000);
  if (!Number.isFinite(min) || min < 0) return '说不清多久';
  if (min < 1) return '就在刚刚';
  if (min < 3) return '一两分钟前';
  if (min < 10) return `${min} 分钟前`;
  if (min < 30) return `快半小时前（${min} 分钟）`;
  if (min < 60) return `${Math.round(min / 10) * 10} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 6) return `${h} 个小时前`;
  if (h < 24) return `大半天前（${h} 小时）`;
  const d = Math.round(h / 24);
  return d === 1 ? '昨天' : `${d} 天前`;
}

/** 一段时长说成人话：她说「十分钟」，实际是多久 */
export function spanText(min) {
  const m = Math.round(Number(min));
  if (!Number.isFinite(m) || m <= 0) return '不到一分钟';
  if (m < 1) return '几十秒';
  if (m < 10) return `${m} 分钟`;
  if (m < 60) return `${Math.round(m / 5) * 5} 分钟`;
  const h = m / 60;
  return h < 2 ? '一个多小时' : `${Math.round(h)} 个小时`;
}

function dayStr(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 今天过了多少、还剩多少到睡点 */
export function dayProgress(state, now = Date.now()) {
  const d = new Date(now);
  const passed = d.getHours() * 60 + d.getMinutes();
  let left = null;
  const sleepStart = Number(state?.sleepStartMin);
  if (Number.isFinite(sleepStart) && sleepStart >= 0) {
    const awakeMin = passed < sleepStart ? sleepStart - passed : 24 * 60 - passed + sleepStart;
    left = awakeMin;
  }
  return { passed, left, percent: Math.round((passed / (24 * 60)) * 100) };
}

/** 距上次和他说话多久（用 behavior_log 的 sent/reply，读不到就用 context） */
export function sinceTalk(db, now = Date.now()) {
  try {
    const row = db
      .prepare(`SELECT at FROM behavior_log WHERE kind IN ('sent','reply') AND channel_id NOT LIKE '%public%' ORDER BY at DESC LIMIT 1`)
      .get();
    if (row?.at) return Number(now) - Number(row.at);
  } catch {
    /* 读不到就当没有 */
  }
  return null;
}

/** 他自己最近说过话是多久以前（context 里 him 的最后一条） */
export function sinceHim(ctx, now = Date.now()) {
  const turns = Array.isArray(ctx?.turns) ? ctx.turns : [];
  for (let i = turns.length - 1; i >= 0; i--) {
    if (turns[i]?.who === 'him' && turns[i]?.at) return Number(now) - Number(turns[i].at);
  }
  return null;
}

/** 她的时间估计偏差（她说 N 分钟，实际用了多少） */
export function biasOf(state) {
  const s = state?.timeSense;
  const samples = Array.isArray(s?.samples) ? s.samples : [];
  if (samples.length < TIMESENSE.minSamples) return null;
  const ratios = samples.map((x) => Number(x.actual) / Math.max(1, Number(x.said))).filter((r) => Number.isFinite(r) && r > 0);
  if (ratios.length === 0) return null;
  ratios.sort((a, b) => a - b);
  const mid = ratios[Math.floor(ratios.length / 2)];
  const bias = Math.max(-TIMESENSE.biasClamp, Math.min(TIMESENSE.biasClamp, mid - 1));
  return { bias, n: ratios.length, mid };
}

export function biasText(state) {
  const b = biasOf(state);
  if (!b) return '';
  if (Math.abs(b.bias) < 0.2) return '';
  return b.bias > 0
    ? `我估时间常常估短——答应他「十分钟」时，心里按 ${Math.round(10 * (1 + b.bias))} 分钟算`
    : `我估时间偏宽裕，说「二十分钟」通常十来分钟就能干完`;
}

/** 记一次估计：她说的 minutes vs 实际 actualMinutes */
export function noteEstimate(state, { minutes, actualMinutes, now = Date.now() } = {}) {
  const said = Number(minutes);
  const actual = Number(actualMinutes);
  if (!Number.isFinite(said) || !Number.isFinite(actual) || said <= 0 || actual <= 0) return state;
  const ts = state.timeSense && typeof state.timeSense === 'object' ? state.timeSense : { samples: [] };
  const samples = Array.isArray(ts.samples) ? ts.samples.slice(-TIMESENSE.maxSamples + 1) : [];
  samples.push({ at: now, said: Math.round(said), actual: Math.round(actual) });
  return { ...state, timeSense: { samples, lastAt: now } };
}

/** 他嘴里的相对时间 → 具体窗口（人不查表，但心里有数） */
// 每条：先判词，再定「哪一天 + 几点到几点」。人心里是这么算的，不是加分钟数。
const REFS = [
  { re: /马上|这就|立刻|现在就去|立刻出发/, word: '马上', dayOffset: 0, fromH: null, fromMin: 2, toMin: 5 },
  { re: /待会儿|待会|一会儿|等会儿|等下|晚点|回头/, word: '待会儿', dayOffset: 0, fromMin: 10, toMin: 40 },
  { re: /一个钟头|一小时|一小时见/, word: '一个钟头', dayOffset: 0, fromMin: 45, toMin: 75 },
  { re: /今晚|今天晚上/, word: '今晚', dayOffset: 0, fromH: 19, toH: 23 },
  { re: /明早|明天早上|明天上午/, word: '明早', dayOffset: 1, fromH: 7, toH: 11 },
  { re: /明天中午|明天午饭/, word: '明天中午', dayOffset: 1, fromH: 11, toH: 13 },
  { re: /明晚|明天晚上/, word: '明晚', dayOffset: 1, fromH: 19, toH: 23 },
  { re: /明天/, word: '明天', dayOffset: 1, fromH: 9, toH: 21 },
  { re: /后天/, word: '后天', dayOffset: 2, fromH: 9, toH: 21 },
  { re: /这周|这礼拜/, word: '这周', dayOffset: 2, fromH: 9, toH: 21 },
  { re: /周末/, word: '周末', weekend: true, fromH: 10, toH: 22 },
  { re: /晚上|夜里/, word: '晚上', dayOffset: 0, fromH: 19, toH: 23 },
];

function atDay(now, dayOffset, hour, minute = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
}

export function parseTimeRef(text, now = Date.now()) {
  const t = String(text ?? '');
  if (t === '') return null;
  for (const r of REFS) {
    if (!r.re.test(t)) continue;
    let from;
    let to;
    if (!Number.isFinite(r.fromH) && Number.isFinite(r.fromMin)) {
      from = new Date(Number(now) + r.fromMin * 60000);
      to = new Date(Number(now) + r.toMin * 60000);
    } else if (r.weekend) {
      const d = new Date(now);
      const add = (6 - d.getDay() + 7) % 7 || 7;
      from = atDay(now, add, r.fromH, 0);
      to = atDay(now, add, r.toH, 0);
    } else {
      from = atDay(now, r.dayOffset, r.fromH, 0);
      to = atDay(now, r.dayOffset, r.toH, 0);
      // 今天说的「晚上」已经过了，就当明天晚上
      if (r.dayOffset === 0 && to.getTime() <= Number(now)) {
        from = atDay(now, 1, r.fromH, 0);
        to = atDay(now, 1, r.toH, 0);
      }
    }
    return { word: r.word, from, to };
  }
  return null;
}

export function timeRefLine(text, now = Date.now()) {
  const ref = parseTimeRef(text, now);
  if (!ref) return '';
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = new Date(ref.from).toDateString() === new Date(now).toDateString();
  const when = sameDay ? `今天 ${hm(ref.from)}~${hm(ref.to)}` : `${new Date(ref.from).getMonth() + 1} 月 ${new Date(ref.from).getDate()} 日 ${hm(ref.from)}~${hm(ref.to)}`;
  return `他说「${ref.word}」——我心里按 ${when} 算，不是「马上」。`;
}

/** 她干各种事一般花多久（最近 7 天自己的样本）
 *
 * 日志里「她定下一拍几分钟」那条是 rhythm；它前面最近的一条 beat 才是「刚才在干嘛」。
 * 按这个配对算她的真实节奏，不猜。
 */
export function paceLines(now = Date.now(), { days = 7 } = {}) {
  const LABEL = { browse: '刷一会儿', think: '想一件事', speak: '跟人说句话', rest: '歇着', nothing: '发呆' };
  const byKind = new Map();
  for (let i = 0; i < days; i++) {
    const d = new Date(Number(now) - i * 86400000);
    const file = path.join(LOG_DIR, `run-${dayStr(d.getTime())}.jsonl`);
    if (!fs.existsSync(file)) continue;
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    let lastKind = '';
    for (const line of text.split('\n')) {
      if (!line.includes('"mode":"beat"')) continue;
      let o = null;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o?.mode !== 'beat') continue;
      if (o.kind === 'rhythm') {
        const min = Number(o.minutes);
        if (lastKind !== '' && LABEL[lastKind] && Number.isFinite(min) && min > 0) {
          if (!byKind.has(lastKind)) byKind.set(lastKind, []);
          byKind.get(lastKind).push(min);
        }
        continue;
      }
      if (LABEL[o.kind]) lastKind = o.kind;
    }
  }
  const out = [];
  for (const [kind, arr] of byKind) {
    if (arr.length < 2) continue;
    arr.sort((a, b) => a - b);
    const mid = arr[Math.floor(arr.length / 2)];
    out.push(`- 我${LABEL[kind]}一般 ${spanText(mid)}（最近 ${arr.length} 次的样子）`);
  }
  return out;
}
/** 相对时间线：不给她时间戳，给她位置 */
export function timelineLines(ctx, now = Date.now()) {
  const turns = Array.isArray(ctx?.turns) ? ctx.turns : [];
  if (turns.length === 0) return [];
  const buckets = [
    { key: '早些', test: (mins) => mins >= 30 && mins < 180, items: [] },
    { key: '今天更早', test: (mins) => mins >= 180, items: [] },
  ];
  for (const t of turns.slice(-16)) {
    const mins = (Number(now) - Number(t.at || now)) / 60000;
    const b = buckets.find((x) => x.test(mins));
    if (b) b.items.push(t);
  }
  const out = [];
  for (const b of buckets) {
    if (b.items.length === 0) continue;
    out.push(`[${b.key}]`);
    for (const t of b.items.slice(-3)) {
      out.push(`- ${t.who === 'him' ? '他' : '我'}：${String(t.text ?? '').slice(0, 40)}`);
    }
  }
  return out;
}

/** 汇总成一段（给提示词用） */
export function timesenseBlock({ db = null, state = null, ctx = null, text = '', now = Date.now() } = {}) {
  const d = new Date(now);
  const lines = [];
  lines.push(`[现在] ${d.getMonth() + 1} 月 ${d.getDate()} 日 星期${WEEK[d.getDay()]}，${clockLine(now)}`);
  const bits = [];
  if (state) {
    const aw = Number(state.hoursAwake);
    void aw;
  }
  const talk = db ? sinceTalk(db, now) : null;
  if (talk !== null) bits.push(`我上次开口：${agoText(talk)}`);
  const him = sinceHim(ctx, now);
  if (him !== null) bits.push(`他最后一条消息：${agoText(him)}`);
  const prog = dayProgress(state, now);
  if (prog.left !== null) bits.push(`离我该睡还有 ${spanText(prog.left)}`);
  if (bits.length > 0) lines.push('[时间走到了哪儿] ' + bits.join('；'));
  const ref = timeRefLine(text, now);
  if (ref !== '') lines.push('[他话里的时间] ' + ref);
  const bias = biasText(state);
  if (bias !== '') lines.push('[我估时间] ' + bias);
  return lines;
}
