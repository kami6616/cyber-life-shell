// activity/activity-types.mjs - 活动类型定义和工具
// 定义所有活动类型及其特征

/**
 * 活动类型定义
 */
export const ACTIVITY_KINDS = {
  // 社交类
  speak: { name: '说话', category: 'social', needsPerson: true },
  chat: { name: '陪他说话', category: 'social', needsPerson: true },
  social: { name: '跟人说话', category: 'social', needsPerson: true },

  // 消费类
  browse: { name: '看东西', category: 'consume' },
  hear: { name: '听视频', category: 'consume' },

  // 创作类
  make: { name: '做东西', category: 'create' },
  post: { name: '发东西', category: 'create' },
  image: { name: '画图', category: 'create' },
  sing: { name: '唱歌', category: 'create' },

  // 学习类
  learn: { name: '学东西', category: 'learn' },
  read: { name: '读文档', category: 'learn' },
  think: { name: '想事情', category: 'think' },

  // 维护类
  admin: { name: '收拾自己', category: 'admin' },
  evolve: { name: '进化变强', category: 'admin' },

  // 执行类
  owed: { name: '做答应的事', category: 'execute' },
  project: { name: '推项目', category: 'execute' },
  drive: { name: '自己找事', category: 'execute' },

  // 休息类
  rest: { name: '歇着', category: 'rest' },
  free: { name: '自由放空', category: 'rest' },
  nothing: { name: '什么都不做', category: 'rest' },
  sleep: { name: '睡觉', category: 'rest' }
};

/**
 * 从文本推断活动类型
 */
export function guessKindFromText(text = '') {
  const t = String(text || '');

  if (/睡|歇|躺|放空|什么都不/.test(t)) {
    return /什么都不/.test(t) ? 'nothing' : 'rest';
  }

  if (/学|研究|弄明白|搞懂|查明白|源码|读文档|读代码|啃|上手试|试试新/.test(t)) {
    return 'learn';
  }

  if (/写一篇|成稿|新稿|续写|写完这|整理成一篇/.test(t)) {
    return 'make';
  }

  if (/找他|跟他说|问他|告诉他|回他/.test(t)) {
    return 'speak';
  }

  if (/看|刷|翻|读/.test(t)) {
    return 'browse';
  }

  if (/想|思考|琢磨|捋/.test(t)) {
    return 'think';
  }

  if (/收拾|整理|归置|清理/.test(t)) {
    return 'admin';
  }

  return 'free'; // 默认
}

/**
 * 获取活动的显示名称
 */
export function getActivityName(kind) {
  return ACTIVITY_KINDS[kind]?.name || kind;
}

/**
 * 判断活动是否需要对方在线
 */
export function activityNeedsPerson(kind) {
  return ACTIVITY_KINDS[kind]?.needsPerson === true;
}

/**
 * 获取活动类别
 */
export function getActivityCategory(kind) {
  return ACTIVITY_KINDS[kind]?.category || 'other';
}

/**
 * 判断是否是休息类活动
 */
export function isRestActivity(kind) {
  return getActivityCategory(kind) === 'rest';
}

/**
 * 判断是否是创作类活动
 */
export function isCreativeActivity(kind) {
  return getActivityCategory(kind) === 'create';
}

/**
 * 判断是否是社交类活动
 */
export function isSocialActivity(kind) {
  return getActivityCategory(kind) === 'social';
}
