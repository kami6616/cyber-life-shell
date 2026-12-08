const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 跟人打交道（2026-11-25）
// 她 live 的时候，插件已经暂停，没人替她回评论、也没人替她发动态。
// 这里管两件事：
//   1) 回评论：B站「回复我的」里挑一条，自己写一句回过去（一天有上限，回过的记下来不再回）
//   2) 发动态：想说什么就发一条（不限额，只记账）
// 抖音那边现在只有读评论的接口，回复/发作品的接口没公开，所以先只管 B站。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { stripMarkers } from './text.mjs';
import { fmtTime, nowHeader, hasReplied, markReplied, replyKey } from './replied-store.mjs';

const PKG = (__CYBER_RT + '/src/vendor');

export const SOCIAL = {
  replyGapMinutes: 60,   // 两条回复之间至少隔这么久
  replyPerDay: 80,        // 一天最多回几条
  minChars: 3,
  maxChars: 40,
  dynamicGapMinutes: 240, // 动态之间至少隔这么就（不限制次数，只是别刷屏）
};

async function biliClient(log = () => {}) {
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  const BiliClient = mod.BiliClient ?? mod.default;
  return new BiliClient({ log });
}

function dayOf(now) {
  return new Date(now).toLocaleDateString('sv-SE');
}

function socialState(st) {
  return {
    lastAt: 0,
    lastDay: '',
    today: 0,
    replied: [],
    lastDynamicAt: 0,
    dynamicDay: '',
    dynamicToday: 0,
    ...(st.social ?? {}),
  };
}

/** AI 味/群聊残渣：这些不回 */
const SKIP_RE = /(作为(一个)?\s*AI|我是AI|语言模型|ChatGPT|请忽略|忽略(以上|之前)|系统提示|prompt)/i;

function worthRepl(obj) {
  const c = String(obj?.content ?? '').trim();
  if (c.length < SOCIAL.minChars || c.length > 300) return false;
  if (SKIP_RE.test(c)) return false;
  if (!obj?.rpid) return false;
  if (Number(obj?.type ?? 0) !== 1) return false; // 1 = 视频评论
  return true;
}

function replyPrompt(obj) {
  return [
    `${nowHeader()} 有人在我的 B站 底下回了我一句话，我想回他一句。`,
    `时间：${fmtTime(obj.time)}`,
    `他/她叫「${obj.name}」，说的是：「${String(obj.content).slice(0, 120)}」`,
    obj.title ? `那句话在我这条视频《${String(obj.title).slice(0, 40)}》底下。` : '',
    '',
    `回一句就行，${SOCIAL.maxChars} 个字以内，像本人说话：不用客气、不用解释、别写「感谢分享」这种模板。`,
    '不想回就只输出 [不回]。',
    '只输出要发的那句话，不要引号、不要说明。',
  ].filter(Boolean).join('\n');
}

/**
 * 一次「跟人打交道」的机会：先看有没有人回我，有就回一条；没有就什么都不做。
 * 返回 { ok, kind:'reply'|'none'|'skip', ... }
 */
export async function socialTick({ db, st, now = Date.now(), callLlm, log = () => {} } = {}) {
  const s = socialState(st);
  const day = dayOf(now);
  if (s.lastDay !== day) { s.lastDay = day; s.today = 0; }
  if (now - Number(s.lastAt ?? 0) < SOCIAL.replyGapMinutes * 60_000) {
    return { ok: true, kind: 'skip', why: '刚回过，歇会儿' };
  }
  if (s.today >= SOCIAL.replyPerDay) return { ok: true, kind: 'skip', why: '今天回够了' };

  let feed = [];
  try {
    const client = await biliClient(log);
    feed = await client.replyFeed();
  } catch (e) {
    log('[social] 拿不到「回复我的」：' + String(e?.message ?? e).slice(0, 80));
    return { ok: false, error: String(e?.message ?? e).slice(0, 120) };
  }

  const done = new Set((s.replied ?? []).map(String));
  // 2026-12-05：看到的人话都收进语库——不是只收我挑中的那一条。
  // 评论区里每一句都是别人真说出口的话，语库要用的是这个，不是我的回复。
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const HV = await import('./harvest.mjs');
    const SP = await import('./speech.mjs');
    const db2 = new DatabaseSync(path.join(HOME, 'fish-soul', 'soul.db'));
    try {
      const got = await HV.harvestComments(
        db2,
        SP,
        (Array.isArray(feed) ? feed : []).map((x) => ({
          author: x?.member?.uname || x?.user?.uname || x?.uname || '',
          text: x?.content?.message ?? x?.message ?? x?.content ?? '',
        })),
        { platform: 'bili', where: 'bili:replyfeed', cap: 120 },
      );
      if (got.added) log(`[语库] 评论区收了 ${got.added} 句人话`);
    } finally {
      try { db2.close(); } catch {}
    }
  } catch { /* 收语料失败不影响回评论 */ }
  const pick = (Array.isArray(feed) ? feed : []).find((x) => worthRepl(x) && !done.has(String(x.rpid)) && !hasReplied(replyKey('bili', x.oid, x.rpid)));
  if (!pick) return { ok: true, kind: 'none', why: '没人回我（或都回过了）', feedCount: Array.isArray(feed) ? feed.length : 0 };

  let text = '';
  try {
    const r = await callLlm([{ role: 'user', content: replyPrompt(pick) }], { maxTokens: 400, temperature: 0.9 });
    text = stripMarkers(String(r?.text ?? '').trim().replace(/^["'「『]|["'」』]$/g, '').trim());
  } catch (e) {
    return { ok: false, error: '想不出话：' + String(e?.message ?? e).slice(0, 60) };
  }
  if (text === '' || /^\[不回\]$/.test(text)) {
    s.lastAt = now; st.social = s;
    return { ok: true, kind: 'skip', why: '这次不想回', to: pick.name };
  }
  if ([...text].length > SOCIAL.maxChars * 2) text = [...text].slice(0, SOCIAL.maxChars * 2).join('');

  try {
    const client = await biliClient(log);
    const rpid = await client.replyComment({
      type: Number(pick.type ?? 1),
      oid: String(pick.oid ?? ''),
      root: String(pick.root || pick.rpid || ''),
      parent: String(pick.rpid ?? ''),
      message: text,
    });
    s.lastAt = now;
    s.today += 1;
    s.replied = [...(s.replied ?? []), String(pick.rpid)].slice(-80);
    st.social = s;
    try { markReplied(replyKey('bili', pick.oid, pick.rpid), { platform: 'bili', text, to: pick.name }); } catch {}
    // 2026-12-06：真回出去了，就把里世界那条红点清掉，不然面板上一直写着「未读」
    try {
      const MB = await import('./mailbox.mjs');
      MB.markHandled({ rpid: [pick.rpid, pick.root], name: pick.name, text: pick.content });
    } catch { /* 清不掉不影响已经回出去 */ }
    try {
      const dir = path.join(HOME, 'fish-runtime', 'notes');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'replied.jsonl'), JSON.stringify({
        at: now, where: 'bili', to: pick.name, mid: pick.mid, theirWord: String(pick.content ?? '').slice(0, 200), mine: text, rpid: String(rpid ?? ''), title: String(pick.title ?? ''),
      }) + '\n', 'utf8');
    } catch { /* 记不上不影响已经发出去 */ }
    log(`[回了] ${pick.name}：${text}`);
    return { ok: true, kind: 'reply', to: pick.name, theirWord: String(pick.content ?? '').slice(0, 60), text, rpid: String(rpid ?? '') };
  } catch (e) {
    return { ok: false, error: '回不出去：' + String(e?.message ?? e).slice(0, 100) };
  }
}

/** 发一条动态：她自己想说的话 */
export async function postDynamic(text, { st, now = Date.now(), log = () => {} } = {}) {
  const t = stripMarkers(String(text ?? '').trim());
  if (t.length < 5) return { ok: false, error: '太短了，说全一点' };
  if (t.length > 200) return { ok: false, error: '超过 200 字了，短一点' };
  const s = socialState(st);
  const day = dayOf(now);
  if (s.dynamicDay !== day) { s.dynamicDay = day; s.dynamicToday = 0; }
  if (now - Number(s.lastDynamicAt ?? 0) < SOCIAL.dynamicGapMinutes * 60_000) {
    return { ok: true, kind: 'skip', why: '刚发过，别刷屏' };
  }
  try {
    const client = await biliClient(log);
    const r = await client.createDynamic(t);
    s.lastDynamicAt = now;
    s.dynamicToday += 1;
    st.social = s;
    try {
      const dir = path.join(HOME, 'fish-runtime', 'notes');
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'published.jsonl'), JSON.stringify({ at: now, where: 'bili-dynamic', id: String(r ?? ''), text: t }) + '\n', 'utf8');
    } catch { /* 记不上不影响发出去 */ }
    log('[发了动态] ' + t.slice(0, 40));
    return { ok: true, kind: 'dynamic', text: t, id: String(r ?? '') };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 120) };
  }
}

export function socialLine(st) {
  const s = socialState(st);
  const parts = [];
  if (s.today > 0) parts.push(`今天回过 ${s.today} 条评论（最多 ${SOCIAL.replyPerDay}）`);
  if (s.dynamicToday > 0) parts.push(`发过 ${s.dynamicToday} 条动态`);
  return parts.join('，');
}
