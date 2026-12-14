// 把小鱼看抖音的浏览器窗口从屏幕外搬回桌面前台（2026-12-11）
// 走 CDP：Browser.setWindowBounds / Page.bringToFront，跨会话可用，不依赖交互桌面。
// 用法：node src/browser-front.mjs     输出一行 JSON：{ok, why?, title?, port}
const CDP_PORT = Number(process.env.FISH_BROWSER_PORT || 47890);
const WANT = /douyin\.com/i;

async function getJSON(url, ms = 2500) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal });
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const waiters = new Map();
    let id = 0;
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('cdp timeout')); }, 6000);
    ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (!m.id || !waiters.has(m.id)) return;
      const w = waiters.get(m.id);
      waiters.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message || 'cdp error'));
      else w.resolve(m.result);
    });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('ws error')); });
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const i = ++id;
            waiters.set(i, { resolve: res, reject: rej });
            ws.send(JSON.stringify({ id: i, method, params }));
          });
        },
        close() { try { ws.close(); } catch {} },
      });
    });
  });
}

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = ((process.env.DSH_HOME || '.') + '/fish-soul/douyin-browser/edge');

async function tryStartEdge() {
  try {
    const { spawn } = await import('node:child_process');
    const child = spawn(EDGE, [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run', '--no-default-browser-check',
      '--window-size=1280,900', '--window-position=-20000,0',
      'https://www.douyin.com/',
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function tryStartBrowser() {
  // 先自己拉（session 1 里 GUI 能起来）；不行再试计划任务
  if (await tryStartEdge()) {
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const l = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`, 1500);
        if (Array.isArray(l) && l.length) return true;
      } catch {}
    }
  }
  try {
    const { execFileSync } = await import('node:child_process');
    execFileSync('schtasks.exe', ['/run', '/tn', 'FishDouyinBrowser'], { windowsHide: true, timeout: 8000, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function focusDouyinWindow() {
  // Win32 抢焦点只在交互会话里有效（从 session 0 调会白跑，退了就行）
  try {
    const { execFile } = await import('node:child_process');
    const out = await new Promise((res) => {
      execFile('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-File', ((process.env.DSH_HOME || '.') + '/fish-runtime/src/focus-douyin-window.ps1'), '-Match', '抖音',
      ], { windowsHide: true, timeout: 8000 }, (err, stdout) => res(String(stdout || '')));
    });
    return out.includes('"ok":true');
  } catch {
    return false;
  }
}

export async function bringFront() {
  const out = { ok: false, port: CDP_PORT };
  let list;
  let triedStart = false;
  try {
    list = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`, 2500);
  } catch (e) {
    // 浏览器没起来：自己拉一把（session 1 里 GUI 能起来），不行再试计划任务
    out.detail0 = String((e && e.message) || e);
    triedStart = await tryStartBrowser();
    if (triedStart) {
      for (let i = 0; i < 3 && !list; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try { list = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/list`, 2000); } catch {}
      }
    }
    if (!list) {
      out.why = triedStart
        ? '浏览器没起来（已尝试拉起，没等到）'
        : 'CDP 连不上，浏览器没起来，也没找到 FishDouyinBrowser 计划任务';
      return out;
    }
  }
  const pages = (Array.isArray(list) ? list : []).filter((p) => p && p.type === 'page' && p.webSocketDebuggerUrl);
  if (!pages.length) {
    out.why = '浏览器起来了但没有页面';
    return out;
  }
  const page = pages.find((p) => WANT.test(String(p.url || ''))) || pages[0];
  out.title = String(page.title || '');
  const c = await cdp(page.webSocketDebuggerUrl);
  try {
    const { windowId } = await c.send('Browser.getWindowForTarget', { targetId: page.id });
    await c.send('Browser.setWindowBounds', {
      windowId,
      bounds: { left: 120, top: 40, width: 1280, height: 900, windowState: 'normal' },
    });
    try { await c.send('Page.bringToFront'); } catch {}
    out.ok = true;
    out.url = String(page.url || '');
    out.focused = await focusDouyinWindow();
  } catch (e) {
    out.why = '窗口搬不动';
    out.detail = String((e && e.message) || e);
  } finally {
    c.close();
  }
  return out;
}

const isMain = process.argv[1] && /browser-front\.mjs$/i.test(process.argv[1]);
if (isMain) {
  bringFront()
    .then((r) => { process.stdout.write(JSON.stringify(r) + '\n'); process.exit(r.ok ? 0 : 2); })
    .catch((e) => {
      process.stdout.write(JSON.stringify({ ok: false, why: '脚本出错', detail: String((e && e.message) || e) }) + '\n');
      process.exit(3);
    });
}
