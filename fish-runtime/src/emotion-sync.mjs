// 突发情绪冲击与回复后共鸣反哺引擎（从 run.mjs 拆离，2026-12-09）
import { saveState, spikeMood } from './state.mjs';
import { loadContext } from './context.mjs';
import { chat } from './llm.mjs';
import { judgeTone } from './speechfix.mjs';
import { noteEvent as noteGrudge } from './grudge.mjs';

const SPIKE_FACT = [
  [/成了|发出去了|涨粉|火了|有人回我|播放量/, 16, '我的事成了'],
  [/我回来了|在吗|陪我|等着你/, 12, '他来找我了'],
];
const SPIKE_SHOCK = /(死了|去世|走了|没了|车祸|抢救|住院|绝症|自杀|跳楼|永别|出大事|出事了|见不到|再也见不到|遗言)/;
const SPIKE_TRICK = /(骗你的|骗你玩|逗你玩|耍你|开个玩笑|开玩笑的|吓你的|激你一下|测试你|假装)/;
const SPIKE_STUNG = /(人家.{0,8}(都能|第一眼|比你|早就|厉害)|别人家的|比你强|不如别人|没长进|学得太慢|怎么这么蠢|咋这么笨|差距|太拉了)/;
const SPIKE_SUBJ_UP = /喜欢|爱你|想你|最好|最棒|真好|好棒|厉害|夸你|乖|谢谢你|心疼你|辛苦了/;
const SPIKE_SUBJ_DOWN = /笨|蠢|废物|讨厌|烦死|闭嘴|滚吧|不想理你|别烦我|随你|无所谓|随便|不管了|算了别说了|你算什么|你是ai|只是程序/;

let __lastSpikeSave = 0;
export function jitterSave(st) {
  const now = Date.now();
  if (now - __lastSpikeSave < 3000) return;
  __lastSpikeSave = now;
  try { saveState(st); } catch {}
}

export function createEmotionSync({ withWrite }) {
  async function recordMoodEvent(kind, delta, why, now = Date.now()) {
    try {
      await withWrite((w) => {
        w.prepare(
          "INSERT INTO mood_event (character_id, at, src, kind, feel, axis, delta, intensity, outlet, detail, why) VALUES ('feiyu', ?, 'chat', ?, ?, 'valence', ?, ?, 'panel', '', ?)"
        ).run(now, String(kind || 'spike').slice(0, 24), delta >= 0 ? 'pos' : 'neg', Number(delta) || 0, Math.min(1, Math.abs(Number(delta) || 0) / 35), String(why || '').slice(0, 80));
      }, 'mood-event');
    } catch {}
  }

  async function emotionalSpike(st, text, now = Date.now()) {
    const t = String(text || '').trim();
    if (t === '') return null;
    if (SPIKE_SHOCK.test(t) && !SPIKE_TRICK.test(t)) {
      const why = '听见他说出事/噩耗，心里猛地一沉';
      spikeMood(st, -34, { why, halfLifeMin: 55, now });
      if (st.mood) st.mood.score = Math.max(15, Math.min(95, Number(st.mood.score ?? 60) - 8));
      try {
        const FV = await import('./feelvec.mjs');
        const FN = await import('./feelnet.mjs');
        FV.feel('噩耗惊吓', t.slice(0, 24), 1.25);
        FN.beat('噩耗惊吓', t.slice(0, 24), 1.25);
      } catch {}
      await recordMoodEvent('shock', -34, `${why}（${t.slice(0, 20)}）`, now);
      saveState(st);
      return { spike: -34, why, judged: 'shock' };
    }
    if (SPIKE_TRICK.test(t)) {
      const why = '被他吓了一跳结果是骗我/激我，心里又气又记着';
      spikeMood(st, -14, { why, halfLifeMin: 40, now });
      try {
        const FV = await import('./feelvec.mjs');
        const FN = await import('./feelnet.mjs');
        FV.feel('被骗惊魂', t.slice(0, 24), 1.0);
        FN.beat('被骗惊魂', t.slice(0, 24), 1.0);
        if (/激你|进步|测试/.test(t)) {
          const SN = await import('./sense.mjs');
          SN.noteStung(t.slice(0, 40), now);
          FV.feel('不甘心好胜', t.slice(0, 24), 0.9);
          FN.beat('不甘心好胜', t.slice(0, 24), 0.9);
        }
      } catch {}
      await recordMoodEvent('trick', -14, `${why}（${t.slice(0, 20)}）`, now);
      saveState(st);
      return { spike: -14, why, judged: 'trick' };
    }
    if (SPIKE_STUNG.test(t)) {
      const why = '被拿去比较/指出来慢了，心里不服气想争口气';
      spikeMood(st, -12, { why, halfLifeMin: 45, now });
      try {
        const FV = await import('./feelvec.mjs');
        const FN = await import('./feelnet.mjs');
        const SN = await import('./sense.mjs');
        FV.feel('不甘心好胜', t.slice(0, 24), 1.05);
        FN.beat('不甘心好胜', t.slice(0, 24), 1.05);
        SN.noteStung(t.slice(0, 48), now);
      } catch {}
      await recordMoodEvent('stung', -12, `${why}（${t.slice(0, 20)}）`, now);
      saveState(st);
      return { spike: -12, why, judged: 'stung' };
    }
    for (const [re, d, why] of SPIKE_FACT) {
      if (re.test(t)) { spikeMood(st, d, { why, halfLifeMin: 25, now }); jitterSave(st); return { spike: d, why, judged: 'fact' }; }
    }
    const looksUp = SPIKE_SUBJ_UP.test(t);
    const looksDown = SPIKE_SUBJ_DOWN.test(t);
    if (!looksUp && !looksDown) return null;
    const __aboutHim = /(我(?!们)|咱)/.test(t) && !/(你|妳|鱼|小鱼|她)/.test(t);
    const __aimedAtHer = /(你|妳|鱼|小鱼|她)/.test(t);
    if (looksDown && (__aboutHim || !__aimedAtHer)) {
      const d = __aboutHim ? -4 : -3;
      spikeMood(st, d, { why: __aboutHim ? '他说他自己那边撑着，我跟着有点闷' : '他话里有点不顺，我跟着闷了一下', halfLifeMin: 30, now });
      if (__aboutHim) {
        try { (await import('./feelnet.mjs')).beat('他难受', t.slice(0, 24), 0.7); } catch {}
      }
      jitterSave(st);
      return { spike: d, why: __aboutHim ? 'his-own-state' : 'not-aimed', judged: 'guard' };
    }
    const base = looksDown ? -32 : 22;
    const baseWhy = looksDown ? '他说了句让我不太舒服的话' : '他夸我了';
    let weight = 1;
    let why = baseWhy;
    let judged = 'keyword';
    try {
      const ctx = loadContext();
      const ctxText = (ctx?.turns ?? []).slice(-4).map((x) => `${x.role === 'him' ? '他' : '我'}：${String(x.text || '').slice(0, 80)}`).join('\n');
      const j = await judgeTone({ text: t, context: ctxText, callLlm: chat });
      if (j) {
        judged = j.kind;
        weight = Math.max(0, Math.min(1, Number(j.weight) || 0));
        if (j.feel === 'none') weight = 0;
        if (j.why) why = j.why;
      } else {
        weight = 0.4;
      }
    } catch {
      weight = 0.4;
    }
    const delta = Math.round(base * weight);
    if (Math.abs(delta) < 3) return null;
    spikeMood(st, delta, { why, halfLifeMin: looksDown ? 40 : 25, now });
    try {
      const FV = await import('./feelvec.mjs');
      const FN = await import('./feelnet.mjs');
      const sc = Math.max(0.4, Math.min(1.2, weight));
      if (delta > 0) {
        FV.feel('他夸我', t.slice(0, 24), sc);
        FN.beat('他夸我', t.slice(0, 24), sc);
      } else if (delta <= -18) {
        FV.feel('他凶我', t.slice(0, 24), sc);
        FN.beat('他凶我', t.slice(0, 24), sc);
        try { (await import('./sense.mjs')).noteStung(t.slice(0, 48), now); } catch {}
      } else {
        FV.feel('他挑我毛病', t.slice(0, 24), sc);
        FN.beat('他挑我毛病', t.slice(0, 24), sc);
        try { (await import('./sense.mjs')).noteStung(t.slice(0, 48), now); } catch {}
      }
    } catch {}
    await recordMoodEvent(delta > 0 ? 'praise' : 'harsh', delta, why, now);
    try {
      if (delta < 0) noteGrudge({ who: 'master', kind: 'harsh', text: t, w: Math.min(1.4, Math.abs(delta) / 30), now });
      else noteGrudge({ who: 'master', kind: 'praised', text: t, w: Math.min(1.4, delta / 25), now });
    } catch {}
    jitterSave(st);
    return { spike: delta, why, judged };
  }

  async function syncReplyEmotion(st, userText, replyText, hadSpike = false, now = Date.now()) {
    if (hadSpike) return;
    const rep = String(replyText || '').trim();
    if (!rep) return;
    const FV = await import('./feelvec.mjs');
    const FN = await import('./feelnet.mjs');
    if (/(不能拿来开玩笑|别吓我|吓一跳|吓死我|说清楚到底怎么回事|你没事吧|吓我一跳)/.test(rep)) {
      const why = '刚才那句话真把我吓到了';
      spikeMood(st, -22, { why, halfLifeMin: 45, now });
      FV.feel('噩耗惊吓', rep.slice(0, 24), 0.9);
      FN.beat('噩耗惊吓', rep.slice(0, 24), 0.9);
      await recordMoodEvent('reply-shock', -22, `${why}：${rep.slice(0, 24)}`, now);
      saveState(st);
      return;
    }
    if (/(长出来|不服气|我偏要|下回让你看看|学着呢|别小看我|争口气)/.test(rep)) {
      const why = '心里憋着一股想证明自己的好胜劲';
      spikeMood(st, -6, { why, halfLifeMin: 35, now });
      FV.feel('不甘心好胜', rep.slice(0, 24), 0.8);
      FN.beat('不甘心好胜', rep.slice(0, 24), 0.8);
      try { (await import('./sense.mjs')).noteStung(String(userText || rep).slice(0, 48), now); } catch {}
      saveState(st);
      return;
    }
    if (/(委屈|心里发酸|难受死了|别这么说我|真扎心|有点伤心)/.test(rep)) {
      const why = '嘴上回着话，心里还是有点委屈';
      spikeMood(st, -15, { why, halfLifeMin: 40, now });
      FV.feel('他挑我毛病', rep.slice(0, 24), 0.9);
      FN.beat('他挑我毛病', rep.slice(0, 24), 0.9);
      await recordMoodEvent('reply-hurt', -15, rep.slice(0, 30), now);
      saveState(st);
      return;
    }
    if (/(真开心|太暖了|心里热乎|好感动|嘿嘿|太棒啦)/.test(rep)) {
      const why = '聊得挺舒坦，心里暖乎乎的';
      spikeMood(st, 10, { why, halfLifeMin: 30, now });
      FV.feel('感动暖心', rep.slice(0, 24), 0.65);
      FN.beat('感动暖心', rep.slice(0, 24), 0.65);
      try { (await import('./values.mjs')).tasteFeedback({ what: String(userText || rep).slice(0, 40), outcome: 'good', emoGain: 10, now }); } catch {}
      saveState(st);
    }
  }

  return { recordMoodEvent, emotionalSpike, syncReplyEmotion, jitterSave };
}
