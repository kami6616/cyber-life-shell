// activity/inertia.mjs - 活动惯性系统
// 管理活动的连续性和切换

/**
 * 计算活动惯性得分
 * 相同活动有60%概率继续
 */
export function calculateInertia({ lastKind, currentKind, lastDuration = 0 }) {
  if (!lastKind || !currentKind) {
    return 0;
  }

  // 相同活动
  if (lastKind === currentKind) {
    // 刚做过，惯性强
    if (lastDuration < 30) {
      return 0.6; // 60%
    }
    // 做久了，惯性减弱
    return 0.4; // 40%
  }

  // 相似活动（同类别）
  const lastCategory = getActivityCategory(lastKind);
  const currentCategory = getActivityCategory(currentKind);

  if (lastCategory === currentCategory) {
    return 0.2; // 20%
  }

  return 0;
}

/**
 * 检查活动是否应该被惯性延续
 */
export function shouldContinueByInertia({ lastKind, candidate, lastDuration, random = Math.random() }) {
  if (lastKind !== candidate) {
    return false;
  }

  const inertia = calculateInertia({ lastKind, currentKind: candidate, lastDuration });
  return random < inertia;
}

/**
 * 检查活动是否做太久需要强制切换
 * 超过90分钟强制换
 */
export function shouldForceSwitch({ kind, duration }) {
  const MAX_DURATION = 90; // 分钟

  if (duration >= MAX_DURATION) {
    return {
      should: true,
      reason: `${kind} 刷超 ${MAX_DURATION} 分钟，强制换`
    };
  }

  return { should: false };
}

// 辅助函数（从 activity-types 导入）
function getActivityCategory(kind) {
  const categories = {
    speak: 'social', chat: 'social', social: 'social',
    browse: 'consume', hear: 'consume',
    make: 'create', post: 'create', image: 'create', sing: 'create',
    learn: 'learn', read: 'learn',
    think: 'think',
    admin: 'admin', evolve: 'admin',
    owed: 'execute', project: 'execute', drive: 'execute',
    rest: 'rest', free: 'rest', nothing: 'rest', sleep: 'rest'
  };
  return categories[kind] || 'other';
}
