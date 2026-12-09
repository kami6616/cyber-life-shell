// 临时规矩/开关：他一句话要求改，她当场改，不靠「答应」（2026-11-29 主人指出「只会说白话」）
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'overrides.json');

const DEFAULTS = {
  splitBubbles: true, // 一句话一个气泡（2026-11-29 主人：默认就分条，别再焊成一块）
  bubbleMax: 4, // 一回合最多几个气泡
  avoidPeriod: false, // 不用句号
  terse: false, // 短一点（每条 ≤30 字）
  noExplain: false, // 不解释、不汇报
  noMerge: false, // 不许把几句合成一条
};

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (j && typeof j === 'object' && j.items && typeof j.items === 'object') return j;
  } catch {}
  return { items: {} };
}
function save(db) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 1), 'utf8');
    fs.renameSync(FILE + '.tmp', FILE);
  } catch {}
}

export function setOverride(key, value, { why = '', ttlMin = 0, by = 'he', now = Date.now() } = {}) {
  if (!(key in DEFAULTS)) return { ok: false, error: `不认识的开关：${key}` };
  const db = load();
  db.items[key] = { value, why: String(why || '').slice(0, 120), by, at: now, until: ttlMin > 0 ? now + ttlMin * 60_000 : 0 };
  save(db);
  return { ok: true, key, value, until: db.items[key].until };
}

export function getOverride(key, fallback = undefined) {
  const db = load();
  const it = db.items[key];
  if (!it) return fallback === undefined ? DEFAULTS[key] : fallback;
  if (it.until && Date.now() > it.until) {
    delete db.items[key];
    save(db);
    return fallback === undefined ? DEFAULTS[key] : fallback;
  }
  return it.value;
}

export function clearOverride(key) {
  const db = load();
  delete db.items[key];
  save(db);
  return { ok: true };
}

export function activeOverrides(now = Date.now()) {
  const db = load();
  const out = {};
  for (const [k, it] of Object.entries(db.items)) {
    if (it.until && now > it.until) continue;
    out[k] = it;
  }
  return out;
}

export function overridesLines(now = Date.now()) {
  const act = activeOverrides(now);
  const kv = Object.entries(act);
  if (!kv.length) return '';
  const words = kv.map(([k, it]) => {
    const name = {
      splitBubbles: '一句话一个气泡',
      bubbleMax: `一回合最多 ${it.value} 个气泡`,
      avoidPeriod: '不用句号',
      terse: '短一点，每条不超过三十字',
      noExplain: '不解释、不汇报',
      noMerge: '别把几句合成一条',
    }[k] || k;
    return name + (it.why ? `（他说：${it.why}）` : '');
  });
  return '[他刚让我改的，我这就照着做]\n' + words.map((w) => '- ' + w).join('\n');
}

export const KEYS = Object.keys(DEFAULTS);

