// 前额叶：计划、决策、判断、抑制冲动、设定目标、工作记忆、注意力。
// v1 只做一件事——「他这句到底在说什么」，专门治串台：
// 他问「那你用过没」，她拿自己刚才发作品那件事去答；她要有本事分清「这句的指代落在哪」。
import { fastChat } from '../../mouth.mjs';

const SYS = [
  '你在做一件事：判断「他这句话」指的是什么。',
  '规则：',
  '- 只回 JSON，不要解释。',
  '- 他前几句里带「他：」的是他说的，带「我：」的是她自己说的，两种都算前文。',
  '- 他的上一句是话题的锚。他没换话题时，代词和省略的说法（「那个」「用过没」「它」）一律指向他的上一句。',
  '- 如果她上一句是在问他、向他要东西（比如「这个得你来」「你贴一下」），他那句「我该怎么做」「怎么办」就是接着那件事问——refers 要落在那件事上，别 clarify。',
  '- 如果他那句明显在问她自己手上正在做的事，才允许指向她的事。',
  '- 拿不准就把 needClarify 设成 true，并在 ask 里写一句她会怎么问回去（不超过二十字）。',
  '输出格式：{"refers":"这句话指的东西（不超过十五字）","topic":"他这句在聊什么（不超过十字）","aboutMyTask":false,"needClarify":false,"ask":""}',
].join('\n');

function heuristic({ text, prev }) {
  const t = String(text || '').trim();
  const last = String((prev || [])[prev.length - 1] || '').trim();
  // 极短、带代词/省略的话：默认指向他的上一句
  const elliptical = t.length <= 12 || /(这个|那个|它|他|她|那|这|用过|试过|真的|然后呢|为什么|怎么)/.test(t);
  return {
    ok: true,
    refers: last.slice(0, 15),
    topic: last.slice(0, 10),
    aboutMyTask: false,
    needClarify: false,
    ask: '',
    by: 'rule',
    elliptical,
  };
}

function parseJson(text) {
  const s = String(text || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    return JSON.parse(s.slice(i, j + 1));
  } catch {
    return null;
  }
}

export async function handle(msg, ctx = {}) {
  const p = msg.payload || {};
  const text = String(p.text || '');
  const prev = Array.isArray(p.prev) ? p.prev.slice(-4).map((x) => String(x)) : [];
  if (!text) return { ok: false, error: '空输入' };

  const h = heuristic({ text, prev });
  // 不省略的整句（超过十二字且没代词）不值得多花一次模型；工作记忆里记一笔就够
  if (!h.elliptical) return { ...h, by: 'rule-skip' };

  const quiet = String(process.env.BRAIN_QUIET || '') === '1';
  if (quiet) return h;

  const user = [
    prev.length ? `他前几句：${prev.map((x) => `「${x}」`).join(' ')}` : '（他没有前文）',
    `他这一句：「${text}」`,
    '现在判断这句指的是什么。',
  ].join('\n');

  const r = await fastChat(SYS, user, { maxTokens: 160, timeoutMs: 3000 });
  const j = r?.ok ? parseJson(r.text) : null;
  if (!j) return { ...h, by: 'rule-fallback', error: r?.error || 'no-json' };
  return {
    ok: true,
    refers: String(j.refers || '').slice(0, 30),
    topic: String(j.topic || '').slice(0, 20),
    aboutMyTask: !!j.aboutMyTask,
    needClarify: !!j.needClarify,
    ask: String(j.ask || '').slice(0, 40),
    by: 'model',
  };
}
