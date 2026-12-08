// 频率由她自己定（2026-11-25）
// 一次醒来结束时，问她「下一次想什么时候再醒」，她写一个时间点。
// 三条硬边界不是规矩，是物理条件：
//   1. 只能定 3 分钟 ~ 4 小时之间；超过 4 小时要写理由（写了就记着，第二天能看见）
//   2. 睡着时不问（睡了就别叫自己起来）
//   3. 同一件事连着三次都在 10 分钟内醒 → 拉到 30 分钟，并写一句「这件我刚想过了」
import { dayStr } from './state.mjs';

import { readBias } from './bias.mjs';

export const RHYTHM = {
  minMin: 5,        // 最短 5 分钟（2026-11-26：原来 3；太密也只是刷一下，不如给足 5 分钟做点事）
  maxMin: 120,      // 最长 2 小时（原来 480：她动辄给自己定 4~8 小时，一天就没几拍了）
  defaultMin: 15,
  fastMin: 10,
  fastLimit: 3,
  brakeMin: 30,
  busyMin: 5,       // 手上有活时下一拍 5~12 分钟
  busyMax: 12,
};

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ms) => {
  const d = new Date(ms);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
};

export function rhythmLine(state, now = Date.now()) {
  const r = state?.rhythm;
  if (!r || !r.lastAt) return '';
  const ago = Math.round((now - Number(r.lastAt)) / 60000);
  const nextIn = state.nextAt ? Math.round((Number(state.nextAt) - now) / 60000) : null;
  return (
    '[我自己的节奏] 上一拍是我自己定的 ' +
    (Number(r.lastMin) || '?') +
    ' 分钟后（那是 ' +
    ago +
    ' 分钟前），理由：' +
    String(r.why || '没写') +
    (nextIn !== null ? '。下一拍在 ' + hhmm(Number(state.nextAt)) + '（还有 ' + nextIn + ' 分钟）。' : '。')
  );
}

export function gapStats(state) {
  const r = state?.rhythm ?? {};
  return {
    lastMin: Number(r.lastMin ?? 0),
    lastWhy: String(r.why ?? ''),
    lastAt: Number(r.lastAt ?? 0),
    fastStreak: Number(r.fastStreak ?? 0),
    todayCount: Number(r?.day === dayStr(Date.now()) ? r.todayCount ?? 0 : 0),
  };
}

/**
 * 让她自己定下一次。
 * @param {object} o { plan, now, state, context }
 *   plan: async () => {next_at, why}  —— 计划器（一般是问模型）
 * @returns {Promise<{at:number, minutes:number, why:string, source:string, braked?:boolean}>}
 */
export async function decideNext({ plan, now = Date.now(), state = {}, context = '' } = {}) {
  const r = state.rhythm ?? {};
  // 多久回来看一眼，也跟着她这会儿的劲头走（2026-11-27）：
  // 话多想说话就勤快点，累了/闷了就拉长，别把她当成定时器。
  let __b = null;
  try { __b = readBias(state, now); } catch { __b = null; }
  const bounds = { min: RHYTHM.minMin, max: RHYTHM.maxMin, def: RHYTHM.defaultMin };
  if (__b) {
    if (__b.talky >= 0.7) { bounds.min = 4; bounds.def = 10; }
    else if (__b.talky <= 0.33) { bounds.min = 10; bounds.def = 25; bounds.max = Math.max(120, RHYTHM.maxMin); }
    if (__b.tier >= 3) { bounds.min = Math.max(bounds.min, 8); bounds.def = Math.max(bounds.def, 20); }
    if (__b.mood >= 75) bounds.def = Math.max(6, Math.round(bounds.def * 0.8));
  }
  const out = { at: now + bounds.def * 60_000, minutes: bounds.def, why: '', source: 'default' };

  let got = null;
  if (typeof plan === 'function') {
    try {
      got = await plan();
    } catch {
      got = null;
    }
  }

  if (got && (got.next_at || got.nextAt)) {
    const at = toAbsMs(got.next_at ?? got.nextAt, now);
    if (at !== null) {
      const rawMin = Math.round((at - now) / 60_000);
      let minutes = rawMin;
      let braked = false;
      // 边界一：3 分钟 ~ 4 小时
      if (minutes < bounds.min) minutes = bounds.min;
      if (minutes > bounds.max) minutes = bounds.max;
      // 边界三：同一件事连着快醒 → 踩一次刹车
      const sameTopic = String(got.topic ?? got.why ?? '').slice(0, 24) === String(r.lastTopic ?? '').slice(0, 24);
      const fast = minutes <= RHYTHM.fastMin;
      let fastStreak = fast ? Number(r.fastStreak ?? 0) + 1 : 0;
      if (fast && sameTopic && fastStreak >= RHYTHM.fastLimit) {
        minutes = Math.max(minutes, RHYTHM.brakeMin);
        braked = true;
        fastStreak = 0;
      }
      out.at = now + minutes * 60_000;
      out.minutes = minutes;
      out.why = clipped(String(got.why ?? ''), 80);
      out.topic = String(got.topic ?? '').slice(0, 24);
      out.source = 'her';
      out.braked = braked;
      out.fastStreak = fastStreak;
      out.clamped = minutes !== rawMin ? rawMin : null;
      return out;
    }
  }
  // 她没答上来（模型失败/空）：退化成规则表给的时间
  out.at = now + bounds.def * 60_000;
  out.source = 'fallback';
  // 2026-12-05 体检 bug 24：这条退路没把 fastStreak 带出去，调用侧读到 undefined 又当 0 存回去，
  // 连着快节奏拍子一断就清零了。让它照旧往下传。
  // 2026-12-05 体检 bug 24 的补丁第一版自己踩了坑：这里调用的 fastStreak 是成功分支的局部变量，
  // 到这条退路上根本不存在（当天日志里一次 `fastStreak is not defined`）。按上一次存下来的值传。
  out.fastStreak = Number(r.fastStreak ?? 0);
  return out;
}

function clipped(s, n) {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/** "03:12" / "3:12" / "25分钟" / "25" / "2026-11-25T03:12:00" → 毫秒；认不出返回 null */
export function toAbsMs(raw, now = Date.now()) {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  // 钟点：03:12 / 3:12（已过的钟点算明天）
  const hm = s.match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})$/);
  if (hm) {
    const h = Number(hm[1]);
    const mi = Number(hm[2]);
    if (h > 23 || mi > 59) return null;
    const d = new Date(now);
    d.setHours(h, mi, 0, 0);
    let at = d.getTime();
    if (at < now + 60_000) at = toAbsDayLater(h, mi, now, 1);
    return at;
  }
  // 相对分钟：「25」「25分钟」「3分后」——注意不能落到 Date.parse（"10" 会被当成 2001 年）
  const mm = s.match(/^(\d{1,3})\s*(?:分钟|分)?\s*(?:后|之后)?$/);
  if (mm) {
    const n = Number(mm[1]);
    if (!Number.isFinite(n) || n <= 0) return null;
    return now + n * 60_000;
  }
  // 完整日期时间才有资格走 Date.parse
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) {
    const t = Date.parse(s);
    if (!Number.isFinite(t)) return null;
    return t > now ? t : null;
  }
  return null;
}

function toAbsDayLater(h, mi, now, days) {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(h, mi, 0, 0);
  return d.getTime();
}

export function nextPrompt({ state, now, did, spendYuan }) {
  const l = new Date(now);
  const nowStr = pad(l.getHours()) + ':' + pad(l.getMinutes());
  const lines = [
    '你刚醒过一次。现在是 ' + nowStr + '。',
    '刚才这一拍你做了：' + did + '。',
    '今天到现在用了 ' + Number(spendYuan ?? 0).toFixed(3) + ' 块钱，醒了 ' + Number(state?.rhythm?.todayCount ?? 0) + ' 次。',
  ];
  const thoughts = (state?.thoughts ?? []).slice(-2).map((x) => x.text);
  if (thoughts.length > 0) lines.push('脑子里还挂着：' + thoughts.join(' ｜ '));
  lines.push('');
  lines.push('下一次你想什么时候再醒？写一个时间点，不要写「多久之后」。');
  lines.push('可以很短（3 分钟），也可以很久（几个小时）。想清楚那时候你在干嘛。');
  lines.push('只输出一行 JSON：{"next_at":"03:12","why":"下一拍要干什么（一句话）","topic":"这件事叫什么（四五个字）"}');
  return lines.join('\n');
}

export function parseNext(raw) {
  const s = String(raw ?? '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!j || typeof j !== 'object') return null;
    const at = j.next_at ?? j.nextAt ?? j.at;
    if (!at) return null;
    return { next_at: String(at), why: String(j.why ?? ''), topic: String(j.topic ?? '') };
  } catch {
    return null;
  }
}

export function markSlept(state, now = Date.now()) {
  state.rhythm = state.rhythm ?? {};
  state.rhythm.day = dayStr(now);
  state.rhythm.todayCount = Number(state.rhythm.todayCount ?? 0) + 1;
}
