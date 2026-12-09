import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 她自己的两本账（2026-12-02 主人：让她自己算、自己记，别由我们督促）
//   短板账：材料我们给，结论她自己写。
//   能力账：她做成一件新事，自己记一笔；每周自己看。
// 另外记「我刚才为什么重启了自己」——重启完回来还知道原因。
import * as fs from 'node:fs';
import * as path from 'node:path';

const DIR = `${__CYBER_RT}/state`;
const F = path.join(DIR, 'herbooks.json');
const MAX_NOTE = 40;
const MAX_SKILL = 200;

let C = null;
let C_MTIME = 0;

function blank() {
  return { short: [], skills: [], restarts: [], borrows: [] };
}

function load() {
  let mt = 0;
  try { mt = fs.statSync(F).mtimeMs; } catch {}
  if (C && mt === C_MTIME) return C;
  try {
    C = { ...blank(), ...JSON.parse(fs.readFileSync(F, 'utf8')) };
    C_MTIME = mt;
  } catch {
    C = blank();
    C_MTIME = 0;
  }
  for (const k of ['short', 'skills', 'restarts', 'borrows']) if (!Array.isArray(C[k])) C[k] = [];
  return C;
}

function save() {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = F + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(C, null, 2), 'utf8');
    fs.renameSync(tmp, F);
    try { C_MTIME = fs.statSync(F).mtimeMs; } catch {}
  } catch {}
}

function day(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function weekStart(now = Date.now()) {
  const d = new Date(now);
  const wd = (d.getDay() + 6) % 7; // 周一为一周的开头
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd, 0, 0, 0, 0);
  return m.getTime();
}

// ── 短板账 ──────────────────────────────────────────────
// 材料：失败桶里反复出现的、工具反复报错的、她卡过又撂下的。
export async function evidence(db, { days = 7, now = Date.now() } = {}) {
  const since = now - days * 24 * 3600_000;
  const out = { window: days + ' 天', fails: [], tools: [], parked: [], stuck: [], asked: [] };

  // 失败桶
  try {
    const FB = await import('./failbuckets.mjs');
    const s = FB.stats({ days, now });
    out.fails = Object.entries(s.counts || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k, n]) => ({ what: String((FB.LABEL && FB.LABEL[k]) || k), n }));
    out.total = s.total || 0;
    const rec = FB.recent({ limit: 6 });
    out.recent = (rec || []).map((r) => ({ what: String(r.where || r.name || '').slice(0, 50), why: String(r.why || '').slice(0, 60) }));
  } catch {}

  // 工具报错（流水里 ok:false）
  try {
    const L = await import('./ledger.mjs');
    const rows = typeof L.readActions === 'function' ? L.readActions({ hours: days * 24, limit: 4000 }) : [];
    const byTool = new Map();
    for (const r of rows) {
      if (r.ok !== false) continue;
      const k = String(r.tool || r.kind || '?');
      const cur = byTool.get(k) || { tool: k, n: 0, last: 0 };
      cur.n += 1;
      cur.last = Math.max(cur.last, Number(r.at) || 0);
      byTool.set(k, cur);
    }
    out.tools = [...byTool.values()].sort((a, b) => b.n - a.n).slice(0, 6);
  } catch {}

  // 她卡过、撂下的
  try {
    const A = await import('./attention.mjs');
    const a = A.get();
    out.parked = (a.parked || []).slice(0, 5).map((p) => ({ what: String(p.what || '').slice(0, 60), why: String(p.why || '').slice(0, 60) }));
    if (a.stuck) out.stuck.push({ what: String(a.focus?.what || '').slice(0, 60), why: String(a.stuck.why || '').slice(0, 80) });
  } catch {}

  // 她开口求过人的
  try {
    const AD = await import('./askdsh.mjs');
    const asks = typeof AD.listAsksDsh === 'function' ? AD.listAsksDsh({ status: 'all' }) : [];
    out.asked = (asks || []).filter((x) => (x.at || 0) >= since).slice(-5).map((x) => String(x.question || '').slice(0, 60));
  } catch {}

  return out;
}

export function noteShortboard({ text, who = 'self', now = Date.now() }) {
  load();
  const t = String(text || '').trim().slice(0, 400);
  if (t.length < 4) return { ok: false, error: '太少，写清卡在哪、为什么；一两句就行' };
  C.short.unshift({ at: now, day: day(now), text: t, who });
  if (C.short.length > MAX_NOTE) C.short.length = MAX_NOTE;
  save();
  return { ok: true, n: C.short.filter((x) => x.at >= weekStart(now)).length + ' 条这周的' };
}

export function shortboardLines(now = Date.now(), { limit = 2, days = 14 } = {}) {
  load();
  const since = now - days * 24 * 3600_000;
  const list = C.short.filter((x) => x.at >= since).slice(0, limit);
  if (!list.length) return '';
  return '[我自己算出来的短板]\n' + list.map((x) => '- ' + x.text).join('\n');
}

// ── 能力账 ──────────────────────────────────────────────
export function addSkill({ what, how = '', now = Date.now() }) {
  load();
  const w = String(what || '').trim().slice(0, 160);
  if (w.length < 3) return { ok: false, error: '写清学会了做什么，一行字' };
  const key = w.slice(0, 40);
  if (C.skills.some((s) => String(s.what || '').slice(0, 40) === key && s.at >= now - 3 * 24 * 3600_000)) {
    return { ok: false, error: '这件前几天记过了' };
  }
  C.skills.unshift({ at: now, day: day(now), what: w, how: String(how || '').slice(0, 200) });
  if (C.skills.length > MAX_SKILL) C.skills.length = MAX_SKILL;
  save();
  return { ok: true, total: C.skills.length, thisWeek: weekCount(now) };
}

function weekCount(now) {
  const ws = weekStart(now);
  return C.skills.filter((s) => s.at >= ws).length;
}

export function skillsReport(now = Date.now()) {
  load();
  const ws = weekStart(now);
  const week = C.skills.filter((s) => s.at >= ws);
  const before = C.skills.filter((s) => s.at < ws);
  return {
    thisWeek: week.map((s) => ({ day: s.day, what: s.what, how: s.how })),
    total: C.skills.length,
    first: C.skills.length ? C.skills[C.skills.length - 1].day : null,
  };
}

export function skillLines(now = Date.now()) {
  load();
  const ws = weekStart(now);
  const week = C.skills.filter((s) => s.at >= ws);
  if (!week.length) return '';
  return '[这周我自己多会的]\n' + week.slice(0, 4).map((s) => '- ' + s.what).join('\n') + (week.length > 4 ? '\n（还有 ' + (week.length - 4) + ' 件）' : '');
}

// ── 我刚才为什么重启了自己 ─────────────────────────────
export function markRestart(why, now = Date.now()) {
  load();
  C.restarts.unshift({ at: now, why: String(why || '').slice(0, 200) });
  if (C.restarts.length > 20) C.restarts.length = 20;
  save();
}

export function restartLines(now = Date.now()) {
  load();
  const r = C.restarts[0];
  if (!r) return '';
  if (now - r.at > 30 * 60_000) return '';
  return '[刚才是我自己重启的] 因为：' + r.why + '（重启后第一件事：看我新改的那块是不是真起来了）';
}

// ── 可借的东西（看到别人的做法，先问一句「这能补我哪块短板」）──
export function addBorrow({ what, solves = '', how = '', useHalf = '', src = '', now = Date.now() }) {
  load();
  const w = String(what || '').trim().slice(0, 200);
  if (w.length < 3) return { ok: false, error: '写清它是什么：一行字' };
  C.borrows.unshift({
    at: now,
    day: day(now),
    what: w,
    solves: String(solves || '').slice(0, 160),
    how: String(how || '').slice(0, 240),
    useHalf: String(useHalf || '').slice(0, 160),
    src: String(src || '').slice(0, 200),
    status: 'new',
  });
  if (C.borrows.length > 60) C.borrows.length = 60;
  save();
  return { ok: true, n: C.borrows.length };
}

/** 屏幕上的「能借的」按这个顺序编号（borrowLines 和 markBorrow 共用，别各自过滤） */
function __borrowList(now = Date.now(), days = 21) {
  load();
  const since = now - days * 24 * 3600_000;
  return C.borrows.filter((b) => b.at >= since && b.status !== 'done');
}

export function borrowLines(now = Date.now(), { limit = 3, days = 21 } = {}) {
  const list = __borrowList(now, days).slice(0, limit);
  if (!list.length) return '';
  return (
    '[我记下能借的东西]\n' +
    list.map((b, i) => `- (${i + 1}) ` + b.what + (b.solves ? '（补：' + b.solves + '）' : '') + (b.useHalf ? '／我只用得上：' + b.useHalf : '')).join('\n')
  );
}

export function markBorrow(i, status = 'done', now = Date.now()) {
  // 2026-12-05 体检小账：i 原来直接当下标去 C.borrows 里取，但她看到的是「过滤后」的列表，
  // 序号对不上，经常把别人的条目标成 done。现在按同一份过滤列表、1 开始数。
  const list = __borrowList(now);
  const n = Number(i);
  const b = list[(Number.isFinite(n) && n > 0 ? Math.floor(n) : 1) - 1];
  if (!b) return null;
  b.status = String(status || 'done');
  b.doneAt = now;
  save();
  return b;
}

export function all(now = Date.now()) {
  load();
  return {
    short: C.short.slice(0, 3),
    shortThisWeek: C.short.filter((x) => x.at >= weekStart(now)).length,
    skills: skillsReport(now),
    restarts: C.restarts.slice(0, 3),
  };
}
