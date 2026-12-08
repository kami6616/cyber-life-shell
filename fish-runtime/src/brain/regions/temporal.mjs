// 颞叶：听觉信息处理、语言理解、长期记忆的形成（听觉语言记忆）。
// 两种活：①听懂一句话里的隐含要求（语气、梗、方言、他到底想让我做什么）
//        ②把听到的东西整理成一段能记下来的叙述（长期记忆的材料）
import { fastChat } from '../../mouth.mjs';

const SYS = [
  '你在做语言理解。给我一句他说的话，回 JSON：',
  '{"meaning":"他到底想让我做什么（不超过二十字）","tone":"语气：亲昵|平常|着急|生气|玩笑|撒娇","implicit":"他没明说但希望我懂的事（不超过二十字，没有就空）"}',
].join('\n');

const SYS_MEM = [
  '把下面这段听到的话整理成一段可以长期记住的叙述，用第一人称，八十到一百五十字，只留人和事和感受，不要评论不要总结词。',
].join('\n');

function parse(t) {
  const s = String(t || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    return JSON.parse(s.slice(i, j + 1));
  } catch {
    return null;
  }
}

export async function handle(msg) {
  const p = msg.payload || {};
  const kind = String(p.kind || 'understand');

  if (kind === 'understand') {
    const text = String(p.text || '').trim();
    if (!text) return { ok: false, error: '空输入' };
    const r = await fastChat(SYS, `他说：「${text}」`, { maxTokens: 200, timeoutMs: 3000 });
    const j = r?.ok ? parse(r.text) : null;
    if (!j) return { ok: true, meaning: text.slice(0, 40), tone: '平常', implicit: '', by: 'fallback', error: r?.error || '' };
    return {
      ok: true,
      meaning: String(j.meaning || '').slice(0, 60),
      tone: String(j.tone || '').slice(0, 10),
      implicit: String(j.implicit || '').slice(0, 60),
      by: 'model',
    };
  }

  if (kind === 'digest') {
    const text = String(p.text || '').trim();
    if (!text) return { ok: false, error: '空输入' };
    const r = await fastChat(SYS_MEM, `内容：${text.slice(0, 4000)}`, { maxTokens: 500, timeoutMs: 6000 });
    if (!r?.ok) return { ok: false, error: r?.error || '整理失败' };
    return { ok: true, text: String(r.text).slice(0, 800), by: 'model' };
  }

  return { ok: false, error: `不懂的 kind：${kind}` };
}
