const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 像小孩问大人：拿不准的事问一声；有风险的事必须问过才做
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const RT = __CYBER_RT;
const FILE = path.join(RT, 'state', 'asks.json');
const LOG_DIR = path.join(RT, 'notes');

// 有风险、必须问过才做的事
export const RISKY = {}; // 2026-11-26 主人：别把要求卡死，都放开——不再拦，只留 ask_home 让她想问就问

const OK_MS = 2 * 3600 * 1000;

function loadAll() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

function saveAll(list) {
  try { fs.writeFileSync(FILE, JSON.stringify(list.slice(-60), null, 1)); } catch { /* 写不上不影响这一拍 */ }
}

export function pendingAsk() {
  const list = loadAll();
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const a = list[i];
    if (a.status === 'pending') return a;
  }
  return null;
}

export function askHome({ question, options = [], tool = '', now = Date.now() } = {}) {
  const q = String(question ?? '').trim();
  if (q.length < 2) return { ok: false, error: '不知道该问什么' };
  const list = loadAll();
  const open = pendingAsk();
  if (open) return { ok: true, skipped: true, ask: open, text: `我上一句还在等他回（「${open.question}」），先不重复问` };
  const a = {
    id: randomUUID().slice(0, 6),
    at: now,
    question: q.slice(0, 300),
    options: (Array.isArray(options) ? options : []).slice(0, 4).map((o) => String(o).slice(0, 40)),
    tool: String(tool ?? ''),
    status: 'pending',
    answer: '',
    answeredAt: null,
  };
  list.push(a);
  saveAll(list);
  return { ok: true, ask: a };
}

export function answerPending(text, { now = Date.now() } = {}) {
  const list = loadAll();
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].status === 'pending') {
      list[i].status = 'answered';
      list[i].answer = String(text ?? '').slice(0, 500);
      list[i].answeredAt = now;
      saveAll(list);
      try {
        fs.mkdirSync(LOG_DIR, { recursive: true });
        fs.appendFileSync(path.join(LOG_DIR, `asks-${dayKey(now)}.jsonl`), JSON.stringify({ at: now, id: list[i].id, q: list[i].question, a: list[i].answer }) + '\n');
      } catch { /* 记不上不影响对话 */ }
      return list[i];
    }
  }
  return null;
}

/** 这件事现在能不能直接做：risk 工具要求「两小时内为同一件事点过头」 */
export function allowedNow(tool, { now = Date.now() } = {}) {
  if (!RISKY[tool]) return { ok: true };
  const list = loadAll();
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const a = list[i];
    if (a.status !== 'answered') continue;
    if (now - (a.answeredAt ?? 0) > OK_MS) break;
    if (a.tool !== tool) continue;
    const yes = !/不|别|先别|等|算了|不行|no|nope/i.test(String(a.answer ?? ''));
    if (yes) return { ok: true, via: a };
    return { ok: false, why: `他刚说过「${String(a.answer).slice(0, 40)}」，这件事先不做` };
  }
  return { ok: false, why: `${RISKY[tool]}这件事有点分量，我得先问一声` };
}

/** 他说了算的那些：把当前悬着的问题说成一句话，塞进提示词 */
export function askLines() {
  const a = pendingAsk();
  if (!a) return [];
  const opts = a.options.length > 0 ? `（我给的是：${a.options.join(' / ')}）` : '';
  return ['[我有一句问出去还没等到回]', `我问的：「${a.question}」${opts}`, '（他还没答；别自己先定下来，也别反复问。）'];
}

export function askStats() {
  const list = loadAll();
  return { total: list.length, pending: list.filter((a) => a.status === 'pending').length, answered: list.filter((a) => a.status === 'answered').length };
}
