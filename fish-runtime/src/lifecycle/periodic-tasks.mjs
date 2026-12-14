// lifecycle/periodic-tasks.mjs - 周期性维护任务
// 说话体检、记忆清理等定期执行的任务

/**
 * 判断是否该做说话体检
 * 每天 21:55 之后执行一次
 */
export function shouldRunSpeechCheck(now, lastCheckAt = 0) {
  const date = new Date(now + 8 * 3600_000);
  const hour = date.getUTCHours();
  const min = date.getUTCMinutes();
  const today = date.toISOString().slice(0, 10);

  // 21:55 之后
  if (hour < 21 || (hour === 21 && min < 55)) {
    return false;
  }

  // 今天还没做过
  const lastCheckDate = lastCheckAt > 0
    ? new Date(lastCheckAt + 8 * 3600_000).toISOString().slice(0, 10)
    : '';

  return today !== lastCheckDate;
}

/**
 * 判断是否该做记忆清理
 * 每周一次（6天以上）
 */
export function shouldRunMemorySweep(lastSweepAt = 0, now = Date.now()) {
  const daysSince = (now - lastSweepAt) / 86400_000;
  return daysSince >= 6;
}

/**
 * 判断是否该做日终结算
 * 每天 23:50 之后
 */
export function shouldRunDayEnd(now, lastDayEndDate = '') {
  const date = new Date(now + 8 * 3600_000);
  const hour = date.getUTCHours();
  const min = date.getUTCMinutes();
  const today = date.toISOString().slice(0, 10);

  // 23:50 之后
  if (hour < 23 || (hour === 23 && min < 50)) {
    return false;
  }

  // 今天还没做过
  return today !== lastDayEndDate;
}

/**
 * 获取应该执行的周期任务列表
 */
export function getPeriodicTasksDue({ state, now }) {
  const tasks = [];

  // 说话体检
  if (shouldRunSpeechCheck(now, state.__speechCheckAt || 0)) {
    tasks.push({
      type: 'speech-check',
      priority: 1,
      description: '说话体检（对比真人基线）'
    });
  }

  // 记忆清理
  if (shouldRunMemorySweep(state.__memSweptAt || 0, now)) {
    tasks.push({
      type: 'memory-sweep',
      priority: 2,
      description: '记忆清理（合并重复 + 淡化旧记忆）'
    });
  }

  // 日终结算
  if (shouldRunDayEnd(now, state.__lastDayEndDate || '')) {
    tasks.push({
      type: 'day-end',
      priority: 3,
      description: '日终结算（统计今日活动）'
    });
  }

  return tasks.sort((a, b) => a.priority - b.priority);
}

/**
 * 执行说话体检（需要在 run.mjs 中实现具体逻辑）
 */
export function prepareSpeechCheckTask() {
  return {
    action: 'run-speech-check',
    callback: 'runSpeechCheck',
    updateState: { __speechCheckAt: Date.now() }
  };
}

/**
 * 执行记忆清理（需要在 run.mjs 中实现具体逻辑）
 */
export function prepareMemorySweepTask() {
  return {
    action: 'run-memory-sweep',
    callback: 'weeklySweep',
    updateState: { __memSweptAt: Date.now() }
  };
}

/**
 * 执行日终结算
 */
export function prepareDayEndTask() {
  return {
    action: 'run-day-end',
    callback: 'dayEndIfDue',
    updateState: { __lastDayEndDate: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10) }
  };
}
