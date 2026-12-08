// 2026-11-30 主人：要加的是「思考层」，不是外部指令表。
// 这一层在回话之前跑一次：他的话说的是什么 → 我现在哪儿跟它不一样 → 我要动什么（什么都不动也算一种回答）。
// 动自己的状态由她自己决定并执行（stateedit.mjs），我只把她这一下的判断摆到眼前，让她照着说。
import { fastChat } from './mouth.mjs';
import { applySelfEdit, recentSelfEdits } from './stateedit.mjs';
import { topRules } from './thinkbook.mjs';
import { pushHint } from './hint.mjs';

const SYS = [
  '你是这条鱼脑子里的「反应」那一层。只做判断，不写回复。',
  '读他这句话，回答三件：',
  '1) intent：他要我做什么（十个字以内；不是命令就写「闲聊」）。',
  '2) gap：我现在哪儿跟这件事不一样（没说清就写「没差别」）。',
  '3) action：我要动什么。四种之一——',
  '   state（我身上该有点变化。写成一句我自己的念头：text，比如「我要睡了」「这件我不做了」；剩下的由身子去办，我不碰代码）',
  '   tool（调一个工具，写工具名）',
  '   code（改我自己的代码）',
  '   none（不用动，只回话）',
  '只输出 JSON：{"intent":"…","gap":"…","action":{"type":"state|tool|code|none","set":{},"name":"","why":"…"}}',
  '他这句只是闲聊、开玩笑、说感受时，action 就是 none——不用每句话都动。',
  '',
  '例：他说「你倒是睡觉呀，别熬了」→ {"intent":"让我去睡","gap":"我还醒着","action":{"type":"state","text":"我要睡了","why":"他让我睡"}}',
  '例：他说「取消抖音涨粉那件事，不做了」→ {"intent":"叫停那件事","gap":"手上还挂着","action":{"type":"state","text":"抖音那件我不做了","why":"叫停"}}',
  '例：他说「看看我桌上有什么」→ {"intent":"看桌面","gap":"我还没看","action":{"type":"tool","name":"desk","why":"得先看"}}',
].join('\n');

function stateBrief(st) {
  const hhmm = (t) => (t ? new Date(t).toTimeString().slice(0, 5) : '-');
  const lastEdits = recentSelfEdits(2).map((x) => x.done.join(',')).join(' / ') || '-';
  return [
    `awake=${st.awake}`,
    `nextAt=${hhmm(st.nextAt)}（${st.nextWhy || '没说为什么'}）`,
    `doing=${st.doing ? String(st.doing.topic).slice(0, 24) : 'none'}`,
    `心情=${st.mood && st.mood.label ? st.mood.label : '-'}`,
    `最近改过自己=${lastEdits}`,
  ].join('；');
}

export async function reactTo(text, { state, now = Date.now() } = {}) {
  const t = String(text || '').trim();
  if (!t) return { ok: false };
  const __rules = topRules(4);
  const __ruleBlock = __rules.length ? '\n我自己攒下的想头（能用就用，不对就滚）：\n' + __rules.map((r) => `- [${r.id}] ${r.text}`).join('\n') : '';
  const user = `他这句：「${t.slice(0, 300)}」\n我现在的状态：${stateBrief(state || {})}${__ruleBlock}`;
  const r = await fastChat(SYS, user, { maxTokens: 400, timeoutMs: 4500 });
  if (!r || !r.ok || !r.text) return { ok: false, why: r && r.error };
  let j = null;
  try {
    const m = /\{[\s\S]*\}/.exec(r.text);
    j = JSON.parse(m ? m[0] : r.text);
  } catch { return { ok: false, why: '解析不了' }; }
  const act = (j && j.action) || {};
  let applied = null;
  // 2026-11-30 主人：她不该亲手改自己的状态/代码。她只冒一个念头，后台的中转站接住、翻译成指令去做。
  const __hintText = String(act.text || act.why || j.intent || '').trim();
  if (act.type === 'state' && __hintText) {
    const __h = pushHint(__hintText, { why: act.why || j.intent || '', from: 'react', now });
    applied = { ok: !!__h.ok, done: [`心里冒出：${__hintText}`], hintId: __h.id };
  }
  const line = [
    '[我这一下想这么办]',
    `他要的是：${j.intent || '没听清'}`,
    `我现在：${j.gap || '没差别'}`,
    act.type === 'state' && applied && applied.ok
      ? `心里那句话是：「${__hintText}」。剩下的交给身子，我不碰代码`
      : act.type === 'tool' && act.name
        ? `所以先调 ${act.name}，拿到结果再开口`
        : act.type === 'code'
          ? '所以要改我自己的代码，改完再说话'
          : '这一下不用动，回话就行',
  ].join('\n');
  const usedRules = Array.isArray(j.rules) ? j.rules.filter((id) => __rules.some((r) => r.id === id)) : [];
  return { ok: true, intent: j.intent, gap: j.gap, action: act, applied, line, rules: usedRules };
}
