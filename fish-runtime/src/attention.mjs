import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 注意（工作台）：跨拍留住「我手头这条线」——在弄什么、动过什么、下一步。
// 2026-12-02 主人的话：出不来就出不来呗，先不干了，以后再说，或者求助。
// 所以这里不设硬上限，只做三件事：记着、能撂下、能开口要人帮忙。
import * as fs from 'node:fs';
import * as path from 'node:path';

const DIR = `${__CYBER_RT}/state`;
const F = path.join(DIR, 'attention.json');
const MAX_NOTES = 30;
const MAX_PARKED = 12;

let C = null; // 常驻内存：进程活着，这就是她手上那一条线
let C_MTIME = 0;

function blank() {
  return { at: 0, focus: null, parked: [], stuck: null };
}

function load() {
  let mt = 0;
  try { mt = fs.statSync(F).mtimeMs || 0; } catch {}
  if (C && mt === C_MTIME) return C;
  try {
    const raw = JSON.parse(fs.readFileSync(F, 'utf8'));
    C = { ...blank(), ...raw };
    C_MTIME = mt;
  } catch {
    C = blank();
    C_MTIME = 0;
  }
  if (!Array.isArray(C.parked)) C.parked = [];
  if (!Array.isArray(C.focus?.notes)) {
    if (C.focus) C.focus.notes = [];
  }
  return C;
}

function save() {
  try {
    C.at = Date.now();
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = F + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(C, null, 2), 'utf8');
    fs.renameSync(tmp, F);
    try { C_MTIME = fs.statSync(F).mtimeMs || 0; } catch {}
  } catch {}
}

function hhmm(ts) {
  try {
    const d = new Date(ts);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  } catch {
    return '';
  }
}

function brief(args) {
  const a = args || {};
  const one = a.prompt || a.text || a.title || a.query || a.keyword || a.cmd || a.command || a.path || a.about || a.content || a.id || '';
  const s = typeof one === 'string' ? one : String(one);
  return s.replace(/\s+/g, ' ').slice(0, 46);
}

// 她这一下在弄什么（一句人话）。不是「每次换一件就清空」——同一件事连续几拍是常态，
// 换了个说法也还是同一条线；只有她自己说撂下（park）才真的放下。
export function focusOn(what, now = Date.now()) {
  load();
  const w = String(what || '').trim().slice(0, 120);
  if (!w) return C.focus;
  if (!C.focus) {
    C.focus = { what: w, since: now, touchedAt: now, notes: [], next: '' };
    C.stuck = null;
    save();
    return C.focus;
  }
  if (C.focus.what !== w) {
    C.focus.notes.push({ t: now, tool: '接着说', arg: '原来在弄的「' + C.focus.what.slice(0, 40) + '」换成这句' });
    if (C.focus.notes.length > MAX_NOTES) C.focus.notes.splice(0, C.focus.notes.length - MAX_NOTES);
    C.focus.what = w;
  }
  C.focus.touchedAt = now;
  return C.focus;
}

// 每动一下手就记一笔（工具名 + 参数头几个字）
export function see(tool, args, now = Date.now()) {
  load();
  if (!C.focus) return;
  C.focus.touchedAt = now;
  C.focus.notes.push({ t: now, tool: String(tool || ''), arg: brief(args) });
  if (C.focus.notes.length > MAX_NOTES) C.focus.notes.splice(0, C.focus.notes.length - MAX_NOTES);
  save();
}

export function setNext(next) {
  load();
  if (!C.focus) C.focus = { what: '手上这件', since: Date.now(), touchedAt: Date.now(), notes: [], next: '' };
  C.focus.next = String(next || '').slice(0, 160);
  save();
}

export function markStuck(why) {
  load();
  C.stuck = { why: String(why || '').slice(0, 200), at: Date.now() };
  if (C.focus) C.focus.stuckAt = C.stuck.at;
  save();
}

export function clearStuck() {
  load();
  C.stuck = null;
  if (C.focus) C.focus.stuckAt = 0;
  save();
}

// 撂下：不做了，以后再说（留个缘由，想捡回来还能看见）
export function park(reason) {
  load();
  if (!C.focus) return null;
  const it = { ...C.focus, parkedAt: Date.now(), why: String(reason || '').slice(0, 160) };
  C.parked.unshift(it);
  if (C.parked.length > MAX_PARKED) C.parked.length = MAX_PARKED;
  C.focus = null;
  C.stuck = null;
  save();
  return it;
}

export function resume(i = 0) {
  load();
  const it = C.parked.splice(Math.max(0, Number(i) || 0), 1)[0];
  if (!it) return null;
  C.focus = { what: it.what, since: Date.now(), touchedAt: Date.now(), notes: it.notes || [], next: it.next || '' };
  C.stuck = null;
  save();
  return C.focus;
}

export function get() {
  return load();
}

export function stats() {
  const c = load();
  return {
    focus: c.focus ? c.focus.what : null,
    notes: c.focus ? c.focus.notes.length : 0,
    stuck: c.stuck ? c.stuck.why : null,
    parked: c.parked.length,
  };
}

// 进提示词的那一段
export function attentionLines() {
  const c = load();
  const out = [];
  if (c.focus) {
    const since = c.focus.since ? '（从 ' + hhmm(c.focus.since) + ' 起）' : '';
    out.push('[手头这条线] 我在弄：' + c.focus.what + since);
    const ns = (c.focus.notes || []).filter((n) => n.tool !== '接着说').slice(-4);
    if (ns.length) {
      out.push('已经动过：' + ns.map((n) => n.tool + '「' + (n.arg || '') + '」').join('、'));
    }
    if (c.focus.next) out.push('我上回说下一步：' + c.focus.next);
  }
  if (c.stuck) {
    out.push('[这条弄不动] ' + c.stuck.why + '——撂下也行（attention park），要他搭把手就说一声。');
  } else if (c.focus && c.focus.notes && c.focus.notes.length >= 6) {
    out.push('（这条已经动过几回了，还是不顺就先撂下，别耗在这儿。）');
  }
  if (!out.length && c.parked.length) {
    out.push('[搁下的] ' + c.parked.slice(0, 2).map((p) => p.what.slice(0, 30) + '（' + (p.why || '先搁着') + '）').join('；'));
  }
  return out.join('\n');
}
