// lifecycle/wake-sleep.mjs - 睡眠/唤醒管理
// 管理睡眠状态、睡眠窗口、自然醒来

/**
 * 记录睡眠状态变化
 * @param {object} options
 * @returns {object} 睡眠状态信息
 */
export function trackSleepState({ currentAsleep, lastAsleep, sleepSinceAt, now, MOR }) {
  const state = {
    justFellAsleep: false,
    justWokeUp: false,
    sleepSinceAt: sleepSinceAt
  };

  // 刚入睡
  if (currentAsleep && lastAsleep !== true) {
    state.justFellAsleep = true;
    state.sleepSinceAt = now;
  }

  // 刚醒来
  if (!currentAsleep && lastAsleep === true) {
    state.justWokeUp = true;
    // 记录睡眠断层
    if (MOR && sleepSinceAt) {
      try {
        MOR.noteSleepWake({ from: sleepSinceAt, now });
      } catch (e) {
        // 静默失败
      }
    }
  }

  return state;
}

/**
 * 判断是否在睡觉
 * @param {object} state - 系统状态
 * @param {number} now - 当前时间
 * @returns {boolean}
 */
export function isSleeping(state, now) {
  // 以 awake 标志为准
  return state.awake === false;
}

/**
 * 计算睡眠时长
 * @param {object} state
 * @param {number} now
 * @returns {number} 小时数
 */
export function hoursAwake(state, now) {
  const wokeAt = Number(state.wokeAt || now);
  return Math.max(0, (now - wokeAt) / 3600000);
}

/**
 * 判断是否应该睡觉
 * 检查: 夜晚时间、醒太久、精力耗尽、安静时长
 */
export function shouldGoToSleep({ state, now, quietMin }) {
  const hour = new Date(now + 8 * 3600_000).getUTCHours();
  const isNight = hour >= 23 || hour < 7;
  const awakeHours = hoursAwake(state, now);
  const mental = state.vital?.mental || 80;

  // 已经在睡
  if (state.awake === false) {
    return { should: false, reason: 'already-asleep' };
  }

  // 精力耗尽
  if (mental < 12) {
    return { should: true, reason: `脑子耗到 ${Math.round(mental)}/100 撑不住了` };
  }

  // 夜晚且醒太久
  if (isNight && awakeHours >= 16 && quietMin > 25) {
    return { should: true, reason: `醒着 ${awakeHours.toFixed(0)} 小时了` };
  }

  // 白天但醒太久
  if (!isNight && awakeHours >= 20 && quietMin > 25) {
    return { should: true, reason: `醒着 ${awakeHours.toFixed(0)} 小时了` };
  }

  return { should: false, reason: 'not-tired' };
}

/**
 * 计算下次唤醒时间
 * @param {number} now
 * @param {number} sleepHours - 预计睡眠时长
 * @returns {number} 唤醒时间戳
 */
export function calculateWakeTime(now, sleepHours = 8) {
  const wakeAt = now + sleepHours * 3600_000;

  // 对齐到整点或半点
  const date = new Date(wakeAt + 8 * 3600_000);
  const min = date.getUTCMinutes();

  if (min < 15) {
    date.setUTCMinutes(0, 0, 0);
  } else if (min < 45) {
    date.setUTCMinutes(30, 0, 0);
  } else {
    date.setUTCHours(date.getUTCHours() + 1, 0, 0, 0);
  }

  return date.getTime() - 8 * 3600_000;
}

/**
 * 判断是否应该醒来
 * @param {object} state
 * @param {number} now
 * @returns {boolean}
 */
export function shouldWakeUp({ state, now }) {
  if (state.awake !== false) {
    return false; // 已经醒着
  }

  const nextAt = Number(state.nextAt || 0);

  // 到了预定唤醒时间
  if (nextAt > 0 && now >= nextAt) {
    return true;
  }

  return false;
}

/**
 * 执行入睡
 */
export function sleep({ state, reason, now, wakeHours = 8 }) {
  const nextAt = calculateWakeTime(now, wakeHours);

  return {
    awake: false,
    sleptAt: now,
    sleepReason: reason,
    nextAt: nextAt,
    nextWhy: '睡觉时间到了该醒了',
    nextSource: 'sleep'
  };
}

/**
 * 执行醒来
 */
export function wakeUp({ state, now }) {
  return {
    awake: true,
    wokeAt: now,
    sleepReason: '',
    nextAt: 0,
    nextWhy: '',
    nextSource: ''
  };
}
