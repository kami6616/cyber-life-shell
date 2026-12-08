// 跨天生活主线（2026-12-06）：让小鱼的一天不再是断裂的 20 分钟碎片，
// 而是有 1~2 条由她自己立下、跨天延续、睡前复盘、醒来接着推进的真实私事。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'life-arc.json');
const MAX_ACTIVE = 2;

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      active: Array.isArray(j?.active) ? j.active : [],
      done: Array.isArray(j?.done) ? j.done : [],
    };
  } catch {
    return { active: [], done: [] };
  }
}

function save(d) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch {}
}

/** 登记或推进一条她自己选定的跨天主线（来源：睡前复盘 tomorrow、自定目标、自主项目） */
export function upsertArc({ title, progress = '', source = 'self', now = Date.now() } = {}) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  if (t.length < 3) return { ok: false };
  const d = load();
  const hit = d.active.find((a) => a.title === t || a.title.includes(t.slice(0, 10)) || t.includes(a.title.slice(0, 10)));
  if (hit) {
    hit.updatedAt = now;
    hit.touches = Number(hit.touches || 1) + 1;
    if (progress) {
      hit.lastProgress = String(progress).replace(/\s+/g, ' ').slice(0, 80);
      hit.notes = [...(Array.isArray(hit.notes) ? hit.notes : []), { at: now, text: hit.lastProgress }].slice(-6);
    }
    save(d);
    return { ok: true, updated: true, arc: hit };
  }
  const item = {
    id: 'arc_' + now.toString(36),
    title: t,
    source: String(source || 'self'),
    startedAt: now,
    updatedAt: now,
    touches: 1,
    lastProgress: String(progress || '').replace(/\s+/g, ' ').slice(0, 80),
    notes: progress ? [{ at: now, text: String(progress).slice(0, 80) }] : [],
  };
  d.active.unshift(item);
  // 最多同时挂 2 条跨天主线，超出时最旧的一条自然淡出归档（防堆积成待办清单）
  while (d.active.length > MAX_ACTIVE) {
    const old = d.active.pop();
    if (old) d.done.push({ ...old, endedAt: now, endWhy: '自然换了关注点' });
  }
  d.done = d.done.slice(-20);
  save(d);
  return { ok: true, created: true, arc: item };
}

export function finishArc(titleOrId, { summary = '', now = Date.now() } = {}) {
  const q = String(titleOrId || '').trim();
  if (!q) return { ok: false };
  const d = load();
  const idx = d.active.findIndex((a) => a.id === q || a.title.includes(q));
  if (idx < 0) return { ok: false };
  const [item] = d.active.splice(idx, 1);
  d.done.push({ ...item, endedAt: now, endWhy: String(summary || '做完了').slice(0, 80) });
  d.done = d.done.slice(-20);
  save(d);
  return { ok: true, arc: item };
}

export function activeArcs({ now = Date.now() } = {}) {
  const d = load();
  // 超过 10 天完全没碰的主线自然淡出
  const keep = [];
  let changed = false;
  for (const a of d.active) {
    if (now - Number(a.updatedAt || a.startedAt || now) > 10 * 86_400_000) {
      d.done.push({ ...a, endedAt: now, endWhy: '放久了没再碰' });
      changed = true;
    } else {
      keep.push(a);
    }
  }
  if (changed) {
    d.active = keep;
    d.done = d.done.slice(-20);
    save(d);
  }
  return keep;
}

/** 极简 1~2 行给视野：我这几天自己正在琢磨的私事（不是 KPI，只是生活连续感） */
export function arcLines({ now = Date.now() } = {}) {
  const xs = activeArcs({ now });
  if (!xs.length) return '';
  const rows = xs.map((a) => {
    const days = Math.max(1, Math.round((now - Number(a.startedAt || now)) / 86_400_000));
    return `- ${a.title}（第 ${days} 天${a.lastProgress ? '，上次做到：' + a.lastProgress.slice(0, 32) : ''}）`;
  });
  return ['[我这几天心里正折腾的私事（我自己选的，聊到近况可以顺口提，想接着做就接着做）]', ...rows].join('\n');
}
