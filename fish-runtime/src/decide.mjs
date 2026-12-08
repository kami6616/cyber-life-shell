const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-12-02：九件「打算干什么」的模块并成一本（主人说「继续做」）
// 行为一个字没改：每块还是原来那段代码，只是挪进同一个文件、共用一份 import。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { fastChat } from './mouth.mjs';
import * as T from './books.mjs';
import * as TD from './books.mjs';
import * as N from './books.mjs';
import * as DM from './books.mjs';
import * as NB from './books.mjs';
import { dayStr } from './state.mjs';
import { loadEcho } from './echo.mjs';
import { applyActivity, vitalOf } from './vital.mjs';
import { feelMind, feelBody } from './quiet.mjs';

// ===== 原 workplan.mjs（2026-12-02 并进这里）=====
const __workplan = (() => {
  // 动手前写计划 · 做完立刻验 · 失败必复盘 —— 2026-11-29 主人：
  // 「她现在干啥都不经思考，只是在动手做事」+「独立之前的架构没搬过来」。
  // 用百炼 qwen-flash（0.5 秒级）算，主模型太慢，发送/动手路径等不起。

  const FILE = path.join(HOME, 'fish-runtime', 'state', 'plan-current.json');
  const LIMITS = { maxSteps: 4, timeoutMs: 9000 };

  function readJson(p, d) {
  	try {
  		return JSON.parse(fs.readFileSync(p, 'utf8'));
  	} catch {
  		return d;
  	}
  }
  function writeJson(p, v) {
  	try {
  		fs.mkdirSync(path.dirname(p), { recursive: true });
  		fs.writeFileSync(p, JSON.stringify(v, null, 2), 'utf8');
  	} catch {}
  }

  function parseJsonLoose(s) {
  	const t = String(s || '');
  	const a = t.indexOf('{');
  	const b = t.lastIndexOf('}');
  	if (a < 0 || b <= a) return null;
  	try {
  		return JSON.parse(t.slice(a, b + 1));
  	} catch {
  		return null;
  	}
  }

  /** 动手前：这件事做成什么样算成、大概几步、第一步是什么。 */
  async function makePlan({ task, next = '', now = Date.now() }) {
  	const told = String(next || '').trim();
  	const sys = [
  		'你在帮她做一件具体的事之前，先写一张两行的计划。',
  		'只回 JSON，不要别的字：{"doneCheck":"……","steps":["……","……"],"first":"……"}',
  		'doneCheck：怎么才算做成了，必须是她自己能看见、能核对的东西（比如「作品底下出现我那句评论」「作品集里多了 1 条」），不许写「完成了」这种空话。',
  		'steps：2~4 步，每步都是一个能立刻动手的动作，不许写「思考」「规划」这类。',
  		'first：第一步，一句话。',
  	].join('\n');
  	const user = `要做的事：${task}\n上一回想好的下一步：${told || '（没有）'}`;
  	let out = null;
  	try {
  		const r = await fastChat(sys, user, { maxTokens: 320, timeoutMs: LIMITS.timeoutMs });
  		out = r?.ok ? parseJsonLoose(r.text) : null;
  	} catch {}
  	const doneCheck = String(out?.doneCheck || '').trim() || '做完能说出看到了什么（页面、数字、原话），说不出来就算没成';
  	const steps = (Array.isArray(out?.steps) ? out.steps : []).map((x) => String(x).trim()).filter(Boolean).slice(0, LIMITS.maxSteps);
  	const first = String(out?.first || '').trim() || told || steps[0] || '先做一个三分钟内能完成的动作';
  	const plan = { task: String(task || ''), doneCheck, steps: steps.length ? steps : [first], first, at: now, verified: null };
  	writeJson(FILE, plan);
  	return plan;
  }

  function currentPlan() {
  	return readJson(FILE, null);
  }

  /** 给她看的段落（塞进那一拍的指令里，不是每轮的常驻提示）。 */
  function planText(plan) {
  	if (!plan) return '';
  	const lines = ['[这一件的计划]', `做成什么样算成：${plan.doneCheck}`];
  	if (plan.steps?.length) lines.push('步骤：' + plan.steps.map((s, i) => `${i + 1}. ${s}`).join('；'));
  	lines.push('一步一步来。做完把看到的证据说出来——看到了什么就说什么，没验到就不要说成了。');
  	return lines.join('\n');
  }

  /** 做完：拿「她用过的工具 + 她说的证据」去对 doneCheck，判成没成。
   *  2026-11-29：这里不交给小模型判（它会把真证据也判成「只有说法」），用确定性规则：
   *  ①有没有真回头看过（读回、查询、截图、文件）；②她有没有说出数字/看到的东西；③有没有报错。 */
  const ACTION_TOOLS = ['douyin_post', 'douyin_reply', 'bili_reply', 'bili_dynamic', 'dm_someone', 'bili_upload', 'douyin_video', 'social', 'draw', 'storyboard'];
  const VERIFY_TOOLS = ['douyin_comments', 'douyin_me', 'my_stats', 'bili_me', 'bili_works', 'douyin_works', 'fs_read', 'fs_list', 'sh', 'grep', 'glob', 'windows', 'desk', 'look_screen', 'watch_video', 'hear_video', 'find_file', 'recall', 'open_url'];

  async function judgeOutcome({ plan, said = '', steps = 0, error = '', used = [], now = Date.now() }) {
  	const said2 = String(said || '');
  	const failed = (u) => /("ok":false|没成|失败|拿不到|报错|error)/i.test(String(u?.result ?? ''));
  	const actions = (used || []).filter((u) => ACTION_TOOLS.includes(u?.name));
  	// 2026-12-01 查今天的运行：她的 think 拍「完成证据」是刚看过的视频标题（「你在GTA6里开什么车」），
  	// 因为看视频也算验过了。只看东西不算做完一件事——除非这件事本来就是看东西，那种不用「验」。
  	const CONSUME = ['browse', 'watch_video', 'hear_video', 'look_screen', 'douyin_screenshot', 'douyin_observe', 'bili_frames', 'bili_cover'];
  	const onlyConsume = (used || []).length > 0 && (used || []).every((u) => CONSUME.includes(u?.name));
  	const verifies = (used || []).filter((u) => VERIFY_TOOLS.includes(u?.name) && !failed(u) && String(u?.result ?? '').length > 20 && !(onlyConsume && CONSUME.includes(u?.name)));
  	const sawIt = /(看到|出现|显示|多了|变成|底下|列表里|页面上|返回了|结果里)/.test(said2);
  	const hasNumber = /(\d+\s*(条|个|次|张|播放|赞|评论|粉丝))|(\d{2,})/.test(said2);
  	const done = Boolean(!error && steps > 0 && verifies.length > 0 && (sawIt || hasNumber));
  	let why;
  	if (done) why = '回过头验过了：' + (verifies[0]?.name || '') + ' 拿到了能核对的东西';
  	else if (actions.length && !verifies.length) why = '只提交了，没回头看结果';
  	else if (error) why = '出错：' + String(error).slice(0, 60);
  	else if (!steps) why = '一步都没动';
  	else why = '没有能核对的证据（只在说，没去看）';
  	const res = {
  		done,
  		evidence: done ? String(verifies[0]?.result ?? '').slice(0, 120) : '',
  		why,
  		verifiedBy: verifies.map((u) => u.name).slice(0, 4),
  		actions: actions.map((u) => u.name).slice(0, 4),
  		at: now,
  	};
  	const cur = readJson(FILE, null);
  	if (cur && cur.task === plan?.task) writeJson(FILE, { ...cur, verified: res });
  	return res;
  }

  /** 没成：写清卡在哪、下次第一步换什么。 */
  async function reflect({ task, plan, outcome, error = '', now = Date.now() }) {
  	const sys = [
  		'这件事没成。写两句话给她自己看，只回 JSON：{"why":"卡在哪（具体到哪一步、什么反应）","next":"下次的第一步换成什么动作"}',
  		'不许写「需要更多努力」这类空话。',
  	].join('\n');
  	const user = `这件事：${task}\n做成的标准：${plan?.doneCheck || ''}\n判定：${outcome?.why || ''}\n错误：${String(error || '').slice(0, 200)}`;
  	let out = null;
  	try {
  		const r = await fastChat(sys, user, { maxTokens: 220, timeoutMs: LIMITS.timeoutMs });
  		out = r?.ok ? parseJsonLoose(r.text) : null;
  	} catch {}
  	const why = String(out?.why || '').slice(0, 160) || String(error || '').slice(0, 120) || '不知道卡在哪';
  	const next = String(out?.next || '').slice(0, 160) || '下次先只做第一步，做完立刻说看到了什么';
  	try {
  		const TH = await import('./books.mjs');
  		TH.noteThread({ topic: String(task || ''), thought: '没成：' + why, next, tried: '试过一整套没成', now, bump: true });
  	} catch {}
  	return { why, next };
  }

  return { makePlan, currentPlan, planText, judgeOutcome, reflect };
})();

// ===== 原 gate.mjs（2026-12-02 并进这里）=====
const __gate = (() => {
  const WP = __workplan;
  // 2026-11-30 一个出口检查：动手前问「值不值得」，做完问「算不算成」——两头都过这里。
  // 以前这两件事散在 decide / workplan / failbuckets / todos / threads 五处，谁都没一口咬定；
  // 现在统一成 before/after 两个函数，谁想做事都走这道闸。

  const RISKY_RE = /(注册表|系统设置|任务计划|开机启动|服务|删|格式化|转账|密码|私信陌生人|用他的号)/;

  /** 动手前：值不值得、能不能做、要不要先问人。返回 {ok, verdict, why, ask?} */
  async function before({ kind = 'do', topic = '', why = '', allowRisky = false, now = Date.now() } = {}) {
    const what = String(topic || why || '').slice(0, 120);
    try {
      if (!allowRisky && RISKY_RE.test(what)) {
        const V = await import('./values.mjs');
        const sc = V.scoreAction({ what, why: why || topic });
        if (sc.verdict !== '做') {
          return { ok: false, verdict: sc.verdict, stance: sc.stance, why: `${sc.stance || sc.verdict}：${(sc.reasons || []).slice(0, 2).join('；')}`, score: sc.score, worth: sc.worth, emoValue: sc.emoValue };
        }
        return { ok: true, verdict: '做（他点头过的范围）', stance: sc.stance, why: '', score: sc.score, worth: sc.worth, emoValue: sc.emoValue };
      }
      return { ok: true, verdict: '做', why: '', score: 100 };
    } catch (e) {
      return { ok: true, verdict: '做', why: '闸出错，放行：' + ((e && e.message) || e) };
    }
  }

  /** 做完：算不算成；不成把原因写进账（败类、线程教训、待办结果）。返回 {done, why, evidence} */
  async function after({ topic = '', plan = null, said = '', steps = 0, error = '', used = [], now = Date.now() } = {}) {
    let jd = { done: false, why: '没有判据', evidence: '' };
    try { jd = await WP.judgeOutcome({ plan, said, steps, error, used, now }); } catch (e) { jd = { done: false, why: '判据出错：' + ((e && e.message) || e), evidence: '' }; }

    try {
      const FB = await import('./failbuckets.mjs');
      if (!jd.done) {
        const bucket = FB.classifyRun({ steps, used, ok: Boolean(steps > 0), said }) || 'acted_not_verified';
        FB.noteFailure({ bucket, where: 'gate', why: String(jd.why || '').slice(0, 120), name: String(topic || '').slice(0, 40) });
      }
    } catch {}

    try {
      const TD = await import('./books.mjs');
      TD.recordResult(String(topic || ''), { ok: Boolean(jd.done), why: String(jd.why || '').slice(0, 60) });
    } catch {}

    if (jd.done) {
      try { const ND = await import('./books.mjs'); ND.earnCredit({ why: String(topic || '做成了一件').slice(0, 40) }); } catch {}
      try { const TH = await import('./thinkbook.mjs'); TH.recordOutcome && TH.recordOutcome({ ok: true, now }); } catch {}
    } else if (topic) {
      try { const TH = await import('./books.mjs'); TH.addLesson(topic, '没验过：' + String(jd.why || ''), { now }); } catch {}
      try { const TH = await import('./thinkbook.mjs'); TH.recordOutcome && TH.recordOutcome({ ok: false, now }); } catch {}
    }

    return { done: Boolean(jd.done), why: String(jd.why || ''), evidence: String(jd.evidence || '') };
  }

  /** 给她自己看的一句话（进日志）：这道闸认了什么 */
  function gateLine(b) {
    return `${b.verdict}${b.score != null ? `（${b.score} 分）` : ''}${b.why ? '：' + b.why : ''}`;
  }

  return { before, after, gateLine };
})();

// ===== 原 things.mjs（2026-12-02 并进这里）=====
const __things = (() => {
  // 手上的事（2026-12-01 主人：「脑子里其实只有一件事和那件事」）
  // 以前五张表各念一遍：念头(threads)、待办(todos)、求助(needs/demands)、本子里的问题(notebook)、项目。
  // 这里合成一张，按「现在最值得动」排一次，去重，只给她看前几条。
  // 底层表一个都没删——只是她眼前只摆一份。

  const STATE = (__CYBER_RT + '/state/state.json');
  const MAX_SHOW = 6;

  const BASE = { project: 1.25, thread: 1.0, demand: 0.95, need: 0.85, problem: 0.7, todo: 0.6 };

  /** 剥掉套娃前缀（如「手上最重的那件「X」」「攒到门口了：X」） */
  function cleanTitle(raw) {
    let s = String(raw || '').trim();
    const m = s.match(/^(?:手上最重的那件|最想做的那件|攒到门口了)[：:\s]*[「『"]?([^」』"（(]+)[」』"]?/);
    if (m && m[1]) s = m[1].trim();
    return s.replace(/（分$/, '').trim().slice(0, 40);
  }

  /** 归一化：去掉标点空格，取前 14 个字当指纹，用来合并「同一件事换了个说法」 */
  function fp(text) {
    return cleanTitle(text).replace(/[\s，。！？、,.!?：:；;（）()「」【】"']/g, '').slice(0, 14);
  }

  function daysAgo(at, now) {
    const d = (now - Number(at || 0)) / 864e5;
    if (!at) return 0;
    return Math.max(0, Math.round(d * 10) / 10);
  }

  // 这些话不是「事」，只是想法在自己转圈——不进「手上的事」，但也不删（她想问还翻得到）
  // 2026-12-01：她今天被「攒到门口了：有件事在脑子里转」拖了一整天，反复「动手了第 10 步」，
  // 完成证据却是刚看过的视频标题。前缀和这种空话都得挡在外面。
  const VAGUE = /上一拍|有件事在脑子里转|手上那件|脑子里那点|想接着弄|琢磨点事|不知道干什么|随便吧|想再想|再想想吧|攒到门口了|开始|继续|整一整|弄一弄|看看情况|再等等/;

  function readProjects(now) {
    try {
      const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
      const list = Array.isArray(st.projects) ? st.projects : [];
      return list
        .filter((p) => p && !['done', 'dropped', 'closed'].includes(String(p.status || '')))
        .map((p) => ({ kind: 'project', title: String(p.title || p.what || '').slice(0, 40), why: '我一直在做的', at: p.startedAt || p.at || 0 }));
    } catch { return []; }
  }

  /** 一张表：{kind,title,why,weight,sinceDays,key} */
  function collectThings(now = Date.now()) {
    const out = [];
    let threads = [];
    try { threads = T.listThreads({ includeClosed: false }) || []; } catch {}
    for (const t of threads) {
      const c = Number(t.count || 0);
      out.push({
        kind: 'thread',
        title: String(t.topic || '').slice(0, 40),
        why: c >= 3 ? `想了 ${c} 次还没落地` : '还在心里转',
        at: t.lastAt || t.firstAt || 0,
        stuck: c >= 3,
      });
    }
    try {
      for (const t of TD.rankTodos(now, { threads }) || []) {
        out.push({ kind: 'todo', title: cleanTitle(t.title), why: '记在待办里的', at: t.at || 0 });
      }
    } catch {}
    try {
      for (const d of DM.openDemands() || []) out.push({ kind: 'demand', title: cleanTitle(d.what), why: '我自己说要做的', at: d.at || 0 });
    } catch {}
    try {
      for (const n2 of N.listNeeds({ status: 'open', limit: 10 }) || []) out.push({ kind: 'need', title: cleanTitle(n2.what || n2.ask), why: '想找人帮一把', at: n2.at || 0 });
    } catch {}
    try {
      for (const p of NB.listProblems({ status: 'open', limit: 10 }) || []) out.push({ kind: 'problem', title: cleanTitle(p.what), why: '卡住过的地方', at: p.at || p.firstAt || 0 });
    } catch {}
    out.push(...readProjects(now));

    // 同一件事换了说法：指纹相同就只留权重高的那条，另一条的「为什么」并进去
    const best = new Map();
    for (const it of out) {
      it.title = cleanTitle(it.title);
      if (!it.title) continue;
      if (VAGUE.test(it.title)) continue;
      const k = fp(it.title);
      const w = (BASE[it.kind] ?? 0.5) * (it.stuck ? 1.25 : 1) * (1 + Math.min(1, daysAgo(it.at, now) / 10) * 0.3);
      const cur = { ...it, key: k, weight: Math.round(w * 100) / 100, sinceDays: daysAgo(it.at, now) };
      const prev = best.get(k);
      if (!prev || cur.weight > prev.weight) {
        if (prev && prev.why !== cur.why) cur.why = `${cur.why}；另外${prev.why}`;
        best.set(k, cur);
      }
    }
    return [...best.values()].sort((a, b) => b.weight - a.weight);
  }

  /** 她眼前那一份（最多 6 条，一行一件事） */
  function thingsLines(now = Date.now()) {
    const all = collectThings(now);
    if (!all.length) return '';
    const rows = all.slice(0, MAX_SHOW).map((it, i) => `${i + 1}. ${it.title}（${it.why}${it.sinceDays >= 1 ? `，放了 ${it.sinceDays} 天` : ''}）`);
    const more = all.length > MAX_SHOW ? `\n（另外还有 ${all.length - MAX_SHOW} 件我先没摆出来）` : '';
    return `[手上这些事] 就这些，按现在值不值得动排的：\n${rows.join('\n')}${more}\n要做哪件、先不做哪件，我自己定。`;
  }

  function thingsStats(now = Date.now()) {
    const all = collectThings(now);
    const byKind = {};
    for (const it of all) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
    return { total: all.length, shown: Math.min(all.length, MAX_SHOW), byKind };
  }

  return { collectThings, thingsLines, thingsStats };
})();

// ===== 原 drive.mjs（2026-12-02 并进这里）=====
const __drive = (() => {
  /**
   * 内驱力 + 决定清单（2026-11-25 从插件搬过来）
   *
   * 为什么:之前每一拍是 rhythm 拍脑袋定的,她没有一份「我手上有哪些事、现在该挑哪件」的账。
   * 这个模块读 drive_goal(她自己的目标台账) + 今天的账 + 日程 + 卡点，
   * 算出一张排了序的清单，页面里显示、拍子里照着挑。
   *
   * 只动两样东西:drive_run(记这一次做成/没成) 与 drive_goal(次数/最好成绩/分量)。
   * 不碰 memory、不碰 task_job。
   */

  const DRIVE = {
    lookbackDays: 14,
    costWeight: 0.10,
    gainWeight: 0.25,
    repeatWeight: 0.12,
    challengeBonus: 0.08,
    wantCenter: 0.42,
  };

  const DAY = 86_400_000;

  /** 目标台账（只读） */
  function loadGoals(db) {
    try {
      return db.prepare('SELECT topic, kind, weight, runs, best, last_run_at FROM drive_goal ORDER BY weight DESC').all()
        .map((g) => ({ topic: String(g.topic), kind: String(g.kind), weight: Number(g.weight ?? 0.5), runs: Number(g.runs ?? 0), best: Number(g.best ?? 0), lastRunAt: Number(g.last_run_at ?? 0) }));
    } catch {
      return [];
    }
  }

  /** 最近跑过什么（算做成率、心情预估、腻不腻） */
  function recentRuns(db, { now = Date.now(), days = DRIVE.lookbackDays } = {}) {
    try {
      return db.prepare('SELECT topic, kind, score, mood_delta, started_at, ended_at, planned_min, evidence FROM drive_run WHERE started_at >= ? ORDER BY started_at DESC')
        .all(now - days * DAY)
        .map((r) => ({ topic: String(r.topic), kind: String(r.kind), score: Number(r.score ?? 0), moodDelta: Number(r.mood_delta ?? 0), at: Number(r.started_at ?? 0), plannedMin: Number(r.planned_min ?? 20), evidence: String(r.evidence ?? '') }));
    } catch {
      return [];
    }
  }

  function statsOf(runs, topic) {
    const list = runs.filter((r) => r.topic === topic);
    if (list.length === 0) return { n: 0, rate: 0.5, mood: 0, lastAt: 0 };
    const rate = list.filter((r) => Number(r.score || 0) >= 0.6).length / list.length;
    const mood = list.reduce((s, r) => s + Number(r.moodDelta || 0), 0) / list.length;
    const lastAt = list.reduce((m, r) => Math.max(m, Number(r.at || 0)), 0);
    return { n: list.length, rate, mood, lastAt };
  }

  /** 记一次：写 drive_run + 更新 drive_goal（做成率靠它长出来） */
  function recordRun(db, { topic, kind, plannedMin = 20, startedAt, endedAt, score = 0, evidence = '', moodDelta = 0, now = Date.now() }) {
    const created = now;
    try {
      db.prepare('INSERT INTO drive_run (topic, kind, planned_min, expected, started_at, ended_at, score, evidence, verdict, mood_delta, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(String(topic), String(kind), Number(plannedMin), 1, Number(startedAt ?? now), Number(endedAt ?? now), Number(score), String(evidence).slice(0, 300), String(evidence).slice(0, 300), Number(moodDelta), created);
      const g = db.prepare('SELECT runs, best FROM drive_goal WHERE topic = ?').get(String(topic));
      if (g) {
        db.prepare('UPDATE drive_goal SET runs = runs + 1, best = MAX(COALESCE(best, 0), ?), last_run_at = ? WHERE topic = ?')
          .run(Number(score), Number(endedAt ?? now), String(topic));
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * 排一张清单：每项 {kind, what, why, score, source}
   * 输入全是「现在的实情」，不猜：
   *  - goals：目标台账
   *  - runs：最近跑过的
   *  - planBlock：日程这一段是 busy/idle/sleep
   *  - ache：最硌的那件（有就给它加分）
   *  - ledger：今天时间花在哪儿
   *  - tiredness：0~5
   */
  function rankTodo({ goals = [], runs = [], planBlock = null, ache = null, ledger = null, tiredness = 0, now = Date.now(), lastKind = '', focus = null, selfGoals = [] }) {
    const out = [];
    const seen = new Set();

    for (const g of goals) {
      const st = statsOf(runs, g.topic);
      // 2026-12-06：成长类（learn/write/organize）天然比刷视频难，不因历史挫败被永久打死在负起跑线，恢复公平选择权
      const isGrowth = /^(learn|write|organize)$/i.test(String(g.kind));
      const effWeight = isGrowth ? Math.max(0.50, Number(g.weight ?? 0.5)) : Number(g.weight ?? 0.5);
      const effRate = isGrowth ? Math.max(0.55, st.rate) : st.rate;
      const want = effWeight - DRIVE.wantCenter;
      const cost = Math.max(0, (20 - 10) / 30) * DRIVE.costWeight;
      const todayCount = runs.filter((r) => r.topic === g.topic && dayStr(Number(r.at || 0)) === dayStr(now)).length;
      // 自然「饱腹感」：娱乐类越刷越腻，成长类温和衰减，90 分钟内刚做过短期自然降一点劲头
      const isBrowse = /^browse/i.test(String(g.kind));
      const repeat = todayCount * (isBrowse ? 0.18 : DRIVE.repeatWeight);
      const repeatEff = isGrowth ? Math.min(0.16, todayCount * 0.05) : repeat;
      const recentSatiation = st.lastAt && now - st.lastAt < 90 * 60_000 ? (isBrowse ? 0.28 : 0.12) : 0;
      const challenge = st.n >= 2 && st.rate < 0.4 ? DRIVE.challengeBonus : 0;
      const rawMoodGuess = (st.mood / 10) * DRIVE.gainWeight * 0.4;
      const moodGuess = isGrowth ? Math.max(-0.03, rawMoodGuess) : rawMoodGuess;
      // 如果这正是她自己上一拍挑中的专注主线且未超时，给自然连续性惯性（想换随时能换，但不再每 7 分钟失忆）
      const inFocus = focus && Number(focus.until || 0) > now && Number(focus.steps || 1) < 3 && (focus.kind === g.kind || String(focus.topic || '').includes(g.topic));
      let score = 0.55 * want + DRIVE.gainWeight * effRate + moodGuess - cost - repeatEff - (inFocus ? 0 : recentSatiation) + challenge;
      if (inFocus) score += 0.34;
      const why = [];
      if (inFocus) why.push('正顺着刚才选的主线往下做');
      if (st.rate >= 0.7) why.push(`做过 ${st.n} 次成了 ${Math.round(st.rate * 100)}%`);
      else if (st.n >= 2) why.push(`做过 ${st.n} 次只成 ${Math.round(st.rate * 100)}%，有点卡`);
      if (st.mood <= -3) why.push('做完心里发沉');
      if (recentSatiation > 0) why.push('刚做过，有点腻了');
      else if (todayCount > 0) why.push(`今天动过 ${todayCount} 次`);
      out.push({ kind: g.kind, what: g.topic, why: why.join('；') || `分量 ${effWeight.toFixed(2)}`, score, source: 'goal' });
      seen.add(g.kind);
    }

    // 2026-12-06：把她自己立下的短期/长期目标（selfgoals.json）放进候选视野，由她自己决定做不做
    for (const sg of (Array.isArray(selfGoals) ? selfGoals : []).slice(0, 2)) {
      const txt = String(sg?.text || '').trim();
      if (!txt || txt.length < 2) continue;
      const kind = /学|看|研究/.test(txt) ? 'learn' : 'organize';
      const inFocus = focus && Number(focus.until || 0) > now && Number(focus.steps || 1) < 3 && String(focus.topic || '').includes(txt.slice(0, 8));
      const base = sg.horizon === 'short' ? 0.36 : 0.28;
      const score = base + (inFocus ? 0.22 : 0) + (planBlock?.availability === 'busy' ? 0.08 : 0);
      out.push({
        kind,
        what: txt.slice(0, 36),
        why: inFocus ? '我自己定的目标，正做到一半' : '我自己立下的目标',
        score,
        source: 'selfgoal',
      });
    }

    // 2026-12-01：过了中午还一条没学，就把「学」往前顶——不是硬塞，是让它在清单里站得住。
    // 他连着说过两遍「你每天不要只盯着手上那几件事做，你要学习，进化」。
    const learnToday = runs.filter((r) => /learn/i.test(String(r.kind)) && dayStr(r.at) === dayStr(now)).length;
    if (learnToday === 0 && new Date(now).getHours() >= 12) {
      for (const item of out) {
        if (/learn/i.test(String(item.kind))) {
          item.score += 0.22;
          item.why = `${item.why}；今天还没学点新的`;
        }
      }
    }

    // 日程这一段专心 → 把「动手类」往前挪；闲 → 玩类往前挪
    const busyBoost = planBlock?.availability === 'busy' ? 0.10 : 0;
    const idleBoost = planBlock?.availability === 'idle' ? 0.08 : 0;
    for (const item of out) {
      if (busyBoost > 0 && /write|organize|learn/.test(item.kind)) item.score += busyBoost;
      if (idleBoost > 0 && /browse/.test(item.kind)) item.score += idleBoost;
    }

    // 时间账排他：今天刷太多、想太少 → 把「想/做」往前顶
    const mins = ledger?.minutes ?? {};
    const browse = Number(mins.browse ?? 0);
    const think = Number(mins.think ?? 0);
    if (browse >= 90 && think < 30) {
      for (const item of out) {
        if (/think|write|organize|learn/.test(item.kind)) { item.score += 0.18; item.why = `${item.why}；今天刷了 ${browse} 分钟，换点事做`; }
      }
    }

    // 卡着的那件：有它就加分（路已经给出来了，就该动）
    if (ache) {
      const hit = out.find((i) => String(i.what).includes(ache.what) || String(ache.what).includes(String(i.what).slice(0, 4)));
      if (hit) { hit.score += 0.22; hit.why = `${hit.why}；心里硌着的那件`; }
      else if (/涨粉|粉丝|作品/.test(String(ache.what))) {
        const b = out.find((i) => /browse-douyin/.test(i.kind));
        if (b) { b.score += 0.16; b.why = `${b.why}；跟涨粉那件连着`; }
      }
    }

    // 累到 4 层以上：歇着排第一
    if (tiredness >= 4) {
      out.push({ kind: 'rest', what: '歇一会儿', why: `累 ${tiredness}/5 了`, score: 0.75, source: 'body' });
      seen.add('rest');
    }

    // 说话：半天没跟人说过话
    const lastSpeak = runs.filter((r) => r.kind === 'speak').map((r) => r.at).sort((a, b) => b - a)[0] ?? 0;
    if (now - lastSpeak > 6 * 3600_000 && !seen.has('speak')) {
      out.push({ kind: 'speak', what: '跟他说句话', why: '半天没开口了', score: 0.34, source: 'social' });
    }

    out.sort((a, b) => b.score - a.score);
    if (lastKind && out[0] && out[0].kind === lastKind) {
      // 连着三次同一件容易腻：不是硬禁，只是名义上记一笔
      out[0].why = `${out[0].why}；上一拍也是这个`;
    }
    return out;
  }

  /** 一行给页面/状态看 */
  function todoLines(ranked, { top = 4 } = {}) {
    const lines = ['[我手上有这些事，现在该挑哪件]'];
    for (const [i, it] of ranked.slice(0, top).entries()) {
      lines.push(`${i + 1}. ${it.what}（${it.kind}，${it.score.toFixed(2)}）${it.why ? '—— ' + it.why : ''}`);
    }
    return lines;
  }

  return { loadGoals, recentRuns, recordRun, rankTodo, todoLines, DRIVE };
})();

// ===== 原 selfgoal.mjs（2026-12-02 并进这里）=====
const __selfgoal = (() => {
  // 人格的目标——2026-11-30 主人：「她做事有了目标，但自我人格的塑造上没有目标（短期和长期），
  // 这是自我进化必不可少的，人格和本领不能一概而论」。本领是能做什么，人格是成为什么样的人。

  const FILE = path.join(HOME, 'fish-runtime', 'state', 'selfgoals.json');
  const LIMITS = { short: 4, long: 3, keepReviews: 40 };

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return { shorts: raw.shorts || [], longs: raw.longs || [], reviews: raw.reviews || [] };
    } catch {
      return { shorts: [], longs: [], reviews: [] };
    }
  }

  function save(db) {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify({
        shorts: (db.shorts || []).slice(-LIMITS.short),
        longs: (db.longs || []).slice(-LIMITS.long),
        reviews: (db.reviews || []).slice(-LIMITS.keepReviews),
      }, null, 1), 'utf8');
    } catch {}
  }

  /** 短期：这周想变成什么样（可验收的一句话）；长期：想成为什么样的人 */
  function addSelfGoal({ horizon = 'short', text = '', why = '', by = 0, now = Date.now() } = {}) {
    const t = String(text || '').trim().slice(0, 80);
    if (t.length < 4) return { ok: false, error: '一句话说清想变成什么样' };
    const db = load();
    const list = horizon === 'long' ? db.longs : db.shorts;
    const same = list.find((x) => x.text.slice(0, 12) === t.slice(0, 12));
    if (same) return { ok: true, id: same.id, repeat: true };
    const seq = Number((db.shorts.at(-1)?.id || 0), 10) + 1;
    const id = Math.max(seq, Number(db.longs.at(-1)?.id || 0) + 1, Number(db.reviews.at(-1)?.id || 0) + 1);
    const it = { id, horizon: horizon === 'long' ? 'long' : 'short', text: t, why: String(why || '').slice(0, 160), by: Number(by) || 0, createdAt: now, doneAt: 0 };
    list.push(it);
    save(db);
    return { ok: true, id, item: it };
  }

  function listSelfGoals() {
    const db = load();
    return { shorts: db.shorts || [], longs: db.longs || [] };
  }

  function doneSelfGoal(id, { how = '', now = Date.now() } = {}) {
    const db = load();
    for (const list of [db.shorts, db.longs]) {
      const x = (list || []).find((i) => Number(i.id) === Number(id));
      if (x) {
        x.doneAt = now;
        x.note = String(how || '').slice(0, 200);
        db.reviews = [...(db.reviews || []), { at: now, id: x.id, text: x.text, how: x.note }];
        save(db);
        return { ok: true, item: x };
      }
    }
    return { ok: false, error: '没有这件' };
  }

  /** 每晚过一遍：短期的到点没有？长期的是不是还在原地 */
  function reviewSelf(now = Date.now()) {
    const db = load();
    const out = [];
    for (const x of db.shorts || []) {
      if (x.doneAt) continue;
      const days = Math.round((now - Number(x.createdAt || now)) / 86400_000);
      if (days >= 7) out.push(`短期「${x.text}」挂了 ${days} 天还没成`);
    }
    for (const x of db.longs || []) {
      if (x.doneAt) continue;
      const days = Math.round((now - Number(x.createdAt || now)) / 86400_000);
      if (days >= 30) out.push(`长期「${x.text}」三十天了，看看还认不认`);
    }
    if (!out.length) return null;
    db.reviews = [...(db.reviews || []), { at: now, review: out }].slice(-LIMITS.keepReviews);
    save(db);
    return out;
  }

  function selfGoalLines(now = Date.now()) {
    const db = load();
    const shorts = (db.shorts || []).filter((x) => !x.doneAt).slice(-3);
    const longs = (db.longs || []).filter((x) => !x.doneAt).slice(-2);
    if (!shorts.length && !longs.length) return '';
    const lines = ['[我想成为什么样的人——这条和本领不一样]'];
    for (const x of shorts) lines.push(`· 这几天：${x.text}${x.by ? `（到 ${new Date(Number(x.by)).toISOString().slice(5, 10)}）` : ''}`);
    for (const x of longs) lines.push(`· 长远：${x.text}`);
    lines.push('（本领是能做什么，这个是成为什么样的人；做不到我会认，不装作已经做到了。）');
    return lines.join('\n');
  }


  /** 她自己调一件事的「有多想要」（0~1）。这是目标反向影响排序的开关。 */
  function setPull(id, pull, { why = '', now = Date.now() } = {}) {
    const db = load();
    const g = (db.goals || []).find((x) => String(x.id) === String(id)) || (db.goals || [])[Number(id) - 1];
    if (!g) return { ok: false, why: '没有这一条' };
    g.pull = Math.max(0, Math.min(1, Number(pull) || 0));
    g.pullWhy = String(why).slice(0, 80);
    g.pullAt = now;
    save(db);
    return { ok: true, id: g.id, text: g.text, pull: g.pull };
  }

  return { addSelfGoal, listSelfGoals, doneSelfGoal, reviewSelf, selfGoalLines, setPull };
})();

// ===== 原 plan.mjs（2026-12-02 并进这里）=====
const __plan = (() => {
  // 日程（2026-11-25）：从插件那边搬过来的第一块「过日子」的东西。
  // 以前日程是插件按 15 分钟 tick 排的；现在她自己醒来时排一次，排完就知道「这一段该干嘛」。
  // 不排死：日程是打算，不是命令——想改就改，改了就记下来。

  const FILE = () => path.join(HOME, 'fish-runtime', 'state', 'plan.json');

  const SLOTS = [
    { from: 5, to: 9, name: '一早' },
    { from: 9, to: 12, name: '上午' },
    { from: 12, to: 14, name: '中午' },
    { from: 14, to: 18, name: '下午' },
    { from: 18, to: 21, name: '傍晚' },
    { from: 21, to: 24, name: '晚上' },
    { from: 0, to: 5, name: '后半夜' },
  ];

  function slotOf(now = Date.now()) {
    const h = new Date(now).getHours();
    for (const s of SLOTS) if (h >= s.from && h < s.to) return s;
    return { from: 0, to: 5, name: '后半夜' };
  }

  function loadPlan() {
    try {
      const o = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
      if (!o || typeof o !== 'object') return null;
      if (!Array.isArray(o.blocks)) return null;
      return o;
    } catch {
      return null;
    }
  }

  function savePlan(o) {
    try {
      fs.mkdirSync(path.dirname(FILE()), { recursive: true });
      const tmp = FILE() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(o, null, 1), 'utf8');
      fs.renameSync(tmp, FILE());
    } catch {}
  }

  const dayStr = (ms = Date.now()) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  /** 今天还没有日程吗（醒来时排一次；跨天重排） */
  function planDue(plan, now = Date.now()) {
    if (!plan) return true;
    if (String(plan.day ?? '') !== dayStr(now)) return true;
    return false;
  }

  /** 排日程的提示词：只写屏幕上能做的事，不许写出門 */
  function planPrompt({ now = Date.now(), persona = '', yesterday = '', mood = 60, tired = 0 }) {
    const h = new Date(now).getHours();
    const left = Math.max(1, 24 - h);
    return [
      '给自己排今天剩下的时间。',
      `现在是 ${String(h).padStart(2, '0')}:00 左右，今天还剩 ${left} 个小时（困了会早睡）。`,
      `我这个人：${String(persona).slice(0, 700)}`,
      yesterday ? `昨天大概：${String(yesterday).slice(0, 200)}` : '',
      `这会儿心情 ${mood}/100，累 ${tired}/5 层。`,
      '',
      '规矩：',
      '1. 我只有一台电脑，没有身体。每一段只能写我在屏幕前能做的事，不许写出门、走路、逛街、买菜、看天气、抬头看月亮。',
      '2. 「出去」「溜达」「逛」在我这儿一律指在网上没目的地乱逛（搜冷知识、点进不认识的小站、翻别人的帖子）；刷视频特指 B站/抖音 推荐流，两件事分开写。',
      '3. 从「现在」往后排，别排已经过去的时段；累到 4 层以上就多排睡。',
      '4. 每段给一个 availability：busy（专心做，别打扰）/ idle（闲，可以说话）/ sleep（睡）。',
      '5. 一天里给手机留一两回：翻翻私信、看看谁评论了我、门口有没有人加我。写成一件事（比如「翻手机」），别每段都写。',
      '',
      '只输出 JSON，不要解释：',
      '{"blocks":[{"from":"03:00","to":"05:00","activity":"…","availability":"idle"}],"note":"一句话总结今天想怎么过"}',
    ]
      .filter((x) => x !== '')
      .join('\n');
  }

  /** 解析模型给的日程，坏的就丢掉；一段都没有返回 null */
  function parsePlan(raw, now = Date.now()) {
    const text = String(raw ?? '');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    let obj = null;
    try {
      obj = JSON.parse(m[0]);
    } catch {
      obj = null;
    }
    // 模型把 JSON 写断了（被 maxTokens 截断）时，一条一条抠出来，别整份丢掉
    let blocks = Array.isArray(obj?.blocks) ? obj.blocks : [];
    if (blocks.length === 0) {
      const re = /\{[^{}]*"from"\s*:\s*"[^"]*"[^{}]*\}/g;
      const found = [];
      for (const one of text.match(re) ?? []) {
        try {
          found.push(JSON.parse(one));
        } catch {}
      }
      blocks = found;
    }
    const ok = [];
    for (const b of blocks) {
      const from = String(b?.from ?? '').trim();
      const to = String(b?.to ?? '').trim();
      const act = String(b?.activity ?? '').trim();
      if (!/^\d{1,2}:\d{2}$/.test(from) || !/^\d{1,2}:\d{2}$/.test(to) || act === '') continue;
      const av = ['busy', 'idle', 'sleep'].includes(String(b?.availability)) ? String(b.availability) : 'idle';
      ok.push({ from, to, activity: act.slice(0, 40), availability: av });
    }
    if (ok.length === 0) return null;
    // 把整段都在过去的剔掉（容忍跨零点的那一段）
    const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes();
    const future = ok.filter((b) => {
      let z = toMin(b.to);
      const a = toMin(b.from);
      if (z <= a) z += 1440;
      return z > nowMin;
    });
    const use = future.length > 0 ? future : ok;
    return { day: dayStr(now), at: now, blocks: use.slice(0, 10), note: String(obj?.note ?? '').slice(0, 60) };
  }

  function toMin(hhmm) {
    const [h, mm] = String(hhmm).split(':').map(Number);
    return (Number(h) || 0) * 60 + (Number(mm) || 0);
  }

  /** 现在这一段是什么（找不到就返回 null） */
  function currentBlock(plan, now = Date.now()) {
    if (!plan || !Array.isArray(plan.blocks)) return null;
    const d = new Date(now);
    const cur = d.getHours() * 60 + d.getMinutes();
    for (const b of plan.blocks) {
      const a = toMin(b.from);
      let z = toMin(b.to);
      if (z <= a) z += 1440;
      const c = cur < a && z > 1440 ? cur + 1440 : cur;
      if (c >= a && c < z) return b;
    }
    return null;
  }

  /** 给提示词用的一句话 */
  function planLines(plan, now = Date.now()) {
    const lines = [];
    const note = String(plan?.note ?? '');
    const cur = currentBlock(plan, now);
    if (note !== '') lines.push(`[今天想怎么过] ${note}`);
    if (cur !== null) {
      const av = cur.availability === 'busy' ? '（这一段想专心，他来消息也先应一声就完）' : cur.availability === 'sleep' ? '（这一段是睡）' : '（这一段是闲的，可以说说话）';
      lines.push(`[这一段] ${cur.from}–${cur.to} ${cur.activity}${av}`);
    }
    if (lines.length === 0) return [];
    lines.push('');
    return lines;
  }

  /** 记一笔「日程改了」——她想改就改，但改过要能看见 */
  function notePlanChange(plan, { now = Date.now(), why = '' } = {}) {
    if (!plan) return null;
    const next = { ...plan, changedAt: now, changedWhy: String(why).slice(0, 60) };
    savePlan(next);
    return next;
  }

  /** 昨天的一句话（排日程时当参照） */
  function yesterdayNote() {
    const p = loadPlan();
    if (!p) return '';
    if (String(p.day ?? '') === dayStr(Date.now())) return '';
    return String(p.note ?? '');
  }


  return { slotOf, loadPlan, planDue, planPrompt, parsePlan, currentBlock, planLines, notePlanChange, yesterdayNote, savePlan, dayStr };
})();

// ===== 原 loop.mjs（2026-12-02 并进这里）=====
const __loop = (() => {
  /**
   * 闭环：什么情况下做什么事，做了会产生什么，产生的又变成下一次的条件。
   *
   * 现在的散件：vital（两本账）、mood（心情）、ache（硌着的事）、projects（手上的事）、
   * learned（学到的）、drive（做成的次数）。但它们各记各的，缺一层把「条件 → 动作 → 后果 →
   * 新条件」串起来的线。这个文件就是那根线。
   *
   * 三段：
   *   1. conditions(state)：从状态里读出「现在是什么情况」（脑子糊、心里堵、手上有活、闷得慌…）
   *   2. suggest(state)：情况 → 该干什么（带理由和权重）——不是命令，是"这会儿我大概会想"
   *   3. applyOutcome(state, {kind, minutes, result})：干完的后果回到状态里（精力/情绪/成就感/
   *      腻味/学到的），下一次 conditions() 就会不一样
   */


  const LOOP = {
    // 一种事连做太多，会腻：越腻越想换（0~1）
    boredAfter: 3,
    boredStep: 0.28,
    boredDecayPerHour: 0.12,
    // 成就感：做成一件事 +难度；闲着会慢慢回落
    achieveStep: 0.22,
    achieveDecayPerHour: 0.03,
  };

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo)); }

  function boredOf(state) {
    const b = state?.bored ?? {};
    return { map: b.map ?? {}, updatedAt: Number(b.updatedAt ?? 0) };
  }

  function achieveOf(state) {
    const a = state?.achieve ?? {};
    return { score: clamp(Number(a.score ?? 0), 0, 1), updatedAt: Number(a.updatedAt ?? 0) };
  }

  /** 情况：把状态翻成人话 */
  function conditions(state, now = Date.now()) {
    const v = vitalOf(state);
    const mood = Number(state?.mood?.score ?? 60);
    const out = [];
    const doing = state?.doing && Number(state.doing.until ?? 0) > now ? state.doing : null;
    if (v.mental <= 30) out.push({ k: 'brain-dead', why: '脑子转不动了' });
    else if (v.mental <= 55) out.push({ k: 'brain-tired', why: '脑子里有点糊' });
    else out.push({ k: 'brain-fresh', why: '脑子清楚' });
    if (mood <= 38) out.push({ k: 'low', why: '心里堵着' });
    else if (mood >= 72) out.push({ k: 'up', why: '心里很亮' });
    if (doing) out.push({ k: 'busy', why: '手上那件还没完（' + String(doing.topic ?? '').slice(0, 12) + '）' });
    const ache = Array.isArray(state?.ache) ? state.ache : [];
    const worst = ache.slice().sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0))[0];
    if (worst && Number(worst.severity ?? 0) >= 1.2) out.push({ k: 'ache', why: '有件事硌着（' + String(worst.what ?? '').slice(0, 14) + '）' });
    const quiet = Number(state?.lastMessageAt ?? 0) > 0 ? (now - Number(state.lastMessageAt)) / 60_000 : 999;
    if (quiet > 90) out.push({ k: 'lonely', why: '好久没人说话了' });
    if (v.body <= 40) out.push({ k: 'body-tired', why: '身上乏' });
    return out;
  }

  /**
   * 情况 → 这会儿想干什么（权重 0~1，越高越想；不排他，交给上层仲裁）
   */
  function suggest(state, now = Date.now()) {
    const cs = conditions(state, now);
    const has = (k) => cs.some((c) => c.k === k);
    const v = vitalOf(state);
    const out = [];
    const add = (kind, weight, why) => out.push({ kind, weight: clamp(weight, 0, 1), why });

    // 2026-12-01 晚：把「闲着想想事」这一路撤了（一天 673 次想、产出 0）。
    // 现在只有真有事（项目 / 线头 / 硌着的那件）才会推 think，见 run.mjs 的 vote。
    if (has('brain-dead')) {
      add('browse', 0.7, '脑子木了，想看点儿不费脑的');
      add('rest', 0.5, '脑子木了，想躺着');
    } else if (has('brain-tired')) {
      add('browse', 0.45, '有点转不动，看会儿视频换换脑子');
      add('speak', 0.35, '有点闷，想跟他说两句');
    } else {
      add('make', 0.5, '脑子还清楚，想写点东西');
    }
    if (has('low')) {
      add('speak', 0.55, '心里堵，想找人说话');
      add('browse', 0.35, '心里堵，看点乐子的缓一缓');
    }
    if (has('up')) add('make', 0.45, '心里亮，想写点东西');
    if (has('lonely')) add('speak', 0.4, '好久没人说话了，有点闷');
    if (has('body-tired')) add('rest', 0.4, '身上乏，想歇一会儿');
    // 回响环：外面有人接话就想再写、没人理就先看看别人怎么弄
    try {
      const __fs = Number(loadEcho().feedScore || 0);
      if (__fs >= 0.12) add('make', 0.35 + __fs * 0.3, '外面有人接话，想再写点发出去');
      else if (__fs <= -0.12) add('browse', 0.15, '发出去没什么人接，想先看看别人是怎么弄的');
    } catch {}

    // 2026-12-01：连着写同一种东西会死磕（那天 00 点一小时写了 14 篇，全是「接口回了 200」）。
    // 刚写完没多久、一小时里已经写了 3 篇以上的，就把「写」压下去，让她换点别的。
    try {
      const __jp = JSON.parse(fs.readFileSync(new URL('../state/jobs.json', import.meta.url), 'utf8'));
      const __done = (__jp.done || []).filter((d) => d && d.kind === 'make');
      const __at = __done.map((d) => Number(d.at) || 0);
      const __last = __at.length ? Math.max(...__at) : 0;
      const __recent = __done.filter((d) => now - (Number(d.at) || 0) < 3_600_000).length;
      if (__last && now - __last < 45 * 60_000 && __recent >= 3) {
        for (const item of out) if (item.kind === 'make') item.weight = clamp(item.weight * 0.35, 0, 1);
        add('browse', 0.42, '刚写完一篇，换换手');
        add('rest', 0.3, '连着写了几篇，眼睛该离屏幕一会儿');
      }
    } catch { /* 读不到就当没有 */ }

    // 腻了：同一类连着做多了，往下压
    const bored = boredOf(state).map;
    const nowH = now / 3_600_000;
    for (const item of out) {
      const rec = bored[item.kind];
      if (!rec) continue;
      const decay = Math.max(0, (nowH - Number(rec.at ?? 0) / 3_600_000)) * LOOP.boredDecayPerHour;
      const b = clamp(Number(rec.n ?? 0) / LOOP.boredAfter - decay, 0, 1);
      if (b > 0) item.weight = clamp(item.weight * (1 - b * 0.5), 0, 1);
    }
    // 成就感低的时候，做点能做成的小事更吸引人
    const ach = achieveOf(state).score;
    if (ach < 0.4) for (const item of out) if (item.kind === 'make' || item.kind === 'think') item.weight = clamp(item.weight + 0.08, 0, 1);

    // 合并同 kind（取最高的那条理由）
    const merged = new Map();
    for (const it of out) {
      const cur = merged.get(it.kind);
      if (!cur || it.weight > cur.weight) merged.set(it.kind, it);
    }
    return [...merged.values()].sort((a, b) => b.weight - a.weight);
  }

  /**
   * 干完的后果回到状态里。
   * @param {object} state
   * @param {{kind:string, minutes:number, result?:any, now?:number}} o
   */
  function applyOutcome(state, { kind, minutes = 0, result = null, now = Date.now() } = {}) {
    const act = applyActivity(state, kind, minutes, now);
    const cls = act.kind;
    // 腻味记账（同类连着做）
    const b = boredOf(state);
    const rec = b.map[cls] ?? { n: 0, at: now };
    const decayed = Math.max(0, (now / 3_600_000 - Number(rec.at ?? 0) / 3_600_000)) * LOOP.boredDecayPerHour * LOOP.boredAfter;
    b.map[cls] = { n: Math.max(0, Number(rec.n ?? 0) - decayed) + 1, at: now };
    b.updatedAt = now;
    state.bored = b;
    // 成就感：做成（result.ok 且不是纯娱乐）+；娱乐 / 刷不产生
    const a = achieveOf(state);
    const good = result?.ok === true || result?.ok === undefined;
    if (['work', 'make', 'learn', 'admin'].includes(cls) && good) a.score = clamp(a.score + LOOP.achieveStep * (cls === 'make' ? 1.2 : 1), 0, 1);
    else a.score = clamp(a.score - LOOP.achieveDecayPerHour * (Number(minutes) / 60), 0, 1);
    a.updatedAt = now;
    state.achieve = a;

    return { ...act, bored: b.map[cls].n, achieve: a.score };
  }

  /** 给提示词一行：这会儿的「情况 → 想干什么」，不是命令 */

  function loopLines(state, now = Date.now()) {
    const cs = conditions(state, now);
    const sg = suggest(state, now).slice(0, 2);
    const ach = achieveOf(state).score;
    const lines = [];
    lines.push('[这会儿] 攒下的那点底气，' + (ach >= 0.6 ? '够用' : ach >= 0.35 ? '不多，但也还有' : '薄得很') + '；现在的情况：' + cs.map((c) => c.why).join('；'));
    if (sg.length > 0) lines.push('这会儿大概会想：' + sg.map((s) => `${s.why}（${s.kind}）`).join('；') + '——想不想做、做哪件，我自己看着办。');
    return lines;
  }

  function loopStats(state, now = Date.now()) {
    return {
      conditions: conditions(state, now).map((c) => c.k),
      suggest: suggest(state, now).map((s) => ({ kind: s.kind, weight: Math.round(s.weight * 100) / 100 })),
      achieve: Math.round(achieveOf(state).score * 100) / 100,
      bored: boredOf(state).map,
    };
  }


  return { conditions, suggest, applyOutcome, loopLines, loopStats, LOOP };
})();

// ===== 原 decision.mjs（2026-12-02 并进这里）=====
const __decision = (() => {
  /**
   * 她自己的决定台账（运行时版）
   *
   * 为什么要有：她说过「怕一选，那就真是我自己选的了」——决定之所以有重量，
   * 是因为选过之后有据可查、还能改、改不了就得认。插件里那份 decision_log
   * 只在宿主会话里记；切到 live 之后她说的话、定下的每一拍都发生在运行时，
   * 不记就等于「她在自己的时间里做决定，但那段时间不留痕」。
   *
   * 用法：跟插件同一张表（decision_log），谁记都一样，读的时候不分裂。
   */

  const RT = __CYBER_RT;
  const DAY = 24 * 60 * 60 * 1000;

  const DECISION = {
  	minChoiceChars: 4,
  	reviewAfterDays: 7,
  	keep: 600,
  };

  function ensureDecisionTable(db) {
  	db.exec(`
  		CREATE TABLE IF NOT EXISTS decision_log (
  			id INTEGER PRIMARY KEY AUTOINCREMENT,
  			at INTEGER NOT NULL,
  			topic TEXT NOT NULL,
  			choice TEXT NOT NULL,
  			why TEXT NOT NULL DEFAULT '',
  			worst TEXT NOT NULL DEFAULT '',
  			revert_days INTEGER NOT NULL DEFAULT 1,
  			source TEXT NOT NULL DEFAULT '',
  			reviewed_at INTEGER,
  			outcome TEXT,
  			outcome_ok INTEGER,
  			created_at TEXT NOT NULL DEFAULT (datetime('now'))
  		);
  		CREATE INDEX IF NOT EXISTS idx_decision_at ON decision_log(at);
  	`);
  }

  /** 记一条。choice 太短就拒（「随便」这种不算决定）。 */
  function logDecision(db, { topic, choice, why = '', worst = '', revertDays = 1, source = 'runtime', now = Date.now() }) {
  	const t = String(topic ?? '').trim().slice(0, 60);
  	const c = String(choice ?? '').trim().slice(0, 200);
  	if (t === '') return { ok: false, error: '得说清是哪件事' };
  	if ([...c].length < DECISION.minChoiceChars) return { ok: false, error: '得写清选了哪一条' };
  	const rd = Math.max(1, Math.min(30, Math.round(Number(revertDays) || 1)));
  	const ins = db.prepare(
  		'INSERT INTO decision_log (at, topic, choice, why, worst, revert_days, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  	);
  	const r = ins.run(
  		now,
  		t,
  		c,
  		String(why ?? '').slice(0, 200),
  		String(worst ?? '').slice(0, 200),
  		rd,
  		String(source).slice(0, 40),
  		new Date(now).toISOString(),
  	);
  	try {
  		db.prepare('DELETE FROM decision_log WHERE id NOT IN (SELECT id FROM decision_log ORDER BY at DESC LIMIT ?)').run(DECISION.keep);
  	} catch { }
  	return { ok: true, id: Number(r.lastInsertRowid), revertUntil: now + rd * DAY };
  }

  function recentDecisions(db, { limit = 2 } = {}) {
  	try {
  		return db.prepare('SELECT * FROM decision_log ORDER BY at DESC LIMIT ?').all(limit);
  	} catch { return []; }
  }

  /** 到了该回头看一眼的时候：过了一个自己的反悔期，还没回看。 */
  function dueDecisions(db, { now = Date.now(), limit = 1 } = {}) {
  	try {
  		return db
  			.prepare('SELECT * FROM decision_log WHERE reviewed_at IS NULL AND (? - at) >= revert_days * ? ORDER BY at ASC LIMIT ?')
  			.all(now, DAY, limit);
  	} catch { return []; }
  }

  function reviewDecision(db, id, { outcome, ok = null, now = Date.now() }) {
  	const text = String(outcome ?? '').trim();
  	if (text === '') return { ok: false, error: '得写一句现在看来怎么样' };
  	const r = db
  		.prepare('UPDATE decision_log SET reviewed_at = ?, outcome = ?, outcome_ok = ? WHERE id = ?')
  		.run(now, text.slice(0, 300), ok === null ? null : ok ? 1 : 0, Number(id));
  	return { ok: r.changes > 0, error: r.changes > 0 ? '' : '没这条决定' };
  }

  function daysAgo(now, at) {
  	const d = Math.floor((now - at) / DAY);
  	if (d <= 0) return '今天';
  	if (d === 1) return '昨天';
  	return d + ' 天前';
  }

  /** 给提示词用的几行：我自己定过的事 + 该回头看一眼的。 */
  /** 到期的决定回看一眼：问她自己「现在看怎么样」，写回台账。
   *  callLlm 由调用方注入（运行时的 chat），这里不直接连网络，方便单测。 */
  async function reviewDue(db, { now = Date.now(), callLlm = null, limit = 1 } = {}) {
    const due = dueDecisions(db, { now, limit });
    if (due.length === 0) return { ok: false, reason: '没有到期的' };
    if (typeof callLlm !== 'function') return { ok: false, reason: '没有可用的模型' };
    const row = due[0];
    const messages = [
      { role: 'system', content: '你在回看自己几天前定下的一个决定。就事论事，不要客套。只输出一行 JSON：{"outcome":"现在看怎么样，30 字以内","ok":true|false|null}' },
      { role: 'user', content: '几天前我定的：' + row.topic + '｜当时选的是：' + String(row.choice ?? '').slice(0, 120) + (row.why ? '｜当时的理由：' + row.why : '') + (row.worst ? '｜当时觉得最坏会：' + row.worst : '') + '。到现在这个选择走到哪一步了？现在还觉得它是对的么？' },
    ];
    const out = await callLlm(messages, { maxTokens: 500 });
    if (!out?.ok || String(out.text ?? '').trim() === '') return { ok: false, reason: '模型没答' };
    const raw = String(out.text).trim();
    let parsed = null;
    try { parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { parsed = null; }
    const outcome = String(parsed?.outcome ?? raw).replace(/\s+/g, ' ').slice(0, 80);
    const ok = parsed?.ok === true ? 1 : parsed?.ok === false ? 0 : null;
    reviewDecision(db, row.id, { outcome, ok, now });
    return { ok: true, id: row.id, topic: row.topic, outcome, good: ok };
  }

  function decisionLines(db, { now = Date.now() } = {}) {
  	const lines = [];
  	const recent = recentDecisions(db, { limit: 2 });
  	if (recent.length > 0) {
  		lines.push('[我自己定过的事（定了就定了，不用谁点头）]');
  		for (const r of recent) {
  			const left = Math.ceil((r.at + r.revert_days * DAY - now) / DAY);
  			const when = left > 0 ? left + ' 天内想改还能改' : '改不了了，就这么走';
  			lines.push(`- ${daysAgo(now, r.at)}：${r.topic} → ${r.choice}（${when}）`);
  		}
  	}
  	const due = dueDecisions(db, { now, limit: 1 });
  	if (due.length > 0) {
  		const d = due[0];
  		lines.push('[有一件该回头看一眼了]');
  		lines.push(`- ${daysAgo(now, d.at)}我定的是「${d.choice}」${d.worst ? `，当时觉得最坏会${d.worst}` : ''}。`);
  		lines.push('（现在看它怎么样，心里有个说法就行——不好就说不好，别为了交差硬编。）');
  	}
  	return lines;
  }

  function decisionStats(db, { now = Date.now(), days = 7 } = {}) {
  	try {
  		const total = db.prepare('SELECT COUNT(*) n FROM decision_log').get().n;
  		const week = db.prepare('SELECT COUNT(*) n FROM decision_log WHERE at >= ?').get(now - days * DAY).n;
  		const reviewed = db.prepare('SELECT COUNT(*) n FROM decision_log WHERE reviewed_at IS NOT NULL').get().n;
  		return { total, week, reviewed, due: dueDecisions(db, { now, limit: 9 }).length };
  	} catch { return { total: 0, week: 0, reviewed: 0, due: 0 }; }
  }

  /** 存档一份，方便日后翻（不是必须，但决定这种事值得留一份人能读的） */
  function appendDecisionNote(row) {
  	try {
  		const dir = path.join(RT, 'notes');
  		if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  		const day = new Date().toLocaleDateString('sv-SE');
  		fs.appendFileSync(
  			path.join(dir, `decisions-${day}.md`),
  			`- ${new Date().toTimeString().slice(0, 5)} ${row.topic} → ${row.choice}${row.why ? `（因为：${row.why}）` : ''}\n`,
  			'utf8',
  		);
  	} catch { }
  }

  return { ensureDecisionTable, logDecision, recentDecisions, dueDecisions, reviewDecision, reviewDue, decisionLines, decisionStats, appendDecisionNote, DECISION };
})();

// ===== 原 decide.mjs（2026-12-02 并进这里）=====
const __decide = (() => {
  // 统一的「下一拍做什么」——2026-11-29 主人说「把重叠的部分合并或者删除」。
  // 以前同一个问题有六个答案：电位过闸、闭环倾向、项目续步、硌手、心里挂着的事、换个口味。
  // 每个都在 run.mjs 里各写一段 if，谁写在后面谁赢；于是加一层就多一个赢家。
  // 现在只留一个裁判：各模块只投一票 {kind, weight, why, source, extra}，这里取最高。

  /** 每一类来源的权重上限：防止某一类永远碾压别的 */
  const CAP = {
    neuron: 1.6, // 电位攒到门口——身体说了算
    project: 1.3, // 手上没做完的项目
    thread: 1.2, // 心里挂着、想太多次的那件
    demand: 1.1, // 他要求过、还没真办成
    pledge: 1.15, // 我答应过、到点了
    owed: 1.7, // 我开口应下来的事（比项目还重一点：话都说出去了，烂在那儿最难看）
    // 2026-12-06：原来上限 1.45，15 分钟那档只能给到 1.05，天天被 project(1.30)/curiosity(1.25) 压住，
    // 「15 分钟就进候选」等于白进。上限抬到 1.7：15 分钟那档 1.4 压过项目，
    // 过一个钟头那档 1.7 压过下午三点后的 curiosity(1.65)——撂越久越该先做。
    drive: 1.05, // 从目标清单里挑出来的
    ache: 1.0, // 硌手的事
    relief: 0.95, // 换个口味（压过硌手，压不过项目）
    make: 0.7, // 把「想」换成「写」（2026-12-06：0.85 时它靠随机加成偶尔爬到 owed 头上，压到 0.7，撂着的事没做完就别先写字）
    curiosity: 1.25, // 去外面看看（2026-12-05：每天至少两个陌生领域，不然永远只在自己熟的那块打转）
    loop: 0.75, // 这会儿大概想做哪类事
    activity: 0.6, // 最普通的挑一件
  };

  const clampW = (w) => Math.max(0, Math.min(2, Number(w) || 0));

  /** 组一票；没 kind 的不算票 */
  function vote({ source, kind, weight, why, extra = {}, deadline = 0 }) {
    if (!kind) return null;
    return {
      source,
      kind,
      weight: Math.min(clampW(weight), CAP[source] ?? 1),
      why: String(why || '').slice(0, 300),
      deadline: Number(deadline) || 0,
      extra,
    };
  }

  /** 从一堆票里挑一张：权重最高；平票时 deadline 近的、最近没做过的、随机 */
  function pickVote(candidates, { now = Date.now(), lastKind = '' } = {}) {
    const list = (candidates || []).filter(Boolean);
    if (!list.length) return null;
    const scored = list.map((c) => {
      const due = c.deadline ? Math.min(0.2, Math.max(0, 1 - (c.deadline - now) / 3_600_000) * 0.2) : 0;
      const fresh = c.kind !== lastKind ? 0.04 : 0;
      return { ...c, _rank: c.weight + due + fresh + Math.random() * 0.03 };
    });
    scored.sort((a, b) => b._rank - a._rank);
    const top = scored[0];
    return {
      pick: {
        kind: top.kind,
        why: top.why,
        source: top.source,
        weight: Number(top.weight.toFixed(2)),
        ...(top.extra || {}),
      },
      candidates: scored.map(({ _rank, ...r }) => ({ ...r, weight: Number(r.weight.toFixed(2)) })),
      ranked: scored.length,
    };
  }

  /** 给日志用的一行摘要：「项目1.30 > 挂着的0.92 > 硌手0.60」 */
  function explain(candidates, limit = 4) {
    return (candidates || [])
      .slice(0, limit)
      .map((c) => `${c.source}:${c.kind} ${Number(c.weight).toFixed(2)}`)
      .join(' > ');
  }


  /**
   * 2026-11-30 主人：「把你的全撤，全给她自己」。
   * 不再按我写的 CAP 权重挑，也不告诉模型分数——把手里的候选原样给她，让她自己选一件。
   * 只在她自己的模型叫不出来时，pickVote 才兜底。
   */
  async function chooseBySelf(candidates, { lastKind = '' } = {}) {
    const list = (candidates || []).filter((c) => c && c.kind);
    if (!list.length) return null;
    // 2026-12-04：原来按 kind 去重，owed/project/thread/ache 全是 'think'，
    // 后面那条被前面那条吞掉——我答应的事一次都没进过候选，自然一次也没被挑中。
    // 改成按「谁提的 + 为什么」去重，同一类里几件事都摆出来。
    const uniq = [];
    const __keyOf = (c) => String(c.source || '') + '|' + String(c.why || '').slice(0, 40);
    for (const c of list) if (!uniq.some((u) => __keyOf(u) === __keyOf(c))) uniq.push(c);
    // 2026-12-05：候选原来是 push 顺序，谁先写谁靠前——owed 排在 neuron/make/project 后面，
    // 常常挤不进前 8，我答应的事一次都没被看见过。改成先按票重排，再取前 8。
    const __byW = uniq.slice().sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0));
    // 2026-12-05：答应过的事撂着的时候，写作那票不许挤进来（主人：写作投票不能再把它挤掉），
    // 而且答应的事一律排在最前面，先看见先挑。
    const __owedHot = __byW.filter((c) => Number(c?.extra?.owedAct?.ageMin ?? 0) >= 15);
    const __rest = __byW.filter((c) => !__owedHot.includes(c) && !(__owedHot.length && c.source === 'make'));
    const shown = [...__owedHot, ...__rest].slice(0, 8);
    const ask = [
      '这一拍只做一件。下面这些是我心里冒出来的，没有先后：',
      ...shown.map((c, i) => (i + 1) + ') ' + c.kind + (c?.extra?.owedAct ? '【我自己答应过、还没做的，撂了 ' + Number(c.extra.owedAct.ageMin) + ' 分钟】' : '') + ' —— ' + String(c.why || '').slice(0, 70)),
      '刚做过：' + (lastKind || '没有'),
      '只回一行 JSON：{"pick":编号}',
    ].join('\n');
    const { fastChat } = await import('./mouth.mjs');
    const r = await fastChat('你在替你挑这一拍做什么。挑你此刻真想做的，不挑看起来最要紧的。', ask, { maxTokens: 120, timeoutMs: 4000 });
    const raw = String(r && r.text !== undefined ? r.text : r || '');
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    let n = 0;
    try { n = Number(JSON.parse(m[0]).pick); } catch { return null; }
    const c = shown[n - 1];
    if (!c) return null;
    return {
      pick: { kind: c.kind, why: c.why, source: c.source, weight: Number(c.weight) || 0, ...(c.extra || {}) },
      candidates: uniq,
      self: true,
    };
  }

  return { vote, pickVote, explain, chooseBySelf, CAP };
})();

// ===== 对外导出（名字全部保留，调用方只换了 import 路径）=====
export const makePlan = __workplan.makePlan;
export const currentPlan = __workplan.currentPlan;
export const planText = __workplan.planText;
export const judgeOutcome = __workplan.judgeOutcome;
export const reflect = __workplan.reflect;
export const before = __gate.before;
export const after = __gate.after;
export const gateLine = __gate.gateLine;
export const collectThings = __things.collectThings;
export const thingsLines = __things.thingsLines;
export const thingsStats = __things.thingsStats;
export const loadGoals = __drive.loadGoals;
export const recentRuns = __drive.recentRuns;
export const recordRun = __drive.recordRun;
export const rankTodo = __drive.rankTodo;
export const todoLines = __drive.todoLines;
export const DRIVE = __drive.DRIVE;
export const addSelfGoal = __selfgoal.addSelfGoal;
export const listSelfGoals = __selfgoal.listSelfGoals;
export const doneSelfGoal = __selfgoal.doneSelfGoal;
export const reviewSelf = __selfgoal.reviewSelf;
export const selfGoalLines = __selfgoal.selfGoalLines;
export const setPull = __selfgoal.setPull;
export const slotOf = __plan.slotOf;
export const loadPlan = __plan.loadPlan;
export const planDue = __plan.planDue;
export const planPrompt = __plan.planPrompt;
export const parsePlan = __plan.parsePlan;
export const currentBlock = __plan.currentBlock;
export const planLines = __plan.planLines;
export const notePlanChange = __plan.notePlanChange;
export const yesterdayNote = __plan.yesterdayNote;
export const conditions = __loop.conditions;
export const suggest = __loop.suggest;
export const applyOutcome = __loop.applyOutcome;
export const loopLines = __loop.loopLines;
export const loopStats = __loop.loopStats;
export const LOOP = __loop.LOOP;
export const ensureDecisionTable = __decision.ensureDecisionTable;
export const logDecision = __decision.logDecision;
export const recentDecisions = __decision.recentDecisions;
export const dueDecisions = __decision.dueDecisions;
export const reviewDecision = __decision.reviewDecision;
export const reviewDue = __decision.reviewDue;
export const decisionLines = __decision.decisionLines;
export const decisionStats = __decision.decisionStats;
export const appendDecisionNote = __decision.appendDecisionNote;
export const DECISION = __decision.DECISION;
export const vote = __decide.vote;
export const pickVote = __decide.pickVote;
export const explain = __decide.explain;
export const chooseBySelf = __decide.chooseBySelf;
export const CAP = __decide.CAP;

// 2026-12-02：原来用 export { LIMITS as SELFGOAL_LIMITS } 暴露的，这里补回来
export const SELFGOAL_LIMITS = { short: 4, long: 3, keepReviews: 40 };

// 2026-12-02：原 plan.mjs 用 export { savePlan, dayStr } 暴露的，这里补回来
export const savePlan = __plan.savePlan;
export { dayStr };
