import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 重解释：同一段旧事，隔一阵子回头想，结论可能不一样。
// 两个版本都留着——不是我记错了，是我变了。

import fs from 'node:fs';
import path from 'node:path';

const DAY = 86_400_000;

export function takesFile() {
  return path.join(`${__CYBER_RT}`, 'state', 'takes.jsonl');
}

export function loadTakes() {
  const f = takesFile();
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (s === '') continue;
    try {
      const o = JSON.parse(s);
      if (o && o.memoryId) out.push(o);
    } catch {
      // 坏行跳过
    }
  }
  return out;
}

export function appendTake(take) {
  const f = takesFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(take) + '\n', 'utf8');
  return take;
}

/** 这条记忆有没有被重新想过 */
export function takesOf(memoryId, all = null) {
  const list = all ?? loadTakes();
  return list.filter((t) => Number(t.memoryId) === Number(memoryId));
}

/** 最近有没有重想过（防止一天问同一批） */
export function takesRecent(all, hours = 24, now = Date.now()) {
  return all.filter((t) => now - Number(t.at || 0) < hours * 3_600_000);
}

/** 提示词里的样子：原来的想法 + 后来的改口 */
export function takeLines(takes) {
  if (!Array.isArray(takes) || takes.length === 0) return [];
  const last = takes[takes.length - 1];
  if (last.changed !== true) return [];
  const lines = [];
  lines.push(`（这件事我当时是这么想的：${String(last.olderTake || '').slice(0, 60)}`);
  lines.push(` 后来我改主意了：${String(last.nowTake || '').slice(0, 80)}${last.because ? `（${String(last.because).slice(0, 40)}）` : ''}）`);
  return lines;
}

/**
 * 挑一条值得回头想的：够旧、有点分量、最近没重想过。
 * 只读库，不改任何东西。
 */
export function pickToRethink(db, { now = Date.now(), minAgeDays = 7, maxAgeDays = 90, all = null } = {}) {
  const takes = all ?? loadTakes();
  const done = new Set(takes.map((t) => Number(t.memoryId)));
  const recentCut = now - 20 * 3_600_000; // 20 小时内想过的先不碰
  for (const t of takes) if (Number(t.at || 0) > recentCut) done.add(Number(t.memoryId));
  const lo = now - maxAgeDays * DAY;
  const hi = now - minAgeDays * DAY;
  let rows = [];
  try {
    rows = db
      .prepare(
        `SELECT id, kind, content, created_at, importance, emotion FROM memory
          WHERE character_id = 'feiyu' AND status = 'active'
            AND created_at BETWEEN ? AND ?
            AND length(content) BETWEEN 12 AND 200
          ORDER BY importance DESC, RANDOM() LIMIT 40`,
      )
      .all(lo, hi);
  } catch {
    return null;
  }
  for (const r of rows) {
    if (done.has(Number(r.id))) continue;
    return r;
  }
  return null;
}

export function rethinkPrompt(row, now) {
  const days = Math.max(1, Math.round((now - Number(row.created_at)) / DAY));
  const when = new Date(Number(row.created_at));
  const stamp = `${when.getMonth() + 1}-${String(when.getDate()).padStart(2, '0')}`;
  return [
    `这是 ${days} 天前（${stamp}）我自己记下的一件事：`,
    `「${String(row.content).slice(0, 220)}」`,
    '',
    '现在回头想：我还是这么看吗？',
    '如果想法变了，说说现在怎么想、为什么变了；如果没变，就说没变。',
    '只输出 JSON：{"changed":true/false,"now":"现在的看法（≤40字）","because":"为什么变（≤20字，没变就留空）"}',
  ].join('\n');
}

/** 解析模型回的那一小段 JSON */
export function parseRethink(raw) {
  const s = String(raw ?? '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]);
    if (typeof o?.changed !== 'boolean') return null;
    return {
      changed: o.changed === true,
      nowTake: String(o.now ?? '').slice(0, 80),
      because: String(o.because ?? '').slice(0, 40),
    };
  } catch {
    return null;
  }
}

/** 真跑一次：挑一条、想一遍、落一条 take（返回 null 表示没可想的） */
export async function rethinkOne(db, { callLlm, now = Date.now(), log = () => {} } = {}) {
  const all = loadTakes();
  const row = pickToRethink(db, { now, all });
  if (row === null) return null;
  let raw = '';
  try {
    raw = await callLlm(rethinkPrompt(row, now));
  } catch (error) {
    log({ rethink: 'error', error: String(error?.message ?? error) });
    return null;
  }
  const parsed = parseRethink(raw);
  if (parsed === null) {
    log({ rethink: 'unparsed', raw: String(raw).slice(0, 120) });
    return null;
  }
  const take = {
    id: 't_' + now.toString(36),
    memoryId: Number(row.id),
    at: now,
    ageDays: Math.max(1, Math.round((now - Number(row.created_at)) / DAY)),
    olderTake: String(row.content).slice(0, 200),
    changed: parsed.changed,
    nowTake: parsed.nowTake,
    because: parsed.because,
  };
  appendTake(take);
  if (take.changed && take.nowTake) {
    try {
      const L = await import('./learn.mjs');
      L.addOpinion?.({ topic: take.olderTake.slice(0, 30), take: take.nowTake, why: take.because, source: 'rethink', now });
    } catch {}
  }
  log({ rethink: 'saved', memoryId: take.memoryId, changed: take.changed, nowTake: take.nowTake });
  return take;
}
