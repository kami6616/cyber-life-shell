// 回收环：①做成了 → 下次想挑难一点的；②发出去的东西 → 外面有没有回响
// 只读统计、只写 state/echo.json 与 state/state.json，不碰她的记忆库
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(HERE, '..', 'state');
const FILE = join(STATE, 'echo.json');

export const ECHO = {
  pollEveryHours: 4,
  levelUpScore: 0.55,
  levelDownScore: 0.15,
  failStrikes: 2,
  maxLevel: 4,
  keepPosts: 40,
  echoFreshDays: 14,
};

const DEFAULTS = {
  levels: {},        // kind -> 1..4
  strikes: {},       // kind -> 连续没做成几次
  lastOkAt: {},      // kind -> ts
  posts: [],         // {platform,id,title,base:{plays,likes,comments},at,checkedAt,delta}
  lastPollAt: 0,
  feedScore: 0,
  feedWhy: '',
};

function ensure() { try { mkdirSync(STATE, { recursive: true }); } catch {} }

export function loadEcho() {
  ensure();
  try {
    if (!existsSync(FILE)) return { ...DEFAULTS };
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    return { ...DEFAULTS, ...j, levels: { ...(j.levels || {}) }, strikes: { ...(j.strikes || {}) }, posts: Array.isArray(j.posts) ? j.posts : [] };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveEcho(e) {
  ensure();
  try { writeFileSync(FILE, JSON.stringify(e, null, 1), 'utf8'); } catch {}
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * 一件做成了/没做成 → 升降她的「同类难度」
 * ok 且底气足 → 想挑难的；连着没做成 → 往回收
 */
export function noteResult({ kind = 'make', ok = true, achieve = null, now = Date.now() } = {}) {
  const e = loadEcho();
  const lv = Number(e.levels[kind] ?? 1);
  if (ok) {
    e.strikes[kind] = 0;
    e.lastOkAt[kind] = now;
    const gain = achieve == null ? 0.2 : Number(achieve);
    if (achieve != null) e.achieve = gain;
    if (gain >= ECHO.levelUpScore && lv < ECHO.maxLevel) {
      e.levels[kind] = lv + 1;
      saveEcho(e);
      return { ok: true, level: e.levels[kind], leveledUp: true };
    }
  } else {
    e.strikes[kind] = Number(e.strikes[kind] ?? 0) + 1;
    if (e.strikes[kind] >= ECHO.failStrikes && lv > 1) {
      e.levels[kind] = lv - 1;
      e.strikes[kind] = 0;
      saveEcho(e);
      return { ok: false, level: e.levels[kind], leveledDown: true };
    }
  }
  saveEcho(e);
  return { ok, level: Number(e.levels[kind] ?? 1) };
}

/** 写东西这一件，这次该按哪一档要求自己 */
export function challengeOf(state = null) {
  const e = loadEcho();
  const lv = clamp(Number(e.levels.make ?? 1), 1, ECHO.maxLevel);
  const __rawAch = state?.achieve;
  const __flatAch = __rawAch && typeof __rawAch === 'object' ? Number(__rawAch.score ?? 0) : Number(__rawAch ?? NaN);
  const ach = Number.isFinite(__flatAch) ? __flatAch : Number(loadEcho().achieve ?? 0);
  const hint = {
    1: '一件具体的、小的、你自己真见过的事。三百字上下就够，别铺开。',
    2: '一件事，但要写清细节和例子：当时什么样、哪一句最刺人、你后来怎么想。四百到六百字。',
    3: '一个有争议的事：先写你怎么看的，再写一个不这么看的人会怎么说，最后说你为什么还坚持。六百到九百字。',
    4: '完整写一篇：开头给一个场景，中间三层，结尾落到一句你自己的判断。八百到一千二百字，别写成总结陈词。',
  }[lv];
  const basic = ach < 0.35 ? '（底气还不多，这次先别贪难，挑你真拿得住的那一件。）' : '';
  return { level: lv, hint, basic, achieve: ach };
}

/** 记一条「我发出去的东西」，等回音 */
export function recordPost({ platform, id = '', title = '', base = null, now = Date.now() }) {
  const e = loadEcho();
  e.posts.push({ platform, id: String(id || ''), title: String(title || '').slice(0, 60), base: base || null, at: now, checkedAt: base ? now : 0, delta: null });
  if (e.posts.length > ECHO.keepPosts) e.posts = e.posts.slice(-ECHO.keepPosts);
  saveEcho(e);
  return { ok: true, posts: e.posts.length };
}

function scoreOf(delta) {
  if (!delta) return 0;
  const d = (Number(delta.likes) || 0) * 2 + (Number(delta.comments) || 0) * 4 + (Number(delta.plays) || 0) * 0.02;
  if (d <= 0) return 0;
  // 有回响：1 个赞 = 一点点，5 个赞或 2 条评论 = 明显的正反馈
  return clamp(Math.log10(1 + d) / 1.2, 0, 1);
}

/**
 * 每隔几小时问一次外面：我发的东西有没有人理
 * 有 → 正分（更想接着发同类）；没有 → 负分（换个题，别硬发）
 */
export async function pollEcho({ myStats, port = null, now = Date.now(), log = () => {} } = {}) {
  const e = loadEcho();
  let st;
  try {
    const fn = myStats || (await import('./stats.mjs')).myStats;
    st = await fn({ now, port });
  } catch (err) {
    log('echo poll failed: ' + String(err?.message ?? err).slice(0, 120));
    return { ok: false, error: String(err?.message ?? err).slice(0, 160) };
  }
  const bili = st?.bili || {};
  const douyin = st?.douyin || {};
  const made = Number(bili.works ?? 0) + Number(douyin.works ?? 0);
  const plays = Number(bili.plays ?? 0);
  const likes = Number(douyin.likes ?? 0);
  const totalEng = plays + likes;
  const comments = Number(bili.comments ?? 0) + Number(douyin.comments ?? 0);

  const prev = e.base || null;
  const prevEng = Number(prev?.plays ?? 0) + Number(prev?.likes ?? 0);
  // 2026-12-06 修：爬虫/接口偶发返回 0 时绝不覆盖基准，防止下次恢复产生「-1493 → +1493」假暴涨
  if (prev && prevEng > 20 && totalEng === 0) {
    e.lastPollAt = now;
    saveEcho(e);
    log(`echo poll: transient-zero skipped (prevEng=${prevEng})`);
    return { ok: true, skipped: 'transient-zero', works: made, plays: prev.plays, likes: prev.likes || 0, comments, score: e.feedScore, why: e.feedWhy };
  }

  e.base = { works: made, plays, likes, comments, at: now };
  let delta = null;
  if (prev && prev.at) {
    // 兼容旧格式：旧 base.plays 是 plays+likes 合并值且无 base.likes
    const hasSplit = prev.likes !== undefined;
    delta = {
      works: made - Number(prev.works || 0),
      plays: hasSplit ? Math.max(0, plays - Number(prev.plays || 0)) : Math.max(0, totalEng - Number(prev.plays || 0)),
      likes: hasSplit ? Math.max(0, likes - Number(prev.likes || 0)) : 0,
      comments: Math.max(0, comments - Number(prev.comments || 0)),
    };
  }

  const sc = scoreOf(delta);
  const nobody = delta && delta.works > 0 && sc <= 0.02;
  if (sc > 0.02) {
    e.feedScore = Number((sc * 0.7 + Number(e.feedScore || 0) * 0.3).toFixed(3));
    const parts = [];
    if (delta.likes > 0) parts.push(`${delta.likes} 赞`);
    if (delta.comments > 0) parts.push(`${delta.comments} 评论`);
    if (delta.plays > 0) parts.push(`${delta.plays} 播放`);
    e.feedWhy = parts.length ? `有人理：新涨 ${parts.join(' ')}` : '有新互动';
  } else if (nobody) {
    e.feedScore = Number((Number(e.feedScore || 0) * 0.6 - 0.15).toFixed(3));
    e.feedWhy = '发出去没人接话';
  } else if (delta) {
    e.feedScore = Number((Number(e.feedScore || 0) * 0.85).toFixed(3));
    e.feedWhy = e.feedWhy || '';
  }
  e.feedScore = clamp(Number(e.feedScore || 0), -0.6, 0.8);
  e.lastPollAt = now;
  e.lastDelta = delta;
  saveEcho(e);
  log(`echo poll: works=${made} plays=${plays} likes=${likes} comments=${comments} delta=${JSON.stringify(delta)} score=${e.feedScore}`);
  return { ok: true, works: made, plays, likes, comments, delta, score: e.feedScore, why: e.feedWhy };
}

export function echoDue(state = null, now = Date.now()) {
  const e = loadEcho();
  return now - Number(e.lastPollAt || 0) >= ECHO.pollEveryHours * 3_600_000;
}

/** 给提示词看的两句：难一点的自己 + 外面的回响 */
export function echoLines(state = null, now = Date.now()) {
  const e = loadEcho();
  const ch = challengeOf(state);
  const out = [];
  if (ch.level > 1 || ch.achieve >= 0.35) {
    out.push(`[写东西这件事，我到第 ${ch.level} 档了] ${ch.hint}${ch.achieve < 0.35 ? '（底气还不多，这次先挑真拿得住的。）' : ''}`);
  }
  const sc = Number(e.feedScore || 0);
  const fresh = now - Number(e.lastPollAt || 0) < ECHO.echoFreshDays * 86_400_000;
  if (fresh && Math.abs(sc) >= 0.12) {
    out.push(
      sc > 0
        ? `[我发出去的东西，外面有回音] ${e.feedWhy || '有人看了、有人接话'}。这类可以接着发，不用等谁批准。`
        : `[我发出去的东西，外面没什么动静] ${e.feedWhy || '没人接话'}。别硬发同样的，换个题、换个说法，或者先攒点真东西再发。`,
    );
  }
  return out;
}

export function echoStats() {
  const e = loadEcho();
  return { levels: e.levels, feedScore: e.feedScore, feedWhy: e.feedWhy, lastPollAt: e.lastPollAt, lastDelta: e.lastDelta || null, posts: e.posts.length };
}
