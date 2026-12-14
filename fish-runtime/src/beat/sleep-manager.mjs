// 睡眠管理模块：处理睡眠状态、醒来逻辑
// 从 run.mjs 提取

import { logLine } from '../config.mjs';
import { saveState } from '../state.mjs';
import { sleepRecover } from '../vital.mjs';

/**
 * 检查并处理睡眠状态
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {function} scheduleBeat - 调度下一次心跳的函数
 * @param {function} say - 输出函数
 * @returns {Promise<boolean>} 是否正在睡眠（需要跳过本拍）
 */
export async function handleSleep(st, now, scheduleBeat, say) {
  // 如果醒着，不需要处理睡眠
  if (st.awake !== false) return false;

  // 整理睡眠状态（防止 sleptAt 停在很久之前）
  try {
    const __tb = await import('../sleepbook.mjs');
    __tb.tidySleepState(st, now);
  } catch {}

  // 计算醒来时间
  let __wakeAt = Number(st.nextAt || 0);
  if (!(__wakeAt > 0)) {
    // 如果没有设置醒来时间，默认早上 8 点
    const __d = new Date(now);
    __d.setHours(8, 0, 0, 0);
    if (__d.getTime() <= now) __d.setDate(__d.getDate() + 1);
    __wakeAt = __d.getTime();
  }

  // 如果到了醒来时间，处理醒来
  if (now >= __wakeAt) {
    return await wakeUp(st, now, say);
  }

  // 还没到醒来时间，继续睡
  const __sleepMin = Math.round((__wakeAt - now) / 60_000);
  logLine({
    mode: 'beat',
    kind: 'sleeping-skip',
    wakeAt: new Date(__wakeAt).toLocaleString('zh-CN', { hour12: false }),
    sleepMin: __sleepMin
  });

  // 调度到醒来时间
  scheduleBeat(Math.max(60_000, __wakeAt - now));
  return true;
}

/**
 * 处理醒来逻辑
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {function} say - 输出函数
 * @returns {Promise<boolean>} 总是返回 false（已经醒了，可以继续执行）
 */
async function wakeUp(st, now, say) {
  try {
    const __sb = await import('../sleepbook.mjs');
    const __w = __sb.wakeNow(st, { why: '到点自己醒', at: now, force: true });

    if (!__w.ok) {
      throw new Error(__w.why || 'wake failed');
    }

    // 计算睡了多久
    const __slept = Math.max(0, Math.round((now - Number(st.sleptAt || now)) / 60_000));

    // 恢复精力和体力
    const __v = sleepRecover(st, __slept, now);

    // 更新情感网络
    try {
      (await import('../feelvec.mjs')).feel('睡了一觉', '睡醒了');
    } catch {}

    try {
      (await import('../feelnet.mjs')).beat('睡了一觉', '睡醒了');
    } catch {}

    logLine({
      mode: 'vital',
      kind: 'sleep-recover',
      minutes: __slept,
      mental: Math.round(__v.mental),
      body: Math.round(__v.body)
    });
  } catch (e) {
    // 如果 sleepbook 出错，手动设置醒来状态
    st.awake = true;
    st.wokeAt = now;
    logLine({
      mode: 'vital',
      kind: 'sleep-recover-fail',
      error: String(e?.message ?? e).slice(0, 80)
    });
  }

  saveState(st);
  say('[自己醒了]', '到点了，不用谁叫');
  logLine({
    mode: 'beat',
    kind: 'self-wake',
    at: now,
    sleptFrom: Number(st.sleptAt || 0)
  });

  return false; // 已经醒了，继续执行
}

/**
 * 检查是否应该睡觉
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @returns {boolean} 是否应该睡觉
 */
export function shouldSleep(st, now) {
  if (st.awake === false) return false; // 已经在睡了

  // 这里可以添加判断逻辑，比如：
  // - 精神值过低
  // - 到了固定的睡眠时间
  // - 主动决定要睡觉

  return false; // 暂时保持简单逻辑
}
