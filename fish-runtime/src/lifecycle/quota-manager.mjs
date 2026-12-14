// lifecycle/quota-manager.mjs - 额度和限流管理
// 管理每日花费限额、API调用频率限制

/**
 * 检查额度是否用尽需要暂停
 * @param {object} money - 钱袋子状态
 * @param {number} now
 * @returns {object} { paused, reason, until }
 */
export function checkQuotaPause(money = {}, now = Date.now()) {
  const spendYuan = Number(money.spendYuan || 0);
  const hardLimit = 90; // 硬线（元）
  const softLimit = 15; // 软线（元）

  const today = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
  const spendDay = money.day || today;

  // 跨天重置
  if (spendDay !== today) {
    return {
      paused: false,
      reason: 'day-reset',
      until: 0,
      shouldReset: true
    };
  }

  // 硬线：完全停止
  if (spendYuan >= hardLimit) {
    // 暂停到明天凌晨
    const tomorrow = new Date(now + 8 * 3600_000);
    tomorrow.setUTCHours(0, 0, 0, 0);
    const until = tomorrow.getTime() - 8 * 3600_000;

    return {
      paused: true,
      reason: 'hard-limit',
      until,
      message: `今日已花 ¥${spendYuan.toFixed(2)}，到硬线 ¥${hardLimit}，暂停到明天`
    };
  }

  // 软线：降频但不停
  if (spendYuan >= softLimit) {
    return {
      paused: false,
      reason: 'soft-limit',
      throttled: true,
      message: `今日已花 ¥${spendYuan.toFixed(2)}，过软线 ¥${softLimit}，降频运行`
    };
  }

  return {
    paused: false,
    reason: 'ok',
    until: 0
  };
}

/**
 * 获取额度暂停信息（用于提示）
 */
export function getQuotaPauseInfo(money = {}, now = Date.now()) {
  const check = checkQuotaPause(money, now);

  if (!check.paused && !check.throttled) {
    return null;
  }

  const info = {
    type: check.paused ? 'hard-pause' : 'throttle',
    message: check.message,
    spendYuan: Number(money.spendYuan || 0),
    limit: check.paused ? 90 : 15
  };

  if (check.paused && check.until) {
    const untilDate = new Date(check.until + 8 * 3600_000);
    info.until = untilDate.toLocaleString('zh-CN', {
      hour12: false,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  return info;
}

/**
 * 判断当前是否应该因为额度而暂停
 */
export function shouldPauseForQuota(state = {}, now = Date.now()) {
  const money = state.money || {};
  const check = checkQuotaPause(money, now);
  return check.paused;
}

/**
 * 计算剩余额度百分比
 */
export function getRemainingQuotaPercent(money = {}) {
  const spendYuan = Number(money.spendYuan || 0);
  const hardLimit = 90;
  const remaining = Math.max(0, hardLimit - spendYuan);
  return (remaining / hardLimit * 100).toFixed(1);
}

/**
 * 判断是否应该降频（软线）
 */
export function shouldThrottle(state = {}) {
  const money = state.money || {};
  const check = checkQuotaPause(money);
  return check.throttled === true;
}
