// 轻量级统一后台调度协调器（SchedulerCore 精简原生版）
// 只管周期维护任务的注册、防重入、异常隔离与健康观测，绝不干涉小鱼的自主拍子决策。

const TASKS = new Map();

export function registerPeriodicTask({ id, name = id, intervalMs, run, immediate = false }) {
  if (!id || typeof run !== 'function' || !(intervalMs > 0)) {
    throw new Error('registerPeriodicTask: invalid args');
  }
  if (TASKS.has(id)) unregisterTask(id);

  const meta = {
    id: String(id),
    name: String(name),
    intervalMs: Number(intervalMs),
    running: false,
    runs: 0,
    errors: 0,
    lastRunAt: 0,
    lastDurationMs: 0,
    lastError: '',
    nextRunAt: Date.now() + Number(intervalMs),
    timer: null,
  };

  const tick = async () => {
    if (meta.running) return; // 防重入撞车
    meta.running = true;
    const t0 = Date.now();
    try {
      await run();
      meta.runs += 1;
      meta.lastError = '';
    } catch (e) {
      meta.errors += 1;
      meta.lastError = String(e?.message || e).slice(0, 160);
    } finally {
      meta.running = false;
      meta.lastRunAt = Date.now();
      meta.lastDurationMs = meta.lastRunAt - t0;
      meta.nextRunAt = meta.lastRunAt + meta.intervalMs;
    }
  };

  meta.timer = setInterval(tick, meta.intervalMs);
  if (typeof meta.timer.unref === 'function') meta.timer.unref();
  TASKS.set(id, meta);
  if (immediate) void tick();
  return meta;
}

export function unregisterTask(id) {
  const m = TASKS.get(id);
  if (!m) return false;
  if (m.timer) clearInterval(m.timer);
  TASKS.delete(id);
  return true;
}

export function schedulerSnapshot() {
  return [...TASKS.values()].map((m) => ({
    id: m.id,
    name: m.name,
    intervalMs: m.intervalMs,
    running: m.running,
    runs: m.runs,
    errors: m.errors,
    lastRunAt: m.lastRunAt,
    lastDurationMs: m.lastDurationMs,
    lastError: m.lastError,
    nextRunAt: m.nextRunAt,
  }));
}
