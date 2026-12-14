// lifecycle/heartbeat.mjs - 心跳调度核心逻辑
// 第一阶段：提取纯函数部分，保持兼容性

/**
 * 检查是否应该触发神经元放电
 * @param {object} state - 当前状态
 * @param {object} pot - 电位状态
 * @param {boolean} busy - 是否忙碌
 * @param {object} beatTimer - 心跳定时器
 * @param {number} now - 当前时间
 * @returns {object} { shouldFire, reason }
 */
export function shouldTriggerNeuron({ state, pot, busy, beatTimer, now }) {
  // 额度用尽
  if (quotaPauseNeeded(state, now)) {
    return { shouldFire: false, reason: 'quota-exhausted' };
  }

  // 睡眠中
  if (state.awake === false) {
    return { shouldFire: false, reason: 'sleeping' };
  }

  // 忙碌中
  if (busy) {
    return { shouldFire: false, reason: 'busy' };
  }

  // 有自主排程（非睡眠）
  const sleeping = state.awake === false;
  const hasSelfSchedule = !sleeping && (beatTimer !== null || Number(state.nextAt || 0) > now + 5000);

  if (hasSelfSchedule) {
    return { shouldFire: false, reason: 'has-schedule' };
  }

  return { shouldFire: true, reason: 'ready' };
}

/**
 * 检查额度是否用尽需要暂停
 */
function quotaPauseNeeded(state, now) {
  // 从 run.mjs 的 quotaPauseInfo 提取逻辑
  const money = state.money || {};
  const hardLimit = 90; // 硬线
  const softLimit = 15; // 软线

  if (money.spendYuan >= hardLimit) {
    return true;
  }

  // 简化版，完整逻辑需要从原函数迁移
  return false;
}

/**
 * 计算神经元输入增益
 * @param {object} state - 当前状态
 * @param {number} now - 当前时间
 */
export function calculateNeuronInputs(state, now) {
  const idleMin = state.idleMin || 0;
  const mental = state.vital?.mental || 80;
  const body = state.vital?.body || 80;
  const tier = state.tier || 0;
  const hoursSincePost = (now - (state.lastPostAt || 0)) / 3600000;
  const openProblems = state.openProblems || 0;
  const gaps = state.gaps || 0;

  return {
    idleMin,
    mental,
    body,
    tier,
    hoursSincePost,
    openProblems,
    gaps
  };
}

/**
 * 执行周期性任务（说话体检、记忆清理）
 */
export function runPeriodicTasks({ state, busy, now, callbacks }) {
  const tasks = [];

  // 说话体检（每天21:55）
  if (!busy && shouldRunSpeechCheck(now)) {
    tasks.push({ type: 'speech-check', due: true });
  }

  // 记忆清理（每周一次）
  const lastSweep = Number(state.__memSweptAt || 0);
  if (!busy && now - lastSweep > 6 * 86400_000) {
    tasks.push({ type: 'memory-sweep', due: true });
  }

  return tasks;
}

function shouldRunSpeechCheck(now) {
  const hour = new Date(now + 8 * 3600_000).getUTCHours();
  const min = new Date(now + 8 * 3600_000).getUTCMinutes();
  return hour === 21 && min >= 55;
}

/**
 * 记录生活流水（每15分钟）
 */
export function recordLifeBeat({ state, pot, now, MOR }) {
  if (!MOR) return;

  const asleepNow = state.awake === false;
  const maxP = pot?.neurons
    ? Math.max(...Object.values(pot.neurons).map((n) => Number(n.p) || 0))
    : null;

  MOR.noteLifeBeatIfDue({
    now,
    mental: state.vital?.mental,
    body: state.vital?.body,
    p: maxP,
    asleep: asleepNow,
    doing: String(state.rhythm?.why || ''),
  });

  return { asleepNow };
}
