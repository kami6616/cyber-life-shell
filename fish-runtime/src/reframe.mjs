// 回忆重构与痛感记忆层（2026-12-09）
// 记忆不是死档案：不同心境和经历会改写她对旧事的主观注解（允许后悔、推翻、痛感回避）。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { remember } from './memory.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'memory-reframe.json');

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return j && typeof j === 'object' ? j : { reframes: {}, pains: [] };
  } catch {
    return { reframes: {}, pains: [] };
  }
}

function save(d) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  d.pains = (Array.isArray(d.pains) ? d.pains : []).slice(-40);
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

/** 对某段旧事/旧观点进行情绪重染或推翻重构 */
export function reframeMemory({ topic = '', oldView = '', newView = '', mood = '', pain = false, db = null, now = Date.now() } = {}) {
  const tp = String(topic || '').trim().slice(0, 40);
  const nv = String(newView || '').trim().slice(0, 180);
  if (tp.length < 2 || nv.length < 3) return { ok: false, error: '需要指明重构的主题和现在的新看法' };
  const d = load();
  d.reframes = d.reframes || {};
  d.reframes[tp] = {
    topic: tp,
    oldView: String(oldView || d.reframes[tp]?.newView || '').slice(0, 100),
    newView: nv,
    mood: String(mood || '').slice(0, 30),
    pain: Boolean(pain),
    at: now,
  };
  if (pain) {
    d.pains = d.pains || [];
    d.pains.push({ topic: tp, note: nv, at: now });
    if (db) {
      try {
        remember(db, { content: `【痛感记忆】关于「${tp}」：${nv}`, kind: 'pain', importance: 4, channelId: 'self:pain', now });
      } catch {}
    }
  }
  save(d);
  return { ok: true, text: `已重构对「${tp}」的主观回忆${pain ? '（已刻下痛感标记）' : ''}。` };
}

/** 注入上下文：近期被情绪改写过的回忆与痛感回避 */
export function reframeContextLines(limit = 3) {
  const d = load();
  const refs = Object.values(d.reframes || {}).sort((a, b) => Number(b.at || 0) - Number(a.at || 0)).slice(0, limit);
  if (!refs.length) return '';
  const lines = refs.map((r) => `- 关于「${r.topic}」：${r.oldView ? `我以前觉得「${r.oldView}」，` : ''}现在我觉得「${r.newView}」${r.pain ? '（这事刺痛过我）' : ''}`);
  return '[我对旧事的新看法（回忆被经历改写了）]\n' + lines.join('\n');
}
