// 工具分类索引：按需加载，防止每轮都读 1158 行的 tool-defs.mjs
// 2026-12-12 建立：她说"我手上工具就那几个"，模型记不住 78 个工具

export const TOOL_CATEGORIES = {
  // 核心常用（每轮都给）
  core: [
    'recall', 'remember', 'toolbook', 'attention', 'problem',
  ],

  // 记忆/学习
  memory: [
    'recall', 'remember', 'learn_concept', 'learn_skill', 'reframe_memory',
    'burn_memory', 'supersede_memory',
  ],

  // 感知（看、听）
  perception: [
    'hear_video', 'watch_video', 'read_image', 'look_screen', 'windows',
    'look_mirror',
  ],

  // 社交/消息
  social: [
    'phone', 'check', 'dm_someone', 'speak',
  ],

  // B站
  bilibili: [
    'bili_search', 'bili_me', 'bili_reply', 'bili_dynamic', 'bili_upload',
    'social_feed', 'follow_up',
  ],

  // 抖音
  douyin: [
    'douyin_comments', 'douyin_reply', 'douyin_delete_comment',
    'douyin_post', 'douyin_video', 'douyin_me', 'douyin_delete',
  ],

  // 贴吧/网络
  web: [
    'web_search', 'open_url', 'tieba', 'meme',
  ],

  // 文件操作
  files: [
    'fs_list', 'fs_read', 'fs_write', 'edit_file', 'find_file',
    'glob', 'grep', 'syntax_check',
  ],

  // 系统操作
  system: [
    'sh', 'hands', 'desk',
  ],

  // 创作/制作
  create: [
    'draw', 'sing', 'storyboard', 'make_now',
  ],

  // 自我管理
  self: [
    'self_edit', 'self_audit_record', 'self_patch_code', 'self_boundary',
    'private_thought', 'spark_manage',
  ],

  // 项目/目标
  project: [
    'project', 'add_goal', 'skills', 'borrow', 'shortboard',
  ],

  // 工具/开发
  dev: [
    'build_tool', 'mine', 'toolbook', 'restart_me', 'snap',
    'deep_help', 'ask_dsh',
  ],

  // 大脑/思考
  brain: [
    'brain', 'think_wide', 'weigh',
  ],

  // 统计/数据
  stats: [
    'my_stats',
  ],

  // 控制面板
  panel: [
    'model_ctl',
  ],

  // 其他
  misc: [
    'need', 'ask_home',
  ],
};

// 反向索引：工具名 → 分类
export const TOOL_TO_CATEGORY = {};
for (const [category, tools] of Object.entries(TOOL_CATEGORIES)) {
  for (const tool of tools) {
    if (!TOOL_TO_CATEGORY[tool]) TOOL_TO_CATEGORY[tool] = [];
    TOOL_TO_CATEGORY[tool].push(category);
  }
}

// 根据上下文推荐分类（关键词匹配）
export function inferCategories(context) {
  const text = String(context || '').toLowerCase();
  const matched = new Set(['core']); // 核心工具总是给

  // 关键词映射
  const keywords = {
    memory: ['记忆', '想起', '忘', '学', '概念', '回忆', 'recall', 'remember', 'learn'],
    perception: ['看', '听', '屏幕', '视频', '图', '画面', 'watch', 'hear', 'look', 'see'],
    social: ['私信', '消息', '说话', '发', '回', 'dm', 'phone', 'speak'],
    bilibili: ['b站', 'bili', '视频', '稿件', '动态', '播放'],
    douyin: ['抖音', '作品', '评论', 'douyin'],
    web: ['搜', '网', '贴吧', '梗', 'search', 'web'],
    files: ['文件', '读', '写', '改', '找', 'file', 'read', 'write', 'edit'],
    system: ['命令', '跑', '执行', '窗口', 'sh', 'run', 'exec'],
    create: ['画', '唱', '做', '生成', 'draw', 'sing', 'make'],
    self: ['自己', '人格', '边界', '秘密', 'self', 'private'],
    project: ['项目', '目标', '计划', 'project', 'goal'],
    dev: ['工具', '代码', '重启', 'tool', 'code', 'restart'],
    brain: ['想', '思考', '判断', 'think', 'weigh'],
    stats: ['数据', '统计', '粉丝', 'stats'],
    panel: ['面板', '身体', '表情', '动作', 'model_ctl'],
  };

  for (const [category, words] of Object.entries(keywords)) {
    if (words.some(w => text.includes(w))) {
      matched.add(category);
    }
  }

  return Array.from(matched);
}

// 获取指定分类的工具列表
export function getToolsByCategories(categories) {
  const tools = new Set();
  for (const cat of categories) {
    const list = TOOL_CATEGORIES[cat];
    if (Array.isArray(list)) {
      list.forEach(t => tools.add(t));
    }
  }
  return Array.from(tools);
}
