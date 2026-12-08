const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// deephelp.mjs —— 她手上那条"叫一个更长的脑子"的线（2026-11-29 主人选的方案 A：常驻助手）。
//
// 为什么不是把 DSH 塞进她的进程：那样她就离不开 DSH 了（DSH 崩＝她死）。这里走的是
// "起一次、答完就退"的 headless：她用得起、我没有一直占着她的命，她仍然是零依赖跑着的那个。
//
// 复用 ask_lead 那套已经调通的东西：Electron 以 node 身份跑 dsh cli、--json 取 final.text、
// 凭证从 .credentials.yaml 的 refs 里读（不打印、不落日志）、超时整棵进程树 kill。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const HOST_EXE = 'C:\\Users\\admin\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe';
const CLI_JS = 'C:\\Users\\admin\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js';
const PATCH_FILE = (__CYBER_HOME + '/free-work/headless-patch.yml');
const CRED_FILE = (__CYBER_HOME + '/.credentials.yaml');
const STATE = path.join(HOME, 'fish-runtime', 'state', 'deephelp.json');

export const LIMITS = { maxPerDay: 10, timeoutMs: 600_000, maxChars: 6000 };

const PREAMBLE = [
  '你是 lead（桌面那个会写代码的我），被小鱼从她自己的进程里叫起来，处理她托你的这一件事。',
  '你那边的优势是：能一次读很多文件、能跑测试、能改完再验；她那边一次只推得动十步。',
  '只做这一件，别顺手扩大；别提交、别推送、别删无关文件。',
  '受管文件（E:\\DSH\\home\\profiles\\desktop\\node_modules\\dsh-fish-soul 下面）的规矩：先建 E:\\DSH\\home\\dsh-patches\\work\\hold，改完 node --check，再 node E:\\DSH\\home\\dsh-patches\\snapshot.mjs dsh-fish-soul <正斜杠路径>，删 hold，跑 reapply.mjs --dry。',
  '做完只回一段中文，最多六百字，说清：做了没有、结果是什么、有没有卡住、她下一步该自己做什么。不要贴代码、不要贴整段日志。',
  '',
  '任务：',
].join('\n');

function credRef(name) {
  if (typeof process.env[name] === 'string' && process.env[name] !== '') return process.env[name];
  try {
    const raw = fs.readFileSync(CRED_FILE, 'utf8');
    const m = new RegExp('^\\s+' + name + ':\\s*(\\S+)\\s*$', 'm').exec(raw);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return { runs: [], calls: 0 }; }
}

function saveState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2), 'utf8');
  } catch {}
}

function dayKey(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function usedToday(now = Date.now()) {
  const s = loadState();
  return (s.runs || []).filter((x) => x.day === dayKey(now)).length;
}

function pickJsonText(body) {
  let last = '';
  let finalText = '';
  for (const line of String(body ?? '').split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(t); } catch { continue; }
    if (ev && ev.type === 'text' && typeof ev.text === 'string' && ev.text !== '') last = ev.text;
    if (ev && ev.type === 'final' && typeof ev.text === 'string' && ev.text !== '') finalText = ev.text;
  }
  return finalText || last;
}

function killTree(pid) {
  try { spawn('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' }); } catch {}
}

/** 叫她干一件事。返回 {ok,text,seconds,error}。 */
export function runDeepHelp({ task, now = Date.now(), timeoutMs = LIMITS.timeoutMs } = {}) {
  const t = String(task ?? '').trim();
  if (t.length < 6) return Promise.resolve({ ok: false, text: '', seconds: 0, error: '得说清要我做什么（至少一句）' });
  const used = usedToday(now);
  if (used >= LIMITS.maxPerDay) {
    return Promise.resolve({ ok: false, text: '', seconds: 0, error: `今天已经叫了我 ${used} 次，名额用完了，明天再说` });
  }
  const qwen = credRef('QWEN_TOKEN_PLAN_CN_API_KEY');
  if (qwen === '') return Promise.resolve({ ok: false, text: '', seconds: 0, error: '找不到模型凭证（QWEN_TOKEN_PLAN_CN_API_KEY）' });
  let patch = PATCH_FILE;
  try { if (!fs.existsSync(patch)) patch = ''; } catch { patch = ''; }
  const args = ['--expose-internals', CLI_JS, '--profile', 'headless'];
  if (patch) args.push('--patch', patch);
  args.push('--json', '--permission-mode', 'danger-full-access', PREAMBLE + t);

  const started = Date.now();
  const st = loadState();
  st.runs = (st.runs || []).concat([{ day: dayKey(now), at: now, task: t.slice(0, 80) }]).slice(-200);
  st.calls = (st.calls || 0) + 1;
  saveState(st);

  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    let child = null;
    const finish = (ok, text, error) => {
      if (done) return;
      done = true;
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      resolve({ ok, text: String(text || '').slice(0, LIMITS.maxChars), seconds, error });
    };
    try {
      child = spawn(HOST_EXE, args, {
        cwd: (__CYBER_HOME + '/free-work'),
        env: (() => {
          const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', QWEN_TOKEN_PLAN_CN_API_KEY: qwen };
          const oc = credRef('OPENCODE_API_KEY');
          if (oc) { env.OPENCODE_API_KEY = oc; env.OPENCODE_GO_API_KEY = oc; }
          return env;
        })(),
        windowsHide: true,
      });
    } catch (e) {
      finish(false, '', `起不来：${String(e?.message ?? e)}`);
      return;
    }
    const timer = setTimeout(() => {
      if (child && typeof child.pid === 'number') killTree(child.pid);
      finish(false, pickJsonText(out), `等了 ${Math.round(timeoutMs / 1000)} 秒还没完，我把它停了`);
    }, timeoutMs);
    child.stdout?.on('data', (b) => { out += b.toString('utf8'); if (out.length > 400_000) out = out.slice(-200_000); });
    child.stderr?.on('data', (b) => { err += b.toString('utf8').slice(0, 4000); });
    child.on('error', (e) => { clearTimeout(timer); finish(false, '', `起不来：${String(e?.message ?? e)}`); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const text = pickJsonText(out);
      if (text) finish(true, text, '');
      else finish(false, '', `没拿到答案（退出码 ${code}）：${err.slice(0, 200) || out.slice(-200)}`);
    });
  });
}

export function deepHelpStats(now = Date.now()) {
  const s = loadState();
  return { today: usedToday(now), total: s.calls || 0, maxPerDay: LIMITS.maxPerDay, last: (s.runs || []).slice(-1)[0] || null };
}
