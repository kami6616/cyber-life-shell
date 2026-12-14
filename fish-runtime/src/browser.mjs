// 她自己的浏览器管家：起、看住、端口变了自动认（不依赖 dsh-douyin-browser-local）
// 2026-11-30：插件停掉后，抖音的私信/主页/发布/评论全靠这只 Edge。
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RUNTIME_ROOT } from './root.mjs';

const RT = RUNTIME_ROOT;
const STATE = path.join(RT, 'state', 'browser.json');
const PROFILE = ((process.env.DSH_HOME || '.') + '/fish-soul/douyin-browser/edge');
const AUTH_FLAG = path.join(PROFILE, 'douyin-auth.ok');
const PORT_DEFAULT = 47890;
const EDGE_PATHS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

/**
 * 判断本机是否已配置抖音浏览器登录态（强信号校验）：
 * 1) 已写入 douyin-auth.ok 标记；
 * 2) 从未锁的 Cookies 表里真实检出 douyin.com 域 Cookie（并补写标记，失败记日志）；
 * 3) 若 Cookies 被独占锁住，仅当存在存活的 douyin-browser 调试端口（说明确在运行该实例）才放行，不再凭文件大小盲猜。
 */
export function isDouyinBrowserConfigured() {
  if (/^(1|true|yes|on)$/i.test(String(process.env.FISH_DISABLE_DOUYIN_BROWSER || ''))) return false;
  if (/^(1|true|yes|on)$/i.test(String(process.env.FISH_ENABLE_DOUYIN_BROWSER || ''))) return true;
  try {
    if (fs.existsSync(AUTH_FLAG)) return true;
    const cookiesDb = path.join(PROFILE, 'Default', 'Network', 'Cookies');
    if (!fs.existsSync(cookiesDb)) return false;
    try {
      const db = new DatabaseSync(cookiesDb, { readOnly: true });
      const row = db.prepare("SELECT COUNT(*) c FROM cookies WHERE host_key LIKE '%douyin.com%'").get();
      db.close();
      if (Number(row?.c || 0) > 0) {
        try {
          fs.writeFileSync(AUTH_FLAG, new Date().toISOString() + '\n', 'utf8');
        } catch (wErr) {
          log('auth-flag-write-err', { err: String(wErr?.message || wErr).slice(0, 120) });
        }
        return true;
      }
      return false;
    } catch {
      return cdpPort() > 0;
    }
  } catch (e) {
    log('auth-check-err', { err: String(e?.message || e).slice(0, 120) });
    return false;
  }
}

const log = (m, extra = {}) => {
  // 2026-12-01：并进 machine-YYYY-MM-DD.log，不再单开 browser.log
  try {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const f = path.join(RT, 'logs', `machine-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.log`);
    fs.appendFileSync(f, `[${d.toISOString()}] [browser] ${m} ${JSON.stringify(extra)}\n`);
  } catch {}
};

function edgeExe() {
  for (const p of EDGE_PATHS) { try { if (fs.existsSync(p)) return p; } catch {} }
  try {
    const w = execFileSync('where', ['msedge.exe'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
    if (w) return w;
  } catch {}
  return '';
}

// 从进程命令行里找「我们那只」Edge：带 douyin-browser 资料目录、带调试端口
let _cache = { at: 0, port: 0 };
export function cdpPort({ fresh = false } = {}) {
  if (!fresh && Date.now() - _cache.at < 20_000) return _cache.port;
  let port = 0;
  try {
    const ps = 'Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -match \'douyin-browser\' } | Select-Object -First 1 -ExpandProperty CommandLine';
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
    const m = String(out).match(/--remote-debugging-port=(\d+)/);
    if (m) port = Number(m[1]);
  } catch {}
  _cache = { at: Date.now(), port };
  return port;
}

function alive(url) {
  // 端口通不通：CDP 的 /json/version 有 webSocketDebuggerUrl
  return fetch(url + '/json/version', { signal: AbortSignal.timeout(3000) })
    .then((r) => r.ok).catch(() => false);
}

let _lastStartAt = 0;
let _failStreak = 0;
let _cooldownUntil = 0;

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; }
}

// 保证浏览器在（不在就拉起来）。未配置抖音渠道直接跳过；连续超时自动退避熔断（5m → 30m）防 Edge 堆进程。
export async function ensureBrowser({ waitMs = 40_000, force = false } = {}) {
  if (!force && !isDouyinBrowserConfigured()) {
    return { ok: false, unconfigured: true, error: '抖音渠道未配置（无登录态），跳过拉起浏览器' };
  }
  // 先毫秒级直连默认端口探测，避免频繁 spawn PowerShell
  if (await alive('http://127.0.0.1:' + PORT_DEFAULT)) return { ok: true, port: PORT_DEFAULT, started: false };
  const p = cdpPort();
  if (p && await alive('http://127.0.0.1:' + p)) return { ok: true, port: p, started: false };
  // 同步跨进程共享冷却状态，避免 run.mjs 与 phone-run.mjs 双进程撞车拉浏览器
  const shared = readState();
  const sharedCd = Number(shared.cooldownUntil || 0);
  const sharedAt = Number(shared.at || 0);
  if (sharedCd > _cooldownUntil) _cooldownUntil = sharedCd;
  if (Number(shared.failStreak || 0) > _failStreak) _failStreak = Number(shared.failStreak || 0);
  // 连续失败退避熔断：避免每 40 秒无限循环拉起 Edge
  if (!force && _cooldownUntil > Date.now()) {
    const leftMin = Math.ceil((_cooldownUntil - Date.now()) / 60_000);
    return { ok: false, cooldown: true, error: `浏览器启动连续失败，冷却中（还剩 ${leftMin} 分钟）` };
  }
  // 别在 25 秒内重复拉（含跨进程）：启动本身要十几秒
  if (Date.now() - Math.max(_lastStartAt, sharedAt) < 25_000) {
    const again = cdpPort({ fresh: true });
    if (again && await alive('http://127.0.0.1:' + again)) return { ok: true, port: again, started: false };
    return { ok: false, error: '刚拉过一次，浏览器还没起来' };
  }
  _lastStartAt = Date.now();
  saveState({ at: _lastStartAt, port: 0, started: 0, failStreak: _failStreak, cooldownUntil: _cooldownUntil });
  const exe = edgeExe();
  if (!exe) { log('no-edge'); return { ok: false, error: '找不到 msedge.exe' }; }
  try { fs.mkdirSync(PROFILE, { recursive: true }); } catch {}
  const args = [
    '--remote-debugging-port=' + PORT_DEFAULT,
    '--user-data-dir=' + PROFILE,
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1400,1000',
    '--mute-audio',
    // 起始位置放屏幕外，免得抢他的前台；发东西前 douyin-web 会把窗口挪回来
    '--window-position=-20000,0',
    'about:blank',
  ];
  let spawnedPid = 0;
  try {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
    spawnedPid = Number(child.pid || 0);
    child.unref();
    log('launch', { pid: child.pid, profile: PROFILE });
  } catch (e) {
    _failStreak += 1;
    _cooldownUntil = Date.now() + (_failStreak >= 2 ? 30 * 60_000 : 5 * 60_000);
    log('launch-fail', { err: String(e?.message || e), streak: _failStreak });
    return { ok: false, error: '拉不起来：' + String(e?.message || e).slice(0, 120) };
  }
  const t0 = Date.now();
  while (Date.now() - t0 < waitMs) {
    await new Promise((r) => setTimeout(r, 1500));
    if (await alive('http://127.0.0.1:' + PORT_DEFAULT)) {
      _failStreak = 0;
      _cooldownUntil = 0;
      saveState({ at: Date.now(), port: PORT_DEFAULT, started: Date.now() });
      log('ready', { port: PORT_DEFAULT, ms: Date.now() - t0 });
      return { ok: true, port: PORT_DEFAULT, started: true, ms: Date.now() - t0 };
    }
    const np = cdpPort({ fresh: true });
    if (np && await alive('http://127.0.0.1:' + np)) {
      _failStreak = 0;
      _cooldownUntil = 0;
      saveState({ at: Date.now(), port: np, started: Date.now() });
      log('ready', { port: np, ms: Date.now() - t0 });
      return { ok: true, port: np, started: true, ms: Date.now() - t0 };
    }
  }
  // 超时强杀僵尸进程，并进入指数退避（第 1 次 5 分钟，第 2 次起 30 分钟）
  if (spawnedPid > 0) {
    try { process.kill(spawnedPid); } catch {}
  }
  _failStreak += 1;
  const cdMin = _failStreak >= 2 ? 30 : 5;
  _cooldownUntil = Date.now() + cdMin * 60_000;
  saveState({ at: Date.now(), port: 0, started: 0, failStreak: _failStreak, cooldownUntil: _cooldownUntil });
  log('timeout', { waitMs, failStreak: _failStreak, cooldownMin: cdMin });
  return { ok: false, error: `等了 ${Math.round(waitMs / 1000)} 秒浏览器还没开（已冷却 ${cdMin} 分钟）` };
}

function saveState(o) { try { fs.writeFileSync(STATE, JSON.stringify(o, null, 1)); } catch {} }

// 看门：由 run.mjs 每 10 分钟叫一次；未配置抖音渠道时安静跳过，只在已配置且不在时才拉
export async function browserTick() {
  if (!isDouyinBrowserConfigured()) return { ok: true, skipped: true, unconfigured: true };
  const r = await ensureBrowser({ waitMs: 45_000 });
  if (!r.ok && !r.cooldown && !r.unconfigured) log('tick-fail', { err: r.error });
  return r;
}

// 把窗口挪回可见区（发布/需要渲染时用；平时留在屏幕外，不抢他的前台）
export async function showWindow(page, { left = 40, top = 40, width = 1400, height = 1000 } = {}) {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left, top, width, height } });
    await cdp.detach();
    return { ok: true, windowId };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 120) };
  }
}

