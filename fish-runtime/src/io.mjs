// 全仓公共基础底座（2026-12-09）：统一本地日期、原子 JSON 读写、JSONL 追加与有界集合修剪
// 替代全仓重复手写的 10 份 dayStr、9 份 readJson、7 份 hhmm 及非原子 writeFileSync。
import fs from 'node:fs';
import path from 'node:path';

/** 本地时区 YYYY-MM-DD（严禁使用 toISOString().slice(0,10) 造成 00:00~08:00 UTC 偏差） */
export function dayStr(ts = Date.now()) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 本地时区 HH:MM */
export function hhmm(ts = Date.now()) {
  const d = new Date(Number(ts) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 安全读取 JSON，失败返回 fallback */
export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 进程隔离临时文件 + rename 原子落盘，防断电或并发写花文件 */
export function writeJsonAtomic(file, data, indent = 2) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, indent), 'utf8');
  fs.renameSync(tmp, file);
}

/** 读取 JSONL 最近 limit 条 */
export function readJsonl(file, limit = 200) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-Math.max(1, limit)).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/** 追加一行 JSONL */
export function appendJsonl(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(row) + '\n', 'utf8');
}

/** 有界修剪 Map（按插入顺序淘汰最老条目，防止长驻进程内存泄漏） */
export function trimMap(map, maxSize = 300) {
  if (!(map instanceof Map) || map.size <= maxSize) return;
  const drop = map.size - maxSize;
  let i = 0;
  for (const k of map.keys()) {
    map.delete(k);
    if (++i >= drop) break;
  }
}

/** 有界修剪 Set（按插入顺序淘汰最老条目） */
export function trimSet(set, maxSize = 500) {
  if (!(set instanceof Set) || set.size <= maxSize) return;
  const drop = set.size - maxSize;
  let i = 0;
  for (const v of set.values()) {
    set.delete(v);
    if (++i >= drop) break;
  }
}
