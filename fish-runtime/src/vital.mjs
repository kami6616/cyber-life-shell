import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
/**
 * 精力分两本账：**脑子**和**身体**。
 *
 * 之前的问题是「干什么都累」：只看醒着多久 + 花了多少钱，于是刷视频、聊天、写东西
 * 一视同仁，连跟主人说话都在扣她的精力。人是这样的——
 *
 * - 干活、学习、做方案、写代码：耗脑子（mental），身体几乎不动；
 * - 刷视频、听歌、看直播：耗一点身体（久坐/眼），但**回情绪**；
 * - 跟他聊天、被人回、被夸：不耗，**回情绪**，脑子也松一点；
 * - 发呆、躺、睡：两本账都回。
 *
 * 所以疲劳要按「脑子」算，情绪单独走 mood（娱乐/聊天往上托，工作往下压一点）。
 * 身体那本只影响「想不想动」，不影响她还能不能想事情。
 */

import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
export const VITAL = {
  mentalMax: 100,
  bodyMax: 100,
  // 每小时的回血速度（醒着不动时）
  mentalRecoverPerHour: 9,
  bodyRecoverPerHour: 4,
  sleepRecoverPerHour: 14,
  // 每小时的消耗（正数=耗）
  cost: {
    work: { mental: 13.0, body: 1.2, mood: -0.8 }, // 写东西/做方案/整理/学东西
    learn: { mental: 9.5, body: 0.6, mood: 0.8 }, // 学东西本身有点意思
    admin: { mental: 7.0, body: 0.4, mood: -0.5 }, // 杂事/收尾
    browse: { mental: 0.6, body: 2.2, mood: 3.2 }, // 刷视频：费眼，但高兴
    watch: { mental: 1.5, body: 2.4, mood: 2.4 },
    listen: { mental: 1.0, body: 1.0, mood: 2.2 },
    chat: { mental: -1.0, body: 0.2, mood: 4.0 }, // 跟他说话：回血
    social: { mental: 0.6, body: 0.6, mood: 2.6 }, // 回评论/私信
    make: { mental: 11.0, body: 0.8, mood: 1.8 }, // 自己写点东西：累但有成就感
    rest: { mental: -8.0, body: -5.0, mood: 1.2 },
    nothing: { mental: -3.0, body: -2.0, mood: 0.4 },
    sleep: { mental: -14.0, body: -8.0, mood: 1.0 },
  },
};

/** 把 run.mjs 里的 kind 归到上面这几类 */
export function classOf(kind = '') {
  const k = String(kind);
  if (['make', 'write', 'proposal', 'tidy', 'organize'].includes(k)) return 'work';
  if (['think', 'learn', 'study', 'read'].includes(k)) return 'learn';
  if (['browse', 'browse-bili', 'browse-douyin', 'see'].includes(k)) return 'browse';
  if (['watch', 'video'].includes(k)) return 'watch';
  if (['hear', 'listen', 'watch-audio'].includes(k)) return 'listen';
  if (['speak', 'chat', 'reply', 'dm'].includes(k)) return 'chat';
  if (['comment', 'social', 'reply-comment'].includes(k)) return 'social';
  if (['rest', 'idle'].includes(k)) return 'rest';
  if (['nothing', 'standby'].includes(k)) return 'nothing';
  if (['sleep'].includes(k)) return 'sleep';
  return 'admin';
}

export function vitalOf(state) {
  const v = state?.vital ?? {};
  return {
    mental: clamp(Number(v.mental ?? 100), 0, 100),
    body: clamp(Number(v.body ?? 100), 0, 100),
    updatedAt: Number(v.updatedAt ?? 0),
  };
}

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo)); }

/** 时间过去了多久，两本账各自回一点血（睡着回得更快） */
function recover(vital, minutes, { sleeping = false } = {}) {
  const h = Math.max(0, minutes) / 60;
  const mRate = sleeping ? VITAL.sleepRecoverPerHour : VITAL.mentalRecoverPerHour;
  const bRate = sleeping ? VITAL.sleepRecoverPerHour : VITAL.bodyRecoverPerHour;
  return {
    mental: clamp(vital.mental + mRate * h, 0, 100),
    body: clamp(vital.body + bRate * h, 0, 100),
  };
}

/**
 * 干了一件事之后记账。
 * @returns {{vital:object, moodDelta:number, kind:string, minutes:number}}
 */
export function applyActivity(state, kind, minutes, now = Date.now()) {
  const cls = classOf(kind);
  const cost = VITAL.cost[cls] ?? VITAL.cost.admin;
  const mins = Math.max(0, Math.min(240, Number(minutes) || 0));
  const prev = vitalOf(state);
  const h = mins / 60;
  // 只有歇着才回血；干活的时候不回（人不会边写方案边恢复精力）
  const resting = ['rest', 'nothing', 'sleep'].includes(cls);
  const base = resting ? recover(prev, mins, { sleeping: state?.awake === false }) : prev;
  const mental = clamp(base.mental - cost.mental * h, 0, 100);
  const body = clamp(base.body - cost.body * h, 0, 100);
  const vital = { mental, body, updatedAt: now };
  state.vital = vital;
  return { vital, moodDelta: cost.mood * h, kind: cls, minutes: mins };
}

/** 聊天/被人回：不耗，往回托（用分钟算，但幅度封顶） */
export function applyContact(state, { minutes = 3, praised = false } = {}, now = Date.now()) {
  const prev = vitalOf(state);
  const rec = recover(prev, minutes, { sleeping: false });
  const mental = clamp(rec.mental + 1.2, 0, 100);
  const body = clamp(rec.body, 0, 100);
  state.vital = { mental, body, updatedAt: now };
  return { moodDelta: praised ? 3.0 : 1.6 };
}

/** 睡觉：两本账都大回血 */
export function sleepRecover(state, minutes, now = Date.now()) {
  const prev = vitalOf(state);
  const rec = recover(prev, minutes, { sleeping: true });
  state.vital = { mental: rec.mental, body: rec.body, updatedAt: now };
  return state.vital;
}

/** 累了没有：0~5 层，由**脑子**推（占七成）+ 醒着太久（三成）；心情好会觉得没那么累 */
export function tiredFromVital(state, now = Date.now()) {
  const v = vitalOf(state);
  const mentalTiers = clamp(Math.floor((100 - v.mental) / 16), 0, 5); // 100→0 层，84→1 ... 20→5
  const awakeH = state?.wokeAt ? (now - Number(state.wokeAt)) / 3_600_000 : 0;
  let awakeTiers = 0;
  if (awakeH >= 10) awakeTiers += 1;
  if (awakeH >= 15) awakeTiers += 1;
  if (awakeH >= 20) awakeTiers += 1;
  let tiers = clamp(Math.round(mentalTiers * 0.7 + awakeTiers * 0.7), 0, 5);
  // 情绪价值能缓解疲劳（玩得开心就不觉得那么乏）；闷得慌则更沉
  const mood = Number(state?.mood?.score ?? 60);
  if (mood >= 70) tiers -= 1;
  else if (mood < 38) tiers += 1;
  return clamp(tiers, 0, 5);
}

/** 一句话：她现在身上是什么感觉（给提示词用） */
export function vitalLines(state, now = Date.now()) {
  const v = vitalOf(state);
  const out = [];
  const m = v.mental;
  if (m >= 80) out.push('脑子是清楚的，想事情不费劲');
  else if (m >= 60) out.push('脑子还行，能好好说话，稍微转得慢一点');
  else if (m >= 40) out.push('脑子里有点糊了，长句子看不进去，想挑轻松的');
  else if (m >= 20) out.push('脑子转不动了，只想看点傻乐的东西，或者躺着');
  else out.push('脑子已经木了，这会儿只想不说话');
  const b = v.body;
  if (b < 35) out.push('身上也乏，坐久了腰背发僵');
  if (out.length > 0) return ['[身上这会儿]', out.join('；') + '。'];
  return [];
}

// ── 以下由 energy.mjs 并入（2026-11-30 查重合并）──
/**
 * 精力与钱袋子（从插件那套 energy/budget 搬过来，自包含版）
 *
 * 插件那边管四件事：累几层、睡点、每天额度、花钱多少。
 * 这里管三件事（睡点/累已在 state.mjs 与 schedule.mjs 里）：
 *   1. 今天花了多少、还能花多少（软线 / 硬线）
 *   2. 这一次调模型值不值得（调用前问一句）
 *   3. 顶到硬线就收手——不调模型、只歇着，等第二天
 *
 * 金额口径：opencode-go 的 deepseek-v4.1-flash 按量折算，粗略用
 *   输入 1 元/百万 token、输出 2 元/百万 token（我们只关心量级，不做财务）。
 */

const CONFIG = path.join(HOME, 'fish-soul-config.json');

export const ENERGY = {
  dailyYuan: 15,
  hardMultiple: 2,
  inPerMillion: 1,
  outPerMillion: 2,
  /** 一次拍的估算成本（元）：心跳类小调用的经验值 */
  beatYuan: 0.01,
  /** 一轮对话的估算成本（元）：带记忆带上下文的经验值 */
  turnYuan: 0.03,
};

export function energyConfig() {
  // 2026-12-05 体检 bug 25/31：以前每次调用都重读一遍配置文件（每拍好几次），
  // 路径还写死在 ${__CYBER_HOME}。改成跟着 mtime 缓存，路径跟 HOME 走。
  let mt = -1;
  try { mt = fs.statSync(CONFIG).mtimeMs; } catch {}
  if (__eCfg && __eCfg.mtime === mt) return __eCfg.cfg;
  const cfg = { ...ENERGY };
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    const b = raw?.budget ?? {};
    if (Number.isFinite(Number(b.dailyYuan))) cfg.dailyYuan = Math.max(0, Number(b.dailyYuan));
    if (Number.isFinite(Number(b.hardMultiple))) cfg.hardMultiple = Math.max(1, Number(b.hardMultiple));
  } catch {}
  __eCfg = { mtime: mt, cfg };
  return cfg;
}
let __eCfg = null;

export function dayStr(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 把 state.energy 对齐到今天；返回今天这一份（不会静默改 state，改的话调用 saveState） */
export function todayEnergy(state, now = Date.now()) {
  const day = dayStr(now);
  if (!state.energy || typeof state.energy !== 'object') state.energy = {};
  const e = state.energy;
  if (e.day !== day) {
    e.day = day;
    e.spendYuan = 0;
    e.calls = 0;
    e.turns = 0;
    e.said = 0;
    e.tools = 0;
    e.hardStopped = false;
    e.proposalDay = '';
    e.rethinkDay = '';
    e.selfDay = '';
  }
  e.spendYuan = Number(e.spendYuan ?? 0);
  e.calls = Number(e.calls ?? 0);
  return e;
}

/** 记一笔花费（元），同时累计调用次数 */
export function noteSpend(state, yuan, now = Date.now()) {
  const e = todayEnergy(state, now);
  const n = Number(yuan);
  if (Number.isFinite(n) && n > 0) e.spendYuan = Math.round((e.spendYuan + n) * 10000) / 10000;
  e.calls = Number(e.calls ?? 0) + 1;
  return e;
}

/** 按 token 用量折算（llm.mjs 的 usage 里是 prompt/completion 或 input/output） */
export function noteUsage(state, usage, now = Date.now()) {
  if (!usage || typeof usage !== 'object') return noteSpend(state, 0, now);
  const cfg = energyConfig();
  const tin = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.input ?? 0);
  const tout = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.output ?? 0);
  const yuan = (tin / 1e6) * cfg.inPerMillion + (tout / 1e6) * cfg.outPerMillion;
  return noteSpend(state, yuan, now);
}

export const USAGE_TODAY = path.join(HOME, 'fish-runtime', 'state', 'usage-today.json');

/**
 * 2026-12-09 主人问「钱都花哪了」查出来的漏洞：预算闸读的是 state.energy.spendYuan（今天才 0.20 元），
 * 真实账单在 usage-today.json（今天 13.4 元 / 906 次）——两者读的不是同一本账，软线 15 硬线 30 从来没被触发过。
 * 现在真实账本说了算：同一天且比本地记的多，就以它为准（取 max，防两边重复记同一笔）。
 */
export function syncWithUsageLedger(state, now = Date.now()) {
  const e = todayEnergy(state, now);
  try {
    const j = JSON.parse(fs.readFileSync(USAGE_TODAY, 'utf8'));
    if (j && j.day === e.day) {
      const y = Number(j.spendYuan || 0);
      if (y > e.spendYuan) e.spendYuan = Math.round(y * 10000) / 10000;
      const c = Number(j.calls || 0);
      if (c > e.calls) e.calls = c;
    }
  } catch {}
  return e;
}

export function snapshotEnergy(state, now = Date.now()) {
  const cfg = energyConfig();
  const e = syncWithUsageLedger(state, now);
  const soft = cfg.dailyYuan;
  const hard = cfg.dailyYuan * cfg.hardMultiple;
  return {
    day: e.day,
    spendYuan: Number(e.spendYuan.toFixed(4)),
    softYuan: soft,
    hardYuan: Number(hard.toFixed(2)),
    leftSoft: Number((soft - e.spendYuan).toFixed(4)),
    leftHard: Number((hard - e.spendYuan).toFixed(2)),
    calls: e.calls,
    hardStopped: e.hardStopped === true,
    overSoft: e.spendYuan >= soft,
    overHard: e.spendYuan >= hard,
  };
}

/**
 * 这一次值不值得调模型。
 * 软线以内：随便；过软线：可以，但要省（回 ok，soft=true）；过硬线：不调（冲他来的消息仍由别处兜）。
 */
export function allowCall(state, now = Date.now(), est = null) {
  const cfg = energyConfig();
  const s = snapshotEnergy(state, now);
  const cost = Number(est ?? cfg.beatYuan);
  if (s.overHard || s.spendYuan + cost > s.hardYuan) {
    const e = todayEnergy(state, now);
    e.hardStopped = true;
    return { ok: false, why: `今天已经花了 ${s.spendYuan.toFixed(2)} 元，顶到硬线 ${s.hardYuan} 元了，先歇着`, snap: s };
  }
  if (s.overSoft) return { ok: true, soft: true, why: `今天花了 ${s.spendYuan.toFixed(2)} 元，过了软线 ${s.softYuan} 元，能省就省`, snap: s };
  return { ok: true, soft: false, why: '', snap: s };
}

/** 顶到硬线之后，这一天剩下的拍都缩成「歇着」 */
export function hardStopped(state, now = Date.now()) {
  return snapshotEnergy(state, now).overHard;
}

export function energyLine(state, now = Date.now()) {
  const s = snapshotEnergy(state, now);
  const parts = [`今天花掉 ${s.spendYuan.toFixed(2)} 元（顶到 ${s.hardYuan} 元我就不干活了）`];
  if (s.overSoft && !s.overHard) parts.push('已经过了舒服的线，能省则省');
  if (s.overHard) parts.push('顶到了，今天收手，只剩歇着');
  return parts.join('；');
}

export function energyStats(state, now = Date.now()) {
  const s = snapshotEnergy(state, now);
  return `${s.day} 花了 ${s.spendYuan.toFixed(2)} 元 / 软线 ${s.softYuan} / 硬线 ${s.hardYuan}｜调模型 ${s.calls} 次`;
}

