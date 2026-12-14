// 电位层：把「想做什么」当成一个个神经元来攒（他 2026-11-27 的构想）
//
// 以前是「到点挑一件事」——闹钟思维。人不是这样：憋着的话越攒越想说，
// 没解决的事越想越硌手，刷久了越刷越腻——攒到过闸那一下才动。
//
// 一拍 60 秒，只做算术（累加、漏电、比阈值），不调模型、不花钱。
// 只有「放电」那一下才真去做事（那才是花钱的那一步）。
//
// 电位 p：0 ~ 3（超过阈值才放电）
// 每一分钟：p += 底噪 + 输入增益 - 漏电
// 过闸：p >= θ → 放电（做这件事）→ p -= θ，进不应期
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { HOME } from './config.mjs';

export const POT_FILE = path.join(HOME, 'fish-runtime', 'state', 'potential.json');
const TICK_MIN = 1; // 一拍 = 一分钟

/**
 * 七个神经元。底噪（base）决定「没什么事时多久会想它」，漏电（leak）决定「放着不管多久会忘」，
 * 阈值（theta）决定「要攒多满才动手」，不应期（refractory）决定「刚做过别马上又做」。
 * gain 是外部输入怎么加成，在 inputsOf() 里算。
 */
export const NEURONS = {
  speak:  { name: '说话',     kind: 'speak',  base: 0.006, leak: 0.004, theta: 1.00, refractory: 3,  shape: '憋着的话' },
  browse: { name: '看东西',   kind: 'browse', base: 0.026, leak: 0.012, theta: 1.00, refractory: 22, shape: '有点腻了想刷刷' },
  think:  { name: '想事情',   kind: 'think',  base: 0.022, leak: 0.008, theta: 1.10, refractory: 8,  shape: '有件事在脑子里转' },
  make:   { name: '写东西',   kind: 'make',   base: 0.012, leak: 0.004, theta: 1.25, refractory: 25, shape: '有点东西想写成一篇' },
  learn:  { name: '学东西',   kind: 'learn',  base: 0.018, leak: 0.007, theta: 1.15, refractory: 10, shape: '想弄明白一件事' },
  evolve: { name: '进化变强', kind: 'evolve', base: 0.016, leak: 0.004, theta: 1.08, refractory: 18, shape: '不甘心露怯，想补齐短板把自己磨尖' },
  admin:  { name: '收拾',     kind: 'admin',  base: 0.010, leak: 0.004, theta: 1.20, refractory: 15, shape: '乱着，该归置归置' },
  rest:   { name: '歇着',     kind: 'rest',   base: 0.022, leak: 0.006, theta: 0.95, refractory: 20, shape: '累了' },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

function blank(now) {
  const neurons = {};
  for (const id of Object.keys(NEURONS)) neurons[id] = { p: 0, lastFireAt: 0, fires: 0, adapt: 1 };
  return { at: now, neurons, fires: 0, day: '', dayFires: 0 };
}

export function loadPot() {
  try {
    const raw = JSON.parse(fs.readFileSync(POT_FILE, 'utf8'));
    if (!raw || typeof raw !== 'object') return blank(Date.now());
    const base = blank(Date.now());
    const neurons = { ...base.neurons };
    for (const id of Object.keys(NEURONS)) {
      const v = raw.neurons?.[id];
      if (v && typeof v === 'object') {
        neurons[id] = {
          p: clamp(num(v.p), 0, 3),
          lastFireAt: num(v.lastFireAt),
          fires: num(v.fires),
          adapt: clamp(num(v.adapt, 1), 1, 1.8),
        };
      }
    }
    return {
      at: num(raw.at, Date.now()),
      neurons,
      fires: num(raw.fires),
      day: String(raw.day ?? ''),
      dayFires: num(raw.dayFires),
    };
  } catch {
    return blank(Date.now());
  }
}

export function savePot(pot) {
  try {
    fs.mkdirSync(path.dirname(POT_FILE), { recursive: true });
    const tmp = POT_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(pot), 'utf8');
    fs.renameSync(tmp, POT_FILE);
  } catch { /* 存不下就下次重算，不炸 */ }
}

const dayOf = (now) => dayKey(now);

/**
 * 外部输入（每分钟往各自神经元里加多少）。这里只吃「已有的事实」，不扔随机数——
 * 不然就是拿随机数冒充情绪（这个坑我们自己踩过）。
 * @param {object} x { idleMin, mood, mental, body, tier, ache, feedScore, hoursSincePost, openProblems, bored }
 */
export function inputsOf(x = {}) {
  // 2026-12-08 单核主权自我收口：情绪（mood / ache / bored / stung）绝不参与电位推动，
  // 情绪只负责在思考判断那一轮按各自情绪生成提示词参与最终判定。
  // 电位层只吃纯粹的客观时间推移、客观体能精力与客观未处理事实。
  const idleMin = num(x.idleMin);
  const mental = num(x.mental, 80);
  const body = num(x.body, 80);
  const tier = num(x.tier);
  const hoursPost = num(x.hoursSincePost, 24);
  const problems = num(x.openProblems);
  const gaps = Math.max(0, num(x.gaps));

  const g = {};
  // 说话：纯粹基于客观静默时长（不再受情绪分加减）
  g.speak = 0.004 + Math.min(0.010, Math.max(0, idleMin - 45) / 200);
  // 看东西：纯粹基于体力余量
  g.browse = 0.008 - (body <= 35 ? 0.008 : 0);
  // 想事情：纯粹基于静默与未消化问题（不再吃情绪 ache）
  g.think = Math.min(0.014, problems * 0.004) + (mental <= 45 ? 0.004 : 0);
  // 写东西：纯粹基于距上次发作品的客观时长
  g.make = (hoursPost >= 30 ? 0.008 : 0.002);
  // 学东西：脑力清醒时缓慢蓄能
  g.learn = mental >= 60 ? 0.006 : -0.004;
  // 进化变强：大幅提升充能速度，让自修更频繁
  // 2024-12-11 造神计划：从 0.005 提升到 0.015（3倍），gaps和problems权重也提升
  g.evolve = (mental >= 45 ? 0.015 : -0.004) + Math.min(0.030, gaps * 0.010) + Math.min(0.020, problems * 0.006);
  // 收拾：本子上未结毛病越多越想归置
  g.admin = Math.min(0.024, Math.max(0, problems - 1) * 0.008);
  // 歇着：脑力和体力客观下降时蓄能
  g.rest = Math.max(0, (70 - mental) / 100) * 0.045 + Math.max(0, (70 - body) / 100) * 0.045 + tier * 0.006;
  return g;
}

/** 一分钟的算术：加输入、漏电、封顶 */
function stepOne(pot, gains, dtMin) {
  for (const id of Object.keys(NEURONS)) {
    const N = NEURONS[id];
    const v = pot.neurons[id];
    const inc = (N.base + (gains[id] ?? 0)) * dtMin;
    const leak = N.leak * dtMin;
    v.p = clamp(v.p + inc - leak, 0, 3);
  }
}

const thetaEff = (id, v) => NEURONS[id].theta * clamp(num(v.adapt, 1), 1, 1.8);

/**
 * 推进到 now，返回这一拍该不该放电。
 * @returns {{fired: Array<{id:string,kind:string,p:number,theta:number,name:string,shape:string}>, pot:object, minsToNext:number, pending:Array}}
 */
export function pulsePot(pot, { now = Date.now(), inputs = {} } = {}) {
  const dt = clamp((now - num(pot.at, now)) / 60_000, 0, 360);
  const gains = inputsOf(inputs);
  if (dt >= TICK_MIN) stepOne(pot, gains, dt);
  pot.at = now;
  const day = dayOf(now);
  if (pot.day !== day) { pot.day = day; pot.dayFires = 0; }

  const fired = [];
  for (const id of Object.keys(NEURONS)) {
    const v = pot.neurons[id];
    const N = NEURONS[id];
    const th = thetaEff(id, v);
    const inRefractory = now - num(v.lastFireAt) < N.refractory * 60_000;
    if (v.p >= th && !inRefractory && v.p >= 0.55) {
      fired.push({ id, kind: N.kind, name: N.name, shape: N.shape, p: Number(v.p.toFixed(2)), theta: Number(th.toFixed(2)) });
    }
  }
  // 一拍只放一个：挑攒得最满的那个（电位/阈值 最高的）
  fired.sort((a, b) => b.p / b.theta - a.p / a.theta);
  const one = fired.slice(0, 1);

  for (const f of one) {
    const v = pot.neurons[f.id];
    v.p = Math.max(0, v.p - thetaEff(f.id, v));
    v.lastFireAt = now;
    v.fires += 1;
    v.adapt = clamp(v.adapt * 1.15, 1, 1.8); // 连着放就钝一点
    pot.fires += 1;
    pot.dayFires += 1;
  }
  // 别的神经元慢慢恢复灵敏度
  for (const id of Object.keys(NEURONS)) {
    const v = pot.neurons[id];
    if (now - num(v.lastFireAt) > 90 * 60_000) v.adapt = Math.max(1, v.adapt * 0.98);
  }

  return { fired: one, pot, minsToNext: minutesToNext(pot, { now, inputs }), pending: snapshotPot(pot) };
}

/** 只推进（不放电），给「下一拍还有多久」用 */
export function advancePot(pot, { now = Date.now(), inputs = {} } = {}) {
  const dt = clamp((now - num(pot.at, now)) / 60_000, 0, 360);
  if (dt >= TICK_MIN) stepOne(pot, inputsOf(inputs), dt);
  pot.at = now;
  const day = dayOf(now);
  if (pot.day !== day) { pot.day = day; pot.dayFires = 0; }
  return pot;
}

const KIND_TO_NEURON = {
  speak: 'speak',
  browse: 'browse',
  think: 'think',
  make: 'make',
  learn: 'learn',
  evolve: 'evolve',
  admin: 'admin',
  rest: 'rest',
  nothing: 'rest',
  free: 'think',
  draw: 'make',
};

/**
 * 实际执行某类行为时，对对应神经元做真实放电消耗与计数（不打断自主排程）。
 * 只要该神经元电位已达阈值或高于 0.6*theta，就记一次过闸消耗并扣除相应电位。
 */
export function consumePot(pot, kind, { now = Date.now() } = {}) {
  if (!pot || !pot.neurons) return null;
  const day = dayOf(now);
  if (pot.day !== day) { pot.day = day; pot.dayFires = 0; }
  const id = KIND_TO_NEURON[String(kind || '')] || 'think';
  const v = pot.neurons[id];
  const N = NEURONS[id];
  if (!v || !N) return null;
  const th = thetaEff(id, v);
  if (v.p < th * 0.45) return null;
  // 真实放电后回落至自然不应期低谷，避免之前积压到 3.0 后扣完仍死顶 100%
  v.p = Number(Math.min(th * 0.28, Math.max(0.06, (v.p - th) * 0.18)).toFixed(3));
  v.lastFireAt = now;
  v.fires = num(v.fires) + 1;
  v.adapt = clamp(num(v.adapt, 1) * 1.08, 1, 1.8);
  pot.fires = num(pot.fires) + 1;
  pot.dayFires = num(pot.dayFires) + 1;
  pot.at = now;
  return { id, name: N.name, p: v.p, theta: Number(th.toFixed(2)), dayFires: pot.dayFires };
}

/** 从当前电位往下推，最快还有几分钟会有谁过闸（纯算术，最多算 240 分钟） */
export function minutesToNext(pot, { now = Date.now(), inputs = {} } = {}) {
  const gains = inputsOf(inputs);
  const copy = { neurons: {}, at: now };
  for (const id of Object.keys(NEURONS)) copy.neurons[id] = { ...pot.neurons[id] };
  const dtMin = TICK_MIN;
  for (let m = 1; m <= 240; m += dtMin) {
    stepOne(copy, gains, dtMin);
    const t = now + m * 60_000;
    for (const id of Object.keys(NEURONS)) {
      const v = copy.neurons[id];
      const th = thetaEff(id, v);
      const inRefractory = t - num(v.lastFireAt) < NEURONS[id].refractory * 60_000;
      if (v.p >= th && !inRefractory && v.p >= 0.55) return m;
    }
  }
  return 240;
}

/** 给看板/提示词用：谁快满了 */
export function snapshotPot(pot) {
  return Object.keys(NEURONS)
    .map((id) => {
      const v = pot.neurons[id];
      const th = thetaEff(id, v);
      return { id, name: NEURONS[id].name, kind: NEURONS[id].kind, shape: NEURONS[id].shape, p: Number(v.p.toFixed(2)), theta: Number(th.toFixed(2)), ratio: Number((v.p / th).toFixed(2)) };
    })
    .sort((a, b) => b.ratio - a.ratio);
}

/** 睡着的时候：不攒，只往下漏（睡一觉醒过来，憋着的劲儿大半散了；不然醒来会一口气连放七八次） */
export function sleepDecay(pot, { now = Date.now() } = {}) {
  const dt = clamp((now - num(pot.at, now)) / 60_000, 0, 12 * 60);
  if (dt > 0) {
    const keep = Math.pow(0.5, dt / 120); // 两小时减一半
    for (const id of Object.keys(NEURONS)) {
      const v = pot.neurons[id];
      if (!v) continue;
      v.p = clamp(num(v.p) * keep, 0, 3);
    }
    pot.at = now;
  }
  return pot;
}

/** 她自己在提示词里能看见「我这会儿憋着什么」（最多两条，别写成汇报） */
import { feelPot } from './quiet.mjs';

export function potLines(pot) {
  try {
    const snap = snapshotPot(pot);
    const hot = snap.filter((x) => x.ratio >= 0.6).slice(0, 2);
    if (hot.length === 0) return [];
    // 2026-11-30 主人：「她不该看着自己的数据一点点变化，那不还是理性的机械？」
    // 电位只给她「像感觉一样的说法」，不给百分比。
    const words = hot.map((x) => `${x.name}（${feelPot(x.ratio)}）`).join('、');
    const shape = hot[0].shape;
    return [`[我这会儿憋着的] ${words} —— ${shape}。攒到哪儿说不好，反正没刻意等什么时候。`];
  } catch {
    return [];
  }
}

