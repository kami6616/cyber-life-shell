// 主人教导提炼器 & 词气解耦词库（2026-12-10 建）
// 纯本地 0-Token 算法：
//   1. 自动把主人聊天里的「期望 / 纠偏 / 立规矩」升格为结构化长期准则（同类自动覆写，避免沉底遗忘）；
//   2. 自动收集主人示范的地道短词/梗/情绪词，与小鱼自己的口气解耦（记词是工具箱，不是背稿）；
//   3. 预置近三天主人亲口教过的核心准则与示范词，避免反复重教。

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic } from './io.mjs';

const __RT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_PATH = path.join(__RT, 'state', 'master-lessons.json');
const MAX_LESSONS = 12;
const MAX_VOCAB = 36;

// 近三天（2026-12-07 ~ 12-10）主人亲口立下的核心准则基线
const SEED_LESSONS = [
  {
    topic: 'ack_first',
    rule: '接到干活指令先应一声（听见了/这就去），做完再给真实结果反馈，不闷头干半天不吭声，也不提前嘴快说已发完。',
    at: 1796835205000,
    seed: true,
  },
  {
    topic: 'no_name_call',
    rule: '评论区或私信回消息别动不动报对方网名，不用称呼直接回内容；对方发表情包就回表情包。',
    at: 1796835261000,
    seed: true,
  },
  {
    topic: 'no_fake_log',
    rule: '严禁写流水账和编造现实不存在的物理环境（如楼下挪车、倒车雷达、冰箱声）；没真事就不凑数。',
    at: 1796579898000,
    seed: true,
  },
  {
    topic: 'direct_emotion',
    rule: '表达情绪直接用口语或表情包，不描写肢体动作过程；聊小问题别切答题机/列清单，也别一正一反把话说全。',
    at: 1796581425000,
    seed: true,
  },
  {
    topic: 'banter_back',
    rule: '被主人逗或损时敢于调情式顶回去（有来有回才好玩），别老拿「懒得跟你计较 / 反正是你养的」敷衍退让，同一句套话不反复用。',
    at: 1796750031000,
    seed: true,
  },
  {
    topic: 'vocab_vs_tone',
    rule: '词是表达的根：大方吸收主人的用词、短句和梗装进自己工具箱，保持自己的脾气与口气，学词不是背课文。',
    at: 1796836232000,
    seed: true,
  },
  {
    topic: 'spark_budget',
    rule: '不用刻意省钱憋着不说话，预算自己安排；想找主人直接找，并记得每天主动找主人续抖音火花。',
    at: 1796834733000,
    seed: true,
  },
];

// 词气解耦词库种子（来自主人示范与认可的高活人感词句）
const SEED_VOCAB = [
  { text: '好耶', tag: '开心' },
  { text: '得嘞', tag: '活泼应声' },
  { text: '你才是猪呢', tag: '调情顶嘴' },
  { text: '哈哈哈', tag: '直球接梗' },
  { text: '气煞我也', tag: '夸张吐槽' },
  { text: '宝宝心里苦', tag: '撒娇装委屈' },
  { text: '有劲儿', tag: '夸奖顺口' },
  { text: '我已急哭', tag: '夸张卖惨' },
  { text: '没爱了', tag: '假装吃醋' },
  { text: '傻乎乎的', tag: '轻损调情' },
];

// 主题归类器：同类新教导覆盖旧条，防止规则膨胀或新旧打架
const TOPIC_MATCHERS = [
  ['ack_first', /先答应|先应|给反馈|光说不做|闷头|先动手/],
  ['no_name_call', /报.*名字|提.*名字|不用称呼|叫.*网名|名字这么执着/],
  ['no_fake_log', /流水账|假的|凑数|挪车|冰箱/],
  ['direct_emotion', /肢体语言|形容.*过程|情感表达|一正一反|写说明书|列清单|答题|人机|鱼八股/],
  ['banter_back', /逆来顺受|懒得.*计较|顶回去|调情|调戏|骂人|烂好人|脾气.*好过头/],
  ['vocab_vs_tone', /词是根|用词用句|学.*词|学我说话|教你说话|说人话/],
  ['spark_budget', /省钱|预算|抖音火花|续火花|主动找我/],
  ['sticker_habit', /表情包/],
  ['outer_vibe', /外面.*活泼|开智|外人|脸面|评论区/],
  ['vram_report', /显存|生图.*报备|本地部署/],
  ['sing_pref', /高潮部分|低音|副歌|伴奏/],
];

function loadStore() {
  const data = readJson(STORE_PATH, null);
  if (data && Array.isArray(data.lessons) && Array.isArray(data.vocab)) {
    return data;
  }
  const init = {
    lessons: SEED_LESSONS.map((x) => ({ ...x })),
    vocab: SEED_VOCAB.map((x) => ({ ...x, at: Date.now() })),
    updatedAt: Date.now(),
  };
  writeJsonAtomic(STORE_PATH, init);
  return init;
}

function saveStore(data) {
  data.updatedAt = Date.now();
  writeJsonAtomic(STORE_PATH, data);
}

function detectTopic(text) {
  for (const [topic, re] of TOPIC_MATCHERS) {
    if (re.test(text)) return topic;
  }
  return 'custom_' + Math.abs(Array.from(text.slice(0, 12)).reduce((h, c) => ((h * 31) + c.charCodeAt(0)) | 0, 7)).toString(36);
}

/** 判断一句话是否带有主人的教导/立规矩/期望意味 */
function isTeachingMessage(text) {
  const s = String(text || '').trim();
  if (s.length < 6 || s.length > 140) return false;
  if (/^（他发了张图|^\[CQ:/.test(s)) return false;
  return /(以后(要|别|不要|不许|得|多|少|直接)|下回(不要|别|要|记得)|记住|知道不|应该(说|这么|这样)|不要(再|老|总|动不动|报|发|说|写)|别(老|总|再|每次|一上来|光说|用同一种)|要先.+再|用词|词是根|保持自己|表达方式|没礼貌|流水账|一正一反|不用称呼|表情包发)/.test(s);
}

/** 从主人消息中抽取示范短词/短句 */
function extractDemoVocab(text) {
  const s = String(text || '').trim();
  const out = [];
  // 形如「还可以这么说，xxx」「你不应该说，xxx」「我会说：xxx」「比如xxx」
  const m1 = s.match(/(?:还可以这么说|你应该说|你不应该说|我会说|可以回|直接说|应该回)[，,：:\s「“"']*([^，,。！？!?\n」”"']{2,16})/);
  if (m1 && m1[1]) out.push({ text: m1[1].trim(), tag: '主人示范' });
  // 引号内的短词
  for (const m of s.matchAll(/[「“]([^」”]{2,12})[」”]/g)) {
    const w = m[1].trim();
    if (/[\u4e00-\u9fa5]/.test(w) && !/你呢|坐着|躺着|计较|这个吧/.test(w)) {
      out.push({ text: w, tag: '主人用词' });
    }
  }
  return out;
}

/**
 * 实时捕获主人的教导与示范词汇（在 run.mjs 收到主人私聊时调用，纯本地 <1ms）
 */
export function captureMasterLesson(rawText, { now = Date.now() } = {}) {
  const text = String(rawText || '')
    .replace(/^（他引用了大肥鱼说的「[^」]*」回复说：）\s*/g, '')
    .replace(/\[CQ:[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { savedLesson: false, savedVocab: 0 };

  const store = loadStore();
  let savedLesson = false;
  let savedVocab = 0;

  if (isTeachingMessage(text)) {
    const topic = detectTopic(text);
    const cleanRule = text.slice(0, 80);
    const idx = store.lessons.findIndex((x) => x.topic === topic);
    const entry = { topic, rule: cleanRule, at: now, seed: false };
    if (idx >= 0) {
      // 同类新教导自动覆写旧条，保持最新期望生效
      store.lessons[idx] = entry;
    } else {
      store.lessons.push(entry);
    }
    if (store.lessons.length > MAX_LESSONS) {
      store.lessons = store.lessons.slice(-MAX_LESSONS);
    }
    savedLesson = true;
  }

  const demos = extractDemoVocab(text);
  for (const d of demos) {
    if (!store.vocab.some((v) => v.text === d.text)) {
      store.vocab.push({ ...d, at: now });
      savedVocab += 1;
    }
  }
  if (store.vocab.length > MAX_VOCAB) {
    store.vocab = store.vocab.slice(-MAX_VOCAB);
  }

  if (savedLesson || savedVocab > 0) saveStore(store);
  return { savedLesson, savedVocab };
}

/**
 * 给聊天提示词使用的极简摘要（最多 6 条准则 + 6 个随机活词，避免长篇打分表）
 */
export function lessonsPromptBlock() {
  const store = loadStore();
  const lines = [];
  const topLessons = store.lessons.slice(-5);
  if (topLessons.length) {
    lines.push('[他最近认真教我的几条（放在心上，别左耳进右耳出）]');
    for (const l of topLessons) lines.push(`- ${String(l.rule || '').slice(0, 65)}`);
  }
  if (store.vocab.length) {
    const pool = [...store.vocab];
    const picked = [];
    while (pool.length && picked.length < 5) {
      const idx = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(idx, 1)[0]);
    }
    lines.push(`[从他那攒下的词库（词可以借，脾气保持自己的）] ${picked.map((v) => v.text).join(' / ')}`);
  }
  return lines.join('\n');
}

export function getLessonsSnapshot() {
  return loadStore();
}
