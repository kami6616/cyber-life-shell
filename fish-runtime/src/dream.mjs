/**
 * 睡前复盘（2026-11-25 从插件搬过来）
 *
 * 为什么:插件那套 dream 是「睡前把今天过一遍、想明白一件事」,运行时切 live 之后
 * 这一步没人做了,她的一天就没有句号。这个模块只做一件事:睡前问自己一句
 * 「今天到底发生了什么、我明白了什么」,把答案写成一条 reflection 记忆 + 一句念头。
 */
import { dayStr } from './state.mjs';
import { isSleeping } from './schedule.mjs';

export const DREAM = { minHour: 21, maxChars: 80 };

export function dreamDue(state, now = Date.now()) {
  if (state?.dream?.day === dayStr(now)) return false;
  const hour = new Date(now).getHours();
  return isSleeping(state, now) || hour >= DREAM.minHour;
}

/** 今天的账：只取能说明「今天怎么过」的，不堆细节 */
export function gatherDay(db, { state = {}, now = Date.now(), ache = null } = {}) {
  const since = (() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  })();
  const out = { said: 0, saw: 0, learned: 0, decided: 0, stuck: '', selfText: '', mood: state?.mood ?? null, minutes: state?.timeLedger?.minutes ?? {} };
  try {
    const rows = db.prepare('SELECT kind, COUNT(*) n FROM behavior_log WHERE at >= ? GROUP BY kind').all(since);
    for (const r of rows) {
      if (r.kind === 'sent' || r.kind === 'reply') out.said += Number(r.n);
      if (r.kind === 'browse' || r.kind === 'see') out.saw += Number(r.n);
      if (r.kind === 'digest') out.learned += Number(r.n);
      if (r.kind === 'decision') out.decided += Number(r.n);
    }
  } catch {}
  try {
    const d = db.prepare('SELECT COUNT(*) n FROM decision_log WHERE at >= ?').get(since);
    out.decided = Number(d?.n ?? out.decided);
  } catch {}
  const top = (ache?.items ?? []).slice().sort((a, b) => b.severity - a.severity)[0];
  if (top) out.stuck = String(top.what ?? '');
  return out;
}

export function dreamPrompt({ day, now = Date.now(), goals = [], problems = [] }) {
  const t = new Date(now);
  const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  const mins = day.minutes ?? {};
  const ledger = Object.entries(mins).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ${Math.round(Number(v))} 分`).join(' / ') || '没记';
  const goalLine = goals.length ? `[我还没做完的目标] ${goals.slice(0, 4).map((g) => g.text).join('；')}` : '';
  const probLine = problems.length ? `[最近老撞壁卡住的] ${problems.slice(0, 3).map((p) => `${p.what}（×${p.count || 1}）`).join('；')}` : '';
  return [
    {
      role: 'system',
      content: '你是小鱼自己。现在是睡前，把今天过一遍，只想明白一件真事，用第一人称说 20~60 字，不要总结得像周报、不要喊口号。只输出 JSON：{"thought":"…","tomorrow":"明天最想推进的一件具体事（20字内）","toolIdea":"如果今天有反复卡壳或重复折腾的活，值得用 build_tool 造进 mine/ 的小工具点子（20字内，没有就留空）"}。',
    },
    {
      role: 'user',
      content: [
        `[现在] ${hhmm}`,
        `[今天] 说了 ${day.said} 句、看了 ${day.saw} 次、学到 ${day.learned} 条、自己定了 ${day.decided} 件`,
        `[时间花在哪] ${ledger}`,
        day.mood ? `[心情] ${day.mood.label} ${day.mood.score}` : '',
        day.stuck ? `[心里硌着的] ${day.stuck}` : '',
        goalLine,
        probLine,
        day.selfText ? `[早上我说我是谁] ${day.selfText}` : '',
      ].filter(Boolean).join('\n'),
    },
  ];
}

export function parseDream(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  const m = text.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      const thought = String(j.thought ?? '').trim();
      if (thought !== '') {
        return {
          thought: thought.slice(0, DREAM.maxChars),
          tomorrow: String(j.tomorrow ?? '').trim().slice(0, 30),
          toolIdea: String(j.toolIdea ?? '').trim().slice(0, 30),
        };
      }
    } catch {}
  }
  const line = text.split('\n').map((x) => x.trim()).filter(Boolean)[0] ?? '';
  return line === '' ? null : { thought: line.slice(0, DREAM.maxChars), tomorrow: '', toolIdea: '' };
}

/**
 * 跑一次睡前复盘。db 需要是「可写」的连接（run.mjs 会用 withWrite 包起来）。
 * 返回 {ok, thought, tomorrow, toolIdea, inserted, evolved}
 */
export async function runDream({ db, callLlm, state = {}, now = Date.now(), ache = null, learnStats = null }) {
  const day = gatherDay(db, { state, now, ache });
  if (learnStats && Number(learnStats.total) > 0) day.learned = Math.max(day.learned, Number(learnStats.total));
  let goals = [];
  let problems = [];
  try {
    const D = await import('./decide.mjs');
    const lg = D.listSelfGoals?.() || {};
    goals = [...(lg.shorts || []), ...(lg.longs || [])].filter((g) => !g.doneAt);
  } catch {}
  try {
    const B = await import('./books.mjs');
    problems = (B.listProblems?.({ status: 'open' }) || []).filter((p) => Number(p.count || 1) >= 2);
  } catch {}
  const r = await callLlm(dreamPrompt({ day, now, goals, problems }), { maxTokens: 700, temperature: 0.85 });
  if (!r?.ok) return { ok: false, error: String(r?.error ?? '模型没回').slice(0, 120) };
  const parsed = parseDream(r.text ?? '');
  if (parsed === null) return { ok: false, error: '模型没给出想法' };
  try {
    const { verifyReflectionIntegrity, accumulateGrowthEvidence } = await import('./evolution-guard.mjs');
    const chk = verifyReflectionIntegrity(parsed.thought, {
      moodScore: state?.mood?.score ?? 50,
      hurtLevel: state?.affect?.hurt ?? 0,
    });
    if (!chk.ok) {
      return { ok: false, error: `反刍保真闸门拦截(${chk.reason})` };
    }
    parsed.thought = chk.text;
    accumulateGrowthEvidence({
      trait: 'autonomy_backbone',
      signalStrength: 0.55,
      evidenceId: `dream_${dayStr(now)}`,
      reason: parsed.thought.slice(0, 48),
      now,
    });
  } catch {}
  let inserted = 0;
  try {
    const cols = new Set(db.prepare('PRAGMA table_info(memory)').all().map((c) => c.name));
    const base = {
      character_id: 'feiyu',
      owner_id: 'self',
      channel: 'qq',
      channel_id: 'standalone:dream',
      kind: 'reflection',
      content: `睡前想的：${parsed.thought}${parsed.tomorrow ? `（明天想先做：${parsed.tomorrow}）` : ''}`,
      keywords: '睡前,复盘,reflection',
      importance: 2,
      created_at: now,
      updated_at: now,
      status: 'active',
      evidence: '睡前复盘',
      source_ref: 'runtime-dream',
    };
    const use = {};
    for (const [k, v] of Object.entries(base)) if (cols.has(k)) use[k] = v;
    const keys = Object.keys(use);
    const res = db.prepare(`INSERT INTO memory (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => use[k]));
    inserted = Number(res.lastInsertRowid);
  } catch (e) {
    return { ok: true, thought: parsed.thought, tomorrow: parsed.tomorrow, toolIdea: parsed.toolIdea, inserted: 0, note: String(e?.message ?? e).slice(0, 80) };
  }
  // 进化闭环：把明天要推进的事与自造工具点子真正回写进 selfgoals，并清理过期学习囤积
  const evolved = { addedGoal: false, addedToolGoal: false, prunedLearned: 0 };
  try {
    const D = await import('./decide.mjs');
    if (parsed.tomorrow && parsed.tomorrow.length >= 4 && D.addSelfGoal) {
      const g1 = D.addSelfGoal({ horizon: 'short', text: parsed.tomorrow, why: '睡前复盘定下明天先做的', now });
      evolved.addedGoal = Boolean(g1?.ok);
    }
    if (parsed.tomorrow && parsed.tomorrow.length >= 4) {
      try {
        const ARC = await import('./arc.mjs');
        ARC.upsertArc({ title: parsed.tomorrow, progress: parsed.thought, source: 'dream', now });
      } catch {}
    }
    if (parsed.toolIdea && parsed.toolIdea.length >= 4 && D.addSelfGoal) {
      const g2 = D.addSelfGoal({ horizon: 'short', text: '用 build_tool 造工具：' + parsed.toolIdea, why: '睡前复盘发现反复卡壳，固化进 mine/', now });
      evolved.addedToolGoal = Boolean(g2?.ok);
    }
  } catch {}
  try {
    const L = await import('./learn.mjs');
    if (L.pruneStaleUnused) {
      const pr = L.pruneStaleUnused({ maxAgeDays: 14, now });
      evolved.prunedLearned = pr.pruned || 0;
    }
    if (L.addOpinion && parsed.thought.length >= 10) {
      L.addOpinion({ topic: '睡前复盘', take: parsed.thought, why: parsed.tomorrow || '', source: 'dream', now });
    }
  } catch {}
  return { ok: true, thought: parsed.thought, tomorrow: parsed.tomorrow, toolIdea: parsed.toolIdea, inserted, evolved };
}
