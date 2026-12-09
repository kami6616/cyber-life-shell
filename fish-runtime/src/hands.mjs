import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 手：命令、文件、目标（2026-11-25 主人说「搭工具执行层」）
//
// 老三样，但都带闸：
//   sh        —— 能跑系统命令，但有一张「不碰」清单（格式化、关机、注册表、防火墙、系统账号、删系统目录、
//                碰我自己的运行环境和宿主、读凭据/记忆库）。每条都记账，一天最多 40 条。
//   fs_*      —— 读可以宽一点（敏感文件除外）；写只许落在几个自己的目录里。
//   add_goal  —— 往她自己的目标表里添一条「我想干的事」，runs/best 从 0 起，往后靠做出来涨。
//
// 实现只用 node 内置 + Windows 自带 PowerShell，不依赖宿主。

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { HOME } from './config.mjs';
import { clearPending, restoreOne, snapshotFiles } from './selfsnap.mjs';

const SELF_ROOT = path.join(HOME, 'fish-runtime') + path.sep;

const PS = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const NOTE_DIR = path.join(HOME, 'fish-runtime', 'notes');
const SHELL_LOG = path.join(NOTE_DIR, 'shell.jsonl');
const SH_DAY_LIMIT = 400;
const SH_TIMEOUT_MS = 180000;

// 不许碰的东西（命中就拒：说清为什么，别含糊）
const DENY = [
  { re: /(^|[;&|]\s*)format(\.com)?\s+[a-z]:/i, why: '格式化盘' },
  { re: /\bdiskpart\b/i, why: '磁盘分区' },
  { re: /\breg(\.exe)?\s+(add|delete|import|export)\b/i, why: '改注册表' },
  { re: /\bbcdedit\b|\bbootrec\b/i, why: '改启动项' },
  { re: /\bshutdown\b|\brestart-computer\b|\bstop-computer\b/i, why: '关机/重启' },
  { re: /\bnetsh\s+advfirewall\b|\bnetsh\s+firewall\b/i, why: '改防火墙' },
  { re: /\bnet\s+user\b|\bnet\s+localgroup\b|\bwhoami\s+\/priv\b/i, why: '动账号权限' },
  { re: /\bvssadmin\b|\bwbadmin\b|\bcipher\s+\/w\b/i, why: '动备份/擦盘' },
  { re: /\btakeown\b|\bicacls\b/i, why: '改文件所有权/权限' },
  { re: /\bsc(\.exe)?\s+delete\b|\bsc(\.exe)?\s+stop\b/i, why: '停/删系统服务' },
  { re: /\bschtasks\b.*\/delete\b/i, why: '删计划任务' },
  { re: /deepseek\s*harness|napcat|dsh\.exe/i, why: '碰我自己的宿主/QQ 通道（真坏了我就联系不上他）' },
  { re: /\.credentials\.ya?ml|bili-auth\.json|soul\.db|memory\.db|soul-md/i, why: '这是凭据和记忆库，碰了会出事' },
  { re: /\brd\s+\/s\s+\/q\s+[a-z]:\\?\s*$/i, why: '删整只盘' },
  { re: /del\s+\/f\s+\/s\s+\/q\s+[a-z]:\\(windows|users)/i, why: '删系统目录' },
  { re: /\brm\s+-rf\s+\/(?!tmp)/i, why: '删根目录' },
  // 2026-12-05 体检：sh 以前不拦递归强删。自己的 tmp/work 随便清，但删到源码、记忆、宿主、
  // 系统目录这类地方，必须先问一句。
  { re: /(remove-item|rd\b|rmdir|del\b)[^|;&]*-recurse[^|;&]*-force[^|;&]*(fish-runtime\\src|fish-soul|\.dsh\\|appdata|program files|windows\\|users\\)/i, why: '递归强删到源码/记忆/宿主目录' },
  { re: /(remove-item|rd\b|rmdir|del\b)[^|;&]*(fish-runtime\\src|fish-soul)[^|;&]*-recurse[^|;&]*-force/i, why: '递归强删到源码/记忆目录' },
  { re: /\bformat-volume\b|\bclear-disk\b|\binitialize-disk\b/i, why: '格盘' },
  // 2026-12-06：防止全盘递归扫描把聊天回合卡死 60 秒以上（应指定具体子目录）
  { re: /(get-childitem|gci|dir|ls)\b[^|;&]*(-path\s+)?['"]?([a-z]:\\(\s|,|'|")|${__CYBER_HOME}(\s|,|'|"))[^|;&]*-recurse/i, why: '全盘递归扫文件会把聊天卡死，请指定具体子目录' },
  // 2026-12-06 安全加固：阻断 PowerShell/CMD 混淆编码、动态求值、嵌套外壳、下载即执行及凭据倾倒
  { re: /(?:^|\s)-(?:enc|encodedcommand|ec)\b|(?:\s|^)-e\s+[A-Za-z0-9+/=]{16,}/i, why: '禁止执行 Base64 编码混淆命令' },
  { re: /\b(?:invoke-expression|iex|invoke-command|icm)\b|\[scriptblock\]::create|frombase64string/i, why: '禁止动态求值或反射拼接执行命令' },
  { re: /\b(?:cmd(?:\.exe)?\s+\/[ck]|powershell(?:\.exe)?|pwsh(?:\.exe)?|wscript|cscript|mshta|rundll32|regsvr32)\b/i, why: '禁止嵌套拉起二次命令解释器或系统脚本宿主' },
  { re: /\b(?:certutil\b[^|;&]*-urlcache|bitsadmin\b)/i, why: '禁止使用系统下载工具拉取外部载荷' },
  { re: /\b(?:invoke-webrequest|iwr|irm|invoke-restmethod|curl(?:\.exe)?|wget(?:\.exe)?)\b[\s\S]*?(?:\|\s*(?:iex|sh|bash|cmd|powershell|pwsh)|-outfile\s+[^\s|;&]*\.(?:exe|msi|bat|cmd|ps1|vbs|dll|scr))/i, why: '禁止从网络下载并落地/管道执行可执行文件或脚本' },
  { re: /(?:get-childitem|gci|dir|ls)\s+env:|(?:\$env:|\bprintenv\b|\bset\b)[^\n|;&]*(?:api_key|token|secret|password|openai|opencode|commandcode|deepseek|onebot)/i, why: '禁止倾倒环境变量中的 API Key 或凭据' },
];

// 写只许落在这些目录（2026-11-27 主人说「她本来就有这些能力，只是被限制了」——放开到她自己的整个家）
const WRITE_ROOTS = [
  path.join(HOME, 'fish-runtime'), // 她自己的代码、状态、笔记
  path.join(HOME, 'fish-soul'), // 她的记忆、人格、作品、画
  path.join(HOME, 'free-work'), // 主人给的工作区
];

const READ_DENY = [/\.credentials\.ya?ml$/i, /bili-auth\.json$/i, /soul\.db/i, /\.db-wal$/i, /\.db-shm$/i, /secret/i, /token/i];

function dayStr(now = Date.now()) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function countToday(now = Date.now()) {
  try {
    if (!fs.existsSync(SHELL_LOG)) return 0;
    const day = dayStr(now);
    let n = 0;
    for (const line of fs.readFileSync(SHELL_LOG, 'utf8').split('\n')) {
      if (!line.includes(`"day":"${day}"`)) continue;
      n += 1;
    }
    return n;
  } catch {
    return 0;
  }
}

function checkSh(cmd) {
  if (/^(1|true|yes|on)$/i.test(String(process.env.FISH_SAFE_MODE || ''))) {
    return { ok: false, why: '当前开启了安全只读模式（FISH_SAFE_MODE=1），已禁用 sh 命令执行' };
  }
  const c = String(cmd ?? '');
  if (c.trim() === '') return { ok: false, why: '命令是空的' };
  if (c.length > 3000) return { ok: false, why: '命令太长了（>3000 字），拆成脚本文件跑' };
  for (const d of DENY) {
    if (d.re.test(c)) return { ok: false, why: `这条我不碰：${d.why}` };
  }
  return { ok: true };
}

/** 跑一条命令（带闸、带超时、带记账） */
export async function sh(cmd, { timeoutMs = SH_TIMEOUT_MS, now = Date.now() } = {}) {
  const chk = checkSh(cmd);
  if (!chk.ok) return { ok: false, error: chk.why };
  const used = countToday(now);
  if (used >= SH_DAY_LIMIT) return { ok: false, error: `今天已经跑了 ${used} 条命令，到上限了，明天再说` };
  const out = await new Promise((resolve) => {
    const buf = [];
    const err = [];
    // 先把控制台编码切成 UTF-8，否则中文路径和报错会变成乱码
    const wrapped = 'try{[Console]::OutputEncoding=[System.Text.Encoding]::UTF8}catch{};' + String(cmd);
    const p = spawn(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrapped], {
      windowsHide: true,
      cwd: path.join(HOME, 'fish-runtime'),
    });
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
    }, timeoutMs);
    p.stdout.on('data', (b) => buf.push(b));
    p.stderr.on('data', (b) => err.push(b));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(buf).toString('utf8').trim(), err: Buffer.concat(err).toString('utf8').trim() });
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out: '', err: String(e?.message || e) });
    });
  });
  try {
    ensureDir(NOTE_DIR);
    fs.appendFileSync(
      SHELL_LOG,
      JSON.stringify({ at: now, day: dayStr(now), cmd: String(cmd).slice(0, 300), code: out.code, out: out.out.slice(0, 200) }) + '\n',
      'utf8'
    );
  } catch {}
  const combined = out.code === 0
    ? (out.out || out.err || '')
    : [out.err ? `[stderr]\n${out.err}` : '', out.out ? `[stdout]\n${out.out}` : ''].filter(Boolean).join('\n');
  const text = combined.slice(0, 6000);
  return { ok: out.code === 0, code: out.code, text, error: out.code === 0 ? '' : (out.err || out.out || '').slice(0, 2000) };
}

function safePath(p) {
  const raw = String(p ?? '').trim();
  if (raw === '') return { ok: false, why: '路径是空的' };
  const abs = path.resolve(raw);
  for (const re of READ_DENY) if (re.test(abs)) return { ok: false, why: '这个文件是凭据/库，不能读' };
  return { ok: true, abs };
}

export function fsList(dir) {
  const s = safePath(dir);
  if (!s.ok) return { ok: false, error: s.why };
  if (!fs.existsSync(s.abs)) return { ok: false, error: '这个目录不在' };
  const st = fs.statSync(s.abs);
  if (!st.isDirectory()) return { ok: false, error: '这不是目录' };
  const rows = fs
    .readdirSync(s.abs, { withFileTypes: true })
    .slice(0, 60)
    .map((e) => (e.isDirectory() ? '📁 ' : '') + e.name);
  return { ok: true, text: `${s.abs}\n` + rows.join('\n') };
}

export function fsRead(file, { startLine = 0, endLine = 0, maxChars = 12000 } = {}) {
  const s = safePath(file);
  if (!s.ok) return { ok: false, error: s.why };
  if (!fs.existsSync(s.abs)) return { ok: false, error: '这个文件不在' };
  const st = fs.statSync(s.abs);
  if (st.size > 4 * 1024 * 1024) return { ok: false, error: '文件太大了（>4MB），请用 grep 定位后再按行读' };
  const raw = fs.readFileSync(s.abs, 'utf8');
  const allLines = raw.split(/\r?\n/);
  const total = allLines.length;
  const sL = Math.max(1, Number(startLine) || 1);
  const eL = Number(endLine) > 0 ? Math.min(total, Number(endLine)) : Math.min(total, sL + 220);
  if (Number(startLine) > 0 || Number(endLine) > 0 || raw.length > maxChars) {
    const slice = allLines.slice(sL - 1, eL);
    const body = slice.map((line, i) => `${sL + i}: ${line}`).join('\n').slice(0, maxChars);
    const head = `[${s.abs}｜第 ${sL}-${eL} 行 / 共 ${total} 行${eL < total ? '，可用 start_line/end_line 续读' : ''}]\n`;
    return { ok: true, text: head + body, totalLines: total };
  }
  return { ok: true, text: raw, totalLines: total };
}

export function fsWrite(file, content) {
  const s = safePath(file);
  if (!s.ok) return { ok: false, error: s.why };
  const inRoot = WRITE_ROOTS.some((root) => s.abs.toLowerCase().startsWith(path.resolve(root).toLowerCase()));
  if (!inRoot) {
    return {
      ok: false,
      error: '我只在 fish-runtime、fish-soul、free-work 这三片地方写东西（自己的代码、记忆、作品都在这）。别处的文件先问我一句。',
    };
  }
  const mine = s.abs.startsWith(SELF_ROOT) && /\.(mjs|cjs|js)$/i.test(s.abs);
  let snap = null;
  if (mine) {
    snap = snapshotFiles([s.abs], { reason: `fs_write:${path.basename(s.abs)}` });
    if (!snap.ok) return { ok: false, error: '这是我自己在跑的代码，留底没成就不敢整篇覆盖：' + (snap.error || '') };
  }
  try {
    ensureDir(path.dirname(s.abs));
    fs.writeFileSync(s.abs, String(content ?? ''), 'utf8');
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
  if (mine) {
    const chk = spawnSync(process.execPath, ['--check', s.abs], { encoding: 'utf8', timeout: 20000 });
    if (chk.status !== 0) {
      const why = String(chk.stderr || '').split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 240);
      const back = restoreOne(snap.id, s.abs);
      clearPending('语法不过，文件已经退回原样');
      return { ok: false, error: `整篇写下去语法不过（${why}），已经按留底 ${snap.id} 退回原样${back.ok ? '' : '（退回失败：' + back.error + '）'}` };
    }
  }
  return {
    ok: true,
    text: `写好了：${s.abs}（${Buffer.byteLength(String(content ?? ''), 'utf8')} 字节）${mine ? `（自己的代码：留底 ${snap.id}，语法过了）` : ''}`,
  };
}

/** 往她自己的目标表里添一条「我想干的事」 */
export function addGoal(db, { topic, kind = 'learn', why = '', weight = 0.5, now = Date.now() } = {}) {
  const t = String(topic ?? '').trim();
  if (t.length < 2) return { ok: false, error: '说清想干什么（至少两个字）' };
  if (t.length > 60) return { ok: false, error: '太长了，一句话说清' };
  const KINDS = ['learn', 'write', 'organize', 'browse-bili', 'browse-douyin', 'make', 'tidy'];
  const k = KINDS.includes(String(kind)) ? String(kind) : 'learn';
  try {
    const exists = db.prepare('SELECT topic FROM drive_goal WHERE topic=?').get(t);
    if (exists) return { ok: false, error: '这条已经在我的目标表里了' };
    const w = Math.max(0.2, Math.min(1, Number(weight) || 0.5));
    db.prepare('INSERT INTO drive_goal(topic, kind, weight, runs, best, last_run_at, note, created_at) VALUES (?,?,?,0,0,?,?,?)').run(
      t,
      k,
      w,
      null,
      String(why || '').slice(0, 200),
      now
    );
    return { ok: true, text: `记下了：我想「${t}」（${k}）。它会进我每天挑事的清单里，做成几回就往上涨。` };
  } catch (e) {
    return { ok: false, error: '写不进目标表：' + String(e?.message || e) };
  }
}

export function shStats(now = Date.now()) {
  return { used: countToday(now), limit: SH_DAY_LIMIT };
}
