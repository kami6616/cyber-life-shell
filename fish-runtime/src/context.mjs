// 我们正说着什么：对话的连续性
// 为什么不用数据库重建：数据库记的是"发生过的事"，不是"我们刚才说到哪"。
// 这里维护一小段原文 + 一段摘要（长了就压），每轮当作真正的上下文发过去。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.mjs';
import { chat } from './llm.mjs';

const DIR = join(HOME, 'fish-runtime', 'state');
const FILE = join(DIR, 'context.json');
const TMP = join(DIR, 'context.json.tmp');

const MAX_KEEP = 800;
const KEEP_CHARS = 18000;  // 尾巴按字数再多吃一些原文，保证「最新这一段」整段都在
const PROMPT_TURNS = 96;   // 拼提示词时最多带 96 条原话
const LINE_CHARS = 360;    // 每条原话给 360 字
const COMPACT_AT = 140;    // 超过 140 条及时滚动压缩，消除原话窗口与摘要之间的盲区
const COMPACT_KEEP = 72;   // 压完至少留最近 72 条原话

const EMPTY = { summary: '', turns: [], activeTopic: '', lastCompactAt: 0, updatedAt: 0 };

/** 频道归槽：QQ 私聊与面板 localchat 共享 master 主线；群聊/外网独立分槽；测试彻底隔离 */
export function slotOfChannel(channelId = '') {
  const s = String(channelId || '').trim();
  if (!s) return 'master';
  if (/^(standalone:test|test)$/i.test(s)) return 'test';
  if (/^(group:|douyin:|bili:|tieba:)/i.test(s)) return s;
  return 'master';
}

export function relTimeLabel(ts, now = Date.now()) {
  const t = Number(ts || 0);
  if (!t) return '';
  const diffMin = Math.max(0, Math.round((now - t) / 60_000));
  if (diffMin < 2) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 12) return `${diffH}小时前`;
  const d = new Date(t);
  const nd = new Date(now);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.getDate() === nd.getDate() && d.getMonth() === nd.getMonth()) return `今天 ${hm}`;
  return `${d.getMonth() + 1}-${d.getDate()} ${hm}`;
}

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

export function contextFile() {
  return FILE;
}

export function loadContext() {
  ensureDir();
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8'));
    return { ...EMPTY, ...raw, turns: Array.isArray(raw?.turns) ? raw.turns : [] };
  } catch {
    return { ...EMPTY };
  }
}

export function saveContext(ctx) {
  ensureDir();
  ctx.updatedAt = Date.now();
  try {
    writeFileSync(TMP, JSON.stringify(ctx, null, 2), 'utf8');
    renameSync(TMP, FILE);
  } catch {
    try {
      writeFileSync(FILE, JSON.stringify(ctx, null, 2), 'utf8');
    } catch {}
  }
  return ctx;
}

/**
 * 记一句。role: 'me' 是我说的，'him' 是他说的，'event' 是发生的事
 * 只在真的说出口/真收到时调用，别把内部琢磨也塞进来。
 */
export function appendTurn(ctx, { role, text, at = Date.now(), channelId = '' }) {
  const slot = slotOfChannel(channelId);
  // 命令行/测试回合绝不污染线上主人聊天上下文
  if (slot === 'test') return ctx;
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t === '') return ctx;
  const last = ctx.turns[ctx.turns.length - 1];
  if (last && last.role === role && last.text === t && at - Number(last.at || 0) < 60_000) return ctx;
  ctx.turns.push({ role, text: t.slice(0, 500), at, channelId: slot });
  if (slot === 'master' && role === 'him' && t.length >= 6 && !/^(你好|在吗|哈喽|嗯|哦|好|行)$/.test(t)) {
    ctx.activeTopic = `${t.slice(0, 64)}（${hhmm(at)}）`;
  }
  if (ctx.turns.length > MAX_KEEP) ctx.turns = ctx.turns.slice(-MAX_KEEP);
  saveContext(ctx);
  return ctx;
}

/** 按当前频道分槽 + 动态字符预算取滑动上下文，自动打上相对时间标尺防断片 */
export function recentTurnsFor(ctx, { channelId = '', maxChars = 3200, maxTurns = 36, minTurns = 12, now = Date.now() } = {}) {
  const targetSlot = slotOfChannel(channelId);
  const all = Array.isArray(ctx?.turns) ? ctx.turns : [];
  // test 模式只读 master 主线历史（只读不写），其余按槽严格隔离
  const readSlot = targetSlot === 'test' ? 'master' : targetSlot;
  const filtered = all.filter((x) => {
    if (!x || typeof x.text !== 'string' || !x.text.trim()) return false;
    return slotOfChannel(x.channelId) === readSlot;
  });
  const picked = [];
  let chars = 0;
  for (let i = filtered.length - 1; i >= 0 && picked.length < maxTurns; i -= 1) {
    const it = filtered[i];
    const len = Math.min(480, String(it.text).length);
    if (picked.length >= minTurns && chars + len > maxChars) break;
    picked.push(it);
    chars += len;
  }
  picked.reverse();
  let prevAt = 0;
  return picked.map((x, idx) => {
    const at = Number(x.at || 0);
    const needStamp = idx === 0 || (at && prevAt && Math.abs(at - prevAt) >= 15 * 60_000);
    prevAt = at || prevAt;
    return { ...x, timeTag: needStamp && at ? relTimeLabel(at, now) : '' };
  });
}

function hhmm(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 拼成给模型看的那几行 */
export function contextForPrompt(ctx, { limit = PROMPT_TURNS, now = Date.now() } = {}) {
  const lines = [];
  if (ctx.summary) {
    // 2026-12-01 只带最后一段真记着的（原来切 2400 字，等于把半篇汇报稿塞回来）
    let sum = ctx.summary.trim();
    if (sum.length > 900) {
      const head = sum.slice(-900);
      const cut = head.indexOf('。');
      sum = '（更早的略过）' + (cut >= 0 && cut < 200 ? head.slice(cut + 1) : head);
    }
    lines.push('[再早之前，我们是这么过来的（我自己回想起来的）]');
    lines.push(sum);
    lines.push('');
  }
  const turns = ctx.turns.slice(-limit);
  if (turns.length > 0) {
    lines.push('[我们刚才在说]');
    for (const t of turns) {
      const who = t.role === 'me' ? '我' : t.role === 'him' ? '他' : '（事）';
      lines.push(`${hhmm(t.at)} ${who}：${String(t.text).slice(0, LINE_CHARS)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** 大概多久没说话了（分钟） */
export function idleMinutes(ctx, now = Date.now()) {
  const last = ctx.turns[ctx.turns.length - 1];
  if (!last) return 9999;
  return Math.max(0, Math.round((now - Number(last.at || now)) / 60_000));
}

/** 压一段：把老的原文交给模型揉成两三句，保留"话题、情绪、未了的事" */
export async function maybeCompact(ctx, { compactAt = COMPACT_AT, keep = COMPACT_KEEP } = {}) {
  if (ctx.turns.length <= compactAt) return { compacted: false, ctx };
  let cut = ctx.turns.length - keep;
  // 掐头不去尾：先保证条数，再按字数往前多吃，最新这一整段永远原样带着
  let __chars = 0;
  for (let i = ctx.turns.length - 1; i >= 0 && i >= cut; i--) {
    __chars += String(ctx.turns[i].text || '').length;
  }
  while (cut > 0 && __chars < KEEP_CHARS) {
    cut--;
    __chars += String(ctx.turns[cut].text || '').length;
  }
  const old = ctx.turns.slice(0, cut);
  const tail = ctx.turns.slice(cut);
  const body = old
    .map((t) => `${t.role === 'me' ? '我' : t.role === 'him' ? '他' : '（事）'}：${String(t.text).slice(0, 260)}`)
    .join('\n');
  const prompt = [
    '下面是我和他刚才的一段聊天记录。用我的口气把这段记下来，一百五到两百五十字，像自己回想，不像交报告：',
    '只留还记着的东西——聊了哪几件、各自停在哪、他说过什么要紧的话、我当时什么心思。',
    '不用「总结」，不分条，不解释我做了什么、也不写下一步打算；拿不住的细节就不写。',
    '',
    body.slice(-16000),
  ].join('\n');
  const r = await chat({ messages: [{ role: 'user', content: prompt }], maxTokens: 500, temperature: 0.35, tools: null });
  if (!r.ok || String(r.text || '').trim() === '') {
    // 2026-12-05 体检 bug 19：原来压不动就把旧的那整段直接丢了——摘要没有、原话也没了。
    // 现在先用确定性摘要顶上（每条掐 60 字、最多 24 条），再丢最早的，别让她失忆。
    try {
      const crude = old
        .slice(-24)
        .map((t) => `${t.role === 'me' ? '我' : t.role === 'him' ? '他' : '（事）'}：${String(t.text || '').slice(0, 60)}`)
        .join('；')
        .slice(0, 1200);
      if (crude) {
        ctx.summary = ((ctx.summary ? ctx.summary + ' ' : '') + '（这段没能细想，只记得个大概）' + crude).slice(-6000);
      }
    } catch {}
    ctx.turns = tail;
    ctx.lastCompactAt = Date.now();
    saveContext(ctx);
    return { compacted: false, dropped: old.length, ctx, fallback: true };
  }
  const BAD_SUMMARY = /你还没把|请把.{0,8}(记录|聊天)|贴上来|贴出来|我这边看不到|没法按时间顺序|下面是我和他刚才|请把它压成|作为AI|我是AI/;
  let add = String(r.text).replace(/\s+/g, ' ').trim().slice(0, 2000);
  // 2026-12-01 模型爱把「我」写成办事汇报：到目前这一步、我这边能做的已经做了、剩下的就是等他确认…
  // 这些句子不像人回想，去掉；再去掉尾巴上没说完的半句。
  add = add
    .replace(/(到目前这一步|我这边能做的(已经)?(都)?做了|剩下的就是等|我的意思很直接|事情停在|所以我?会盯着|我这边就好|才好接着往下走)[^。！？；]*[。！？；]?/g, '')
    .trim();
  if (add.length > 460) {
    const head = add.slice(0, 460);
    const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'));
    add = cut > 200 ? head.slice(0, cut + 1) : head + '…';
  }
  // 2026-11-30 模型有时把提示词顶回来（「你还没把聊天记录贴上来」），那种不能当摘要存下来
  if (!add || BAD_SUMMARY.test(add)) {
    add = old.slice(-6).map((t) => String(t.text || '').slice(0, 40)).join('；').slice(0, 300);
  }
  ctx.summary = (ctx.summary ? ctx.summary + ' ' : '') + add;
  if (ctx.summary.length > 6000) ctx.summary = '（更早的事已经略去了）' + ctx.summary.slice(-6000);
  ctx.turns = tail;
  ctx.lastCompactAt = Date.now();
  saveContext(ctx);
  return { compacted: true, dropped: old.length, add, ctx };
}
