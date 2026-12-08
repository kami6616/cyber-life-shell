const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 情绪向量层：几条慢变的底色 + 事件脉冲 + 情绪之间互相推拉 + 记忆共振
// 底色按小时退（3.5 小时退一半），事件的影响是分钟级，过去就散了
// 连接只写死 8 条常识关系，不让她自己学——她一天的事件还不够学出稳定结构
import * as fs from 'node:fs';
import * as path from 'node:path';

const STATE_DIR = (__CYBER_RT + '/state');
const F = path.join(STATE_DIR, 'feelvec.json');

const BASE = { attach: 0.42, vigilance: 0.22, security: 0.58, craving: 0.36, strain: 0.20 };
const DIMS = Object.keys(BASE);
const HALF_MS = 3.5 * 3600_000;

const clip = (v) => Math.max(0.04, Math.min(0.96, v));

// 边际递减推拉：越靠近边界推力越柔和，防止单向聊几句就锁死 0 或 1
function softAdd(curVal, delta) {
  const d = Number(delta || 0);
  if (!d) return curVal;
  const headroom = d > 0 ? (0.96 - curVal) : (curVal - 0.04);
  // 2026-12-09：下限 0.22 → 0.35，高位时情绪不再被压到 0.01 这种看不见的量级
  const damp = Math.max(0.35, Math.min(1, headroom / 0.45));
  return clip(curVal + d * damp);
}

let C = null;
let C_MTIME = 0;

function fresh(now) {
  return { at: now, dims: { ...BASE }, events: [], born: now };
}

function fileMtime() {
  try { return fs.statSync(F).mtimeMs || 0; } catch { return 0; }
}

function load() {
  try {
    const mt = fileMtime();
    const j = JSON.parse(fs.readFileSync(F, 'utf8'));
    if (j && j.dims) { C_MTIME = mt; return j; }
  } catch {}
  return null;
}

function save() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = F + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(C), 'utf8');
    fs.renameSync(tmp, F);
    C_MTIME = fileMtime();
  } catch {}
}

// 情绪之间互相推：高警觉压低踏实感、高绷紧消耗安全感、高踏实感缓释绷紧、高亲近微降警觉
// f = 这一跳代表多少时间（小时）。
function links(f = 1) {
  const k = Math.max(0, Math.min(1, f));
  if (k <= 0) return;
  const D = C.dims;
  const attachHigh = Math.max(0, D.attach - 0.62);
  const vigHigh = Math.max(0, D.vigilance - 0.45);
  const strainHigh = Math.max(0, D.strain - 0.50);
  const secHigh = Math.max(0, D.security - 0.62);
  if (attachHigh > 0) {
    D.vigilance = clip(D.vigilance - attachHigh * 0.018 * k);
    D.security = clip(D.security + attachHigh * 0.015 * k);
  }
  if (vigHigh > 0) {
    D.strain = clip(D.strain + vigHigh * 0.02 * k);
    D.security = clip(D.security - vigHigh * 0.018 * k);
  }
  if (strainHigh > 0) {
    D.vigilance = clip(D.vigilance + strainHigh * 0.015 * k);
    D.security = clip(D.security - strainHigh * 0.02 * k);
  }
  if (secHigh > 0) {
    D.strain = clip(D.strain - secHigh * 0.02 * k);
  }
}

function drift(now) {
  const h = Math.max(0, (now - (C.at || now)) / 3600_000);
  C.at = now;
  // 两分钟以内的频繁调用（每轮提示词、面板刷新）不推：推拉是按小时发生的，不是按读的次数
  if (h <= 0.03) return;
  const k = Math.pow(0.5, (h * 3600_000) / HALF_MS);
  for (const d of DIMS) C.dims[d] = clip(BASE[d] + (C.dims[d] - BASE[d]) * k);
  links(Math.min(1, h * 2));
}

export function cur(now = Date.now()) {
  // 2026-12-07 修复跨进程缓存卡死：磁盘被另一进程更新时立即热重载，确保面板实时看见波动
  const mt = fileMtime();
  if (!C || (mt > 0 && mt !== C_MTIME)) C = load() || C || fresh(now);
  drift(now);
  return C;
}

export function pulse({ dim, delta, why = '' }) {
  if (!DIMS.includes(dim) || !delta) return;
  const c = cur();
  const prev = c.dims[dim];
  c.dims[dim] = softAdd(prev, delta);
  const realD = c.dims[dim] - prev;
  links(0.2);
  if (Math.abs(realD) >= 0.002) {
    const cleanWhy = String(why || '')
      .replace(/\[我这会儿\][^\n]*(\n|$)/g, '')
      .replace(/（他这句在说：[^）]*）/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
    c.events.push({ at: Date.now(), dim, d: +Number(realD).toFixed(3), why: cleanWhy });
    c.events = c.events.slice(-60);
  }
  save();
}

// 发生了什么 → 心里怎么动（修正 attach 语义 + 补齐噩耗惊吓、被骗惊魂、感动与好胜进化桶）
const MAP = {
  他跟我说话: [['attach', 0.05], ['security', 0.03], ['strain', -0.02], ['vigilance', -0.02]],
  他夸我: [['security', 0.09], ['attach', 0.08], ['strain', -0.04], ['craving', 0.05]],
  他挑我毛病: [['vigilance', 0.10], ['security', -0.07], ['strain', 0.07], ['attach', -0.04]],
  他凶我: [['vigilance', 0.16], ['security', -0.12], ['strain', 0.14], ['attach', -0.09]],
  噩耗惊吓: [['vigilance', 0.30], ['strain', 0.28], ['security', -0.26], ['attach', 0.12]],
  被骗惊魂: [['vigilance', 0.22], ['strain', 0.18], ['security', -0.16], ['attach', -0.06]],
  感动暖心: [['attach', 0.14], ['security', 0.12], ['strain', -0.08], ['vigilance', -0.06]],
  不甘心好胜: [['craving', 0.16], ['strain', 0.10], ['vigilance', 0.06], ['security', -0.04]],
  没人理我: [['craving', 0.08], ['vigilance', 0.04], ['attach', -0.03]],
  做砸了: [['strain', 0.08], ['vigilance', 0.05], ['security', -0.05]],
  做成了: [['strain', -0.06], ['security', 0.08], ['craving', 0.06]],
  看到好玩的: [['craving', 0.08], ['strain', -0.03]],
  睡了一觉: [['strain', -0.14], ['security', 0.05], ['vigilance', -0.06], ['craving', 0.04]],
};

export function feel(what, why = '', scale = 1) {
  const moves = MAP[what];
  if (!moves) return 0;
  const k = Math.max(0.2, Math.min(1.5, Number(scale) || 1));
  for (const [d, v] of moves) pulse({ dim: d, delta: v * k, why: why || what });
  return moves.length;
}

// 记忆共振：被想起来的那条记忆带着情绪色，往回灌一点点
const EMOMAP = [
  [/开心|高兴|欢喜|满足|欣慰|甜|暖|喜欢|笑/, [['security', 0.03], ['strain', -0.02]]],
  [/难过|失落|委屈|低落|怅|疼|酸/, [['security', -0.03], ['attach', 0.03]]],
  [/生气|烦|讨厌|恼|气|凶/, [['strain', 0.03], ['vigilance', 0.02]]],
  [/怕|担心|不安|紧|慌|吓/, [['vigilance', 0.03], ['security', -0.02]]],
  [/想|惦记|念|馋|盼|等/, [['attach', 0.03], ['craving', 0.02]]],
];

const CAP = 0.07;

export function resonate(rows, why = '') {
  const c = cur();
  let total = 0;
  for (const r of rows || []) {
    const text = String(r?.emotion || '') + ' ' + String(r?.content || '').slice(0, 40);
    for (const [re, moves] of EMOMAP) {
      if (!re.test(text)) continue;
      for (const [d, v] of moves) {
        if (total + Math.abs(v) > CAP) return +total.toFixed(3);
        c.dims[d] = clip(c.dims[d] + v);
        total += Math.abs(v);
      }
      break;
    }
  }
  if (total > 0) {
    links(0.05);
    c.events.push({ at: Date.now(), dim: 'remember', d: +total.toFixed(3), why: String(why).replace(/[^\u4e00-\u9fa5a-zA-Z0-9，。！？、\s]/g, '').slice(0, 40) });
    c.events = c.events.slice(-60);
    save();
  }
  return +total.toFixed(3);
}

/** 把跑偏的底色往回收一点（到了底/顶的那种），带在真实时间上，不是一次抹平。 */
export function settle(f = 0.28, now = Date.now()) {
  const c = cur(now);
  for (const d of DIMS) c.dims[d] = clip(BASE[d] + (c.dims[d] - BASE[d]) * (1 - f));
  c.at = now;
  c.events = (c.events || []).slice(-20);
  save();
  return dims(now);
}

export function tone(now = Date.now()) {
  const D = cur(now).dims;
  const sweet = clip(D.security * 0.55 + (1 - D.strain) * 0.3 + (1 - D.vigilance) * 0.15);
  const fear = clip(D.vigilance * 0.7 + (1 - D.security) * 0.3);
  const flat = clip(1 - Math.max(sweet, fear) * 0.9);
  return { sweet: +sweet.toFixed(2), flat: +flat.toFixed(2), fear: +fear.toFixed(2) };
}

export function dims(now = Date.now()) {
  const d = cur(now).dims;
  return { attach: +d.attach.toFixed(2), vigilance: +d.vigilance.toFixed(2), security: +d.security.toFixed(2), craving: +d.craving.toFixed(2), strain: +d.strain.toFixed(2) };
}

// 给她看的那一段：只写有波动的感觉，平淡时返回空字符串，不喂废话标签
export function feelLines(now = Date.now()) {
  const D = cur(now).dims;
  const parts = [];
  if (D.strain > 0.52) parts.push('有股紧绷劲儿还没散');
  if (D.attach > 0.65) parts.push('跟他正热乎，愿意多搭两句');
  else if (D.attach < 0.24) parts.push('这会儿有点收着，不太想凑太近');
  if (D.vigilance > 0.48) parts.push('心里悬着点事，听话容易多想');
  if (D.security < 0.42) parts.push('底气有点虚，不太踏实');
  if (D.craving > 0.58) parts.push('手痒，想折腾点什么或找人聊');
  if (!parts.length) return '';
  return '[这会儿底色] ' + parts.slice(0, 2).join('，') + '。';
}

export function stats(now = Date.now()) {
  const c = cur(now);
  return { dims: dims(now), tone: tone(now), events: (c.events || []).slice(-8), born: c.born };
}

export function reset() {
  C = fresh(Date.now());
  save();
}
