// 海马体：形成新的记忆、学习与巩固、空间导航（她在哪）。
// 这个进程只读记忆库（她要写记忆还是回主进程写，避免两个进程抢同一个 sqlite 写锁）。
import { openDb, recall } from '../../memory.mjs';
import { loadConfig } from '../../config.mjs';

let db = null;

function getDb() {
  if (db) return db;
  const cfg = loadConfig();
  db = openDb(cfg, { readonly: true });
  return db;
}

export async function handle(msg) {
  const p = msg.payload || {};
  const kind = String(p.kind || 'recall');
  const now = Date.now();

  if (kind === 'recall') {
    const query = String(p.query || '').trim();
    if (!query) return { ok: false, error: '空查询' };
    try {
      const rows = recall(getDb(), query, { limit: Math.min(12, Number(p.limit) || 6), now }) || [];
      return {
        ok: true,
        count: rows.length,
        items: rows.map((r) => ({ id: r.id, content: String(r.content || '').slice(0, 240), kind: r.kind, at: r.at || r.created_at })),
        by: 'db',
      };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }

  if (kind === 'where') {
    // 空间导航：她这会儿在哪（哪台机器、哪个频道、哪一天）
    return { ok: true, host: process.env.COMPUTERNAME || 'this-pc', cwd: process.cwd(), day: new Date(now).toLocaleDateString('sv-SE'), by: 'rule' };
  }

  return { ok: false, error: `不懂的 kind：${kind}` };
}
