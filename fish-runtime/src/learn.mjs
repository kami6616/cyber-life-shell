const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 学习闭环（2026-11-25）
// 学到的 ≠ 学会。学到只进「囤着」，用出去才算会。
// 三种可用出去的地方（都能验证、都落在磁盘上）：
//   1. 写进提案（proposals/）
//   2. 写进自己的笔记 notes/learned-used.md（附一句「这条我用在哪」）
//   3. 说给他听（live 模式才算，standby/shadow 只记下来）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HOME = __CYBER_HOME;
const DIR = path.join(HOME, 'fish-runtime');
const FILE = path.join(DIR, 'state', 'learned.jsonl');
const OPINIONS_FILE = path.join(DIR, 'state', 'opinions.jsonl');
const NOTES = path.join(DIR, 'notes');
const USED_MD = path.join(NOTES, 'learned-used.md');
const SKILL_MD = path.join(NOTES, 'skills.md');

const norm = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

function ensureDir() {
  for (const d of [path.dirname(FILE), NOTES]) {
    try {
      fs.mkdirSync(d, { recursive: true });
    } catch {}
  }
}

export function learnedId(text, now = Date.now()) {
  return crypto.createHash('sha1').update(norm(text).slice(0, 40) + '|' + String(now).slice(0, 8)).digest('hex').slice(0, 8);
}

export function loadLearned() {
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

const isSelfMade = (x) => x && (x.source === 'make' || x.kind === 'made' || /^自己写的《/.test(String(x.text || '')));

/** 学到一条。过滤自己写的稿（绝不把自产灌水算成学到新东西）；text 短的（<6 字）丢掉；同一条 30 天内只记一次。 */
export function addLearned({ text, source = 'other', kind = 'fact', now = Date.now(), why = '' } = {}) {
  const t = norm(text);
  if (t.length < 6) return null;
  if (source === 'make' || kind === 'made' || /^自己写的《/.test(t)) return null;
  ensureDir();
  const all = loadLearned();
  const key = t.slice(0, 20);
  const dup = all.find((x) => norm(x.text).slice(0, 20) === key && now - Number(x.at) < 30 * 86400_000);
  if (dup) return null;
  const row = { id: learnedId(t, now), at: now, source, kind, text: t.slice(0, 300), why: norm(why).slice(0, 80), used: null };
  try {
    fs.appendFileSync(FILE, JSON.stringify(row) + '\n', 'utf8');
  } catch {
    return null;
  }
  return row;
}

/** 沉淀一条个人观点 / 兴趣 / 避坑经验，用于持续塑造独立主见 */
export function addOpinion({ topic = '', take = '', why = '', source = 'rethink', now = Date.now() } = {}) {
  const tk = norm(take);
  if (tk.length < 4) return null;
  ensureDir();
  const prev = loadOpinions();
  const key = tk.slice(0, 18);
  if (prev.some((x) => norm(x.take).slice(0, 18) === key && now - Number(x.at) < 14 * 86400_000)) return null;
  const row = {
    id: learnedId(tk, now),
    at: now,
    source: String(source || 'rethink').slice(0, 24),
    topic: norm(topic).slice(0, 40),
    take: tk.slice(0, 120),
    why: norm(why).slice(0, 80),
  };
  try {
    fs.appendFileSync(OPINIONS_FILE, JSON.stringify(row) + '\n', 'utf8');
  } catch {
    return null;
  }
  return row;
}

export function loadOpinions() {
  try {
    const raw = fs.readFileSync(OPINIONS_FILE, 'utf8');
    return raw.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch {
    return [];
  }
}

export function recentOpinions({ limit = 3, maxAgeDays = 30, now = Date.now() } = {}) {
  return loadOpinions()
    .filter((x) => now - Number(x.at || 0) < maxAgeDays * 86400_000)
    .slice(-limit);
}

/** 清理超过 maxAgeDays 天仍未用且属于纯标题/自写稿的过期囤积项，避免囤积堆无限膨胀 */
export function pruneStaleUnused({ maxAgeDays = 14, now = Date.now() } = {}) {
  const all = loadLearned();
  if (!all.length) return { pruned: 0, leftUnused: 0 };
  let pruned = 0;
  const cut = now - maxAgeDays * 86400_000;
  const next = all.map((x) => {
    if (x.used || x.archived) return x;
    if (isSelfMade(x) || (Number(x.at) < cut && ['bili', 'bili-follow', 'other'].includes(String(x.source || '')))) {
      pruned += 1;
      return { ...x, archived: { at: now, why: isSelfMade(x) ? 'self-made' : 'stale-title' } };
    }
    return x;
  });
  if (pruned > 0) {
    ensureDir();
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, next.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    fs.renameSync(tmp, FILE);
  }
  const leftUnused = next.filter((x) => !x.used && !x.archived && !isSelfMade(x)).length;
  return { pruned, leftUnused };
}

export function unusedLearned({ limit = 5, maxAgeDays = 30, now = Date.now() } = {}) {
  const all = loadLearned();
  return all
    .filter((x) => !x.used && !x.archived && !isSelfMade(x) && now - Number(x.at) < maxAgeDays * 86400_000)
    .sort((a, b) => Number(b.at) - Number(a.at))
    .slice(0, limit);
}

export function byId(id) {
  return loadLearned().find((x) => x.id === id) ?? null;
}

/** 把一条标成「用出去了」。how: 一句话说清用在哪 */
export function useLearned(id, { how = '', where = 'note', now = Date.now() } = {}) {
  const all = loadLearned();
  const i = all.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, error: '没有这一条' };
  if (all[i].used) return { ok: true, already: true, row: all[i] };
  all[i] = { ...all[i], used: { at: now, how: norm(how).slice(0, 120), where } };
  ensureDir();
  const body = all.map((x) => JSON.stringify(x)).join('\n') + '\n';
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, FILE);
  if (where === 'note' || where === 'say' || where === 'proposal') appendUsedNote(all[i]);
  return { ok: true, row: all[i] };
}

function appendUsedNote(row) {
  try {
    const head = fs.existsSync(USED_MD)
      ? ''
      : '# 学过、也用出去过的东西\n\n> 只记「用在哪」，不记感想。\n\n';
    if (head) fs.writeFileSync(USED_MD, head, 'utf8');
    const d = new Date(Number(row.used.at));
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const line = `- ${stamp}｜${row.text.slice(0, 60)}｜用在哪：${row.used.how || '（没写）'}\n`;
    fs.appendFileSync(USED_MD, line, 'utf8');
  } catch {}
}

export function learnStats({ days = 7, now = Date.now() } = {}) {
  const all = loadLearned();
  const from = now - days * 86400_000;
  const recentAll = all.filter((x) => Number(x.at) >= from);
  const recent = recentAll.filter((x) => !isSelfMade(x) && !x.archived);
  const selfMade = recentAll.filter((x) => isSelfMade(x)).length;
  const used = recent.filter((x) => x.used);
  const bySource = {};
  for (const x of recent) {
    const s = x.source || 'other';
    bySource[s] = bySource[s] ?? { got: 0, used: 0 };
    bySource[s].got += 1;
    if (x.used) bySource[s].used += 1;
  }
  return {
    days,
    total: recent.length,
    used: used.length,
    unused: recent.length - used.length,
    useRate: recent.length === 0 ? 0 : Math.round((used.length / recent.length) * 100),
    selfMade,
    bySource,
    allTotal: all.length,
  };
}

/** 「我会什么 / 我不会什么」：学了 ≥4 且用出 ≥3 算会；学了 ≥4 用 0 算不会；其余算半会 */
export function skillSheet({ now = Date.now() } = {}) {
  const st = learnStats({ days: 60, now });
  const rows = [];
  for (const [source, v] of Object.entries(st.bySource)) {
    let level = '半会';
    if (v.used >= 3) level = '会';
    else if (v.got >= 4 && v.used === 0) level = '不会';
    rows.push({ source, got: v.got, used: v.used, level });
  }
  rows.sort((a, b) => b.used - a.used || b.got - a.got);
  return { rows, stats: st };
}

export function writeSkillSheet({ now = Date.now() } = {}) {
  const { rows, stats } = skillSheet({ now });
  ensureDir();
  const d = new Date(now);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const lines = [
    '# 我会什么 / 我不会什么',
    '',
    `> ${stamp} 生成。判据不是「学了几个」，是「用出去几个」：学了 ≥4 且用出 ≥3 算会；学了 ≥4 一个没用算不会。`,
    '',
    '| 从哪学的 | 学了 | 用出去 | 算不算会 |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.source} | ${r.got} | ${r.used} | ${r.level} |`),
    '',
    `合计：学了 ${stats.total} 条，用出去 ${stats.used} 条（${stats.useRate}%）。`,
    '',
    '不会的那几行就是下一段该去啃的；用了但用不好的，写进笔记别急着换。',
  ];
  try {
    fs.writeFileSync(SKILL_MD, lines.join('\n') + '\n', 'utf8');
    return { ok: true, file: SKILL_MD, rows };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

/** 让她找一条没用上的东西去用。只输出 JSON。 */
export function usePrompt({ unused, now = Date.now() }) {
  const hhmm = `${String(new Date(now).getHours()).padStart(2, '0')}:${String(new Date(now).getMinutes()).padStart(2, '0')}`;
  const lines = [
    `现在 ${hhmm}。你最近学到几样东西，都还囤着没用出去：`,
    ...unused.map((x, i) => `${i + 1}. [${x.id}]（${x.source}）${x.text.slice(0, 80)}`),
    '',
    '挑一条，现在就用出去。只输出一行 JSON：',
    '{"id":"用哪条的编号","how":"你怎么用它（一句话，说清用在哪：写成提案 / 记进笔记 / 下次跟他说）","say":"如果你现在要跟他说一句，就写这句（不说就留空）"}',
    '挑不出来就输出 {"id":""}。',
  ];
  return lines.join('\n');
}

export function parseUse(raw) {
  const m = String(raw ?? '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!j || typeof j !== 'object') return null;
    return { id: String(j.id ?? '').trim(), how: String(j.how ?? '').slice(0, 160), say: String(j.say ?? '').slice(0, 200) };
  } catch {
    return null;
  }
}

export const LEARN_PATHS = { FILE, USED_MD, SKILL_MD };
