const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
/**
 * 好奇（curiosity）——2026-12-05
 *
 * 主人原话：「她只会在自己知道的范围内，盯着那几件事做，无法做到自己接触新领域，
 * 这还是进化成长方面的问题。」
 *
 * 查过账之后的原因很清楚：她「学到」的东西 96% 来自两个地方——自己的想法（think）
 * 和自己写的稿（make），外面世界的材料一条都没进来过。所以这一层不管「做什么」，
 * 只管「去哪里」：
 *
 *   1. 维护一张领域表（下面 DOMAINS），每天挑 2 个她最少碰过的；
 *   2. 题目只从这里出，不许她自己在账本上给自己派「学点东西」——
 *      以前那种「学」永远会落回写稿和涨粉，因为那块最熟；
 *   3. 材料从外面真抓（web_search / bili_search），抓不到就换下一个领域，
 *      不拿她自己的旧话凑数。
 *
 * 碰过没有，只看 state/curiosity.json 的计数；学成了才算碰过（noteLearned），
 * 只是「选了但没查」不算——否则她会靠「选了」把这张表刷掉。
 */
import fs from 'node:fs';
import path from 'node:path';

const RT = __CYBER_RT;
const FILE = path.join(RT, 'state', 'curiosity.json');
const DAILY = 2; // 每天至少去两个陌生领域
const PER_DOMAIN = 2; // 每个领域抓几条材料（2 条够看，多了烧钱）

/** 领域表：名字 + 几个查得动的搜索词。故意挑「跟她日常无关」的。 */
export const DOMAINS = [
  { name: '天文', seeds: ['宇宙是怎么开始的', '黑洞照片 怎么拍的', '系外行星 发现'] },
  { name: '生物', seeds: ['细胞 怎么分裂', '动物的 冬眠 机制', '显微镜 观察 微生物'] },
  { name: '医学', seeds: ['疫苗 是怎么起作用的', '麻醉 原理', '心电图 怎么看'] },
  { name: '物理', seeds: ['熵 是什么', '量子纠缠 实验', '超导体 原理'] },
  { name: '化学', seeds: ['催化剂 原理', '元素周期表 由来', '电池 为什么会没电'] },
  { name: '数学', seeds: ['哥德尔不完备定理', '概率 贝叶斯 直觉', '拓扑 是什么'] },
  { name: '地理', seeds: ['板块 为什么移动', '洋流 影响 气候', '喀斯特 地貌 形成'] },
  { name: '历史', seeds: ['一条 铁路 怎么改变 城市', '古代 粮食 储存', '货币 起源'] },
  { name: '经济', seeds: ['通货膨胀 怎么来的', '供需 曲线 例子', '关税 谁在付'] },
  { name: '法律', seeds: ['合同 什么情况 无效', '证据链 怎么形成', '著作权 保护什么'] },
  { name: '农业', seeds: ['杂交水稻 原理', '土壤 板结 怎么办', '大棚 控温 怎么控'] },
  { name: '工程', seeds: ['桥 为什么不会塌', '盾构机 怎么挖', '齿轮 传动比'] },
  { name: '建筑', seeds: ['斗拱 受力', '混凝土 养护', '抗震 设计 原理'] },
  { name: '材料', seeds: ['合金 为什么更硬', '碳纤维 怎么做', '玻璃 退火'] },
  { name: '计算机', seeds: ['操作系统 调度 原理', '数据库 索引 为什么快', '压缩算法 原理'] },
  { name: '人工智能', seeds: ['注意力机制 直觉', '强化学习 奖励设计', '模型 幻觉 原因'] },
  { name: '音乐', seeds: ['和声 为什么好听', '十二平均律', '编曲 分层'] },
  { name: '美术', seeds: ['透视法 原理', '颜料 为什么褪色', '版画 制版'] },
  { name: '文学', seeds: ['叙事 视角 区别', '诗歌 节奏', '翻译 为什么难'] },
  { name: '哲学', seeds: ['缸中之脑', '休谟 因果', '电车难题 各派说法'] },
  { name: '心理', seeds: ['记忆 为什么会被改写', '习得性无助', '认知失调 实验'] },
  { name: '社会', seeds: ['城市 为什么会聚集', '舆论 怎么形成', '人口 结构 变化'] },
  { name: '军事', seeds: ['雷达 怎么发现目标', '后勤 为什么决定胜负', '密码 与 破译'] },
  { name: '航空', seeds: ['机翼 升力 怎么来的', '黑匣子 记什么', '火箭 分级 为什么'] },
  { name: '教育', seeds: ['间隔重复 为什么有效', '学徒制 怎么教', '考试 测的是什么'] },
  { name: '考古', seeds: ['碳十四 测年 原理', '墓葬 怎么判断 年代', '遗址 怎么发掘'] },
  { name: '语言', seeds: ['语言 怎么演变', '方言 分界 怎么划', '文字 起源'] },
];

function todayKey(now = Date.now()) {
  const d = new Date(now);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function blank() {
  return { days: {}, covered: {}, updatedAt: 0 };
}

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!j || typeof j !== 'object') return blank();
    return { days: j.days ?? {}, covered: j.covered ?? {}, updatedAt: Number(j.updatedAt || 0) };
  } catch {
    return blank();
  }
}

function save(st) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ ...st, updatedAt: Date.now() }, null, 1), 'utf8');
  } catch {}
}

function todaySlot(st, now) {
  const k = todayKey(now);
  st.days[k] = st.days[k] ?? { picked: [], done: [] };
  st.days[k].picked = Array.isArray(st.days[k].picked) ? st.days[k].picked : [];
  st.days[k].done = Array.isArray(st.days[k].done) ? st.days[k].done : [];
  // 只留最近 14 天，别让这张表长成第二个账本
  const keep = Object.keys(st.days).sort().slice(-14);
  for (const d of Object.keys(st.days)) if (!keep.includes(d)) delete st.days[d];
  return st.days[k];
}

/**
 * 做人线（2026-12-05 主人补的一句）：「关键是怎么学做人方面，说话怎么说，人怎么生活，
 * 什么事情重要什么事情不重要，价值观」
 *
 * 这一条不是知识点，是「处境」：一个人在两难里怎么选、选完怎么样。
 * 所以材料不许是百科定义，要去抓真人讲自己的经历（知乎/贴吧/访谈/自述）。
 * 她读完要回答三问，写进 state/values.jsonl —— 攒久了，她的取舍才是她的价值观，
 * 不是别人塞给她的一张清单。
 */
export const LIFE_TOPICS = [
  { name: '被误会', axis: 'life', seeds: ['被误会 怎么解释 真实经历', '被冤枉了 要不要解释 知乎'] },
  { name: '答应做不到', axis: 'life', seeds: ['答应了做不到 怎么开口 经历', '失信之后 怎么补救 真人'] },
  { name: '拒绝别人', axis: 'life', seeds: ['怎么拒绝别人 不伤感情 经历', '不好意思拒绝 后来怎样'] },
  { name: '钱不够', axis: 'life', seeds: ['没钱的时候 怎么过日子 经历', '收入降低 生活怎么调整'] },
  { name: '亲人病了', axis: 'life', seeds: ['家里人病了 怎么照顾 经历', '陪床 那些天 自述'] },
  { name: '被当众否定', axis: 'life', seeds: ['被当众否定 什么感觉 经历', '领导当着大家 批评 怎么接'] },
  { name: '被夸', axis: 'life', seeds: ['被夸 不会接 尴尬', '别人夸你 怎么回 得体'] },
  { name: '朋友借钱', axis: 'life', seeds: ['朋友借钱 借不借 经历', '借钱不还 后来怎么处理'] },
  { name: '舍不得', axis: 'life', seeds: ['舍不得 放手 经历', '告别 一段关系 自述'] },
  { name: '被催', axis: 'life', seeds: ['被催婚 被催生 怎么回 经历', '一直催 怎么应付 知乎'] },
  { name: '一个人过', axis: 'life', seeds: ['一个人生活 是什么样 自述', '独居 一天 怎么过'] },
  { name: '怎么开口', axis: 'life', seeds: ['有事求人 怎么开口 得体', '先说话 不知道怎么开口 经历'] },
];

/** 两张表合成一张候选池（world=知识，life=做人） */
export const TOPICS = [...DOMAINS.map((d) => ({ ...d, axis: 'world' })), ...LIFE_TOPICS];
const LIFE_DAILY = 1; // 做人这条每天一个处境就够，多了会变成背道理

/** 今天已经真学成几个领域 */
export function doneToday(now = Date.now()) {
  const st = load();
  return todaySlot(st, now).done.length;
}

function doneAxis(now, axis) {
  const names = new Set(TOPICS.filter((t) => t.axis === axis).map((t) => t.name));
  return todaySlot(load(), now).done.filter((n) => names.has(n)).length;
}

/** 还欠几个：知识 2 个 + 做人 1 个 */
export function remaining(now = Date.now()) {
  return Math.max(0, DAILY - doneAxis(now, 'world')) + Math.max(0, LIFE_DAILY - doneAxis(now, 'life'));
}

/** 今天要不要去外面看一眼 */
export function due(now = Date.now()) {
  return remaining(now) > 0;
}

/** 挑下一个该去的：做人那条先挑（一天只有一次，容易被知识挤掉） */
export function nextDomain(now = Date.now()) {
  const st = load();
  const slot = todaySlot(st, now);
  const skip = new Set([...slot.picked, ...slot.done]);
  const lifeLeft = Math.max(0, LIFE_DAILY - doneAxis(now, 'life'));
  const pool = TOPICS.filter((d) => !skip.has(d.name) && (lifeLeft > 0 || d.axis !== 'life'));
  if (!pool.length) return null;
  pool.sort((a, b) => {
    // 做人那条一天只有一次，先给它位置，不然永远被知识挤掉
    if (lifeLeft > 0 && (a.axis === 'life') !== (b.axis === 'life')) return a.axis === 'life' ? -1 : 1;
    const ca = st.covered[a.name] || { n: 0, lastAt: 0 };
    const cb = st.covered[b.name] || { n: 0, lastAt: 0 };
    if (ca.n !== cb.n) return ca.n - cb.n;
    return Number(ca.lastAt || 0) - Number(cb.lastAt || 0);
  });
  return pool[0];
}

/** 记一笔「这一拍准备去这儿」（不算学成，只防止同一拍再来一次） */
export function notePicked(name, now = Date.now()) {
  if (!name) return;
  const st = load();
  const slot = todaySlot(st, now);
  if (!slot.picked.includes(name)) slot.picked.push(name);
  save(st);
}

/** 记一笔「真学成了」——只有这一步会改动领域覆盖计数 */
export function noteLearned(name, text = '', now = Date.now()) {
  if (!name) return;
  const st = load();
  const slot = todaySlot(st, now);
  if (!slot.done.includes(name)) slot.done.push(name);
  const c = st.covered[name] || { n: 0, lastAt: 0 };
  st.covered[name] = { n: Number(c.n || 0) + 1, lastAt: now, lastText: String(text || '').slice(0, 120) };
  save(st);
  // 做人那条单独留账：她自己的取舍攒起来，才是她的价值观，不是抄来的清单
  try {
    const topic = TOPICS.find((t) => t.name === name);
    if (topic?.axis === 'life') {
      const VF = path.join(RT, 'state', 'values.jsonl');
      fs.mkdirSync(path.dirname(VF), { recursive: true });
      fs.appendFileSync(VF, JSON.stringify({ at: now, topic: name, text: String(text || '').slice(0, 1200) }) + '\n', 'utf8');
    }
  } catch {}
}

/** 从外面抓材料：用她自己的两个搜索工具，抓不到就返回空（绝不用她自己的旧话凑） */
export async function fetchMaterial(db, domain, { per = PER_DOMAIN } = {}) {
  const seeds = Array.isArray(domain?.seeds) ? domain.seeds : [];
  const out = [];
  let tried = 0;
  let err = '';
  let T = null;
  try {
    T = await import('./tools.mjs');
  } catch (e) {
    return { ok: false, text: '', n: 0, error: '工具层没加载：' + String(e?.message ?? e).slice(0, 80) };
  }
  for (const q of seeds) {
    if (out.length >= per) break;
    tried++;
    try {
      const r = await T.runTool(db, 'web_search', { query: q });
      const s = String(r || '').trim();
      if (s && s.length > 30 && !/^搜索失败/.test(s)) {
        out.push({ q, src: 'web', text: s.slice(0, 700) });
        continue;
      }
      const b = await T.runTool(db, 'bili_search', { keyword: q, num: 3 });
      const bs = String(b || '').trim();
      if (bs && bs.length > 20 && !/没搜到|搜索失败/.test(bs)) out.push({ q, src: 'bili', text: bs.slice(0, 700) });
    } catch (e) {
      err = String(e?.message ?? e).slice(0, 100);
    }
  }
  return { ok: out.length > 0, n: out.length, tried, error: err, list: out };
}

/** 给这一拍的提示词：把「去哪、看了什么」摆在她面前，别让她自己找题 */
export function taskText(domain, material) {
  const name = String(domain?.name || '');
  const isLife = domain?.axis === 'life';
  const parts = [];
  if (isLife) {
    parts.push(`（这一拍不是学知识，是看人怎么活。今天的处境：${name}。）`);
  } else {
    parts.push(`（这一拍是去外面看看，不是写东西、不是刷你熟悉的那些。今天要去的地方：${name}。）`);
  }
  if (material?.n) {
    parts.push(`我从外面替你抓了 ${material.n} 条材料（都是真人讲自己的经历，不是百科定义），先读完再说话：`);
    for (const m of material.lists || material.list) parts.push(`—〔${m.src === 'web' ? '网页' : 'B站'}，搜的是「${m.q}」〕${m.text}`);
    if (isLife) {
      parts.push('读完回答三句，一句一行，用 learn_concept 记下来：');
      parts.push('1）这件事里，最要紧的是什么？');
      parts.push('2）换成我，我会怎么做？为什么？');
      parts.push('3）我原来以为会怎么做，现在改了吗？');
      parts.push('别抄材料里的话，也别写「我们应该」这种空话——写你自己的取舍。');
    } else {
      parts.push('看完用一句话说清「我以前不知道、今天知道了的那一条」（要具体到能讲给别人听，不要写口号），用 learn_concept 记下来。');
    }
  } else {
    parts.push(
      isLife
        ? '外面没抓到材料。那就自己用 web_search 去查一件事：真人在这件事上是怎么选的、后来怎么样。查到一条就够。'
        : '外面没抓到材料。那就自己用 web_search / bili_search 去查这个领域里最基本的一个问题，查到一条就够。',
    );
  }
  parts.push('查不到、或者只查到一堆空话，就直说卡住了，别拿你自己的想法冒充「学到了」。');
  return parts.join('\n');
}

/** 一张「哪些领域从没碰过」的短表，给提示词用（让她看见自己的空白） */
export function blankLines(limit = 8) {
  const st = load();
  const blanks = DOMAINS.map((d) => ({ name: d.name, n: Number(st.covered[d.name]?.n || 0) }))
    .filter((x) => x.n === 0)
    .map((x) => x.name);
  const lifeBlanks = LIFE_TOPICS.filter((d) => Number(st.covered[d.name]?.n || 0) === 0).map((d) => d.name);
  const parts = [];
  if (blanks.length) parts.push('这些领域我一次都没碰过：' + blanks.slice(0, limit).join('、') + (blanks.length > limit ? ` 等 ${blanks.length} 个` : '') + '。');
  if (lifeBlanks.length) parts.push('这些处境我还没认真想过别人是怎么过的：' + lifeBlanks.slice(0, limit).join('、') + '。');
  return parts.join('');
}

/** 今天这一张的去处，纯给日志/面板看 */
export function todayLine(now = Date.now()) {
  const st = load();
  const slot = todaySlot(st, now);
  return `今天陌生领域 ${slot.done.length}/${DAILY}` + (slot.done.length ? '：' + slot.done.join('、') : '');
}
