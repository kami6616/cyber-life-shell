// 记忆召回语境精筛（宁缺毋滥，允许返回 []）+ 4 项可观测对照日志
import { chat } from './llm.mjs';
import { logLine } from './config.mjs';

const PRONOUN_RE = /(那一天|那个|那件事|这事|老地方|刚才|之前|那次|它|这个)/;

/** 1) 指代补全：短句或含指代词时，结合最近 2 轮对话补出真实检索意图 */
export function rewriteQuery(rawText = '', recentTurns = []) {
  const raw = String(rawText || '').trim();
  if (!raw) return '';
  if (raw.length <= 14 || PRONOUN_RE.test(raw)) {
    const prev = (Array.isArray(recentTurns) ? recentTurns.slice(-2) : [])
      .map((t) => String(t?.heard || t?.said || '').trim())
      .filter(Boolean)
      .join(' ');
    if (prev) return `${prev.slice(-60)} ${raw}`.trim();
  }
  return raw;
}

/** 2) 窗口去重：剔除最近几轮对话里已经出现过的内容 */
export function filterWindowDup(candidates = [], recentTurns = []) {
  const winText = (Array.isArray(recentTurns) ? recentTurns.slice(-6) : [])
    .map((t) => `${t?.heard || ''} ${t?.said || ''}`)
    .join('\n');
  return candidates.filter((c) => {
    const txt = String(c?.content || c?.text || '').trim();
    if (!txt) return false;
    const head = txt.replace(/^【[^】]+】/, '').trim().slice(0, 14);
    return !head || !winText.includes(head);
  });
}

/** 3) 轻模型语境精筛：只保留真正有助于自然接话的候选 ID，允许返回 [] */
export async function rerankWithContext(rawText, candidates = [], { useLlm = true } = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];
  const items = candidates.slice(0, 8).map((c, idx) => ({
    idx,
    id: c.id ?? idx,
    score: Number(c.score ?? c.importance ?? 0).toFixed(2),
    text: String(c.content || c.text || '').replace(/\s+/g, ' ').slice(0, 120),
  }));

  let pickedIds = items.map((x) => x.id);
  if (useLlm) {
    try {
      const listStr = items.map((x) => `[${x.id}] ${x.text}`).join('\n');
      const r = await chat({
        role: 'judge',
        maxTokens: 90,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content: '你是记忆过滤器。用户刚说了一句话，下面是从记忆库捞出的候选条。请只选出「真正与当前语境相关、有助于自然接话」的 ID；如果只是字面撞词（比如用户聊肚子长肉，候选是养多肉植物），必须果断丢弃！允许全部丢弃返回 []。严格只回 JSON：{"ids":[...]}',
          },
          {
            role: 'user',
            content: `用户说：${String(rawText).slice(0, 160)}\n候选：\n${listStr}`,
          },
        ],
      });
      const m = String(r?.text || '').match(/\{[\s\S]*\}/);
      if (m) {
        const obj = JSON.parse(m[0]);
        if (Array.isArray(obj.ids)) {
          const allow = new Set(obj.ids.map((x) => String(x)));
          pickedIds = items.filter((x) => allow.has(String(x.id))).map((x) => x.id);
        }
      }
    } catch {}
  }

  const pickSet = new Set(pickedIds.map((x) => String(x)));
  const injected = candidates.filter((c, idx) => pickSet.has(String(c.id ?? idx)));

  // 4) 记录 4 项全链路对照日志
  try {
    logLine({
      mode: 'mem-trace',
      raw: String(rawText).slice(0, 80),
      query: String(rawText).slice(0, 80),
      candidates: items.map((x) => ({ id: x.id, s: x.score, t: x.text.slice(0, 36) })),
      injected: injected.map((x) => ({ id: x.id, t: String(x.content || x.text || '').slice(0, 36) })),
    });
  } catch {}

  return injected;
}
