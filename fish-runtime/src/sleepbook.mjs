const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 作息账本（2026-12-06 建）
// 主人凌晨问「检查作息系统，我看有异常」——查出来的毛病全在「记」这一步，不在「睡不睡」：
//   ① 她自己说「我要睡了」，只写了 awake=false 和 nextAt，从来没写 sleptAt，
//      于是 sleptAt 停在 12-01 04:11（四天没动），算出来「睡了 4629 分钟」这种假数；
//   ② sleepReason 还留着上一次自动躺下时那句话，面板上写的和事实对不上；
//   ③ 一句话能让 awake 一分钟里翻三次（睡了 → 改点 → 又醒），账本自己打架。
// 这个文件只做三件事：入睡点记准、醒来时把这一觉归档、翻来翻去有度。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.FISH_RUNTIME_ROOT || __CYBER_RT;
const ST = path.join(ROOT, 'state', 'state.json');

const MIN_SPAN = 10 * 60e3;        // 短于十分钟的「一觉」不当真（那是改主意，不是 sleep）
const FUTURE_SLACK = 2 * 60e3;     // 入睡点稍微在未来（时钟抖动）也认
const FLIP_WINDOW = 60e3;          // 一分钟内 awake 不许再翻
const STALE_MS = 6 * 3600e3;       // 比锚点旧六小时以上的 sleptAt 视为陈旧
const MAX_SPAN_MIN = 20 * 60;      // 一觉最长按 20 小时算，再长就是账记错了

function load() { try { return JSON.parse(fs.readFileSync(ST, 'utf8')); } catch { return {}; } }
function save(o) {
  try {
    // 落了盘就顺手把 updatedAt 推一下：state.mjs 的三方合并靠它判断「盘上的是不是更新」，
    // 这里不推的话，运行中的进程会以为自己手里的快照才是最新的，把刚补的入睡点又盖回去。
    o.updatedAt = Date.now();
    const tmp = ST + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o), 'utf8');
    fs.renameSync(tmp, ST);
    return true;
  } catch { return false; }
}

/**
 * 这一觉是从什么时候开始的？
 * 优先她自己说的 sleptAt；没有就用睡眠标记；再没有就退回她最后动过的时刻。
 * 返回 { from, to, minutes, sure } —— sure=false 表示这是推出来的，账上要标。
 */
export function sleepSpan(state, now = Date.now()) {
  const s = state || {};
  const ok = (v) => { const n = Number(v || 0); return n > 1e12 && n <= now + FUTURE_SLACK ? n : 0; };
  const prevCycleEnd = Number(s.lastSleep?.to || 0); // 上一次醒来之后的时间点，比它早的都是上一轮的账
  const capAt = now - MAX_SPAN_MIN * 60e3;           // 比这还早的入睡点，一律判为陈账

  // ① 她自己说的入睡点：只有「这一轮」的才算（比上一轮醒来的时刻还早、或者早到算出二十小时以上 → 陈账）
  let from = ok(s.sleptAt);
  if (from && ((prevCycleEnd && from <= prevCycleEnd) || from < capAt)) from = 0;
  let why = from ? 'sleptAt' : '';
  // ② 睡眠标记：睡下那一刻按的戳，和 ① 一致时取更早的那个（睡是它开的头）
  const mark = ok(s.sleepMarkAt);
  if (mark && mark >= capAt && (!from || mark < from)) { from = mark; why = 'sleepMarkAt'; }
  // ③ 都没有：拿她睡着前最后一次动过的时刻兜底（也是取最早的那个，别拿半路写盘的时刻）
  if (!from) {
    const anchors = [ok(s.reactAt), ok(s.nextSetAt), ok(s.updatedAt)]
      .filter((n) => n && n >= capAt && (!prevCycleEnd || n > prevCycleEnd));
    if (anchors.length) { from = Math.min(...anchors); why = 'anchors'; }
  }
  const minutes = from ? Math.max(0, Math.round((now - from) / 60e3)) : 0;
  return { from, to: now, minutes, sure: why === 'sleptAt' || why === 'sleepMarkAt', why };
}

/** 把这一觉落成一条记录（醒来时调）。 */
function archive(st, now) {
  const span = sleepSpan(st, now);
  if (!span.from || span.minutes * 60e3 < MIN_SPAN) return null;
  // 2026-12-06：算出「睡了 112 小时」这种数，是账没记对（入睡点停在几天前），不是真睡那么久。
  // 别把它写进账本冒充事实：按最长一觉截断，并标上这一笔是估的。
  const capped = span.minutes > MAX_SPAN_MIN;
  const minutes = capped ? MAX_SPAN_MIN : span.minutes;
  const rec = {
    from: capped ? now - MAX_SPAN_MIN * 60e3 : span.from,
    to: now,
    minutes,
    why: String(st.sleepReason || '').slice(0, 60),
    sure: !capped && span.sure,
    ...(capped ? { note: '入睡点不对（算出 ' + Math.round(span.minutes / 60) + ' 小时），按最长一觉记' } : {}),
  };
  st.lastSleep = rec;
  st.sleepLog = [ ...(Array.isArray(st.sleepLog) ? st.sleepLog : []), rec ].slice(-30);
  return rec;
}

/**
 * 她要睡了。写清入睡点、为什么睡、以及「上一次翻是什么时候」。
 * 一分钟内 awake 没变就不许再翻（返回 { blocked:true }），跨分钟仍允许——
 * 那是她改主意，不是账本打架。
 */
export function sleepNow(state, { why = '', at = Date.now(), force = false } = {}) {
  const st = state || load();
  const lastFlipAt = Number(st.lastFlipAt || 0);
  // 2026-12-06：拦的是「翻」这件事，不分方向——一分钟内刚睡下又要醒、刚醒又要睡，都按上一条算。
  // 主人看见的就是这个：一句话能让 awake 在 17:41–17:43 翻三次，账本自己打架。
  if (!force && lastFlipAt && at - lastFlipAt < FLIP_WINDOW) {
    return { blocked: true, why: '一分钟内刚翻过，先按上一条算', at: lastFlipAt };
  }
  // 2026-12-08：他刚说完话就翻成睡着——面板上一会儿"睡着"、人还在回话，看着像装睡。
  //   他三分钟内说过话就先不睡；他自己说了"晚安/去睡吧"这种是放行的（那是他准她睡）。
  const __lastMsg = Number(st.lastMsgAt || 0);
  const __blessed = /晚安|去睡|睡吧|早点睡|先睡|休息吧/.test(String(why || ''));
  if (!force && __lastMsg && at - __lastMsg < 3 * 60_000 && !__blessed) {
    return { blocked: true, why: '他刚说完话，先不睡（免得面板写着睡着、人还在跟他说话）', at: __lastMsg };
  }
  // 已经睡着却又要睡：把这一轮的入睡点保住，别把「睡了三小时」重置成「刚睡下」。
  // 但陈账（停在上一轮醒来之前的那种）不算，那种一律从这一刻重算。
  const wasAsleep = st.awake === false;
  const prevCycleEnd = Number(st.lastSleep?.to || 0);
  const prev = wasAsleep ? sleepSpan(st, at) : null;
  // 只有「这一轮、而且不至于长到不可能」的入睡点才留；停在几天前的陈账一律重算。
  const keepFrom = prev && prev.from && (!prevCycleEnd || prev.from > prevCycleEnd) && (at - prev.from) <= MAX_SPAN_MIN * 60e3
    ? prev.from : 0;
  st.awake = false;
  st.sleptAt = keepFrom || at;
  st.sleepMarkAt = at;
  st.sleepReason = String(why || '她自己说的').slice(0, 120);
  st.lastFlipAt = at;
  st.lastFlipTo = false;
  if (save(st)) {
    // 2026-12-06：入睡立刻同步给桌宠进入闭眼低头静默待机（延迟 2.5s 防跟晚安气泡撞车）
    import('./bodycast.mjs').then((B) => B.syncSleepToPet(true, { delayMs: 2500 })).catch(() => {});
    return { ok: true, sleptAt: st.sleptAt, kept: Boolean(keepFrom), sleepReason: st.sleepReason };
  }
  return { ok: false, why: '状态落不了盘' };
}

/** 她醒了。把这一觉归档，清掉睡觉的理由，别让旧理由一直挂在面板上。 */
export function wakeNow(state, { why = '', at = Date.now(), force = false } = {}) {
  const st = state || load();
  const lastFlipAt = Number(st.lastFlipAt || 0);
  if (!force && lastFlipAt && at - lastFlipAt < FLIP_WINDOW) {
    return { blocked: true, why: '一分钟内刚翻过，先按上一条算', at: lastFlipAt };
  }
  const rec = st.awake === false ? archive(st, at) : null;
  st.awake = true;
  st.wokeAt = at;
  st.awakeSince = at;
  st.sleepReason = '';
  st.lastFlipAt = at;
  st.lastFlipTo = true;
  if (save(st)) {
    // 2026-12-06：醒来立刻同步桌宠睁眼并恢复鼠标跟随/待机原设置
    import('./bodycast.mjs').then((B) => B.syncSleepToPet(false)).catch(() => {});
    return { ok: true, slept: rec, wokeAt: at, from: rec?.from || 0, minutes: rec?.minutes || 0 };
  }
  return { ok: false, why: '状态落不了盘' };
}

/**
 * 收尾：账上自相矛盾的地方就地纠一遍（不动 awake 本身）。
 * 现在只有一种情况——awake=false 但 sleptAt 比所有锚点都旧六小时以上，
 * 说明那是很久以前留下的，用真锚点改写，别再用它算「睡了多久」。
 */
export function tidySleepState(state, now = Date.now()) {
  const st = state || load();
  if (st.awake !== false) return { changed: false };
  const raw = Number(st.sleptAt || 0);
  const span = sleepSpan(st, now);
  if (span.from && (!raw || span.from > raw + STALE_MS)) {
    st.sleptAt = span.from;
    st.sleepMarkAt = st.sleepMarkAt || span.from;
    if (save(st)) return { changed: true, sleptAt: span.from, why: span.why };
  }
  return { changed: false };
}

/** 给提示词/面板用的一句话：上一觉睡了多久、这一次是从什么时候睡下的。 */
export function sleepLine(state, now = Date.now()) {
  const st = state || {};
  const last = st.lastSleep && Number(st.lastSleep.minutes);
  const cur = st.awake === false ? sleepSpan(st, now) : null;
  const h = (m) => (Math.round((Number(m) / 60) * 10) / 10);
  const parts = [];
  if (cur && cur.minutes > 0) parts.push(`这次睡了 ${h(cur.minutes)} 小时${cur.sure ? '' : '（入睡点是推的）'}`);
  if (last) parts.push(`上一次睡了 ${h(last)} 小时`);
  if (st.awake === false && st.nextAt) parts.push(`打算 ${new Date(Number(st.nextAt)).toTimeString().slice(0, 5)} 起`);
  return parts.join('，');
}

export const _internal = { ST, MIN_SPAN, FLIP_WINDOW, STALE_MS, load, save };
