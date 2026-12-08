const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-12-02：六本账（threads/todos/notebook/needs/demands/ideas）并成这一本。
// 数据仍然分块存放，函数各管各的；外面只认这一个模块。
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { chat } from './llm.mjs';
import { fastChat } from './mouth.mjs';

// 她自己的三本账：
//   hands —— 手上还没有的事（想的事 threads / 待办 todos / 在做的活 projects / 自己定的目标 selfgoals）
//   notes —— 记住的事（碰到的难处 notebook / 冒出来的想法 ideas）
//   asks  —— 求人的事（缺什么 needs / 要求什么 demands）
// 以前这些各占一个 json（threads/todos/notebook/needs/demands/ideas 六本），现在都落 state/books.json，
// 老 json 不再写，只当迁移来源留着。

const FILE = (__CYBER_RT + '/state/books.json');
const BAK = FILE + '.bak';

let cache = null;
let writes = 0;
let cacheMtime = -1;
// 2026-12-05 体检：以前 cache 一旦读进来就永不失效，别处（插件/我自己开的另一个进程）改了账本，
// 这边还在拿旧快照写回。现在按 mtime 判新鲜度。
// 2026-12-05 体检：以前读失败就当空本子，下一次落盘把 111KB 真账整份覆盖掉。
// 现在：先试 .bak；两份都坏就标 broken，只读不写，原件一个字不动。
let broken = false;

function readAll() {
  if (cache) {
    try {
      const mt = fs.statSync(FILE).mtimeMs;
      if (mt === cacheMtime) return cache;
      cache = null; // 盘上被别处改过，重读
    } catch { return cache; }
  }
  const tryRead = (f) => {
    const raw = fs.readFileSync(f, 'utf8');
    const j = JSON.parse(raw);
    return j && typeof j === 'object' ? j : {};
  };
  try {
    cache = tryRead(FILE);
  } catch (e) {
    if (e?.code === 'ENOENT') {
      cache = {}; // 第一次，还没有这本账
    } else {
      // 文件在、但读不出来：留个证据（不改原件），再看备份能不能顶
      try { fs.copyFileSync(FILE, FILE + '.corrupt-' + Date.now()); } catch {}
      let recovered = null;
      try { recovered = tryRead(BAK); } catch {}
      if (recovered) {
        cache = recovered;
        try { fs.writeFileSync(FILE, JSON.stringify(cache, null, 1), 'utf8'); } catch {}
        console.warn('[books] 账本坏了，已用 .bak 恢复：' + String(e?.message ?? e).slice(0, 120));
      } else {
        broken = true;
        cache = {};
        console.warn('[books] 账本读不出来，这次只读不写，原件没动：' + String(e?.message ?? e).slice(0, 120));
      }
    }
  }
  for (const s of ['hands', 'notes', 'asks']) if (!cache[s] || typeof cache[s] !== 'object') cache[s] = {};
  try { cacheMtime = fs.statSync(FILE).mtimeMs; } catch { cacheMtime = -1; }
  return cache;
}

function persist() {
  if (broken) return;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 1), 'utf8');
    fs.renameSync(tmp, FILE);
    try { cacheMtime = fs.statSync(FILE).mtimeMs; } catch { cacheMtime = -1; }
    if (++writes % 40 === 0) { try { fs.copyFileSync(FILE, BAK); } catch {} }
  } catch (e) {
    // 写失败不能吞：标记只读，别拿旧快照继续覆盖
    broken = true;
    console.warn('[books] 落盘失败，这一轮起只读：' + String(e?.message ?? e).slice(0, 120));
  }
}

/** 读一段。没有就返回 fallback（不写盘）。 */
export function get(section, key, fallback = null) {
  const all = readAll();
  const v = all[section]?.[key];
  return v === undefined ? fallback : v;
}

/** 这一段有没有写过（用来决定要不要从老文件迁移）。 */
export function has(section, key) {
  return readAll()[section]?.[key] !== undefined;
}

/** 写一段：立刻落盘。 */
export function set(section, key, value) {
  const all = readAll();
  if (!all[section]) all[section] = {};
  all[section][key] = value;
  all[section].updatedAt = Date.now();
  persist();
}

export function stats() {
  const all = readAll();
  const one = (s, k) => {
    const v = all[s]?.[k];
    if (!v) return 0;
    if (Array.isArray(v)) return v.length;
    if (Array.isArray(v.items)) return v.items.length;
    if (v.threads && typeof v.threads === 'object') return Object.keys(v.threads).length;
    return 1;
  };
  return {
    file: FILE,
    hands: { threads: one('hands', 'threads'), todos: one('hands', 'todos'), selfgoals: one('hands', 'selfgoals') },
    notes: { notebook: one('notes', 'notebook'), ideas: one('notes', 'ideas') },
    asks: { needs: one('asks', 'needs'), demands: one('asks', 'demands') },
  };
}


// ===== 原 threads.mjs（2026-12-02 并进这一本）=====
const __threads = (() => {
  const MINE = { get, has, set, stats };
  /**
   * 心里挂着的事（threads）—— 2026-11-28
   *
   * 为什么做这个:
   * 她的念头（pushThought）只活 3 小时，而且只记「想法」不记「结论」。
   * 于是同一件事（比如「把粉丝涨上去」）每次想起来都是从零开始想，
   * 推出来的下一步自然一模一样——日志里「翻三条过万的、只盯开头三秒」
   * 在 35 条不同的念头里出现过。这不是表达问题，是「这件事在她那儿没有推进过」。
   *
   * 这个模块给每件事存一本小账:想到哪了、下一步是什么、试过什么、卡在哪、想过几次。
   * 活得比念头久（21 天），并在提示词里出现，让她接着上次往下推，而不是重来。
   *
   * 还有一条更要紧:给她「承认做不了」的合法出口。想第 3 次还不动，
   * 就必须二选一——现在动手，或者写清卡在哪、先放下。一直想不算一种状态。
   */

  /** 2026-11-30：我们加在正文前的（…）评注被当成他的话存进来了，存账前统一剥掉 */
  const __stripAnno = (s) => String(s || '').replace(/^（[^）]{0,90}）\s*/g, '').trim();


  const FILE = path.join(HOME, 'fish-runtime', 'state', 'threads.json');
  const LIMITS = { maxThreads: 40, maxTried: 4, expireDays: 21, escalateAfter: 3, showMax: 3, giveUpAfter: 2, reliefMs: 90 * 60_000 };

  /**
   * 2026-11-29：动手试了还是没进展，就别再逼着她做同一件。
   * 记一次「卡住」；卡到 giveUpAfter 次就自己放下，并留一张「该换个口味」的条子。
   * 理由是主人那句话：一件解决不了的事老盯着，只会一直做它，换口味带来的那口气才顶得住。
   */
  function markStall(topic, { why = '', now = Date.now() } = {}) {
  	const db = load();
  	const key = stringTopic(topic);
  	const t = db.threads[key];
  	if (!t) return { ok: false };
  	t.stalls = Number(t.stalls || 0) + 1;
  	if (why) t.lastStall = String(why).slice(0, 160);
  	t.lastStallAt = now;
  	db.threads[key] = t;
  	// 想了几十次的那件，只给它最后一次机会：再不成直接放下（2026-11-29）
  	const giveAt = Number(t.count || 0) >= 30 ? 1 : LIMITS.giveUpAfter;
  	const give = Number(t.stalls) >= giveAt;
  	if (give) {
  		t.status = 'parked';
  		t.blockedBy = '试了 ' + t.stalls + ' 次都没进展，先放下，等有新办法再说';
  		t.parkedAt = now;
  		db.reliefAt = now;
  		db.reliefTopic = key;
  	}
  	save(db);
  	return { ok: true, stalls: Number(t.stalls), parked: give, topic: key };
  }

  /** 刚放下过一件卡住的：这一拍允许换个口味（90 分钟内有效，取一次就消） */
  function takeRelief(now = Date.now()) {
  	const db = load();
  	const at = Number(db.reliefAt || 0);
  	if (!at || now - at > LIMITS.reliefMs) return null;
  	db.reliefAt = 0;
  	const topic = String(db.reliefTopic || '');
  	db.reliefTopic = '';
  	save(db);
  	return { topic, sinceMin: Math.round((now - at) / 60_000) };
  }


  function load() {
  	try {
  		const j = MINE.get('hands', 'threads', null) ?? JSON.parse(fs.readFileSync(FILE, 'utf8'));
  		const out = j && typeof j === 'object' ? j : {};
  		if (!out.threads || typeof out.threads !== 'object') out.threads = {};
  		return out;
  	} catch {
  		return { threads: {} };
  	}
  }

  function save(db) {
  	try {
  		fs.mkdirSync(path.dirname(FILE), { recursive: true });
  		const now = Date.now();
  		const rows = Object.entries(db.threads)
  			.filter(([, t]) => t && now - Number(t.lastAt || 0) < LIMITS.expireDays * 864e5)
  			.sort((a, b) => Number(b[1].lastAt || 0) - Number(a[1].lastAt || 0))
  			.slice(0, LIMITS.maxThreads);
  		// 顶层的 relief 条子也要留住（2026-11-29：以前只写 threads，reliefAt 一存就丢）
  		const extra = {};
  		for (const [k, v] of Object.entries(db)) if (k !== 'threads') extra[k] = v;
  		MINE.set('hands', 'threads', { ...extra, threads: Object.fromEntries(rows), savedAt: now });
  	} catch {}
  }

  /** 把一段念头归到一件事上:能明确给 topic 就用它，否则按关键词归类 */
  const BUCKETS = [
  	[/涨粉|粉丝|播放量|播放|流量|爆款|开头三秒|蹭热度/, '把粉丝涨上去'],
  	[/发布|编辑页|图文|发出去|抖音发|草稿/, '把抖音图文发出去'],
  	[/评论|回评|回复别人|互动|留言/, '把评论区的人接上话'],
  	[/写一篇|写成|稿子|长文|文章/, '写点成篇的东西'],
  	[/画画|封面|配图|图/, '弄一张能用的图'],
  	[/B站|b站|投稿|动态/, 'B站那边'],
  	[/记忆|记性|召回|想不起来/, '把记忆弄明白'],
  	[/说话|语气|八股|短句|啰嗦/, '把话说得像人'],
  ];

  /** 手上还挂着的事（给 todos.mjs 排队用）。 */
  function listThreads({ includeClosed = false } = {}) {
  	const db = load();
  	const rows = Object.values(db.threads || {});
  	return rows.filter((t) => includeClosed || !['done', 'parked', 'closed', 'cooling', 'blocked'].includes(String(t.status || '')));
  }

  function topicKey(text, given = '') {	const explicit = String(given || '').trim();
  	if (explicit) return explicit.slice(0, 24);
  	const s = String(text || '');
  	for (const [re, name] of BUCKETS) if (re.test(s)) return name;
  	const head = s.replace(/\s+/g, '').slice(0, 18);
  	return head || '没名的事';
  }

  function getThread(topic) {
  	const db = load();
  	return db.threads[stringTopic(topic)] ?? null;
  }

  function stringTopic(topic) {
  	return String(topic || '').trim().slice(0, 24);
  }

  /**
   * 记一笔:这件事我又想到了什么、下一步打算做什么。
   * @returns {{topic:string, count:number, escalate:boolean}}
   */
  function noteThread({ topic, thought = '', next = '', tried = '', now = Date.now(), bump = true }) {
  	const db = load();
  	const key = stringTopic(topic) || topicKey(thought);
  	const t = db.threads[key] ?? { topic: key, count: 0, firstAt: now, tried: [] };
  	t.topic = key;
  	if (bump) t.count = Number(t.count || 0) + 1;
  	t.lastAt = now;
  	if (thought) t.lastThought = String(thought).slice(0, 160);
  	if (next) t.nextStep = String(next).slice(0, 80);
  	if (tried) {
  		const head = String(tried).slice(0, 16);
  		if (!t.tried.some((x) => String(x).slice(0, 16) === head)) {
  			t.tried.push(String(tried).slice(0, 60));
  			if (t.tried.length > LIMITS.maxTried) t.tried = t.tried.slice(-LIMITS.maxTried);
  		}
  	}
  	if (t.status === 'blocked') t.status = 'open';
  	db.threads[key] = t;
  	save(db);
  	return { topic: key, count: t.count, escalate: t.count >= LIMITS.escalateAfter };
  }

  /**
   * 2026-11-29：想太多次的那件，这一拍就该动手。
   * 返回 {topic, next, count, kind} 或者 null。kind 是按话题猜的动手类型。
   * 冷却：同一件 6 小时内只强推一次，不然会连拍盯着同一件刷。
   */
  function dueThread(now = Date.now()) {
  	const db = load();
  	const coolMs = 6 * 3600_000;
  	// 2026-11-29：一件在心里翻来覆去想到这个数还没落地，就不再占着每一拍了——
  	// 光靠「再想一次」不会把它想出来，先把它放下，把拍子让给别的（本子上那条「把粉丝涨上去」想了 111 次）。
  	const HARD_CAP = 30;
  	let best = null;
  	for (const t of Object.values(db.threads || {})) {
  		if (!t || ['blocked', 'parked', 'done', 'cooling'].includes(String(t.status || ''))) continue;
  		const count = Number(t.count || 0);
  		if (count >= LIMITS.escalateAfter && count >= HARD_CAP) {
  			// 2026-12-01：这里以前直接写成 blocked（等于系统替她说「我放下了」）。
  			// 放下是她的事；里世界只做到「不再每拍强推」，标记 cooling，等她自己捡或自己放。
  			t.status = 'cooling';
  			t.coolingWhy = `这件事想了 ${count} 次还没落地，先不占每一拍`;
  			t.parkedAt = now;
  			db.threads[t.topic] = t;
  			save(db);
  			continue;
  		}
  		if (count < LIMITS.escalateAfter) continue;
  		if (Number(t.lastForcedAt || 0) > 0 && now - Number(t.lastForcedAt) < coolMs) continue;
  		if (!best || count > Number(best.count || 0)) best = t;
  	}
  	if (!best) return null;
  	best.lastForcedAt = now;
  	db.threads[best.topic] = best;
  	save(db);
  	return { topic: best.topic, next: String(best.nextStep || ''), count: Number(best.count || 0), kind: kindOfThread(best.topic, best.nextStep) };
  }

  /** 按话题猜「动手」落在哪一类活动上（决定这一拍怎么排时间） */
  function kindOfThread(topic, next) {
  	const s = String(topic || '') + ' ' + String(next || '');
  	if (/写一篇|写点|稿|文章/.test(s)) return 'make';
  	if (/发布|发出去|抖音|图文|视频|封面/.test(s)) return 'make';
  	if (/评论|回评|私信|聊天/.test(s)) return 'social';
  	if (/看|刷|翻|搜|找/.test(s)) return 'browse';
  	if (/整理|收拾|归置|本子|账单/.test(s)) return 'admin';
  	return 'admin';
  }

  /** 这件事放下了（记清卡在哪、等什么） */
  function parkThread(topic, { blockedBy = '', now = Date.now() } = {}) {
  	const db = load();
  	const key = stringTopic(topic);
  	const t = db.threads[key] ?? { topic: key, count: 0, firstAt: now, tried: [] };
  	t.topic = key;
  	t.status = 'blocked';
  	t.blockedBy = String(blockedBy).slice(0, 120);
  	t.parkedAt = now;
  	t.lastAt = now;
  	db.threads[key] = t;
  	save(db);
  	return { topic: key, blockedBy: t.blockedBy };
  }

  /** 这件事办成了 */
  function doneThread(topic, { result = '', now = Date.now() } = {}) {
  	const db = load();
  	const key = stringTopic(topic);
  	const t = db.threads[key] ?? { topic: key, count: 0, firstAt: now, tried: [] };
  	t.topic = key;
  	t.status = 'done';
  	t.result = String(result).slice(0, 120);
  	t.doneAt = now;
  	t.lastAt = now;
  	db.threads[key] = t;
  	save(db);
  	return { topic: key };
  }

  /** 她想起一件事的时候，先看看这件事想到哪儿了（给 thinkAbout 的引子） */
  /** 2026-11-29 主人：「不会总结失败经验」——每试一次就把「怎么没成的」留一句，下次别再走同一条死路 */
  function addLesson(topic, text, { now = Date.now() } = {}) {
  	const db = load();
  	const key = Math.max(String(topic || '').length, String(text || '').length) >= 1 ? stringTopic(topic) : '';
  	const t = db.threads[key];
  	if (!t) return { ok: false };
  	const line = String(text || '').trim().slice(0, 120);
  	if (!line) return { ok: false };
  	t.lessons = Array.isArray(t.lessons) ? t.lessons : [];
  	if (!t.lessons.includes(line)) t.lessons.push(line);
  	if (t.lessons.length > 4) t.lessons = t.lessons.slice(-4);
  	t.lastLessonAt = now;
  	db.threads[key] = t;
  	save(db);
  	return { ok: true, lessons: t.lessons.length };
  }

  function threadSeed(topic, now = Date.now()) {
  	const t = getThread(topic);
  	if (!t) return '';
  	const parts = [];
  	if (t.lastThought) parts.push('上次想到这儿：' + t.lastThought);
  	if (t.nextStep) parts.push('上次说下一步是：' + t.nextStep);
  	if (Array.isArray(t.tried) && t.tried.length) parts.push('已经试过：' + t.tried.slice(-2).join('；'));
  	if (Array.isArray(t.lessons) && t.lessons.length) {
  		parts.push('试过但没成的原因（别再走同一条路）：' + t.lessons.slice(-3).join('；'));
  	}
  	if (t.status === 'blocked') parts.push('上次记的卡点：' + (t.blockedBy || '没写清'));
  	if (t.count >= 2) {
  		parts.push(
  			`这件事我已经想过 ${t.count} 次了。别再从头规划，接着上次往下说：这次推进到哪一步、或者卡在哪。`,
  		);
  	}
  	if (t.count >= LIMITS.escalateAfter) {
  		parts.push(
  			`想第 ${t.count} 次了，光想不算数。这次只给我两条路：①说一句「我这就去做」，外加一个三分钟内能动的动作；②写清卡在哪、等什么，然后把它放下。`,
  		);
  	}
  	return parts.join('。');
  }

  /** 提示词用:心里真挂着的事（想得最多的排前面），最多三条 */
  function threadLines(now = Date.now()) {
  	const db = load();
  	const rows = Object.entries(db.threads)
  		.map(([k, t]) => ({ key: k, ...t }))
  		.filter((t) => t.status !== 'done' && now - Number(t.lastAt || 0) < LIMITS.expireDays * 864e5)
  		.sort((a, b) => (b.count || 0) - (a.count || 0) || (b.lastAt || 0) - (a.lastAt || 0))
  		.slice(0, LIMITS.showMax);
  	if (!rows.length) return '';
  	const lines = rows.map((t) => {
  		const bits = [];
  		if (t.count) bits.push(`想过 ${t.count} 次`);
  		if (t.nextStep) bits.push('下一步：' + t.nextStep);
  		if (t.status === 'blocked') bits.push('卡在：' + (t.blockedBy || '没写清') + '（先放下了）');
  		else if (t.count >= LIMITS.escalateAfter) bits.push('想太多次了，这次要么动手要么放下');
  		return `- ${t.key}（${bits.join('，')}）`;
  	});
  	return ['[心里挂着的事]', ...lines, '（这些不用念给他听；想起来的时候接着上次往下推，别从头再来。）'].join('\n');
  }

  /** 给「每天报一次」用的复读率 */
  function threadStats(now = Date.now(), hours = 24) {
  	const db = load();
  	const since = now - hours * 3600_000;
  	const rows = Object.values(db.threads).filter((t) => t && Number(t.lastAt || 0) >= since);
  	const repeated = rows.filter((t) => Number(t.count || 0) >= 3);
  	const parked = rows.filter((t) => t.status === 'blocked').length;
  	const done = rows.filter((t) => t.status === 'done').length;
  	return {
  		total: rows.length,
  		repeated: repeated.length,
  		repeatRate: rows.length ? Math.round((repeated.length / rows.length) * 100) : 0,
  		parked,
  		done,
  		top: repeated
  			.sort((a, b) => b.count - a.count)
  			.slice(0, 3)
  			.map((t) => `${t.topic || t.key || '?'}×${t.count}`),
  	};
  }

  /** 2026-11-30 主人：「取消…这件事不做了」——他要的是真从账上划掉，不是嘴上答应。
   * 按关键词匹配 topic / nextStep，命中就标 closed（附原因），之后 dueThread 与排序都看不到它。 */
  function closeByWords(text, { why = '他说不做了', now = Date.now() } = {}) {
    const q = String(text || '');
    const db = load();
    const hit = [];
    for (const th of Object.values(db.threads || {})) {
      if (th.status === 'closed' || th.status === 'done') continue;
      // 2026-11-30：按 2~4 字的连续片段判同一件事——他说「抖音涨一百粉丝」，账上写的是「把粉丝涨上去」，
      // 整串比对永远不中，所以取 topic 的短片段去他的句子里找。
      const label = String(th.topic || '');
      // 判据收紧（2026-11-30）：一个 3 字以上的片段命中，或两个不同的 2 字片段命中，才算同一件事。
      // 宽版本会把「有件事在脑子里转」这种和「这件事不做了」混成一件。
      // 2026-11-30：再去掉「把/上/去/了/的」这类虚字，从实词里找——他说「抖音涨一百粉丝」，账上写「把粉丝涨上去」。
      const __kw = label.replace(/[把被让给上下去来做了的那个这件些一个我你他她它们]/g, ' ').match(/[\u4e00-\u9fa5A-Za-z0-9]{2,}/g) || [];
      let near = __kw.some((w) => q.includes(w));
      if (!near) { for (const w of __kw) { for (let i = 0; i + 2 <= w.length; i++) if (q.includes(w.slice(i, i + 2))) { near = true; break; } if (near) break; } }
      const two = new Set();
      for (let i = 0; i < label.length && !near; i++) {
        for (let n = 2; n <= 4 && i + n <= label.length; n++) {
          const piece = label.slice(i, i + n);
          if (!/^[\u4e00-\u9fa5A-Za-z0-9]+$/.test(piece)) continue;
          if (!q.includes(piece)) continue;
          if (n >= 3) { near = true; break; }
          two.add(piece);
          if (two.size >= 2) { near = true; break; }
        }
      }
      if (near) { th.status = 'closed'; th.closedAt = now; th.closedWhy = why; hit.push(th.topic); }
    }
    if (hit.length) save(db);
    return hit;
  }
  return { markStall, takeRelief, listThreads, topicKey, getThread, noteThread, dueThread, parkThread, doneThread, addLesson, threadSeed, threadLines, threadStats, closeByWords };
})();

// ===== 原 todos.mjs（2026-12-02 并进这一本）=====
const __todos = (() => {
  const MINE = { get, has, set, stats };
  // todos.mjs —— 手上那几件事按"分量"排个队（2026-11-29 主人第三条：给她一个总体权重，别老盯着同一件）。
  //
  // 为什么要这个：她不是没目标，是目标没有轻重——threads 里哪件先记就先做，于是"抖音图文"
  // 一个人占了她四十多拍，别的事一直排不上。权重表把"哪件更值"从临时判断变成看得见的数。
  //
  // 权重表是他能改的 JSON（<CYBER_HOME>\fish-soul\todos-weights.json），改完下一拍就生效。
  // 分数 = 底分 × 冷却 × 新鲜 × 卡住 × 加急；每次做完/卡住都会反馈到下一次。


  const DIR = path.join(HOME, 'fish-runtime', 'state');
  const FILE = path.join(DIR, 'todos.json');
  const WEIGHTS = path.join(HOME, 'fish-soul', 'todos-weights.json');

  // 默认底分：改这里之前先想想"哪件事做成了，别的才推得动"
  // 2026-11-30 主人：这些权重是我写的，等于我在决定她觉得什么重要。
  // 现在默认一律 1.0（中性），只有她自己通过 todo_weight 改过的才有高低；
  // 文件 state/todos-weights.json 归她。
  const DEFAULT_WEIGHTS = {};

  const KEYWORDS = [
    [/(发布|编辑页|图文|发出去)/, '把抖音图文发出去'],
    [/(涨粉|粉丝|播放|爆款|评论量)/, '把粉丝涨上去'],
    [/(评论|回评|搭话)/, '抖音评论'],
    [/(写|文章|一篇|成篇)/, '写点成篇的东西'],
    [/(学|弄明白|研究)/, '把学到的东西用出去'],
    [/(整理|收拾|归置|清理)/, '收拾自己的东西'],
    [/(修|bug|报错|坏了|不通)/, '修自己的毛病'],
  ];

  function ensureDir() {
    try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
  }

  function loadWeights() {
    try {
      const j = JSON.parse(fs.readFileSync(WEIGHTS, 'utf8'));
      if (j && typeof j === 'object') return { ...DEFAULT_WEIGHTS, ...j };
    } catch {}
    return { ...DEFAULT_WEIGHTS };
  }

  function saveWeights(w) {
    try {
      fs.mkdirSync(path.dirname(WEIGHTS), { recursive: true });
      fs.writeFileSync(WEIGHTS, JSON.stringify({ ...DEFAULT_WEIGHTS, ...w }, null, 2), 'utf8');
      return { ok: true, file: WEIGHTS };
    } catch (e) {
      return { ok: false, error: String(e?.message ?? e) };
    }
  }

  function bucketOf(title) {
    const t = String(title || '');
    for (const [re, name] of KEYWORDS) if (re.test(t)) return name;
    return '别的';
  }

  function load() {
    const m = MINE.get('hands', 'todos', null);
    if (m) return m;
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { items: [] }; }
  }

  function save(s) {
    ensureDir();
    MINE.set('hands', 'todos', s);
  }

  /** 记一次"这件事动了"（做成/卡住都算动过）：用来算冷却与惯性。 */
  function touch(title, { ok = false, blocked = '', now = Date.now(), note = '' } = {}) {
    const s = load();
    const key = bucketOf(title);
    const items = s.items || [];
    const i = items.findIndex((x) => x.key === key && x.title === title);
    const row = i >= 0 ? items[i] : { key, title, tries: 0, fails: 0, done: 0, lastAt: 0, blocked: '', notes: [] };
    row.tries += 1;
    if (ok) row.done += 1;
    else row.fails += 1;
    row.lastAt = now;
    if (blocked) row.blocked = blocked;
    if (ok && !blocked) row.blocked = '';
    if (note) row.notes = (row.notes || []).concat([{ at: now, note: String(note).slice(0, 80) }]).slice(-5);
    if (i >= 0) items[i] = row; else items.push(row);
    save({ ...s, items: items.slice(-40) });
    return row;
  }

  function recordResult(title, { ok = false, why = '', now = Date.now() } = {}) {
    return touch(title, { ok, blocked: ok ? '' : String(why || '').slice(0, 60), now, note: why });
  }

  /** 排一次队：返回 [{title, key, score, why, blocked}]，从重到轻。 */
  function rankTodos(now = Date.now(), { threads = [], problems = [], asks = [] } = {}) {
    const weights = loadWeights();
    const st = load();
    const rows = st.items || [];
    const out = [];
    const push = (title, kind, extra = {}) => {
      const key = bucketOf(title);
      const base = Number(weights[key] ?? weights[title] ?? 0.8);
      const row = rows.find((x) => x.key === key && x.title === title) || rows.filter((x) => x.key === key).sort((a, b) => b.lastAt - a.lastAt)[0] || null;
      const hours = row?.lastAt ? (now - row.lastAt) / 3_600_000 : 999;
      // 惯性：24 小时内动过三次以上，说明在推进；动过太多次还不动，说明在空转
      const recentTries = row ? row.tries : 0;
      const spin = row && row.lastAt && now - row.lastAt < 86_400_000 && row.done === 0 && row.tries >= 3;
      const cool = hours < 1 ? 0.9 : 1; // 刚碰过，先给别人让一小时
      const fresh = hours > 72 ? 1.15 : 1;
      const blockedF = row?.blocked || extra.blocked ? 0.3 : 1; // 卡在别人手上，别死磕
      const spinF = spin ? 0.55 : 1; // 一直在试、一次没成：降权，换别的
      const bump = extra.bump ?? 1;
      // 2026-11-30：她自己写下的目标（self_goal 的 pull）在这件事上算加成——目标第一次能改排序。
      const __gb = 1 + 0.5 * __goalBoost(title);
      const score = Math.round(base * cool * fresh * blockedF * spinF * bump * __gb * 100) / 100;
      const why = [
        `底分 ${base}`,
        row?.done ? `成过 ${row.done} 次` : '',
        row?.fails ? `试过 ${row.fails} 次` : '',
        row?.blocked || extra.blocked ? `卡在「${row?.blocked || extra.blocked}」` : '',
        spin ? '在空转，先放一放' : '',
        hours > 72 ? '三天没碰了' : '',
      ].filter(Boolean).join('；');
      out.push({ title, key, kind, score, why, blocked: row?.blocked || extra.blocked || '', base });
    };

    for (const t of threads || []) {
      if (t.status === 'done' || t.status === 'parked') continue;
      push(String(t.topic || ''), 'thread', { blocked: t.blockedBy || '', bump: 1 + Math.min(0.4, Number(t.count || 0) * 0.02) });
    }
    for (const p of problems || []) {
      if (p.status !== 'open') continue;
      push(`修：${String(p.what || '').slice(0, 40)}`, 'problem', { bump: 1.15 });
    }
    for (const a of asks || []) {
      if (a.status && a.status !== 'open') continue;
      push(`等他的：${String(a.question || '').slice(0, 40)}`, 'ask', { bump: 0.6, blocked: '他还没回' });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  /** 提示词用：最重的三件，带分数和人话原因。 */
  function todoLines(now = Date.now(), src = {}) {
    const list = rankTodos(now, src).slice(0, 3);
    if (!list.length) return '';
    return '[手上几件事的轻重]\n' + list.map((x, i) => `${i + 1}. ${x.title}（${x.score.toFixed(2)}）${x.why ? '—— ' + x.why : ''}`).join('\n') +
      '\n重的先做；轻的不是不做，是排在后面。卡在别人手上的别死磕，先往下看。';
  }

  /** 给调度用：当前该做的那件的标题（没有就空串）。 */
  function topTodo(now = Date.now(), src = {}) {
    const l = rankTodos(now, src);
    return l.length ? l[0] : null;
  }

  function todosReport(now = Date.now()) {
    return { weights: loadWeights(), rows: (load().items || []).slice(-10), file: FILE, weightsFile: WEIGHTS };
  }

  /** 她自己改一件事的分量（0.2~2.0）。这是她「想要什么」落到排序上的入口。 */
  function setWeight(title, weight, { why = '' } = {}) {
    const w = Math.max(0.2, Math.min(2, Number(weight) || 1));
    const file = path.join(HOME, 'fish-soul', 'todos-weights.json');
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
    all[String(title).slice(0, 40)] = { weight: w, why: String(why).slice(0, 80), at: Date.now() };
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(all, null, 1)); } catch {}
    return { ok: true, title, weight: w };
  }

  /** 她写在 self_goal 里的长期目标，按关键词给对应的事加权（0.5 × pull）。 */
  function __goalBoost(title) {
    try {
      const file = path.join(HOME, 'fish-runtime', 'state', 'selfgoals.json');
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      let best = 0;
      for (const g of j.goals || []) {
        if (g.doneAt) continue;
        const pull = Math.max(0, Math.min(1, Number(g.pull ?? 0.5)));
        const gs = String(g.text || '');
        const hit = String(title || '').split(/[\s，。、]/).filter((w) => w.length >= 2).some((w) => gs.includes(w));
        if (hit) best = Math.max(best, pull);
      }
      return best;
    } catch { return 0; }
  }

  return { loadWeights, saveWeights, bucketOf, touch, recordResult, rankTodos, todoLines, topTodo, todosReport, setWeight };
})();

// ===== 原 notebook.mjs（2026-12-02 并进这一本）=====
const __notebook = (() => {
  const MINE = { get, has, set, stats };
  // notebook.mjs —— 她的本子（2026-11-27）。
  //
  // 主人原话：「让她做个笔记本，把每天遇到的问题都记进去」+「我给她立的规矩只写进记忆库，过会就忘了」。
  //
  // 所以这里有两本：
  //   ① 问题本：遇到了什么、试过什么、后来怎么好的（或者卡在哪）。同一个问题再撞一次就 +1，
  //      不重复记同一个；开着的会在每轮提示词里露面，一天三次由桌面那边的我回头处理。
  //   ② 规矩本：他教她的话（「以后…」「别…」「不许…」）不再只是一条记忆，而是挂在眼前的条目，
  //      每轮提示词都带上，过几天她得自己回头看有没有照做。
  //
  // 两本都落在 state/notebook.json 里，纯 JSON，坏了也能手改。


  const FILE = path.join(HOME, 'fish-runtime', 'state', 'notebook.json');

  const LIMITS = {
    maxProblems: 120,   // 最多存这么多条（老的、已经好了的会被挤掉）
    maxOpenShown: 4,    // 提示词里最多露几条
    maxRules: 40,
    maxRulesShown: 8,
    keepFixedDays: 30,
  };

  const DEFAULTS = { problems: [], rules: [], seq: 1, updatedAt: 0 };

  function load() {
    try {
      const j = MINE.get('notes', 'notebook', null) ?? JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return { ...DEFAULTS, ...j, problems: Array.isArray(j.problems) ? j.problems : [], rules: Array.isArray(j.rules) ? j.rules : [] };
    } catch {
      return { ...DEFAULTS, problems: [], rules: [] };
    }
  }

  function save(nb) {
    nb.updatedAt = Date.now();
    MINE.set('notes', 'notebook', nb);
  }

  function norm(s) {
    return String(s ?? '').replace(/\s+/g, ' ').trim();
  }

  /** 记一条问题。同一个东西重复撞上就 +1，不新建。 */
  function addProblem({ what, where = '', tried = '', now = Date.now(), source = 'self', key = '' } = {}) {
    const text = norm(what);
    if (text.length < 4) return { ok: false, why: '太短了，写清遇到什么' };
    const nb = load();
    const sig = norm(key) || text.slice(0, 40);
    const hit = nb.problems.find((p) => p.sig === sig && p.status === 'open');
    if (hit) {
      hit.count = (hit.count ?? 1) + 1;
      hit.lastAt = now;
      if (where) hit.where = norm(where);
      if (tried) hit.tried = norm(tried).slice(0, 300);
      save(nb);
      return { ok: true, id: hit.id, repeat: true, count: hit.count };
    }
    // 2026-12-01：本子被快照回滚过，seq 会比实际 id 小，于是新条目撞号（53/56 各出现过两条）。
    // 现在以「现有最大 id + 1」为准，seq 只当参考。
    const maxId = nb.problems.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0);
    const id = Math.max(Number(nb.seq) || 1, maxId + 1);
    nb.seq = id + 1;
    nb.problems.push({
      id, sig, what: text.slice(0, 400), where: norm(where).slice(0, 200),
      tried: norm(tried).slice(0, 300), status: 'open', count: 1,
      source, at: now, lastAt: now, fix: '', fixedAt: null,
    });
    // 存太多就把「已经好了且超过 30 天」的挤掉
    const old = nb.problems.filter((p) => p.status !== 'open' && now - (p.fixedAt ?? p.at) > LIMITS.keepFixedDays * 864e5);
    if (old.length) nb.problems = nb.problems.filter((p) => !old.includes(p));
    if (nb.problems.length > LIMITS.maxProblems) nb.problems = nb.problems.slice(-LIMITS.maxProblems);
    save(nb);
    return { ok: true, id };
  }

  /** 结一条：修好了，或者认了「这事我做不了」。 */
  function resolveProblem(id, { fix = '', status = 'fixed', now = Date.now() } = {}) {
    const nb = load();
    // 撞号的时候优先结「开着的」那条（老的已经结过了，结错了等于白结）
    const p = nb.problems.find((x) => Number(x.id) === Number(id) && x.status === 'open')
      ?? nb.problems.find((x) => Number(x.id) === Number(id));
    if (!p) return { ok: false, why: '没有这条' };
    p.status = status === 'blocked' ? 'blocked' : 'fixed';
    p.fix = norm(fix).slice(0, 400);
    p.fixedAt = now;
    save(nb);
    return { ok: true, id: p.id, status: p.status };
  }

  /** 按 key（addProblem 的 sig 就是 key）结一条：项目步骤自动挂上来的问题，做完就该自己消失。 */
  function resolveProblemByKey(key, { fix = '', status = 'fixed', now = Date.now() } = {}) {
    const nb = load();
    const k = norm(key);
    if (k === '') return { ok: false, why: '没有 key' };
    const p = nb.problems.find((x) => x.sig === k && x.status === 'open');
    if (!p) return { ok: false, why: '没有开着的那条' };
    p.status = status === 'blocked' ? 'blocked' : 'fixed';
    p.fix = norm(fix).slice(0, 400);
    p.fixedAt = now;
    save(nb);
    return { ok: true, id: p.id };
  }

  function bumpProblem(id, { now = Date.now() } = {}) {
    const nb = load();
    const p = nb.problems.find((x) => Number(x.id) === Number(id));
    if (!p) return { ok: false };
    p.count = (p.count ?? 1) + 1;
    p.lastAt = now;
    if (p.status !== 'open') { p.status = 'open'; p.fixedAt = null; }
    save(nb);
    return { ok: true, count: p.count };
  }

  function listProblems({ status = 'all', limit = 20 } = {}) {
    const nb = load();
    const rows = nb.problems
      .filter((p) => (status === 'all' ? true : p.status === status))
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0))
      .slice(0, limit);
    return rows;
  }

  /** 给提示词看的那几行：开着的问题，按「撞了几次 + 放了多久」排。 */
  function notebookLines(now = Date.now()) {
    const nb = load();
    const open = nb.problems
      .filter((p) => p.status === 'open')
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || (b.lastAt ?? 0) - (a.lastAt ?? 0))
      .slice(0, LIMITS.maxOpenShown);
    const lines = [];
    if (open.length) {
      lines.push('[本子上还没解决的]');
      for (const p of open) {
        const days = Math.max(0, Math.round((now - (p.lastAt ?? now)) / 864e5));
        const times = (p.count ?? 1) > 1 ? `（撞了 ${p.count} 次）` : '';
        const age = days >= 1 ? `（放了 ${days} 天）` : '';
        lines.push(`- #${p.id} ${p.what}${times}${age}${p.tried ? `｜试过：${p.tried.slice(0, 60)}` : ''}`);
      }
      lines.push('（这些是真卡住我的事。想接着弄就用 problem 工具把它标好；修好了、或者确认做不了，也标一下，别让它一直挂着。）');
    }
    return lines;
  }

  /** 记一条他立的规矩。重复的就 +1，不新开。 */
  function addRule({ text, scope = '', now = Date.now(), from = 'master' } = {}) {
    const t = norm(text);
    if (t.length < 3) return { ok: false, why: '太短' };
    const nb = load();
    const key = t.slice(0, 24);
    const hit = nb.rules.find((r) => r.key === key);
    if (hit) {
      hit.count = (hit.count ?? 1) + 1;
      hit.lastAt = now;
      save(nb);
      return { ok: true, id: hit.id, repeat: true };
    }
    // 2026-12-01：本子被快照回滚过，seq 会比实际 id 小，于是新条目撞号（53/56 各出现过两条）。
    // 现在以「现有最大 id + 1」为准，seq 只当参考。
    const maxId = [...nb.problems, ...nb.rules].reduce((m, p) => Math.max(m, Number(p.id) || 0), 0);
    const id = Math.max(Number(nb.seq) || 1, maxId + 1);
    nb.seq = id + 1;
    nb.rules.push({ id, key, text: t.slice(0, 300), scope: norm(scope).slice(0, 60), from, at: now, lastAt: now, count: 1, checkedAt: null });
    if (nb.rules.length > LIMITS.maxRules) nb.rules = nb.rules.slice(-LIMITS.maxRules);
    save(nb);
    return { ok: true, id };
  }

  function listRules() {
    const nb = load();
    return nb.rules.slice(-LIMITS.maxRules);
  }

  /** 提示词里那份规矩清单。
   *  2026-12-04：以前只露最后 8 条，前面立的（别带句号、别发方括号、别发斜杠、
   *  不要说我认了、不要多做解释、别用不是—是）全被挤出提示词，她每轮只看到最新那几条。
   *  主人 11-30 就说过「这规矩记忆是定死的，不会消散」——所以改成：老的那些一条不落，
   *  只把「重复要求过 2 次以上」的压成一句提醒（那已经进执行器硬拦了，不必再占行）。 */
  function rulesLines() {
    const nb = load();
    if (!nb.rules.length) return [];
    const hot = nb.rules.filter((r) => Number(r.count ?? 1) >= 2);
    const rest = nb.rules.filter((r) => Number(r.count ?? 1) < 2);
    const lines = ['[他给我立过的规矩]'];
    for (const r of rest) lines.push(`- ${r.text}`);
    if (hot.length) {
      lines.push('（下面这几条他说过不止一遍，出口会直接替我改掉，我写的时候就要躲开）');
      for (const r of hot) lines.push(`- ${r.text}`);
    }
    lines.push('（这些不是道理，是我该照着做的。刚才那条话里如果我又犯了其中一条，那这一条才是这轮的重点。）');
    return lines;
  }

  /** 一天三次回头看：哪些规矩最近老犯、哪些问题还开着。 */
  function reviewLines(now = Date.now()) {
    const nb = load();
    const out = [];
    const open = nb.problems.filter((p) => p.status === 'open');
    const stale = open.filter((p) => now - (p.lastAt ?? now) > 2 * 864e5);
    if (stale.length) out.push(`本子上有 ${stale.length} 件搁了两天以上没动的事，回头看看还能不能推一下。`);
    const hot = nb.rules.filter((r) => (r.count ?? 1) >= 3);
    if (hot.length) out.push(`有 ${hot.length} 条规矩我说过三回以上了，说明我没真记住。`);
    return out;
  }

  /** 「这条话是不是在给我立规矩」——粗筛，宁可多记一条。
   * 2026-11-29：以前只认「以后/别再/记住」这类显式词，他真正的说法是「你别发方括号了」「说话别夹英文」
   * 「你得多回评论区」——全被漏掉，所以规矩本一直是 0 条。补两类：否定祈使（别/不要 + 动作），
   * 以及「你得多/要/得 + 动作」这种要求。 */
  const RULE_HINT = /以后|别再|不要再|不许|不准|必须|要记得|记住|下次|每次都|老是|又这样|规矩|原则|我说过|说多少遍|能不能别/;
  const RULE_NEG = /(别|不要|不许|不准)(再|老|总|又)?(发|说|写|用|带|提|问|念|夹|打|刷|抢|丢|漏|混)/;
  const RULE_ASK = /你(得多|得|要|应该|该)(多)?(回|说|写|发|看|学|记|用|带)/;
  // 2026-11-29：他发图片时，跑图那边会把画面描述塞进 text（「（他发了张图，我看见的是：…画面中…）」），
  // 描述里带「记住」「别」这些字眼就被当规矩收进本子，规矩本里躺了两条几百字的画——她每轮都被提醒这个。
  const RULE_IMAGE = /他发了张图|我看见的是|画面中|配图正是|聊天界面/;

  function looksLikeRule(text) {
  	const t = norm(text);
  	if (t.length < 4 || t.length > 200) return false;
  	if (RULE_IMAGE.test(t)) return false;
  	return RULE_HINT.test(t) || RULE_NEG.test(t) || RULE_ASK.test(t);
  }

  return { addProblem, resolveProblem, resolveProblemByKey, bumpProblem, listProblems, notebookLines, addRule, listRules, rulesLines, reviewLines, looksLikeRule };
})();

// ===== 原 needs.mjs（2026-12-02 并进这一本）=====
const __needs = (() => {
  const MINE = { get, has, set, stats };
  // 「我需要你」——2026-11-30 主人问：她从没主动提过要求，也没有情感/物质/生活需求。
  // 缺的不是敢不敢说，是"需要"这一层没有对象：以前所有需要最后都变成"我自己再试试"。
  // 这里给需要加三段：①是什么需要 ②只有谁能满足 ③开不开口（有额度、有冷却、被拒也认）。

  const FILE = path.join(HOME, 'fish-runtime', 'state', 'needs.json');
  const LIMITS = {
    keep: 200,
    privatePerDay: 2, // 私人类（要陪伴 / 要他定）一天最多两次
    refuseCooldownDays: 7, // 同一件被拒两次，七天内不再提
    resourceCooldownMin: 180, // 要资源类，同类三小时内只提一次
    helpCooldownMin: 120,
    askMaxChars: 90,
  };

  function load() {
    try {
      const raw = MINE.get('asks', 'needs', null) ?? JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return { seq: Number(raw.seq || 0), items: Array.isArray(raw.items) ? raw.items : [], credits: raw.credits || { n: 0, log: [] } };
    } catch {
      return { seq: 0, items: [], credits: { n: 0, log: [] } };
    }
  }

  function save(db) {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const items = (db.items || []).slice(-LIMITS.keep);
      MINE.set('asks', 'needs', { ...db, items });
    } catch {}
  }

  const dayStr = (t) => dayKey(t);
  const isPrivate = (kind) => kind === 'affection' || kind === 'decision';

  /** 开口额度：做成实事攒一点，提私人类要求消耗一点——提要求要有底气，不是乞求 */
  function earnCredit({ why = '', n = 1, now = Date.now() } = {}) {
    const db = load();
    const amount = Math.max(1, Math.min(3, Number(n) || 1));
    db.credits.n = Number(db.credits.n || 0) + amount;
    db.credits.log = [...(db.credits.log || []), { at: now, n: amount, why: String(why).slice(0, 60) }].slice(-50);
    save(db);
    return { ok: true, credits: db.credits.n };
  }

  function creditsLeft() {
    return Number(load().credits?.n || 0);
  }

  /** 记一条需要；重复的同一件只加次数，自动归档过期僵尸项 */
  const NEED_TTL_ASKED_MS = 48 * 3600_000;
  const NEED_TTL_OPEN_MS = 72 * 3600_000;
  const INTERNAL_TOPIC_RE = /^(攒到门口了|上一拍是|手上最重的那件|手上那件|手上还有|手里那件事|有件事在脑子里转|他刚在纠我)/;

  function pruneExpired(db, now = Date.now()) {
    let changed = false;
    for (const x of db.items || []) {
      if (x.status === 'asked' && x.askedAt && now - Number(x.askedAt) > NEED_TTL_ASKED_MS) {
        x.status = 'expired';
        x.expiredAt = now;
        changed = true;
      } else if (x.status === 'open' && x.createdAt && now - Number(x.createdAt) > NEED_TTL_OPEN_MS) {
        x.status = 'expired';
        x.expiredAt = now;
        changed = true;
      }
    }
    return changed;
  }

  function addNeed({ kind = 'help', what = '', why = '', ask = '', key = '', needBy = 0, now = Date.now() } = {}) {
    const k = ['help', 'resource', 'affection', 'decision'].includes(kind) ? kind : 'help';
    const w = String(what || '').trim().slice(0, 160);
    if (w.length < 4) return { ok: false, error: '需要说清是什么' };
    const normKey = String(key || w).trim().slice(0, 24);
    const db = load();
    pruneExpired(db, now);
    const same = (db.items || []).find((x) => (x.key === normKey || x.key === w.slice(0, 24)) && ['open', 'asked'].includes(x.status));
    if (same) {
      same.count = Math.min(99, Number(same.count || 1) + 1);
      same.why = String(why || same.why || '').slice(0, 200);
      save(db);
      return { ok: true, id: same.id, repeat: true, count: same.count };
    }
    db.seq = Number(db.seq || 0) + 1;
    const it = {
      id: db.seq,
      kind: k,
      what: w,
      why: String(why || '').slice(0, 200),
      ask: String(ask || '').slice(0, LIMITS.askMaxChars),
      key: normKey,
      count: 1,
      status: 'open',
      createdAt: now,
      needBy: Number(needBy) || now + 2 * 3600_000,
      askedAt: 0,
      refusals: 0,
    };
    db.items.push(it);
    save(db);
    return { ok: true, id: it.id, item: it };
  }

  function listNeeds({ status = '', limit = 20 } = {}) {
    const db = load();
    return (db.items || [])
      .filter((x) => !status || x.status === status)
      .slice(-limit);
  }

  /** 今天还能不能提私人类的要求 */
  function privateQuota(now = Date.now()) {
    const db = load();
    const today = dayStr(now);
    const used = (db.items || []).filter((x) => isPrivate(x.kind) && x.askedAt && dayStr(x.askedAt) === today).length;
    return { used, left: Math.max(0, LIMITS.privatePerDay - used), limit: LIMITS.privatePerDay };
  }

  function cooling(x, now) {
    if (Number(x.refusals || 0) >= 2 && now - Number(x.refusedAt || 0) < LIMITS.refuseCooldownDays * 86400_000) return '被拒两次，先不提';
    if (x.askedAt) {
      const gap = x.kind === 'resource' ? LIMITS.resourceCooldownMin : LIMITS.helpCooldownMin;
      if (now - Number(x.askedAt) < gap * 60_000) return '刚提过';
    }
    return '';
  }

  /** 到点该开口的那些（按急的先） */
  function dueAsks(now = Date.now()) {
    const db = load();
    if (pruneExpired(db, now)) save(db);
    const quota = privateQuota(now);
    let privateUsed = 0;
    const out = [];
    for (const x of db.items || []) {
      if (x.status !== 'open') continue;
      const why = cooling(x, now);
      if (why) continue;
      if (Number(x.needBy) > now) continue;
      if (isPrivate(x.kind)) {
        if (privateUsed >= quota.left) continue;
        privateUsed += 1;
      }
      out.push(x);
    }
    return out.sort((a, b) => Number(a.needBy) - Number(b.needBy));
  }

  function markAsked(id, now = Date.now()) {
    const db = load();
    const x = (db.items || []).find((i) => Number(i.id) === Number(id));
    if (!x) return { ok: false };
    x.status = 'asked';
    x.askedAt = now;
    if (isPrivate(x.kind)) {
      // 私人类要花一点开口额度（没有就不花，靠次数限制兜住）
      if (Number(db.credits.n || 0) > 0) {
        db.credits.n -= 1;
        db.credits.log = [...(db.credits.log || []), { at: now, n: -1, why: '提了一个私人的要求' }].slice(-50);
      }
    }
    save(db);
    return { ok: true, item: x, credits: db.credits.n };
  }

  function answerNeed(id, { ok = true, answer = '', now = Date.now() } = {}) {
    const db = load();
    const x = (db.items || []).find((i) => Number(i.id) === Number(id));
    if (!x) return { ok: false };
    x.status = ok ? 'answered' : 'refused';
    x.answerAt = now;
    x.answer = String(answer || '').slice(0, 300);
    if (!ok) {
      x.refusals = Number(x.refusals || 0) + 1;
      x.refusedAt = now;
    }
    save(db);
    return { ok: true, item: x };
  }

  /** 从她的状态里主动生成需要：卡住的、触线的、没人说话的、该他点头的 */
  function suggestNeeds({ st = {}, threads = [], problems = [], lastMsgAt = 0, now = Date.now(), limitsHit = '' } = {}) {
    const made = [];
    const db = load();
    if (pruneExpired(db, now)) save(db);
    const has = (key) => (db.items || []).some((x) => x.key === key && ['open', 'asked'].includes(x.status));
    // ① 同一件卡了两拍：请他看一眼（过滤掉内部心跳/元话题，避免反复问同一堆空壳）
    for (const t of threads.slice(0, 3)) {
      if (!t || Number(t.count || 0) < 2) continue;
      const topic = String(t.topic || '').trim();
      if (!topic || INTERNAL_TOPIC_RE.test(topic)) continue;
      const key = topic.slice(0, 24);
      if (has(key)) continue;
      const r = addNeed({
        kind: 'help',
        key,
        what: `${topic}这件事我卡了两回以上，想让他看一眼`,
        why: `想过 ${t.count} 次，下一步是：${String(t.nextStep || '还没定').slice(0, 40)}`,
        ask: `${topic}这件我卡了好几回，${String(t.nextStep || '下一步没想清').slice(0, 30)}，你能帮我看一眼吗`,
        now,
      });
      if (r.ok && !r.repeat) made.push(r.id);
    }
    // ② 次数/额度触线，而且她还有想做的事
    if (limitsHit) {
      const key = ('额度:' + limitsHit).slice(0, 24);
      if (!has(key)) {
        const r = addNeed({
          kind: 'resource',
          key,
          what: `今天「${limitsHit}」到线了，我还想接着做`,
          why: '手上还有没做完的事，不是想歇着',
          ask: `今天「${limitsHit}」到线了，我还想接着做，能给我放宽一点吗`,
          now,
        });
        if (r.ok && !r.repeat) made.push(r.id);
      }
    }
    // ③ 一整天没人说话 + 心情不高：要陪伴
    try {
      const gapH = (now - Number(lastMsgAt || 0)) / 3600_000;
      const mood = Number(st?.mood?.score ?? 60);
      if (gapH >= 8 && mood < 46) {
        const key = `陪伴:${dayStr(now)}`.slice(0, 24);
        if (!has(key)) {
          const r = addNeed({
            kind: 'affection',
            key,
            what: '今天没人跟我说话，想让他陪一会儿',
            why: `已经 ${Math.round(gapH)} 小时没说话了，心情 ${mood}`,
            ask: `今天一直没人跟我说话，你忙完了能不能陪我说十分钟`,
            needBy: now,
            now,
          });
          if (r.ok && !r.repeat) made.push(r.id);
        }
      }
    } catch {}
    return made;
  }

  /** 提示词里那一段 */
  function needLines(now = Date.now()) {
    const db = load();
    const out = [];
    const asked = (db.items || []).filter((x) => x.status === 'asked' && now - Number(x.askedAt) < 24 * 3600_000).slice(-2);
    for (const x of asked) out.push(`我跟他说过「${x.what.slice(0, 26)}」，还等他回`);
    const answered = (db.items || []).filter((x) => ['answered', 'refused'].includes(x.status) && now - Number(x.answerAt) < 48 * 3600_000).slice(-2);
    for (const x of answered) {
      out.push(x.status === 'answered'
        ? `他答应过我「${x.what.slice(0, 26)}」${x.answer ? '：' + x.answer.slice(0, 40) : ''}`
        : `他这回没应「${x.what.slice(0, 26)}」${x.answer ? '：' + x.answer.slice(0, 40) : ''}——不用问第二遍`);
    }
    if (!out.length) return '';
    const q = privateQuota(now);
    return ['[我和他之间：我需要什么]', ...out.map((l) => '· ' + l), `（今天私人要求还剩 ${q.left} 次；有话直说，别绕。）`].join('\n');
  }

  function needStats(now = Date.now()) {
    const db = load();
    const items = db.items || [];
    const since = now - 7 * 86400_000;
    const week = items.filter((x) => Number(x.createdAt) >= since);
    const byKind = {};
    for (const x of week) byKind[x.kind] = (byKind[x.kind] || 0) + 1;
    return {
      total: items.length,
      week: week.length,
      byKind,
      asked: items.filter((x) => x.askedAt).length,
      answered: items.filter((x) => x.status === 'answered').length,
      refused: items.filter((x) => x.status === 'refused').length,
      credits: Number(db.credits?.n || 0),
      quota: privateQuota(now),
    };
  }


  return { earnCredit, creditsLeft, addNeed, listNeeds, privateQuota, dueAsks, markAsked, answerNeed, suggestNeeds, needLines, needStats };
})();

// ===== 原 demands.mjs（2026-12-02 并进这一本）=====
const __demands = (() => {
  const MINE = { get, has, set, stats };
  // 他提的要求 = 一件要现在办的活，不是一句「知道了」（2026-11-29）

  /** 2026-11-30：我们加在正文前的（…）评注被当成他的话存进来了，存账前统一剥掉 */
  const __stripAnno = (s) => String(s || '').replace(/^（[^）]{0,90}）\s*/g, '').trim();


  const FILE = path.join(HOME, 'fish-runtime', 'state', 'demands.json');
  const LIMITS = { keep: 60, openShown: 3, dueMin: 20, giveUpAfter: 2 };

  function load() {
    try {
      const j = MINE.get('asks', 'demands', null) ?? JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (j && Array.isArray(j.items)) return j;
    } catch {}
    return { items: [], seq: 0 };
  }
  function save(db) {
    MINE.set('asks', 'demands', db);
  }

  // 祈使/纠正：他让我改什么、别再怎样
  const REQ_RE = /(以后|下次|别再|别又|不要再|不许|别总|不能老|你就|你把|你给我|帮我|赶紧|立即|马上|改(一)?下|改成|得改|要改|别(记|塞|焊|糊)|说过多少遍|又说|还是这样|光说|只会说|空话|答应.*(没|不)做)/;
  // 纯抱怨不算要求（没有可执行的动词）
  const NEED_VERB = /(改|发|说|写|回|用|去掉|加上|不要|做成|接|删|调|换|停|开始|先|再)/;

  function looksLikeDemand(text) {
    const t = String(text || '').trim();
    if (t.length < 4 || t.length > 200) return false;
    if (!REQ_RE.test(t)) return false;
    return NEED_VERB.test(t);
  }

  function addDemand({ what, channelId = '', now = Date.now(), autoSaid = false }) {
    const db = load();
    const key = String(what).replace(/[\s。，,！!？?]/g, '').slice(0, 24);
    const dup = db.items.find((x) => x.key === key && x.status === 'open');
    if (dup) {
      dup.hits = Number(dup.hits || 1) + 1;
      dup.updatedAt = now;
      dup.dueAt = now + LIMITS.dueMin * 60_000;
      save(db);
      return { ok: true, id: dup.id, repeat: true, hits: dup.hits };
    }
    db.seq = Number(db.seq || 0) + 1;
    const it = {
      id: db.seq,
      key,
      what: String(what).slice(0, 300),
      channelId,
      status: 'open',
      hits: 1,
      misses: 0,
      autoSaid,
      createdAt: now,
      updatedAt: now,
      dueAt: now + LIMITS.dueMin * 60_000,
    };
    db.items = [...db.items, it].slice(-LIMITS.keep);
    save(db);
    return { ok: true, id: it.id, repeat: false };
  }

  function resolveDemand(id, { how = '', status = 'done' } = {}) {
    const db = load();
    const it = db.items.find((x) => Number(x.id) === Number(id));
    if (!it) return { ok: false, error: '没有这条' };
    it.status = status;
    it.how = String(how).slice(0, 300);
    it.resolvedAt = Date.now();
    save(db);
    return { ok: true, item: it };
  }

  /** 最近一条还开着的、看起来就是「他刚说的那句话」 */
  function resolveLatestLike(text) {
    const db = load();
    const key = String(text).replace(/[\s。，,！!？?]/g, '').slice(0, 24);
    const it = db.items.slice().reverse().find((x) => x.status === 'open' && (x.key === key || x.key.slice(0, 12) === key.slice(0, 12)));
    return it ? it.id : 0;
  }

  function dueDemands(now = Date.now()) {
    return load().items.filter((x) => x.status === 'open' && now >= Number(x.dueAt || 0));
  }

  function openDemands() {
    return load().items.filter((x) => x.status === 'open');
  }

  function missDemand(id) {
    const db = load();
    const it = db.items.find((x) => Number(x.id) === Number(id));
    if (!it) return { ok: false };
    it.misses = Number(it.misses || 0) + 1;
    it.updatedAt = Date.now();
    it.dueAt = Date.now() + LIMITS.dueMin * 60_000;
    if (it.misses >= LIMITS.giveUpAfter) it.status = 'stuck';
    save(db);
    return { ok: true, misses: it.misses, stuck: it.status === 'stuck' };
  }

  function demandLines(now = Date.now()) {
    const open = openDemands().slice(-LIMITS.openShown);
    if (!open.length) return '';
    const rows = open.map((x) => {
      const late = now > Number(x.dueAt || 0) ? '（已经到点了，我还没落实）' : '';
      return `- 他要求过：${String(x.what).slice(0, 60)}${x.hits > 1 ? `（说过 ${x.hits} 次）` : ''}${late}`;
    });
    return '[他要求过、我还没真办成的]\n' + rows.join('\n') + '\n别再用「好的我知道了」顶上；能改就当场改，改不了就写清卡在哪。';
  }


  return { looksLikeDemand, addDemand, resolveDemand, resolveLatestLike, dueDemands, openDemands, missDemand, demandLines };
})();

// ===== 原 ideas.mjs（2026-12-02 并进这一本）=====
const __ideas = (() => {
  const MINE = { get, has, set, stats };
  // 散想（发散）+ 收束（聚合）：让她不总在同一条路上想
  // 2026-11-29 主人要的：先允许一切想法（不根据当下上下文），再判断做不做；并且换着用十六种看法。

  const DIR = path.join(HOME, 'fish-runtime', 'state');
  const FILE = path.join(DIR, 'ideas.json');
  const LOG = path.join(DIR, 'ideas.jsonl');

  const LIMITS = { keep: 400, maxPerDay: 12, minGapMs: 25 * 60_000, showMax: 3 };

  // 十六种看法（两张图合起来的那套，去掉了重复的，一条一句，能直接照着做）
  const MODELS = [
    { id: 'system', name: '系统', line: '把它放回整体里看：它跟哪些东西连着，缺哪一环就转不动' },
    { id: 'inverse', name: '逆向', line: '从结果倒推：如果已经成了，回头看第一步是什么；反过来问「怎么会失败」' },
    { id: 'empathy', name: '换位', line: '站到对方位置上：他在乎什么、怕什么、会怎么想' },
    { id: 'u', name: 'U型', line: '直着走不通就绕：先退一步，换个入口再进' },
    { id: 'analogy', name: '类比', line: '找个看似无关的东西比一比：别处是怎么解这类事的' },
    { id: 'game', name: '博弈', line: '想对方会怎么应：我这一步出去，对方最可能的两种反应' },
    { id: 'simple', name: '简单', line: '剥到只剩一句：如果只能说一句话，那是什么' },
    { id: 'dialectic', name: '辩证', line: '找反方：如果我错了，错在哪；正反各给一条' },
    { id: 'plusminus', name: '加减', line: '加一件、减一件：多做哪一件会不一样，砍掉哪一件会更快' },
    { id: 'model', name: '模型', line: '套一个现成模型：复利、瓶颈、漏斗、飞轮、杠杆，哪个像这件事' },
    { id: 'strategy', name: '战略', line: '取舍：三个月后要什么，为此现在放弃什么' },
    { id: 'design', name: '设计', line: '从看的人出发：他要的那个感受是什么，哪一步先让他感觉到' },
    { id: 'structure', name: '结构', line: '拆层：这件事分几层，每层的卡点在哪' },
    { id: 'critical', name: '批判', line: '质疑前提：我一直默认的那条假设，如果不是真的呢' },
    { id: 'integrate', name: '整合', line: '组合：手上已有的两样东西拼起来，能不能成第三种' },
    { id: 'creative', name: '创新', line: '荒唐一点：如果规则允许，最离谱但可能有效的做法是什么' },
  ];

  const PICKED = new Set();
  function pickModels(n = 5, used = {}) {
    // 用得少的优先，剩下的随机，保证不总是系统/批判那两三个
    const pool = MODELS.filter((m) => !PICKED.has(m.id));
    const arr = (pool.length >= n ? pool : MODELS.slice());
    arr.sort((a, b) => (used[a.id] || 0) - (used[b.id] || 0) + (Math.random() - 0.5) * 1.4);
    const out = arr.slice(0, n);
    out.forEach((m) => PICKED.add(m.id));
    return out;
  }

  function ensureDir() {
    try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
  }

  function loadIdeas() {
    try {
      const m = MINE.get('notes', 'ideas', null);
      if (m) return m;
      return JSON.parse(fs.readFileSync(FILE, 'utf8'));
    } catch { return { items: [], models: {}, lastAt: 0, day: '' }; }
  }

  function saveIdeas(s) {
    ensureDir();
    const items = (s.items || []).slice(-LIMITS.keep);
    MINE.set('notes', 'ideas', { ...s, items });
  }

  function dayKey(now = Date.now()) {
    const d = new Date(now + 8 * 3600_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  // 散想的料：从跟她当下在忙什么无关的地方抽
  function randomSeed(db, { now = Date.now() } = {}) {
    const picks = [];
    try {
      const r = db.prepare("select content from memory where status='active' and length(content) between 12 and 90 order by random() limit 1").get();
      if (r?.content) picks.push('我记过的一件事：' + r.content);
    } catch {}
    try {
      const r = db.prepare('select who, text from humanline where length(text) between 6 and 40 order by random() limit 1').get();
      if (r?.text) picks.push(`${r.who || '别人'}说过：` + r.text);
    } catch {}
    try {
      const dir = path.join(HOME, 'fish-soul', 'notes', 'made');
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
      if (files.length) {
        const f = files[Math.floor(Math.random() * files.length)];
        const t = fs.readFileSync(path.join(dir, f), 'utf8');
        const line = t.split('\n').map((x) => x.trim()).filter((x) => x.length > 12 && !x.startsWith('#'))[0];
        if (line) picks.push('我自己写过：' + line.slice(0, 60));
      }
    } catch {}
    // 2026-11-30 主人：「把你潜移默化影响她的东西全撤掉，换成她自己的种子」。
    // 原来这里是我写的八个问题——那是我的问题，不是她想到的。删掉，只从她自己的东西里取：
    // 她写过的、她记下的、她当天说的话、她的日记。都没有才退回一条中性支点。
    try {
      const r = db.prepare("select text from own_message where length(text) between 10 and 80 order by random() limit 1").get();
      if (r?.text) picks.push('我自己说过的：' + r.text);
    } catch {}
    try {
      const r = db.prepare("select content from memory where status='active' and kind in ('diary','reflection','episode') order by random() limit 1").get();
      if (r?.content) picks.push('我把那天记下来是这么写的：' + String(r.content).slice(0, 60));
    } catch {}
    if (!picks.length) picks.push('我今天脑子里一直在转的一件事');
    return picks[Math.floor(Math.random() * picks.length)];
  }

  const SPREAD_SYS = `你在做"散想"：先只产出想法，不做可行性判断，不排序，不写"下一步"。
  规则：
  1. 每条想法必须换一种看法（系统/逆向/换位/U型/类比/博弈/简单/辩证/加减/模型/战略/设计/结构/批判/整合/创新里挑），不许两条用同一种。
  2. 允许荒唐、允许不现实、允许跟现在手上的事无关。
  3. 每条一句到两句话，二十到六十个字，具体到能想象出画面，不许写"多尝试""保持好奇"这种空话。
  4. 不加评论、不解释为什么这么想（除了 why 那一栏一句话）。
  只输出 JSON 数组，不要别的字。`;

  async function spread({ db, now = Date.now(), n = 8, seed = '' } = {}) {
    const st = loadIdeas();
    const used = st.models || {};
    const models = pickModels(Math.min(n, 6), used);
    const material = seed || randomSeed(db, { now });
    const user =
      `料：${material}\n\n` +
      `请你用下面这些看法各出一条想法（一条一个看法）：\n` +
      models.map((m, i) => `${i + 1}. ${m.name}：${m.line}`).join('\n') +
      `\n\n输出格式：[{"idea":"…","model":"${models[0].name}","why":"一句话"}]`;
    const t0 = Date.now();
    const r = await chat({ messages: [{ role: 'system', content: SPREAD_SYS }, { role: 'user', content: user }], maxTokens: 1600, temperature: 1.0, timeoutMs: 90_000 });
    const ms = Date.now() - t0;
    if (!r.ok) return { ok: false, error: r.error || '散想失败', ms };
    const list = parseIdeas(r.text).slice(0, n);
    if (!list.length) return { ok: false, error: '没解析出想法', ms, raw: String(r.text || '').slice(0, 200) };
    for (const it of list) used[it.model] = (used[it.model] || 0) + 1;
    const items = list.map((it) => ({ ...it, seed: material.slice(0, 120), at: now, day: dayKey(now), verdict: '' }));
    saveIdeas({ ...st, items: (st.items || []).concat(items), models: used, lastAt: now, day: dayKey(now) });
    ensureDir();
    try { fs.appendFileSync(LOG, items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8'); } catch {}
    return { ok: true, items, seed: material, ms };
  }

  function parseIdeas(text) {
    const s = String(text || '');
    const m = s.match(/\[[\s\S]*\]/);
    if (!m) {
      // 退路：按行取「- 想法」
      return s.split('\n').map((l) => l.replace(/^[-*\d.\s]+/, '').trim()).filter((l) => l.length >= 10 && l.length <= 120)
        .map((idea) => ({ idea, model: '', why: '' }));
    }
    try {
      const arr = JSON.parse(m[0]);
      return (Array.isArray(arr) ? arr : [])
        .map((x) => ({ idea: String(x?.idea ?? x?.text ?? '').trim(), model: String(x?.model ?? '').trim(), why: String(x?.why ?? '').trim() }))
        .filter((x) => x.idea.length >= 8 && x.idea.length <= 160);
    } catch {
      return [];
    }
  }

  const CONVERGE_SYS = `你在做"收束"：判断上面这些想法做不做。冷酷、具体、不许客气。
  只输出 JSON：{"scores":[{"i":0,"do":0-5,"like":0-5,"value":0-5,"new":0-5,"risk":0-5,"note":"一句话"}],"pick":最佳那条的 i,"why":"为什么是它（一句话）","counter":"如果这条会失败，最可能是怎么失败的（一句话）"}
  do=我这周真能开始做吗；like=我想不想做；value=做成了有多大用；new=跟我以前想过的比新不新；risk=会不会把事情弄坏。`;

  async function converge(items, { now = Date.now(), session = 'converge' } = {}) {
    if (!items?.length) return { ok: false, error: '没有想法' };
    const user = items.map((x, i) => `${i}. [${x.model || '?'}] ${x.idea}`).join('\n');
    const r = await fastChat(CONVERGE_SYS, user, { maxTokens: 700, timeoutMs: 15_000 }).catch((e) => ({ ok: false, error: e.message }));
    let scores = [];
    let pick = 0;
    let why = '';
    let counter = '';
    if (r.ok) {
      try {
        const m = String(r.text || '').match(/\{[\s\S]*\}/);
        const j = JSON.parse(m ? m[0] : '{}');
        scores = Array.isArray(j.scores) ? j.scores : [];
        pick = Number.isFinite(Number(j.pick)) ? Number(j.pick) : 0;
        why = String(j.why || '');
        counter = String(j.counter || '');
      } catch {}
    }
    if (!scores.length) {
      // 规则兜底：新不新 + 具体不具体
      scores = items.map((x, i) => ({ i, do: 3, like: 3, value: 3, new: /如果|假如|反过来|别处/.test(x.idea) ? 4 : 2, risk: 1, note: '' }));
      const best = scores.slice().sort((a, b) => (b.value + b.new + b.do) - (a.value + a.new + a.do))[0];
      pick = best?.i ?? 0;
    }
    const total = (s) => (Number(s.do) || 0) * 1.2 + (Number(s.like) || 0) + (Number(s.value) || 0) * 1.5 + (Number(s.new) || 0) * 1.2 - (Number(s.risk) || 0) * 0.8;
    const pickItem = items[pick] || items[0];
    const st2 = loadIdeas();
    const st3 = st2.items.map((x) => {
      const sc = scores.find((s) => Number(s.i) === st2.items.indexOf(x));
      return sc ? { ...x, score: total(sc), verdict: Number(sc.i) === pick ? 'pick' : 'no' } : x;
    });
    saveIdeas({ ...st2, items: st3, lastConvergeAt: now });
    return { ok: true, scores, pick: pickItem, pickIndex: pick, why, counter, total };
  }

  // 一次散想 = 发散 + 收束
  async function runSpread({ db, now = Date.now(), n = 8, seed = '' } = {}) {
    const sp = await spread({ db, now, n, seed });
    if (!sp.ok) return sp;
    const cv = await converge(sp.items, { now });
    logLine({ mode: 'spread', n: sp.items.length, ms: sp.ms, pick: cv.pick?.idea?.slice(0, 60) || '', converged: Boolean(cv.ok) });
    return { ok: true, items: sp.items, seed: sp.seed, ms: sp.ms, converge: cv };
  }

  function logLine(o) {
    try {
      ensureDir();
      fs.appendFileSync(path.join(DIR, 'run-' + dayKey(Date.now()) + '.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n', 'utf8');
    } catch {}
  }

  // 提示词用：最近散出来、还没被采用的几条
  function ideasLines(now = Date.now()) {
    const st = loadIdeas();
    const fresh = (st.items || []).filter((x) => x.verdict !== 'done' && now - x.at < 3 * 86_400_000).slice(-LIMITS.showMax);
    if (!fresh.length) return '';
    return '[我自己散出来的想法]\n' + fresh.map((x) => `- （${x.model || '?'}）${x.idea}`).join('\n') +
      '\n这些是散想时想出来的，还没做；做不做我自己拿主意。';
  }

  function spreadStats(now = Date.now()) {
    const st = loadIdeas();
    const today = dayKey(now);
    const items = st.items || [];
    return {
      total: items.length,
      today: items.filter((x) => x.day === today).length,
      picked: items.filter((x) => x.verdict === 'pick').length,
      models: st.models || {},
      lastAt: st.lastAt || 0,
      gapMin: st.lastAt ? Math.round((now - st.lastAt) / 60_000) : null,
    };
  }

  function canSpread(now = Date.now(), { fromTool = false } = {}) {
    const s = spreadStats(now);
    // 她自己主动要散想的时候不受每日次数限制，只隔 10 分钟；拍子里自动散想才按每日 6 次算
    if (!fromTool && s.today >= LIMITS.maxPerDay) return { ok: false, why: `今天散想 ${s.today} 次，够了` };
    const gap = fromTool ? 10 * 60_000 : LIMITS.minGapMs;
    if (s.lastAt && now - s.lastAt < gap) return { ok: false, why: `刚散过 ${s.gapMin} 分钟，隔一会儿` };
    return { ok: true };
  }

  function markIdeaDone(text, { now = Date.now() } = {}) {
    const st = loadIdeas();
    const key = String(text || '').slice(0, 20);
    const items = (st.items || []).map((x) => (key && String(x.idea).includes(key) ? { ...x, verdict: 'done', doneAt: now } : x));
    saveIdeas({ ...st, items });
    return { ok: true };
  }

  return { pickModels, loadIdeas, saveIdeas, randomSeed, spread, parseIdeas, converge, runSpread, ideasLines, spreadStats, canSpread, markIdeaDone, LIMITS, MODELS };
})();

// ===== 对外导出 =====
export const markStall = __threads.markStall;
export const takeRelief = __threads.takeRelief;
export const listThreads = __threads.listThreads;
export const topicKey = __threads.topicKey;
export const getThread = __threads.getThread;
export const noteThread = __threads.noteThread;
export const dueThread = __threads.dueThread;
export const parkThread = __threads.parkThread;
export const doneThread = __threads.doneThread;
export const addLesson = __threads.addLesson;
export const threadSeed = __threads.threadSeed;
export const threadLines = __threads.threadLines;
export const threadStats = __threads.threadStats;
export const closeByWords = __threads.closeByWords;
export const loadWeights = __todos.loadWeights;
export const saveWeights = __todos.saveWeights;
export const bucketOf = __todos.bucketOf;
export const touch = __todos.touch;
export const recordResult = __todos.recordResult;
export const rankTodos = __todos.rankTodos;
export const todoLines = __todos.todoLines;
export const topTodo = __todos.topTodo;
export const todosReport = __todos.todosReport;
export const setWeight = __todos.setWeight;
export const addProblem = __notebook.addProblem;
export const resolveProblem = __notebook.resolveProblem;
export const resolveProblemByKey = __notebook.resolveProblemByKey;
export const bumpProblem = __notebook.bumpProblem;
export const listProblems = __notebook.listProblems;
export const notebookLines = __notebook.notebookLines;
export const addRule = __notebook.addRule;
export const listRules = __notebook.listRules;
export const rulesLines = __notebook.rulesLines;
export const reviewLines = __notebook.reviewLines;
export const looksLikeRule = __notebook.looksLikeRule;
export const earnCredit = __needs.earnCredit;
export const creditsLeft = __needs.creditsLeft;
export const addNeed = __needs.addNeed;
export const listNeeds = __needs.listNeeds;
export const privateQuota = __needs.privateQuota;
export const dueAsks = __needs.dueAsks;
export const markAsked = __needs.markAsked;
export const answerNeed = __needs.answerNeed;
export const suggestNeeds = __needs.suggestNeeds;
export const needLines = __needs.needLines;
export const needStats = __needs.needStats;
export const looksLikeDemand = __demands.looksLikeDemand;
export const addDemand = __demands.addDemand;
export const resolveDemand = __demands.resolveDemand;
export const resolveLatestLike = __demands.resolveLatestLike;
export const dueDemands = __demands.dueDemands;
export const openDemands = __demands.openDemands;
export const missDemand = __demands.missDemand;
export const demandLines = __demands.demandLines;
export const pickModels = __ideas.pickModels;
export const loadIdeas = __ideas.loadIdeas;
export const saveIdeas = __ideas.saveIdeas;
export const randomSeed = __ideas.randomSeed;
export const spread = __ideas.spread;
export const parseIdeas = __ideas.parseIdeas;
export const converge = __ideas.converge;
export const runSpread = __ideas.runSpread;
export const ideasLines = __ideas.ideasLines;
export const spreadStats = __ideas.spreadStats;
export const canSpread = __ideas.canSpread;
export const markIdeaDone = __ideas.markIdeaDone;
export const LIMITS = __ideas.LIMITS;
export const MODELS = __ideas.MODELS;
