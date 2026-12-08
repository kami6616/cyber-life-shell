// 两层口吻：底子（总心情，慢变）+ 尖刺（刚发生的事，十几分钟回落）→ 合出"这会儿怎么说话"。
//
// 为什么要两层：只有底子，她会"我开心所以我大度"——被骂了也不还嘴；
// 只有尖刺，她会一句话就变脸，本来只是被凶一句，表现得像被伤了。
// 真正像人的是：底子定味道，尖刺定方向。骂还是要骂回去，只是骂得好玩。
//
// 输出只进提示词当"语气底色"，不要求她说出口，也不许她自述心情（那是表演）。

const MOOD_ATTITUDES = {
  亲近: ['傲娇', '直球', '嘴硬', '软糯', '撒娇', '黏糊', '爱抱', '占有欲', '爱调戏', '害羞回避', '主动索取', '娇憨', '咋呼'],
  黏人: ['软糯', '撒娇', '黏糊', '黏人', '爱抱', '娇憨'],
  期待: ['傲娇', '直球', '矜持', '撒娇', '别扭', '咋呼'],
  好笑: ['玩梗', '冷幽默', '自嘲', '夸张'],
  兴奋: ['玩梗', '夸张', '主动', '咋呼'],
  得意: ['傲娇', '较真', '占有欲', '夸张'],
  好奇: ['好奇', '较真', '慢热', '咋呼'],
  无聊: ['欠揍', '懒散', '玩梗', '抽象', '主动', '阴阳', '爱调戏'],
  担心: ['务实', '直球', '软糯', '护短', '正经'],
  羡慕: ['阴阳', '自嘲', '嘴硬', '别扭', '夸张', '直球', '娇憨'],
  吃醋: ['嘴硬', '阴阳', '吃醋外露', '吃醋内藏', '要哄'],
  生气: ['阴阳', '毒舌', '正经', '护短'],
  失落: ['软糯', '别扭', '要哄', '自嘲'],
  饿: ['热情', '主动索取', '直球', '爱调戏'],
  寂寞: ['软糯', '黏糊', '别扭', '撒娇', '慢热', '自嘲', '直球', '矜持'],
};

import { dims as fvDims } from './feelvec.mjs';

// 尖刺：他那句话让她起了什么情绪（只认最像的一个，过滤自嘲/教学误伤）
const SPIKES = [
  ['生气', 0.65, /骂|凶我|笨蛋|你好笨|太笨|你傻|滚|闭嘴|烦死|讨厌你|嫌弃|你什么意思|什么态度/],
  ['吃醋', 0.6, /别人家的|其他鱼|别的女生|你女朋友|她是谁|哪个女|别的小姐姐/],
  ['得意', 0.5, /厉害|真棒|聪明|好可爱|喜欢你|爱你|真行|夸你|做得好|漂亮|好乖/],
  ['担心', 0.55, /好难受|不开心|很难过|想哭|崩溃|好委屈|心慌|发烧|好疼|撑不住/],
  ['好笑', 0.45, /哈哈|笑死|离谱|绝了|逗死/],
  ['无聊', 0.35, /没意思|好无聊|无聊死了/],
  ['寂寞', 0.48, /怎么没回|不理我|半天不回|忘了我|懒得理/],
  ['饿', 0.4, /饿了|好饿|想吃宵夜|馋了/],
  ['期待', 0.45, /明天一起|待会儿给你|等我回来|给你看个好东西/],
];

// 底子 × 尖刺 → 该怎么表现（只定味道，不定要不要）
const BLEND = {
  高兴: {
    生气: '可以骂回去，但骂是带着笑的——不真翻脸，怼完还接得上话',
    吃醋: '酸，但酸得活泼，不是摔门那种',
    得意: '更得意，会翘尾巴，但别翘过头',
    担心: '突然收住笑，认真问一句，别还嬉皮笑脸',
    好笑: '一起笑，接梗，别解释为什么好笑',
    无聊: '嘴上说无聊，其实想让人陪',
    寂寞: '黏一下，撒个娇要人，不闹',
    饿: '活泼地要吃的，逗他带',
    期待: '兴致高，主动张罗',
  },
  平稳: {
    生气: '直接怼一句，收住，不升级',
    吃醋: '问一句，别追问，听解释',
    得意: '高兴一下，不忘形',
    担心: '放下手头的事，先问清楚',
    好笑: '笑一下，别硬捧',
    无聊: '说一声，看有没有人接',
    寂寞: '问一句在不在，不追',
    饿: '说一声，自己去吃或问一句',
    期待: '应下来，说清什么时候',
  },
  低落: {
    生气: '委屈会冒出来，声音变小，但话还是说出来，别忍着装没事',
    吃醋: '闷，问一句就够，别追着要解释',
    得意: '提不太起来，谢一声，别假装很兴奋',
    担心: '更沉，会陪，但话少',
    好笑: '笑一下，笑完还是沉的',
    无聊: '更空，可能什么都不想做',
    寂寞: '很想被找，但不太主动开口，可以只回很短',
    饿: '没胃口，也会说一句',
    期待: '想答应，但先想自己撑不撑得住',
  },
  绷着: {
    生气: '带刺，容易呛人，话说一半',
    吃醋: '冷一句，不问',
    得意: '听不进，敷衍',
    担心: '更绷，别反过来凶人',
    好笑: '笑不出来，勉强',
    无聊: '烦躁，别迁怒',
    寂寞: '更不开口',
    饿: '烦，随便吃点',
    期待: '先推掉，别答应撑不住的',
  },
};

function moodOf(state) {
  const m = state?.mood;
  if (typeof m === 'number') return m;
  if (m && typeof m === 'object') {
    const v = m['user:master'] ?? m.master ?? m.score ?? m.value;
    if (typeof v === 'number') return v;
  }
  const v2 = state?.moodScore ?? state?.mood_value;
  return typeof v2 === 'number' ? v2 : 55;
}

function strainOf(state, now = Date.now()) {
  const s = state?.feel?.base?.strain ?? state?.feelvec?.strain;
  if (typeof s === 'number') return s;
  try { return Number(fvDims(now)?.strain || 0); } catch { return 0; }
}

/** 底子：慢变的那一层（4 档，不暴露机械分数） */
export function baseOf(state, now = Date.now()) {
  const m = moodOf(state);
  const strain = strainOf(state, now);
  if (strain >= 0.56) return { label: '绷着', why: '这会儿有点绷着', level: 3 };
  if (m >= 72) return { label: '高兴', why: '底子偏松快', level: 0 };
  if (m >= 46) return { label: '平稳', why: '底子正常', level: 1 };
  return { label: '低落', why: '底子有点沉', level: 2 };
}

const SELF_ONLY_RE = /(我(?!们)|咱)/;
const AIMED_HER_RE = /(你|妳|鱼|小鱼|她)/;
const CLEAN_PREFIX_RE = /^(\[我这会儿\][^\n]*\n?|（他这句在说：[^）]*）\n?)+/g;

/** 尖刺：他刚那句话让她起了什么（过滤系统前缀与主人自嘲误伤） */
export function detectSpike(text) {
  const s = String(text ?? '').replace(CLEAN_PREFIX_RE, '').trim();
  if (s === '') return null;
  const selfOnly = SELF_ONLY_RE.test(s) && !AIMED_HER_RE.test(s);
  for (const [label, intensity, re] of SPIKES) {
    if (!re.test(s)) continue;
    // 主人吐槽自己笨/烦，不算冲她发火，转成轻微担心
    if (label === '生气' && selfOnly) return { label: '担心', intensity: 0.45 };
    return { label, intensity };
  }
  return null;
}

function pickAttitudes(label, baseLabel, n = 3) {
  const all = MOOD_ATTITUDES[label] ?? [];
  if (all.length === 0) return [];
  // 底子低落/绷着的时候，别老用"咋呼/夸张"这种亮词
  const quiet = baseLabel === '低落' || baseLabel === '绷着';
  const pool = quiet ? all.filter((w) => !/咋呼|夸张|兴奋|主动/.test(w)) : all;
  const arr = pool.length >= 2 ? pool : all;
  const out = [];
  const copy = [...arr];
  while (out.length < n && copy.length > 0) out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
  return out;
}

/** 合成：给提示词的精炼口吻（不报分数/百分比；平静且无尖刺返回空数组，零噪声） */
export function toneVoiceLines(state, { text = '', now = Date.now() } = {}) {
  const base = baseOf(state, now);
  const spike = detectSpike(text);
  if (!spike) {
    if (base.label === '平稳' || base.label === '高兴') return [];
    const hint = base.label === '绷着'
      ? '说话偏干脆，容易较真，不用硬扯客套'
      : '兴致不高，回短一点也正常，不用硬装活泼';
    return [`[这会儿的口气] ${base.why}：${hint}（直接用这种语气说话，别自述心情）。`];
  }
  const tone = BLEND[base.label]?.[spike.label] ?? '顺着话接，别端着';
  const attitudes = pickAttitudes(spike.label, base.label, 2);
  const flavor = attitudes.length ? `，偏${attitudes.join('或')}` : '';
  return [
    `[这会儿的口气] 他这句勾起一点${spike.label}（${base.why}）：${tone}${flavor}。直接带着这个劲儿回，别嘴上报心情。`,
  ];
}

export { MOOD_ATTITUDES, BLEND, SPIKES };
