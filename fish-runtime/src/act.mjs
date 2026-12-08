const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 心跳真动手：不再是「想」，而是真做一两件小事
// 注意：插件还在跑（它是唯一写者），所以这里只做「读」和「写自己的目录」，
// 不往 soul.db 写任何东西。等切 live 之后再把记录补回库里。

import fs from 'node:fs';
import path from 'node:path';
import { logLine, SOUL_DIR } from './config.mjs';

const FISH_SOUL = () => SOUL_DIR;
import { chat } from './llm.mjs';

const PKG = (__CYBER_RT + '/src/vendor');

function firstN(arr, n = 6) {
  return (Array.isArray(arr) ? arr : []).slice(0, n);
}

/** 真刷一会儿 B站：拿推荐流，记下刷到了什么（不点赞、不评论、不写库） */
export async function browseBili({ log = () => {}, count = 6 } = {}) {
  try {
    const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
    const BiliClient = mod.BiliClient ?? mod.default;
    if (typeof BiliClient !== 'function') return { ok: false, error: '没有 BiliClient' };
    const bili = new BiliClient({ log });
    // 2026-11-29：推荐流在同一段时间里是稳定的，她会反复看到同几条（扎啤机刷了四遍）。
    // 先多要一些，再按「一个月内看过的不再算」筛，保证这一拍看到的是没看过的。
    const rows = await bili.recommend(Math.max(count * 3, 18));
    const mapped = firstN(rows, Math.max(count * 3, 18)).map((r) => ({
      title: String(r?.title ?? '').trim(),
      up: String(r?.owner ?? r?.author ?? '').trim(),
      play: Number(r?.play ?? 0) || 0,
      bvid: String(r?.bvid ?? '').trim(),
      cid: String(r?.cid ?? '').trim(),
    })).filter((x) => x.title !== '');
    const { filterFresh } = await import('./seenvids.mjs');
    const fresh = filterFresh(mapped).slice(0, count);
    if (fresh.length === 0) {
      return { ok: false, empty: true, error: '推荐流里都是看过的（' + mapped.length + ' 条全看过）' };
    }
    const items = fresh;
    if (items.length === 0) return { ok: false, error: '推荐流是空的' };
    // 记住刷到了什么：写她自己的小本子（不碰 soul.db，插件是唯一写者）
    try {
      const dir = path.join(FISH_SOUL(), '..', 'fish-runtime', 'notes');
      fs.mkdirSync(dir, { recursive: true });
      const dnow = new Date();
      const day = dnow.getFullYear() + '-' + String(dnow.getMonth() + 1).padStart(2, '0') + '-' + String(dnow.getDate()).padStart(2, '0');
      const line = JSON.stringify({ at: Date.now(), items }) + '\n';
      fs.appendFileSync(path.join(dir, 'seen-' + day + '.jsonl'), line, 'utf8');
    } catch (e) {
      logLine({ mode: 'act', kind: 'notes', error: String(e?.message ?? e) });
    }
    return { ok: true, items };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** 真想一件事：让它自己挑一个今天挂着的问题，想两句（花一次模型钱） */
export async function thinkAbout(seed = '') {
  const r = await chat({
    messages: [
      { role: 'system', content: '你是一个人在自己待着的时候随便想事情。只输出一到两句话，不要解释你在想什么，不要用「我在想」开头。' },
      { role: 'user', content: seed || '你手上空着。脑子里这会儿挂着什么？或者随便想一件小事。' },
    ],
    maxTokens: 300,
    temperature: 0.95,
  });
  if (!r.ok) return { ok: false, error: r.error };
  const text = String(r.text ?? '').trim();
  if (text === '') return { ok: false, error: '模型没说话' };
  return { ok: true, text, usage: r.usage };
}

/** 真写一个提案：放到她自己的提案纸盒里（这是她自己的目录，写它不算抢库） */
export async function writeProposal({ subject = '', log = () => {} } = {}) {
  try {
    const dir = path.join(FISH_SOUL(), 'proposals');
    fs.mkdirSync(dir, { recursive: true });
    const r = await chat({
      messages: [
        {
          role: 'system',
          content: [
            '你是一条鱼，想给主人提一条很小的改进建议。只输出三段，不要客套：',
            '第一行：一句标题（20 字内）。',
            '第二行：「为什么」后面一句话。',
            '第三段：「我打算这样」后面两句话，必须是她自己能动手做的。',
          ].join('\n'),
        },
        { role: 'user', content: subject || '随便挑一件今天做得不顺的小事，提个改法。' },
      ],
      maxTokens: 500,
      temperature: 0.85,
    });
    if (!r.ok) return { ok: false, error: r.error };
    const body = String(r.text ?? '').trim();
    if (body === '') return { ok: false, error: '模型没写出东西' };
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').slice(0, 15);
    const file = path.join(dir, `proposal-self-${stamp}.md`);
    const title = body.split(/\r?\n/)[0].replace(/^[#\s]+/, '');
    fs.writeFileSync(file, `# ${title || '我自己想的一个小改法'}\n\n${body}\n\n---\n（这条是我自己写的，还没经过主人点头。）\n`, 'utf8');
    log('写了提案：' + file);
    logLine({ mode: 'act', kind: 'proposal', file, chars: body.length });
    return { ok: true, file, body };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}
