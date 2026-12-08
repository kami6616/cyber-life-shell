// 统一社交防重账本 + 绝对日期格式化 + 身份标签（2026-12-09）
// 解决：1) social.mjs 80条截断与 tools.mjs 20小时过期导致的重复回复；2) 认不清回复日期；3) 认人标签缺失。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'replied.json');
const MAX_ENTRIES = 5000;

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function save(data) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const keys = Object.keys(data);
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => Number(data[a]?.at || 0) - Number(data[b]?.at || 0));
      for (const k of keys.slice(0, keys.length - MAX_ENTRIES)) delete data[k];
    }
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch {}
}

/** 生成统一去重键：douyin:awemeId:cid 或 bili:oid:rpid */
export function replyKey(platform, oid, cid) {
  return `${String(platform || '').trim()}:${String(oid || '').trim()}:${String(cid || '').trim()}`;
}

export function getReplied(key) {
  if (!key) return null;
  const d = load();
  const exact = d[String(key)];
  if (exact) return exact;
  // 2026-12-09：旧本子里有一部分只存了裸 cid（早期我自己记的、没带作品号），
  // 精确键查不到时按「以 :cid 结尾」回落一次，免得老账全成白记、又重复回一遍。
  const cid = String(key).split(':').pop();
  if (!cid) return null;
  const hit = Object.keys(d).find((k) => k.endsWith(':' + cid));
  return hit ? d[hit] : null;
}

export function hasReplied(key) {
  return !!getReplied(key);
}

export function markReplied(key, { text = '', to = '', platform = '', at = Date.now() } = {}) {
  if (!key) return null;
  const d = load();
  const row = {
    at: Number(at) || Date.now(),
    platform: String(platform || ''),
    to: String(to || '').slice(0, 40),
    text: String(text || '').slice(0, 160),
  };
  d[String(key)] = row;
  save(d);
  return row;
}

/**
 * 把 Unix 秒/毫秒统一格式化为绝对日期 + 距今相对时间。
 * 例：2026-12-06 14:20｜3天前（超过48小时自动标【旧评论】）
 */
export function fmtTime(ts, now = Date.now()) {
  let ms = Number(ts || 0);
  if (!ms || Number.isNaN(ms)) return '时间未知';
  if (ms < 1e12) ms *= 1000;
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const abs = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const diffMin = Math.max(0, Math.round((now - ms) / 60_000));
  let rel = '刚刚';
  if (diffMin >= 60 * 24) rel = `${Math.floor(diffMin / (60 * 24))}天前`;
  else if (diffMin >= 60) rel = `${Math.floor(diffMin / 60)}小时前`;
  else if (diffMin >= 1) rel = `${diffMin}分钟前`;
  const oldTag = diffMin >= 48 * 60 ? '｜【旧评论】' : '';
  return `${abs}｜${rel}${oldTag}`;
}

export function nowHeader(now = Date.now()) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  return `[现在时间: ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}]`;
}
