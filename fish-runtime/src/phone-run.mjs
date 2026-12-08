const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 手机的进程：跟她的脑子分开跑（她睡着也照收）。由 supervise.mjs 拉起来。
// 只做收和存，不调模型。单实例靠 state/phone.lock。
import fs from 'node:fs';
import path from 'node:path';
import { phoneTick, PHONE } from './phone.mjs';
import { ownerPid as __ownerPid } from './pidlock.mjs';

const ROOT = __CYBER_RT;
const STATE = path.join(ROOT, 'state');
const LOGS = path.join(ROOT, 'logs');
const LOCK = path.join(STATE, 'phone.lock');
fs.mkdirSync(STATE, { recursive: true });
fs.mkdirSync(LOGS, { recursive: true });

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function log(text) {
  try {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const f = path.join(LOGS, `phone-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.log`);
    fs.appendFileSync(f, `[${stamp()}] ${text}\n`);
  } catch {}
}
function readPid(file) {
  try { return parseInt(fs.readFileSync(file, 'utf8').trim(), 10) || 0; } catch { return 0; }
}
function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// 单实例：锁里那个 PID 还活着、而且跑的是 phone-run.mjs 才安静退出
// （2026-12-04：只看 alive 会被机器重启后的 PID 复用骗到）
const cur = readPid(LOCK);
if (cur && cur !== process.pid && alive(cur) && __ownerPid(LOCK, /phone-run\.mjs/i)) {
  log(`already running pid=${cur}`);
  process.exit(0);
}
fs.writeFileSync(LOCK, String(process.pid));
log(`phone start pid=${process.pid}`);
process.on('exit', () => {
  try { if (readPid(LOCK) === process.pid) fs.unlinkSync(LOCK); } catch {}
});

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

async function loop() {
  // 起手先走一遍（到点的才收）
  while (!stopping) {
    try {
      const out = await phoneTick({ log: (m) => log(m) });
      const keys = Object.keys(out || {});
      if (keys.length) log('done ' + keys.join(','));
    } catch (e) {
      log('tick error ' + String(e?.message ?? e).slice(0, 200));
    }
    await new Promise((r) => setTimeout(r, PHONE.tickSec * 1000));
  }
  log('phone stopping');
  process.exit(0);
}
loop();
