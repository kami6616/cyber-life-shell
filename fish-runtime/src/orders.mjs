// 他交代过的事：一句话 + 什么时候该想起来（2026-12-01）
// 为什么单独一份：demands 记的是「这一件活」，做完就销；orders 记的是「往后每次都得这样」。
// 用法：他说「以后生图要先传参考图」→ 存成一条挂在 draw 上的规矩；
// 等她真动手调 draw 的时候，规矩跟着工具结果一起回来，而不是只在聊天开头飘一句。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'orders.json');
const LIMITS = { keep: 60, shown: 4 };

// 一句话挂到哪个域上；域再连到工具
const DOMAINS = [
  { key: '画图', re: /(画|生图|出图|参考图|图生|封面|配图|海报)/, tools: ['draw'] },
  { key: '视频', re: /(视频|投稿|上传|剪辑|字幕|封面|切片)/, tools: ['bili_upload', 'douyin_video', 'watch_video', 'hear_video', 'storyboard'] },
  { key: '评论', re: /(评论|回评|楼里|弹幕|接评)/, tools: ['douyin_comments', 'douyin_reply', 'bili_reply'] },
  { key: '私信', re: /(私信|发消息|找人|问一声|回一句)/, tools: ['dm_someone', 'phone', 'check'] },
  { key: '说话', re: /(说话|语气|语调|口吻|啰嗦|别解释|别绕|字数|称呼)/, tools: [] },
  { key: '钱', re: /(钱|花|买|额度|零花|省点)/, tools: [] },
  { key: '作息', re: /(睡|作息|起床|熬夜|几点)/, tools: [] },
  { key: '记忆', re: /(记住|记着|别忘了|提醒我|存下来)/, tools: ['remember'] },
];

const STANDING_RE = /(以后|往后|每次|每回|一律|统一|必须|一定要|别再|不要再|不许|记住|记着|下次|以后都|全都)/;
const DEMAND_RE = /(以后|下次|别再|别又|不要再|不许|别总|不能老|你就|你把|帮我|改(一)?下|改成|得改|要改)/;

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (j && Array.isArray(j.items)) return j;
  } catch {}
  return { items: [], seq: 0 };
}
function save(db) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 1), 'utf8');
    fs.renameSync(FILE + '.tmp', FILE);
  } catch {}
}

function domainsOf(text) {
  const t = String(text || '');
  return DOMAINS.filter((d) => d.re.test(t)).map((d) => d.key);
}

/** 看起来是「往后都得这样」的一句话（不是这一件活） */
export function looksStanding(text) {
  const t = String(text || '').trim();
  if (t.length < 4 || t.length > 160) return false;
  if (!STANDING_RE.test(t) && !DEMAND_RE.test(t)) return false;
  // 「以后再说」「下次吧」这类不算交代
  if (/^(以后再说|下次吧|改天吧|再说吧)$/.test(t)) return false;
  return true;
}

export function addOrder({ text, channelId = '', now = Date.now(), domains } = {}) {
  const clean = String(text || '').replace(/^（[^）]{0,60}）\s*/, '').replace(/^(他|ta)?\s*(说|说声|让我|叫我)[:：]?\s*/, '').trim();
  if (clean.length < 4) return { ok: false, why: '太短' };
  const doms = Array.isArray(domains) && domains.length ? domains : domainsOf(clean);
  if (!doms.length) return { ok: false, why: '没认出挂在哪儿' };
  const db = load();
  const key = clean.replace(/[\s。，,！!？?、]/g, '').slice(0, 20);
  const dup = db.items.find((x) => x.status === 'open' && String(x.key) === key);
  if (dup) {
    dup.hits = Number(dup.hits || 1) + 1;
    dup.updatedAt = now;
    save(db);
    return { ok: true, id: dup.id, repeat: true };
  }
  db.seq = Number(db.seq || 0) + 1;
  const it = {
    id: db.seq,
    key,
    text: clean.slice(0, 200),
    domains: doms,
    channelId,
    status: 'open',
    hits: 1,
    createdAt: now,
    updatedAt: now,
    usedAt: 0,
  };
  db.items = [...db.items, it].slice(-LIMITS.keep);
  save(db);
  return { ok: true, id: it.id, repeat: false, domains: doms };
}

export function openOrders() {
  return load().items.filter((x) => x.status === 'open');
}

/** 这次动手之前，有没有他交代过、正好相关的 */
export function ordersFor({ tool = '', kind = '', text = '' } = {}) {
  const doms = new Set();
  if (tool) {
    for (const d of DOMAINS) if (d.tools.includes(tool)) doms.add(d.key);
  }
  if (kind) {
    const k = String(kind);
    if (/draw|画/.test(k)) doms.add('画图');
    if (/video|vid|看视频|听/.test(k)) doms.add('视频');
    if (/comment|评论/.test(k)) doms.add('评论');
    if (/dm|私信/.test(k)) doms.add('私信');
  }
  const t = String(text || '');
  for (const d of DOMAINS) if (t && d.re.test(t)) doms.add(d.key);
  if (!doms.size) return [];
  const hits = openOrders().filter((x) => (x.domains || []).some((k) => doms.has(k)));
  // 用过的往后排，别每次都只看见同一条
  return hits.sort((a, b) => Number(a.usedAt || 0) - Number(b.usedAt || 0));
}

export function markUsed(ids = [], now = Date.now()) {
  if (!ids.length) return;
  const db = load();
  for (const x of db.items) if (ids.includes(x.id)) x.usedAt = now;
  save(db);
}

/** 给工具结果前面加一句「他交代过」：真正在动手那一刻想起来 */
export function noteForTool(tool, args = {}) {
  const hit = ordersFor({ tool });
  if (!hit.length) return '';
  const top = hit.slice(0, 2);
  markUsed(top.map((x) => x.id));
  return `（他交代过：「${top.map((x) => String(x.text).slice(0, 60)).join('」「')}」——这次按这个来。）`;
}

/** 提示词里的一条：只放最近还没来得及用上的，不超过四条 */
export function ordersLines(now = Date.now()) {
  const all = openOrders();
  if (!all.length) return '';
  const picked = all
    .slice()
    .sort((a, b) => Number(b.hits || 1) - Number(a.hits || 1) || Number(b.createdAt || 0) - Number(a.createdAt || 0))
    .slice(0, LIMITS.shown);
  const rows = picked.map((x) => {
    const rep = Number(x.hits || 1) > 1 ? `（说过 ${x.hits} 次）` : '';
    return `- ${String(x.text).slice(0, 80)}${rep}`;
  });
  return '[他交代过、往后我都要照做的]\n' + rows.join('\n');
}

/** 他说过「不用了/可以了」→ 撤一条 */
export function dropOrder(id) {
  const db = load();
  const it = db.items.find((x) => Number(x.id) === Number(id));
  if (!it) return { ok: false };
  it.status = 'dropped';
  it.droppedAt = Date.now();
  save(db);
  return { ok: true };
}

export function stats() {
  const all = load().items;
  return { open: all.filter((x) => x.status === 'open').length, total: all.length };
}
