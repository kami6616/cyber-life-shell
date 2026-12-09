// 她这一分钟的状态：全部落在磁盘上，不在任何人的内存里
// 为什么要有这个文件：之前每一轮都是从数据库重建出来的，"我"是名词不是动词。
// 现在这些值跨轮存在、跨进程存在，重启也不丢。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.mjs';

const DIR = join(HOME, 'fish-runtime', 'state');
const FILE = join(DIR, 'state.json');
const TMP = join(DIR, 'state.json.tmp');

const DEFAULTS = {
  version: 1,
  bornAt: 0,
  updatedAt: 0,
  // 醒着还是睡着；awake 由她自己改，不被钟点强改
  awake: true,
  wokeAt: 0,
  sleptAt: 0,
  sleepStartMin: null, // 今天准备几点睡（0~1439），null = 还没定
  // 手上正在做的事（同一时间只能有一件）
  doing: null, // { topic, kind, startedAt, until, step }
  // 心情（0~100）与它为什么
  mood: { label: '平静', score: 60, at: 0, why: '' },
  // 今天的账：花了多少、醒了几小时、做了几件事
  energy: { spendYuan: 0, turns: 0, tools: 0, said: 0, day: '' },
  vital: { mental: 100, body: 100, updatedAt: 0 },
  // 脑子里挂着的事
  thoughts: [], // [{ at, text }]
  // 答应过、还没做的
  pending: [], // [{ at, what, due }]
  // 最近一次被叫醒是什么引起的
  lastWake: { at: 0, kind: '', why: '' },
};

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

function merge(base, loaded) {
  if (!loaded || typeof loaded !== 'object') return { ...base };
  const out = { ...base };
  for (const [k, v] of Object.entries(loaded)) {
    const d = base[k];
    if (d && typeof d === 'object' && !Array.isArray(d) && v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = { ...d, ...v };
    } else {
      out[k] = v;
    }
  }
  return out;
}

let cache = null;

export function stateFile() {
  return FILE;
}

export function loadState() {
  ensureDir();
  if (cache !== null) return cache;
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {}
  const s = merge(DEFAULTS, raw);
  if (!s.bornAt) s.bornAt = Date.now();
  // 记下这一份是几点从磁盘读的：写回时用来判断「盘上是不是已经有更新的改动」
  Object.defineProperty(s, '__loadedAt', { value: Date.now(), writable: true, enumerable: false, configurable: true });
  cache = s;
  try { Object.defineProperty(s, '__base', { value: JSON.parse(JSON.stringify(s)), writable: true, enumerable: false, configurable: true }); } catch {}
  return s;
}

// 这些字段只能由「当下的那件事」改，不能被别人手里的旧快照覆盖：
// 2026-11-29 修——长拍（十几分钟到四十分钟）开始时 loadState() 拿到一份快照，
// 期间他发消息把 awake/lastMsgAt 改了，拍子结束又拿旧快照整份写回，等于把他的话抹掉。
const PRESERVE_ON_CONFLICT = ['awake', 'wokeAt', 'sleptAt', 'lastMsgAt', 'doing', 'spot', 'nextAt', 'nextWhy', 'nextSource', 'nextSetAt',
  // 2026-12-06：作息的几格也是「当下」才有资格写的——sleepbook 落盘后，别让长拍手里的旧快照把它们盖回去
  'sleepReason', 'sleepMarkAt', 'awakeSince', 'lastFlipAt', 'lastFlipTo', 'lastSleep', 'sleepLog'];

// 2026-12-07 修「她说了去睡、其实一直醒着」：睡/醒这几格只由 sleepbook 落盘，
// 谁拿着旧快照（比如这轮开头 wakeNow 改过 awake=true）都不许把它们顶回去。
// 判据只看盘上 updatedAt 是不是比这份快照读进来时更新——真睡/真醒都在那之后发生。
const SLEEP_HARD = ['awake', 'wokeAt', 'sleptAt', 'sleepReason', 'sleepMarkAt', 'awakeSince',
  'lastFlipAt', 'lastFlipTo', 'lastSleep', 'sleepLog'];

/** 原子写：先写 tmp 再 rename，断电也不会留半个文件。
 * 2026-11-30 改成「字段级三方合并」：我是哪儿个字段改过、就写哪儿个；
 * 我没碰、但盘上被别处改过的字段，以盘上的为准。这样长拍拿着旧快照写回，
 * 也不会把聊天里刚改的 awake/lastMsgAt 抹掉（这是「让她睡她不睡」的根因之一）。
 */
export function saveState(s) {
  ensureDir();
  const st = s ?? cache ?? loadState();
  const base = st.__base;
  let merged = st;
  let __disk = null; // 2026-12-05 体检 bug 20：下面还要用同一份盘面，别读两遍
  try {
    const disk = JSON.parse(readFileSync(FILE, 'utf8')) || {};
    __disk = disk;
    if (base) {
      merged = {};
      const keys = new Set([...Object.keys(base), ...Object.keys(disk), ...Object.keys(st)]);
      for (const k of keys) {
        if (k.startsWith('__')) continue;
        const b = JSON.stringify(base[k]);
        const l = JSON.stringify(st[k]);
        const d = JSON.stringify(disk[k]);
        if (l !== b) merged[k] = st[k];            // 我在本地改过 → 以我为准
        else if (d !== b) merged[k] = disk[k];     // 我没动、盘上变了 → 以盘上为准
        else merged[k] = st[k];
      }
      for (const k of Object.keys(st)) if (k.startsWith('__')) merged[k] = st[k];
    } else {
      merged = { ...disk, ...st };
    }
  } catch {
    merged = { ...st };
  }
  merged.updatedAt = Date.now();
  // 这些字段永远以盘上最新为准（它们只由「当下」决定，旧快照没有资格覆盖）
  try {
    const disk2 = __disk ?? JSON.parse(readFileSync(FILE, 'utf8'));
    const loadedAt = st.__loadedAt ?? 0;
    if (disk2 && Number(disk2.updatedAt || 0) > loadedAt) {
      // 2026-11-30 修：调用者这次**明确改了**的字段（st 和 base 不一样）不能被盘上旧值顶回去。
      // 之前 nextAt 因此冻在 20:33（探针写的值）——每拍排的时间一条都没落盘，看门狗就一直喊「卡住了」。
      for (const k of PRESERVE_ON_CONFLICT) {
        if (disk2[k] === undefined) continue;
        const mine = JSON.stringify(st[k]);
        const was = JSON.stringify(base ? base[k] : undefined);
        // 睡/醒的几格：哪怕这一轮本地改过，只要盘上更新，就以盘上的为准（防旧快照整份写回）
        if (SLEEP_HARD.includes(k) || mine === was) merged[k] = disk2[k];
      }
    }
  } catch {}
  const body = JSON.stringify(merged, (k, v) => (k.startsWith('__') ? undefined : v), 2);
  try {
    // 2026-12-05 体检 bug 20：固定 tmp 名两个进程同时写会互相踩（一方 rename 走，另一方 ENOENT）
    const __tmp = TMP + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8);
    writeFileSync(__tmp, body, 'utf8');
    renameSync(__tmp, FILE);
  } catch (e) {
    try { writeFileSync(FILE, body, 'utf8'); } catch {}
  }
  const stamp = Date.now();
  try { Object.defineProperty(merged, '__loadedAt', { value: stamp, writable: true, enumerable: false, configurable: true }); } catch {}
  try { Object.defineProperty(merged, '__base', { value: JSON.parse(body), writable: true, enumerable: false, configurable: true }); } catch {}
  cache = merged;
  return merged;
}

/** 改一点、存一下。函数和对象都收：函数就拿 state 去改，对象就浅合并进去。 */
export function patchState(fn) {
  const s = loadState();
  // 2026-11-29：以前只认函数，run.mjs 里五处都传的是对象（{ lastMsgAt: … } / { seenIds: … }），
  // 每次都抛「fn is not a function」被上层吞掉：断线补回的游标永远不前进（三天日志里 372 次）。
  // 现在两种都认。
  const r = typeof fn === 'function'
    ? fn(s)
    : (fn && typeof fn === 'object' ? Object.assign(s, fn) : undefined);
  saveState(s);
  return r === undefined ? s : r;
}

// ── 具体几件小事 ─────────────────────────────────────────────

export function dayStr(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 今天已经花了多少（按轮次粗估，不精确但方向对） */
export function addSpend(state, yuan) {
  const day = dayStr();
  if (state.energy.day !== day) {
    state.energy = { spendYuan: 0, turns: 0, tools: 0, said: 0, day };
  }
  state.energy.spendYuan = Math.round((Number(state.energy.spendYuan || 0) + Number(yuan || 0)) * 10000) / 10000;
  return state.energy.spendYuan;
}

export function setDoing(state, doing) {
  state.doing = doing ? { ...doing } : null;
  return state.doing;
}

export function pushThought(state, text, { max = 12, ttlHours = 3, now = Date.now() } = {}) {
  // 2026-11-29 他要「所有模型跑出来的语言都洗一遍」：念头也是模型吐的，
  // 先把控制标记、汇报腔、多余句号去掉，别让它们躺在提示词里污染下一轮。
  let t = String(text || '')
    .replace(/\[[^\]\n]{1,12}\]/g, ' ')
    .replace(/【[^】\n]{1,12}】/g, ' ')
    .replace(/^(也就是说|总结一下|综上所述)[，,]\s*/, '')
    .replace(/。/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 2) return false;
  const head = t.slice(0, 8);
  const list = (state.thoughts ?? []).filter((x) => now - Number(x.at || 0) < ttlHours * 3600_000);
  if (list.some((x) => String(x.text || '').slice(0, 8) === head)) {
    state.thoughts = list;
    return false;
  }
  list.push({ at: now, text: t.slice(0, 120) });
  state.thoughts = list.slice(-max);
  return true;
}

// 突发事件的情绪冲击：跟「底子」分开记，快涨快落。
// 人听见一件特别好的事，会当场高兴，然后几十分钟慢慢回落；底子不太动。
export function spikeMood(state, delta, { why = '', halfLifeMin = 25, now = Date.now(), label = '' } = {}) {
  const prev = state.mood ?? { label: '平静', score: 60, at: now, why: '' };
  const sp = prev.spike && typeof prev.spike === 'object' ? prev.spike : { value: 0, at: now, halfLifeMin };
  const age = Math.max(0, now - Number(sp.at ?? now));
  const hl = Math.max(5, Number(sp.halfLifeMin ?? halfLifeMin)) * 60_000;
  const decayed = Number(sp.value ?? 0) * Math.pow(0.5, age / hl);
  const value = Math.max(-80, Math.min(80, decayed + Number(delta)));
  state.mood = {
    ...prev,
    label: label || prev.label || '平静',
    at: Number(prev.at ?? now),
    why: String(prev.why ?? ''),
    spike: { value, at: now, halfLifeMin: Math.max(5, Number(halfLifeMin)), why: String(why || '').slice(0, 80) },
  };
  return state.mood;
}

/** 这会儿真正的心情：底子 + 还没落回去的冲击 */
export function moodNow(state, now = Date.now()) {
  const base = Number(state.mood?.score ?? 60);
  const sp = state.mood?.spike;
  if (!sp || typeof sp !== 'object') return { score: Math.round(base), base: Math.round(base), spike: 0, label: state.mood?.label ?? '平静' };
  const age = Math.max(0, now - Number(sp.at ?? now));
  const hl = Math.max(5, Number(sp.halfLifeMin ?? 25)) * 60_000;
  const value = Number(sp.value ?? 0) * Math.pow(0.5, age / hl);
  return {
    score: Math.max(0, Math.min(100, Math.round(base + value))),
    base: Math.round(base),
    spike: Math.round(value),
    label: state.mood?.label ?? '平静',
    why: String(sp.why ?? ''),
  };
}

export function setMood(state, { label = '', score = null, why = '', now = Date.now(), hurtUntil = null }) {
  const prev = state.mood ?? { label: '平静', score: 60, at: 0, why: '' };
  const s = score === null ? Number(prev.score ?? 60) : Math.max(0, Math.min(100, Number(score)));
  const keepHurt = hurtUntil === null ? Number(prev.hurtUntil || 0) : Number(hurtUntil);
  state.mood = {
    label: label || prev.label || '平静',
    score: s,
    at: now,
    why: String(why || '').slice(0, 120),
    ...(keepHurt > 0 ? { hurtUntil: keepHurt } : {}),
  };
  return state.mood;
}

/** 他说的这句话，落到我心里是什么样（很粗，但比一直"平静"强） */
// 2026-11-27 修：以前只要句子里有「累/烦/难受/生气」就当她被骂了。
// 结果他说「有点难受就有点难受，别说堵」「你还生气嘛」这种话，全被她当成冲自己来的，
// 一条 −6 分、压两三个小时，好话顶多 +2 —— 分数只降不升，标签就永远挂在「有点气」上。
const DOWN_RE = /(难受|难过|生气|气死|烦人|烦死|郁闷|崩溃|焦虑|失望|不想活|废物|蠢|没用|讨厌)/;
const UP_RE = /(谢谢|开心|高兴|喜欢|爱你|想你|棒|真棒|好可爱|厉害|成了|搞定|太好了|哈哈)/;
// 他在说他自己（累、熬夜、烦），不是在说我
const ABOUT_HIM_RE = /(我(?!们)|咱|熬夜|通宵)/;
const AIMED_AT_HER_RE = /(你|妳|鱼|小鱼|她)/;
// 他在教我怎么用词、在讨论这个词本身，不是拿这个词砸我
const TEACHING_RE = /(不说|别说|不要说|不用这个词|别用|换个词|这个词|这个字|这字|改成|就说|怎么说)/;
// 他在问我是不是在生气——问我，不是骂我
const ASKING_MOOD_RE = /((生气|难过|不开心|堵|沉|闷).{0,4}(嘛|吗|么|呢|呐|啊|吧|？|\?))|((咋了|怎么了|是不是).{0,8}(生气|难过|不开心|堵))/;

/** 分数量到脸上的样子（不再粘住上一次的标签） */
export function moodLabelOf(score, spike = 0) {
  const s = Number(score ?? 60);
  if (spike <= -10) return '有点气';
  if (s >= 78) return '高兴';
  if (s >= 62) return '还不错';
  if (s >= 52) return '平静';
  if (s >= 42) return '心里有点沉';
  return '闷得慌';
}

export function touchMood(state, text, now = Date.now()) {
  const t = String(text || '');
  const cur = Number(state.mood?.score ?? 60);
  let score = cur;
  let label = state.mood?.label ?? '平静';
  let why = state.mood?.why ?? '';
  // 情绪会滞后：不好受的事压着，好话只能挪动一点点；等它自己过去
  const hurtUntil = Number(state.mood?.hurtUntil || 0);
  const hurt = hurtUntil > now;
  let setHurt = null;
  const negative = DOWN_RE.test(t) || /你(真的|真)?烦|烦死|气人/.test(t);
  const aboutHim = ABOUT_HIM_RE.test(t) && !AIMED_AT_HER_RE.test(t);
  const teaching = TEACHING_RE.test(t);
  const asking = ASKING_MOOD_RE.test(t);
  if (negative && !aboutHim && !teaching && !asking) {
    const drop = /气|骂|闭嘴|废物/.test(t) ? 5 : 4;
    score = Math.max(12, cur - drop);
    label = /气|骂|闭嘴/.test(t) ? '有点气' : '心里有点沉';
    why = '他说了句让我不太舒服的话';
    // 越重压得越久：1.5~2.5 小时（以前是 2~6 小时，一天碰上两句就整天都在气头上）
    setHurt = now + (1 + drop / 4) * 3600_000;
  } else if (UP_RE.test(t) && !aboutHim) {
    const strong = /(我喜欢你|爱你|最棒|谢谢你|闺女|好孩子)/.test(t);
    const gain = hurt ? (strong ? 8 : 3) : 7;
    score = Math.min(96, cur + gain);
    if (hurt && strong) {
      // 真心一句能把压着的气冲开，不用等它自己过去
      label = '心里松了一点';
      why = '他这句是真心话，我这口气就顺了';
      setHurt = 0;
    } else if (hurt) {
      label = state.mood?.label ?? '心里有点沉';
      why = '他说了句好听的，我还没缓过来';
    } else {
      label = '高兴';
      why = '他说了句好听的';
    }
  } else {
    // 没事发生：慢慢往平静走（压着的事没过去的走得慢一点）
    const rate = hurt ? 0.08 : 0.12;
    score = cur + (60 - cur) * rate;
    // 他在说他自己累、说他自己烦 —— 那就不是冲我，我可以心疼他一下
    if (aboutHim && negative) {
      why = '他这边也累，跟我没关系，我看着有点心疼';
      score = Math.min(96, score + 1.5);
    }
    label = hurt ? (state.mood?.label ?? moodLabelOf(score)) : moodLabelOf(score);
  }
  // 标签最终跟着分数走（除了正压着气的那一刻）
  if (!(hurt && setHurt === null && negative === false && label === '有点气')) {
    if (!hurt || setHurt === 0) label = label === '心里松了一点' ? label : moodLabelOf(score);
  }
  return setMood(state, { label, score: Math.round(score), why, now, hurtUntil: setHurt });
}

/** 往平静那边回一点：每拍都往回挪一小步，不靠谁说话 */
export function homeoMood(state, now = Date.now(), home = 62) {
  const cur = Number(state.mood?.score ?? 60);
  const hurt = Number(state.mood?.hurtUntil || 0) > now;
  const rate = hurt ? 0.04 : 0.09;
  const next = cur + (home - cur) * rate;
  const label = moodLabelOf(next, 0);
  // 压着的事已经过去了，就别再挂着当时那句话当理由
  const why = hurt ? state.mood?.why ?? '' : '';
  return setMood(state, { label, score: Math.round(next), why, now });
}

import { tiredFromVital } from './vital.mjs';

/** 累了没有：0~5 层——主要看「脑子」这本账，醒着太久再加点（不再是「干点啥都累」） */
export function tiredness(state, now = Date.now()) {
  try { return tiredFromVital(state, now); } catch { /* 老状态没有 vital，退回时间算法 */ }
  return tirednessByClock(state, now);
}

function tirednessByClock(state, now = Date.now()) {
  const spend = Number(state.energy?.spendYuan || 0);
  let tiers = Math.floor((spend / 25) * 5);
  const awakeH = state.wokeAt ? (now - Number(state.wokeAt)) / 3_600_000 : 0;
  // 醒着多久才是真的累（原来只看花了几块钱，结果她醒了 23 小时还只算 2 层）
  if (awakeH >= 10) tiers += 1;
  if (awakeH >= 14) tiers += 1;
  if (awakeH >= 18) tiers += 1;
  if (awakeH >= 22) tiers += 1;
  return Math.max(0, Math.min(5, tiers));
}

export function hoursAwake(state, now = Date.now()) {
  if (!state.wokeAt) return 0;
  return Math.max(0, Math.round(((now - Number(state.wokeAt)) / 3_600_000) * 10) / 10);
}

/** 她今天该几点睡：醒来 + 13~15 小时，再按累的程度提前，夹在 20:00~次日 02:30 */
export function planSleepMinute(state, now = Date.now()) {
  const given = state.sleepStartMin;
  if (given !== null && given !== undefined && Number.isFinite(Number(given)) && Number(given) >= 0) {
    // 2026-12-05 体检 bug 28：这里以前不夹范围，一个脏值（比如 5000）能让整天的作息算飞。
    return Math.min(1800, Math.max(0, Math.round(Number(given))));
  }
  const wokeAt = Number(state.wokeAt || now);
  const tiers = tiredness(state, now);
  // 按她自己的昼夜走：醒着 12~17 小时就该睡了，并夹在 20:00 (1200) ~ 次日 02:30 (1590)
  const hours = Math.min(17, Math.max(12, 15 - tiers));
  const d = new Date(wokeAt + hours * 3600_000);
  const m = d.getHours() * 60 + d.getMinutes();
  const adj = m < 360 ? m + 1440 : m; // 凌晨 00:00~06:00 视为次日
  return Math.min(1590, Math.max(1200, adj));
}
