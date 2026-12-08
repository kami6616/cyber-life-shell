// 锁文件里那个 PID 到底还是不是「我们的人」（2026-12-04）。
//
// 为什么会需要这个：11-29 起，机器重启后 supervisor.lock 里留的是 5808，
// 而重启后 5808 被 GAService 占了。alive(5808) = true，于是守护每次一启动就以为
// 「已经有一个守护在跑」，立刻 exit(0) —— 看门狗每 5 分钟拉一次、次次失败，
// 她整整一晚上没起来，日志里只有一句「拉起失败」。
//
// 所以：光看 PID 还活着不够，得看那个 PID 现在跑的是不是我们那个脚本。
// 读命令行要借 PowerShell，慢（几百毫秒），但只在启动那一下用，不算贵。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const cmdCache = new Map();

export function readPid(file) {
  try { return parseInt(fs.readFileSync(file, 'utf8').trim(), 10) || 0; } catch { return 0; }
}

export function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** 读某个 PID 的命令行：'' = 没这个进程；null = 读不出来（PowerShell 挂了/超时） */
export function cmdlineOf(pid) {
  if (cmdCache.has(pid)) return cmdCache.get(pid);
  let v = null;
  try {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}' -ErrorAction SilentlyContinue; if ($p) { $p.CommandLine } else { '' }`,
    ], { encoding: 'utf8', windowsHide: true, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
    v = String(out || '').trim();
  } catch {
    v = null;
  }
  cmdCache.set(pid, v);
  return v;
}

function ageOf(file) {
  try { return Date.now() - fs.statSync(file).mtimeMs; } catch { return 0; }
}

/**
 * 锁的主人还活着吗？
 * - 进程没了 → 0
 * - 进程在、命令行也像我们 → 返回 pid（真的有人占着）
 * - 进程在、但跑的是别的东西（PID 被复用）→ 0（当僵尸锁清掉）
 * - 命令行读不出来 → 保守：文件一小时内有改动就算它的，否则也算僵尸
 */
export function ownerPid(file, needle, { maxAgeMs = 3600_000 } = {}) {
  const pid = readPid(file);
  if (!pid || pid === process.pid) return 0;
  let permDenied = false;
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e?.code === 'EPERM') permDenied = true;
    else return 0;
  }
  // 2026-12-08：普通权限进程读不到管理员进程的 CommandLine（PowerShell 会返回空串 ''），
  // 过去把 '' 误判成进程已死，直接撞穿 supervisor.lock / phone.lock / runtime.lock 酿成双脑分裂。
  if (permDenied) return pid;
  const cmd = cmdlineOf(pid);
  if (cmd === null) return ageOf(file) > maxAgeMs ? 0 : pid;
  if (!cmd) return ageOf(file) > maxAgeMs ? 0 : pid;
  return needle.test(cmd) ? pid : 0;
}

/** 抢锁：里面那个人真死了（或 PID 被别的程序顶了）就顺手清掉，然后写自己 */
export function claim(file, needle, opts) {
  const holder = ownerPid(file, needle, opts);
  if (holder) return holder;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch {}
  // 2026-12-05 体检 bug 21：原来「判死 + 写自己的 pid」不是一步，两个进程同时起来会各写各的。
  // 现在先原子创建（wx）；抢不到就复核持锁人，确认是僵尸才删掉重抢，最多三轮。
  for (let i = 0; i < 3; i++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return 0;
    } catch (e) {
      if (e?.code !== 'EEXIST') break;
      const h = ownerPid(file, needle, opts);
      if (h && h !== process.pid) return h;
      try { fs.unlinkSync(file); } catch {}
    }
  }
  try { fs.writeFileSync(file, String(process.pid)); } catch {}
  return 0;
}

export function release(file) {
  try { if (readPid(file) === process.pid) fs.unlinkSync(file); } catch {}
}

/** 心跳：给锁文件刷个 mtime，读不到命令行的场合靠它判断「是不是还活着」 */
export function touch(file) {
  try { const t = new Date(); fs.utimesSync(file, t, t); } catch {}
}
