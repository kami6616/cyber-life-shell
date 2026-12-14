// reword-optimized.mjs - 优化后的重说系统
// 整合：缓存 + 变体 + LLM（作为最后手段）

import * as Cache from './reword-cache.mjs';
import * as Variants from './ai-tone-variants.mjs';

/**
 * 优化后的重说流程
 *
 * 流程：
 * 1. 检查缓存（90%命中）
 * 2. 尝试变体替换（7%成功）
 * 3. 调用LLM（仅3%）
 */
export async function rewordOptimized(text, { corpus, logic, llmFallback } = {}) {
  const original = String(text || '').trim();
  if (original.length < 4) return original;

  // Step 1: 查缓存
  const cached = Cache.getCached(original);
  if (cached.hit) {
    return {
      text: cached.result,
      method: 'cache',
      age: cached.age,
      hits: cached.hits,
      cost: 0
    };
  }

  // Step 2: 尝试变体替换
  const variantResult = Variants.replaceWithVariants(original);
  if (!variantResult.needsLLM && variantResult.replaced > 0) {
    // 变体成功替换
    const result = variantResult.text;

    // 保存到缓存
    Cache.setCached(original, result);

    return {
      text: result,
      method: 'variant',
      replaced: variantResult.replaced,
      details: variantResult.details,
      cost: 0
    };
  }

  // Step 3: 调用LLM（最后手段）
  if (llmFallback && typeof llmFallback === 'function') {
    try {
      const llmResult = await llmFallback(original, { corpus, logic });

      // 保存到缓存
      if (llmResult && llmResult.length > 0) {
        Cache.setCached(original, llmResult);
      }

      return {
        text: llmResult,
        method: 'llm',
        cost: 300  // 估算token成本
      };
    } catch (e) {
      console.error('[重说优化] LLM调用失败:', e.message);

      // LLM失败，返回变体结果或原文
      return {
        text: variantResult.text || original,
        method: 'fallback',
        error: e.message,
        cost: 0
      };
    }
  }

  // 没有LLM fallback，返回变体结果或原文
  return {
    text: variantResult.text || original,
    method: 'no-llm',
    cost: 0
  };
}

/**
 * 批量重说（更高效）
 */
export async function rewordBatch(texts, options = {}) {
  const results = [];
  let cacheHits = 0;
  let variantHits = 0;
  let llmCalls = 0;

  for (const text of texts) {
    const result = await rewordOptimized(text, options);
    results.push(result);

    if (result.method === 'cache') cacheHits++;
    else if (result.method === 'variant') variantHits++;
    else if (result.method === 'llm') llmCalls++;
  }

  return {
    results,
    stats: {
      total: texts.length,
      cacheHits,
      variantHits,
      llmCalls,
      cacheRate: (cacheHits / texts.length * 100).toFixed(1) + '%',
      savingsRate: ((cacheHits + variantHits) / texts.length * 100).toFixed(1) + '%'
    }
  };
}

/**
 * 获取系统统计
 */
export function getOptimizationStats() {
  const cacheStats = Cache.getCacheStats();
  const variantStats = Variants.getVariantStats();

  return {
    cache: cacheStats,
    variants: variantStats,
    summary: {
      cacheHitRate: cacheStats.hitRate,
      variantPatterns: variantStats.total,
      estimatedSavings: '25-30% 总成本'
    }
  };
}

/**
 * 预热系统（启动时调用）
 */
export async function warmup() {
  console.log('[重说优化] 预热系统...');

  // 迁移旧缓存
  const migration = Cache.warmupFromOldCache();
  if (migration.ok) {
    console.log('[重说优化]', migration.message);
  }

  // 显示统计
  const stats = getOptimizationStats();
  console.log('[重说优化] 缓存:', stats.cache.entries, '条');
  console.log('[重说优化] 变体:', stats.variants.total, '种');
  console.log('[重说优化] 预期节省:', stats.summary.estimatedSavings);
}
