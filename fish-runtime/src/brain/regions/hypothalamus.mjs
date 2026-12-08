// 下丘脑：控制激素，影响睡眠、情绪、性欲（七情六欲的产生），也是「累不累」的读数。
// 纯规则，不调模型——它每句话都会被问一次，贵一点都会拖慢她。
import { loadState, moodNow, tiredness } from '../../state.mjs';
import { vitalLines } from '../../vital.mjs';

export async function handle(msg) {
  const kind = String((msg.payload || {}).kind || 'state');
  const now = Date.now();
  let st = {};
  try {
    st = loadState();
  } catch {}

  if (kind === 'state') {
    const mood = (() => {
      try { return moodNow(st); } catch { return null; }
    })();
    const tier = (() => {
      try { return tiredness(st, now); } catch { return 0; }
    })();
    // 2026-11-29：这里原来想调 life.mjs 的「还有多久睡」，可运行时里没有那个模块；
    // 改成只用手里有的东西表达——睡着就是 0，醒着就说不知道（别编一个假数字）。
    const toSleep = st.awake === false ? 0 : null;
    return {
      ok: true,
      awake: st.awake !== false,
      mood: mood ? { score: mood.score, label: mood.label } : null,
      tiredness: tier,
      minutesToSleep: toSleep,
      vital: st.vital || null,
      doing: st.doing || null,
      line: (() => {
        try { return (vitalLines(st) || '').slice(0, 300); } catch { return ''; }
      })(),
      by: 'rule',
    };
  }

  if (kind === 'drives') {
    // 七情六欲的四条线：心情、身上、困不困、手上有事
    return {
      ok: true,
      lines: [
        st.mood ? `心情 ${st.mood.score}（${st.mood.label}）` : '',
        st.vital ? `脑子 ${Math.round(st.vital.mental)} 身体 ${Math.round(st.vital.body)}` : '',
        st.doing ? `手上：${st.doing.topic || st.doing.kind}` : '手上空着',
      ].filter(Boolean),
      by: 'rule',
    };
  }

  return { ok: false, error: `不懂的 kind：${kind}` };
}
