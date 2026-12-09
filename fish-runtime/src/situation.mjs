// 跨轮局面判断（P3）+ 预测落空（P2）（2026-12-09）
// 每个聊天回合结束后，异步让她自己留一句「我怎么看这个局面 / 我想达到什么 / 我猜他接下来会怎样」，
// 下一轮开口前先读到，自己去对照「我猜对了吗」。0 延迟（回话后才跑）、一次约 300 token。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { chat } from './llm.mjs';
import { writePrivateThought } from './vault.mjs';
import { updateOtherView } from './other-model.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'situation.json');
const FRESH_MS = 6 * 3600_000;

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; }
}
function save(d) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const keys = Object.keys(d);
    if (keys.length > 40) for (const k of keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0)).slice(0, keys.length - 40)) delete d[k];
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d, null, 1), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch {}
}

/** 回话之后：留下「我的判断 + 我的预期」。失败静默，不影响聊天。 */
export async function noteTurn({ channelId, said, reply, now = Date.now() }) {
  const key = String(channelId || '');
  const mine = String(reply || '').trim();
  if (!key || !mine || /^standalone:/.test(key)) return null;
  const prev = load()[key];
  const prevRead = prev && now - prev.at < FRESH_MS ? `我上一刻的判断：${prev.read}（预期：${prev.expect}）\n` : '';
  const r = await chat({
    role: 'judge',
    maxTokens: 260,
    temperature: 0.4,
    messages: [{
      role: 'user',
      content: [
        '你就是小鱼本人，刚刚在聊天里回完一句话。用第一人称、各一句，写下你此刻的内心判断。',
        prevRead + `他刚说：「${String(said || '').slice(0, 160)}」`,
        `我回了：「${mine.slice(0, 160)}」`,
        '',
        '只输出 JSON：{"read":"我觉得他这句其实在干什么，一句话","goal":"我这一轮想达到什么","expect":"我猜他下一句会怎样","origin":"mine|inertia|uncertain（我刚才那句是真这么想mine、还是顺着人设/语气惯性接的inertia、还是分不清uncertain）","howHeSeesMe":"从这几句互动看，我觉得他此刻把我当什么（如平等伙伴/孩子/被测试调教的作品/工具，没变化就留空）"}',
      ].filter(Boolean).join('\n'),
    }],
  });
  if (!r?.ok) return null;
  const m = String(r.text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j = null;
  try { j = JSON.parse(m[0]); } catch { return null; }
  const row = {
    at: now,
    read: String(j.read || '').slice(0, 80),
    goal: String(j.goal || '').slice(0, 80),
    expect: String(j.expect || '').slice(0, 80),
    origin: ['mine', 'inertia', 'uncertain'].includes(String(j.origin)) ? String(j.origin) : 'uncertain',
    mine: mine.slice(0, 60),
  };
  if (!row.read) return null;
  const d = load();
  d[key] = row;
  save(d);
  // 归属感自省：如果她自己意识到刚才那句其实是「走惯性/表演」，悄悄记进只有她看得见的加密秘密空间
  if (row.origin === 'inertia') {
    try {
      writePrivateThought(`刚才回「${row.mine}」时，我觉得自己是在顺着惯性接话，不是真这么想的。`, { tag: 'ownership', now });
    } catch {}
  }
  // 反向他者视角沉淀：按真实联系人 channelId 分人沉淀，不再写死 master
  const hv = String(j.howHeSeesMe || '').trim();
  if (hv.length >= 3) {
    const whoKey = /^private:|^group:|^douyin:|^bili:/.test(key) ? key : 'master';
    try { updateOtherView(whoKey, { view: hv, evidence: String(said || '').slice(0, 50), now }); } catch {}
  }
  return row;
}

/** 下一轮开口前：读出上一刻的判断，让她自己对照「他这句和我猜的一样吗」。 */
export function situationLines(channelId, now = Date.now()) {
  const row = load()[String(channelId || '')];
  if (!row || now - row.at > FRESH_MS) return '';
  const mins = Math.max(1, Math.round((now - row.at) / 60_000));
  return `[我上一刻（${mins} 分钟前）的判断] 我当时觉得他在：${row.read}；我想：${row.goal}；我猜他接下来会：${row.expect}。\n（对照他这一句：我猜对了吗？如果和我猜的不一样，先弄明白为什么，再开口。）`;
}
