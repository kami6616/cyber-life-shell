// 轻量级单写者 SSOT 串行写队列 + 原子落盘（防止多模块并发覆盖状态文件）
import fs from 'node:fs';
import path from 'node:path';

const QUEUES = new Map();

/** 按文件/域 key 串行执行写操作，杜绝并发竞态与半截写入 */
export function withSingleWriter(key, fn) {
  const k = String(key || 'default');
  const prev = QUEUES.get(k) || Promise.resolve();
  const next = prev.then(() => fn(), () => fn());
  QUEUES.set(k, next.catch(() => {}));
  return next;
}

/** 原子写入 JSON（tmp + renameSync） */
export function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
  return true;
}

/** 单写者安全更新 JSON：在串行队列内读 → 改 → 原子落盘 */
export function updateJsonSSOT(filePath, updater, fallback = {}) {
  return withSingleWriter(path.resolve(filePath), () => {
    let cur = fallback;
    try {
      if (fs.existsSync(filePath)) cur = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch { cur = fallback; }
    const next = updater(cur);
    if (next !== undefined) writeJsonAtomic(filePath, next);
    return next ?? cur;
  });
}
