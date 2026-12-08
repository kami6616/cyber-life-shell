const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 零花钱（2026-12-01 主人定的）
// 规则：一天 12 块；一小时最多 3 块；23:00–08:00 花按双倍记（峰谷价）。
// 关键：钱不是按「轮」扣，是按「件」扣——她自己想干的那件事多少钱，写在价目表上。
// 回人消息、回评论、被人叫去干的活，都不在她的零花钱里，不扣。
import fs from 'node:fs';

const FILE = (__CYBER_RT + '/state/wallet.json');

export const BUDGET = {
  day: 15,
  hour: 5,
  nightMultiplier: 1.5,
  nightFrom: 23, // 23 点以后
  nightTo: 8, // 早上 8 点以前
};

/** 价目表：她「自己想干」的每一件，多少钱（不含翻倍） */
export const PRICES = {
  // 2026-12-01 实测重排（chat pt2453+ct66 / think pt2520+ct1200 / write pt2335+ct1200）：
  // 她把一万字上下的上下文发进去，一次调用大约 8k~1.2w token；输出按 3 倍折。
  // 结论：光「想一下」和「刷一条」是一个量级；真正贵的是看图（多一次带图调用）、画图（图模型另收费）、
  // 写一篇（2~3 次长输出）。旧的 make 1.0 太贵、watch 0.3 相对太便宜，已改。
  browse: 0.05, // 刷一条视频
  watch: 0.2, // 看完一整条（抽帧 + 听声音 + 描述，2~3 次调用）
  make: 0.3, // 写一篇（一次长输出；要改稿再加 0.15）
  draw: 0.5, // 画一张（图模型单独计价，最贵）
  publish: 0.1, // 发一条作品
  social: 0.05, // 翻别人的评论/动态
  tieba: 0.03, // 翻贴吧
  meme: 0.02, // 翻梗库
  // 2026-12-01 主人：「她钱怎么还越花越多了」——剔除拍子以后她一直在动，
  // 每动一下就记 0.05「想一下」，一小时能被扣满 3 块。可发呆、想事、收拾自己的东西，
  // 不是买东西。只有真动手（刷/看/写/画/发/社交）才花钱。
  think: 0, // 自己想事
  learn: 0, // 学新东西（要连读带记）
  admin: 0, // 整理自己的东西
  rest: 0,
  nothing: 0,
  chat: 0,
  reply: 0,
  dm: 0,
};

const DEFAULTS = () => ({
  day: dayStr(),
  spent: 0,
  hours: {},
  log: [],
  asks: [],
});

function dayStr(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function hourKey(now = Date.now()) {
  const d = new Date(now);
  return `${dayStr(now)}T${String(d.getHours()).padStart(2, '0')}`;
}

function read() {
  try {
    const s = fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '');
    return { ...DEFAULTS(), ...JSON.parse(s) };
  } catch {
    return DEFAULTS();
  }
}

function write(w) {
  try { fs.mkdirSync((__CYBER_RT + '/state'), { recursive: true }); } catch {}
  try { fs.writeFileSync(FILE, JSON.stringify(w, null, 2), 'utf8'); } catch {}
}

export function isNight(now = Date.now()) {
  const h = new Date(now).getHours();
  return h >= BUDGET.nightFrom || h < BUDGET.nightTo;
}

/** 今天还剩多少、这一小时还剩多少（都已经按翻倍算过） */
export function walletState(now = Date.now()) {
  let w = read();
  const d = dayStr(now);
  if (w.day !== d) { w = { ...DEFAULTS(), day: d, log: [] }; write(w); }
  const leftDay = Math.round((BUDGET.day - Number(w.spent || 0)) * 100) / 100;
  const usedHour = Number((w.hours || {})[hourKey(now)] || 0);
  const leftHour = Math.round((BUDGET.hour - usedHour) * 100) / 100;
  return { ...w, leftDay: Math.max(0, leftDay), leftHour: Math.max(0, leftHour), night: isNight(now), multiplier: isNight(now) ? BUDGET.nightMultiplier : 1 };
}

/** 这件事现在要多少钱 */
export function priceOf(kind = 'think', now = Date.now()) {
  // 2026-12-01 主人改主意：主动找他说话不算钱、也不限量——省钱不能把她省成不开口的人。
  if (kind === 'speak') return 0;
  const base = Number(PRICES[kind] ?? PRICES.think ?? 0);
  const mult = isNight(now) ? BUDGET.nightMultiplier : 1;
  return Math.round(base * mult * 100) / 100;
}

/** 买得起吗 */
export function canAfford(kind = 'think', now = Date.now()) {
  const need = priceOf(kind, now);
  if (need <= 0) return { ok: true, need: 0, why: '这件事不要钱' };
  const w = walletState(now);
  if (w.leftDay <= 0) return { ok: false, need, leftDay: 0, why: '今天的零花钱花完了' };
  if (need > w.leftDay) return { ok: false, need, leftDay: w.leftDay, why: `这一件要 ${need} 元，兜里只剩 ${w.leftDay} 元` };
  if (need > w.leftHour) return { ok: false, need, leftHour: w.leftHour, why: `这一小时只剩 ${w.leftHour} 元（一小时最多 ${BUDGET.hour}）` };
  return { ok: true, need, leftDay: w.leftDay, leftHour: w.leftHour };
}

/** 花钱（她自己想干的那件事开头就扣） */
export function charge(kind = 'think', label = '', now = Date.now()) {
  const need = priceOf(kind, now);
  if (need <= 0) return { ok: true, need: 0 };
  const w = walletState(now);
  if (need > w.leftDay) return { ok: false, need, why: '今天没钱了' };
  if (need > w.leftHour) return { ok: false, need, why: '这一小时的额度用完了' };
  const k = hourKey(now);
  w.spent = Math.round((Number(w.spent || 0) + need) * 100) / 100;
  w.hours = w.hours || {};
  w.hours[k] = Math.round((Number(w.hours[k] || 0) + need) * 100) / 100;
  w.log = [...(w.log || []), { at: now, kind, label: String(label || '').slice(0, 40), yuan: need, night: isNight(now) }].slice(-300);
  write(w);
  return { ok: true, need, leftDay: Math.round((BUDGET.day - w.spent) * 100) / 100 };
}

/** 她开口要钱，记一笔（批不批是主人的事，这里只留痕） */
export function askMoney(what = '', yuan = 0, now = Date.now()) {
  const w = walletState(now);
  w.asks = [...(w.asks || []), { at: now, what: String(what || '').slice(0, 60), yuan: Number(yuan) || 0, status: 'open' }].slice(-50);
  write(w);
  return { ok: true };
}

/** 提示词里那段 */
export function walletLines(now = Date.now()) {
  const w = walletState(now);
  const rows = [];
  rows.push(`[兜里的钱] 今天还剩 ${w.leftDay.toFixed(2)} 元（一天 ${BUDGET.day} 元）；这一小时还能花 ${w.leftHour.toFixed(2)} 元。`);
  if (w.night) rows.push(`这会儿是夜里，花的是白天的 ${BUDGET.nightMultiplier} 倍价——不着急的事放到天亮，一样的钱能办三倍的事。`);
  const p = (k) => `${k === 'make' ? '写一篇' : k === 'draw' ? '画一张' : k === 'watch' ? '看完一条' : k === 'browse' ? '刷一条' : k === 'publish' ? '发一条' : k} ${PRICES[k]} 元`.trim();
  rows.push('价目（白天价）：' + ['browse', 'watch', 'make', 'draw', 'publish', 'social', 'tieba', 'meme', 'think'].map(p).join('；') + '。');
  rows.push('学东西不要钱。');
  rows.push('找他说话不要钱，想找就找；回他消息、回评论、他派给我的活也不花钱。');
  rows.push('钱不够就不干。真想干，我直说——跟他说今天想干什么、还差多少；给就给，不给就不干，不编理由。');
  return rows.join('\n');
}

/** 工具 / 动作 → 价目里的哪一档（对账用） */
const TOOL_KIND = {
  draw: 'draw', douyin_post: 'publish', douyin_video: 'publish', bili_upload: 'publish',
  make_now: 'make', storyboard: 'watch', watch_video: 'watch', hear_video: 'watch',
  hear: 'watch', listen: 'watch', see: 'watch', look_screen: 'watch',
  douyin_comments: 'social', bili_comments: 'social', douyin_works: 'social', bili_works: 'social',
  douyin_reply: 'social', bili_reply: 'social', douyin_like: 'social',
  browse: 'browse', open_url: 'browse', webtool: 'browse', bili_scroll: 'browse',
  tieba: 'tieba', meme: 'meme', learn_concept: 'learn', learn_skill: 'learn',
  think_case: 'think', think_wide: 'think', project: 'think',
};

/**
 * 2026-12-01 主人：「堵法就一条——每拍收手时用 ledger 对账，按实际补扣或多退」。
 * 她报的是「想干什么」（pick.kind），账本记的是「实际调了什么工具」；两边对不上就按实际改。
 */
export function reconcile({ chargedKind = '', since = 0, now = Date.now(), logFile = (__CYBER_RT + '/state/ledger.jsonl') } = {}) {
  let rows = [];
  try {
    rows = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return { ok: false, why: '没有账本' }; }
  const tools = rows.filter((r) => r && r.t >= Number(since || 0) && (r.kind === 'tool' || r.kind === 'action'));
  const kinds = [...new Set(tools.map((r) => TOOL_KIND[String(r.target || '')]).filter(Boolean))];
  const actual = kinds.length ? Math.max(...kinds.map((k) => priceOf(k, now))) : 0;
  const charged = priceOf(chargedKind, now);
  const delta = Math.round((actual - charged) * 100) / 100;
  if (Math.abs(delta) < 0.03) return { ok: true, delta: 0, charged, actual, kinds, tools: tools.map((t) => t.target) };
  const w = walletState(now);
  if (delta > 0) {
    const k = hourKey(now);
    w.spent = Math.round((Number(w.spent || 0) + delta) * 100) / 100;
    w.hours = w.hours || {};
    w.hours[k] = Math.round((Number(w.hours[k] || 0) + delta) * 100) / 100;
    w.log = [...(w.log || []), { at: now, kind: 'reconcile+', label: (chargedKind + '→' + kinds.join('/')).slice(0, 40), yuan: delta, night: isNight(now) }].slice(-300);
    write(w);
    return { ok: true, delta, charged, actual, kinds, tools: tools.map((t) => t.target), note: '按实际补扣' + delta + ' 元' };
  }
  // 多扣了：退回去
  w.spent = Math.max(0, Math.round((Number(w.spent || 0) + delta) * 100) / 100);
  const k = hourKey(now);
  w.hours = w.hours || {};
  w.hours[k] = Math.max(0, Math.round((Number(w.hours[k] || 0) + delta) * 100) / 100);
  w.log = [...(w.log || []), { at: now, kind: 'reconcile-', label: (chargedKind + '→' + (kinds.join('/') || '没干成')).slice(0, 40), yuan: delta, night: isNight(now) }].slice(-300);
  write(w);
  return { ok: true, delta, charged, actual, kinds, tools: tools.map((t) => t.target), note: '多扣了，退回 ' + Math.abs(delta) + ' 元' };
}

export function walletStats(now = Date.now()) {
  const w = walletState(now);
  return { day: w.day, spent: w.spent, left: w.leftDay, leftHour: w.leftHour, night: w.night, items: (w.log || []).length, asks: (w.asks || []).filter((a) => a.status === 'open').length };
}
