/**
 * V3 四平台连接桥 + 桌宠一键拉起 + 无白框防抖退全屏（panel-bridge.mjs）
 *
 * 覆盖：
 *  - GET  /api/bridge/status        四平台（QQ/B站/抖音/贴吧）+ 桌宠实时在线状态
 *  - POST /api/bridge/bili/qr       生成 B 站官方 Web 登录二维码（passport.bilibili.com）
 *  - GET  /api/bridge/bili/poll     轮询 B 站扫码状态，成功自动落盘 bili-auth.json
 *  - POST /api/bridge/qq/launch     一键拉起本机 NapCat (E:\NapCat\launcher.bat)
 *  - POST /api/bridge/douyin/login  复位冷却并把抖音专用 Edge 搬到前台打开登录页
 *  - POST /api/bridge/tieba/cookie  校验并保存贴吧 BDUSS Cookie
 *  - POST /api/pet/launch           一键拉起大肥鱼桌宠 (C:\Users\admin\大肥鱼插件\启动桌宠.bat)
 *  - POST /api/pet/stop             关闭桌宠进程
 *  - POST /api/toggle-fullscreen    服务端 600ms 防抖锁，杜绝双发 F11
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { HOME } from './config.mjs';
import { RUNTIME_ROOT } from './root.mjs';
import { getPetState } from './bodycast.mjs';
import { isDouyinBrowserConfigured, cdpPort } from './browser.mjs';

const BILI_AUTH_FILE = path.join(HOME, 'fish-soul', 'bili-auth.json');
const TIEBA_COOKIE_FILE = ((process.env.DSH_HOME || '.') + '/tieba-duty/cookie.txt');
const PET_BAT = 'C:/Users/admin/大肥鱼插件/启动桌宠.bat';
const PET_EXE = 'C:/Users/admin/大肥鱼插件/src/FishPet/bin/Release/net10.0-windows/FishPet.exe';
const NAPCAT_BAT = 'E:/NapCat/launcher.bat';
const BROWSER_STATE = path.join(RUNTIME_ROOT, 'state', 'browser.json');

let _lastFsToggleAt = 0;

function checkTcp(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let done = false;
    const end = (ok) => { if (!done) { done = true; try { s.destroy(); } catch {} resolve(ok); } };
    s.setTimeout(timeoutMs, () => end(false));
    s.once('error', () => end(false));
    s.connect(port, host, () => end(true));
  });
}

function readBiliStatus() {
  try {
    const raw = JSON.parse(fs.readFileSync(BILI_AUTH_FILE, 'utf8'));
    const hasSess = Boolean(raw?.SESSDATA || raw?.cookies?.SESSDATA || /SESSDATA=/.test(String(raw?.cookie || '')));
    return {
      connected: hasSess,
      account: raw?.uname || raw?.mid || (hasSess ? '已登录' : '未登录'),
      updatedAt: fs.statSync(BILI_AUTH_FILE).mtimeMs,
    };
  } catch {
    return { connected: false, account: '未配置', updatedAt: 0 };
  }
}

function readTiebaStatus() {
  try {
    const raw = fs.readFileSync(TIEBA_COOKIE_FILE, 'utf8').trim();
    const ok = /BDUSS=[^\s;]{12,}/i.test(raw);
    return { connected: ok, account: ok ? 'BDUSS 已配置' : 'Cookie 无效', updatedAt: fs.statSync(TIEBA_COOKIE_FILE).mtimeMs };
  } catch {
    return { connected: false, account: '未配置', updatedAt: 0 };
  }
}

async function readBridgeStatus() {
  const [qqPortOk, petSt] = await Promise.all([
    checkTcp(3001),
    getPetState().catch(() => ({ online: false })),
  ]);
  const dyConfigured = isDouyinBrowserConfigured();
  const dyPort = cdpPort();
  const dyAlive = dyPort > 0 ? await checkTcp(dyPort) : await checkTcp(47890);
  const bili = readBiliStatus();
  const tieba = readTiebaStatus();
  return {
    ok: true,
    now: Date.now(),
    platforms: {
      qq: { name: 'QQ（OneBot）', connected: qqPortOk, detail: qqPortOk ? 'NapCat 3001 在线' : 'NapCat 未启动', mode: 'launch' },
      bili: { name: '哔哩哔哩', connected: bili.connected, detail: bili.account, mode: 'qr' },
      douyin: { name: '抖音', connected: dyConfigured && dyAlive, configured: dyConfigured, detail: dyAlive ? '专用浏览器在线' : (dyConfigured ? '已有登录态（浏览器待拉起）' : '未扫码登录'), mode: 'browser' },
      tieba: { name: '百度贴吧', connected: tieba.connected, detail: tieba.account, mode: 'cookie' },
    },
    pet: {
      online: Boolean(petSt?.online),
      shape: petSt?.shapeLabel || '全身',
      fps: petSt?.fps || 0,
      hasLauncher: fs.existsSync(PET_BAT) || fs.existsSync(PET_EXE),
    },
  };
}

async function generateBiliQr() {
  const r = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36' },
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  if (j?.code !== 0 || !j?.data?.url) return { ok: false, error: j?.message || '获取 B 站二维码失败' };
  return { ok: true, url: j.data.url, qrcode_key: j.data.qrcode_key };
}

async function pollBiliQr(key) {
  const r = await fetch('https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=' + encodeURIComponent(key), {
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36' },
    signal: AbortSignal.timeout(8000),
  });
  const setCookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  const j = await r.json();
  const code = Number(j?.data?.code ?? -1);
  if (code !== 0) {
    return { ok: true, status: code === 86101 ? 'waiting' : code === 86090 ? 'scanned' : code === 86038 ? 'expired' : 'pending', code, message: j?.data?.message || '' };
  }
  const map = {};
  for (const sc of setCookies) {
    const kv = String(sc).split(';')[0];
    const eq = kv.indexOf('=');
    if (eq > 0) map[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
  // 兜底从跳转 url 参数提取 SESSDATA / bili_jct / DedeUserID
  try {
    const uu = new URL(j.data.url);
    for (const k of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5']) {
      if (uu.searchParams.get(k)) map[k] = uu.searchParams.get(k);
    }
  } catch {}
  const cookieStr = Object.entries(map).map(([k, v]) => `${k}=${v}`).join('; ');
  const authObj = {
    SESSDATA: map.SESSDATA || '',
    bili_jct: map.bili_jct || '',
    DedeUserID: map.DedeUserID || '',
    cookie: cookieStr,
    cookies: map,
    refresh_token: j.data.refresh_token || '',
    updatedAt: Date.now(),
    source: 'panel-bridge-qr',
  };
  fs.mkdirSync(path.dirname(BILI_AUTH_FILE), { recursive: true });
  fs.writeFileSync(BILI_AUTH_FILE + '.tmp', JSON.stringify(authObj, null, 2), 'utf8');
  fs.renameSync(BILI_AUTH_FILE + '.tmp', BILI_AUTH_FILE);
  return { ok: true, status: 'confirmed', mid: authObj.DedeUserID, message: 'B 站扫码登录成功，凭据已自动生效' };
}

function launchPet() {
  if (fs.existsSync(PET_EXE)) {
    const child = spawn(PET_EXE, [], { cwd: path.dirname(PET_EXE), detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, pid: child.pid, mode: 'exe' };
  }
  if (fs.existsSync(PET_BAT)) {
    const child = spawn('cmd.exe', ['/c', 'start', '""', PET_BAT], { cwd: path.dirname(PET_BAT), detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true, pid: child.pid, mode: 'bat' };
  }
  return { ok: false, error: '未找到桌宠可执行程序（C:\\Users\\admin\\大肥鱼插件）' };
}

function stopPet() {
  execFile('taskkill.exe', ['/F', '/IM', 'FishPet.exe'], { windowsHide: true }, () => {});
  return { ok: true };
}

function launchNapCat() {
  if (!fs.existsSync(NAPCAT_BAT)) return { ok: false, error: '未找到 E:\\NapCat\\launcher.bat' };
  const child = spawn('cmd.exe', ['/c', 'start', '""', '/min', NAPCAT_BAT, '-q', '1825235095'], { cwd: path.dirname(NAPCAT_BAT), detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true, message: '已拉起 NapCat，等待 5~10 秒后状态自动翻绿' };
}

async function launchDouyinLogin() {
  // 清空冷却并拉起专用 Edge 置于可见前台打开抖音主页扫码
  try { fs.writeFileSync(BROWSER_STATE, JSON.stringify({ at: 0, port: 0, started: 0, failStreak: 0, cooldownUntil: 0 })); } catch {}
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
  if (!edge) return { ok: false, error: '找不到 msedge.exe' };
  const profile = 'C:\\Users\\admin\\.dsh\\fish-soul\\douyin-browser\\edge';
  const child = spawn(edge, [
    '--remote-debugging-port=47890',
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--window-size=1280,860',
    '--window-position=120,80',
    'https://www.douyin.com/',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  return { ok: true, pid: child.pid, message: '已在桌面前台打开抖音专用浏览器，请在窗口中扫码登录' };
}

function saveTiebaCookie(rawCookie) {
  let s = String(rawCookie || '').trim();
  if (!s) return { ok: false, error: '请粘贴 BDUSS 或完整贴吧 Cookie' };
  if (!/BDUSS=/i.test(s) && s.length >= 20 && !s.includes('=')) {
    s = 'BDUSS=' + s;
  }
  if (!/BDUSS=[^\s;]{12,}/i.test(s)) {
    return { ok: false, error: '未检测到有效的 BDUSS 字段' };
  }
  fs.mkdirSync(path.dirname(TIEBA_COOKIE_FILE), { recursive: true });
  fs.writeFileSync(TIEBA_COOKIE_FILE + '.tmp', s + '\n', 'utf8');
  fs.renameSync(TIEBA_COOKIE_FILE + '.tmp', TIEBA_COOKIE_FILE);
  return { ok: true, message: '贴吧 BDUSS 已保存并生效' };
}

function safeToggleFullscreen() {
  const now = Date.now();
  if (now - _lastFsToggleAt < 500) return { ok: true, debounced: true };
  _lastFsToggleAt = now;
  const ps = 'Add-Type -AssemblyName System.Windows.Forms; Add-Type \'using System; using System.Text; using System.Runtime.InteropServices; public class FW { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int nCmdShow); }\'; $h=[FW]::GetForegroundWindow(); $sb=New-Object Text.StringBuilder 256; [void][FW]::GetWindowText($h,$sb,256); $t=$sb.ToString(); if($t -match "大肥鱼|星轨状态舱|7901"){ [System.Windows.Forms.SendKeys]::SendWait("{F11}"); Start-Sleep -Milliseconds 120; [void][FW]::ShowWindow($h, 9) }';
  execFile('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { timeout: 3000 }, () => {});
  return { ok: true };
}

export async function handleBridgeRoute(req, res, u) {
  const json = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  const readJsonBody = () => new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 16000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
  });

  if (u.pathname === '/api/toggle-fullscreen' && req.method === 'POST') {
    return json(200, safeToggleFullscreen());
  }
  if (u.pathname === '/api/bridge/status') {
    return json(200, await readBridgeStatus());
  }
  if (u.pathname === '/api/bridge/bili/qr' && req.method === 'POST') {
    try { return json(200, await generateBiliQr()); } catch (e) { return json(500, { ok: false, error: String(e?.message || e) }); }
  }
  if (u.pathname === '/api/bridge/bili/poll') {
    const key = u.searchParams.get('key') || '';
    if (!key) return json(400, { ok: false, error: 'missing key' });
    try { return json(200, await pollBiliQr(key)); } catch (e) { return json(500, { ok: false, error: String(e?.message || e) }); }
  }
  if (u.pathname === '/api/bridge/qq/launch' && req.method === 'POST') {
    return json(200, launchNapCat());
  }
  if (u.pathname === '/api/bridge/douyin/login' && req.method === 'POST') {
    return json(200, await launchDouyinLogin());
  }
  if (u.pathname === '/api/bridge/tieba/cookie' && req.method === 'POST') {
    const body = await readJsonBody();
    const r = saveTiebaCookie(body.cookie);
    return json(r.ok ? 200 : 400, r);
  }
  if (u.pathname === '/api/pet/launch' && req.method === 'POST') {
    return json(200, launchPet());
  }
  if (u.pathname === '/api/pet/stop' && req.method === 'POST') {
    return json(200, stopPet());
  }
  return false;
}
