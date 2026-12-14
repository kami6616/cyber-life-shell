/**
 * 后台活（jobs）——把她「正在做的重活」从拍循环里拿出来。
 *
 * 为什么：原来一拍只做一件事，而且**必须等它做完**才能定下一拍。听一条 60 秒视频要
 * 4~10 秒还好，可「听一整条长视频」「写一篇 900 字」「连着看四个视频」这种一占就是
 * 十几分钟——这期间拍循环停着，她既不会看消息之后的主动动作，也不会推进别的事。
 *
 * 人不是这样的：一个人可以一边在电脑后台跑着任务，一边陪人聊天或做别的事。所以这里做**她的电脑后台任务**：
 * - 拍循环或聊天只管「挂起任务」，挂完立刻能定下一拍、去做下一件事；
 * - 任务跑完了写事件、记账、把结果摆在她的桌面上，下一次醒来时她已经知道结果。
 *
 * 规矩：
 * - 同时最多 3 个电脑后台任务（再多模型调用会互相抢资源）；
 * - 每个任务都有超时（默认 12 分钟），超时算失败并记下来；
 * - 任务结果落 `state/jobs.json`（进行中 + 最近完成），进程重启后能看出「上次有任务没跑完」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { HOME as __HOME } from './config.mjs';

const HOME = __HOME;
const JOBS_FILE = path.join(HOME, 'fish-runtime', 'state', 'jobs.json');
const MAX_CONCURRENT = 3;
const DEFAULT_TIMEOUT_MS = 12 * 60_000;

const running = new Map(); // id -> {id, kind, title, startedAt, timer}
// 2026-12-05 体检 bug 30：完成账本原来每次「读文件-追加-写回」，两个活同时收尾就互相覆盖。
// 现在内存里只增不改，落盘用唯一 tmp 名。
let doneLog = null;
function ensureDone() {
  if (doneLog) return doneLog;
  try { doneLog = (loadFile().done ?? []).slice(-60); } catch { doneLog = []; }
  return doneLog;
}

function loadFile() {
  try { return JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8')); } catch { return { running: [], done: [] }; }
}

function saveFile(obj) {
  try {
    fs.mkdirSync(path.dirname(JOBS_FILE), { recursive: true });
    const tmp = JOBS_FILE + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8);
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, JOBS_FILE);
  } catch { /* 记不下来不影响干活 */ }
}

function persist() {
  const now = Date.now();
  const live = [...running.values()].map((j) => ({ id: j.id, kind: j.kind, title: j.title, startedAt: j.startedAt }));
  const done = ensureDone().filter((d) => now - Number(d.at ?? 0) < 3 * 24 * 3600_000).slice(-60);
  saveFile({ running: live, done });
}

export function runningJobs() {
  return [...running.values()].map((j) => ({ id: j.id, kind: j.kind, title: j.title, startedAt: j.startedAt, minutes: Math.round((Date.now() - j.startedAt) / 60000) }));
}

export function recentDone(limit = 6) {
  return (loadFile().done ?? []).slice(-limit).reverse();
}

export function jobLines() {
  const live = runningJobs();
  const out = [];
  for (const j of live) out.push(`[电脑后台正在跑] ${j.kind}：${j.title}（已跑 ${j.minutes} 分钟）`);
  const done = recentDone(3).filter((d) => d.ok);
  if (done.length > 0 && live.length === 0) {
    // 2026-12-02：后台任务的结果不再由代码替她甩给主人，先摆在她自己的桌面上给她看；
    // 要不要发给主人、怎么说是她自己的事。
    out.push('[电脑后台刚跑完（结果已摆在桌面上，由我自己决定要不要发出去）]');
    for (const d of done) {
      out.push(`- ${d.kind}：${String(d.title).slice(0, 40)}${d.note ? '——' + String(d.note).slice(0, 60) : ''}`);
      const r = String(d.result || '').trim();
      if (r) for (const line of r.split(/\r?\n/).slice(0, 8)) {
        const s = line.trim();
        if (s) out.push('  ' + s.slice(0, 160));
      }
    }
  }
  return out;
}

/** 把一口锅的完整结果挂到它自己的完成记录上（只给她看，不自动外发）。 */
export function setJobResult(id, text) {
  const s = String(text ?? '').trim().slice(0, 3000);
  if (!id || !s) return false;
  try {
    const db = loadFile();
    const item = (db.done ?? []).find((d) => d.id === id);
    if (!item) return false;
    item.result = s;
    // 别把此刻还在炖的锅从文件里冲掉
    db.running = [...running.values()].map((j) => ({ id: j.id, kind: j.kind, title: j.title, startedAt: j.startedAt }));
    saveFile(db);
    return true;
  } catch { return false; }
}

/**
 * 起一口锅。
 * @param {object} o
 * @param {string} o.kind   hear / watch / make / study / 别的
 * @param {string} o.title  给她看的一句话：我在干什么
 * @param {(ctx:{signal:AbortSignal}) => Promise<any>} o.run  真干活的函数
 * @param {(result:any)=>void} [o.onDone]  干完了顺手做点事（记账、写记忆）
 * @param {number} [o.timeoutMs]
 * @param {(line:string)=>void} [o.log]
 */
export function startJob({ kind, title, run, onDone = null, timeoutMs = DEFAULT_TIMEOUT_MS, log = () => {} }) {
  if (running.size >= MAX_CONCURRENT) return { ok: false, why: `电脑后台已经同时跑着 ${MAX_CONCURRENT} 个任务（${[...running.values()].map((j) => j.kind).join('、')}），这件稍等再挂` };
  const id = `${kind}-${Date.now().toString(36)}`;
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch { /* 已经结束 */ } }, timeoutMs);
  running.set(id, { id, kind, title, startedAt: Date.now(), timer, ac });
  log(`[起活 ${id}] ${kind}：${title}`);
  persist();
  void (async () => {
    let result = null;
    let ok = false;
    let err = '';
    const t0 = Date.now();
    try {
      result = await run({ signal: ac.signal });
      ok = result?.ok !== false;
      if (!ok) err = String(result?.why ?? result?.error ?? '没成');
    } catch (e) {
      err = ac.signal?.aborted ? '超时了，我先收手' : String(e?.message ?? e).slice(0, 120);
    } finally {
      clearTimeout(timer);
      running.delete(id);
      const item = {
        id, kind, title, ok, note: String(result?.summary ?? result?.note ?? err ?? '').slice(0, 200),
        minutes: Math.round((Date.now() - t0) / 60000), at: Date.now(), result: '',
      };
      // 2026-12-05 体检 bug 30：先等 onDone 把「这活真成了」记进状态，再写完成账本；
      // 否则下一拍核对时看到的还是「没落地」。账本也改成只往内存里追加。
      try { await onDone?.(result, item); } catch { /* 收尾出错不改变活的结果 */ }
      try {
        const log2 = ensureDone();
        log2.push(item);
        if (log2.length > 80) log2.splice(0, log2.length - 80);
      } catch {}
      const done = ensureDone().slice(-60);
      saveFile({ running: [...running.values()].map((j) => ({ id: j.id, kind: j.kind, title: j.title, startedAt: j.startedAt })), done });
      log(`[收活 ${id}] ${kind}：${ok ? '成了' : '没成，' + err}`);
    }
  })();
  return { ok: true, id };
}

/** 等所有活干完（只给测试和 --once 用；常驻循环不要等，不然又变回串行） */
export async function drainJobs(maxWaitMs = 120_000) {
  const t0 = Date.now();
  while (running.size > 0 && Date.now() - t0 < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 300));
  }
  return { left: running.size };
}
