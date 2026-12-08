// 她跟「分层大脑」说话的那一头。
// 2026-12-06：默认走进程内直调（inproc.mjs，零延迟、免除 9 个空转守护进程）；
// 如显式设置 BRAIN_IPC=1 则兼容旧 TCP 总线模式。
import net from 'node:net';
import { askInproc } from './inproc.mjs';

const USE_IPC = String(process.env.BRAIN_IPC || '') === '1';
const PORT = Number(process.env.BRAIN_PORT || 7897);
let sock = null;
let ready = false;
let buf = '';
const waiters = new Map();
let seq = 0;
let backoff = 400;

function ensure() {
  if (sock) return sock;
  sock = net.connect(PORT, '127.0.0.1');
  sock.setEncoding('utf8');
  sock.on('connect', () => {
    ready = true;
    backoff = 400;
    sock.write(JSON.stringify({ kind: 'hello', from: 'runtime' }) + '\n');
  });
  sock.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m.kind === 'reply' && waiters.has(m.id)) {
        const w = waiters.get(m.id);
        waiters.delete(m.id);
        clearTimeout(w.timer);
        w.resolve(m.payload);
      }
    }
  });
  const down = () => {
    ready = false;
    sock = null;
    for (const [id, w] of waiters) {
      clearTimeout(w.timer);
      w.resolve({ ok: false, error: 'bus down' });
      waiters.delete(id);
    }
    backoff = Math.min(10000, Math.round(backoff * 1.7));
    setTimeout(() => {
      try {
        ensure();
      } catch {}
    }, backoff).unref?.();
  };
  sock.on('close', down);
  sock.on('error', () => {});
  return sock;
}

export function brainReady() {
  if (!USE_IPC) return true;
  try {
    return !!ensure() && ready;
  } catch {
    return false;
  }
}

/** 等总线连上（最多 ms 毫秒），连不上就当没有 */
function waitReady(ms = 400) {
  return new Promise((resolve) => {
    try {
      ensure();
    } catch {
      resolve(false);
      return;
    }
    if (ready) return resolve(true);
    const t0 = Date.now();
    const tick = () => {
      if (ready) return resolve(true);
      if (Date.now() - t0 >= ms) return resolve(false);
      setTimeout(tick, 50).unref?.();
    };
    tick();
  });
}

/** 问一个区域，超时就当没有（默认走进程内直调） */
export async function ask(to, kind, payload, timeoutMs = 3500) {
  if (!USE_IPC) {
    return askInproc(to, kind, payload, timeoutMs);
  }
  let okConn = await waitReady(400);
  // 2026-12-02（问题 #68）：总线多半是随着她一起被拉起来的，第一句常常问早半秒。
  // 再等 1.2 秒问一次，省得她把「还没连上」记成自己的毛病。
  if (!okConn) okConn = await waitReady(1200);
  if (!okConn) return { ok: false, error: 'bus 还没连上（它刚跟着我起来，等一会儿再问）' };
  return new Promise((resolve) => {
    let s;
    try {
      s = ensure();
    } catch {
      resolve({ ok: false, error: 'bus 连不上' });
      return;
    }
    const id = `q${++seq}`;
    const timer = setTimeout(() => {
      if (waiters.has(id)) {
        waiters.delete(id);
        resolve({ ok: false, error: `超时（${to}）` });
      }
    }, Math.max(300, timeoutMs));
    waiters.set(id, { resolve, timer });
    try {
      s.write(JSON.stringify({ kind: 'ask', id, to, payload }) + '\n');
    } catch {
      clearTimeout(timer);
      waiters.delete(id);
      resolve({ ok: false, error: '写不出去' });
    }
  });
}

/**
 * 「这句到底指什么」——前额叶。
 * 拿不到判断时返回 null，调用方原样往下走（宁可偶尔串台，也不能因为她脑子没连上就不说话）。
 */
export async function resolveReference({ text, prev = [], timeoutMs = 3500 } = {}) {
  const r = await ask('pfc', 'resolve', { text, prev }, timeoutMs);
  if (!r || r.ok === false) return null;
  return r;
}
