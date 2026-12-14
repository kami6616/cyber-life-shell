// 按需加载工具定义：只加载当前需要的分类
// 2026-12-12 建立：防止每轮都读 1158 行的 tool-defs.mjs，减少 token 消耗

import { inferCategories, getToolsByCategories, TOOL_CATEGORIES } from './tool-categories.mjs';

// 完整工具定义的懒加载缓存
let __fullDefs = null;

async function loadFullDefs() {
  if (__fullDefs === null) {
    const mod = await import('./tool-defs.mjs');
    __fullDefs = mod.TOOL_DEFS;
  }
  return __fullDefs;
}

/**
 * 按需获取工具定义
 * @param {Object} options
 * @param {string[]} options.categories - 明确指定的分类
 * @param {string} options.context - 上下文（用于推断需要哪些分类）
 * @param {string[]} options.explicit - 明确要的工具名
 * @param {boolean} options.all - 是否返回全部工具（默认 false）
 * @returns {Promise<Array>} 工具定义数组
 */
export async function getToolDefs(options = {}) {
  const fullDefs = await loadFullDefs();

  // 如果要全部，直接返回
  if (options.all) return fullDefs;

  // 收集需要的工具名
  const needed = new Set();

  // 1. 明确指定的分类
  if (Array.isArray(options.categories)) {
    const tools = getToolsByCategories(options.categories);
    tools.forEach(t => needed.add(t));
  }

  // 2. 根据上下文推断
  if (options.context) {
    const inferred = inferCategories(options.context);
    const tools = getToolsByCategories(inferred);
    tools.forEach(t => needed.add(t));
  }

  // 3. 明确指定的工具
  if (Array.isArray(options.explicit)) {
    options.explicit.forEach(t => needed.add(t));
  }

  // 4. 核心工具总是包含
  const coreTools = TOOL_CATEGORIES.core || [];
  coreTools.forEach(t => needed.add(t));

  // 如果什么都没指定，返回核心工具
  if (needed.size === 0) {
    coreTools.forEach(t => needed.add(t));
  }

  // 过滤出需要的工具定义
  const filtered = fullDefs.filter(def => {
    const name = def?.function?.name;
    return name && needed.has(name);
  });

  return filtered;
}

/**
 * 列出所有分类及其包含的工具数量
 */
export function listCategories() {
  const result = {};
  for (const [cat, tools] of Object.entries(TOOL_CATEGORIES)) {
    result[cat] = {
      count: tools.length,
      tools: tools,
    };
  }
  return result;
}

/**
 * 查找某个工具在哪些分类里
 */
export function findToolCategory(toolName) {
  const categories = [];
  for (const [cat, tools] of Object.entries(TOOL_CATEGORIES)) {
    if (tools.includes(toolName)) {
      categories.push(cat);
    }
  }
  return categories;
}
