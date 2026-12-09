// 2026-11-30 主人：失败分类五个桶接进日志——没听懂 / 没找到 / 找到了没做 / 做了没验 / 验了不认。
// 目的不是记流水，是让「她卡在哪一层」一眼能数出来；每周三条跟进任务读它。
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'failbuckets.json');
const BUCKETS = ['not_understood', 'not_found', 'found_not_acted', 'acted_not_verified', 'verified_not_accepted'];
const LABEL = {
  not_understood: '没听懂',
  not_found: '没找到',
  found_not_acted: '找到了没做',
  acted_not_verified: '做了没验',
  verified_not_accepted: '验了不认',
};
const KEEP = 800;

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { items: [], byDay: {} }; }
}
function save(db) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ items: (db.items || []).slice(-KEEP), byDay: db.byDay || {} }, null, 1), 'utf8');
  } catch {}
}

export function noteFailure({ bucket, where = '', why = '', name = '', now = Date.now() } = {}) {
  if (!BUCKETS.includes(bucket)) return { ok: false, error: '没有这个桶' };
  const db = load();
  const day = dayKey(now);
  db.items = [...(db.items || []), { at: now, bucket, where: String(where || '').slice(0, 60), why: String(why || '').slice(0, 160), name }];
  db.byDay = db.byDay || {};
  const d = (db.byDay[day] = db.byDay[day] || {});
  d[bucket] = (d[bucket] || 0) + 1;
  save(db);
  return { ok: true, bucket, label: LABEL[bucket] };
}

/** 从一次动手的记录里判桶（在 do-turn 结束时调用） */
export function classifyRun({ steps = 0, used = [], ok = false, said = '', plan = null, why = '' } = {}) {
  const ACTION = new Set(['douyin_post', 'douyin_reply', 'douyin_video', 'bili_reply', 'bili_dynamic', 'bili_upload', 'dm_someone', 'social', 'draw', 'storyboard', 'make_now', 'sh', 'edit_file', 'fs_write', 'desk', 'hands', 'deep_help']);
  const VERIFY = new Set(['douyin_comments', 'douyin_me', 'my_stats', 'bili_me', 'bili_works', 'douyin_works', 'fs_read', 'fs_list', 'sh', 'grep', 'glob', 'desk', 'look_screen', 'watch_video', 'hear_video', 'find_file', 'recall', 'open_url', 'publishcheck']);
  const acts = used.filter((u) => ACTION.has(u));
  const vers = used.filter((u) => VERIFY.has(u));
  if (steps === 0) return 'not_found';                       // 一步都没动：连东西都没找到
  if (acts.length && !vers.length) return 'acted_not_verified'; // 做了没回头看
  if (!ok && vers.length) return 'verified_not_accepted';    // 看了结果但不认/没过
  if (!acts.length && vers.length && String(said || '').length >= 20) return 'found_not_acted'; // 查到了话却没说清下一步
  return null;
}

export function humanizeToolError(text = '') {
  const t = String(text || '');
  if (/没听懂|没明白|不明白|说的是什么|clarify/i.test(t)) return 'not_understood';
  if (/没找到|找不到|不存在|为空|没有结果|not found|404|NO_|empty/i.test(t)) return 'not_found';
  return null;
}

export function stats({ days = 1, now = Date.now() } = {}) {
  const db = load();
  const since = now - days * 86400_000;
  const out = { days, total: 0, counts: {}, label: LABEL, byDay: {} };
  for (const it of db.items || []) {
    if (Number(it.at) < since) continue;
    out.total++;
    out.counts[it.bucket] = (out.counts[it.bucket] || 0) + 1;
    const d = new Date(Number(it.at)).toLocaleDateString('sv-SE');
    out.byDay[d] = out.byDay[d] || {};
    out.byDay[d][it.bucket] = (out.byDay[d][it.bucket] || 0) + 1;
  }
  return out;
}

export function bucketLines({ days = 1, now = Date.now() } = {}) {
  const s = stats({ days, now });
  if (!s.total) return '';
  const parts = BUCKETS.filter((b) => s.counts[b]).map((b) => `${LABEL[b]} ${s.counts[b]}`);
  return `[我卡在哪一层（近 ${days} 天 ${s.total} 次）] ${parts.join(' · ')}`;
}

export function recent({ limit = 12, bucket = '' } = {}) {
  const db = load();
  return (db.items || []).slice(-limit * 3).filter((x) => !bucket || x.bucket === bucket).slice(-limit).reverse();
}

export { BUCKETS, LABEL };
