// 空壳数据库自动初始化器：首次启动若 soul.db 不存在或缺表，自动按 schema.sql 建齐全部表与索引
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_FILE = path.join(import.meta.dirname, 'schema.sql');

export function ensureSoulDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA busy_timeout = 5000');
    const sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
    db.exec(sql);
  } finally {
    try { db.close(); } catch {}
  }
  return dbPath;
}
