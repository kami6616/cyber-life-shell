// 看过的视频别再看了（2026-11-29 他说：怎么一直在复读，看过的视频不用看了）
// 放在她自己的 state 里，不碰 soul.db（插件是唯一写者）。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'seen-bili.json');
const TTL_MS = 30 * 24 * 3600_000; // 一个月内不重看
const CAP = 3000;

function load() {
  try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')) || { v: {} }; } catch {}
  return { v: {} };
}
function save(o) {
  try { mkdirSync(path.dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(o)); } catch {}
}

export function seenSet(now = Date.now()) {
  const o = load();
  const out = new Set();
  for (const [bvid, rec] of Object.entries(o.v ?? {})) {
    if (rec && now - Number(rec.at || 0) < TTL_MS) out.add(bvid);
  }
  return out;
}

export function wasSeen(bvid, now = Date.now()) {
  if (!bvid) return false;
  const rec = load().v?.[bvid];
  return Boolean(rec && now - Number(rec.at || 0) < TTL_MS);
}

export function markSeen(bvid, { title = '', now = Date.now() } = {}) {
  if (!bvid) return { ok: false };
  const o = load();
  o.v = o.v ?? {};
  o.v[bvid] = { at: now, title: String(title).slice(0, 80) };
  const entries = Object.entries(o.v).sort((a, b) => Number(b[1]?.at || 0) - Number(a[1]?.at || 0));
  o.v = Object.fromEntries(entries.slice(0, CAP));
  save(o);
  return { ok: true };
}

/** 只留没看过的；顺便剔掉同一批里的重复 */
export function filterFresh(items, now = Date.now()) {
  const seen = seenSet(now);
  const local = new Set();
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const id = String(it?.bvid || '').trim();
    if (!id || seen.has(id) || local.has(id)) continue;
    local.add(id);
    out.push(it);
  }
  return out;
}

export function stats(now = Date.now()) {
  const o = load();
  const all = Object.entries(o.v ?? {});
  return { total: all.length, fresh: all.filter(([, r]) => now - Number(r?.at || 0) < TTL_MS).length };
}
