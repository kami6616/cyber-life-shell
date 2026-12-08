// 学完东西自己记成知识（2026-12-01 主人：「她读完文章/看完视频学到的概念不会自己记成 knowledge，要接上」）
//
// 以前她看完一条视频，只留一句「这条讲啥」的流水（kind='saw'），明天再问「那词什么意思」就想不起来。
// 这里补一步：看完/听完之后，从内容里挑 1~2 个**真概念**（词 + 一句话解释），
// 以 kind='knowledge' 写进库里——检索对知识条目另有一套加分（概念名命中加权重、不按日子变旧）。
import { chat } from './llm.mjs';
import { rememberMemory } from './memwrite.mjs';

const SYS = [
  '你在帮一个人整理她刚看完的内容里值得记住的概念。',
  '只挑真正是「概念/名词/方法/现象」的东西，一句话说清它是什么；不要复述剧情，不要写感想。',
  '最多两条；都不算概念就回空数组。',
  '只输出 JSON：{"items":[{"name":"概念名（不超过10字）","def":"一句话解释（不超过60字）"}]}',
].join('\n');

function parseJson(s) {
  const t = String(s || '');
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(t.slice(i, j + 1)); } catch { return null; }
}

/**
 * 从一段内容里挑概念。没有模型/额度不够就返回空，不影响她继续干别的。
 * @returns {Promise<Array<{name:string, def:string}>>}
 */
export async function extractConcepts(text, { max = 2, timeoutMs = 40000 } = {}) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  if (body.length < 120) return [];
  const r = await chat({
    messages: [
      { role: 'system', content: SYS },
      { role: 'user', content: body.slice(0, 2400) },
    ],
    maxTokens: 400,
    role: 'small',
    timeoutMs,
    reasoningEffort: 'low',
  }).catch(() => ({ ok: false }));
  if (!r?.ok) return [];
  const j = parseJson(r.text);
  const items = Array.isArray(j?.items) ? j.items : [];
  return items
    .map((x) => ({ name: String(x?.name ?? '').trim().slice(0, 12), def: String(x?.def ?? '').trim().slice(0, 80) }))
    .filter((x) => x.name.length >= 2 && x.def.length >= 6)
    .slice(0, max);
}

/** 写进记忆库（kind='knowledge'，内容按「概念名：解释」存，检索靠冒号前那截认概念） */
export function saveConcepts(db, list, { source = '' } = {}) {
  const out = [];
  for (const it of list || []) {
    const text = `${it.name}：${it.def}${source ? `（从${source}里学到的）` : ''}`;
    try {
      const r = rememberMemory(db, {
        text,
        kind: 'knowledge',
        importance: 3,
        why: source,
        channel: 'runtime',
        channelId: 'runtime:learn',
      });
      out.push({ name: it.name, ok: Boolean(r?.ok !== false) });
    } catch (e) {
      out.push({ name: it.name, ok: false, error: String(e?.message || e) });
    }
  }
  return out;
}
