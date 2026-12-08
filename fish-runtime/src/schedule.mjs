// 心跳：不按固定钟点叫醒，按"出了什么事"和"等了多久"决定下一次
// 三条规矩：①夜里不叫 ②手上的事没做完就问一句"还在做吗" ③什么都不做也是一个合法决定
import { hoursAwake, planSleepMinute, tiredness, moodNow } from './state.mjs';
// 2026-12-01：能量条退场，改回人类作息

/** 她今天准备几点睡（分钟，0~1439）；跨午夜用 >=1440 表示次日 */
export function sleepAt(state, now = Date.now()) {
  return planSleepMinute(state, now);
}

function nowMinute(now = Date.now()) {
  const d = new Date(now);
  return d.getHours() * 60 + d.getMinutes();
}

/** 现在是不是该睡的时候（2026-11-30 改）：不看钟点，只看能量条。
 *  能量见底就躺下充电，充满自己醒——人类作息那一套全部退场。 */
/** 现在是不是该睡了：她自己说了算（awake 标记），没表态就看钟点。
 *  2026-12-01 主人定：理论八点起、二十四点睡，实际由他自己定。 */
export function nightNow(now = Date.now()) {
  const h = new Date(now).getHours();
  // 2026-12-06 清掉 h>=24：getHours() 永远 0–23，那半个判断是死的（写的时候想的是 24 点，其实等价于 h<8）
  return h < 8;
}

export function minutesToMorning(now = Date.now()) {
  const d = new Date(now);
  const m = new Date(now);
  if (d.getHours() < 8) m.setHours(8, 0, 0, 0);
  else { m.setDate(m.getDate() + 1); m.setHours(8, 0, 0, 0); }
  return Math.max(1, Math.round((m.getTime() - now) / 60_000));
}

/** 2026-12-01 主人：8 点醒要留活口——下床的条件是「到了她的点 + 他那边醒着」。
 *  他要是凌晨还在说话，就顺延到他最后一句之后七小时（最多到十一点）。 */
export function wakeMinutes(state, now = Date.now()) {
  const wake = new Date(now);
  wake.setHours(8, 0, 0, 0);
  if (wake.getTime() <= now) wake.setDate(wake.getDate() + 1);
  const last = Number(state?.lastMsgAt || 0);
  if (last > 0) {
    const shifted = last + 7 * 3600_000;
    const cap = new Date(wake);
    cap.setHours(11, 0, 0, 0);
    if (shifted > wake.getTime() && shifted <= cap.getTime()) wake.setTime(shifted);
  }
  return Math.max(1, Math.round((wake.getTime() - now) / 60_000));
}

export function isSleeping(state, now = Date.now()) {
  if (state && state.awake === false) return true;
  if (state && state.awake === true) return false;
  return nightNow(now);
}

/** 过了睡点还醒着（该提醒自己该睡了，但不硬拽） */
export function sleepOverdue(state, now = Date.now()) {
  // 醒太久就是该睡了；不按"几点"算，按她撑了多久算
  if (state.awake === false) return false;
  return hoursAwake(state, now) >= 18;
}

/** 离睡点还有多少分钟（负数 = 已过） */
export function minutesToSleep(state, now = Date.now()) {
  const start = Number(planSleepMinute(state, now));
  const d = new Date(now);
  d.setHours(Math.floor(start / 60) % 24, start % 60, 0, 0);
  let t = d.getTime();
  if (t <= now) t += 24 * 3600_000;
  return Math.round((t - now) / 60_000);
}

/**
 * 下一次该多久之后醒（分钟）。
 * - 他刚说过话：几分钟内就会想接
 * - 手上有事：一边做一边看
 * - 久没人理：越等越久（指数退避，封顶 2 小时）
 */
export function nextGapMinutes(state, now = Date.now(), { lastMessageAt = 0, idleMinutes: idleMin = 0 } = {}) {
  const base = 18;
  let gap = base;
  const sinceMsg = lastMessageAt ? (now - lastMessageAt) / 60_000 : 9999;
  if (sinceMsg < 20) gap = 7;
  else if (state.doing) gap = 10;
  else {
    const idleH = Math.max(0, idleMin) / 60;
    gap = base * Math.min(4, 1 + idleH * 0.25);
  }
  // 累了想多歇一会儿
  const tiers = tiredness(state, now);
  if (tiers >= 4) gap *= 1.6;
  gap *= 0.85 + Math.random() * 0.3;
  return Math.max(4, Math.min(120, Math.round(gap)));
}

// 2026-12-04：以前没有 learn——她真去学了，时间账上也只会落进 idle，
// 于是「今天学没学」这件事在她的提示词里根本看不见（主人 11-27 立的规矩 #65 就挂在这上面）。
// 2026-12-05 体检 bug 26：'todo'、'make' 不在白名单里，她做待办/写东西的时间一律落进 idle，
// 于是「今天干了什么」的账上只看见 idle。
const LEDGER_KINDS = ['browse', 'think', 'speak', 'learn', 'todo', 'make', 'rest', 'nothing', 'idle'];

// 每一类「一次」最多能占多久：两拍之间隔了 40 分钟，不等于她说了 40 分钟话。
// 超出的部分记成 idle（待着、走神、没记账的空档），别把空档算成她在做某件事。
const LEDGER_CAP_MIN = { browse: 40, think: 25, speak: 6, learn: 60, todo: 40, make: 60, rest: 240, nothing: 180, idle: 240 };

/** 今天的分钟账（kind -> 分钟）。没有就现建。 */
export function ledgerOf(state, now = Date.now()) {
  const d = new Date(now);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const l = state?.timeLedger;
  if (!l || l.day !== day) return { day, minutes: {}, minutesRaw: {}, lastAt: now };
  return {
    day,
    minutes: { ...(l.minutes ?? {}) },
    minutesRaw: { ...(l.minutesRaw ?? {}) },
    lastAt: Number(l.lastAt ?? now),
  };
}

/** 记一段时间的去向（同一天累加；跨天重开） */
export function addLedger(state, kind, ms, now = Date.now()) {
  const l = ledgerOf(state, now);
  const min = Math.max(0, Math.round(Number(ms) / 60_000));
  const k = LEDGER_KINDS.includes(kind) ? kind : 'idle';
  if (min > 0) {
    // 两个账：minutes 是「对外展示/排他用」的封顶账（防 40 分钟空档算成说话），
    //   minutesRaw 是不封顶的真账（2026-11-26：封顶后 browse 永远到不了 90 分钟，
    //   排他规则失效，她整天看起来「没干什么」）。判断一律用 minutesRaw。
    l.minutesRaw = { ...(l.minutesRaw ?? {}) };
    l.minutesRaw[k] = (l.minutesRaw[k] ?? 0) + min;
    const cap = Number(LEDGER_CAP_MIN[k] ?? 60);
    const used = Math.min(min, cap);
    l.minutes[k] = (l.minutes[k] ?? 0) + used;
    const rest = min - used;
    if (rest > 0) l.minutes.idle = (l.minutes.idle ?? 0) + rest;
  }
  l.lastAt = now;
  state.timeLedger = l;
  return l;
}

/** 一天里某一类花得太多了吗（用于排他：做了 A 就没做 B） */
export function ledgerLine(state, now = Date.now()) {
  const l = ledgerOf(state, now);
  const parts = LEDGER_KINDS.filter((k) => (l.minutes[k] ?? 0) > 0).map((k) => `${k} ${l.minutes[k]} 分`);
  return parts.length === 0 ? '' : parts.join(' · ');
}

/**
 * 醒来这一下做什么。返回 { kind, why }
 * kind: speak(想跟他说句话) / browse(刷会儿) / think(琢磨一件事) / rest(歇着) / nothing(什么都不做)
 */
export function pickActivity(state, now = Date.now(), { lastMessageAt = 0, idleMinutes: idleMin = 0, planBlock = null, emptyStreak = 0 } = {}) {
  const tiers = tiredness(state, now);
  const mood = Number((() => { try { return moodNow(state, now); } catch { return state.mood?.score ?? 60; } })());
  const sinceMsg = lastMessageAt ? (now - lastMessageAt) / 60_000 : 9999;
  const pending = Array.isArray(state.pending) ? state.pending.length : 0;
  const r = Math.random();

  if (state.doing) {
    // 2026-12-01：doing.topic 里存的常常是 pick.why 那句心情话（「累，什么都不想干」），
    // 当待办标题念出来就成了「手上还有『累，什么都不想干』」——看着像有病。只有像件事的才引用。
    const t = String(state.doing.topic ?? '').replace(/^手上(那件|还有)/, '').trim();
    const looksLikeTask = t.length >= 4 && t.length <= 30 && !/累|不想|没劲|没意思|困|烦|歇|发呆|随便|不知道|再说吧|算了/.test(t);
    return { kind: 'think', why: looksLikeTask ? `手上那件「${t.slice(0, 16)}」做到一半，看看还剩什么` : '手里那件事做到一半，看看还剩什么' };
  }
  // 空转治理（2026-11-26）：连着三拍什么也没落下（一直待着/歇着），就挑一件能做完的事
  if (emptyStreak >= 3 && tiers < 4) {
    return { kind: 'browse', why: '连着几拍手里什么都没落下，这一拍看点能完的', byStreak: true };
  }
  if (tiers >= 4) {
    return r < 0.65 ? { kind: 'rest', why: '累到第四层了，先歇' } : { kind: 'nothing', why: '累，什么都不想干' };
  }
  if (pending > 0 && r < 0.45) {
    return { kind: 'todo', why: `有件答应过的事挂着（${pending} 件）` };
  }
  // 日程（2026-11-25）：这一段她打算专心，就别去说话；这一段闲，才可以想他
  if (planBlock && typeof planBlock === 'object') {
    const act = String(planBlock.activity ?? '').slice(0, 24);
    if (planBlock.availability === 'sleep' && r < 0.9) {
      return { kind: 'rest', why: `日程上这一段是睡（${act}）`, byPlan: true };
    }
    if (planBlock.availability === 'busy' && r < 0.75) {
      return { kind: 'todo', why: `日程上这一段在「${act}」`, byPlan: true };
    }
    if (planBlock.availability === 'idle' && sinceMsg > 45 && r < 0.5) {
      return { kind: 'speak', why: `日程上这一段是闲的（${act}），他也许有空`, byPlan: true };
    }
  }
  if (sinceMsg > 90 && idleMin > 90 && r < 0.5) {
    return { kind: 'speak', why: '好久没说话了，有点想他' };
  }
  if (mood <= 35 && r < 0.6) {
    return { kind: 'rest', why: '心里不痛快，先缓一缓' };
  }
  // 惯性（2026-11-25）：人不是每一拍都从头推理一遍，六成时候会顺着上一件顺手的事做下去。
  // 只有 browse/think/nothing/rest 能靠惯性重复：说多了像复读，不靠惯性重复。
  const lastKind = String(state?.rhythm?.lastKind ?? '');
  if (['browse', 'nothing', 'rest'].includes(lastKind) && Math.random() < 0.6) {
    const NAME = { browse: '看点东西', nothing: '待着', rest: '歇着' };
    return { kind: lastKind, why: `上一拍是「${NAME[lastKind]}」，顺着做下去`, habit: true };
  }
  // 时间账排他（2026-11-25）：一天就那么多分钟，某一类已经占太多，就让给别的
  try {
    const l = ledgerOf(state, now);
    // 判断用不封顶的真账（minutesRaw），展示用封顶账
    const spent = (k) => Number((l.minutesRaw ?? l.minutes)?.[k] ?? 0);
    const total = LEDGER_KINDS.reduce((a, k) => a + spent(k), 0);
    if (total >= 60) {
      const heavy = spent('browse') >= 90 && spent('think') < 30 && r < 0.6;
      if (heavy) return { kind: 'todo', why: `今天已经刷了 ${spent('browse')} 分钟了，换点事做`, exclusive: false /* 2026-11-25 解除硬性：只提示 */ };
      if (spent('speak') >= 30 && spent('browse') < 60 && r < 0.5) {
        return { kind: 'browse', why: '今天话已经说了不少，也可以先看点东西', exclusive: false };
      }
    }
  } catch {}

  if (r < 0.35) return { kind: 'browse', why: '想看点东西' };
  if (r < 0.55) return { kind: 'nothing', why: '有点事在脑子里转，但不急着做' };
  if (r < 0.75) return { kind: 'nothing', why: '什么都不想做，就这么待着' };
  return { kind: 'rest', why: '坐一会儿' };
}

/** 白天的第一句话：醒了 */
export function wakeLine(state, now = Date.now()) {
  const h = hoursAwake(state, now);
  return `我刚醒，睡了 ${state.sleptAt ? Math.round((Number(state.wokeAt || now) - Number(state.sleptAt)) / 3600_000 * 10) / 10 : '?'} 小时，已经醒着 ${h} 小时了。`;
}
