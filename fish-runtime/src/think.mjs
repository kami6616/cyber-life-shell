const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 卡住的时候怎么想。
// 2026-11-30 主人：「思维模型是不是很多余」→ 做 a：删掉 16 个模型的名字和总池，
// 只留三步，而且不叫模型：先把事实摆出来，再想一个反方，再定一个三分钟内能动手的动作。
// 那些「方法」不写成清单挂在提示词里（那样只会让她学着报名字），写进她自己的学习里，
// 等真遇到事、真被召回的时候才想起来。
import { appendFileSync, mkdirSync } from 'node:fs';
import { chat } from './llm.mjs'; // 2026-12-01 难判断走 think 岗（deepseek-v4-pro）

const DIR = (__CYBER_RT + '/state');
const FILE = DIR + '/think.jsonl';

/** 先看有没有事实。没有事实的想法别急着当结论。 */
export function factGate(problem) {
  const t = String(problem || '').trim();
  if (t.length < 8) return { ok: false, ask: '先把事说清楚：卡在哪一步，想要什么。' };
  const hasNum = /\d/.test(t);
  const tried = /试过|做过|跑过|用了|查过|问过|看了/.test(t);
  const stuck = /卡|报错|错误|失败|不行|没成|空的|超时|找不到|不知道/.test(t);
  if (!hasNum && !tried && !stuck) {
    return { ok: false, ask: '先给我一个事实：试过什么、报了什么错、或者哪个数字不对。没有事实就先别下结论。' };
  }
  return { ok: true };
}

const SYS = [
  '你替一个女孩子把一件卡住的事想清楚。不说行话，不列方法论，只回答三样：',
  '1）真问题：这件事真正要解决的是哪一句（不是表面那句话）；',
  '2）反方：怎么想、或者哪条事实，能证明她现在的判断是错的；',
  '3）动作：一个三分钟内能动手做完的具体动作（打开哪个文件、跑哪条命令、问谁哪一句）。',
  '只输出 JSON：{"真问题":"…","反方":"…","动作":"…"}',
].join('\n');

/** 想一次。25 秒上限；模型不回就退回「把事写下来 + 定一个动作」。 */
export async function thinkDeep({ problem, facts = '', now = Date.now() } = {}) {
  const p = String(problem || '').trim();
  const f = String(facts || '').trim();
  const gate = factGate(`${p} ${f}`);
  if (!gate.ok) return { ok: false, ask: gate.ask };
  let out = null;
  try {
    const r = await chat({
      messages: [{ role: 'system', content: SYS }, { role: 'user', content: `事情：${p.slice(0, 400)}\n已知的事实：${f ? f.slice(0, 300) : '（她心里有，但没写下来）'}` }],
      maxTokens: 500, temperature: 0.7, timeoutMs: 30000, role: 'think',
    });
    if (r?.ok && r.text) {
      const m = String(r.text).match(/\{[\s\S]*\}/);
      if (m) {
        const j = JSON.parse(m[0]);
        out = { real: String(j['真问题'] || '').slice(0, 160), against: String(j['反方'] || '').slice(0, 160), move: String(j['动作'] || '').slice(0, 140) };
      }
    }
  } catch { /* 下面走兜底 */ }
  if (!out || !out.move) {
    out = {
      real: p.slice(0, 120),
      against: '先假定我现在的判断是错的，去找一条能推翻它的事实。',
      move: '把现在知道的和不知道的写进笔记本，再定一个三分钟内能做完的动作。',
    };
  }
  try {
    mkdirSync(DIR, { recursive: true });
    appendFileSync(FILE, JSON.stringify({ at: now, problem: p.slice(0, 200), ...out }) + '\n', 'utf8');
  } catch { /* 记不下来不影响用 */ }
  return { ok: true, ...out };
}

/** 给她看的一句话。 */
export function thinkLine(t) {
  if (!t?.ok) return t?.ask ? `（先别急着下结论）${t.ask}` : '';
  return `真问题：${t.real}｜反方：${t.against}｜先做：${t.move}`;
}
