/**
 * 睡眠判断和日程管理模块
 * 从 run.mjs beat() 函数中提取（2026-12-13）
 *
 * 职责：
 * - 我的自主入睡判断（按日程）
 * - 我的生理极限入睡保护
 * - 我的睡眠状态处理
 * - 我的醒来处理
 */

import { logLine } from '../config.mjs';
import { hoursAwake as __hoursAwake, planSleepMinute as __planSleepMinute, saveState } from '../state.mjs';
import { isSleeping } from '../schedule.mjs';
import { currentBlock, loadPlan } from '../decide.mjs';
import { endDoing } from '../doing.mjs';
import { nightNow, wakeMinutes } from '../schedule.mjs';
import { sleepRecover } from '../vital.mjs';
import { markSlept } from '../rhythm.mjs';
import { dayEndIfDue } from '../dayend.mjs';
import { dayStr } from '../state.mjs';
import * as CLK from '../clock.mjs';

/**
 * 检查并执行自主入睡（按日程）
 * @param {Object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {Function} say - 日志输出函数
 * @param {Function} scheduleBeat - 调度下一拍的函数
 * @param {Function} dreamIfDue - 睡前复盘函数
 * @param {Object} db - 数据库连接
 * @returns {Promise<boolean>} 是否进入睡眠（true = 已睡，调用者应该 return）
 */
export async function checkAutoSleep(st, now, say, scheduleBeat, dreamIfDue, db) {
  try {
    const __d = new Date(now);
    const __nowMin = __d.getHours() * 60 + __d.getMinutes();

    // 2026-12-06：解开被 `false &&` 焊死的自主入睡逻辑——完全尊重她自己排的 plan.json 睡眠时段，
    // 且主人超过 25 分钟没说话时不打断对话，自然复盘并睡到她自己定的起床点（睡眠期间 0 LLM 消耗）。
    const __pbS = currentBlock(loadPlan(), now);
    const __quietMin = (now - Number(st.lastMsgAt || 0)) / 60_000;
    // 2026-12-07 修：日程里的「午睡」段也标 availability=sleep，于是白天安静 25 分钟就真翻成睡着。
    //   白天只认她自己明说要睡（react→relay 那条路），日程的睡眠段到夜里才作数。
    const __dayLight = __nowMin >= 9 * 60 && __nowMin < 20 * 60;
    const __flipGap = now - Number(st.lastFlipAt || 0);

    if (__pbS && __pbS.availability === 'sleep' && st.awake !== false && __quietMin > 25 && !__dayLight && __flipGap > 60_000) {
      try { await dreamIfDue(st, now); } catch {}
      const __reason = '到我自己排的睡觉点了，他也安静了一会儿';
      try {
        const __sbPlan = await import('../sleepbook.mjs');
        __sbPlan.sleepNow(st, { why: __reason, at: now, force: false });
      } catch {
        st.awake = false;
        st.sleptAt = now;
        st.sleepReason = __reason;
      }
      st.focus = null;
      const __to = String(__pbS.to || '08:30').split(':');
      const __wakeMin = (Number(__to[0]) * 60 + Number(__to[1])) % 1440;
      const __waitMin = Math.max(30, (__wakeMin - __nowMin + 1440) % 1440);
      CLK.setNext(now + __waitMin * 60_000, { source: 'auto', state: st });
      st.rhythm = { lastMin: __waitMin, why: '按我自己的作息去睡了', source: 'sleep', at: now };
      saveState(st);
      try { const __de = dayEndIfDue({ now, db }); if (__de.ok) say('[今天到这儿]', __de.text); } catch {}
      say('[睡了]', '我自己排的这一段是睡觉，' + Math.floor(__wakeMin / 60) + ':' + String(__wakeMin % 60).padStart(2, '0') + ' 再醒');
      logLine({ mode: 'beat', kind: 'sleep', source: 'plan', nextMin: __waitMin });
      scheduleBeat(__waitMin * 60_000);
      return true;
    }
    return false;
  } catch (e) {
    logLine({ mode: 'sleep-schedule', kind: 'auto-sleep-error', error: String(e?.message ?? e).slice(0, 100) });
    return false;
  }
}

/**
 * 检查生理极限入睡保护
 * @param {Object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {Function} say - 日志输出函数
 * @param {Function} scheduleBeat - 调度下一拍的函数
 * @param {Function} dreamIfDue - 睡前复盘函数
 * @returns {Promise<boolean>} 是否进入睡眠（true = 已睡，调用者应该 return）
 */
export async function checkForceSleep(st, now, say, scheduleBeat, dreamIfDue) {
  try {
    let __awakeH = __hoursAwake(st, now);
    const __d = new Date(now);
    const __nowMin = __d.getHours() * 60 + __d.getMinutes();
    const __sleepMin = Number(__planSleepMinute(st, now)) || (20 * 60);
    const __pastSleep = __nowMin >= __sleepMin || __nowMin < 8 * 60;

    // 生理极限自然入睡保护：夜间（23:30~07:30）且连续醒 ≥16 小时或大脑精力 < 12，且主人已安静 ≥25 分钟
    const __night = __nowMin >= 23 * 60 + 30 || __nowMin < 7 * 60 + 30;
    const __mentalNow = Number(st?.vital?.mental ?? 100);
    const __quietMin2 = (now - Number(st.lastMsgAt || 0)) / 60_000;

    // 白天醒太久的日期翻转保护
    if (st.awake !== false && !__night && __nowMin >= 8 * 60 && __nowMin < 12 * 60 && __awakeH >= 20) {
      st.wokeAt = new Date(now).setHours(8, 0, 0, 0);
      saveState(st);
      say('[新的一天]', '记岔了，我按今天早上醒过来算');
      logLine({ mode: 'beat', kind: 'day-rollover', wasAwakeH: __awakeH });
      __awakeH = __hoursAwake(st, now);
    }

    if (__night && st.awake !== false && __quietMin2 > 25 && (__awakeH >= 16 || __mentalNow < 12 || (__awakeH >= 13 && __pastSleep))) {
      try { await dreamIfDue(st, now); } catch {}
      const __reason2 = __mentalNow < 12 ? `脑子耗到 ${Math.round(__mentalNow)}/100 撑不住了` : ('醒着 ' + __awakeH + ' 小时了');
      try {
        const __sbNight = await import('../sleepbook.mjs');
        __sbNight.sleepNow(st, { why: __reason2, at: now, force: true });
      } catch {
        st.awake = false;
        st.sleptAt = now;
        st.sleepReason = __reason2;
      }
      st.focus = null;

      // 计算醒来时间
      const __wakeAtMin = getWakeAtMinutes(now);
      const __waitMin = Math.max(30, (__wakeAtMin - __nowMin + 1440) % 1440);
      CLK.setNext(now + __waitMin * 60_000, { source: 'auto', state: st });
      st.rhythm = { lastMin: __waitMin, why: '睡到 ' + Math.floor(__wakeAtMin / 60) + ':' + String(__wakeAtMin % 60).padStart(2, '0'), source: 'sleep', at: now };
      saveState(st);
      say('[睡了] ' + st.sleepReason + '，睡到 ' + Math.floor(__wakeAtMin / 60) + ':' + String(__wakeAtMin % 60).padStart(2, '0'));
      logLine({ mode: 'beat', kind: 'sleep', hoursAwake: __awakeH, mental: Math.round(__mentalNow), nextMin: __waitMin });
      scheduleBeat(__waitMin * 60_000);
      return true;
    }
    return false;
  } catch (e) {
    logLine({ mode: 'sleep-schedule', kind: 'force-sleep-error', error: String(e?.message ?? e).slice(0, 100) });
    return false;
  }
}

/**
 * 处理睡眠状态（已经在睡的情况）
 * @param {Object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {Function} say - 日志输出函数
 * @param {Function} scheduleBeat - 调度下一拍的函数
 * @param {number} beatCount - 当前拍数
 * @returns {Promise<boolean>} 是否仍在睡眠中（true = 继续睡，调用者应该 return）
 */
export async function handleSleepingState(st, now, say, scheduleBeat, beatCount) {
  try {
    if (!isSleeping(st, now)) {
      return false;
    }

    // 睡着时手上那件先收掉，不然醒来「收手」报的是昨晚那件、实际做了八小时
    try { endDoing(st, { result: '能量见底了，手上那件先搁着', now }); } catch {}

    // 2026-12-01：睡到早上八点（或她自己定的点），不看能量条
    let __until8 = 0;
    try { __until8 = nightNow(now) ? Math.max(1, wakeMinutes(st, now)) : 0; } catch { __until8 = 60; }

    if (__until8 <= 0) {
      // 充到 100 了：自己醒，不等任何人叫
      // 2026-12-06：同样走 sleepbook，先把这一觉归档再写醒（原来这儿手写 wokeAt，把入睡点丢了）
      try {
        const __sb2 = await import('../sleepbook.mjs');
        const __w2 = __sb2.wakeNow(st, { why: '能量充满了', at: now, force: true });
        if (!__w2.ok) throw new Error(__w2.why || 'wake failed');
        const __sleptMin = Math.max(0, Math.round((now - Number(st.sleptAt ?? now)) / 60_000));
        const __v = sleepRecover(st, __sleptMin, now);
        try { (await import('../feelvec.mjs')).feel('睡了一觉', '能量充满了'); } catch {}
        try { (await import('../feelnet.mjs')).beat('睡了一觉', '能量充满了'); } catch {}
        logLine({ mode: 'vital', kind: 'sleep-recover', minutes: __sleptMin, mental: Math.round(__v.mental), body: Math.round(__v.body) });
      } catch (e) {
        st.awake = true;
        st.wokeAt = now;
        logLine({ mode: 'vital', kind: 'sleep-recover-fail', error: String(e?.message ?? e).slice(0, 80) });
      }
      saveState(st);
      say('[自己醒了]', '能量充满了，不用谁叫');
      logLine({ mode: 'beat', kind: 'self-wake', at: now, sleptFrom: Number(st.sleptAt || 0) });
      return false; // 醒了，继续往下走
    } else {
      // 还要继续睡
      const wait = Math.max(2, Math.min(240, __until8)) * 60_000;
      CLK.setNext(now + wait, { source: 'auto', state: st });
      saveState(st);
      say(`[beat ${beatCount}] 睡着中，${Math.round(wait / 60000)} 分钟后再看`);
      logLine({ mode: 'beat', sleeping: true, nextMin: Math.round(wait / 60000) });
      scheduleBeat(wait);
      return true; // 继续睡，调用者应该 return
    }
  } catch (e) {
    logLine({ mode: 'sleep-schedule', kind: 'sleeping-state-error', error: String(e?.message ?? e).slice(0, 100) });
    return false;
  }
}

/**
 * 计算醒来时间（分钟）
 * 我几点该醒：跟日程走（日程写「02:10–09:30 睡」就按 09:30），读不到才回早八点
 * @param {number} now - 当前时间戳
 * @returns {number} 醒来时间（一天中的分钟数，0-1439）
 */
function getWakeAtMinutes(now) {
  try {
    const __pl = loadPlan();
    const __cur = currentBlock(__pl, now);
    const __pick = (__cur && __cur.availability === 'sleep' && __cur.to) ? __cur
      : (__pl.blocks || []).find((b) => b && b.availability === 'sleep' && b.to);
    if (__pick) {
      const [h, m] = String(__pick.to).split(':').map(Number);
      if (Number.isFinite(h)) return h * 60 + (Number.isFinite(m) ? m : 0);
    }
  } catch {}
  return 8 * 60; // 默认早上 8 点
}

/**
 * 标记已睡时间（供外部调用）
 */
export function markSleptWrapper(st, now) {
  try {
    markSlept(st, now);
  } catch (e) {
    logLine({ mode: 'sleep-schedule', kind: 'mark-slept-error', error: String(e?.message ?? e).slice(0, 100) });
  }
}
