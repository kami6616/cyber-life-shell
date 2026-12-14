import './root.mjs';
// 小鱼的守护（单实例）：她退出就按退避重新拉起。
// 为什么不用 .cmd 写：cmd 里的 timeout/set 在无控制台、编码不对时会静默失效，
// 2026-11-27 凌晨就是 14 个 cmd 一起死循环刷「拒绝访问」。这里用 node 写，稳定、不弹窗。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pendingInfo, rollbackPending } from './selfsnap.mjs';
// 2026-12-04：锁里的 PID 活着不等于锁的主人活着（重启后 PID 会被别的程序占）。
import { ownerPid, release, touch } from './pidlock.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const STATE = path.join(ROOT, 'state');
const LOGS = path.join(ROOT, 'logs');
fs.mkdirSync(STATE, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });

const SUP_LOCK = path.join(STATE, 'supervisor.lock');
const RUN_LOCK = path.join(STATE, 'runtime.lock');
const PHONE_LOCK = path.join(STATE, 'phone.lock');
const LOG = path.join(LOGS, 'supervisor.log');
const NODE = process.execPath;

function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function log(text) {
  // 2026-12-01：机器的日志并进 machine-YYYY-MM-DD.log（不再单开 supervisor.log）
  try {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const f = path.join(LOGS, `machine-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.log`);
    fs.appendFileSync(f, `[${stamp()}] [sup] ${text}\n`);
  } catch {}
}
function readPid(file) {
  try { return parseInt(fs.readFileSync(file, 'utf8').trim(), 10) || 0; } catch { return 0; }
}
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// —— 单实例：已经有一个守护在跑就安静退出 ——
// 2026-12-04：以前只判 alive(pid)。机器重启后锁里的 5808 被 GAService 顶了，
// 于是每次拉起都「以为有人守着」→ exit(0)，看门狗连拉一晚上她都没起来。
// 现在要确认那个 PID 跑的确实是 supervise.mjs 才算数。
if (ownerPid(SUP_LOCK, /supervise\.mjs/i)) {
  log(`supervisor 已有一个在跑（锁 pid=${readPid(SUP_LOCK)}），本次退出`);
  process.exit(0);
}
// 顺手把被 PID 复用顶掉的僵尸锁清掉，别让它一直挂着骗人
for (const [f, needle] of [[RUN_LOCK, /run\.mjs/i], [PHONE_LOCK, /phone-run\.mjs/i]]) {
  const p = readPid(f);
  if (p && !ownerPid(f, needle)) { try { fs.unlinkSync(f); log(`stale ${path.basename(f)} (pid ${p} 已不是我们的人) removed`); } catch {} }
}
fs.writeFileSync(SUP_LOCK, String(process.pid));
log(`supervisor start pid=${process.pid}`);

// —— 清掉上次留下的僵尸锁（PID 已经不在了才删）——
const runPid = readPid(RUN_LOCK);
if (runPid && !alive(runPid)) {
  try { fs.unlinkSync(RUN_LOCK); log(`stale runtime.lock (pid ${runPid}) removed`); } catch {}
}

let mode = 'standby';
try { mode = (fs.readFileSync(path.join(ROOT, 'MODE'), 'utf8').trim() || 'standby').toLowerCase(); } catch {}
if (!['live', 'standby', 'shadow'].includes(mode)) mode = 'standby';

let child = null;
let stopping = false;
let lastSpawnAt = 0;
let fastFail = 0;

function startOne() {
  // 2026-11-30：已经有一个活的 run 在跑（可能是上一任守护留下的），就别再抢——抢了也是被单实例挡回来，
  // 每 5 秒空转一次只会把日志刷满。等 60 秒再看它还在不在。
  const cur = ownerPid(RUN_LOCK, /run\.mjs/i);
  if (cur) {
    log(`runtime 已在跑 pid=${cur}，等 60 秒再看`);
    setTimeout(startOne, 60_000);
    return;
  }
  // 2026-12-01：两个定时器前后脚都进了这里时，新起的那个还没写锁，会各起一个、后一个扑空。
  // 20 秒里只允许起一次。
  if (Date.now() - lastSpawnAt < 20_000) {
    log('刚起过一个，20 秒内不重复起');
    setTimeout(startOne, 20_000);
    return;
  }
  lastSpawnAt = Date.now();
  const args = ['--disable-warning=ExperimentalWarning', 'src/run.mjs', '--serve', '--mode', mode];
  log(`start mode=${mode} pid<-spawn`);
  child = spawn(NODE, args, { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const startedAt = Date.now();
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) { log(`child exit code=${code} signal=${signal} (stopping)`); return; }
    const lived = Math.round((Date.now() - startedAt) / 1000);
    fastFail = lived < 15 ? fastFail + 1 : 0;
    // 刚起来就死 = 多半是她刚改的代码有问题：按改动前的留底整份退回去，别让她被无限重启锁死
    if (lived < 60) {
      const p = pendingInfo();
      if (p) {
        const r = rollbackPending(`起来 ${lived}s 就退出了（code=${code}），这次改动没通过自检`);
        log(`selfsnap rollback ${p.id}: ${(r.restored || []).join(', ') || '无'}`);
      }
    }
    const waitSec = fastFail >= 3 ? 300 : fastFail >= 1 ? 30 : 5;
    log(`child exit code=${code} signal=${signal} after ${lived}s; restart in ${waitSec}s (fastFail=${fastFail})`);
    setTimeout(startOne, waitSec * 1000);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
function shutdown() {
  stopping = true;
  log('supervisor stopping');
  try { if (child) child.kill(); } catch {}
  try { if (phoneChild) phoneChild.kill(); } catch {}
  try { if (panelChild) panelChild.kill(); } catch {}
  release(SUP_LOCK);
  setTimeout(() => process.exit(0), 500);
}

// —— 手机（里世界）：独立进程，她睡也照收；只收不调模型 ——
let phoneChild = null;
let phoneSpawnAt = 0;
function startPhone() {
  const cur2 = ownerPid(PHONE_LOCK, /phone-run\.mjs/i);
  if (cur2) { setTimeout(startPhone, 120_000); return; }
  if (Date.now() - phoneSpawnAt < 30_000) { setTimeout(startPhone, 30_000); return; }
  phoneSpawnAt = Date.now();
  log('phone start pid<-spawn');
  phoneChild = spawn(NODE, ['--disable-warning=ExperimentalWarning', 'src/phone-run.mjs'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const from = Date.now();
  phoneChild.on('exit', (code) => {
    phoneChild = null;
    if (stopping) { log(`phone exit code=${code} (stopping)`); return; }
    const lived = Math.round((Date.now() - from) / 1000);
    log(`phone exit code=${code} after ${lived}s; restart in ${lived < 10 ? 120 : 30}s`);
    setTimeout(startPhone, lived < 10 ? 120_000 : 30_000);
  });
}

// —— 面板（7901）：她的身体，model_ctl 往里推动作，手机页也在上面 ——
// 2026-12-05：面板死了没人拉（只有 jobs\fish-panel.cmd 一个手动入口，计划任务里也没有），
// 主人晚上点开就「127.0.0.1 拒绝连接」。这里补上守护：只判端口在不在听，在听就不重复起。
const PANEL_PORT = Number(process.env.PANEL_PORT || 7901);
let panelChild = null;
let panelSpawnAt = 0;
let panelChecking = false;
// 2026-12-06 优化（P2-3）：自动清理超过 30 天的旧日志，防止 logs/ 无限膨胀
function pruneOldLogs(maxDays = 30) {
  try {
    const cutoff = Date.now() - maxDays * 86400_000;
    let removed = 0;
    for (const ent of fs.readdirSync(LOGS, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.(log|jsonl)$/i.test(ent.name)) continue;
      const full = path.join(LOGS, ent.name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {}
    }
    if (removed > 0) log(`log-prune removed=${removed} (> ${maxDays}d)`);
  } catch {}
}

// 2026-12-06 优化（P2-5）：升级为 HTTP /api/ping 探活，避免 7901 被其他软件占用时误判真面板健康
function panelHealthy(port, cb) {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: 2000 }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; if (body.length > 512) res.destroy(); });
    res.on('end', () => {
      cb(res.statusCode === 200 && body.includes('cyber-life-panel'));
    });
  });
  req.once('timeout', () => { try { req.destroy(); } catch {} cb(false); });
  req.once('error', () => cb(false));
}
function startPanel() {
  if (stopping) return;
  if (panelChecking) { setTimeout(startPanel, 30_000); return; }
  panelChecking = true;
  panelHealthy(PANEL_PORT, (ok) => {
    panelChecking = false;
    if (stopping) return;
    if (ok) { setTimeout(startPanel, 120_000); return; }
    if (Date.now() - panelSpawnAt < 60_000) { setTimeout(startPanel, 60_000); return; }
    panelSpawnAt = Date.now();
    log(`panel start pid<-spawn port=${PANEL_PORT}`);
    panelChild = spawn(NODE, ['--disable-warning=ExperimentalWarning', 'src/panel2.mjs', String(PANEL_PORT)], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
    const from = Date.now();
    panelChild.on('exit', (code) => {
      panelChild = null;
      if (stopping) { log(`panel exit code=${code} (stopping)`); return; }
      const lived = Math.round((Date.now() - from) / 1000);
      log(`panel exit code=${code} after ${lived}s; restart in ${lived < 10 ? 180 : 30}s`);
      setTimeout(startPanel, lived < 10 ? 180_000 : 30_000);
    });
    setTimeout(startPanel, 120_000);
  });
}

pruneOldLogs(30);
setInterval(() => pruneOldLogs(30), 24 * 3600_000).unref();
startOne();
startPhone();
startPanel();
