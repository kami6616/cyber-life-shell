// 手艺：按行改文件、全仓搜、按名字找文件（2026-11-27 主人说「这些能力她本来就有，只是被限制了，给她加上」）
//
// 之前她只能整篇读、整篇写，改一处也得把整个文件重打一遍；也不能在全仓里搜一个词，
// 只能一层层 ls 下去翻。这三样补上，她才能做「读三个文件 → 改两处 → 跑一下 → 看结果」这种活。
//
// 都带一点闸：不碰凭据和数据库，不写 node_modules 里受补丁守护的东西（那个得走补丁流程）。

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOME } from './config.mjs';
import { clearPending, restoreOne, snapshotFiles } from './selfsnap.mjs';

const SELF_ROOT = path.join(HOME, 'fish-runtime') + path.sep;

/** 自己的代码：改之前留底、改之后看语法，坏了两步都能退回来 */
function isSelfCode(abs) {
  return abs.startsWith(SELF_ROOT);
}
function syntaxOk(abs) {
  if (!/\.(mjs|cjs|js)$/i.test(abs)) return { ok: true, skipped: true };
  const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8', timeout: 20000 });
  if (r.status === 0) return { ok: true };
  const msg = String(r.stderr || r.stdout || '').split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 300);
  return { ok: false, error: msg || 'node --check 没过' };
}

const MAX_FILE = 2 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', 'dist', 'build', 'logs', 'state', '.next', 'coverage', '__pycache__']);
const DENY_READ = [/\.credentials\.ya?ml$/i, /bili-auth\.json$/i, /\.db$/i, /\.db-wal$/i, /\.db-shm$/i, /secret/i, /token/i];
const DENY_WRITE = [/[\\/]node_modules[\\/]dsh-fish-soul[\\/]/i, /[\\/]\.credentials\.ya?ml$/i, /\.db$/i];

function blocked(p) {
  return DENY_READ.some((re) => re.test(p));
}

function readText(file) {
  const abs = path.resolve(String(file ?? '').trim());
  if (blocked(abs)) return { ok: false, error: '这是凭据/数据库，我不动它' };
  if (!fs.existsSync(abs)) return { ok: false, error: `文件不在：${abs}` };
  const st = fs.statSync(abs);
  if (!st.isFile()) return { ok: false, error: '这不是文件' };
  if (st.size > MAX_FILE) return { ok: false, error: '文件太大了（>2MB）' };
  return { ok: true, abs, text: fs.readFileSync(abs, 'utf8') };
}

/** 按「找到这段 → 换成这段」改文件（不用把整个文件重打一遍） */
export function editFile(file, { find, replace = '', all = false } = {}) {
  const r = readText(file);
  if (!r.ok) return r;
  const findStr = String(find ?? '');
  if (findStr === '') return { ok: false, error: '要改的那段（find）是空的' };
  if (DENY_WRITE.some((re) => re.test(r.abs))) {
    return { ok: false, error: '这个文件在插件目录里，受补丁守护管着，得走补丁流程（建 hold → 改 → snapshot → 删 hold → reapply --dry）——要我改就写进问题本，让主人那趟处理' };
  }
  const parts = r.text.split(findStr);
  const hits = parts.length - 1;
  if (hits === 0) {
    // 给点提示：是不是空格/换行不太一样
    const flat = findStr.replace(/\s+/g, ' ').trim().slice(0, 40);
    const near = r.text.split('\n').findIndex((l) => flat && l.includes(flat.slice(0, 24)));
    return {
      ok: false,
      error: `文件里没找到这段${near >= 0 ? `（第 ${near + 1} 行有点像，是不是空白/换行不一样）` : ''}。要改先 fs_read 看一眼原文。`,
    };
  }
  if (hits > 1 && !all) {
    return { ok: false, error: `这段出现了 ${hits} 次，我分不清改哪一处。多写几个字（带上下文）再改，或者 all:true 全改。` };
  }
  const next = all ? parts.join(String(replace ?? '')) : r.text.replace(findStr, String(replace ?? ''));
  const lineNo = r.text.slice(0, r.text.indexOf(findStr)).split('\n').length;
  const mine = isSelfCode(r.abs);
  let snap = null;
  if (mine) {
    snap = snapshotFiles([r.abs], { reason: `edit_file:${path.basename(r.abs)}` });
    if (!snap.ok) return { ok: false, error: '这是我自己在跑的代码，留底没成就不敢动：' + (snap.error || '') };
  }
  try {
    fs.writeFileSync(r.abs, next, 'utf8');
  } catch (e) {
    return { ok: false, error: '写不进去：' + String(e?.message || e) };
  }
  const before = r.text.split('\n').length;
  const after = next.split('\n').length;
  if (mine) {
    const chk = syntaxOk(r.abs);
    if (!chk.ok) {
      const back = restoreOne(snap.id, r.abs);
      clearPending('语法不过，文件已经退回原样');
      return {
        ok: false,
        error: `改完语法不过（${chk.error}），已经按留底 ${snap.id} 退回原样${back.ok ? '' : '（退回也失败了：' + back.error + '）'}。换个改法再来。`,
      };
    }
  }
  return {
    ok: true,
    text: `改好了：${r.abs} 第 ${lineNo} 行附近（${hits} 处），行数 ${before} → ${after}。${mine ? `（自己的代码：留底 ${snap.id}，语法过了；重启后自检通过才算成了，撑不住会自动退回）` : '改完建议 node --check 或跑一下确认没坏。'}`,
    hits,
    line: lineNo,
    snap: snap?.id || null,
  };
}

function* walk(dir, depth = 0) {
  if (depth > 8) return;
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      yield* walk(p, depth + 1);
    } else if (e.isFile()) {
      yield p;
    }
  }
}

/** 全仓搜一个正则，回「文件:行: 内容」 */
export function grepFiles(pattern, { dir = HOME, include = '', max = 60, ignoreCase = false } = {}) {
  let re;
  try {
    re = new RegExp(String(pattern ?? ''), ignoreCase ? 'i' : '');
  } catch (e) {
    return { ok: false, error: '这不像一个正则：' + String(e?.message || e) };
  }
  const root = path.resolve(String(dir || HOME));
  if (!fs.existsSync(root)) return { ok: false, error: '这个目录不在：' + root };
  const inc = include ? String(include).split(',').map((x) => x.trim()).filter(Boolean) : null;
  const hits = [];
  let scanned = 0;
  for (const f of walk(root)) {
    if (blocked(f)) continue;
    if (inc && !inc.some((x) => f.toLowerCase().endsWith(x.toLowerCase()))) continue;
    let text;
    try {
      const st = fs.statSync(f);
      if (st.size > MAX_FILE) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    scanned += 1;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (re.test(lines[i])) {
        hits.push(`${path.relative(root, f)}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
        if (hits.length >= max) break;
      }
    }
    if (hits.length >= max) break;
  }
  return {
    ok: true,
    text: hits.length ? `${hits.length} 处（扫了 ${scanned} 个文件）：\n` + hits.join('\n') : `扫了 ${scanned} 个文件，没搜到「${pattern}」`,
    hits: hits.length,
  };
}

function globToRe(pattern) {
  let p = String(pattern ?? '').replace(/\\/g, '/');
  let out = '^';
  for (let i = 0; i < p.length; i += 1) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        out += '.*';
        i += 1;
        if (p[i + 1] === '/') i += 1;
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) out += '\\' + c;
    else out += c === '/' ? '\\/' : c;
  }
  return new RegExp(out + '$', 'i');
}

/** 按名字找文件（支持 * 和 **） */
export function globFiles(pattern, { dir = HOME, max = 80 } = {}) {
  const re = globToRe(pattern);
  const root = path.resolve(String(dir || HOME));
  if (!fs.existsSync(root)) return { ok: false, error: '这个目录不在：' + root };
  const out = [];
  for (const f of walk(root)) {
    const rel = path.relative(root, f).replace(/\\/g, '/');
    if (re.test(rel) || re.test(path.basename(f))) out.push(rel);
    if (out.length >= max) break;
  }
  return { ok: true, text: out.length ? `${out.length} 个：\n` + out.join('\n') : `没找到 ${pattern}` };
}

/** 改完自检：node 文件跑一次 node --check（语法错当场知道） */
export async function checkSyntax(file) {
  const r = readText(file);
  if (!r.ok) return r;
  if (!/\.(mjs|cjs|js)$/i.test(r.abs)) return { ok: true, text: '不是 js 文件，跳过语法检查' };
  const { spawn } = await import('node:child_process');
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--check', r.abs], { windowsHide: true });
    const err = [];
    p.stderr.on('data', (b) => err.push(b));
    p.on('close', (code) => {
      const msg = Buffer.concat(err).toString('utf8').trim();
      resolve(code === 0 ? { ok: true, text: '语法没问题' } : { ok: false, error: msg.split('\n').slice(0, 6).join('\n') });
    });
    p.on('error', (e) => resolve({ ok: false, error: String(e?.message || e) }));
  });
}
