import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 疼（2026-11-25）：报错、白费功夫，这些不是"又失败了"，是会硌一下的。
// 不假装有身体，但可以有一点点"手滑了一下"的不适，并且留痕 —— 下次同类的活会记得避开。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = () => path.join(HOME, 'fish-runtime', 'state', 'pain.json');
const MAX = 60;
const KEEP_DAYS = 7;

const KIND_NAME = {
  tool: '工具没连上',
  empty: '白忙一场',
  timeout: '等太久',
  wrong: '做错了',
  rejected: '被驳回',
};

export function loadPain() {
  try {
    const o = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return Array.isArray(o?.items) ? o : { items: [] };
  } catch {
    return { items: [] };
  }
}

function savePain(o) {
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    const tmp = FILE() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o, null, 1), 'utf8');
    fs.renameSync(tmp, FILE());
  } catch {}
}

/** 记一笔疼。sev 0.5~3：工具挂 1.2、白忙 1.0、超时 1.5、做错 2、被驳回 2.2 */
export function notePain({ kind = 'tool', what = '', sev = 1, now = Date.now(), where = '' } = {}) {
  const o = loadPain();
  const text = String(what).replace(/\s+/g, ' ').slice(0, 120);
  if (text === '') return null;
  // 同一种、同一件事，一小时里只记一次（别越记越疼）
  const dup = o.items.find((x) => x.kind === kind && x.what === text && now - Number(x.at) < 3600_000);
  if (dup) return null;
  const row = { at: now, kind, sev: Math.max(0.2, Math.min(3, Number(sev) || 1)), what: text, where: String(where).slice(0, 40), cooled: false };
  o.items.push(row);
  o.items = o.items.filter((x) => now - Number(x.at) < KEEP_DAYS * 86400_000).slice(-MAX);
  savePain(o);
  return row;
}

/** 最近还热着的疼（驳回过的、冷静下来的不算） */
export function hotPain({ now = Date.now(), hours = 6 } = {}) {
  const o = loadPain();
  return o.items.filter((x) => x.cooled !== true && now - Number(x.at) < hours * 3600_000);
}

export function coolPain({ now = Date.now(), hours = 6 } = {}) {
  const o = loadPain();
  let changed = false;
  for (const x of o.items) {
    if (x.cooled !== true && now - Number(x.at) >= hours * 3600_000) {
      x.cooled = true;
      changed = true;
    }
  }
  if (changed) savePain(o);
}

/** 疼到 1.5 分以上，压一次心情（3 小时一次），别让它变成背景噪音 */
export function painPressesMood(state, now = Date.now()) {
  const hot = hotPain({ now });
  if (hot.length === 0) return null;
  const top = hot.reduce((a, b) => (Number(b.sev) > Number(a.sev) ? b : a), hot[0]);
  const sev = Number(top.sev);
  if (sev < 1.5) return null;
  const last = Number(state?.pain?.lastPressAt ?? 0);
  if (last > 0 && now - last < 3 * 3600_000) return null;
  return {
    label: sev >= 2.2 ? '有点不甘心' : '有点烦',
    why: `刚才「${KIND_NAME[top.kind] ?? top.kind}」：${top.what.slice(0, 30)}`,
    score: Math.max(40, Math.round(64 - sev * 5)),
    at: now,
  };
}

/** 给提示词用：疼过的事不忘，但不用一直喊 */
export function painLines({ now = Date.now(), limit = 3 } = {}) {
  const hot = hotPain({ now });
  if (hot.length === 0) return [];
  const lines = ['[刚才硌了一下的地方]'];
  for (const x of hot.slice(-limit)) {
    const name = KIND_NAME[x.kind] ?? x.kind;
    lines.push(`- ${name}：${x.what.slice(0, 60)}`);
  }
  lines.push('（这些不是要他安慰，是我自己记着：同类的事下次先试别的路子；他要是问起，就直说哪儿卡了。）');
  lines.push('');
  return lines;
}

export function painStats({ days = 7, now = Date.now() } = {}) {
  const o = loadPain();
  const rows = o.items.filter((x) => now - Number(x.at) < days * 86400_000);
  const byKind = {};
  for (const x of rows) byKind[x.kind] = (byKind[x.kind] ?? 0) + 1;
  return { days, total: rows.length, hot: hotPain({ now }).length, byKind };
}

// ── 以下由 ache.mjs 并入（2026-11-30 查重合并）──
// 欲望会疼：答应过没做到、做不成的事，不会悄悄从候选里掉下去，
// 会变成心里一块硌着的东西。只读库 + 自己的 state/ache.json。


const DAY = 86_400_000;

export function acheFile() {
  return path.join(`${__CYBER_RT}`, 'state', 'ache.json');
}

export function loadAche() {
  const f = acheFile();
  if (!fs.existsSync(f)) return [];
  try {
    const a = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

export function saveAche(list) {
  const f = acheFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Array.isArray(list) ? list : [], null, 2), 'utf8');
  fs.renameSync(tmp, f);
}

function shortWant(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const head = t.split(/[。；;\n]/)[0];
  const cut = head.split(/[，,]/)[0];
  const use = cut.length >= 6 ? cut : head;
  return use.length > 30 ? use.slice(0, 30) + '…' : use;
}

function sevOf(days, nudges, kind) {
  let s = Math.min(3, days / 3);
  if (Number(nudges) > 0) s += 0.5;
  if (kind === 'promise' || kind === 'self') s += 0.5;
  return Math.min(3, Math.round(s * 10) / 10);
}

/**
 * 从库里扫出「硌着的事」：未收账的待办 + 做不成的目标。
 * 只读，不改库。
 */
export function scanAche(db, { now = Date.now(), max = 6 } = {}) {
  const out = [];
  try {
    const rows = db
      .prepare(
        `SELECT id, kind, want, status, nudges, created_at FROM task_job
          WHERE character_id = 'feiyu' AND status IN ('open','stuck')
          ORDER BY created_at ASC LIMIT 20`,
      )
      .all();
    for (const r of rows) {
      const days = Math.max(0, (now - Number(r.created_at || now)) / DAY);
      out.push({
        key: 'task:' + r.id,
        kind: r.kind === 'promise' ? 'promise' : r.kind === 'self' ? 'self' : 'task',
        what: shortWant(r.want),
        since: Number(r.created_at || now),
        days: Math.round(days * 10) / 10,
        severity: sevOf(days, r.nudges, r.kind),
        note: r.status === 'stuck' ? '已经卡住' : '还挂着',
      });
    }
  } catch {
    // 表不在就当没有
  }
  try {
    const goals = db
      .prepare(
        `SELECT topic, kind, runs, best FROM drive_goal
          WHERE runs >= 3 AND best <= 0.35 ORDER BY runs DESC LIMIT 3`,
      )
      .all();
    for (const g of goals) {
      out.push({
        key: 'goal:' + g.topic,
        kind: 'goal',
        what: String(g.topic || ''),
        since: now,
        days: 0,
        severity: Math.min(2.5, 1 + Number(g.runs) / 10),
        note: `试了 ${g.runs} 次，最好一次 ${Number(g.best).toFixed(2)}`,
      });
    }
  } catch {
    // 同上
  }
  out.sort((a, b) => b.severity - a.severity);
  return out.slice(0, max);
}

/** 提示词里那一段 */
export function acheLines(ache) {
  const list = (Array.isArray(ache) ? ache : []).filter((a) => Number(a?.severity) >= 0.8);
  if (list.length === 0) return [];
  const lines = ['[还没解决的烦心事（心里记着就行，不用老拿它绕话题）]'];
  for (const a of list.slice(0, 4)) {
    const age = a.days >= 1 ? `${Math.round(a.days)} 天了` : '今天的事';
    lines.push(`- ${a.what}（${age}，${a.note}）`);
  }
  const top = list[0];
  if (Number(top.severity) >= 2) {
    lines.push('（最硌的那件我确实有点堵；他要是问起，我承认；不问就先自己装着。）');
  }
  return lines;
}

/** 疼到一定程度，心情会被压下去一点（6 小时最多压一次） */
export function achePressesMood(st, ache, now = Date.now()) {
  const list = Array.isArray(ache) ? ache : [];
  const top = list[0];
  if (!top || Number(top.severity) < 1.3) return null;
  const last = Number(st?.mood?.at || 0);
  if (now - last < 6 * 3_600_000) return null;
  return { label: '有点堵', why: top.what.slice(0, 18), score: Math.max(38, 62 - Number(top.severity) * 6) };
}

/** 收账了就该消掉：返回 [还在的, 消失的] */
export function reconcile(prev, current) {
  const now = new Map(current.map((a) => [a.key, a]));
  const kept = [];
  const cleared = [];
  for (const a of prev) {
    if (now.has(a.key)) kept.push({ ...a, ...now.get(a.key) });
    else cleared.push(a);
  }
  const known = new Set(kept.map((a) => a.key));
  for (const a of current) if (!known.has(a.key)) kept.push(a);
  kept.sort((x, y) => Number(y.severity) - Number(x.severity));
  return { kept, cleared };
}

