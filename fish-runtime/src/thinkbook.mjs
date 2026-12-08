const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 主人问：她怎么自己长出来？
// 长出来的最小条件是三件：①她自己的想头能被写下来、能进到眼前 ②用过之后有输赢（被纠正=输，被接住=赢）
// ③输多了自己改掉、赢的留下。这个本子就是这三件的载体，她可以自己往里写（fs_write / sh 都行）。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.FISH_RUNTIME_ROOT || __CYBER_RT;
const FILE = path.join(ROOT, 'state', 'thinkbook.json');
const LIMITS = { max: 60, shown: 5, pruneAfterFails: 3, minChars: 6, maxChars: 120 };

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { rules: Array.isArray(j.rules) ? j.rules : [], seq: j.seq || 0, updatedAt: j.updatedAt || 0 };
  } catch { return { rules: [], seq: 0, updatedAt: 0 }; }
}
function save(b) { b.updatedAt = Date.now(); fs.writeFileSync(FILE, JSON.stringify(b), 'utf8'); }

export function addRule({ text, when = '', by = 'self', now = Date.now() }) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  if (t.length < LIMITS.minChars) return { ok: false, why: '太短' };
  const b = load();
  const same = b.rules.find((r) => r.text.slice(0, 12) === t.slice(0, 12));
  if (same) { same.wins = (same.wins || 0) + 0.2; save(b); return { ok: true, id: same.id, dup: true }; }
  b.seq += 1;
  const rule = { id: 't' + b.seq, text: t.slice(0, LIMITS.maxChars), when: String(when).slice(0, 40), by, at: now, uses: 0, wins: 0, fails: 0, lastUsedAt: 0 };
  b.rules.push(rule);
  if (b.rules.length > LIMITS.max) b.rules = b.rules.slice(-LIMITS.max);
  save(b);
  return { ok: true, id: rule.id, rule };
}

export function topRules(n = LIMITS.shown) {
  const b = load();
  return b.rules
    .filter((r) => !r.retired)
    .map((r) => ({ ...r, score: (r.wins || 0) - 1.6 * (r.fails || 0) + 0.15 * Math.min(4, r.uses || 0) }))
    .sort((a, z) => z.score - a.score)
    .slice(0, n);
}

export function recordUse(ids = [], now = Date.now()) {
  if (!ids || !ids.length) return;
  const b = load();
  let hit = 0;
  for (const r of b.rules) {
    if (ids.includes(r.id)) { r.uses = (r.uses || 0) + 1; r.lastUsedAt = now; hit += 1; }
  }
  if (hit) save(b);
}

export function recordOutcome(ids = [], { ok = true, why = '', now = Date.now() } = {}) {
  if (!ids || !ids.length) return;
  const b = load();
  for (const r of b.rules) {
    if (!ids.includes(r.id)) continue;
    if (ok) r.wins = (r.wins || 0) + 1; else r.fails = (r.fails || 0) + 1;
    r.lastOutcomeAt = now;
    if (why) r.lastWhy = String(why).slice(0, 60);
    if ((r.fails || 0) >= LIMITS.pruneAfterFails && (r.wins || 0) === 0 && !r.retired) { r.retired = true; r.retiredAt = now; r.retiredWhy = '连着没用成'; }
  }
  save(b);
}

export function thinkLines(n = LIMITS.shown) {
  const top = topRules(n);
  if (!top.length) return '';
  return ['[我自己攒下的想头]', ...top.map((r) => `- ${r.text}`), '（这些是我自己记下来的，用着不顺手就改，没用就划掉。）'].join('\n');
}

export function stats() {
  const b = load();
  const live = b.rules.filter((r) => !r.retired);
  return {
    total: b.rules.length,
    live: live.length,
    retired: b.rules.length - live.length,
    used: live.filter((r) => (r.uses || 0) > 0).length,
    score: live.reduce((a, r) => a + (r.wins || 0) - (r.fails || 0), 0),
    top: topRules(3).map((r) => ({ text: r.text, w: r.wins, f: r.fails, u: r.uses })),
  };
}

// 每晚一次：从最近的输局里提炼 1~2 条新想头；没人用、也没赢过的老想头自动退休。
export async function evolve({ chat, lessons = [], now = Date.now() }) {
  const SYS = [
    '你在替一条鱼整理「想事情的规矩」。只输出 JSON：{"rules":["…","…"]}，最多两条。',
    '每条二十到五十字，第一人称，写成能照着做的动作，不要道理。',
    '只针对这些具体的输局：她答应了没做、只回话没动手、答非所问、复读同一句、把内心话念出来。',
  ].join('\n');
  const user = ['最近她输掉的这几处：', String(lessons || []).slice(0, 1500)].join('\n');
  const r = await chat({ messages: [{ role: 'system', content: SYS }, { role: 'user', content: user }], maxTokens: 600, temperature: 0.5, tools: null });
  if (!r || !r.ok) return { ok: false, why: r && r.error };
  let arr = [];
  try { const m = /\{[\s\S]*\}/.exec(r.text); arr = JSON.parse(m ? m[0] : r.text).rules || []; } catch { return { ok: false, why: '解析不了' }; }
  const added = [];
  for (const t of arr.slice(0, 2)) {
    const a = addRule({ text: t, when: '夜里自己攒的', by: 'self-evolved', now });
    if (a.ok) added.push(a.id);
  }
  // 长期没赢过也没用过的老规矩退休（不是删，留痕）
  const b = load();
  for (const r of b.rules) {
    if (r.retired) continue;
    const idleDays = (now - (r.lastUsedAt || r.at || now)) / 86400e3;
    if (idleDays >= 14 && (r.wins || 0) === 0) { r.retired = true; r.retiredAt = now; r.retiredWhy = '两周没用上'; }
  }
  save(b);
  return { ok: true, added };
}
