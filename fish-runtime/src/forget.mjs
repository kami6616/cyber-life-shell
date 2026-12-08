// 记性会淡：给每条记忆算一个「还清楚吗」的分，模糊的她自己知道模糊。
// 只读 soul.db：算分不落盘，真要把衰减写回库，等主人点头再做。

import { openDb, recall, releaseDb } from './memory.mjs';
import { cachedCosine } from './vec.mjs';

const DAY = 86_400_000;

// 不同东西忘得不一样快：核心的事一年都记得，一时的感受两周就淡
const HALF_LIFE = {
  // 知识：他教过的概念不跟着日子变旧（2026-11-29）
  knowledge: 180,
  core: 365,
  diary: 90,
  weekly: 60,
  fact: 45,
  event: 30,
  episode: 20,
  feeling: 14,
};

function daysSince(ts, now) {
  const t = Number(ts || 0);
  if (!t) return 999;
  return Math.max(0, (now - t) / DAY);
}

function importanceFactor(imp) {
  const i = Math.max(1, Math.min(5, Number(imp) || 2));
  // 1 → 0.45，5 → 1.35
  return 0.45 + ((i - 1) / 4) * 0.9;
}

/** 0~1.x：越高越清楚 */
export function strengthOf(row, now = Date.now()) {
  const kind = String(row?.kind ?? 'fact');
  const hl = HALF_LIFE[kind] ?? 30;
  // 用「最后一次被想起来」算，没人提它就跟着时间淡
  const last = Number(row?.last_recalled_at || 0) || Number(row?.created_at || 0);
  const d = daysSince(last, now);
  const decay = Math.pow(0.5, d / hl);
  const touch = 1 + 0.15 * Math.log(1 + Number(row?.recall_count || 0));
  const locked = Number(row?.importance_locked) === 1 ? 1.25 : 1;
  return importanceFactor(row?.importance) * decay * touch * locked;
}

export function tierOf(strength) {
  if (strength >= 0.55) return 'clear';
  if (strength >= 0.22) return 'fuzzy';
  return 'faded';
}

const TIER_WORD = { clear: '', fuzzy: '（这个我有点模糊了）', faded: '（这个我只剩个影子了）' };

/** 检索：真双路（关键词+全量向量 RRF + 星图弹跳）再乘上清楚度，向量相似度真正进入最终排位 */
export function recallWithFuzz(db, query, { limit = 8, days = 200, now = Date.now(), qvec = null, mood = null } = {}) {
  const rows = recall(db, query, { limit: Math.max(limit * 3, 12), days, mood, qvec });
  const orderedMain = rows.filter((r) => !r.hop);
  const minMain = orderedMain.length ? Math.min(...orderedMain.map((r) => Number(r.score || 0))) : 1;
  // 修复旧 Bug：此前向量重排后又被 r.score*boost 覆盖白算；现在把 vecScore/cachedCosine 真正计入最终 rank
  const scored = rows.map((r) => {
    const st = strengthOf(r, now);
    const tier = tierOf(st);
    const boost = tier === 'clear' ? 1 : tier === 'fuzzy' ? 0.92 : 0.72;
    const cos = r.vecScore != null ? Number(r.vecScore) : (qvec ? cachedCosine(r.id, qvec) : null);
    const vecBonus = cos != null && cos > 0 ? cos * 2.2 : 0;
    const hopRank = r.hop ? Math.max(0.4, minMain * 0.85) * (1 + Number(r.importance || 2) * 0.04) + vecBonus * 0.5 : 0;
    const rank = r.hop ? hopRank : (Number(r.score || 0) + vecBonus) * boost;
    return { row: r, tier, strength: Number(st.toFixed(3)), cos: cos != null ? Number(cos.toFixed(3)) : null, rank: Number(rank.toFixed(3)) };
  });
  scored.sort((a, b) => b.rank - a.rank);
  return scored.slice(0, limit);
}

let __vec = null;
function requireVec() { if (__vec === null) throw new Error('vec 没加载'); return __vec; }
export function setVecModule(m) { __vec = m; }
/** 截到句子边界，别把半句话留给她看（「…他」这种） */
function clipSentence(text, max = 120) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('；'), head.lastIndexOf('，'));
  if (cut >= max * 0.5) return head.slice(0, cut + 1);
  return head.replace(/[，、；：,;:]\S*$/, '') + '…';
}

export function fuzzLines(db, query, opts = {}) {
  const items = recallWithFuzz(db, query, opts);
  if (items.length === 0) return [];
  // 2026-12-01：连线之后回来的条目会明显变多，同一件事的几种说法也只留一条（10 字签名）。
  const sig = (c) => String(c || '').replace(/[\s，。！？、,.!?：:（）()【】\[\]]/g, '').slice(0, 10);
  const seen = new Set();
  const out = [];
  for (const x of items) {
    const c = String(x.row.content || '');
    const s = sig(c);
    if (s.length >= 8 && seen.has(s)) continue;
    if (s.length >= 8) seen.add(s);
    const kn = String(x.row.kind || '') === 'knowledge' ? '〔知识〕' : '';
    const hop = x.row.hop ? `（顺着${/^[\u4e00-\u9fa5]{1,4}$/.test(String(x.row.hop)) ? '「' + x.row.hop + '」' : '这条'}想起来的）` : '';
    out.push(`- ${kn}${clipSentence(c, 120)}${hop}${TIER_WORD[x.tier]}`);
    if (out.length >= 8) break;
  }
  return ['[我记着的（后面标了清不清，模糊的我自己也没底）]', ...out];
}

/** 她要是被问到一件自己记不清的事：给出「我知道有这么回事，但细节不敢说」 */
export function vagueAnswer(db, topic, now = Date.now()) {
  const items = recallWithFuzz(db, topic, { limit: 5, now });
  const faded = items.filter((x) => x.tier !== 'clear');
  if (items.length === 0) return { ok: false, why: 'nothing' };
  return {
    ok: true,
    clear: items.filter((x) => x.tier === 'clear').map((x) => x.row.content),
    vague: faded.map((x) => ({ text: x.row.content, tier: x.tier })),
  };
}

export function forgetStats(db, now = Date.now()) {
  const d = openDb({ write: false });
  const dbh = d ?? db;
  try {
    const rows = dbh.prepare("SELECT kind, importance, recall_count, last_recalled_at, created_at FROM memory WHERE status='active' AND valid_to IS NULL").all();
    const by = { clear: 0, fuzzy: 0, faded: 0 };
    for (const r of rows) by[tierOf(strengthOf(r, now))] += 1;
    return { total: rows.length, ...by };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  } finally {
    if (d) try { releaseDb(d); } catch {}
  }
}
