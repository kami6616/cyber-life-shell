// 额度检查模块：检查是否因额度用尽需要暂停
// 从 run.mjs 提取

import { logLine } from '../config.mjs';

/**
 * 检查额度暂停状态
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @returns {object|null} 暂停信息，如果需要暂停则返回 {until, why}
 */
export function quotaPauseInfo(st, now) {
  const p = st.quotaPause;
  if (!p) return null;
  if (Number(p.until || 0) <= now) return null;
  return { until: p.until, why: p.why || '额度用尽' };
}

/**
 * 检查是否需要暂停，如果需要则返回 true 并调度下一次心跳
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {number} beatCount - 心跳计数
 * @param {function} scheduleBeat - 调度下一次心跳的函数
 * @returns {boolean} 是否需要暂停
 */
export function checkQuotaPause(st, now, beatCount, scheduleBeat) {
  const __qp = quotaPauseInfo(st, now);
  if (!__qp) return false;

  // 每 20 拍记录一次日志，避免日志刷屏
  if (beatCount % 20 === 1) {
    logLine({
      mode: 'beat',
      kind: 'quota-pause',
      until: new Date(__qp.until).toLocaleString('zh-CN', { hour12: false }),
      why: __qp.why
    });
  }

  // 调度下一次心跳：最少 1 分钟，最多 6 小时
  scheduleBeat(Math.max(60_000, Math.min(__qp.until - now, 6 * 3600_000)));
  return true;
}

/**
 * 设置额度暂停
 * @param {string} why - 暂停原因
 * @param {number} until - 暂停到什么时候（时间戳，默认次日凌晨5点）
 * @returns {Promise<object|null>} 暂停信息
 */
export async function setQuotaPause(why, until = quotaResetAt()) {
  try {
    const { loadState, saveState } = await import('../state.mjs');
    const s = loadState();
    s.quotaPause = { until, at: Date.now(), why: String(why || '').slice(0, 120) };
    saveState(s);
    return s.quotaPause;
  } catch {
    return null;
  }
}

/**
 * 清除额度暂停
 * @param {string} why - 恢复原因
 * @returns {Promise<boolean>} 是否成功清除
 */
export async function clearQuotaPause(why = '') {
  try {
    const { loadState, saveState } = await import('../state.mjs');
    const s = loadState();
    if (!s.quotaPause) return false;
    delete s.quotaPause;
    saveState(s);
    logLine({ mode: 'beat', kind: 'quota-resume', why: String(why).slice(0, 60) });
    return true;
  } catch {
    return false;
  }
}

/**
 * 获取额度重置时间（次日凌晨 5 点）
 * @param {number} now - 当前时间戳
 * @returns {number} 重置时间戳
 */
export function quotaResetAt(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 5, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
