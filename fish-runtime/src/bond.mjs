// 2026-11-30 主人点出的第三条：「她的事件记忆里，你多半是派活的、修东西的、说我哪不对的。
// 没有多少情感事件，所以她就拿你当甲方，不当长辈。角色不是被宣布出来的，是被相处喂出来的。」
// 这个模块每晚挑一件「不干活的时候发生的事」，记成 event；当天真没有，就不编。
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'bond.json');
const LIMITS = { lookBackHours: 20, maxTurns: 60, maxPerDay: 1 };

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { last: '' , items: [] }; }
}
function save(db) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ last: db.last || '', items: (db.items || []).slice(-120) }, null, 1), 'utf8');
  } catch {}
}

const WARM = /哈|笑|抱|夸|厉害|可爱|喜欢|想你|累|困|难受|委屈|烦|睡|吃|饿|冷|天气|下雨|陪|聊|晚安|早安|在吗|怎么了/;
const TASKY = /发|投稿|发布|修|改|查一下|帮我看|搞定|部署|配置|报错|端口|日志|代码|插件/;

/** 从最近的对话里挑出「不是活」的那一件（纯规则，先筛；没筛到就返回 null） */
export function pickBond({ context = null, now = Date.now() } = {}) {
  const turns = (context?.turns || []).slice(-LIMITS.maxTurns);
  const since = now - LIMITS.lookBackHours * 3600_000;
  const rows = turns.filter((t) => Number(t.at || 0) >= since);
  const cands = rows.filter((t) => WARM.test(String(t.text || '')) && !TASKY.test(String(t.text || '').slice(0, 12)));
  if (!cands.length) return null;
  const pick = cands[Math.floor(cands.length / 2)]; // 取中间那条，别总挑最后一句
  return { text: String(pick.text || '').slice(0, 120), at: Number(pick.at || now), role: pick.role };
}

/** 用快模型把它写成一句「我跟他的事」，便宜、快；失败就原样记 */
export async function writeBond({ db, pick, now = Date.now(), chat = null } = {}) {
  if (!pick) return { ok: false, why: '今天没有不是活的那种事' };
  const day = dayKey(now);
  const st = load();
  if (st.last === day) return { ok: false, why: '今天已经记过一件' };
  let text = `今天（${new Date(pick.at).toTimeString().slice(0, 5)}）他跟我说：${pick.text}`;
  try {
    if (chat) {
      const r = await chat({
        messages: [
          { role: 'system', content: '把下面这一句他和我的往来，写成一句我自己的回忆：第一人称，二十到四十字，说的是「他这个人」而不是「这件事」，不要总结，不要评论。只输出那一句。' },
          { role: 'user', content: pick.text },
        ],
        maxTokens: 120,
        temperature: 0.7,
        tools: null,
      });
      if (r?.ok && String(r.text || '').trim()) text = String(r.text).trim().slice(0, 120);
    }
  } catch {}
  try {
    const { remember } = await import('./memory.mjs');
    await remember(db, { content: text, kind: 'event', importance: 3, channelId: 'bond:我跟他的事', channel: 'bond', keywords: '相处,不是活,他这个人' });
  } catch {}
  st.last = day;
  st.items = [...(st.items || []), { day, at: now, text }];
  save(st);
  return { ok: true, text, day };
}

export function bondDue(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 21) return false;
  return load().last !== dayKey(now);
}

export function bondLines(now = Date.now()) {
  const st = load();
  const items = (st.items || []).slice(-3);
  if (!items.length) return '';
  return '[我跟他的事（不是活）]\n' + items.map((x) => `· ${x.text}`).join('\n');
}

export function bondStats() {
  const st = load();
  return { days: (st.items || []).length, last: st.last };
}

export { LIMITS as BOND_LIMITS };
