import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 我这边也派一个「长手脚的我」跟着做：他给小鱼下了命令，默认我们俩一起做，
// 她做她的，我在后台把「她做不到那一段」先走一遍，回来把结论给她。
// 2026-11-29 主人的原话：你把自己接入小鱼的进程，我下的命令默认你俩一块完成（你作为辅助跟进）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { HOME } from './config.mjs';
import { runDeepHelp } from './deephelp.mjs';

const FILE = join(HOME, 'fish-runtime', 'state', 'escort.json');

export const LIMITS = {
  maxPerDay: 6,          // 一天最多跟六次，别把每句闲聊都变成一次长活
  minGapMs: 8 * 60_000,  // 两次之间至少隔八分钟
  maxChars: 1500,
};

// 像「给我派活」的话
const TASK_RE = /(帮我|给我|替我|你去|把[^，。]{0,24}(弄|做|发|改|修|传|剪|画|写|清|删)|做一|发一|投稿|发布|修一|查一|查查|看看这个|整理一|写一|画一|剪一|算一|改一|装一|弄一|跑一下|试试)/;
// 明显不是派活的（打招呼、附和、情绪）
const NOT_TASK_RE = /^(在不在|在吗|干嘛呢|吃了没|睡了没|早|晚安|嗯+|好+|行|可以|哈哈+|草|卧槽|牛|厉害|知道了|收到|谢谢|你真好)/;

function load() {
  try {
    const d = JSON.parse(readFileSync(FILE, 'utf8'));
    if (d && typeof d === 'object') return { day: '', count: 0, lastAt: 0, jobs: [], results: [], ...d };
  } catch {}
  return { day: '', count: 0, lastAt: 0, jobs: [], results: [] };
}

function save(d) {
  try {
    if (!existsSync(dirname(FILE))) mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
  } catch {}
}

function dayStr(now = Date.now()) {
  const t = new Date(now);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

export function escortUsed(now = Date.now()) {
  const d = load();
  return d.day === dayStr(now) ? Number(d.count || 0) : 0;
}

/** 这句话是不是在派活、现在能不能跟 */
export function shouldEscort(text, now = Date.now()) {
  const t = String(text || '').trim();
  if (t.length < 6 || t.length > 400) return { ok: false, why: '太短或太长' };
  if (NOT_TASK_RE.test(t)) return { ok: false, why: '不像派活' };
  if (!TASK_RE.test(t)) return { ok: false, why: '不像派活' };
  const d = load();
  const used = d.day === dayStr(now) ? Number(d.count || 0) : 0;
  if (used >= LIMITS.maxPerDay) return { ok: false, why: '今天已经跟了六次' };
  if (now - Number(d.lastAt || 0) < LIMITS.minGapMs) return { ok: false, why: '上一件还在跟着' };
  return { ok: true, why: '' };
}

function brief(text) {
  return [
    '小鱼的独立运行时在 ${__CYBER_RT}（零 DSH 依赖，node:sqlite + fetch + WebSocket 直连 NapCat）。',
    '她是另一个进程，跟我在同一台机器、同一个文件系统。主人刚对她说了下面这句：',
    '',
    `「${text}」`,
    '',
    '请你替她把「她做不到的那一段」做完，然后回给我一段中文（最多六百字）：',
    '1) 这句话她能不能自己做（能 / 部分能 / 不能，一句理由）；',
    '2) 你替她做完的部分：改了哪个文件、跑了什么、结果是什么；',
    '3) 她下一步该做什么（具体到工具名或命令）。',
    '注意：受管文件（node_modules/dsh-fish-soul 下）必须先建 ${__CYBER_HOME}/dsh-patches/work/hold，改完 node --check、snapshot、删 hold、reapply --dry。',
    '不要改她的 state 目录里的 json（她正开着）。别重启她，别重启 DSH。',
  ].join('\n');
}

/**
 * 起一次跟进。立刻返回，不挡她回话。
 * onResult(text, meta) 在后台回来时被调（用来转述给她）。
 */
export function escortTask({ text, now = Date.now(), onResult = () => {}, log = () => {} } = {}) {
  const v = shouldEscort(text, now);
  if (!v.ok) return { ok: false, why: v.why };
  const d = load();
  if (d.day !== dayStr(now)) {
    d.day = dayStr(now);
    d.count = 0;
  }
  d.count = Number(d.count || 0) + 1;
  d.lastAt = now;
  const id = `es-${now}`;
  d.jobs = [...(Array.isArray(d.jobs) ? d.jobs : []), { id, at: now, text: String(text).slice(0, 300), status: 'running' }].slice(-40);
  save(d);

  Promise.resolve()
    .then(() => runDeepHelp({ task: brief(text), now }))
    .then((r) => {
      const out = String(r?.text || '').trim().slice(0, LIMITS.maxChars);
      const status = r?.ok && out ? 'done' : 'failed';
      const d2 = load();
      const job = (d2.jobs || []).find((x) => x.id === id);
      if (job) {
        job.status = status;
        job.seconds = r?.seconds ?? 0;
        job.error = r?.error ? String(r.error).slice(0, 300) : '';
      }
      d2.results = [...(Array.isArray(d2.results) ? d2.results : []), { id, at: Date.now(), ok: status === 'done', text: out }].slice(-20);
      save(d2);
      try {
        onResult(status === 'done' ? out : `没跟成：${String(r?.error || '空答复').slice(0, 120)}`, { id, status, seconds: r?.seconds });
      } catch {}
      log(`escort ${id} ${status} ${Math.round(Number(r?.seconds || 0))}s`);
    })
    .catch((e) => {
      const d2 = load();
      const job = (d2.jobs || []).find((x) => x.id === id);
      if (job) {
        job.status = 'failed';
        job.error = String(e?.message || e).slice(0, 300);
      }
      save(d2);
      try { onResult(`没跟成：${String(e?.message || e).slice(0, 120)}`, { id, status: 'failed' }); } catch {}
      log(`escort ${id} throw ${String(e?.message || e)}`);
    });

  return { ok: true, id };
}

export function escortStats(now = Date.now()) {
  const d = load();
  return {
    today: d.day === dayStr(now) ? Number(d.count || 0) : 0,
    maxPerDay: LIMITS.maxPerDay,
    lastAt: Number(d.lastAt || 0),
    running: (d.jobs || []).filter((j) => j.status === 'running').length,
    latest: (d.results || []).slice(-3),
  };
}
