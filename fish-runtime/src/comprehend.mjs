// 加工：把「听到的/看到的」变成「我理解成什么」（2026-12-02 主人：「串」）
// 这是原来缺的那一格：以前看完听完只落一句描述，下一步只能靠关键词去撞。
// 现在每进来一段东西，先过这一格，产出四句话，进 thought.understood。
import { fastChat } from './mouth.mjs';
import * as TH from './thought.mjs';

const PROMPT = `你在替我（一条活在电脑里的鱼）把刚进来的一段东西，整理成我自己的理解。
只输出一个 JSON 对象，不要别的字：
{"whatItIs":"他在说的事，一句话","whatChanged":"跟我原来知道的不一样在哪，没有就空","meansToMe":"这件事落到我身上意味着什么，一句话","toRemember":"值得我记住的一条，具体、以后能用上"}

要求：
- 用我自己的口气，短，别写总结报告。
- 如果这段只是在打招呼、闲聊、没有新信息，whatItIs 一句带过，其余留空字符串。
- toRemember 只在真有新信息时写；重复的旧话不要写。
- 不要复述原话，要说我懂了什么。`;

function clip(s, n) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
}

// 没有模型时的兜底：不瞎编，只把「谁说了什么」放进去
function fallback(text, from) {
  return {
    whatItIs: (from ? from + '说：' : '') + clip(text, 60),
    whatChanged: '',
    meansToMe: '',
    toRemember: '',
  };
}

function parse(txt) {
  const s = String(txt || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const o = JSON.parse(s.slice(a, b + 1));
    if (!o || typeof o !== 'object') return null;
    return {
      whatItIs: clip(o.whatItIs, 200),
      whatChanged: clip(o.whatChanged, 200),
      meansToMe: clip(o.meansToMe, 240),
      toRemember: clip(o.toRemember, 240),
    };
  } catch {
    return null;
  }
}

export async function comprehend({ text, from = '', seen = [], heard = [], mood = null } = {}) {
  const t0 = Date.now();
  const cleanText = clip(text, 900);
  // 2026-12-06：极短纯闲聊/打招呼零模型开销秒过，避免每次聊天白卡 10 秒
  if (cleanText.length <= 10 && !seen.length && !heard.length && !/[?？为什么咋办怎么]/.test(cleanText)) {
    const u = fallback(cleanText, from);
    TH.understood(u);
    return { ok: true, ms: 0, understood: u, fallback: false, fastSkip: true, error: null };
  }
  const body = [];
  if (from) body.push('说话的人：' + clip(from, 30));
  body.push('进来的一段：' + cleanText);
  if (seen.length) body.push('我同时看到的：' + seen.slice(-3).map((s) => clip(s.what || s, 120)).join('；'));
  if (heard.length) body.push('我同时听到的声音：' + heard.slice(-2).map((a) => clip(a.text || a, 160)).join('；'));
  // 修复：调用方常传 mood 对象 {label, score}，原 Number(mood) 恒得 0
  const moodScore = mood && typeof mood === 'object' ? mood.score : mood;
  if (moodScore != null && Number.isFinite(Number(moodScore))) {
    body.push('我这会儿的心情分：' + Math.round(Number(moodScore)));
  }

  let r = null;
  try {
    const out = await fastChat(PROMPT, body.join('\n'), { maxTokens: 320, timeoutMs: 4500 });
    r = out ? { ok: true, text: typeof out === 'string' ? out : (out.text || out.content || '') } : { ok: false, error: 'empty' };
  } catch (e) {
    r = { ok: false, error: String(e && e.message ? e.message : e) };
  }

  let u = r && r.ok ? parse(r.text || r.content) : null;
  const okModel = !!u;
  if (!u) u = fallback(cleanText, from);
  TH.understood(u);

  return { ok: okModel, ms: Date.now() - t0, understood: u, fallback: !okModel, error: r && !r.ok ? r.error : null };
}
