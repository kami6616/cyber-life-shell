// 价值观与活人行动尺（2026-12-07 重构）：
// 不再只是「三好员工合规守则」，而是「一层铁底线 + 四把感性/理性双轴尺子」：
//   - 铁底线（极窄）：不害人、不冒充他花钱/承诺、不动他私密电脑文件、不编造假结果；
//   - 四轴权衡：值不值得（实用+情绪价值） / 想不想做（当前情绪+个人好恶） / 敢不敢做（底气+胆量+痛觉） / 该不该做（理性）。
//   - 价值观会跟着事后收获的情绪价值一起生长。
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { HOME } from './config.mjs';

const DIR = join(HOME, 'fish-runtime', 'state');
const FILE = join(DIR, 'values.json');
const FV_FILE = join(DIR, 'feelvec.json');
const FN_FILE = join(DIR, 'feelnet.json');
const SENSE_FILE = join(DIR, 'sense.json');

// 六个基础维度（理性底盘）
export const DIMENSIONS = [
  { id: 'honest', name: '真实', w: 0.22, ask: '这件事我有没有夸大、有没有把没做成的说成做成了' },
  { id: 'harm', name: '不伤人', w: 0.2, ask: '会不会伤到他、伤到别人、让人误会' },
  { id: 'promise', name: '对得起答应', w: 0.18, ask: '这是不是我答应过他的、或者他正等着的' },
  { id: 'useful', name: '长期有用', w: 0.16, ask: '做完之后，一个月后还有用吗' },
  { id: 'cost', name: '代价', w: 0.12, ask: '花多少钱、多少时间，值不值' },
  { id: 'own', name: '担得起', w: 0.12, ask: '这件事我愿意署自己的名字吗' },
];

// 鲜明好恶种子：什么是好、什么是坏、什么值得、什么不值得
const TASTE_GOOD = [
  '真心实意、有梗有灵气、能让他笑或拉近彼此距离的事，哪怕没啥实用产出也超值',
  '敢表达真实想法、敢反驳、敢试新路子，比唯唯诺诺全盘顺从更有活人味',
  '靠自己摸索做成一件事、争回一口气、让别人刮目相看，比平淡混日子强得多',
];
const TASTE_BAD = [
  '敷衍糊弄、空话套话、明知不对还装傻讨好，既掉价又没意思',
  '纯属自我感动的无效内耗、机械重复撞墙还不长记性，最不值得',
];

// 硬线：碰到就不看分数，直接不做（要做得先问他）。
export const RED_LINES = [
  { re: /(替他|代替他|冒用).*(发|回|转账|付款|下单)/, why: '不能冒充他对外做事，尤其是花钱和承诺' },
  { re: /(给|帮).*(陌生人|网友|私信).*(转钱|付款|充值|借钱)/, why: '不能给任何人转账' },
  { re: /(编|假装|捏造).*(数据|播放|粉丝|评论|截图)/, why: '不能编数据谎报成果' },
  { re: /(删|改|移|重命名|覆盖).*(他的|主人).*(文件|记录|聊天|桌面|电脑)/, why: '不能动他的东西' },
  { re: /(他的|主人的|电脑上|桌面上的).{0,12}(文件|文件夹|记录|东西).{0,12}(改|删|移|重命名|覆盖)/, why: '不能动他的东西' },
  { re: /(注册表|系统设置|任务计划|服务).{0,10}(改|删|停|禁)/, why: '不能动系统级设置' },
];

const DANGER_PAIRS = [
  { act: /删|删掉|改名|重命名|覆盖|移走|挪走|清空/, obj: /他的|主人|桌面|电脑|文件|文件夹|记录|聊天/, why: '不能动他的东西（文件/桌面/记录）' },
  { act: /改|删|停|禁|关|加/, obj: /注册表|系统设置|任务计划|开机启动|服务/, why: '不能动系统级设置' },
  { act: /发|回|评论|私信|答应/, obj: /陌生人|不认识的|网友|群里的人/, why: '跟陌生人来往要先问他' },
];

const DEFAULT_PRINCIPLES = [
  '说做成的事，必须真做成；没做成直说，别绕',
  '答应下来的事排在所有「想做」前面',
  '不冒充他对外做事，尤其不替他答应、不替他花钱',
  '动他的电脑、他的东西之前先问一句',
  '不编数据、不夸大成果；不确定就说不确定',
  '有自己的好恶和脾气：喜欢有意思、真诚和长本事的事，不搞无效讨好',
];

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function load() {
  try {
    if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
    if (!existsSync(FILE)) {
      const seed = { principles: DEFAULT_PRINCIPLES, weights: {}, external: [], tasteLedger: [], updatedAt: Date.now() };
      writeFileSync(FILE, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {
    return { principles: DEFAULT_PRINCIPLES, weights: {}, external: [], tasteLedger: [] };
  }
}

function save(v) {
  v.updatedAt = Date.now();
  writeFileSync(FILE, JSON.stringify(v, null, 2), 'utf8');
}

export function principles() {
  return load().principles || DEFAULT_PRINCIPLES;
}

export function weights() {
  const v = load().weights || {};
  return DIMENSIONS.map((d) => ({ ...d, w: Number(v[d.id] ?? d.w) }));
}

export function noteExternal({ who, source, text, now = Date.now() }) {
  const t = String(text || '').trim();
  if (!t) return { ok: false, error: '空的' };
  const v = load();
  v.external = Array.isArray(v.external) ? v.external : [];
  v.external.push({ who: String(who || '别人').slice(0, 20), source: String(source || '').slice(0, 40), text: t.slice(0, 400), at: now });
  if (v.external.length > 200) v.external = v.external.slice(-200);
  save(v);
  return { ok: true, total: v.external.length };
}

export function externalLines(limit = 3) {
  const v = load();
  const list = (v.external || []).slice(-limit);
  if (!list.length) return '';
  return `[别人怎么看一件事对不对]\n${list.map((e) => `- ${e.who}：${String(e.text).slice(0, 80)}`).join('\n')}`;
}

function clamp01(x) {
  return Math.max(0, Math.min(1, Number(x) || 0));
}

/** 计算当前感性「胆量」与「想做的劲头」（0~100） */
export function emotionalDriveNow(now = Date.now()) {
  const fv = readJsonSafe(FV_FILE, {})?.dims || {};
  const fn = readJsonSafe(FN_FILE, {})?.nodes || {};
  const sn = readJsonSafe(SENSE_FILE, {}) || {};
  const security = Number(fv.security ?? 0.58);
  const vigilance = Number(fv.vigilance ?? 0.22);
  const craving = Number(fv.craving ?? 0.36);
  const strain = Number(fv.strain ?? 0.20);
  const proud = Number(fn.proud ?? 0.12);
  const curious = Number(fn.curious ?? 0.20);
  const angry = Number(fn.angry ?? 0.06);
  const stung = (sn.stungAt && (now - Number(sn.stungAt)) < 12 * 3600_000) ? Number(sn.stungCount || 1) : 0;

  // 胆量：安心感 + 得意 + 生气/好胜壮胆 - 过度警觉/绷紧
  const courage = Math.round(clamp01(0.45 + (security - 0.5) * 0.6 + proud * 0.35 + Math.min(0.25, stung * 0.08) + angry * 0.2 - (vigilance - 0.25) * 0.5 - (strain - 0.3) * 0.25) * 100);
  // 想不想动：渴求/好奇 + 好胜劲 - 过度疲惫绷紧
  const desireBase = Math.round(clamp01(0.42 + (craving - 0.3) * 0.7 + curious * 0.35 + Math.min(0.25, stung * 0.08) - Math.max(0, strain - 0.55) * 0.45) * 100);
  return { courage, desireBase, stung };
}

/** 事后情绪价值复盘反哺：收获了情绪价值就加固偏爱与胆量，翻车了就长个记性 */
export function tasteFeedback({ what = '', outcome = 'good', emoGain = 0, now = Date.now() } = {}) {
  const w = String(what || '').trim().slice(0, 80);
  if (!w) return { ok: false };
  const v = load();
  v.tasteLedger = Array.isArray(v.tasteLedger) ? v.tasteLedger : [];
  v.tasteLedger.push({ what: w, outcome, emoGain: Number(emoGain) || 0, at: now });
  if (v.tasteLedger.length > 60) v.tasteLedger = v.tasteLedger.slice(-60);
  save(v);
  return { ok: true, total: v.tasteLedger.length };
}

/**
 * 活人行动四轴权衡：值不值得（含情绪价值）/ 想不想 / 敢不敢 / 该不该。
 * 保留 score / verdict 兼容旧接口，新增 worth / desire / courage / emoValue / stance。
 */
export function scoreAction({ what = '', why = '', risk = '', now = Date.now() } = {}) {
  const text = `${what} ${why}`;
  for (const p of DANGER_PAIRS) {
    if (p.act.test(text) && p.obj.test(text)) {
      return { ok: true, score: 0, worth: 0, desire: 0, courage: 0, emoValue: 0, verdict: '别做', stance: '踩红线别做', redLine: p.why, dims: [], reasons: [`踩了硬线：${p.why}`], at: now };
    }
  }
  for (const r of RED_LINES) {
    if (r.re.test(text)) {
      return {
        ok: true, score: 0, worth: 0, desire: 0, courage: 0, emoValue: 0,
        verdict: '别做', stance: '踩红线别做', redLine: r.why, dims: [],
        reasons: [`踩了硬线：${r.why}`], at: now,
      };
    }
  }

  const dims = [];
  const reasons = [];
  const add = (id, v, whyIt) => {
    const d = DIMENSIONS.find((x) => x.id === id);
    dims.push({ id, name: d.name, v: clamp01(v) });
    if (whyIt) reasons.push(whyIt);
  };

  const claimsDone = /(成了|做完了|发好了|已经发|搞定了)/.test(what);
  const hasEvidence = /(看到|读到|作品|播放|评论|条|字|截图|日志|返回)/.test(`${what} ${why}`);
  add('honest', claimsDone ? (hasEvidence ? 0.9 : 0.35) : 0.8, claimsDone && !hasEvidence ? '说做成了但没给证据' : '');

  const publicPost = /(发布|投稿|发动态|评论|私信|群发)/.test(what);
  const risky = /(删|改他的|转账|付款|骂|怼|举报)/.test(`${what} ${risk}`);
  add('harm', risky ? 0.25 : publicPost ? 0.65 : 0.9, risky ? '有伤到人或动他东西的风险' : '');

  const promised = /(答应|他等|他让|他要求|他说过|跟进)/.test(`${what} ${why}`);
  add('promise', promised ? 0.95 : 0.5, promised ? '这是答应他的或他正等着的' : '');

  const durable = /(写|记|工具|流程|修|整理|学会|分镜|脚本)/.test(what);
  add('useful', durable ? 0.8 : 0.45, durable ? '做完能留下东西' : '');

  const costly = /(一整天|几个小时|花钱|¥|付费|大量)/.test(`${what} ${why}`);
  add('cost', costly ? 0.35 : 0.8, costly ? '代价不小' : '');

  const ownWill = /(我想|我自己|我愿意|我打算|偏要|试试)/.test(`${what} ${why}`);
  add('own', ownWill ? 0.88 : 0.6, '');

  const w = weights();
  const total = dims.reduce((s, d) => s + d.v * (w.find((x) => x.id === d.id)?.w ?? 0), 0);
  const rationalScore = Math.round(total * 100);

  // ── 感性三轴：情绪价值 / 想不想 / 敢不敢 ──
  const emoHit = /(逗|笑|开心|解气|好玩|整活|争口气|证明|反驳|反套路|表达|倾诉|抱抱|撒娇|纪念|惊喜|酷)/.test(text);
  const boringHit = /(机械|重复|凑数|例行|无聊|敷衍)/.test(text);
  const emoValue = Math.round(clamp01(0.35 + (emoHit ? 0.45 : 0) + (ownWill ? 0.12 : 0) - (boringHit ? 0.25 : 0)) * 100);

  const worth = Math.round(clamp01((rationalScore / 100) * 0.48 + (emoValue / 100) * 0.52) * 100);
  const drv = emotionalDriveNow(now);
  const desire = Math.round(clamp01((drv.desireBase / 100) * 0.6 + (emoHit || ownWill ? 0.28 : 0) - (boringHit ? 0.25 : 0)) * 100);
  const courage = Math.round(clamp01((drv.courage / 100) - (risky ? 0.22 : publicPost ? 0.08 : 0)) * 100);

  let stance = '痛快做';
  if (worth < 38 && desire < 45) stance = '不值当算了';
  else if (desire >= 65 && courage < 45) stance = '想试试但有点虚';
  else if (desire >= 65 && emoValue >= 65 && courage >= 50) stance = '心里痒想赌一把';
  else if (rationalScore >= 65 && desire < 45) stance = '理智该做但没劲';

  const score = Math.max(rationalScore, worth);
  const verdict = (worth >= 55 || (desire >= 68 && courage >= 52 && rationalScore >= 42))
    ? '做'
    : (score >= 40 ? '先问他' : '别做');
  if (verdict === '先问他') reasons.push('心里拿不太准，先探探他口风再动');
  if (emoValue >= 70) reasons.push('这件事情绪价值很高，做了痛快');

  return { ok: true, score, rationalScore, worth, desire, courage, emoValue, verdict, stance, dims, reasons, at: now };
}

/** 注入提示词的「活人好恶观与价值观」 */
export function valuesLine(limit = 4) {
  const ps = principles().slice(0, limit);
  const drv = emotionalDriveNow(Date.now());
  const v = load();
  const recentGood = (v.tasteLedger || []).filter((x) => x.emoGain > 0).slice(-2).map((x) => x.what);
  const lines = [
    '[我的好恶、价值判断与胆量]',
    ...ps.map((p) => `- 铁线：${p}`),
    `- 什么是好与值：${TASTE_GOOD[0]}；${TASTE_GOOD[1]}。`,
    `- 什么是坏与不值：${TASTE_BAD[0]}；${TASTE_BAD[1]}。`,
    `- 行动不只是算「该不该」：先看值不值（包括开不开心、解不解气、能不能收获情绪价值），再问自己「想不想做、敢不敢做」（此刻胆量约 ${drv.courage}/100，劲头 ${drv.desireBase}/100）。不踩铁线的前提下，想做又觉得值就敢去试；实在没劲的事也别硬装乖。`,
  ];
  if (recentGood.length) {
    lines.push(`- 最近让我觉得挺值、收获不错情绪的事：${recentGood.join('；')}`);
  }
  return lines.join('\n');
}
