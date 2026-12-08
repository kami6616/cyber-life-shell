// 进程内脑区直调（2026-12-06）：
// 原 7 脑区代码合计仅 316 行，却常驻 9 个独立进程（supervise-brain + bus + 7 region）。
// 收敛为按需惰性加载、进程内零延迟调用，完全保持原 handle(msg) 语义。

const REGION_MAP = {
  pfc: './regions/prefrontal.mjs',
  prefrontal: './regions/prefrontal.mjs',
  acc: './regions/acc.mjs',
  amygdala: './regions/amygdala.mjs',
  hippocampus: './regions/hippocampus.mjs',
  occipital: './regions/occipital.mjs',
  temporal: './regions/temporal.mjs',
  hypothalamus: './regions/hypothalamus.mjs',
};

const __cache = new Map();

async function loadRegion(name) {
  const key = String(name || '').trim().toLowerCase();
  const rel = REGION_MAP[key];
  if (!rel) return null;
  if (__cache.has(rel)) return __cache.get(rel);
  const mod = await import(rel);
  __cache.set(rel, mod);
  return mod;
}

export function listRegions() {
  return ['prefrontal', 'acc', 'amygdala', 'hippocampus', 'occipital', 'temporal', 'hypothalamus'];
}

export async function askInproc(to, kind, payload = {}, timeoutMs = 3500) {
  const mod = await loadRegion(to);
  if (!mod || typeof mod.handle !== 'function') {
    return { ok: false, error: `未知脑区：${to}` };
  }
  const msg = {
    from: 'runtime',
    to,
    kind: kind || payload?.kind || 'state',
    payload: { ...(payload || {}), kind: payload?.kind || kind || 'state' },
  };
  let timer = null;
  try {
    const p = Promise.resolve(mod.handle(msg, { inproc: true }));
    const t = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, error: `超时（${to}）` }), Math.max(300, timeoutMs));
      timer.unref?.();
    });
    const res = await Promise.race([p, t]);
    return res ?? { ok: false, error: `空响应（${to}）` };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 160) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
