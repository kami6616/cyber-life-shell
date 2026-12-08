// 自改代码的安全网（2026-11-28 主人说「做」）。
//
// 她改自己的代码，改完要重启才生效。以前改坏了没有任何退路：run.mjs 一有语法错就被
// 守护无限重试，她等于把自己锁死在外面。这里补三件事：
//   1) 写盘前给要动的文件留一份快照（state/selfsnap/<stamp>/）
//   2) 写盘后语法不过 → 立刻按快照退回去，不写坏文件
//   3) 重启后自检通过（连上 QQ）才算「这次改成了」；没通过就被守护按快照整份回滚
//
// pending.json 是「这次改动的悬案」：有它就代表「新代码还没被验证过」。
// 自检一旦通过（ws open 后十几秒还活着），就把它清掉——之后再崩就是别的原因，不该回滚。

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SNAP_DIR = path.join(ROOT, 'state', 'selfsnap');
const PENDING = path.join(SNAP_DIR, 'pending.json');
const KEEP = 20;

function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function rel(abs) {
  const r = path.relative(ROOT, abs);
  return r.startsWith('..') ? abs : r.replace(/\\/g, '/');
}
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}
function readJson(file, dflt = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; }
}

/** 给这些文件留一份快照；同时登记成 pending（= 改动待验证）。返回 {ok,id,files} */
export function snapshotFiles(files, { reason = '' } = {}) {
  const list = (Array.isArray(files) ? files : [files]).map((f) => path.resolve(String(f))).filter(Boolean);
  if (!list.length) return { ok: false, error: '没给要留底的文件' };
  const id = stamp();
  const dir = path.join(SNAP_DIR, id);
  const entries = [];
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const abs of list) {
      if (!fs.existsSync(abs)) continue;
      const dst = path.join(dir, rel(abs));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(abs, dst);
      entries.push({ file: rel(abs), abs, size: fs.statSync(abs).size });
    }
    writeJson(path.join(dir, 'manifest.json'), { id, at: Date.now(), reason, entries });
  } catch (e) {
    return { ok: false, error: '留底没成：' + String(e?.message || e) };
  }
  writeJson(PENDING, { id, at: Date.now(), reason, entries });
  prune();
  return { ok: true, id, dir, files: entries.map((e) => e.file) };
}

/** 只回滚某一个文件（语法检查没过时用），不碰 pending 里其它文件 */
export function restoreOne(snapId, abs) {
  const dir = path.join(SNAP_DIR, String(snapId || ''));
  const man = readJson(path.join(dir, 'manifest.json'));
  if (!man) return { ok: false, error: '这份留底找不到了' };
  const key = rel(path.resolve(abs));
  const hit = (man.entries || []).find((e) => e.file === key);
  if (!hit) return { ok: false, error: '这份留底里没有这个文件' };
  try {
    fs.copyFileSync(path.join(dir, key), path.resolve(abs));
    return { ok: true, file: key };
  } catch (e) {
    return { ok: false, error: '退回没成：' + String(e?.message || e) };
  }
}

export function pendingInfo() {
  const p = readJson(PENDING);
  if (!p || !p.id) return null;
  return p;
}

/** 直接结掉悬案（比如：语法不过、文件已经退回原样，就不该留回滚标记） */
export function clearPending(why = '') {
  const p = pendingInfo();
  if (!p) return { ok: true, cleared: false };
  try { fs.rmSync(PENDING, { force: true }); } catch {}
  appendLog(`[selfsnap] 悬案结掉（${why || '已退回原样'}）：${p.id}`);
  return { ok: true, cleared: true, id: p.id };
}

/** 自检通过：这次改动确认没坏，悬案结掉 */
export function confirmOk(why = 'ws open') {
  const p = pendingInfo();
  if (!p) return { ok: true, cleared: false };
  try { fs.rmSync(PENDING, { force: true }); } catch {}
  appendLog(`[selfsnap] 确认 ok（${why}）：${p.id} 留着当历史，不再回滚`);
  return { ok: true, cleared: true, id: p.id };
}

/** 自检没通过（或进程刚起来就崩）：把 pending 里的文件按快照退回去 */
export function rollbackPending(why = '') {
  const p = pendingInfo();
  if (!p) return { ok: true, restored: [] };
  const restored = [];
  const failed = [];
  for (const e of p.entries || []) {
    try {
      const dst = path.resolve(e.abs || path.join(ROOT, e.file));
      const src = path.join(SNAP_DIR, p.id, e.file);
      if (!fs.existsSync(src)) { failed.push(e.file); continue; }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      restored.push(e.file);
    } catch (err) {
      failed.push(e.file + '：' + String(err?.message || err));
    }
  }
  try { fs.rmSync(PENDING, { force: true }); } catch {}
  appendLog(`[selfsnap] 回滚（${why || '自检没过'}）：${p.id} → ${restored.join(', ') || '无'}${failed.length ? ' 失败：' + failed.join('; ') : ''}`);
  return { ok: failed.length === 0, id: p.id, restored, failed };
}

/** 回滚到某一份历史快照（手动） */
export function restoreSnap(id) {
  const man = readJson(path.join(SNAP_DIR, String(id || ''), 'manifest.json'));
  if (!man) return { ok: false, error: '没有这份快照：' + id };
  const restored = [];
  for (const e of man.entries || []) {
    try {
      fs.copyFileSync(path.join(SNAP_DIR, man.id, e.file), path.resolve(e.abs || path.join(ROOT, e.file)));
      restored.push(e.file);
    } catch {}
  }
  appendLog(`[selfsnap] 手动回到 ${man.id}：${restored.join(', ')}`);
  return { ok: true, id: man.id, restored };
}

export function listSnaps(limit = 10) {
  try {
    return fs.readdirSync(SNAP_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse()
      .slice(0, limit)
      .map((id) => {
        const man = readJson(path.join(SNAP_DIR, id, 'manifest.json')) || {};
        return { id, at: man.at || 0, reason: man.reason || '', files: (man.entries || []).map((e) => e.file) };
      });
  } catch { return []; }
}

function prune() {
  try {
    const dirs = fs.readdirSync(SNAP_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    while (dirs.length > KEEP) {
      const old = dirs.shift();
      fs.rmSync(path.join(SNAP_DIR, old), { recursive: true, force: true });
    }
  } catch {}
}

function appendLog(line) {
  try {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    fs.appendFileSync(path.join(ROOT, 'logs', `serve-${day}.log`), `[${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}] ${line}\n`);
  } catch {}
}
