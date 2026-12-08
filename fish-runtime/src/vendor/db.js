// db.js（运行时最小版）：只给搬过来的模块提供目录与 kv，不引插件。
import { join } from 'node:path';

export function dshHome() {
  return process.env.DSH_HOME || 'E:\\DSH\\home';
}
export function fishSoulDir() {
  return join(dshHome(), 'fish-soul');
}
const MEM = new Map();
export function getKv(db, key, fallback = null) {
  try {
    if (db && typeof db.prepare === 'function') {
      const r = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
      if (r === undefined) return fallback;
      return JSON.parse(r.value);
    }
  } catch {}
  return MEM.has(key) ? MEM.get(key) : fallback;
}
export function setKv(db, key, value) {
  try {
    if (db && typeof db.prepare === 'function') {
      db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
      return;
    }
  } catch {}
  MEM.set(key, value);
}
