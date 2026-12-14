// lifecycle/potential-manager.mjs - 电位管理辅助
// 封装电位相关的高层操作，简化 pulse() 中的逻辑

import { advancePot, pulsePot, sleepDecay, savePot } from '../potential.mjs';

/**
 * 睡眠时电位衰减
 * @param {object} pot - 电位状态
 * @param {number} now - 当前时间
 * @returns {object} 更新后的电位
 */
export function decayPotentialInSleep(pot, now) {
  sleepDecay(pot, { now });
  savePot(pot);
  return pot;
}

/**
 * 推进电位但不放电（忙碌/有排程时）
 * @param {object} pot
 * @param {object} inputs - 神经元输入
 * @param {number} now
 * @returns {object} 更新后的电位
 */
export function advancePotentialOnly(pot, inputs, now) {
  advancePot(pot, { now, inputs });
  savePot(pot);
  return pot;
}

/**
 * 尝试触发神经元放电
 * @param {object} pot
 * @param {object} inputs
 * @param {number} now
 * @returns {object} { pot, fired: [{id, name, p, theta, shape}] }
 */
export function tryFireNeuron(pot, inputs, now) {
  const result = pulsePot(pot, { now, inputs });
  savePot(result.pot);
  return result;
}

/**
 * 计算神经元输入增益
 * 从 state 提取各项指标，转换为电位输入
 */
export function calculateNeuronInputs(state, now) {
  const idleMin = Math.max(0, (now - Number(state.lastMsgAt || now)) / 60000);
  const mental = Number(state.vital?.mental || 80);
  const body = Number(state.vital?.body || 80);
  const tier = Number(state.tiredness || 0);

  // 距上次发作品的时长
  const lastPostAt = Number(state.lastPostAt || 0);
  const hoursSincePost = lastPostAt > 0 ? (now - lastPostAt) / 3600000 : 24;

  // 未处理问题数
  const openProblems = Number(state.openProblems || 0);

  // 能力缺口数
  const gaps = Number(state.gaps || 0);

  return {
    idleMin,
    mental,
    body,
    tier,
    hoursSincePost,
    openProblems,
    gaps,
    bored: 0, // 未来可以加
    ache: 0,
    stung: 0,
    feedScore: 0
  };
}

/**
 * 格式化神经元触发信息用于日志
 */
export function formatNeuronFire(fired) {
  if (!fired) return null;

  return {
    id: fired.id,
    name: fired.name,
    p: Number(fired.p.toFixed(2)),
    theta: Number(fired.theta.toFixed(2)),
    shape: fired.shape
  };
}
