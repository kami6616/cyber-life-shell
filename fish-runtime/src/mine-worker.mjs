// 自造工具沙箱 Worker（2026-12-06）：
// 在独立 worker_threads 中执行 src/mine/<name>.mjs，支持主线程超时强杀（worker.terminate()），
// 防止死循环、同步 CPU 卡死或未捕获异常拖垮小鱼主进程。
import { parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';
import path from 'node:path';

const { file, mtimeMs, args, mineDir } = workerData || {};
const req = createRequire(path.join(mineDir || process.cwd(), '_ctx.cjs'));

const ctx = {
  db: null,
  now: Date.now(),
  mineDir,
  log: (o) => {
    try { parentPort?.postMessage({ type: 'log', payload: o }); } catch {}
  },
  require: req,
  import: (spec) => import(spec),
  resolve: (spec) => req.resolve(spec),
};

(async () => {
  try {
    const url = `file:///${String(file).replace(/\\/g, '/')}?v=${Math.round(Number(mtimeMs) || Date.now())}`;
    const mod = await import(url);
    if (typeof mod.run !== 'function') {
      parentPort?.postMessage({ type: 'err', message: '缺 run(args, ctx) 函数' });
      return;
    }
    const res = await Promise.resolve(mod.run(args ?? {}, ctx));
    let out = '';
    if (typeof res === 'string') out = res;
    else if (res && typeof res === 'object' && typeof res.text === 'string') out = res.text;
    else out = JSON.stringify(res ?? null);
    parentPort?.postMessage({ type: 'ok', text: out });
  } catch (e) {
    parentPort?.postMessage({
      type: 'err',
      code: e?.code || '',
      message: String(e?.message ?? e).slice(0, 300),
    });
  }
})();
