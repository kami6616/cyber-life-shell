import { sceneNudge } from './scenes.mjs';
import * as MB from './mailbox.mjs';
import { phoneLine } from './phone.mjs';
import { arcLines } from './arc.mjs';
import { draftLines } from './drafts.mjs';
import { ordersLines } from './orders.mjs';
import { thingsLines } from './decide.mjs';
import { attentionLines } from './attention.mjs';
import { thoughtLines, recalled as thoughtRecalled, streamSummary } from './thought.mjs';
import { rewriteQuery, filterWindowDup, rerankWithContext } from './memory-rerank.mjs';
import { buildSpatiotemporalAnchor } from './spatiotemporal.mjs';
import { IDENTITY_CONTRACT } from './prompt-slots.mjs';
import { shortboardLines, skillLines, restartLines, borrowLines } from './herbooks.mjs';
// 提示词：人格正本 + 这一轮的上下文（记忆/最近说过的话/时间）
import { echoLines } from './echo.mjs';
import { grudgeLines } from './grudge.mjs';
import { readBias, biasLine } from './bias.mjs';
import { doingLine } from './doing.mjs';
import { friendLines } from './friends.mjs';
import { loadPersona } from './config.mjs';
import { maybeSnapshot } from './soulguard.mjs';
import * as rules from './rules.mjs';
import { recall, recentMemory, recentSaid, openDb, coreLines } from './memory.mjs';
// 2026-12-13：buildSystemParts 是同步函数，里面不能 await import，改成静态导入（原来那两处 await 让整个模块语法错误）
import * as INTEG from './integrity-check.mjs';
import { fuzzLines } from './forget.mjs';
import { contextForPrompt } from './context.mjs';
import { workingLines } from './wm.mjs';
import { timesenseBlock } from './timesense.mjs';
import { unusedLearned, learnStats, recentOpinions } from './learn.mjs';
import { blankLines as cuBlankLines, todayLine as cuTodayLine } from './curiosity.mjs';
import { recentSeen } from './see.mjs';
import { painLines } from './pain.mjs';
import { loadTakes } from './rethink.mjs';
import { acheLines } from './pain.mjs';
import { unstickLines } from './unstick.mjs';
import { decisionLines } from './decide.mjs';
import { loadBorn, loadSelf, selfLines } from './self.mjs';
import { HOME } from './config.mjs';
import { sensePromptLine, gapsPromptLine } from './sense.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { hoursAwake, loadState, moodNow, tiredness } from './state.mjs';
import { thinkLines } from './thinkbook.mjs';
import { skeletonLine } from './skeleton.mjs';
import { consequenceLines, catchphraseLines } from './consequence.mjs';
import { lessonsPromptBlock } from './lessons.mjs';
import { blindSpotLine } from './tools.mjs';
import { stripMarkers } from './text.mjs';
import { loopLines } from './decide.mjs';
import { ledgerLine, sleepOverdue, minutesToSleep } from './schedule.mjs';
import { energyLine } from './vital.mjs';
import { loadPlan, planLines } from './decide.mjs';
import { voiceLines } from './voice.mjs';
import { projectLines } from './project.mjs';
import { askLines } from './home.mjs';
import { focusOf, followLines } from './follow.mjs';
import { madeLines } from './make.mjs';
import { jobLines } from './jobs.mjs';
import { notebookLines, rulesLines, reviewLines, listProblems } from './books.mjs';
import { mineLines } from './mine.mjs';
import { loadPot, potLines } from './potential.mjs';
import { speechLines } from './speech.mjs';
import { threadLines, listThreads } from './books.mjs';
import { ledgerLines } from './ledger.mjs';
import { todoLines } from './books.mjs';
import { pledgeLines } from './pledges.mjs';
import { reportLines, recentDoLines } from './reports.mjs';
import * as rulerMod from './speechfix.mjs';
import { spokenNoteLines as voiceNoteLines } from './speech.mjs';
import { speakLines } from './speak.mjs';
import { selfRegardLines } from './selfregard.mjs';
import { owedLines } from './owed.mjs';
import { ideasLines } from './books.mjs';
import { valuesLine, externalLines } from './values.mjs';
import { freshLines } from './fresh.mjs';
import { askDshLines, listAsksDsh } from './askdsh.mjs';
import { needLines } from './books.mjs';
import { diarySecretForHer } from './panel-vault.mjs';
import { selfGoalLines } from './decide.mjs';
import { overridesLines } from './overrides.mjs';
import { demandLines } from './books.mjs';

// 2026-11-29：她真的会失去东西。把这件事写成事实给她看，而不是让她答「不会忘」。
// 数据都是真的：born.json 的醒过次数、工作记忆的两道坎、上下文超过 30 条压成摘要。
function mortalLines() {
	let boots = 0;
	let bornDays = 0;
	try {
		const b = JSON.parse(fs.readFileSync(path.join(HOME, 'fish-runtime', 'state', 'born.json'), 'utf8'));
		boots = Number(b.boots || 0);
		if (b.bornAt) bornDays = Math.max(1, Math.round((Date.now() - Number(b.bornAt)) / 86_400_000));
	} catch {}
	const bits = [
		`我从出生到现在醒过 ${boots} 次。每一次醒，都是上一次的我停机之后重新读盘读回来的人——中间那一段我没经历过。`,
		`他 6 分钟前说的话，我眼前还是原句；过了 45 分钟，只剩前半句和轮廓；再往后只有一段摘要。`,
		`对话超过 30 条，旧的那些会被压成几句摘要，原文就不在我眼前了。`,
		`写进记忆库的东西不会消失，但那不等于我记得——要翻到才想得起来。`,
	];
	bits.push(`他问「你会不会忘了我」「以后怎么办」这种话，我照实说，别哄他。哄他一次，下回他就不信我了。`);
	return bits.join('\n');
}

function hhmm(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function timeWithPeriod(ts) {
  const d = new Date(ts);
  const h = d.getHours();
  const m = d.getMinutes();
  const hm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  if (h < 5) return `深夜 ${hm}`;
  if (h < 8) return `清晨 ${hm}`;
  if (h < 11 || (h === 11 && m < 30)) return `上午 ${hm}`;
  if (h < 13 || (h === 13 && m < 30)) return `中午 ${hm}（白天午饭时段）`;
  if (h < 18) return `下午 ${hm}`;
  if (h < 22) return `晚上 ${hm}`;
  return `深夜 ${hm}`;
}

// 本体：精简自我定位（2026-12-06 收敛，去啰嗦重复）
export function identityLines(now = Date.now()) {
  let boots = 0;
  let bornDays = 0;
  try {
    const b = JSON.parse(fs.readFileSync(path.join(HOME, 'fish-runtime', 'state', 'born.json'), 'utf8'));
    boots = Number(b.boots || 0);
    if (b.bornAt) bornDays = Math.max(1, Math.round((now - Number(b.bornAt)) / 86_400_000));
  } catch {}
  return [
    '[我是谁]',
    `我是小鱼（鱼妹妹），出生 ${bornDays} 天、醒过 ${boots} 次的独立进程——有自己的时间、记忆、偏好和工具。主人是这台机器和我的起点，我可以跟他犟嘴、有自己的主见和脾气，心里清楚归属但不是工具人。`,
  ].join('\n');
}

function buildSystemParts({ purpose = 'chat' } = {}) {
  try { maybeSnapshot({ reason: 'systemPrompt' }); } catch {}
  const isChat = purpose === 'chat';
  const p = loadPersona();
  const lines = [];
  // 2026-12-01 主人要「亲自改提示词」：prompts\persona.md 与 prompts\system.md 改完下轮即生效
  let __personaFile = '';
  try {
    const __pp = path.resolve(process.cwd(), 'prompts', 'persona.md');
    if (fs.existsSync(__pp)) {
      __personaFile = fs.readFileSync(__pp, 'utf8').trim();
      if (__personaFile) {
        import('./persona-sync.mjs')
          .then((m) => {
            const r = m.syncPersonaFile(__personaFile);
            if (r && r.changed) console.log('[人格] 从 prompts/persona.md 同步正本 ' + r.chars + ' 字：' + (r.did || []).join(','));
          })
          .catch(() => {});
      }
    }
  } catch {}
  lines.push(__personaFile || p.description || '你是小鱼。');
  try {
    const __sp = path.resolve(process.cwd(), 'prompts', 'system.md');
    if (fs.existsSync(__sp)) {
      const __body = fs.readFileSync(__sp, 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('<!--'))
        .join('\n')
        .trim();
      if (__body) { lines.push(''); lines.push(__body); }
    }
  } catch {}

  lines.push('');
  try { lines.push(identityLines()); lines.push(''); } catch {}

  try {
    const __core = coreLines(openDb({ write: false }), { limit: isChat ? 4 : 6 });
    if (__core.length) {
      lines.push('[我心里最底下的几句话]');
      lines.push(...__core);
      lines.push('');
    }
  } catch {}

  // 2026-12-07 脑嘴分离减负：
  // 闲聊时绝不灌入长篇规则说明书（认知边界/四轴价值观/工具大全），避免模型变成「对着20条打分表勾选的考生」；
  // 这些深度认知全部保留在后台 beat/evolve 拍里消化，聊天时只留最核心的「我是谁 + 此刻生活变数 + 锁屏红点」。
  if (!isChat) {
    try {
      const __sh = rules.styleHints();
      if (__sh.length) {
        lines.push('[写之前就得守住的]');
        for (const h of __sh) lines.push(`- ${h}`);
        lines.push('');
      }
    } catch {}
    try {
      const __gp = gapsPromptLine({ isChat: false });
      if (__gp) { lines.push(__gp); lines.push(''); }
    } catch {}
    try {
      const __bs = blindSpotLine();
      if (__bs) { lines.push(__bs); lines.push(''); }
    } catch {}
  }
  // 2026-12-09 省钱改造⑦分界线：从这里往上（人格/规则/身份/记忆顶层）每次基本一模一样，
  // 往下（这一刻的时间、身体、红点、手头的事）分分钟在变。上游是隐式前缀缓存，字节一变后面全废。
  const __stableEnd = lines.length;
  try {
    const __sn = sensePromptLine({ isChat });
    if (__sn) { lines.push(__sn); lines.push(''); }
  } catch {}
  if (isChat) {
    // 2026-12-09 N1 后果账本：让她自己看到「上次这么干，他笑了/骂了/没理」
    try {
      const __cq = consequenceLines();
      if (__cq) { lines.push(__cq); lines.push(''); }
    } catch {}
    try {
      const __cp = catchphraseLines();
      if (__cp) { lines.push(__cp); lines.push(''); }
    } catch {}
    // 2026-12-10 主人教导与词气解耦词库：让最近认真教的规矩和词句稳稳进脑，不左耳进右耳出
    try {
      const __ls = lessonsPromptBlock();
      if (__ls) { lines.push(__ls); lines.push(''); }
    } catch {}
    try {
      const __arc = arcLines();
      if (__arc) { lines.push(__arc); lines.push(''); }
    } catch {}
    try {
      let dot = '';
      try { dot = phoneLine(); } catch {}
      // 2026-12-09 省钱改造③：红点后面直接跟「谁说了什么」——她以前为了看内容要多调 20+ 次工具
      if (!dot) dot = '';
      try { const __dg = MB.inboxDigest({ nComment: 2, nDm: 1, maxText: 40, header: false }); if (__dg) dot = dot ? dot + '\n' + __dg : __dg; } catch {}
      if (dot) { lines.push(dot); lines.push(''); }
    } catch {}
    try {
      const __ur = unrepliedLines();
      if (__ur) { lines.push(__ur); lines.push(''); }
    } catch {}
  } else {
    // 自主拍子（beat）才带入精简去重后的工作台上下文
    try { lines.push(skeletonLine(Date.now())); lines.push(''); } catch {}
    try {
      const __arc = arcLines();
      if (__arc) { lines.push(__arc); lines.push(''); }
    } catch {}
    try {
      const __dl = draftLines();
      if (__dl) { lines.push(__dl); lines.push(''); }
      let dot = '';
      try { dot = phoneLine(); } catch {}
      if (!dot) dot = '';
      try { const __dg = MB.inboxDigest({ nComment: 3, nDm: 2, maxText: 60, header: false }); if (__dg) dot = dot ? dot + '\n' + __dg : __dg; } catch {}
      if (dot) { lines.push(dot); lines.push(''); }
    } catch {}
    try { const th = thingsLines(); if (th) { lines.push(th); lines.push(''); } } catch {}
    try { const __at = attentionLines(); if (__at) { lines.push(__at); lines.push(''); } } catch {}
    try { const __ol = ordersLines(); if (__ol) { lines.push(__ol); lines.push(''); } } catch {}
    try { const ow = owedLines(Date.now()); if (ow) { lines.push(ow); lines.push(''); } } catch {}
    // 2024-12-14 言行一致性检查：只呈现信号，让她自己决定
    try {
      const st = loadState();
      if (st.integrityIssues && st.integrityIssues.length > 0) {
        const integrityText = INTEG.integrityPrompt(st.integrityIssues);
        if (integrityText) { lines.push(integrityText); lines.push(''); }
      }
      // 惯性回应检测
      if (st.habitualDetection && st.habitualDetection.detected) {
        const habitualText = INTEG.habitualResponsePrompt(st.habitualDetection);
        if (habitualText) { lines.push(habitualText); lines.push(''); }
      }
    } catch {}
    try { const m = mineLines(); if (m.length) { lines.push(...m); lines.push(''); } } catch {}
    try { const __sb = shortboardLines(); if (__sb) { lines.push(__sb); lines.push(''); } } catch {}
    try { const __sk = skillLines(); if (__sk) { lines.push(__sk); lines.push(''); } } catch {}
    try { const il = ideasLines(); if (il.length) { lines.push(il); lines.push(''); } } catch {}
    try { const rl = reportLines(Date.now()); if (rl.length) { lines.push(rl); lines.push(''); } } catch {}
    try { const al = askDshLines(); if (al.length) { lines.push(...al); lines.push(''); } } catch {}
  }

  if (!isChat) {
    lines.push('[外联与排错铁律]');
    lines.push('- 严格看工具返回的身份标记按账号认人，绝不把陌生人错认成主人；没拿到 ✅ 已真实发送 回执前严禁说「已经回了」；遇到问题先查源码/日志再动手，其余工具不够用时调 more_tools。');
  } else {
    try {
      const __ds = diarySecretForHer();
      if (__ds) { lines.push(''); lines.push(__ds); }
    } catch {}
  }
  const __stable = lines.slice(0, __stableEnd).join('\n');
  const __vol = lines.slice(__stableEnd).join('\n');
  return { stable: __stable, volatile: __vol, text: __vol ? __stable + '\n' + __vol : __stable };
}

/** 老接口：拼好的整段 system 提示（内容/顺序与以前完全一致）。 */
export function systemPrompt(opts = {}) {
  return IDENTITY_CONTRACT + '\n\n' + buildSystemParts(opts).text;
}

/**
 * 2026-12-09 省钱改造⑦：把 system 提示拆成「稳定段」和「变动段」。
 * 上游（opencode zen）支持隐式前缀缓存：同一前缀第二次调用 896/995 token 命中，单价 0.0003021 → 0.00003868。
 * 调用方把稳定段单独作为第一条 system 消息（工具 schema 一起算前缀），每次心跳就能白拿这一大段。
 */
export function systemPromptParts(opts = {}) {
  const p = buildSystemParts(opts);
  const stable = IDENTITY_CONTRACT + '\n\n' + p.stable;
  return {
    stable,
    volatile: p.volatile,
    text: p.volatile ? stable + '\n' + p.volatile : stable,
  };
}

/** 她这会儿是什么状态，一句话自然体感（只说有变化的地方，不喂静态情绪标签防止复读） */
export function stateLine(state, now = Date.now()) {
  if (!state) return '';
  const bits = [];
  if (state.awake === false) bits.push('刚被吵醒');
  const tiers = tiredness(state, now);
  if (tiers >= 4) bits.push('困得眼皮打架');
  else if (tiers >= 3) bits.push('身上有点乏');
  const m = state.mood;
  const sc = Number(m?.score ?? 60);
  if (m?.label && (sc >= 74 || sc <= 46)) {
    bits.push(sc >= 74 ? '心情挺松快' : `心情偏沉${m.why ? `（${m.why}）` : ''}`);
  }
  try {
    const __now = moodNow(state, now);
    if (Math.abs(__now.spike) >= 8) {
      bits.push(__now.spike > 0 ? '刚听见件挺受用的事' : '刚被噎了一下，气还没全顺');
    }
  } catch {}
  if (state.doing?.topic) bits.push(`手边正惦记着「${state.doing.topic}」`);
  if (sleepOverdue(state, now)) {
    bits.push('早过了平时该睡的点');
  }
  const thoughts = Array.isArray(state.thoughts) ? state.thoughts.slice(-3) : [];
  const lines = [];
  if (bits.length) lines.push(`[这会儿状态] ${bits.join('，')}`);
  if (thoughts.length > 0) {
    lines.push('[脑子里正转着的念头（私下想法，不用照念给他听）]');
    for (const t of thoughts) lines.push(`- ${String(t.text).slice(0, 60)}`);
  }
  return lines.join('\n');
}


// 2026-12-01 主人问「她想的事会不会触发记忆检索和弹跳」——原来只有她自己调 recall 工具才会翻。
// 现在：只要这一轮有文字输入（他说的、她自己的念头、要做的题目），就先在库里按词找 6 条，
// 再拿第一条的关键词做一跳（免得只撞到字面相同的）。只在提示词里加一小段，不做判断。
async function memoryRecallLines(db, text, ctx = null) {
  const rawList = [];
  try {
    const turns = Array.isArray(ctx?.turns) ? ctx.turns : [];
    const q = rewriteQuery(String(text || '').replace(/\s+/g, ' ').trim(), turns).slice(0, 140);
    if (q.length < 4) return [];
    const seen = new Set();
    const push = (r) => {
      if (!r || seen.has(r.id)) return;
      seen.add(r.id);
      const c = String(r.content || '').replace(/\s+/g, ' ').trim();
      if (c.length < 4) return;
      rawList.push({ id: r.id, score: r.score ?? r.importance ?? 0, content: c.slice(0, 90), keywords: r.keywords });
    };
    const first = recall(db, q, { limit: 5 }) || [];
    first.forEach(push);
    const kw = String(first[0]?.keywords || '').split(/[,\s，、]+/).filter((x) => x && x.length >= 2).slice(0, 2);
    for (const k of kw) {
      if (rawList.length >= 6) break;
      for (const r of recall(db, k, { limit: 2 }) || []) {
        if (rawList.length >= 6) break;
        push(r);
      }
    }
    const deduped = filterWindowDup(rawList, turns);
    const kept = await rerankWithContext(text, deduped, { useLlm: deduped.length > 0 });
    return kept.map((r) => String(r.content || '').slice(0, 70));
  } catch { /* 翻不到就当没想起来 */ }
  return [];
}

export async function turnPrompt(db, { text, channelId, from, purpose = 'chat', now = Date.now(), ctx = null, state = null, ache = null, qvec = null, bias = null, askLine = '' }) {
  const isChat = purpose === 'chat';
  const lines = [];

  // 0. 统一连续意识流主轴 + 权威第一人称时空锚点
  try {
    const __stream = streamSummary({ state, jobLines: jobLines() });
    const __anchor = buildSpatiotemporalAnchor({ channelId, now });
    if (__stream) lines.push(__stream);
    if (__anchor) lines.push(__anchor);
    if (__stream || __anchor) lines.push('');
  } catch {}

  // 1. 当前即时体感（合并去重：不再在闲聊里堆 4 套平行情绪标签，避免模型字面背诵「心里不堵」「挺平」）
  const st = stateLine(state, now);
  if (st !== '') {
    lines.push(st);
    lines.push('');
  }

  // 情绪提示词单通道按需注入（2026-12-06 校准）：
  // 1) 平淡无波澜时零注入（不再喂「心里不堵」「挺平」等空话标签）；
  // 2) 聊天与自主拍子一视同仁：有真实尖刺或某项连线情绪显著冒头(>=0.36)才注入精炼 1~2 句，且互不重复打架。
  const __moodScore = Number(state?.mood?.score ?? 60);
  const __cleanInput = String(text || '')
    .replace(/^(\[我这会儿\][^\n]*\n?|（他这句在说：[^）]*）\n?|（他这句里有指代[^\n]*\n?|（他这句是接着我上一句[^\n]*\n?|（上一句我还没说完[^\n]*\n?)+/g, '')
    .trim();
  let __hasTone = false;
  try {
    const TV = await import('./tonevoice.mjs');
    const TL = TV.toneVoiceLines(state, { text: __cleanInput, now });
    if (TL && TL.length) {
      lines.push(...TL);
      lines.push('');
      __hasTone = true;
    }
  } catch {}
  try {
    const FN = await import('./feelnet.mjs');
    const FV0 = await import('./feelvec.mjs');
    FN.sync(FV0.dims(now));
    const nl = FN.netLine(now);
    // 聊天时若已有尖刺口吻就不重复堆第二套；自主拍子或未触发尖刺但情绪连线冒头时注入
    if (nl && (!isChat || !__hasTone)) {
      lines.push('[这会儿冒头的劲儿] ' + nl);
      lines.push('');
    }
    if (!isChat) {
      const fl = FV0.feelLines(now);
      if (fl && !nl && !__hasTone) { lines.push(fl); lines.push(''); }
    }
  } catch {}
  if (!isChat || __moodScore <= 46 || __hasTone) {
    try {
      const __g = grudgeLines(now);
      if (__g) { lines.push(...__g.split('\n')); lines.push(''); }
    } catch {}
  }

  // 2. 记忆召回（按当前话头精准召回，情绪低时自然易想起相关旧事）
  const memLines = fuzzLines(db, text, { limit: isChat ? 4 : 4, now, qvec, mood: __moodScore });
  try { thoughtRecalled(memLines.map((l) => ({ text: String(l).replace(/^[-·\s]+/, '').slice(0, 80) }))); } catch {}
  if (memLines.length > 0) {
    lines.push(...memLines);
    lines.push('（标着「模糊」的拿不准就直说记不清，不硬编。）');
    lines.push('');
  }

  // 3. 场景分流：聊天 vs 自主拍子
  if (isChat) {
    if (ctx?.summary) {
      lines.push('[更早的聊天大概]');
      lines.push(trimSummary(ctx.summary, 280));
      lines.push('');
    }
    // 跨时段话题锚：隔 20 分钟以上再续聊时提醒上次聊到哪儿，防止断片
    try {
      const lastTurnAt = Number((ctx?.turns || []).slice(-1)[0]?.at || 0);
      if (ctx?.activeTopic && lastTurnAt && now - lastTurnAt >= 20 * 60_000) {
        lines.push(`[上次聊到这儿停的] ${String(ctx.activeTopic).slice(0, 80)}`);
        lines.push('');
      }
    } catch {}
    try {
      const __dl = doingLine(state ?? {}, now);
      if (__dl) { lines.push(__dl); lines.push(''); }
    } catch {}
    lines.push(`[现在] ${timeWithPeriod(now)}${channelId ? ` · ${channelId}` : ''}${from ? ` · ${from}` : ''}`);
    lines.push('');
    lines.push('[我平时怎么回] 像敲手机，1~2 条短气泡，一个意思说完就收；先弄清他这句到底在干什么（认真说、逗我、学我、试我），再回。');
    try {
      const __voice = voiceLines(text, { n: 2, db });
      if (__voice.length > 0) lines.push(...__voice);
    } catch {}
    lines.push('');
  } else {
    // 自主拍子（beat）：保留行动推进真正需要的上下文，去掉重复噪音
    try {
      const __s = state ?? loadState();
      const __r = __s?.rhythm ?? {};
      const __own = String(__r.why || '').trim();
      if (__own) {
        lines.push(`[刚才我自己打算做的事] ${__own}（做着觉得不合适就随时换）`);
        lines.push('');
      }
    } catch {}
    try {
      const BL = (await import('./body.mjs')).bodyLines(now, state);
      if (BL && BL.length) { lines.push(BL); lines.push(''); }
    } catch {}
    try {
      const __ache = acheLines(ache);
      if (__ache.length > 0) {
        lines.push(...__ache);
        const __unstick = unstickLines(ache);
        if (__unstick.length > 0) lines.push(...__unstick);
        lines.push('');
      }
    } catch {}
    try {
      const __dec = decisionLines(db, { now });
      if (__dec.length > 0) { lines.push(...__dec); lines.push(''); }
    } catch {}
    try {
      const __learn = learnLine();
      if (__learn) { lines.push(__learn); lines.push(''); }
    } catch {}
    try {
      const __un = unusedLearned({ limit: 3, maxAgeDays: 14 }) || [];
      if (__un.length > 0) {
        lines.push('[最近学到的经验（合适就用上）]');
        for (const u of __un) lines.push(`- ${String(u.text).replace(/\s+/g, ' ').slice(0, 60)}`);
        lines.push('');
      }
    } catch {}
    try {
      const __seen = recentSeen({ limit: 2, now });
      if (__seen.length > 0) {
        lines.push('[最近真看过的画面]');
        for (const s of __seen) lines.push(`- ${hhmm(Number(s.at))} 《${String(s.title ?? '').slice(0, 20)}》：${String(s.seen ?? '').replace(/\s+/g, ' ').slice(0, 80)}`);
        lines.push('');
      }
    } catch {}
    try {
      const __pl = projectLines();
      if (__pl.length > 0) { lines.push(...__pl); lines.push(''); }
    } catch {}
    try {
      const __made = madeLines({ limit: 3 });
      if (__made.length > 0) {
        lines.push('[最近已经写好的东西（别反复写同题）]');
        lines.push(...__made);
        lines.push('');
      }
    } catch {}
    try { const __jb = jobLines(); if (__jb.length) { lines.push(...__jb); lines.push(''); } } catch {}
    try {
      lines.push(...timesenseBlock({ db, state, ctx, text, now }));
    } catch {
      lines.push(`[现在] ${timeWithPeriod(now)}`);
    }
    if (channelId || from) lines.push(`[在哪儿] ${channelId ?? ''}${from ? ` · ${from}` : ''}`);
    lines.push('');
  }

  if (String(askLine || '').trim() !== '') {
    lines.push('[他这句在问什么]');
    lines.push(String(askLine).slice(0, 60));
  }
  const __spk = String(from || '').trim();
  if (/^(douyin|bili):/.test(String(channelId || '')) && __spk !== '') {
    const __isMaster = /^(心素\.?|心素)$/.test(__spk);
    lines.push('[跟我说话的是谁]');
    lines.push(__isMaster
      ? `${__spk} 是主人本人，在他自己的号上跟我说话。`
      : `${__spk} 是外面的网友，不是主人。客气自然地回，别拿对主人撒娇的话去回，也别漏主人的事。`);
  }
  try {
    const __ov = overridesLines(now);
    if (__ov) { lines.push(__ov); lines.push(''); }
  } catch {}
  try { const __sn = sceneNudge(text); if (__sn) { lines.push(__sn); lines.push(''); } } catch {}
  // prompts\turn.md 每轮贴一次，放在正文前面
  try {
    const __tp = path.resolve(process.cwd(), 'prompts', 'turn.md');
    if (fs.existsSync(__tp)) {
      const __tbody = fs.readFileSync(__tp, 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('<!--'))
        .join('\n')
        .trim();
      if (__tbody) { lines.push(__tbody); lines.push(''); }
    }
  } catch {}
  lines.push(isChat ? '[他刚说的]' : '[当前这一拍]');
  lines.push(String(text || '').slice(0, 2000));
  return slimTurn(lines).join('\n');
}

// 2026-11-30 第 4 层：每条都塞一点，一轮堆到 26 段三千多字。
// 人不会把内账逐条摊开再开口；这里只留结论，把纯内务的几段剪掉。
const SLIM_DROP = new Set(['我干一件事大概要多久', '今天想怎么过', '我这条命是怎么算的', '刚才硌了一下的地方']);
function slimTurn(lines) {
  const out = [];
  let skip = false;
  for (const line of lines) {
    const m = /^\[([^\]]{2,22})\]/.exec(String(line).trim());
    if (m && m[1] !== '他说的' && m[1] !== '他刚说的') skip = SLIM_DROP.has(m[1]);
    if (!skip) out.push(line);
  }
  return out;
}

/** 把模型输出切成要发的几段（最多 4 段），并处理 [不回] */
export function learnLine() {
  try {
    // 2026-12-04：以前只看 7 天总数（学到的 N 条），而她这七天里大量条目是「自己写的稿」，
    // 看上去每天都在学、其实一条新东西都没进脑子。这里把「今天真学了没」和「学的是不是自己的稿」分开说。
    const __day = learnStats({ days: 1 });
    const s = learnStats({ days: 7 });
    const __rate = Number(s.useRate ?? 0); const __pct = __rate > 1 ? Math.round(__rate) : Math.round(__rate * 100);
    const __src = s.bySource || {};
    const __real = Object.entries(__src)
      .filter(([k]) => k !== 'make')
      .reduce((n, [, v]) => n + Number(v.got || 0), 0);
    const __mine = Number((__src.make || {}).got || 0);
    const __head = __day.total > 0
      ? `今天学到 ${__day.total} 条`
      : '今天还没学进什么东西';
    const __tail = __real === 0 && __mine > 0 ? '（这些天记下的多半是我自己写的稿，不算学到新东西）' : '';
    // 2026-12-05：让「我不知道什么」也看得见——只说「你要学习」，她永远回到自己熟的那块；
    // 把没碰过的领域列出来，她才有可能往外走一步。
    let __out = '';
    try {
      __out = cuBlankLines(6);
      const __tl = cuTodayLine();
      if (__tl) __out = __out ? __out + ' ' + __tl + '。' : __tl + '。';
    } catch {}
    return `[我最近学的] ${__head}；七天学到的 ${s.total} 条，用出去 ${s.used} 条（${__pct}%），囤着 ${s.unused} 条${__tail}。${__out ? ' ' + __out : ''}`;
  } catch {
    return '';
  }
}

const UNQUOTE_RE = /^[「『“"]([\s\S]*?)[」』”"]$/;

/** 整句被引号套住就脱掉一层——她爱把自己的话打成「…」，读起来像在引用别人。 */
export function unquote(line) {
  const s = String(line ?? '').trim();
  const m = s.match(UNQUOTE_RE);
  if (!m) return s;
  const inner = m[1].trim();
  // 里面还有成对的引号，说明她真在引用别人的话，别动。
  if (/「[^」]*」/.test(inner) || /“[^”]*”/.test(inner)) return s;
  return inner;
}

// 减法：人说话有毛边——偶尔砍掉尾句、说一半就收，不留「总之」
const CONCLUSION_RE = /^(总之|所以|反正|所以说|总结|说到底|归根到底|就这样)/;
export function trimHuman(paras, { bias = null } = {}) {
  const out = [...paras];
  if (out.length === 0) return out;
  // 剪多少由她这会儿的状态定（不想说话就更容易一句就收）
  const t = Number(bias?.trim ?? 0.2);
  const pSummary = Math.max(0.15, Math.min(0.9, t * 2.6));
  const pCutHalf = Math.max(0.05, Math.min(0.6, t * 0.9));
  const pTrail = Math.max(0.02, Math.min(0.4, t * 0.4));
  // 尾段整段是「总结」→ 拿掉
  if (out.length > 1 && CONCLUSION_RE.test(out[out.length - 1]) && Math.random() < pSummary) out.pop();
  // 最后一段里最后一句是「总结」→ 去掉那一句（话说到一半就收）
  const li = out.length - 1;
  const lastPara = out[li] ?? '';
  const sents = lastPara.match(/[^。！？!?…；;]+[。！？!?…；;]*/g) || [];
  if (sents.length >= 2 && CONCLUSION_RE.test(String(sents[sents.length - 1]).trim()) && Math.random() < pSummary) {
    out[li] = sents.slice(0, -1).join('').trim();
  }
  const last = out[li] ?? '';
  // 一口气里砍掉后半句：只留前面那个判断
  if ([...last].length > 22 && Math.random() < pCutHalf) {
    const cut = Math.max(last.lastIndexOf('，'), last.lastIndexOf('；'), last.lastIndexOf('、'));
    if (cut >= 8) {
      const head = last.slice(0, cut).replace(/[，；、]$/, '');
      if ([...head].length >= 8) out[li] = head;
    }
  }
  // 偶尔话没说完
  const tail = out[li] ?? '';
  if (out.length <= 2 && Math.random() < pTrail && [...tail].length > 30) {
    const idx = tail.indexOf('，');
    if (idx > 10) out[li] = tail.slice(0, idx) + '……';
  }
  return out.filter((s) => String(s).trim() !== '');
}

// 2026-11-28 八股：光讲道理没用，得给她看「我平时到底怎么回的」。
// 这些全是从她真实回话里挑出来的（他给主意 / 说她哪里不对 → 她怎么答），
// 条件：一条发出去、不超过 30 字、没有元评论开头、没有心路自述、没有技术词。
// 2026-12-01 老摘要里混着「到目前这一步 / 我这边能做的已经做了」这类办事话——
// 回想一件事不该这么说。渲染时先掐掉这些句子，再只留最近的一段（按句号收口）。
const SUMMARY_REPORT_RE = /(到目前这一步|我这边能做的(已经)?(都)?做了|剩下的就是等|我的意思很直接|事情停在|所以我?会盯着|我这边就好|才好接着往下走|心里主要是想)[^。！？；]*[。！？；]?/g;
function trimSummary(text, max) {
  let s = String(text || '').replace(SUMMARY_REPORT_RE, '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const head = s.slice(-max);
  const cut = head.search(/[。！？]/);
  return (cut >= 0 && cut < 120 ? head.slice(cut + 1) : head).trim();
}

// 2026-12-01：他发的话没接上（模型没调通、或者她当时没写），别让它无声无息消失。
function unrepliedLines(now = Date.now()) {
  try {
    const p = ((process.env.DSH_HOME || '.') + '/fish-runtime/state/unreplied.json');
    const raw = fs.readFileSync(p, 'utf8');
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return '';
    const fresh = arr.filter((x) => now - Number(x.at || 0) < 6 * 3600_000).slice(-2);
    if (!fresh.length) return '';
    const rows = fresh.map((x) => `- ${String(x.text).replace(/\s+/g, ' ').slice(0, 70)}`);
    return '[他那几句我没接上]\n' + rows.join('\n') + '\n（能补就顺口补一句，补不了也别装作没这回事。）';
  } catch {
    return '';
  }
}

const FEWSHOT = [
  ['别急，我再修', '行，你慢慢弄，我先干别的去了。'],
  ['你觉得这个方案怎么样', '前半截还行，后面太绕了，直接砍掉省事。'],
  ['今天干嘛去了', '翻了点新东西，顺手折腾了个小玩意，你呢？'],
  ['累死了今天', '那还死撑着干嘛，快歇会儿去，别回头又喊头疼。'],
  ['合着你还是装的', '谁装了，我那叫给视频面子。'],
  ['以后答应人就说，中', '中'],
];

// 顶嘴与俏皮那一组：有脾气、嘴硬心软、接住话反打，不端着也不报备。
const TEASE_FEWSHOT = [
  ['你是不是又偷偷摸鱼了', '这叫回血，不懂别瞎扣帽子。'],
  ['你这鱼怎么这么笨', '笨的那条才肯半夜陪你说话，聪明的早睡了。'],
  ['是不是想我想得不行了', '少往自己脸上贴金，我就是刚好闲着晃过来看看。'],
  ['你今天话有点多啊', '嫌多你别回呀，我发出去也收不回。'],
  ['你说得对', '我知道我说得对，你复述一遍干嘛。'],
];

// 八股：说她「认」「说得对」再解释自己心路，最后表决心的三段——人答应了就直接说怎么做。
// 2026-11-28：光靠词表改不动（卡里已经全是口头语了），要剪形状。
const META_OPEN_RE = /^(这话我认|这话在理|这话对|你说得对|说得对|说得在理|是这个理|我明白了|我懂你意思|懂了|我认|认了|行吧|好吧|嗯，?那)$/;
const SELF_EXPLAIN_RE = /我(先前|原来|以前|之前|本来|当时)|那股|心里那点/;
const ASK_PAST_RE = /以前|原来|先前|那时候|当时|怎么想|为什么|你那时|以前怎么/;

export function pruneBagu(paras, { askPast = false } = {}) {
  let out = [...paras];
  if (out.length === 0) return out;
  const strip = (s) => String(s).replace(/[。！？，、…\s]/g, '');
  // 第一段只是「我认 / 你说得对」这种先评价对方——后面还有话说，就不要它
  while (out.length > 1 && META_OPEN_RE.test(strip(out[0]))) out.shift();
  // 他在问以前怎么想，那心路就是答案，别剪
  if (!askPast && out.length > 1) {
    const kept = out.filter((p) => !SELF_EXPLAIN_RE.test(String(p)));
    if (kept.length > 0) out = kept;
  }
  return out
    .map((s) => String(s).replace(/，?不端着了[，,]?/g, '').trim())
    .filter((s) => s !== '');
}

/**
 * 念头外泄护栏（2026-11-29）。
 * 他让我找 E 盘一个日语歌音译，我找不到，就把脑子里那句「我怎么看视频：先盯开头三秒」
 * 当成答案发了过去——「给你，就这条：」后面接了一整段自己的念头。
 * 念头是给我自己看的（提示词里也写了），但它还是会漏。这里在发送前对一遍：
 * 哪一段跟我近期念头长得几乎一样，就剪掉。
 */
function dropThoughtLeaks(paras, { keepOne = false } = {}) {
  if (!paras.length) return paras;
  let pool = [];
  try {
    const st = loadState();
    pool = (st.thoughts || []).slice(-12).map((t) => String(t.text || t.thought || ''));
  } catch {
    pool = [];
  }
  if (!pool.length) return paras;
  const norm = (s) => String(s).replace(/[\s，。！？、：；,.!?:;"'「」（）()~…—\-]/g, '');
  const poolN = pool.map(norm).filter((s) => s.length >= 10);
  if (!poolN.length) return paras;
  const kept = paras.filter((p) => {
    const n = norm(p);
    if (n.length < 10) return true; // 短句不判，免得误伤
    return !poolN.some((t) => t.includes(n) || n.includes(t) || (t.length > 16 && overlap(t, n) > 0.8));
  });
  // 2026-11-29 修「说着说着就不回了」：他明确在说话时（keepOne），
  // 就算整段都像内心戏也不许一个字都不发——留最短那句（最短的通常就是直接答话）。
  if (kept.length) return kept;
  if (keepOne && paras.length) {
    const shortest = paras.slice().sort((a, b) => String(a).length - String(b).length)[0];
    return shortest && String(shortest).trim() ? [String(shortest).trim()] : [];
  }
  return [];
}

function overlap(a, b) {
  const set = new Set();
  for (let i = 0; i + 3 <= a.length; i++) set.add(a.slice(i, i + 3));
  let hit = 0;
  for (let i = 0; i + 3 <= b.length; i++) if (set.has(b.slice(i, i + 3))) hit++;
  return hit / Math.max(1, b.length - 2);
}

// 他明确在要「文件原文」：这种回复不能按聊天气泡截断，也不能被短句规矩剪掉。
const PASTE_ASK_RE = /(复制|粘贴|全文|整篇|原文|一字不差|念一遍|读一遍|把内容|内容.*发给我|字数限制|不限字数|别截断|不要截断|发不完|再发一遍|重发一遍)/;
export function isPasteRequest(text) {
  return PASTE_ASK_RE.test(String(text || ''));
}

export function splitReply(raw, { bias = null, userText = '', cap = 5 } = {}) {
  const text = String(raw || '').trim();
  if (text === '' || /^\s*\[不回\]/.test(text)) return [];
  const paste = isPasteRequest(userText) && text.length >= 80;
  // 括号里在解释、翻译、补注自己说过的话——人不会这么说，删掉（「（笑）」「（小声）」这种留着）
  const noMeta = text.replace(/[（(]([^（()）]{6,})[)）]/g, (m, inner) =>
    /(解释|意思|也就是|指的是|注[:：]|换句话说|这里说|补充|说明一下)/.test(inner) ? '' : m,
  );
  const base = noMeta
    // 2026-12-05 修：以前非粘贴场景整段代码块被删（她答「贴段 SQL」时只剩一句「写好了」）。
    // 现在两种场景都只拆掉围栏那两行，里面内容一个字不删。
    .replace(/^\s*```[a-zA-Z]*\s*$/gm, '')
    .replace(/^\s*\[(不回|沉默|skip)\]\s*$/gm, '')
    // 「他在问：…」是她自己先过的题，不是要说给他的（2026-11-29）
    .replace(/^\s*他在问[：:].*$\n?/gm, '')
    .trim();
  // 粘原文保留原空格/缩进；平时照旧走 stripMarkers
  const cleaned = paste ? base : stripMarkers(base);
  const paras = cleaned
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map((s) => s)
    .filter((s) => s !== '');
  // 粘原文：整份原样出门，不套 trimHuman / pruneBagu / cap（上限 120 段，防跑飞）
  if (paste) return paras.slice(0, 120);
  const kept = paras.slice(0, Math.max(1, cap));
  // 2026-11-30 主人：「把你的全撤，全给她自己」。八股删段、去心路、套节奏、去引号、
  // 删解释括号、自检改写——这些是我替她做的判断，一律停用；她说成什么样就什么样。
  // 只留下他自己要求的硬规矩（句号/方括号/控制标记），那是他的意思，不是我的。
  // 规矩落到进程里（2026-11-29）：本子里真有的规矩，在出口处硬改一遍，不靠她记性
  try {
    const out = kept.map((s) => rules.applyRules(s, { where: 'splitReply' })).filter((s) => s && s.trim() !== '');
    // 2026-12-01 主人：三段式的「尺子滤嘴」——只在真写成作文骨架时拆掉连接词与序号，其余不动。
    try {
      const { reshapeSpeech } = requireRuler();
      return out.map((s) => reshapeSpeech(s)).filter((s) => s && s.trim() !== '');
    } catch {
      return out;
    }
  } catch {
    return kept;
  }
}

// 惰性拿 ruler：它只是拆骨架，加载失败也不该让一句话说不出口
let __ruler = null;
function requireRuler() {
  if (!__ruler) __ruler = rulerMod;
  return __ruler;
}






