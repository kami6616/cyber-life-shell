// 自我进化护栏（纯本地 0 Token）：
// 1. 跨天证据年轮聚合器（4天半衰期 + 跨>=2天 + >=3条独立证据 + 单日上限±0.02）
// 2. 反刍保真闸门 + 过期栅栏（情绪峰值防冻结 + 破功词/极端疏离拦截 + epoch/turn 过期校验）
// 3. 情感褪色偏差（刺痛10天半衰期 / 暖意365天半衰期）与品味演化留痕（status: 'evolved'）
// 4. 错误复发率统计闭环（detected / repeated / verifiedOk）

import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const STATE_DIR = path.join(RUNTIME_ROOT, 'state');
const RINGS_FILE = path.join(STATE_DIR, 'growth-rings.json');
const TASTE_FILE = path.join(STATE_DIR, 'taste-evolution.json');

const VALID_TRAITS = new Set([
  'autonomy_backbone',
  'trust_depth',
  'playful_boldness',
  'emotional_resilience',
  'opinionated_taste',
]);

const HARD_TECH_JARGON_RE = /(?:作为(?:一个|一名)?\s*(?:AI|人工智能|大语言模型|语言模型|助手)|我是(?:AI|人工智能|助手)|提示词|系统指令|token|JSON|API|状态机|上下文窗口)/i;
const SWEEPING_ALIENATION_RE = /(?:他总在控制我|他根本不在乎我|我不想再亲近|我要保持距离|彻底失望|再也不想理他|以后都保持距离|不再喜欢他)/;

function readJsonSafe(fp, fallback) {
  try {
    if (!fs.existsSync(fp)) return fallback;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(fp, data) {
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = `${fp}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, fp);
    return true;
  } catch {
    return false;
  }
}

function localDayStr(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultRingsData() {
  return {
    traits: {
      autonomy_backbone: 0.62,
      trust_depth: 0.72,
      playful_boldness: 0.60,
      emotional_resilience: 0.58,
      opinionated_taste: 0.60,
    },
    dailyDelta: {},
    usedEvidenceIds: {},
    pendingEvidence: {},
    milestones: [],
  };
}

/**
 * 1. 跨天证据年轮聚合器
 * 同一 evidenceId 永不重复计权；4天半衰期衰减；需跨>=2天且>=3条独立证据且衰减分>=1.4才微调，单日硬上限±0.02。
 */
export function accumulateGrowthEvidence({
  trait = 'autonomy_backbone',
  signalStrength = 0.55,
  evidenceId = '',
  reason = '',
  direction = 1,
  windowDays = 7,
  minDistinctDays = 2,
  minDistinctEvidence = 3,
  scoreThreshold = 1.4,
  now = Date.now(),
  storePath = RINGS_FILE,
} = {}) {
  const eid = String(evidenceId || '').trim();
  if (!eid) return { accepted: false, triggered: false, reason: 'EMPTY_EVIDENCE_ID' };
  const targetTrait = VALID_TRAITS.has(trait) ? trait : 'autonomy_backbone';
  const dirSign = Number(direction) >= 0 ? 1 : -1;
  const strength = Math.max(0.05, Math.min(1.0, Number(signalStrength) || 0.5));
  const day = localDayStr(now);

  const data = readJsonSafe(storePath, defaultRingsData());
  data.traits = data.traits || defaultRingsData().traits;
  data.dailyDelta = data.dailyDelta || {};
  data.usedEvidenceIds = data.usedEvidenceIds || {};
  data.pendingEvidence = data.pendingEvidence || {};
  data.milestones = Array.isArray(data.milestones) ? data.milestones : [];

  const used = new Set(Array.isArray(data.usedEvidenceIds[targetTrait]) ? data.usedEvidenceIds[targetTrait] : []);
  if (used.has(eid)) {
    return { accepted: false, triggered: false, reason: 'EVIDENCE_ALREADY_CONSUMED' };
  }

  const cutoff = now - Math.max(1, Number(windowDays) || 7) * 86_400_000;
  let buf = Array.isArray(data.pendingEvidence[targetTrait]) ? data.pendingEvidence[targetTrait] : [];
  buf = buf.filter((x) => Number(x?.at || 0) >= cutoff);

  if (buf.some((x) => String(x?.evidenceId || '') === eid)) {
    data.pendingEvidence[targetTrait] = buf;
    writeJsonSafe(storePath, data);
    return { accepted: false, triggered: false, reason: 'DUPLICATE_PENDING_EVIDENCE' };
  }

  buf.push({
    evidenceId: eid,
    at: now,
    day,
    strength: Number(strength.toFixed(3)),
    direction: dirSign,
    reason: String(reason || '').slice(0, 80),
  });
  data.pendingEvidence[targetTrait] = buf.slice(-40);

  const sameDir = buf.filter((x) => Number(x.direction) === dirSign);
  let decayedScore = 0;
  for (const x of sameDir) {
    const ageDays = Math.max(0, (now - Number(x.at || now)) / 86_400_000);
    decayedScore += Number(x.strength || 0) * Math.pow(0.5, ageDays / 4.0);
  }
  const distinctDays = new Set(sameDir.map((x) => x.day).filter(Boolean)).size;
  const distinctEids = sameDir.map((x) => x.evidenceId);

  if (distinctDays >= minDistinctDays && distinctEids.length >= minDistinctEvidence && decayedScore >= scoreThreshold) {
    const rawDelta = dirSign * Math.min(0.015, 0.008 + 0.003 * (decayedScore - scoreThreshold));
    const dayKey = `${day}:${targetTrait}`;
    const usedToday = Number(data.dailyDelta[dayKey] || 0);
    const remaining = dirSign > 0 ? Math.max(0, 0.02 - usedToday) : Math.max(0, 0.02 + usedToday);
    const actualDelta = dirSign * Number(Math.min(Math.abs(rawDelta), remaining).toFixed(4));

    if (Math.abs(actualDelta) < 0.0001) {
      writeJsonSafe(storePath, data);
      return { accepted: true, triggered: false, reason: 'DAILY_CAP_REACHED', decayedScore: Number(decayedScore.toFixed(3)) };
    }

    const oldVal = Number(data.traits[targetTrait] ?? 0.6);
    const newVal = Number(Math.max(0.1, Math.min(0.98, oldVal + actualDelta)).toFixed(4));
    data.traits[targetTrait] = newVal;
    data.dailyDelta[dayKey] = Number((usedToday + actualDelta).toFixed(4));

    for (const id of distinctEids) used.add(id);
    data.usedEvidenceIds[targetTrait] = [...used].slice(-200);
    const consumed = new Set(distinctEids);
    data.pendingEvidence[targetTrait] = buf.filter((x) => !consumed.has(x.evidenceId));
    data.milestones.push({
      at: now,
      day,
      trait: targetTrait,
      from: oldVal,
      to: newVal,
      delta: actualDelta,
      reason: `跨${distinctDays}天累计${distinctEids.length}条真实经历：${String(reason || '').slice(0, 48)}`,
    });
    if (data.milestones.length > 80) data.milestones = data.milestones.slice(-80);
    writeJsonSafe(storePath, data);
    return {
      accepted: true,
      triggered: true,
      trait: targetTrait,
      from: oldVal,
      to: newVal,
      delta: actualDelta,
      decayedScore: Number(decayedScore.toFixed(3)),
    };
  }

  writeJsonSafe(storePath, data);
  return {
    accepted: true,
    triggered: false,
    distinctDays,
    evidenceCount: distinctEids.length,
    decayedScore: Number(decayedScore.toFixed(3)),
  };
}

/**
 * 2. 反刍保真闸门 + 过期栅栏
 */
export function verifyReflectionIntegrity(candidate, {
  prevNarrative = '',
  moodScore = 50,
  hurtLevel = 0,
  baseEpoch = null,
  currentEpoch = null,
  hasObservedConflict = false,
} = {}) {
  if (baseEpoch !== null && currentEpoch !== null && Number(currentEpoch) !== Number(baseEpoch)) {
    return { ok: false, text: prevNarrative, reason: 'STALE_EPOCH_DISCARDED' };
  }
  const s = String(candidate || '').replace(/\s+/g, ' ').trim();
  if (s.length < 4) {
    return { ok: false, text: prevNarrative, reason: 'TOO_SHORT' };
  }
  if (HARD_TECH_JARGON_RE.test(s)) {
    return { ok: false, text: prevNarrative, reason: 'TECH_JARGON_OR_AI_BREAK' };
  }
  if (SWEEPING_ALIENATION_RE.test(s) && !hasObservedConflict) {
    return { ok: false, text: prevNarrative, reason: 'UNGROUNDED_ALIENATION_DRIFT' };
  }
  if ((Number(hurtLevel) >= 0.7 || Number(moodScore) <= 22) && /(?:再也不|彻底失望|保持距离|不再喜欢)/.test(s)) {
    return { ok: false, text: prevNarrative, reason: 'TRANSIENT_MOOD_FREEZE_BLOCKED' };
  }
  return { ok: true, text: s.slice(0, 240), reason: 'OK' };
}

/**
 * 3. 情感褪色偏差（Fading Affect Bias）：刺痛10天半衰期，暖意365天半衰期且重温微涨
 */
export function calcFadingAffect({
  createdAt = Date.now(),
  warmthScore = 0.72,
  painScore = 0.15,
  resonanceCount = 1,
  now = Date.now(),
} = {}) {
  const ageDays = Math.max(0, (now - Number(createdAt || now)) / 86_400_000);
  const rawW = Math.max(0, Math.min(1, Number(warmthScore ?? 0.72)));
  const rawP = Math.max(0, Math.min(1, Number(painScore ?? 0.15)));
  const resCnt = Math.max(1, Number(resonanceCount || 1));

  const effPain = Number((rawP * Math.pow(0.5, ageDays / 10.0)).toFixed(3));
  const recallBonus = Math.min(0.20, 0.03 * (resCnt - 1));
  const effWarmth = Number(Math.min(0.99, rawW * Math.pow(0.5, ageDays / 365.0) + recallBonus).toFixed(3));
  const rosyScore = Number((effWarmth - effPain).toFixed(3));

  return {
    ageDays: Number(ageDays.toFixed(1)),
    rawWarmth: rawW,
    rawPain: rawP,
    effWarmth,
    effPain,
    rosyScore,
    rosyFiltered: ageDays >= 7 && effPain < rawP * 0.7 && effWarmth >= 0.65,
  };
}

/**
 * 3b. 品味演化留痕：喜好反转时不覆盖删除旧记录，旧记录标 status='evolved'
 */
export function recordTasteEvolution({
  item = '',
  polarity = 1,
  story = '',
  now = Date.now(),
  storePath = TASTE_FILE,
} = {}) {
  const cleanItem = String(item || '').trim().slice(0, 48);
  if (cleanItem.length < 2) return { ok: false, reason: 'EMPTY_ITEM' };
  const pol = Number(polarity) >= 0 ? 1 : -1;
  const cleanStory = String(story || '').trim().slice(0, 140);

  const data = readJsonSafe(storePath, { items: [] });
  data.items = Array.isArray(data.items) ? data.items : [];
  const activeIdx = data.items.findIndex((x) => x.status === 'active' && x.item === cleanItem);

  let evolved = false;
  if (activeIdx >= 0) {
    const cur = data.items[activeIdx];
    if (Number(cur.polarity) === pol) {
      cur.confidence = Number(Math.min(0.99, Number(cur.confidence || 0.65) + 0.08).toFixed(2));
      if (cleanStory) cur.story = cleanStory;
      cur.updatedAt = now;
    } else {
      cur.status = 'evolved';
      cur.updatedAt = now;
      evolved = true;
      data.items.push({
        item: cleanItem,
        polarity: pol,
        confidence: 0.68,
        story: cleanStory,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
    }
  } else {
    data.items.push({
      item: cleanItem,
      polarity: pol,
      confidence: 0.68,
      story: cleanStory,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
  }

  if (data.items.length > 200) data.items = data.items.slice(-200);
  writeJsonSafe(storePath, data);
  return { ok: true, evolved, item: cleanItem, polarity: pol };
}

/**
 * 4. 错误复发率计算
 */
export function computeRepeatErrorRate(ledgerItems = []) {
  let detected = 0;
  let repeated = 0;
  let verifiedOk = 0;
  for (const it of ledgerItems) {
    detected += Math.max(1, Number(it?.detected || 1));
    if (it?.status === 'needs_deeper_fix' || Number(it?.repeated || 0) > 0) {
      repeated += Math.max(1, Number(it?.repeated || 1));
    }
    if (it?.status === 'verified' || Number(it?.verifiedOk || 0) > 0) {
      verifiedOk += Math.max(1, Number(it?.verifiedOk || 1));
    }
  }
  return {
    detected,
    repeated,
    verifiedOk,
    repeatErrorRate: detected > 0 ? Number((repeated / detected).toFixed(3)) : 0,
  };
}
