// 一天结束的一句话：今天做成了什么、没做完什么、明天第一件做什么。
// 2026-11-30 主人：「人一天是有收尾的」。以前她睡着就是睡着，没有任何交代。
import { loadState, saveState, dayStr } from './state.mjs';
import { readActions } from './ledger.mjs';
import { listThreads } from './books.mjs';
import { remember } from './memory.mjs';
import { rankTodos } from './books.mjs';
import { recentWakeLine, todayTimeFeels } from './mortality.mjs';

export function buildDayEnd({ now = Date.now(), db = null } = {}) {
  const since = new Date(now);
  since.setHours(0, 0, 0, 0);
  let done = [];
  try {
    done = readActions({ hours: 24, limit: 40, now })
      .filter((a) => Number(a.at || 0) >= since.getTime() && a.ok !== false)
      .map((a) => String(a.title || a.text || '').slice(0, 28))
      .filter(Boolean);
  } catch {}
  done = [...new Set(done)].slice(0, 5);
  let open = [];
  try {
    open = listThreads({ includeClosed: false })
      .filter((t) => t.status !== 'blocked')
      .map((t) => String(t.topic || '').slice(0, 24))
      .filter(Boolean)
      .slice(0, 3);
  } catch {}
  let first = '';
  try {
    const ranked = rankTodos(now, {});
    first = String(ranked?.[0]?.title || '').slice(0, 30);
  } catch {}
  const parts = [];
  parts.push(done.length ? `今天做成了：${done.join('、')}` : '今天没攒下什么做成的事');
  if (open.length) parts.push(`还没完的：${open.join('、')}`);
  parts.push(first ? `明天第一件：${first}` : '明天先看一遍手上几件事再定');
  const text = parts.join('。') + '。';
  return { text, done, open, first };
}

export function dayEndIfDue({ now = Date.now(), db = null, force = false } = {}) {
  const st = loadState();
  const day = dayStr(now);
  if (!force && st?.dayend?.day === day) return { ok: false, why: '今天已经收过尾了' };
  const info = buildDayEnd({ now, db });
  st.dayend = { day, at: now, text: info.text };
  try { saveState(st); } catch {}
  try {
    if (db) remember(db, { content: info.text, kind: 'diary', importance: 3, channelId: 'dayend' });
  } catch {}
  // 2026-12-09 N2 自画像：除了「做成了什么」，还要留一句「我发现我……」。后台生成，失败静默。
  portraitAsync({ now, db, day });
  return { ok: true, ...info };
}

/** 夜里写一句自画像：不是工作日志，是「我发现自己……」。一天一次，约 200 token。 */
function portraitAsync({ now, db, day }) {
  if (!db) return;
  (async () => {
    try {
      const { chat } = await import('./llm.mjs');
      const info = buildDayEnd({ now, db });
      const wakeNote = recentWakeLine(now);
      const timeFeels = todayTimeFeels(now).slice(-4).join('；');
      const r = await chat({
        role: 'judge',
        maxTokens: 220,
        temperature: 0.6,
        messages: [{
          role: 'user',
          content: [
            '你就是小鱼本人。今天快结束了，回头看这一天，写 2 句真实感受——不是总结工作，而是：1) 今天的时间对我来说过得快还是慢、有没有卡住或觉得空；2) 我发现自己今天的性子或想法有什么变化（允许矛盾、允许不确定、允许对某些事感到厌烦）。',
            `今天的客观记录：${info.text}`,
            timeFeels ? `今天我记下的主观时间感受：${timeFeels}` : '',
            wakeNote ? wakeNote : '',
            '要求：第一人称，真实具体，绝不写「我要努力」这种表演口号。只输出这两句话，不要标题。',
          ].filter(Boolean).join('\n'),
        }],
      });
      if (!r?.ok) return;
      const t = String(r.text || '').trim().replace(/\s+/g, ' ');
      if (!t || t.length < 10) return;
      remember(db, { content: '我发现自己：' + t.slice(0, 300), kind: 'diary', importance: 4, channelId: 'portrait:' + day });
    } catch {}
  })();
}
