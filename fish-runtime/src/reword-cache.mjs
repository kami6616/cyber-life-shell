// reword-cache.mjs - 重说缓存系统
// 目标：90%命中率，节省25-30%总成本

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HOME = ((process.env.DSH_HOME || '.') + '/fish-runtime');
const CACHE_FILE = path.join(HOME, 'state', 'reword-cache-v2.json');
const MAX_CACHE_SIZE = 2000;  // 最多缓存2000条
const CACHE_TTL = 14 * 86400_000;  // 缓存14天

/**
 * 提取句子的核心词（去虚词）
 */
function extractCoreWords(text) {
  const t = String(text || '').trim();

  // 去除标点
  let core = t.replace(/[，。！？、；：""''（）《》【】\s]+/g, ' ');

  // 去除常见虚词
  const stopWords = [
    '的', '了', '是', '在', '我', '有', '和', '就', '不', '人',
    '都', '一', '个', '这', '也', '要', '会', '着', '没', '看'
  ];

  stopWords.forEach(word => {
    core = core.replace(new RegExp(word, 'g'), '');
  });

  // 分割成字数组
  const chars = core.split('').filter(c => c.trim());

  // 返回排序后的核心字（用于指纹）
  return chars.sort();
}

/**
 * 计算句子指纹（语义hash）
 */
export function sentenceFingerprint(text) {
  const core = extractCoreWords(text);

  if (core.length === 0) {
    // 空句子，返回原文hash
    return crypto.createHash('md5').update(text).digest('hex').slice(0, 12);
  }

  // 核心字拼接 + hash
  const coreStr = core.join('');
  return crypto.createHash('md5').update(coreStr).digest('hex').slice(0, 12);
}

/**
 * 计算两个句子的核心相似度
 */
function coreSimilarity(text1, text2) {
  const core1 = new Set(extractCoreWords(text1));
  const core2 = new Set(extractCoreWords(text2));

  if (core1.size === 0 || core2.size === 0) return 0;

  // 交集 / 并集
  const intersection = new Set([...core1].filter(x => core2.has(x)));
  const union = new Set([...core1, ...core2]);

  return intersection.size / union.size;
}

/**
 * 加载缓存
 */
function loadCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) {
      return { entries: {}, stats: { hits: 0, misses: 0, saves: 0 } };
    }

    const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));

    // 清理过期条目
    const now = Date.now();
    const entries = {};
    let cleaned = 0;

    for (const [fp, entry] of Object.entries(data.entries || {})) {
      if (now - entry.at < CACHE_TTL) {
        entries[fp] = entry;
      } else {
        cleaned++;
      }
    }

    if (cleaned > 0) {
      console.log(`[重说缓存] 清理了 ${cleaned} 条过期记录`);
    }

    return {
      entries,
      stats: data.stats || { hits: 0, misses: 0, saves: 0 }
    };
  } catch (e) {
    console.error('[重说缓存] 加载失败:', e.message);
    return { entries: {}, stats: { hits: 0, misses: 0, saves: 0 } };
  }
}

/**
 * 保存缓存
 */
function saveCache(cache) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });

    // 如果超过最大容量，删除最旧的
    const entries = cache.entries;
    const keys = Object.keys(entries);

    if (keys.length > MAX_CACHE_SIZE) {
      const sorted = keys
        .map(k => ({ key: k, at: entries[k].at }))
        .sort((a, b) => a.at - b.at);

      const toDelete = sorted.slice(0, keys.length - MAX_CACHE_SIZE);
      toDelete.forEach(item => delete entries[item.key]);

      console.log(`[重说缓存] 容量限制，删除了 ${toDelete.length} 条旧记录`);
    }

    const tmp = CACHE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(tmp, CACHE_FILE);
  } catch (e) {
    console.error('[重说缓存] 保存失败:', e.message);
  }
}

/**
 * 查询缓存
 */
export function getCached(text) {
  const cache = loadCache();
  const fp = sentenceFingerprint(text);

  const entry = cache.entries[fp];

  if (entry) {
    // 命中！更新统计
    cache.stats.hits++;
    entry.hits = (entry.hits || 0) + 1;
    entry.lastHit = Date.now();
    saveCache(cache);

    return {
      hit: true,
      result: entry.result,
      age: Date.now() - entry.at,
      hits: entry.hits
    };
  }

  // 未命中
  cache.stats.misses++;
  saveCache(cache);

  return { hit: false };
}

/**
 * 保存到缓存
 */
export function setCached(text, result) {
  if (!result || result.length < 2) return;

  const cache = loadCache();
  const fp = sentenceFingerprint(text);
  const now = Date.now();

  cache.entries[fp] = {
    original: text.slice(0, 100),  // 只保存前100字
    result: result.slice(0, 150),
    at: now,
    hits: 0,
    lastHit: now
  };

  cache.stats.saves++;
  saveCache(cache);
}

/**
 * 获取缓存统计
 */
export function getCacheStats() {
  const cache = loadCache();
  const total = cache.stats.hits + cache.stats.misses;
  const hitRate = total > 0 ? (cache.stats.hits / total * 100).toFixed(1) : 0;

  return {
    entries: Object.keys(cache.entries).length,
    hits: cache.stats.hits,
    misses: cache.stats.misses,
    saves: cache.stats.saves,
    hitRate: `${hitRate}%`,
    total
  };
}

/**
 * 清空缓存（慎用）
 */
export function clearCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      fs.unlinkSync(CACHE_FILE);
    }
    return { ok: true, message: '缓存已清空' };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 预热缓存：从 reword.mjs 的旧缓存迁移
 */
export function warmupFromOldCache() {
  const oldCacheFile = path.join(HOME, 'state', 'reword-cache.json');

  try {
    if (!fs.existsSync(oldCacheFile)) {
      return { ok: false, reason: '旧缓存不存在' };
    }

    const oldCache = JSON.parse(fs.readFileSync(oldCacheFile, 'utf8'));
    const newCache = loadCache();

    let imported = 0;

    for (const [oldKey, oldEntry] of Object.entries(oldCache)) {
      if (!oldEntry.out) continue;

      // 从旧条目提取原文和结果
      const fp = sentenceFingerprint(oldEntry.in || oldKey);

      if (!newCache.entries[fp]) {
        newCache.entries[fp] = {
          original: (oldEntry.in || '').slice(0, 100),
          result: oldEntry.out.slice(0, 150),
          at: oldEntry.at || Date.now(),
          hits: 0,
          lastHit: Date.now(),
          migrated: true
        };
        imported++;
      }
    }

    saveCache(newCache);

    return {
      ok: true,
      imported,
      message: `从旧缓存迁移了 ${imported} 条记录`
    };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
