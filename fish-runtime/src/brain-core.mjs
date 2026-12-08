// 2026-11-30 「大脑应该是主干」——把感知、状态、召回收成一处实现。
// 以前：前额叶/前扣带/杏仁核各起一个进程，走 TCP 插在门口；海马召回流在 memory.mjs 里又写了一遍。
// 现在：这一份是唯一实现，进程里的 region 只是薄壳；主干直接在这里串（不再跨进程往返）。
import { fastChat } from './mouth.mjs';
import { loadState, moodNow, tiredness, hoursAwake } from './state.mjs';
import { feelMind, feelBody } from './quiet.mjs';

const SYS = [
  '你在替小鱼做「听话第一秒」的快速判断。只做三件事，不回答、不评论：',
  '1) refers：他这句话在说什么、指什么（十个字以内）。',
  '2) conflict：他是不是在纠正/质疑我上一句说错或答偏了（true/false）。',
  '3) threat：他是不是在**真的冲我发火/嫌弃我**（0~1）。注意：他吐槽自己累/吐槽别人/熟人开玩笑互损，都给 ≤0.2；只有真的冲着我骂或冷脸嫌弃才给 ≥0.55。',
  '只输出一行 JSON：{"refers":"…","conflict":false,"threat":0.1}',
].join('\n');

const CONFLICT_RE = /不是这个|答非所问|你在说(什么|啥)|我问的是|你答的|我说的是|跑题|没听懂|又来了|说了多少遍/;
const THREAT_RE = /闭嘴|废物|蠢|笨死|滚|烦死|别废话|再说一遍试试|你是不是傻|没用的东西/;
const SOFT_RE = /哈哈|笑死|嘿嘿|摸摸|抱抱|乖|辛苦了|谢谢/;
const ELIDE_RE = /^(那|然后|这个|那个|它|他|她|还有|所以|但是|可是)|用过|真的|是吧|对不对|行不行|呢|吗$/;

export function rulePerceive(text) {
  const t = String(text || '');
  let threat = 0.1;
  if (THREAT_RE.test(t)) threat = 0.9;
  else if (/[!！]{2,}|滚|闭嘴/.test(t)) threat = 0.55;
  if (SOFT_RE.test(t)) threat = 0.05;
  const conflict = CONFLICT_RE.test(t);
  const short = t.trim().length <= 12;
  const elide = short || ELIDE_RE.test(t.trim());
  return { refers: '', conflict, threat, needClarify: false, elide, by: 'rule' };
}

// 一次调用出三样；超时就只用规则，绝不让聊天等它。
export async function perceiveCore({ text, prev = [], now = Date.now() }) {
  const base = rulePerceive(text);
  if (!text || String(text).trim().length < 2) return base;
  const ctx = prev.length ? '他上一句：' + String(prev[0]).slice(0, 60) + '\n' : '';
  const t0 = Date.now();
  try {
    const r = await fastChat(SYS, ctx + '他这一句：' + String(text).slice(0, 200), { maxTokens: 300, timeoutMs: 3500 });
    const raw = String(r?.text ?? r ?? '');
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return { ...base, ms: Date.now() - t0 };
    const j = JSON.parse(m[0]);
    return {
      refers: String(j.refers || '').slice(0, 40),
      conflict: j.conflict === true || base.conflict,
      threat: Math.max(0, Math.min(1, Number(j.threat ?? base.threat))),
      needClarify: false,
      elide: base.elide,
      by: 'model',
      ms: Date.now() - t0,
    };
  } catch {
    return { ...base, ms: Date.now() - t0 };
  }
}

// 下丘脑：她这会儿是什么状态（同进程读，不再起一个进程问一遍）。
export function statusCore(state = null, now = Date.now()) {
  const st = state || loadState();
  const m = moodNow(st, now);
  const tier = tiredness(st, now);
  const v = st.vital || {};
  return {
    awake: st.awake !== false,
    mood: { score: m.score, label: m.label },
    tiredness: tier,
    hoursAwake: Math.round(hoursAwake(st, now)),
    vital: { mental: Math.round(Number(v.mental ?? 100)), body: Math.round(Number(v.body ?? 100)) },
    doing: st.doing ? { kind: st.doing.kind, topic: String(st.doing.topic || '').slice(0, 30), leftMin: Math.max(0, Math.round((Number(st.doing.until || 0) - now) / 60000)) } : null,
  };
}

export function statusLine(s) {
  if (!s) return '';
  // 2026-11-30：不给她看仪表盘，只给她「身上什么感觉」。
  const bits = [feelMind(s.vital.mental) + '，' + feelBody(s.vital.body), '心里' + (s.mood.label || '说不清')];
  if (s.tiredness >= 3) bits.push('已经乏了');
  if (s.doing) bits.push('手上正在：' + s.doing.topic + (s.doing.leftMin ? '，还没收手' : ''));
  return '[我这会儿] ' + bits.join('；');
}

// 感知 + 状态 + 召回，一次串起来。召回失败不影响说话。
export async function sense({ text, prev = [], state = null, db = null, now = Date.now(), recallLimit = 6 }) {
  const [per, rec] = await Promise.all([
    perceiveCore({ text, prev, now }),
    (async () => {
      if (!db) return [];
      try {
        const { recall } = await import('./memory.mjs');
        return recall(db, String(text || '').slice(0, 200), { limit: recallLimit, now }) || [];
      } catch { return []; }
    })(),
  ]);
  const st = statusCore(state, now);
  return { per, status: st, recall: rec };
}

export function perceiveVote(per) {
  if (!per) return null;
  if (Number(per.threat) >= 0.7) return { kind: 'rest', weight: 0.8, why: '他这会儿语气不对，先别凑上去干活' };
  if (per.conflict) return { kind: 'think', weight: 0.75, why: '他刚在纠我，先回头想清楚' };
  return null;
}

export function perceiveLine(per) {
  if (!per) return '';
  const bits = [];
  if (per.refers) bits.push('他这句在说：「' + per.refers + '」');
  if (per.conflict) bits.push('他在纠我上一句，先顺着接住');
  if (Number(per.threat) >= 0.55) bits.push('他语气偏重，实话实说别硬呛也别装傻');
  return bits.length ? '（' + bits.join('；') + '）' : '';
}


