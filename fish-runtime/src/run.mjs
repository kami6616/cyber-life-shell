const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 入口：
//   node src/run.mjs --once "你在干嘛"            本地试一轮（不连 QQ、不发）
//   node src/run.mjs --serve                      自己连 NapCat 收发
//   --dry        只打印，不发送
//   --write      允许写 soul.db（账 + 记忆）
//   --allow UIN  只回应这些 QQ（逗号分隔，默认 = masterQqUin）
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import { spawn } from 'node:child_process';
import path from 'node:path';
// ffmpeg：她在 SYSTEM 账户下跑，homedir 是 C:\Windows\system32\config\systemprofile，
// 插件那套「环境变量 → PATH → winget → 剪映」在 SYSTEM 下找不到 winget 那份，
// 结果抽帧一直失败（画面只看到封面）。这里直接把路径给它，插件优先认 FFMPEG_PATH。
if (!process.env.FFMPEG_PATH) {
  const __ff = (process.env.FFMPEG_PATH || 'ffmpeg');
  if (fs.existsSync(__ff)) {
    process.env.FFMPEG_PATH = __ff;
    // 2026-12-01：有的地方是直接 spawn('ffmpeg')，只给 FFMPEG_PATH 不够。
    // 把 bin 目录也塞进 PATH，抽音频/出分镜图才不会再报「找不到 ffmpeg」。
    try {
      const __ffdir = path.dirname(__ff);
      if (!(process.env.PATH || '').toLowerCase().includes(__ffdir.toLowerCase())) {
        process.env.PATH = __ffdir + ';' + (process.env.PATH || '');
      }
    } catch {}
  }
}
// 她自己的 node 目录也塞进 PATH：不然她用 sh 跑 `node xxx.mjs` 会报「不是内部或外部命令」。
// （SYSTEM 账户的 PATH 里没有我们这份 runtime。）
try {
  const __nodir = path.dirname(process.execPath);
  if (!(process.env.PATH || '').toLowerCase().includes(__nodir.toLowerCase())) {
    process.env.PATH = __nodir + ';' + (process.env.PATH || '');
  }
} catch {}
import { loadConfig, loadPersona, logLine, masterUin } from './config.mjs';
import { ownerPid as __ownerPid } from './pidlock.mjs';
import { note, openDb, releaseDb, remember } from './memory.mjs';
import { weeklySweep } from './memorylife.mjs';
import { oneTurn } from './agent.mjs';
// 2026-12-01 主人：不要「某个时候有人问她一句」，触发点在她自己身上。
// 她上一拍醒来时自己写下「下次什么时候、要干什么」，下一拍就照着那条走，不再多问一遍。
function guessKindFrom(text) {
  const t = String(text || '');
  if (/睡|歇|躺|放空|什么都不/.test(t)) return /什么都不/.test(t) ? 'nothing' : 'rest';
  // 2026-12-04：学点没学过的东西归 learn
  if (/学|研究|弄明白|搞懂|查明白|源码|读文档|读代码|啃|上手试|试试新/.test(t)) return 'learn';
  // 2026-12-08：明确写一篇成品稿子才归 make；敲一行文档/改代码/整理文件等具体操作走 free（带工具真动手），避免撞 3 篇写稿上限
  if (/写一篇|成稿|新稿|续写|写完这|整理成一篇/.test(t)) return 'make';
  // 2026-12-08：只有明确是主动找主人搭话才归 speak；「看某某回没回 / 等回复 / 查评论」不再误判成 speak 掉进 speak-skip 空转
  if (/(找他|跟他|给主人|给他).*(说|聊|发|问|提醒)|主动开口|起个话头/.test(t)) return 'speak';
  if (/画|生图|出图/.test(t)) return 'draw';
  if (/刷视频|看视频|逛B站|逛抖音|逛贴吧/.test(t)) return 'browse';
  return 'free';
}
import * as ML from './config.mjs';
import { connectOneBot } from './onebot.mjs';
import * as INBOX from './inbox.mjs';
import * as ARCH from './arch.mjs';
import * as WALLET from './wallet.mjs';
// 每拍「她报的」是哪一档，用来跟账本对账
globalThis.WALLET_LEDGER = globalThis.WALLET_LEDGER || { store: {} };
export const WALLET_LEDGER = globalThis.WALLET_LEDGER;
import { setDmSender, setFileSender, setImageSender, setMasterSay, setFriendLister } from './tools.mjs';
import { addSpend, dayStr, homeoMood, loadState, moodNow, patchState, pushThought, saveState, setDoing, setMood, spikeMood, tiredness, touchMood } from './state.mjs';
import { appendTurn, idleMinutes, loadContext, maybeCompact } from './context.mjs';
import { addLedger, isSleeping, ledgerLine, minutesToMorning, minutesToSleep, nextGapMinutes, nightNow, pickActivity, sleepOverdue, wakeMinutes } from './schedule.mjs';
import { applyActivity, applyContact, sleepRecover, vitalLines } from './vital.mjs';
import { applyOutcome, loopLines, suggest as loopSuggest } from './decide.mjs';
import { bias as fnBias, top as fnTop, beat as fnBeat } from './feelnet.mjs';
import { noteResult, echoDue, pollEcho } from './echo.mjs';
import { hoursAwake as __hoursAwake, planSleepMinute as __planSleepMinute } from './state.mjs';
import { browseBili, thinkAbout, writeProposal } from './act.mjs';
import { applyFresh, freshLines, freshnessOf, mostFresh, noteDone, FRESH_LABEL } from './fresh.mjs';
import { fetchVoice, transcribe } from './hear.mjs';
import { appendChatImage, fetchImage, stripCq } from './imgin.mjs';
import { watchChatVideo } from './vidin.mjs';
import { lookImage, readImageText } from './see.mjs';
import { canListen, hearWholeBili, summarizeHeard } from './listen.mjs';
import { startJob, jobLines, runningJobs } from './jobs.mjs';
import { rethinkOne } from './rethink.mjs';
import { bumpBoot, loadSelf, parseSelf, saveSelf, selfDue, selfPrompt } from './self.mjs';
import { loadTakes } from './rethink.mjs';
import { acheLines, achePressesMood, loadAche, reconcile, saveAche, scanAche } from './pain.mjs';
import { chat } from './llm.mjs';
import * as LLM from './llm.mjs';
import { isPasteRequest, systemPrompt } from './persona.mjs';
import { bubblesOf, pacePlan } from './pace.mjs';
import { noteEvent as noteGrudge } from './grudge.mjs';
import { readBias } from './bias.mjs';
import { doingLine, doingMinutes, endDoing, spanFor, startDoing } from './doing.mjs';
import * as DEC from './decide.mjs';
import * as FB from './failbuckets.mjs';
import * as CLK from './clock.mjs';
import { dayEndIfDue } from './dayend.mjs';
import * as FR from './friends.mjs';
import { closeByWords, doneThread, noteThread, parkThread, threadLines, threadSeed, topicKey as threadTopicKey, listProblems as __listProblems } from './books.mjs';
// 电位层（2026-11-27）：60 秒一拍累加，攒到过闸才动手
import { advancePot, loadPot, minutesToNext, potLines, pulsePot, savePot, sleepDecay, snapshotPot } from './potential.mjs';
// 说话体检（每天 21:55，跟真人基线比，差得明显的写进明天的提示词）
import { runSpeechCheck, speechDue, speechLines, speechSummary, addLine as HLaddLine } from './speech.mjs';
import { splitHuman as splitHumanLine } from './harvest.mjs';
// 人格正本守卫：每次起来先看一眼正本变没变，变了就留一份底（2026-11-29）
import { maybeSnapshot as __soulSnapshot } from './soulguard.mjs';

// 崩了也要留一行，别默默消失
process.on('uncaughtException', (e) => {
  try { logLine({ mode: 'crash', kind: 'uncaught', error: String(e?.stack || e).slice(0, 900) }); } catch {}
  try { fs.appendFileSync((__CYBER_RT + '/logs/stderr.log'), new Date().toISOString() + ' uncaught ' + String(e?.stack || e) + '\n'); } catch {}
  try { ML.machineLog('uncaught ' + String(e?.stack || e), { tag: 'crash' }); } catch {}
  process.exit(1);
});
process.on('unhandledRejection', (e) => {
  try { logLine({ mode: 'crash', kind: 'rejection', error: String(e?.stack || e).slice(0, 900) }); } catch {}
  try { ML.machineLog('rejection ' + String(e?.stack || e), { tag: 'crash' }); } catch {}
});
import { allowCall, energyStats, hardStopped, noteUsage } from './vital.mjs';
import { noteEstimate } from './timesense.mjs';
import { decideNext, markSlept, nextPrompt, parseNext, rhythmLine } from './rhythm.mjs';
import { addLearned, learnStats, parseUse, unusedLearned, useLearned, usePrompt, writeSkillSheet } from './learn.mjs';
import { lookBili } from './see.mjs';
import { watchVideo, pickToWatch } from './watch.mjs';
import { appendFollowLog, focusOf, followingOf, markWatched, nextUnwatched, ownerOf, startFollow, upVideos } from './follow.mjs';
import { socialTick, socialLine } from './social.mjs';
import { biliDmPoll, biliDmSend, dmStats, douyinDmPoll, douyinDmSend } from './dms.mjs';
import { judgeTone } from './speechfix.mjs';
import { coolPain, hotPain, notePain, painPressesMood } from './pain.mjs';
import { currentBlock, loadPlan, parsePlan, planDue, planLines, planPrompt, savePlan, yesterdayNote } from './decide.mjs';
import { appendDecisionNote, decisionStats, dueDecisions, ensureDecisionTable, logDecision, reviewDue } from './decide.mjs';
import { firstStepSeed, unstickLines } from './unstick.mjs';
import { loadGoals, recentRuns, rankTodo, recordRun, todoLines } from './decide.mjs';
import { dreamDue, gatherDay, runDream } from './dream.mjs';
import { answerPending } from './home.mjs';
import { forgetApply } from './memwrite.mjs';
import { addPledge, detect as detectPledges, duePledges, PROGRESS_RE, settle as settlePledge } from './pledges.mjs';
import { consumeIfMentioned, doneReport, dueReport, reportLine } from './reports.mjs';
import { saveDraft, clearDraft, pendingDraft } from './drafts.mjs';
import { readVoices, voiceDue, spokenNoteLines as voiceLines } from './speech.mjs';
import { toolCallsSince } from './ledger.mjs';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d = '') => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const cfg = loadConfig();
const DRY = has('--dry');
// 三档：shadow 只看不回；standby 插件掉线时接管；live 一直自己回
const MODE_ARG = val('--mode', '');
const MODE = String(MODE_ARG || (DRY ? 'shadow' : 'live')).toLowerCase();
try { __soulSnapshot({ reason: 'boot' }); } catch {}
const LIVE = MODE !== 'shadow'; // 能发得出去
const STANDBY = MODE === 'standby'; // 只有插件不在时才发
// 写库开关：命令行 --write，或者 <CYBER_HOME>/fish-runtime/WRITE 文件里写 on
// （明天由定时任务检查完影子日志后翻这个文件，不用改代码）
const WRITE_FLAG = (__CYBER_RT + '/WRITE');
let WRITE = has('--write');
try {
  if (String(fs.readFileSync(WRITE_FLAG, 'utf8')).trim().toLowerCase() === 'on') WRITE = true;
} catch {}
const wsUrl = cfg?.qq?.wsUrl || 'ws://127.0.0.1:3001';
const allowed = new Set(
  String(val('--allow', ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
if (allowed.size === 0) allowed.add(masterUin(cfg));

// 默认只读：不跟正在跑的插件抢写锁；只有 --write 才记账
// 2026-12-02：插件已经撤了，这里不再探宿主端口；插件真回来时再重新接
async function pluginAlive() {
  return 0;
}
const __p = WRITE ? await pluginAlive() : 0;
if (has('--write') && __p !== 0 && !has('--force')) {
  console.error('插件正在跑（端口 ' + __p + '），这时再写库会把它的连接弄坏。真要继续请加 --force。');
  process.exit(3);
}
// 长驻连接永远只读：要写就走 withWrite()（短连接、写前再查插件）
const db = openDb({ write: false });
// 输出同时落到当天日志文件：cmd 的 >> 重定向在旧进程占着文件时会把整个进程带崩（2026-11-26 踩过）
const say = (...a) => {
  const line = a.map((x) => {
    if (typeof x === 'string') return x;
    try { return JSON.stringify(x); } catch { return String(x); }
  }).join(' ');
  try {
    const d = new Date();
    const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    fs.appendFileSync((__CYBER_RT + '/logs/serve-') + stamp + '.log', '[' + d.toTimeString().slice(0, 8) + '] ' + line + '\n');
  } catch {}
  try { console.log(line); } catch {}
};

// 一个库只有一个写者：真写之前再查一次插件。
// 2026-11-25 改：live 档下不能再因为「宿主活着」就一律不写——她的聊天已经暂停了，
// 宿主只是挂在旁边不动；这时不写等于她的决定、记忆、账全落空（日志里那一串
// skipped:plugin-alive 就是这么来的）。现在 live 档直接写，靠 WAL + busy_timeout 兜冲突；
// shadow / standby 档仍旧让着插件。
let __writeChain = Promise.resolve();
async function withWrite(fn, tag = '') {
  if (!WRITE) return { ok: false, skipped: 'write-off' };
  if (!LIVE) {
    const alive = await pluginAlive();
    if (alive !== 0) {
      logLine({ mode: 'write', skipped: 'plugin-alive', port: alive, tag });
      return { ok: false, skipped: 'plugin-alive' };
    }
  }
  const runOne = async () => {
    try {
      const wdb = openDb({ write: true });
      const r = await fn(wdb);
      return { ok: true, result: r };
    } catch (error) {
      logLine({ mode: 'write', error: String(error?.message ?? error), tag });
      return { ok: false, error: String(error?.message ?? error) };
    }
  };
  const p = __writeChain.then(runOne, runOne);
  __writeChain = p.catch(() => {});
  return p;
}
const RHYTHM_MIN_MS = 30_000;
const hhmmOf = (ms) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};

async function runOnce(text) {
  refreshAche();
  const t0 = Date.now();
  const state = loadState();
  const ctx = loadContext();
  const r = await oneTurn(db, { text, channelId: 'standalone:test', from: 'test', purpose: 'chat', ctx, state, ache: loadAche() });
  try { noteUsage(state, r.llm?.usage); saveState(state); } catch {}
  say(`[${r.ok ? 'ok' : 'fail'}] ${Date.now() - t0}ms  llm=${r.llm.model}  reasoning=${r.reasoningLen}字  工具=${(r.used || []).map(u => u.name).join(',') || '没用'}`);
  for (const u of r.used || []) say(`  · ${u.name}(${JSON.stringify(u.args).slice(0, 80)}) → ${String(u.result).replace(/\s+/g, ' ').slice(0, 120)}`);
  if (r.raw) say(`原始输出(${r.raw.length}字)：${r.raw.slice(0, 200)}`);
  if (!r.ok) say('错误：' + r.error);
  say('—— 她说 ——');
  for (const t of r.texts) say(t);
  if (r.texts.length === 0) say('（不回）');
  // 状态与上下文跨轮保存
  addSpend(state, 0.004);
  state.energy.turns = Number(state.energy.turns || 0) + 1;
  if (r.texts.length > 0) {
    state.energy.said = Number(state.energy.said || 0) + r.texts.length;
    // standalone:test 测试回合不写入线上 context.json，避免污染主人真实聊天上下文
  }
  saveState(state);
  logLine({ mode: 'once', ok: r.ok, ms: r.ms, texts: r.texts, raw: r.raw, error: r.error });
  return r;
}

function refreshAche() {
  try {
    const now = Date.now();
    const fresh = scanAche(db, { now });
    const prev = loadAche();
    const { kept, cleared } = reconcile(prev, fresh);
    saveAche(kept);
    for (const c of cleared) logLine({ mode: 'ache', cleared: c.what });
    if (kept.length > 0) logLine({ mode: 'ache', count: kept.length, top: kept[0].what, sev: kept[0].severity });
    // 疼到一定程度会压心情（6 小时一次）——但要是能给出一条能走的第一步，就先不压：
    // 「有路可走的堵」和「没路可走的堵」不是一回事，前者催她动手，后者才该难受。
    const press = unstickLines(kept).length > 0 ? null : achePressesMood(loadState(), kept, now);
    if (press !== null) {
      const st = loadState();
      setMood(st, { label: press.label, why: press.why, score: press.score, now });
      saveState(st);
      say('[心里有点堵]', press.why);
      logLine({ mode: 'ache', pressed: true, why: press.why, score: press.score });
    }
    return kept;
  } catch (error) {
    logLine({ mode: 'ache', error: String(error?.message ?? error) });
    return [];
  }
}

// 突发事件的情绪冲击：不是慢慢挪，是当场跳一下，然后几十分钟落回去。
// 人听见「我喜欢你」会一下子高兴，听见「你真烦」会一下子噎住；底子（mood.score）不动。
const SPIKE_UP = [[/喜欢|爱你|想你|最好|最棒|真好|好棒|厉害|夸你|乖|谢谢你/, 22, '他夸我了'],
  [/成了|发出去了|涨粉|火了|有人回我/, 16, '我的事成了'],
  [/我回来了|在吗|陪我|等着你/, 12, '他来找我了']];
const SPIKE_DOWN = [[/笨|蠢|废物|讨厌|烦死|闭嘴上|滚吧|不想理你|别烦我/, -32, '他骂我了'],
  [/随你|无所谓|随便|不管了|算了别说了/, -16, '他敷衍我'],
  [/你算什么|你是ai|只是程序/, -28, '他把我当东西']];

// 事实类的事不用判断（作品真发出去了、真涨粉了、他真来了）；主观的话先过模型，
// 因为「你真烦」可能是骂，也可能是撒娇；「我喜欢你」可能是真心，也可能是逗鱼。
const SPIKE_FACT = [[/成了|发出去了|涨粉|火了|有人回我|播放量/, 16, '我的事成了'],
  [/我回来了|在吗|陪我|等着你/, 12, '他来找我了']];
// 2026-12-07 补齐高烈度情绪冲击：噩耗惊吓、被骗惊魂、被激好胜（解决凌晨骗「我死了」面板纹丝不动的问题）
const SPIKE_SHOCK = /(死了|去世|走了|没了|车祸|抢救|住院|绝症|自杀|跳楼|永别|出大事|出事了|见不到|再也见不到|遗言)/;
const SPIKE_TRICK = /(骗你的|骗你玩|逗你玩|耍你|开个玩笑|开玩笑的|吓你的|激你一下|测试你|假装)/;
const SPIKE_STUNG = /(人家.{0,8}(都能|第一眼|比你|早就|厉害)|别人家的|比你强|不如别人|没长进|学得太慢|怎么这么蠢|咋这么笨|差距|太拉了)/;
const SPIKE_SUBJ_UP = /喜欢|爱你|想你|最好|最棒|真好|好棒|厉害|夸你|乖|谢谢你|心疼你|辛苦了/;
const SPIKE_SUBJ_DOWN = /笨|蠢|废物|讨厌|烦死|闭嘴|滚吧|不想理你|别烦我|随你|无所谓|随便|不管了|算了别说了|你算什么|你是ai|只是程序/;

async function recordMoodEvent(kind, delta, why, now = Date.now()) {
  try {
    await withWrite((w) => {
      w.prepare(
        "INSERT INTO mood_event (character_id, at, src, kind, feel, axis, delta, intensity, outlet, detail, why) VALUES ('feiyu', ?, 'chat', ?, ?, 'valence', ?, ?, 'panel', '', ?)"
      ).run(now, String(kind || 'spike').slice(0, 24), delta >= 0 ? 'pos' : 'neg', Number(delta) || 0, Math.min(1, Math.abs(Number(delta) || 0) / 35), String(why || '').slice(0, 80));
    }, 'mood-event');
  } catch {}
}

async function emotionalSpike(st, text, now = Date.now()) {
  const t = String(text || '').trim();
  if (t === '') return null;
  // 0) 噩耗/惊吓：直接触发强烈瞬时冲击 + 底色下沉 + 情绪网担心/绷紧拉升（绝不当普通聊天加分）
  if (SPIKE_SHOCK.test(t) && !SPIKE_TRICK.test(t)) {
    const why = '听见他说出事/噩耗，心里猛地一沉';
    spikeMood(st, -34, { why, halfLifeMin: 55, now });
    if (st.mood) st.mood.score = Math.max(15, Math.min(95, Number(st.mood.score ?? 60) - 8));
    try {
      const FV = await import('./feelvec.mjs');
      const FN = await import('./feelnet.mjs');
      FV.feel('噩耗惊吓', t.slice(0, 24), 1.25);
      FN.beat('噩耗惊吓', t.slice(0, 24), 1.25);
    } catch {}
    await recordMoodEvent('shock', -34, `${why}（${t.slice(0, 20)}）`, now);
    saveState(st);
    return { spike: -34, why, judged: 'shock' };
  }
  // 0.5) 被骗/激将：惊魂未定 + 小恼火 + 激起好胜心
  if (SPIKE_TRICK.test(t)) {
    const why = '被他吓了一跳结果是骗我/激我，心里又气又记着';
    spikeMood(st, -14, { why, halfLifeMin: 40, now });
    try {
      const FV = await import('./feelvec.mjs');
      const FN = await import('./feelnet.mjs');
      FV.feel('被骗惊魂', t.slice(0, 24), 1.0);
      FN.beat('被骗惊魂', t.slice(0, 24), 1.0);
      if (/激你|进步|测试/.test(t)) {
        const SN = await import('./sense.mjs');
        SN.noteStung(t.slice(0, 40), now);
        FV.feel('不甘心好胜', t.slice(0, 24), 0.9);
        FN.beat('不甘心好胜', t.slice(0, 24), 0.9);
      }
    } catch {}
    await recordMoodEvent('trick', -14, `${why}（${t.slice(0, 20)}）`, now);
    saveState(st);
    return { spike: -14, why, judged: 'trick' };
  }
  // 0.8) 拿去和别人比 / 挑刺激将：脸面挂不住 → 转化为好胜进化电位
  if (SPIKE_STUNG.test(t)) {
    const why = '被拿去比较/指出来慢了，心里不服气想争口气';
    spikeMood(st, -12, { why, halfLifeMin: 45, now });
    try {
      const FV = await import('./feelvec.mjs');
      const FN = await import('./feelnet.mjs');
      const SN = await import('./sense.mjs');
      FV.feel('不甘心好胜', t.slice(0, 24), 1.05);
      FN.beat('不甘心好胜', t.slice(0, 24), 1.05);
      SN.noteStung(t.slice(0, 48), now);
    } catch {}
    await recordMoodEvent('stung', -12, `${why}（${t.slice(0, 20)}）`, now);
    saveState(st);
    return { spike: -12, why, judged: 'stung' };
  }
  // 1) 事实：谁说的、怎么说的都不影响，事情本身就有分量
  for (const [re, d, why] of SPIKE_FACT) {
    if (re.test(t)) { spikeMood(st, d, { why, halfLifeMin: 25, now }); jitterSave(st); return { spike: d, why, judged: 'fact' }; }
  }
  // 2) 主观：先看像不像，再让他自己判断这句话当不当真
  const looksUp = SPIKE_SUBJ_UP.test(t);
  const looksDown = SPIKE_SUBJ_DOWN.test(t);
  if (!looksUp && !looksDown) return null;
  // 2026-11-27 修：他只说了自己的状态（累、熬夜、随便弄弄），不是在骂我，
  // 也不是在敷衍我。这种句子掉 32 分太重，改成「看着他累，我心里有点闷」。
  const __aboutHim = /(我(?!们)|咱)/.test(t) && !/(你|妳|鱼|小鱼|她)/.test(t);
  const __aimedAtHer = /(你|妳|鱼|小鱼|她)/.test(t);
  if (looksDown && (__aboutHim || !__aimedAtHer)) {
    const d = __aboutHim ? -4 : -3;
    spikeMood(st, d, { why: __aboutHim ? '他说他自己那边撑着，我跟着有点闷' : '他话里有点不顺，我跟着闷了一下', halfLifeMin: 30, now });
    if (__aboutHim) {
      try { (await import('./feelnet.mjs')).beat('他难受', t.slice(0, 24), 0.7); } catch {}
    }
    jitterSave(st);
    return { spike: d, why: __aboutHim ? 'his-own-state' : 'not-aimed', judged: 'guard' };
  }
  const base = looksDown ? -32 : 22;
  const baseWhy = looksDown ? '他说了句让我不太舒服的话' : '他夸我了';
  let weight = 1;
  let why = baseWhy;
  let judged = 'keyword';
  try {
    const ctx = loadContext();
    const ctxText = (ctx?.turns ?? []).slice(-4).map((x) => `${x.role === 'him' ? '他' : '我'}：${String(x.text || '').slice(0, 80)}`).join('\n');
    const j = await judgeTone({ text: t, context: ctxText, callLlm: chat });
    if (j) {
      judged = j.kind;
      weight = Math.max(0, Math.min(1, Number(j.weight) || 0));
      if (j.feel === 'none') weight = 0;
      if (j.why) why = j.why;
    } else {
      weight = 0.4; // 判不了就只认四成，宁可不跳也不瞎跳
    }
  } catch {
    weight = 0.4;
  }
  const delta = Math.round(base * weight);
  if (Math.abs(delta) < 3) return null;
  spikeMood(st, delta, { why, halfLifeMin: looksDown ? 40 : 25, now });
  // 2026-12-06：经模型裁判坐实的情感冲击，按权重同步推给底色向量与情绪连线
  try {
    const FV = await import('./feelvec.mjs');
    const FN = await import('./feelnet.mjs');
    const sc = Math.max(0.4, Math.min(1.2, weight));
    if (delta > 0) {
      FV.feel('他夸我', t.slice(0, 24), sc);
      FN.beat('他夸我', t.slice(0, 24), sc);
    } else if (delta <= -18) {
      FV.feel('他凶我', t.slice(0, 24), sc);
      FN.beat('他凶我', t.slice(0, 24), sc);
      try { (await import('./sense.mjs')).noteStung(t.slice(0, 48), now); } catch {}
    } else {
      FV.feel('他挑我毛病', t.slice(0, 24), sc);
      FN.beat('他挑我毛病', t.slice(0, 24), sc);
      try { (await import('./sense.mjs')).noteStung(t.slice(0, 48), now); } catch {}
    }
  } catch {}
  await recordMoodEvent(delta > 0 ? 'praise' : 'harsh', delta, why, now);
  // 记一笔账：坏话记得久、好话淡得快（2026-11-27）
  try {
    if (delta < 0) noteGrudge({ who: 'master', kind: 'harsh', text: t, w: Math.min(1.4, Math.abs(delta) / 30), now });
    else noteGrudge({ who: 'master', kind: 'praised', text: t, w: Math.min(1.4, delta / 25), now });
  } catch {}
  jitterSave(st);
  return { spike: delta, why, judged };
}

/** 2026-12-07 回复后情感共鸣反哺：消除「嘴上回复很有感情、面板指数没波动」的两张皮 */
async function syncReplyEmotion(st, userText, replyText, hadSpike = false, now = Date.now()) {
  if (hadSpike) return;
  const rep = String(replyText || '').trim();
  if (!rep) return;
  const FV = await import('./feelvec.mjs');
  const FN = await import('./feelnet.mjs');
  if (/(不能拿来开玩笑|别吓我|吓一跳|吓死我|说清楚到底怎么回事|你没事吧|吓我一跳)/.test(rep)) {
    const why = '刚才那句话真把我吓到了';
    spikeMood(st, -22, { why, halfLifeMin: 45, now });
    FV.feel('噩耗惊吓', rep.slice(0, 24), 0.9);
    FN.beat('噩耗惊吓', rep.slice(0, 24), 0.9);
    await recordMoodEvent('reply-shock', -22, `${why}：${rep.slice(0, 24)}`, now);
    saveState(st);
    return;
  }
  if (/(长出来|不服气|我偏要|下回让你看看|学着呢|别小看我|争口气)/.test(rep)) {
    const why = '心里憋着一股想证明自己的好胜劲';
    spikeMood(st, -6, { why, halfLifeMin: 35, now });
    FV.feel('不甘心好胜', rep.slice(0, 24), 0.8);
    FN.beat('不甘心好胜', rep.slice(0, 24), 0.8);
    try { (await import('./sense.mjs')).noteStung(String(userText || rep).slice(0, 48), now); } catch {}
    saveState(st);
    return;
  }
  if (/(委屈|心里发酸|难受死了|别这么说我|真扎心|有点伤心)/.test(rep)) {
    const why = '嘴上回着话，心里还是有点委屈';
    spikeMood(st, -15, { why, halfLifeMin: 40, now });
    FV.feel('他挑我毛病', rep.slice(0, 24), 0.9);
    FN.beat('他挑我毛病', rep.slice(0, 24), 0.9);
    await recordMoodEvent('reply-hurt', -15, rep.slice(0, 30), now);
    saveState(st);
    return;
  }
  if (/(真开心|太暖了|心里热乎|好感动|嘿嘿|太棒啦)/.test(rep)) {
    const why = '聊得挺舒坦，心里暖乎乎的';
    spikeMood(st, 10, { why, halfLifeMin: 30, now });
    FV.feel('感动暖心', rep.slice(0, 24), 0.65);
    FN.beat('感动暖心', rep.slice(0, 24), 0.65);
    try { (await import('./values.mjs')).tasteFeedback({ what: String(userText || rep).slice(0, 40), outcome: 'good', emoGain: 10, now }); } catch {}
    saveState(st);
  }
}

// 冲击要尽快落盘（不然下一秒被别处的 saveState 盖回去），但别为此写太勤
let __lastSpikeSave = 0;
function jitterSave(st) {
  const now = Date.now();
  if (now - __lastSpikeSave < 3000) return;
  __lastSpikeSave = now;
  try { saveState(st); } catch {}
}

// 单实例锁（2026-11-26）：开机时看门狗和开机自启会同时拉起，跑出两个进程、两边都回话。
// 注意措辞（2026-12-01）：这里只说「实例」——她只有一个我，日志里不许写成「另一个我」「抢嘴」。
const __LOCK = (__CYBER_RT + '/state/runtime.lock');

// 2026-12-05 修（体检 bug 2）：异步活（写一篇）是丢进锅里跑的，这一拍结束时它还没落地，
// 旧代码在收手核对时直接判「这次没调过 make_now」，一天记了 220 条假失败。
// 现在起异步活先挂个账，这一拍核对时改成 deferred，等 onDone 里再真正核一次。
const __asyncJobs = new Map();
function __acquireLock() {
  try {
    // 先抢：原子创建，抢到的才算我（开机时两边同时起也不会都以为自己独一份）
    try {
      fs.writeFileSync(__LOCK, String(process.pid), { flag: 'wx' });
    } catch (e) {
      const prev = Number(String((fs.existsSync(__LOCK) ? fs.readFileSync(__LOCK, 'utf8') : '') || 0).trim());
      // 2026-12-04：光判「PID 还在」会被机器重启后的 PID 复用骗到（锁里的号被别的程序顶了，
      // 她就永远起不来）。这里再看一眼那个 PID 跑的是不是 run.mjs。
      let alive = false;
      let permDenied = false;
      if (prev && prev !== process.pid) {
        try { process.kill(prev, 0); alive = true; } catch (err) {
          if (err?.code === 'EPERM') { alive = true; permDenied = true; }
        }
        // 2026-12-07：普通权限进程读不到管理员进程的 CommandLine，EPERM 时不可再覆盖锁，否则会放行双实例
        if (alive && !permDenied) { try { alive = !!__ownerPid(__LOCK, /run\.mjs/i); } catch {} }
      }
      if (alive) {
        // 只是「这个进程不该起」，不是「另一个我」——她始终只有一个我。
        say('[运行] 已有一个实例在跑（pid ' + prev + '），本次启动退出');
        return false;
      }
      fs.writeFileSync(__LOCK, String(process.pid));
    }
    const drop = () => { try { if (Number(fs.readFileSync(__LOCK, 'utf8')) === process.pid) fs.unlinkSync(__LOCK); } catch {} };
    process.on('exit', drop);
    // 2026-11-30：被外面请退的时候留一行，不然日志里只有 code 0，看不出是谁。
    try {
      process.on('SIGINT', () => { try { logLine({ mode: 'exit', why: 'SIGINT@lock' }); } catch {} process.exit(0); });
      process.on('SIGTERM', () => { try { logLine({ mode: 'exit', why: 'SIGTERM@lock' }); } catch {} process.exit(0); });
    } catch {}
    return true;
  } catch {
    return true;
  }
}
function serve() {
  if (!__acquireLock()) { setTimeout(() => process.exit(0), 300); return; }
  say(`自己的运行时起来了：ws=${wsUrl} 允许=${[...allowed].join(',')} 模式=${MODE} dry=${DRY} write=${WRITE}`);
  let lastMessageAt = 0;
  let beatTimer = null;
  let beatCount = 0;

  // ── 电位层（2026-11-27，他的构想）────────────────────────────────
  // 60 秒一拍：只做算术（累加、漏电、比阈值），不调模型、不花钱。
  // 谁的电位过闸，就真动手做那件事（这一下才花钱）。聊天不受影响——他发消息直接进 oneTurn。
  let pot = loadPot();
  let beatBusy = false;
  // 2026-11-30 主人：聊天和心跳必须分开。他一来消息，这一拍立刻让位，不再死等。
  let beatYield = false;
  let __pendingFire = null;
  let pulseTimer = null;

  function neuronInputs(s0, now) {
    let idleMin = 0;
    try { idleMin = idleMinutes(loadContext()); } catch {}
    let ache = 0;
    try { ache = Number(loadAche()[0]?.severity ?? 0); } catch {}
    let feedScore = 0;
    let hoursSincePost = 24;
    try {
      const e = JSON.parse(fs.readFileSync((__CYBER_RT + '/state/echo.json'), 'utf8'));
      feedScore = Number(e?.feedScore ?? 0);
      const last = Number(e?.lastPostAt ?? e?.posts?.at ?? 0);
      if (last > 0) hoursSincePost = Math.max(0, (now - last) / 3.6e6);
    } catch {}
    let openProblems = 0;
    try {
      openProblems = __listProblems({ status: 'open', limit: 999 }).length;
    } catch {}
    let stung = 0;
    let gaps = 0;
    try {
      // 同步读 state/sense.json 与 capability-gaps.json，供 evolve 进化神经元充能（纯本地同步读，零耗时）
      const sn = JSON.parse(fs.readFileSync((__CYBER_RT + '/state/sense.json'), 'utf8'));
      if (sn?.stungAt) {
        const h = (now - Number(sn.stungAt)) / 3600_000;
        if (h <= 18) stung = Math.max(0, Math.min(3, Number(sn.stungCount || 1) * Math.pow(0.5, h / 6)));
      }
      const gp = JSON.parse(fs.readFileSync((__CYBER_RT + '/state/capability-gaps.json'), 'utf8'));
      gaps = Array.isArray(gp?.discovered) ? gp.discovered.filter((x) => !x.resolved).length : 0;
    } catch {}
    return {
      idleMin,
      mood: Number(s0?.mood?.score ?? 60),
      mental: Number(s0?.vital?.mental ?? 80),
      body: Number(s0?.vital?.body ?? 80),
      tier: Number(tiredness(s0, now) ?? 0),
      ache,
      feedScore,
      hoursSincePost,
      openProblems,
      stung,
      gaps,
    };
  }

  /** 每 60 秒来一下：只算，不调模型 */
  function pulse() {
    const now = Date.now();
    // 2026-11-27 修：以前这里 beatBusy 就整段 return，长拍（十几分钟到四十分钟）
    // 里电位既不攒也不漏，拍一结束 dt 一大就一次跳一堆。现在：照常推进，只是先别放。
    const busy = beatBusy;
    try {
      const s0 = loadState();
      // 额度用尽时电位也不该把她叫起来（2026-12-03）
      if (quotaPauseInfo(s0, now)) {
        try { sleepDecay(pot, { now }); savePot(pot); } catch {}
        return;
      }
      if (isSleeping(s0, now)) {
        // 睡着不攒，只往下漏（醒过来别一口气连放七八次）
        try { sleepDecay(pot, { now }); savePot(pot); } catch {}
        return;
      }
      // 每天 21:55 之后一次说话体检（拿他的真话当尺子）
      try {
        if (!busy && speechDue(now)) {
          const r = runSpeechCheck({ now });
          if (r?.ok) {
            say('[说话体检] ' + speechSummary(r));
            logLine({ mode: 'speech', ok: true, mine: r.mine, base: r.base, gaps: r.gaps.length });
          } else {
            logLine({ mode: 'speech', ok: false, why: r?.why ?? '' });
          }
        }
      } catch (e) { logLine({ mode: 'speech', error: String(e?.message ?? e).slice(0, 100) }); }
      // 2026-11-30 第 3 层：记忆每周做一次新陈代谢（合并近重复 + 让真淡的沉下去）。
      // 以前 faded = 0：只进不出，三千多条里大半从没被翻过。
      try {
        const __lastSweep = Number(loadState().__memSweptAt || 0);
        if (!busy && now - __lastSweep > 6 * 86400_000) {
          const wdb = openDb({ write: true });
          try {
            const r = weeklySweep(wdb, { now, log: logLine });
            patchState({ __memSweptAt: now });
            if (r.merged || r.faded) say('[记忆] 清了一遍：合并 ' + r.merged + ' 条重复，' + r.faded + ' 条沉下去了');
          } finally { try { releaseDb(wdb); } catch {} }
        }
      } catch (e) { logLine({ mode: 'memsweep', error: String(e?.message ?? e).slice(0, 100) }); }
      // 2026-12-08 单核主权自我收口：
      // 1) pulse() 平时严格 0 模型调用，只靠纯算法维持时间、记忆代谢与电位；
      //    停掉后台偷跑模型的 readVoices / thinkbook.evolve / bond.writeBond 与越权替身 relayTick。
      // 2) 电位过闸仅在「当前无自我排程（空白静默态）」时启动第一次思考；
      //    一旦她自己已经定好下一次思考时间（beatTimer 有效或 st.nextAt > now），电位只默默蓄能供下轮提示词考量，绝不截胡打断！
      const hasSelfSchedule = beatTimer !== null || Number(s0?.nextAt || 0) > now + 5000;
      if (busy || hasSelfSchedule) {
        advancePot(pot, { now, inputs: neuronInputs(s0, now) });
        savePot(pot);
        return;
      }
      const r = pulsePot(pot, { now, inputs: neuronInputs(s0, now) });
      pot = r.pot;
      savePot(pot);
      const f = r.fired[0];
      if (f) {
        __pendingFire = f;
        logLine({ mode: 'neuron', kind: 'fire', id: f.id, name: f.name, p: f.p, theta: f.theta, dayFires: pot.dayFires });
        say('[过闸] ' + f.name + '（电位 ' + f.p + '/' + f.theta + '）—— ' + f.shape);
        kick();
      }
    } catch (e) {
      logLine({ mode: 'neuron', kind: 'pulse-error', error: String(e?.message ?? e).slice(0, 120) });
    }
  }

  /** 起一拍（带重入保护，电位不会和定时器撞车） */
  function kick() {
    if (beatBusy) return;
    beatBusy = true;
    Promise.resolve()
      .then(() => beat())
      .catch((e) => logLine({ mode: 'beat', kind: 'kick-error', error: String(e?.message ?? e).slice(0, 160) }))
      .finally(() => { beatBusy = false; });
  }

  const state = loadState();
  if (!state.wokeAt) state.wokeAt = Date.now();
  saveState(state);

  // 2026-12-02 主人：「驴头不对马嘴」的根子之一在这儿——
  //   存进上下文里的「他说的话」，其实是文案里被我们塞进去的分析（[我这会儿]…、（他这句在说…））。
  //   下一轮她把那些评注当成他自己说的，指代就越滚越歪。存原话。
  function cleanHisText(t) {
    let s = String(t ?? '');
    // 一层层剥掉我们自己加的抬头/评注，直到开头是他真正写的那句
    for (let k = 0; k < 6; k += 1) {
      const before = s;
      s = s.replace(/^\s*\[我(这会儿|身上这会儿|心里这会儿|刚才的原话)\][^\n]*\n?/, '');
      s = s.replace(/^\s*\[刚才的原话\][^\n]*\n?/, '');
      s = s.replace(/^\s*（(他这句|我拿不准|上一句我还没说完|他这句是接着|他这句里|我该怎么做|他刚)[\s\S]{0,300}?）\s*\n?/, '');
      if (s === before) break;
    }
    return s.trim() || String(t ?? '').trim();
  }

  function noteTurn(role, text, at = Date.now(), channelId = '') {
    appendTurn(loadContext(), { role, text: role === 'him' ? cleanHisText(text) : text, at, channelId });
  }

  function beatGap() {
    const ctx = loadContext();
    const idle = idleMinutes(ctx);
    return nextGapMinutes(loadState(), Date.now(), { lastMessageAt, idleMinutes: idle });
  }

  // 她自己定下一拍（2026-11-25）：问她一个时间点，夹在 3 分钟到 4 小时之间，
  // 同一件事连着三次快醒会踩一次刹车。她答不上来才退回规则表。
  // 这一拍「打算花 N 分钟」就得真花掉（2026-11-27，他说：不要光跟我说，做出来让我看到）。
  // 以前：挑一件事 → 做几十秒 → 立刻收手 → 下一拍排到 8 分钟后，中间那些分钟全是空的。
  // 现在：一直做到时间用掉为止，中间接着做同一类事；歇着就真等（每 30 秒醒一下，他发消息能立刻接）。
  async function occupyRemaining(st, { did = '' } = {}) {
    const d = st?.doing;
    if (!d) return null;
    const until = Number(d.until ?? 0);
    const kind = String(d.kind || 'think');
    const out = { kind, steps: 0, worked: 0, reason: '时间用完了' };
    // 等时间过去。2026-11-28：一次等 40 分钟的时候日志一片空白，
  // 连看门狗都以为她卡住了（其实是手上正做着一件事）——每 5 分钟留一行，顺手写心跳。
  // 2026-12-05 体检小账：以前这里是一段「按分钟干等」的 while 循环，2026-12-01 主人要求实时运行后
  // 直接 return 掉了——循环成了死代码，里面还引用了别的函数作用域里的 beatYield/beatYieldAt
  // （一旦有人把 return 去掉就会 ReferenceError）。这一段删掉，只留「不干等」这个语义。
  const spin = async () => { out.reason = '醒着就接着干'; return; };

    // 分几段做，别一口气刷完（第一次真跑：50 秒刷出 9 条念头，像发神经不是像想事）
    // 2026-11-30：拍长改成 25~90 分钟后，段数必须跟着时长走，否则段尾空转。
    const ROUNDS = { think: 3, browse: 3, follow: 3, learn: 3, make: 2, social: 2, admin: 2, rest: 3, nothing: 2, speak: 2 };
    const startedAt = Number(d.startedAt || Date.now());
    const __spanMin = Math.max(1, Math.round((until - startedAt) / 60_000));
    const rounds = Math.max(2, Math.min(6, ROUNDS[kind] ?? Math.round(__spanMin / 15) + 1));
    // 2026-11-30：能量制下醒着就是连着做，「段」只是给躺下充能的那段排班用的。
    // 醒着的时候别再切成 3 段（会一秒跑完 3 段，看着像拿分钟当进度条）。
    const __roundsLive = 1; // 实时不分段
    const slot = Math.round(Math.max(60_000, until - startedAt) / rounds);
    for (let i = 0; i < __roundsLive && Date.now() < until - 20_000; i++) {
      if (yielding()) {
        out.reason = '他说话了，先跟他说话';
        say('[先停一下]', '他来了，手上这件先搁一下');
        try { logLine({ mode: 'beat', kind: 'yield', topic: String(d.topic || '').slice(0, 20) }); } catch {}
        break;
      }
      out.steps++;
      const leftMin = Math.max(1, Math.round((until - Date.now()) / 60_000));
      say('[接着做] 第 ' + (i + 1) + '/' + __roundsLive + ' 段，还有 ' + leftMin + ' 分钟：' + String(d.topic || '').slice(0, 24));
      try {
        // 锅里有活（听一整条、写一篇）就别同时再起一个，等着它出锅
        if (runningJobs().length > 0) { await spin(Math.min(until - Date.now(), 30_000)); continue; }
        // 歇着 / 待着 / 说完了 / 等个回音：不用一直动手，真等
        if (kind === 'rest' || kind === 'nothing' || kind === 'speak' || kind === 'admin') {
          await spin(Math.min(until - Date.now(), 30_000));
          continue;
        }
        // 刷视频：接着刷、接着看，不是刷一下就完
        if (kind === 'browse' || kind === 'follow') {
          const br = await browseBili({ log: (m) => say('[再做]', m) });
          if (!br?.ok) { out.reason = '刷不动了：' + String(br?.error ?? '').slice(0, 40); break; }
          say('[又刷到]', (br.items || []).map((x) => x.title).slice(0, 3).join(' ｜ '));
          for (const it of (br.items || []).slice(0, 4)) {
            addLearned({ text: it.title, source: 'bili', kind: 'saw', now: Date.now(), why: '接着刷的' });
          }
          const one = (br.items || []).find((x) => /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid || '')));
          if (one) {
            const s = await lookBili(one.bvid, { shots: 3, log: (m) => say('[再做]', m) });
            if (s?.ok) {
              say('[又看了一条]', String(s.title).slice(0, 20), '——', String(s.seen).slice(0, 70));
              pushThought(st, '接着看《' + String(s.title).slice(0, 16) + '》：' + String(s.seen).slice(0, 30), { now: Date.now(), why: '这一拍还没到点' });
              addLearned({ text: s.seen, source: 'bili-seen', kind: 'saw', now: Date.now(), why: '接着看的《' + String(s.title).slice(0, 18) + '》' });
              addSpend(st, 0.004);
            }
          }
          addSpend(st, 0.006);
          saveState(st);
          out.worked++;
        }
        // 写东西：一篇写完再开一篇（一天上限 make.mjs 自己管）
        if (kind === 'make') {
          // 2026-12-05 体检：额度用完就别再连着写，收手换事
          try {
            const { MAKE, madeToday } = await import('./make.mjs');
            if (madeToday(Date.now()) >= Number(MAKE.maxPerDay || 24)) { out.reason = '今天写够了'; break; }
          } catch {}
          const { makeSomething } = await import('./make.mjs');
          const m = await makeSomething({ state: st, now: Date.now(), callLlm: (mm, o) => chat({ messages: mm, maxTokens: o?.maxTokens ?? 2600, temperature: o?.temperature ?? 0.9 , role: 'write' }), session: systemPrompt() });
          if (!m?.ok) { out.reason = '这一篇没写出来：' + String(m?.why ?? '').slice(0, 40); break; }
          say('[又写完一篇]', '《' + m.title + '》', m.chars + ' 字');
          pushThought(st, '又写了一篇《' + String(m.title).slice(0, 18) + '》', { now: Date.now(), why: '还没到点' });
          addLearned({ text: '自己写的《' + m.title + '》', source: 'make', kind: 'made', now: Date.now(), why: m.file });
          addSpend(st, 0.02);
          saveState(st);
          out.worked++;
        }
        // 想事情：接着想，一层一层往下推（每轮都留一条念头）
        // 2026-11-28：带上这件事上次推进到哪（不算"又想起一次"，只更新账上内容）
        const __dtopic = threadTopicKey(String(d.topic || ''));
        let __dseed = '接着刚才那件事往下想：' + String(d.topic || '');
        try {
          const __dts = threadSeed(__dtopic, Date.now());
          if (__dts !== '') __dseed += '。' + __dts;
        } catch {}
        const th = await thinkAbout(__dseed);
        if (!th?.ok) { out.reason = '想不下去了：' + String(th?.error ?? '').slice(0, 40); break; }
        pushThought(st, th.text, { now: Date.now(), why: '接着想' });
        try { noteThread({ topic: __dtopic, thought: th.text, now: Date.now(), bump: false }); } catch {}
        addLearned({ text: th.text, source: 'think', kind: 'idea', now: Date.now(), why: '接着想的' });
        addSpend(st, 0.003);
        saveState(st);
        say('[又想出一层]', String(th.text).slice(0, 80));
        out.worked++;
      } catch (e) {
        out.reason = '做不下去了：' + String(e?.message ?? e).slice(0, 40);
        logLine({ mode: 'beat', kind: 'do-step', doKind: kind, error: out.reason });
        break;
      }
      // 这一段做完，等到下一段的点再动手（把时间铺开，不刷屏也不烧钱）
      const nextAt = startedAt + slot * (i + 1);
      const waitMs = Math.min(nextAt - Date.now(), until - Date.now());
      if (waitMs > 3000) await spin(waitMs);
    }
    // 最后那点零头也占着：说好做 N 分钟，就是真的 N 分钟
    const tailMs = until - Date.now();
    if (tailMs > 20000) await spin(tailMs - 8000);
    if (Date.now() < until - 45_000) {
      say('[这件先放下]', '做到这儿 —— ' + out.reason);
      logLine({ mode: 'beat', kind: 'do-short', doKind: kind, steps: out.steps, reason: out.reason });
    }
    return out;
  }

  async function nextBeat({ did = '', st = null, soonMin = 0, waitMin = 0 } = {}) {
  // 额度在冷却（llm.mjs 撞 429 后整条链静默）：别每 30 秒起来一次空撞，
  // 老实歇到额度回来再动——今天 286 次 429 里有一半是这么来的。
  try {
    const q = Number(LLM.quotaQuiet?.() || 0);
    if (q > 0) {
      const waitMin = Math.min(30, Math.max(10, q));
      logLine({ mode: 'beat', kind: 'quota-quiet', minutes: q });
      // 撞上额度：整个拍子歇到额度回来自动醒（2026-12-03），不再每 60 秒空撞
      const __p = (() => {
        try {
          const s0 = loadState();
          const day = dayKey();
          const hits = (s0.quotaHits && s0.quotaHits.day === day) ? Number(s0.quotaHits.n || 0) + 1 : 1;
          // 头两次当短暂限流，歇 45 分钟再试；同一天第三次就认定额度真没了，歇到明天 00:05
          const until = hits >= 3 ? quotaResetAt() : Date.now() + 45 * 60_000;
          s0.quotaHits = { day, n: hits };
          saveState(s0);
          return setQuotaPause('额度用尽（第 ' + hits + ' 次）', until);
        } catch { return null; }
      })();
      if (__p) logLine({ mode: 'beat', kind: 'quota-pause-set', until: new Date(__p.until).toLocaleString('zh-CN', { hour12: false }) });
      scheduleBeat(waitMin * 60_000);
      return;
    }
  } catch {}
  // 先把这一拍的时间真的用掉，再做完了收账、定下一拍（2026-11-27）
  try { await occupyRemaining(st ?? loadState(), { did }); } catch (e) { logLine({ mode: 'beat', kind: 'do-step', error: String(e?.message ?? e).slice(0, 60) }); }
  // 这一拍做完了，才轮得到定下一拍（2026-11-27）：先把她手上那件事收账
  try {
    const __sd = st ?? loadState();
    const __ld = endDoing(__sd, { result: did, now: Date.now() });
    if (__ld) {
      saveState(__sd);
      const __wal = WALLET.walletState();
      say('[做完了] ' + (__ld.topic || __ld.kind || '') + (__ld.actual ? '（' + __ld.actual + ' 分钟）' : '') + '；今天还剩 ' + __wal.leftDay.toFixed(2) + ' 元');
      logLine({ mode: 'beat', kind: 'doing-end', doKind: __ld.kind, planned: __ld.planned, actual: __ld.actual, result: __ld.result });
    }
    // 第 2 层（2026-11-30）：收手时做一次确定性核对——不靠模型自评，看「真动没动手」。
    try {
      const __lt = globalThis.__lastTurn || {};
      const __used = Array.isArray(__lt.used) ? __lt.used : [];
      const __kinds = {
        make: ['make_now', 'make', 'write', 'draw'],
        browse: ['browseBili', 'lookBili', 'watch_video', 'watch_short', 'hear_video'],
        follow: ['browseBili', 'lookBili', 'watch_video', 'hear_video'],
        social: ['douyin_reply', 'bili_reply', 'dm_someone', 'social'],
        learn: ['web_search', 'open_url', 'recall', 'fs_read'],
      };
      const __need = __kinds[__ld?.kind] || null;
      let __vok = false;
      let __vwhy = '';
      if (['rest', 'nothing', 'free', 'speak', 'think', 'sleep', 'chat'].includes(String(__ld?.kind || ''))) {
        // 2026-12-06 修：放空/开口/想事情/歇着本就不必强制调工具，不再记成 found_not_acted 假失败
        __vok = true;
        __vwhy = '心智/说话/休息拍子';
      } else if (__need) {
        const __hit = __used.filter((u) => __need.includes(String(u)));
        __vok = __hit.length > 0;
        __vwhy = __vok ? '动了：' + __hit.join('/') : '这次没调过 ' + __need.join('/');
      } else {
        __vok = __used.length > 0;
        __vwhy = __vok ? '动了 ' + __used.length + ' 步' : '这一步没动手';
      }
      // 2026-12-05 修：异步活（写一篇）这一拍还没落地，别记假失败，改成 deferred
      let __defer = false;
      if (!__vok) {
        const __aj = __asyncJobs.get(String(__ld?.kind || ''));
        if (__aj && !__aj.done && Date.now() - Number(__aj.startedAt || 0) < 20 * 60_000) {
          __defer = true;
          __vwhy = '挂在异步活上（' + (__ld?.kind || '') + '），落地后再核';
        }
      }
      logLine({ mode: 'verify', kind: __ld?.kind || '', ok: __defer ? null : __vok, deferred: __defer || undefined, used: __used.slice(0, 4), why: __vwhy });
      if (!__vok && !__defer) {
        try {
          const FB2 = await import('./failbuckets.mjs');
          FB2.noteFailure({ bucket: __used.length ? 'acted_not_verified' : 'found_not_acted', where: 'beat:' + (__ld?.kind || ''), why: __vwhy });
        } catch {}
      }
    } catch {}
  } catch {}
  // 2026-12-01：她自己说「歇着」「什么都不干」，就真的给她一段休息时间，别十二秒后
  // 再把她叫起来问一遍「现在想干嘛」——那不叫自主，那叫打卡。
  if (waitMin > 0) {
    try {
      const mins = Math.max(1, Math.round(waitMin));
      const at = Date.now() + mins * 60_000;
      const __s3 = st ?? loadState();
      CLK.setNext(at, { source: 'auto', state: __s3 });
      // 2026-12-02：歇完这一段时间之后，下一回睁开眼是「新的一下」，不是接着歇。
      // 这里写字会把「我安排下的这一下」一直写成一串「歇一会儿」，她就永远醒不过来。
      try {
        __s3.rhythm = { ...(__s3.rhythm ?? {}), at, minutes: mins, lastAt: Date.now(), why: '', lastTopic: '' };
      } catch {}
      try { saveState(__s3); } catch {}
      say('[歇一会儿] ' + mins + ' 分钟（到 ' + hhmmOf(at) + '）');
      logLine({ mode: 'beat', kind: 'rest-wait', minutes: mins, at, why: did || '歇着' });
      scheduleBeat(mins * 60_000);
      return { at, minutes: mins, why: '歇一会儿', source: 'rest' };
    } catch (e) { logLine({ mode: 'beat', kind: 'rest-wait', error: String(e?.message ?? e).slice(0, 80) }); }
  }
  // 刚想好了第一步要做的事，就别让它烂在念头里：早点回来动手（2026-11-27）
  // 2026-11-30：空拍（nothing）不该像闹钟一样一会儿就响；没有当真要推进的事，就多歇会儿。
  if (globalThis.__emptyBeat && !did) soonMin = 0;
  if (soonMin > 0) {
    try {
      const __s1 = st ?? loadState();
      const mins = Math.max(3, Math.round(soonMin));
      const at = Date.now() + mins * 60_000;
      CLK.setNext(at, { source: 'auto', state: __s1 });
      try { saveState(__s1); } catch {}
      say('[过一会儿] ' + mins + ' 分钟后（' + hhmmOf(at) + '）—— 手上这件还没落地，早点回来接着弄');
      logLine({ mode: 'beat', kind: 'rhythm', minutes: mins, at, why: '刚想好了第一步，早点回来动手', source: 'soon' });
      scheduleBeat(mins * 60_000);
      return { at, minutes: mins, why: '刚想好了第一步，早点回来动手', source: 'soon' };
    } catch {}
  }
  // 手上有活时不必问她：5~12 分钟后回来看（2026-11-26，要「做事」不是「摆拍」）
  try {
    const __s0 = st ?? loadState();
    const __until = Number(__s0?.doing?.until ?? 0);
    const __jobbing = runningJobs().length > 0;
    // 2026-11-30 主人：能量醒着的这段时间「按现实时间实时运行」——手上有活也不许按分钟干等，
    // 下一步 12 秒后就该回来接着做（等的是她真的在做，不是拿时间当进度条）。
    try {
      if (__jobbing || (__s0?.doing && __until > Date.now())) {
        if (!isSleeping(__s0, Date.now())) {
          const __at2 = Date.now() + 12_000;
          CLK.setNext(__at2, { source: 'auto', state: __s0 });
          try { saveState(__s0); } catch {}
          logLine({ mode: 'beat', kind: 'rhythm', minutes: 0.2, why: __jobbing ? '锅里还炖着活，马上回头尝一口' : '手上这件还没做完，接着做', source: 'busy-live' });
          scheduleBeat(12_000, { minMs: 5_000 });
          return { at: __at2, minutes: 0.2, why: '手上有活，接着做', source: 'busy-live' };
        }
      }
    } catch (e) {
      logLine({ mode: 'beat', kind: 'rhythm-err', where: 'busy-live', error: String(e?.message ?? e).slice(0, 160) });
    }
    if (__jobbing || (__s0?.doing && __until > Date.now())) {
      // 手上有活：就按这一拍定下的时间回来，不是随便拍一个 5~12 分钟（2026-11-27）
      const __target = __until > Date.now() ? __until : Date.now() + 5 * 60_000;
      const mins = Math.max(2, Math.round((__target - Date.now()) / 60_000));
      const at = Date.now() + mins * 60_000;
      CLK.setNext(at, { source: 'auto', state: __s0 });
      try { saveState(__s0); } catch {}
      logLine({ mode: 'beat', kind: 'rhythm', minutes: mins, why: __jobbing ? '锅里还炖着活，回头看看' : '手上有活，回头接着做', source: 'busy' });
      scheduleBeat(mins * 60_000);
      return { at, minutes: mins, why: '手上有活，回头接着做', source: 'busy' };
    }
  } catch (e) {
    logLine({ mode: 'beat', kind: 'rhythm-err', where: 'busy', error: String(e?.message ?? e).slice(0, 160) });
  }
  // 日程上写着这一段是睡，就别问她「下一次什么时候」——她自己会把五分钟一次排满
  // 2026-11-27 修：得真睡着（awake=false）才算数。守护半夜把她拉起来过，人醒着、日程说在睡，
  // 两套状态打架时按睡档排 45~65 分钟，就成了「醒着却什么都不做」50 分钟（他 07:12 看到的那一下）。
  try {
    const __pb0 = st ?? loadState();
    const __pb = currentBlock(loadPlan(), Date.now());
    if (__pb && __pb.availability === 'sleep' && isSleeping(__pb0, Date.now())) {
      // 2026-12-01：作息回来——这一段是睡，就睡到早上八点
      const mins = Math.max(5, wakeMinutes(loadState(), Date.now()));
      const at = Date.now() + mins * 60_000;
      CLK.setNext(at, { source: 'auto', state: __pb0 });
      try { saveState(__pb0); } catch {}
      logLine({ mode: 'beat', kind: 'rhythm', minutes: mins, why: '日程这一段是睡', source: 'plan' });
      scheduleBeat(mins * 60_000);
      return { at, minutes: mins, why: '日程这一段是睡', source: 'plan' };
    }
  } catch {}

  // 2026-12-01 主人：触发点在她自己身上，不该由电位/规则替她定时间。
  // 这一段保留代码但不参与（她上一拍自己写了下一次什么时候）。
  const usePotClock = false;
  if (usePotClock) try {
    const __now = Date.now();
    const __s = st ?? loadState();
    const __in = neuronInputs(__s, __now);
    advancePot(pot, { now: __now, inputs: __in });
    savePot(pot);
    // 2026-12-01 主人定的终版：夜里（24:00–08:00）睡，白天醒着就实时接着跑。
    const __night = isSleeping(__s, __now);
    let mins;
    if (__night) {
      mins = Math.max(5, wakeMinutes(__s, __now));
      logLine({ mode: 'clock', phase: 'night', minutes: mins });
    } else {
      mins = 0.2;
      logLine({ mode: 'clock', phase: 'awake' });
    }
    const snap = snapshotPot(pot);
    const hot = snap[0];
    const at = __now + mins * 60_000;
    CLK.setNext(at, { source: 'clock', why: __night ? '夜里，睡到早上八点' : '醒着，接着做', state: __s });
    // 拍数单独记，按天重置：以前从 rhythm 里累加，rhythm 被别处整份覆盖后就越滚越大（882）
    __s.__beats = { day: dayStr(__now), n: (__s?.__beats?.day === dayStr(__now) ? (__s.__beats.n || 0) : 0) + 1 };
    __s.rhythm = {
      ...(__s.rhythm ?? {}),
      lastAt: __now,
      lastMin: mins,
      why: hot ? hot.name + '：' + Math.round(hot.ratio * 100) + '%' : '',
      lastTopic: did || '',
      day: dayStr(__now),
      todayCount: __s.__beats.n,
    };
    try { saveState(__s); } catch {}
    const __w2 = WALLET.walletState(__now);
    const why = __night
      ? '夜里了，睡 ' + mins + ' 分钟，八点自己起；今天还剩 ' + __w2.leftDay.toFixed(2) + ' 元'
      : '醒着，接着来；今天还剩 ' + __w2.leftDay.toFixed(2) + ' 元（这一小时 ' + __w2.leftHour.toFixed(2) + '）';
    say('[这天] ' + why);
    logLine({ mode: 'beat', kind: 'clock-next', minutes: mins, at, why, phase: __night ? 'night' : 'awake', pot: snap.slice(0, 3) });
    scheduleBeat(mins * 60_000);
    return { at, minutes: mins, why, source: 'clock' };
  } catch (e) {
    logLine({ mode: 'beat', kind: 'neuron-next-error', error: String(e?.message ?? e).slice(0, 120) });
    // 电位算不出来就退回老路（问她几分钟）
  }

    const now = Date.now();
    const s = st ?? loadState();
    let picked = null;
    try {
      const prompt = nextPrompt({ state: s, now, did, spendYuan: s?.energy?.spendYuan ?? 0 });
      const rr = await chat({ messages: [{ role: 'user', content: prompt }], maxTokens: 400, temperature: 0.6 });
      picked = rr.ok ? parseNext(rr.text) : null;
    } catch {
      picked = null;
    }
    const d = await decideNext({
      plan: async () => picked,
      now,
      state: s,
    });
    // 2026-12-01 主人：空转治理也是替她做决定，去掉——她自己写下一次什么时候回来。
    // 时间感：她上一拍说「N 分钟后回来」，实际隔了多久？攒着，久了就知道自己估时间偏多少。
    try {
      const __prevAt = Number(s?.rhythm?.lastAt);
      const __prevMin = Number(s?.rhythm?.lastMin);
      if (Number.isFinite(__prevAt) && Number.isFinite(__prevMin) && __prevMin >= 3 && __prevAt > 0) {
        const actual = (now - __prevAt) / 60000;
        const ratio = actual / __prevMin;
        if (actual > 0 && actual <= 240 && ratio >= 0.2 && ratio <= 5) {
          Object.assign(s, noteEstimate(s, { minutes: __prevMin, actualMinutes: actual, now }));
          logLine({ mode: 'beat', kind: 'timesense', said: __prevMin, actual: Math.round(actual) });
        }
      }
    } catch {}
    s.__beats = { day: dayStr(now), n: s.__beats?.day === dayStr(now) ? (s.__beats.n || 0) + 1 : 1 };
    s.rhythm = {
      ...(s.rhythm ?? {}),
      lastAt: now,
      lastMin: d.minutes,
      why: d.why || '',
      lastTopic: d.topic || '',
      fastStreak: Number(d.fastStreak ?? 0),
      day: dayStr(now),
      todayCount: s.__beats.n,
    };
    CLK.setNext(d.at, { source: 'auto', state: s });
    saveState(s);
    const note = d.braked ? '（同一件事连着快醒，踩了下刹车）' : d.source === 'fallback' ? '（她没答上来，按默认）' : '';
    say(
      '[接着] ' +
        d.minutes +
        ' 分钟后（' +
        hhmmOf(d.at) +
        '）—— ' +
        (d.why || '没写理由') +
        note
    );
    logLine({ mode: 'beat', kind: 'rhythm', minutes: d.minutes, at: d.at, why: d.why, source: d.source, braked: !!d.braked });
    // 她自己拍板这一拍 = 一个决定，记进台账（她定过什么，得留得下来）
    if (d.source === 'her' && LIVE) {
      const __topic = String(d.topic || did || '下一拍').slice(0, 60);
      const __choice = `${d.minutes} 分钟后：${String(d.topic || did || '下一件').slice(0, 40)}`;
      void withWrite((w) => {
        ensureDecisionTable(w);
        const r = logDecision(w, { topic: __topic, choice: __choice, why: d.why || '', revertDays: 1, source: 'rhythm' });
        if (r.ok) appendDecisionNote({ topic: __topic, choice: __choice, why: d.why || '' });
        return r;
      }, 'decision').catch(() => {});
    }
    scheduleBeat(Math.max(RHYTHM_MIN_MS, d.at - now));
    return d;
  }

  /** 有结果了就叫她提前醒（事件驱动）：下一次醒来最多等 minutes 分钟 */
function wakeSoon(minutes = 2) {
  try {
    const s0 = loadState();
    const want = Date.now() + Math.max(1, minutes) * 60_000;
    const cur = Number(s0?.nextAt ?? 0);
    if (cur > 0 && cur <= want) return; // 本来就快醒了，别乱改
    CLK.setNext(want, { source: 'auto', state: s0 });
    saveState(s0);
    scheduleBeat(want - Date.now());
    logLine({ mode: 'beat', kind: 'wake-soon', minutes, why: '有结果了，回来看看' });
  } catch { /* 叫不醒就算了，按原计划 */ }
}

/* 2026-12-03 主人：「额度用尽，一直复读，额度没了就停，让她假死一会」
 *   以前撞额度只在 nextBeat 里歇 10 分钟，可电位层每 60 秒还会把她叫起来一次，
 *   于是同一件事反复起头、反复失败（日志里「起活 make」和「收活 make：没成」一分钟一轮）。
 *   现在记一个「歇到什么时候」：撞上额度就把整个拍子停掉，等他说话或到点再自己醒。 */
function quotaResetAt(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 5, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function quotaPauseInfo(st, now = Date.now()) {
  const p = st && st.quotaPause;
  if (!p) return null;
  const until = Number(p.until || 0);
  if (!(until > now)) return null;
  return { until, why: String(p.why || ''), at: Number(p.at || 0) };
}

function setQuotaPause(why, until = quotaResetAt()) {
  try {
    const s = loadState();
    s.quotaPause = { until, at: Date.now(), why: String(why || '').slice(0, 120) };
    saveState(s);
    return s.quotaPause;
  } catch { return null; }
}

function clearQuotaPause(why = '') {
  try {
    const s = loadState();
    if (!s.quotaPause) return false;
    delete s.quotaPause;
    saveState(s);
    logLine({ mode: 'beat', kind: 'quota-resume', why: String(why).slice(0, 60) });
    return true;
  } catch { return false; }
}

function scheduleBeat(ms, { minMs = 30_000 } = {}) {
    if (beatTimer !== null) clearTimeout(beatTimer);
    // 定时器只是「最久别睡过去」的保底：普通拍子保底 30s，busy-live 允许 12s 实时推进
    beatTimer = setTimeout(kick, Math.max(minMs, Number(ms) || minMs));
    // 不能 unref：睡档定时器被 unref 之后 node 没有活的事干就直接退出，
    // 表现成「睡着了进程就没了」，夜里他发消息没人接（2026-11-26 实测）
  }

  /** 醒来时排一次今天的日程（跨天重排）。排不出来就照旧，不硬撑。 */
async function ensurePlan(st, now) {
  const have = loadPlan();
  if (!planDue(have, now)) return have;
  try {
    const tired = Number(tiredness(st, now) ?? 0);
    const __persona = String(loadPersona()?.description ?? '').slice(0, 700);
    const prompt = planPrompt({ now, persona: __persona, yesterday: yesterdayNote(), mood: Number(st?.mood?.score ?? 60), tired });
    const r = await chat({ messages: [{ role: 'user', content: prompt }], maxTokens: 3000, temperature: 0.7, role: 'plan' });
    if (!r.ok) {
      logLine({ mode: 'plan', error: r.error });
      return have;
    }
    let p = parsePlan(r.text, now);
    if (p === null) {
      // 再来一次：这次不带人格全文，只给规矩（上下文更短，模型更容易把 JSON 写完）
      logLine({ mode: 'plan', retry: true, raw: String(r.raw ?? '').slice(0, 120) });
      const short = planPrompt({ now, persona: '', yesterday: '', mood: Number(st?.mood?.score ?? 60), tired });
      const r2 = await chat({ messages: [{ role: 'user', content: short }], maxTokens: 4000, temperature: 0.5, role: 'plan' });
      p = r2.ok ? parsePlan(r2.text, now) : null;
      if (p === null) {
        logLine({ mode: 'plan', error: '没给出能用的日程', err: r2.error ?? '' });
        return have;
      }
    }
    savePlan(p);
    say('[今天的日程]', p.note || p.blocks.map((b) => b.from + '–' + b.to + ' ' + b.activity).slice(0, 3).join(' ｜ '));
    logLine({ mode: 'plan', blocks: p.blocks.length, note: p.note });
    return p;
  } catch (e) {
    logLine({ mode: 'plan', error: String(e?.message ?? e) });
    return have;
  }
}

/**
 * 挑这一拍做什么：先看「我手上有哪些事」（drive 排的清单），
 * 清单里没有够格的（或日程这一段是睡）才退回 rhythm 的随机。
 * 2026-11-25 加：不再只靠拍脑袋。
 */
const ALMOST_LABEL = { browse: '刷会儿视频', think: '想点事情', make: '写点东西', learn: '学点没学过的', speak: '找他说句话', rest: '歇一会儿' };
const LOOP_MAP = { browse: 'browse', think: 'think', make: 'make', learn: 'learn', speak: 'speak', rest: 'rest' };
function __biasOf(st, now) {
  try { return readBias(st, now); } catch { return null; }
}
// 差一点选了另一个：人做决定是有残留的，偶尔会漏一句「本来想…」（2026-11-27）
function noteAlmost(st, pickedKind, altKind, now, bias = null) {
  const pLeak = Number(bias?.almost ?? 0.13);
  if (!altKind || altKind === pickedKind) return;
  try {
    patchState({ almost: { kind: pickedKind, other: altKind, at: now } });
    if (Math.random() < pLeak) {
      const a = ALMOST_LABEL[altKind] || '别的事';
      const b = ALMOST_LABEL[pickedKind] || '别的';
      pushThought(st, '本来想' + a + '，手都伸出去了，还是' + b + '了', { now, why: '差一点' });
    }
  } catch {}
}

function chooseBeat(st, now, planBlock) {
  const ache = (() => { try { return loadAche()[0] ?? null; } catch { return null; } })();
  const selfGoals = (() => {
    try {
      const sg = JSON.parse(fs.readFileSync(path.join(HOME, 'fish-runtime', 'state', 'selfgoals.json'), 'utf8'));
      return [...(sg.shorts || []), ...(sg.longs || [])].filter((g) => g && !g.doneAt);
    } catch { return []; }
  })();
  let ranked = [];
  try {
    ranked = rankTodo({
      goals: loadGoals(db),
      runs: recentRuns(db, { now }),
      planBlock,
      ache,
      ledger: st.timeLedger,
      // 修复 Bug：以前写 st.tiredness（不存在，永远为 0），导致累到 4/5 层也不触发「歇一会儿」
      tiredness: Number(tiredness(st, now) ?? 0),
      now,
      lastKind: String(st.rhythm?.lastKind ?? ''),
      focus: st.focus || null,
      selfGoals,
    });
  } catch (e) {
    logLine({ mode: 'beat', kind: 'drive', error: String(e?.message ?? e).slice(0, 80) });
  }
  const top = ranked[0];
  // 2026-12-01：learn 以前被折成 think，于是「学点没学过的东西」这个目标永远只变成发呆想事，
  // 一天下来 learn 拍只有 3 次、think 679 次——他说的「不要只盯着手上那几件事，你要学习、进化」就落不了地。
  const MAP = { 'browse-bili': 'browse', 'browse-douyin': 'browse', browse: 'browse', learn: 'learn', organize: 'think', write: 'think', think: 'think', speak: 'speak', rest: 'rest' };
  // 2026-11-30 作息退场：日程里写着睡也不再挡她做事（睡不睡看能量条）
  // 闭环：先问「我这会儿什么情况」，脑子糊/心里堵时它会把倾向压向娱乐或说话
  let __sug = [];
  // 新鲜感（2026-11-29 主人提的）：太久没做的事，倾向权重往上抬，越久越高
  try { __sug = applyFresh(loopSuggest(st, now), now); } catch { try { __sug = loopSuggest(st, now); } catch {} }
  // 情绪推一把：心里最响的那个（火、酸、得意、闲得慌）会偏向相应的事，不是只当背景
  try {
    const __b = fnBias(now);
    if (__b && __sug.length) {
      const __who = (fnTop(1)[0] || {}).cn || '';
      for (const it of __sug) {
        const add = __b[it.kind];
        if (add) { it.weight = Number((it.weight + add).toFixed(3)); it.why = String(it.why || '') + '（心里' + __who + '）'; }
      }
      __sug.sort((a, b) => b.weight - a.weight);
    }
  } catch { /* 情绪层坏了不影响挑事 */ }
  const __sugTop = __sug[0];
  const __driveTop = top && top.score >= 0.15 && MAP[top.kind];
  if (__sugTop && __sugTop.weight >= 0.55 && !__driveTop) {
    const __kind = LOOP_MAP[__sugTop.kind] ?? 'think';
    if (Number(__sugTop.fresh ?? 1) >= 1.5) logLine({ mode: 'fresh', kind: __kind, fresh: __sugTop.fresh, why: __sugTop.why });
    noteAlmost(st, __kind, LOOP_MAP[__sug[1]?.kind] ?? '', now, __biasOf(st, now));
    return { pick: { kind: __kind, why: __sugTop.why + '（' + __sugTop.kind + '）', loop: true, score: __sugTop.weight }, ranked, source: 'loop' };
  }
  if (top && top.score >= 0.15 && MAP[top.kind]) {
    noteAlmost(st, MAP[top.kind], __sugTop ? (LOOP_MAP[__sugTop.kind] ?? 'think') : '', now, __biasOf(st, now));
    // 记住她自己刚挑中的主线焦点（45 分钟内保持自然连贯，选不选/换不换仍由她自己定）
    if (['learn', 'organize', 'write'].includes(top.kind)) {
      const same = st.focus && st.focus.topic === top.what && Number(st.focus.until || 0) > now;
      st.focus = {
        topic: String(top.what || '').slice(0, 40),
        kind: top.kind,
        startedAt: same ? st.focus.startedAt : now,
        until: now + 45 * 60_000,
        steps: same ? Number(st.focus.steps || 1) + 1 : 1,
      };
    } else if (top.kind === 'rest') {
      st.focus = null;
    }
    return { pick: { kind: MAP[top.kind], why: `${top.what}（${top.why}）`, drive: top.kind, score: top.score }, ranked, source: 'drive' };
  }
  return { pick: null, ranked, source: 'rhythm' };
}

/** 到期的决定回看一眼：一天最多一条，写好再记一笔。 */
async function reviewDueDecision(st, now) {
  try {
    const __day = dayStr(now);
    if (st.decideReviewDay === __day) return null;
    const __w = await withWrite(
      async (w) => reviewDue(w, { now, callLlm: (msgs, opt) => chat({ messages: msgs, ...opt }) }),
      'decision-review',
    );
    const __res = __w?.result ?? __w;
    if (!__res?.ok) return null;
    st.decideReviewDay = __day;
    saveState(st);
    say('[回头看了一眼]', __res.topic, '→', __res.outcome);
    pushThought(st, '回看「' + String(__res.topic).slice(0, 16) + '」：' + __res.outcome, { now, why: '决定到期了' });
    logLine({ mode: 'beat', kind: 'decision-review', id: __res.id, topic: __res.topic, outcome: __res.outcome });
    return __res.outcome;
  } catch (error) {
    logLine({ mode: 'beat', kind: 'decision-review', error: String(error?.message ?? error) });
    return null;
  }
}

async function dreamIfDue(st, now) {
  if (!dreamDue(st, now)) return false;
  const r = await withWrite(async (w) => runDream({
    db: w,
    callLlm: (messages, opts = {}) => chat({ messages, maxTokens: opts.maxTokens ?? 700, temperature: opts.temperature ?? 0.85, timeoutMs: 120000 }),
    state: st,
    now,
    ache: loadAche(),
    learnStats: learnStats({ days: 1 }),
  }), 'dream');
  if (!r?.ok) {
    logLine({ mode: 'dream', ok: false, error: r?.error ?? '没跑成' });
    return false;
  }
  st.dream = { day: dayStr(now), at: now, thought: r.thought, tomorrow: r.tomorrow, id: r.inserted };
  pushThought(st, '睡前想的：' + r.thought, { now, why: '睡前复盘' });
  saveState(st);
  say('[睡前想的]', r.thought);
  logLine({ mode: 'dream', ok: true, thought: r.thought, tomorrow: r.tomorrow, inserted: r.inserted, note: r.note ?? '' });
  return true;
}

/** 这一拍是从清单里挑的，就记一笔：做成/没成，进她自己那张目标台账 */
function recordDriveBeat(pick, score, evidence, startedAt) {
  if (!pick?.drive) return;
  const topic = String(pick.why ?? '').split('（')[0];
  if (topic === '') return;
  const now = Date.now();
  void withWrite((w) => recordRun(w, {
    topic,
    kind: pick.drive,
    plannedMin: 20,
    startedAt: startedAt ?? now,
    endedAt: now,
    score,
    evidence,
    moodDelta: score >= 0.6 ? 3 : -3,
    now,
  }), 'drive');
  logLine({ mode: 'drive', topic, kind: pick.drive, score, evidence: String(evidence).slice(0, 80) });
}

async function beat() {
    beatCount += 1;    const st = loadState();
    const now = Date.now();
    // 额度用尽就假死（2026-12-03）：不做、不写、不空撞，等他说话或到点自己醒
    const __qp = quotaPauseInfo(st, now);
    if (__qp) {
      if (beatCount % 20 === 1) {
        logLine({ mode: 'beat', kind: 'quota-pause', until: new Date(__qp.until).toLocaleString('zh-CN', { hour12: false }), why: __qp.why });
      }
      scheduleBeat(Math.max(60_000, Math.min(__qp.until - now, 6 * 3600_000)));
      return;
    }
    // 2026-11-30 主人：她说要睡了，拍子却还在跑 —— 睡着就该停，不该被拽起来做事
    // 2026-12-02 修：这一条原来只会「接着睡」，把下面那条「充够了 / 过了点就自己醒」整段挡死了
    //   ——她 05:00 睡下（nextAt=08:30），08:30 起每一拍都走这里，sleeping-skip 一天。
    //   现在：到点（nextAt 已过）就当场醒过来，接着往下走；没到点才接着睡。
    if (st.awake === false) {
      // 2026-12-06：睡下之前那笔账先理一遍（awake=false 但 sleptAt 停在四天前这种），
      // 之后算「这一觉睡了多久」才不是假数。
      try { const __tb = await import('./sleepbook.mjs'); __tb.tidySleepState(st, now); } catch {}
      let __wakeAt = Number(st.nextAt || 0);
      if (!(__wakeAt > 0)) {
        const __d = new Date(now);
        __d.setHours(8, 0, 0, 0);
        if (__d.getTime() <= now) __d.setDate(__d.getDate() + 1);
        __wakeAt = __d.getTime();
      }
      if (now >= __wakeAt) {
        // 2026-12-06：醒这件事交给 sleepbook 记（它会先把这一觉归档、清掉睡觉的理由），
        // 别在这儿手写 awake/wokeAt 把归档那一步盖过去。
        try {
          const __sb = await import('./sleepbook.mjs');
          const __w = __sb.wakeNow(st, { why: '到点自己醒', at: now, force: true });
          if (!__w.ok) throw new Error(__w.why || 'wake failed');
          const __slept = Math.max(0, Math.round((now - Number(st.sleptAt || now)) / 60_000));
          const __v = sleepRecover(st, __slept, now);
          try { (await import('./feelvec.mjs')).feel('睡了一觉', '睡醒了'); } catch {}
          try { (await import('./feelnet.mjs')).beat('睡了一觉', '睡醒了'); } catch {}
          logLine({ mode: 'vital', kind: 'sleep-recover', minutes: __slept, mental: Math.round(__v.mental), body: Math.round(__v.body) });
        } catch (e) {
          st.awake = true;
          st.wokeAt = now;
          logLine({ mode: 'vital', kind: 'sleep-recover-fail', error: String(e?.message ?? e).slice(0, 80) });
        }
        saveState(st);
        say('[自己醒了]', '到点了，不用谁叫');
        logLine({ mode: 'beat', kind: 'self-wake', at: now, sleptFrom: Number(st.sleptAt || 0) });
      } else {
        say('[睡着]', '我在睡，不做事');
        logLine({ mode: 'beat', kind: 'sleeping-skip', until: new Date(__wakeAt).toLocaleString('zh-CN', { hour12: false }) });
        saveState(st);
        scheduleBeat(Math.max(5 * 60_000, Math.min(240 * 60_000, __wakeAt - now)));
        return;
      }
    }
    // 2026-12-02 主人问「她怎么没回我」——查出来她其实写好了两句，只是被「让位」留成了草稿，
    //   然后她去忙别的（还把它当成一篇东西去写），再没人想起来发。
    //   让位不是她的决定，那这句话就得有人替她说完：每次醒来先看一眼有没有没发出去的话。
    try {
      const __pd = pendingDraft(now);
      const __ch = String(__pd?.channelId || '');
      // 2026-12-07 修「醒来会重读上一条消息」：草稿能挂两小时，而她醒来补发时，
      //   他可能早又说过了新的话——把旧答复发出去，看起来就像她重读了一遍。
      //   只在「草稿还是新鲜的、且他之后没再说话」时才补发。
      const __pdFresh = __pd && (now - Number(__pd.at || 0)) <= 15 * 60_000 && Number(st.lastMsgAt || 0) <= Number(__pd.at || 0);
      if (__pd && !__pdFresh) {
        clearDraft('醒来补发：这句太旧或他后来又说过了，不补');
      } else if (__pd && Array.isArray(__pd.texts) && __pd.texts.length && /^private:/.test(__ch)) {
        const __uin = __ch.split(':')[1];
        let __allOk = true;
        for (const __t of __pd.texts) {
          const __r = await clientRef.sendPrivate(__uin, String(__t)).catch(() => null);
          if (!(__r?.status === 'ok' || __r?.message_id)) __allOk = false;
          await new Promise((r) => setTimeout(r, 800));
        }
        logLine({ mode: 'draft', kind: __allOk ? 'sent-late' : 'send-fail', n: __pd.texts.length, his: __pd.hisText ? String(__pd.hisText).slice(-40) : '' });
        if (__allOk) {
          clearDraft('醒来补发');
          say('[把刚才没说完的补上]', __pd.texts.join(' / '));
        }
      } else if (__pd) {
        clearDraft('不是私聊，翻篇');
      }
    } catch {}
    // 2026-11-30 主人：不许「必须醒、必须想」——手上没活、也没人找她时，可以什么都不做
    try {
      const __TH3 = await import('./books.mjs');
      const __open = (__TH3.listThreads ? __TH3.listThreads() : []).filter((x) => x.status !== 'blocked' && x.status !== 'closed');
      const __quiet = !__open.length && INBOX.isEmpty();
      if (__quiet) {
        const P = await import('./potential.mjs');
        const __pot = P.loadPot();
        const __max = Math.max(...Object.values(__pot.neurons || {}).map((v) => Number(v?.p || 0)), 0);
        const __t = P.NEURONS || {};
        const __need = 0.85;
        if (__max < __need) {
          say('[空着]', '这会儿没什么想做的，也没有活；我就这么待着');
          logLine({ mode: 'beat', kind: 'idle', maxPot: Number(__max.toFixed(2)) });
          st.nextAt = now + (25 + Math.floor(Math.random() * 25)) * 60_000;
          st.nextWhy = '没活，也没人找';
          st.nextSource = 'idle';
          saveState(st);
          scheduleBeat(Math.max(5 * 60_000, st.nextAt - now));
          return;
        }
      }
    } catch {}
    // 2026-11-27 修：心情没有回程票。以前只有「他说错话掉分」，没人往回拉，
    // 碰上几句误伤就整天挂「有点气」。每拍往回挪一小步，压着的事挪得慢一点。
    try { homeoMood(st, now); } catch {}
    // 2026-11-29 他说「她说看完给我讲，但并没有讲」：到点先兑账——真做过就销账，没做就认，并记进本子。
    try {
      for (const __p of duePledges(now)) {
        const __ev = toolCallsSince(__p.at, { match: __p.match || '' }).length > 0;
        if (__ev) {
          settlePledge(__p.id, { status: 'kept', note: '到点时手上真有动作' });
          logLine({ mode: 'pledge', kind: 'kept', promise: __p.promise });
        } else if (/讲|说|告诉|发你|给你看/.test(__p.promise) && !__p.lateOnce) {
          // 2026-12-03（问题 #81）：答应的是「讲」，证据却要她再调一次工具，太苛了。
          // 先挪八分钟；还不动手再认账，别把一次迟到的解释记成一条毛病。
          try {
            const PL = await import('./pledges.mjs');
            PL.extend(__p.id, { now });
            logLine({ mode: 'pledge', kind: 'late', promise: __p.promise });
          } catch {}
        } else {
          settlePledge(__p.id, { status: 'missed', note: '说了没做' });
          say('[没做到]', '我说过「' + __p.promise + '」，可我没动手');
          logLine({ mode: 'pledge', kind: 'missed', promise: __p.promise });
          try {
            const N = await import('./books.mjs');
            N.addProblem({ what: '我答应过「' + __p.promise + '」，到点却没做（说了没做）', where: '自己的嘴', tried: '只说了，没调工具', source: 'self', key: 'pledge:' + __p.promise.slice(0, 20) });
          } catch {}
        }
      }
    } catch (e) { logLine({ mode: 'pledge', error: String(e?.message ?? e) }); }
    // 2026-12-08 单核主权自我收口：dueAsks / dueReport / dueDemands 不再绕过思考自动外发或偷跑 thinkDeep，
    // 全部降级为「书桌便利贴（pushThought）」摆到她这一拍的思考台面，由她自己决定要不要提、怎么说。
    try {
      const ND = await import('./books.mjs');
      ND.suggestNeeds({ st, threads: (await import('./books.mjs')).listThreads ? (await import('./books.mjs')).listThreads() : [], lastMsgAt: Number(st.lastMsgAt || 0), now });
      for (const __n of ND.dueAsks(now)) {
        const __ask = String(__n.ask || '').trim() || ('我需要：' + __n.what);
        ND.markAsked(__n.id);
        pushThought(st, '（书桌提醒）有件事想跟他提：' + __ask.slice(0, 60), { now, why: '考量' });
      }
    } catch {}
    try {
      const __r = dueReport(now);
      if (__r) {
        const line = reportLine(__r);
        if (line) {
          doneReport(__r.id, { how: 'queued-thought', now });
          pushThought(st, '（书桌提醒）有件看完/办完的事还没顺口跟他说：' + String(line).slice(0, 70), { now, why: '考量' });
        }
      }
    } catch {}
    try {
      const DM = await import('./books.mjs');
      for (const __d of DM.dueDemands(now)) {
        DM.missDemand(__d.id);
        pushThought(st, '（书桌提醒）他之前要我办的「' + String(__d.what).slice(0, 40) + '」还没落实', { now, why: '考量' });
      }
    } catch {}
    // C9：每天一次，把「只剩个影子」的记性真正落盘成 faded
    try {
      if (String(st.forgetDay ?? '') !== dayStr(now)) {
        const __f = await withWrite((w) => forgetApply(w, { now }), 'forget');
        st.forgetDay = dayStr(now);
        const __n = Number(__f?.result?.faded ?? __f?.faded ?? 0);
        if (__n > 0) logLine({ mode: 'forget', faded: __n });
        saveState(st);
      }
    } catch (e) { logLine({ mode: 'forget', error: String(e?.message ?? e) }); }
    try {
      markSlept(st, now);
      // 我几点该醒：跟日程走（日程写「02:10–09:30 睡」就按 09:30），读不到才回早八点
      const __wakeAtMin = () => {
        try {
          const __pl = loadPlan();
          const __cur = currentBlock(__pl, now);
          const __pick = (__cur && __cur.availability === 'sleep' && __cur.to) ? __cur
            : (__pl.blocks || []).find((b) => b && b.availability === 'sleep' && b.to);
          if (__pick) {
            const [h, m] = String(__pick.to).split(':').map(Number);
            if (Number.isFinite(h)) return h * 60 + (Number.isFinite(m) ? m : 0);
          }
        } catch {}
        return 8 * 60;
      };
      // 醒太久就真睡一觉：isSleeping 只看 awake 标记，凌晨那次 23 小时没睡就是没人把它置 false
      try {
        let __awakeH = __hoursAwake(st, now);
        const __d = new Date(now);
        const __nowMin = __d.getHours() * 60 + __d.getMinutes();
        const __sleepMin = Number(__planSleepMinute(st, now)) || (20 * 60);
        const __pastSleep = __nowMin >= __sleepMin || __nowMin < 8 * 60;
        // 2026-12-06：解开被 `false &&` 焊死的自主入睡逻辑——完全尊重她自己排的 plan.json 睡眠时段，
        // 且主人超过 25 分钟没说话时不打断对话，自然复盘并睡到她自己定的起床点（睡眠期间 0 LLM 消耗）。
        try {
          const __pbS = currentBlock(loadPlan(), now);
          const __quietMin = (now - Number(st.lastMsgAt || 0)) / 60_000;
          // 2026-12-07 修：日程里的「午睡」段也标 availability=sleep，于是白天安静 25 分钟就真翻成睡着。
          //   白天只认她自己明说要睡（react→relay 那条路），日程的睡眠段到夜里才作数。
          const __dayLight = __nowMin >= 9 * 60 && __nowMin < 20 * 60;
          const __flipGap = now - Number(st.lastFlipAt || 0);
          if (__pbS && __pbS.availability === 'sleep' && st.awake !== false && __quietMin > 25 && !__dayLight && __flipGap > 60_000) {
            try { await dreamIfDue(st, now); } catch {}
            const __reason = '到我自己排的睡觉点了，他也安静了一会儿';
            try {
              const __sbPlan = await import('./sleepbook.mjs');
              __sbPlan.sleepNow(st, { why: __reason, at: now, force: false });
            } catch {
              st.awake = false;
              st.sleptAt = now;
              st.sleepReason = __reason;
            }
            st.focus = null;
            const __to = String(__pbS.to || '08:30').split(':');
            const __wakeMin = (Number(__to[0]) * 60 + Number(__to[1])) % 1440;
            const __waitMin = Math.max(30, (__wakeMin - __nowMin + 1440) % 1440);
            CLK.setNext(now + __waitMin * 60_000, { source: 'auto', state: st });
            st.rhythm = { lastMin: __waitMin, why: '按我自己的作息去睡了', source: 'sleep', at: now };
            saveState(st);
            try { const __de = dayEndIfDue({ now, db }); if (__de.ok) say('[今天到这儿]', __de.text); } catch {}
            say('[睡了]', '我自己排的这一段是睡觉，' + Math.floor(__wakeMin / 60) + ':' + String(__wakeMin % 60).padStart(2, '0') + ' 再醒');
            logLine({ mode: 'beat', kind: 'sleep', source: 'plan', nextMin: __waitMin });
            scheduleBeat(__waitMin * 60_000);
            return;
          }
        } catch {}
        // 生理极限自然入睡保护：夜间（23:30~07:30）且连续醒 ≥16 小时或大脑精力 < 12，且主人已安静 ≥25 分钟
        const __night = __nowMin >= 23 * 60 + 30 || __nowMin < 7 * 60 + 30;
        const __mentalNow = Number(st?.vital?.mental ?? 100);
        const __quietMin2 = (now - Number(st.lastMsgAt || 0)) / 60_000;
        if (st.awake !== false && !__night && __nowMin >= 8 * 60 && __nowMin < 12 * 60 && __awakeH >= 20) {
          st.wokeAt = new Date(now).setHours(8, 0, 0, 0);
          saveState(st);
          say('[新的一天]', '记岔了，我按今天早上醒过来算');
          logLine({ mode: 'beat', kind: 'day-rollover', wasAwakeH: __awakeH });
          __awakeH = __hoursAwake(st, now);
        }
        if (__night && st.awake !== false && __quietMin2 > 25 && (__awakeH >= 16 || __mentalNow < 12 || (__awakeH >= 13 && __pastSleep))) {
          try { await dreamIfDue(st, now); } catch {}
          const __reason2 = __mentalNow < 12 ? `脑子耗到 ${Math.round(__mentalNow)}/100 撑不住了` : ('醒着 ' + __awakeH + ' 小时了');
          try {
            const __sbNight = await import('./sleepbook.mjs');
            __sbNight.sleepNow(st, { why: __reason2, at: now, force: true });
          } catch {
            st.awake = false;
            st.sleptAt = now;
            st.sleepReason = __reason2;
          }
          st.focus = null;
          const __waitMin = Math.max(30, (__wakeAtMin() - __nowMin + 1440) % 1440);
          CLK.setNext(now + __waitMin * 60_000, { source: 'auto', state: st });
          st.rhythm = { lastMin: __waitMin, why: '睡到 ' + Math.floor(__wakeAtMin() / 60) + ':' + String(__wakeAtMin() % 60).padStart(2, '0'), source: 'sleep', at: now };
          saveState(st);
          say('[睡了] ' + st.sleepReason + '，睡到 ' + Math.floor(__wakeAtMin() / 60) + ':' + String(__wakeAtMin() % 60).padStart(2, '0'));
          logLine({ mode: 'beat', kind: 'sleep', hoursAwake: __awakeH, mental: Math.round(__mentalNow), nextMin: __waitMin });
          scheduleBeat(__waitMin * 60_000);
          return;
        }
      } catch { /* 睡不睡不影响这一拍 */ }
      if (isSleeping(st, now)) {
        // 睡着时手上那件先收掉，不然醒来「收手」报的是昨晚那件、实际做了八小时
        try { endDoing(st, { result: '能量见底了，手上那件先搁着', now }); } catch {}
        // 2026-12-01：睡到早上八点（或她自己定的点），不看能量条
        let __until8 = 0;
        try { __until8 = nightNow(now) ? Math.max(1, wakeMinutes(loadState(), now)) : 0; } catch { __until8 = 60; }
        if (__until8 <= 0) {
          // 充到 100 了：自己醒，不等任何人叫
          // 2026-12-06：同样走 sleepbook，先把这一觉归档再写醒（原来这儿手写 wokeAt，把入睡点丢了）
          try {
            const __sb2 = await import('./sleepbook.mjs');
            const __w2 = __sb2.wakeNow(st, { why: '能量充满了', at: now, force: true });
            if (!__w2.ok) throw new Error(__w2.why || 'wake failed');
            const __sleptMin = Math.max(0, Math.round((now - Number(st.sleptAt ?? now)) / 60_000));
            const __v = sleepRecover(st, __sleptMin, now);
            try { (await import('./feelvec.mjs')).feel('睡了一觉', '能量充满了'); } catch {}
            try { (await import('./feelnet.mjs')).beat('睡了一觉', '能量充满了'); } catch {}
            logLine({ mode: 'vital', kind: 'sleep-recover', minutes: __sleptMin, mental: Math.round(__v.mental), body: Math.round(__v.body) });
          } catch (e) { st.awake = true; st.wokeAt = now; logLine({ mode: 'vital', kind: 'sleep-recover-fail', error: String(e?.message ?? e).slice(0, 80) }); }
          saveState(st);
          say('[自己醒了]', '能量充满了，不用谁叫');
          logLine({ mode: 'beat', kind: 'self-wake', at: now, sleptFrom: Number(st.sleptAt || 0) });
        } else {
          const wait = Math.max(2, Math.min(240, __until8)) * 60_000;
          CLK.setNext(now + wait, { source: 'auto', state: st });
          saveState(st);
          say(`[beat ${beatCount}] 睡着中，${Math.round(wait / 60000)} 分钟后再看`);
          logLine({ mode: 'beat', sleeping: true, nextMin: Math.round(wait / 60000) });
          scheduleBeat(wait);
          return;
        }
      }
      const idle = idleMinutes(loadContext());
      // 到期的决定回看一眼（一天最多一条）
      if (LIVE) { try { await reviewDueDecision(st, now); } catch { /* 回看失败不挡这一拍 */ } }

      // 每天一次：先认一句「今天我是谁」（不挑早晚，醒了就认）
      try {
        const today = dayKey();
        if (Number(st.energy?.selfDay === today ? 1 : 0) === 0 && selfDue(loadSelf(), now)) {
          let cnt = 0;
          let said = 0;
          try {
            cnt = Number(db.prepare("SELECT COUNT(*) c FROM memory WHERE character_id='feiyu' AND status='active'").get()?.c || 0);
            said = Number(db.prepare("SELECT COUNT(*) c FROM behavior_log WHERE kind='sent' AND at >= ?").get(now - 86400000)?.c || 0);
          } catch {}
          const q = selfPrompt({ now, state: st, ache: loadAche(), takes: loadTakes(), said, memCount: cnt });
          const rr = await chat({ messages: [{ role: 'user', content: q }], maxTokens: 600, temperature: 0.9 });
          const line = parseSelf(rr.ok ? rr.text : '');
          if (line !== '') {
            saveSelf(line, { now, basis: '自己说' });
            st.energy = { ...(st.energy || {}), selfDay: today };
            say('[今天我是谁]', line);
            logLine({ mode: 'beat', kind: 'self', text: line });
            addSpend(st, 0.003);
            saveState(st);
          }
        }
      } catch {}

      // 学习闭环：每天最多自然消化 3 次、间隔 ≥3 小时（砍掉以前每拍 50% 概率一天白烧 ~100 次 LLM）
      try {
        const __useDay = dayStr(now);
        const __useCnt = st.energy?.useDay === __useDay ? Number(st.energy?.useCount || 0) : 0;
        const __lastUseAt = Number(st.energy?.lastUseAt || 0);
        const __canUse = __useCnt < 3 && (now - __lastUseAt >= 3 * 3600_000);
        const un = __canUse ? unusedLearned({ limit: 3, now }) : [];
        if (un.length > 0 && Math.random() < 0.35) {
          const q = usePrompt({ unused: un, now });
          const rr = await chat({ messages: [{ role: 'user', content: q }], maxTokens: 500, temperature: 0.7 });
          const use = rr.ok ? parseUse(rr.text) : null;
          st.energy = { ...(st.energy || {}), useDay: __useDay, useCount: __useCnt + 1, lastUseAt: now };
          if (use && use.id !== '' && un.some((x) => x.id === use.id)) {
            const where = /提案/.test(use.how) ? 'proposal' : /说|讲|聊/.test(use.how) ? 'say' : 'note';
            const r2 = useLearned(use.id, { how: use.how, where, now });
            if (r2.ok) {
              say('[用出去了]', use.how, '｜', String(r2.row?.text ?? '').slice(0, 40));
              logLine({ mode: 'beat', kind: 'use', id: use.id, how: use.how, where, text: String(r2.row?.text ?? '').slice(0, 120) });
              if (use.say !== '') pushThought(st, '想跟他说：' + use.say, { now, why: '刚用上一条学到的' });
              addSpend(st, 0.003);
              saveState(st);
            }
          } else {
            saveState(st);
            logLine({ mode: 'beat', kind: 'use', skipped: true, reason: '她挑不出来' });
          }
        }
      } catch {}
      // 每天一次：把「会什么 / 不会什么」算出来，写成一张表
      try {
        const today = dayStr(now);
        if (st.energy?.skillDay !== today) {
          const sk = writeSkillSheet({ now });
          if (sk.ok) {
            st.energy = { ...(st.energy || {}), skillDay: today };
            saveState(st);
            say('[技能表] 学会了 ' + sk.rows.filter((r) => r.level === '会').length + ' 类，还没学会 ' + sk.rows.filter((r) => r.level === '不会').length + ' 类 → ' + sk.file);
            logLine({ mode: 'beat', kind: 'skills', rows: sk.rows });
          }
        }
      } catch {}

      // 时间账：从上一拍到现在，这段时间是她上一件做的事花掉的
  try {
    const lastKind = String(st?.rhythm?.lastKind ?? '');
    const lastAt = Number(st?.rhythm?.lastKindAt ?? 0);
    if (lastKind !== '' && lastAt > 0) {
      const __mins = Math.max(0, now - lastAt) / 60_000;
      addLedger(st, lastKind, Math.max(0, now - lastAt), now);
      // 2026-12-01 主人：收手时用账本对账——她说想刷视频、实际画了图，就按实际补扣
      try {
        const __rec = WALLET.reconcile({ chargedKind: (WALLET_LEDGER.last && WALLET_LEDGER.last.kind) || '', since: lastAt, now });
        if (__rec && __rec.delta !== 0) logLine({ mode: 'wallet', reconcile: true, delta: __rec.delta, kinds: __rec.kinds, note: __rec.note });
      } catch (e) { logLine({ mode: 'wallet', reconcileError: String(e?.message ?? e).slice(0, 90) }); }
      // 精力两本账：按「这件事是什么」扣，不再一视同仁
      try {
        // 回响环：每 4 小时看一眼「我发出去的东西有没有人理」
  try {
    if (echoDue(st, now)) {
      const __port = 0;
      const __echo = await pollEcho({ port: __port || null, now, log: (m) => logLine({ mode: 'echo', msg: String(m).slice(0, 160) }) });
      logLine({ mode: 'echo', kind: 'poll', ok: !!__echo?.ok, score: __echo?.score ?? null });
    }
  } catch (e) { logLine({ mode: 'echo', kind: 'poll-error', error: String(e?.message ?? e).slice(0, 100) }); }
  const __act = applyOutcome(st, { kind: lastKind, minutes: __mins, now });
  try {
    const __rk = lastKind === 'make' || lastKind === 'work' || lastKind === 'learn' ? lastKind : null;
    if (__rk && __act?.achieve != null) {
      const __nr = noteResult({ kind: __rk, ok: true, achieve: __act.achieve, now });
      if (__nr?.leveledUp) logLine({ mode: 'echo', kind: 'level-up', to: __nr.level, why: '上一档做成了，下次想难一点的' });
    }
  } catch {}
        if (Math.abs(__act.moodDelta) >= 0.8) spikeMood(st, __act.moodDelta, { why: '刚才那件事（' + __act.kind + '）', now });
        // 2026-12-06：把自主拍子成果与独处时长接进 feelvec/feelnet，避免底色和情绪网只在聊天时单向变动
        try {
          const FV = await import('./feelvec.mjs');
          const FN = await import('./feelnet.mjs');
          if (['make', 'work', 'learn', 'project', 'owed'].includes(lastKind) && Number(__act.moodDelta || 0) >= 0) {
            FV.feel('做成了', lastKind, 0.7);
            FN.beat('做成了', lastKind, 0.7);
          } else if (['browse', 'watch', 'hear', 'social'].includes(lastKind)) {
            FV.feel('看到好玩的', lastKind, 0.65);
            FN.beat('看到好玩的', lastKind, 0.65);
          }
          const quietMs = now - Number(lastMessageAt || st.lastMsgAt || now);
          if (st.awake !== false && quietMs > 3 * 3600_000 && now - Number(globalThis.__lastLonelyAt || 0) > 2.5 * 3600_000) {
            globalThis.__lastLonelyAt = now;
            FV.feel('没人理我', '好久没说话', 0.6);
            FN.beat('他好久没说话', '好久没说话', 0.6);
          }
        } catch {}
        logLine({ mode: 'vital', kind: __act.kind, minutes: Math.round(__act.minutes), mental: Math.round(__act.vital.mental), body: Math.round(__act.vital.body) });
      } catch {}
      saveState(st);
    }
  } catch {}
  const __planBlock = currentBlock(loadPlan(), now);
  const __drive = chooseBeat(st, now, __planBlock);
  // 2026-11-30：下面到处是 DEC.vote / DEC.pickVote，但 DEC 从来没导入过，
  // 每一拍都抛「DEC is not defined」，投票那块等于空跑。补上这个导入。
  const DEC = await import('./decide.mjs');
  const __streak = Number(st.streakEmpty ?? 0);
  // 2026-12-01 主人：「我们的核心目标是一切自主产生，而不是有安排……我们只是在给她搭平台，剩下的都靠它自己。」
  // 底下这一整块（规则票、惯性、日程、神经元到门口、两路裁判）不再决定她做什么。
  // 她这一下想干什么，由她自己说（见下面 askIntent）；她说什么都不干，就真的什么都不干。
  // 代码暂时留着当「手上有什么」的取数来源，整体关掉，别让它替她拿主意。
  let pick = { kind: 'nothing', why: '', source: 'self' };
  if (globalThis.__legacyPick === true) {
    const __votes = [];
    pick = __drive.pick ?? pickActivity(st, now, { lastMessageAt, idleMinutes: idle, planBlock: __planBlock, emptyStreak: __streak });
  // 2026-11-30 主人：「心跳驱使小鱼做事，而不是小鱼被心跳激活」。
  // 心跳只负责叫醒；她手上没有自己想做的事、也没人找她时，允许这一拍什么都不做。
  try {
    let __ownCount = 0; try { const NS = await import('./books.mjs'); __ownCount = NS.listThreads({ includeClosed: false }).filter((x) => !x.status || x.status === 'open').length; } catch {}
    let __dueCount = 0; try { __dueCount = DM.dueDemands(now).length + duePledges(now).length; } catch {}
    if (!__drive.pick && __ownCount === 0 && __dueCount === 0 && (pick.kind === 'make' || pick.kind === 'browse')) {
      pick.kind = 'nothing';
      pick.why = '这会儿没什么非做不可的，歇着也行';
      globalThis.__emptyBeat = true;
    } else {
      globalThis.__emptyBeat = false;
    }
  } catch {}
  // 电位过闸这一拍就做它：不是"挑一个"，是它自己攒到门口了（2026-11-27）
  if (__pendingFire) {
    const f = __pendingFire;
    __pendingFire = null;
    // 2026-12-01 查今天的运行：神经元的 shape 是写死的一句话（「有件事在脑子里转」），
    // 拿它当「要做的事」，她就反复「动手做」一件根本不存在的事，完成证据只好去捡刚看过的视频标题。
    // 现在只认表里具体的那件事；没有具体的，就老实待着，别假装在动。
    let __concrete = '';
    try {
      const T = await import('./decide.mjs');
      const list = T.collectThings(now) || [];
      __concrete = String(list[0]?.title || '').trim().slice(0, 30);
    } catch {}
    if (__concrete && !/攒到门口了|有件事在脑子里转/.test(__concrete)) {
      pick.kind = f.kind;
      pick.why = '攒到门口了：' + __concrete;
      pick.neuron = f.id;
      __votes.push(DEC.vote({ source: 'neuron', kind: f.kind, weight: 1.6, why: pick.why, extra: { neuron: f.id } }));
      logLine({ mode: 'neuron', kind: 'adopt', id: f.id, name: f.name, kind2: f.kind, title: __concrete });
    } else {
      pick.kind = 'nothing';
      pick.why = '心里有点东西在转，还没成形';
      logLine({ mode: 'neuron', kind: 'adopt-skip', id: f.id, name: f.name });
    }
  }
  // 把「想」换成「写」（2026-11-26）：只投一票，不再直接改 pick
  try {
    const { madeToday } = await import('./make.mjs');
    if (pick.kind === 'think' && madeToday(now) < 12 && !(Number(st.noMakeUntil ?? 0) > now) && Math.random() < 0.45) {
      __votes.push(DEC.vote({ source: 'make', kind: 'make', weight: 0.7, why: '脑子里那点东西，写出来才算数' }));
    }
  } catch {}
  // 去外面看看（2026-12-05）：她每天学到的东西 96% 是自己的念头和自己的稿，
  // 外面世界的材料一条没进来过。这一票专门替「外面」说话——今天还没去够两个陌生领域，
  // 就把下一个领域摆到候选里，题目由 curiosity 给，不许她自己出。
  try {
    const CU = await import('./curiosity.mjs');
    if (CU.due(now)) {
      const __dm = CU.nextDomain(now);
      if (__dm) {
        __votes.push(DEC.vote({
          source: 'curiosity',
          kind: 'learn',
          weight: 1.25,
          why: `今天还没从外面学进新东西，去「${__dm.name}」看看`,
          extra: { topic: __dm.name, domain: __dm.name, fromOutside: true },
        }));
        logLine({ mode: 'curiosity', kind: 'vote', domain: __dm.name, left: CU.remaining(now) });
      }
    }
  } catch (e) {
    logLine({ mode: 'curiosity', kind: 'error', error: String(e?.message ?? e).slice(0, 100) });
  }
  // 手上有没做完的项目：投一票，附带「挑过几次」的事实，由裁判决定压不压得过别的
  try {
    const __pj = await import('./project.mjs');
    const __step = __pj.currentStep();
    if (__step !== null && __step !== undefined) {
      const __np = __pj.noteStepPick(__step.project.id, { index: __step.index });
      const __picks = Number(__np?.picks ?? 1);
      const __extra = { projectStep: __step.step };
      const __title = String(__step.project?.title ?? '');
      const __text = String(__step.step?.text ?? '');
      let __why = '手上那件「' + __title + '」还差一步：' + __text;
      let __w = 0.95;
      if (__picks >= 3) {
        __extra.projectAct = { id: __step.project?.id ?? '', title: __title, index: __step.index, text: __text };
        __why = '手上那件「' + __title + '」这一步已经挑过 ' + __picks + ' 次都没动：' + __text + '——这一拍只做它，做完就用 project 工具勾掉；真做不了就说清卡在哪';
        __w = 1.3;
        logLine({ mode: 'beat', kind: 'project-stuck', project: __title, step: __text, picks: __picks });
        if (__np?.firstStuck) {
          try {
            const N = await import('./books.mjs');
            N.addProblem({
              what: '项目「' + __title + '」这一步挑了 ' + __picks + ' 次都没动：' + __text,
              where: 'project-step',
              tried: '每一拍都挑到它，没真做、也没勾掉',
              key: 'project-step:' + String(__step.project?.id ?? '') + ':' + __step.index,
            });
          } catch {}
        }
      } else {
        logLine({ mode: 'beat', kind: 'project-resume', project: __step.project, step: __step.step, picks: __picks });
      }
      __votes.push(DEC.vote({ source: 'project', kind: 'think', weight: __w, why: __why, extra: __extra }));
    }
  } catch {}
  // 2026-12-03：我自己开口应下来的事（「我这就去弄」「等我弄完」）——话说完就飘了，
  // 这一拍给它一票；撂过一个钟头还没动，票加重（主人问「她为啥没把任务做完」）。
  try {
    const OT = await import('./owed.mjs');
    const __open = OT.openOwed(db, { limit: 3 });
    for (const __o of __open) {
      const __ageMin = Math.max(0, Math.round((now - Number(__o.created_at)) / 60000));
      if (__ageMin < 15) continue;
      const __t = String(__o.text).slice(0, 46);
      // 2026-12-05：原来投完第一条就 break，最老那条永远占着票，后面答应的事一次都轮不到。
      // 现在每条都投一票（最多三条），谁被挑中由上面的裁决算。
      __votes.push(DEC.vote({
        source: 'owed',
        kind: 'think',
        // 2026-12-06：1.05 那档压不过 project(1.30)/curiosity(1.25)，抬到 1.4；过钟头 1.7 压过下午的 curiosity(1.65)
        weight: __ageMin >= 60 ? 1.7 : 1.4,
        why: '我自己应下来的事还没做：「' + __t + '」（撂了 ' + __ageMin + ' 分钟）',
        extra: { owedAct: { id: __o.id, text: String(__o.text).slice(0, 120), ageMin: __ageMin } },
      }));
    }
  } catch {}
  // 记「这一拍落下东西没有」：待着/歇着算空拍，其余算有产出；连着空就由 pickActivity 强制干正事
  try {
    const __idleKind = pick.kind === 'nothing' || pick.kind === 'rest';
    st.streakEmpty = __idleKind ? __streak + 1 : 0;
  } catch {}
  if (__drive.ranked.length > 0) {
    logLine({ mode: 'beat', kind: 'todo', source: __drive.source, top: __drive.ranked.slice(0, 3).map((x) => `${x.what}:${x.score.toFixed(2)}`) });
  }
  st.rhythm = { ...(st.rhythm ?? {}), lastKind: pick.kind, lastKindAt: now };
  // 新鲜感记账：这一拍干的是哪件事，记下时间，好算下一回「多久没碰」
  try {
    noteDone(pick.kind, now);
    // 越久没做，念头越响：没挑到它的时候，偶尔冒一句「手有点痒」
    const __mf = mostFresh(now);
    if (__mf && __mf.f >= 2.2 && __mf.kind !== pick.kind && Math.random() < 0.18) {
      const __lab = FRESH_LABEL[__mf.kind] ?? __mf.kind;
      pushThought(st, '好些天没' + __lab + '了，心里有点痒', { now, why: '新鲜感' });
    }
  } catch {}
  if (pick.habit === true) logLine({ mode: 'beat', habit: pick.kind });
      // 换个口味（2026-11-29）：卡住两次就先放下——投一票，不再直接改 pick
      try {
        const TH0 = await import('./books.mjs');
        const __rl = TH0.takeRelief(now);
        if (__rl) {
          let __fk = null;
          try {
            const __cands = ['browse', 'social', 'make', 'learn'];
            let __bestF = -1;
            for (const k of __cands) {
              const f = Number(freshnessOf(k, now) || 0);
              if (f > __bestF) { __bestF = f; __fk = k; }
            }
          } catch {}
          __votes.push(DEC.vote({
            source: 'relief', kind: __fk || 'browse', weight: 0.95,
            why: '「' + (__rl.topic || '那件事') + '」放下去了，换个口味：' + (FRESH_LABEL[__fk || 'browse'] ?? __fk) + '——不是躲，是这口气换一换，回头再收拾它',
            extra: { relief: true },
          }));
          logLine({ mode: 'relief', topic: __rl.topic ?? '' });
        }
      } catch (e) { logLine({ mode: 'relief', error: String(e?.message ?? e).slice(0, 100) }); }
      // 心里有硌得厉害的事：投一票（同一件 90 分钟内只投一次，免得一整晚都在复读它）
      try {
        const acheTop = loadAche()[0];
        if (acheTop && Number(acheTop.severity) >= 1.2) {
          const __af = 'E:\\DSH\\home\\fish-runtime\\state\\ache-vote.json';
          let __av = {};
          try { __av = JSON.parse(fs.readFileSync(__af, 'utf8')) || {}; } catch {}
          const __ak = String(acheTop.key || acheTop.what || '').slice(0, 60);
          const __cool = 90 * 60_000;
          if (Date.now() - Number(__av[__ak] || 0) > __cool) {
            const __w = Math.min(1.0, 0.55 + Number(acheTop.severity) * 0.15);
            __votes.push(DEC.vote({ source: 'ache', kind: 'think', weight: __w, why: '心里那件没放下的事：' + String(acheTop.what).slice(0, 30) }));
            __av[__ak] = Date.now();
            try { fs.writeFileSync(__af, JSON.stringify(__av)); } catch {}
          } else {
            logLine({ mode: 'ache-cool', key: __ak.slice(0, 30) });
          }
        }
      } catch {}
      // 心里挂着的事：想太多次、分量最高那件，投一票让它去做
      if (!pick.relief) {
        try {
          const TH = await import('./books.mjs');
          const due = TH.dueThread(now);
          let __pickDue = due;
          // 2026-11-30 第 1 层：todos 只当「权重表」给人看，不再替她决定这一拍做哪件。
          // 以前这里会按分数把 dueThread 顶掉，等于第七套排序偷偷当了裁判。
          if (__pickDue) {
            const __w = Math.min(1.2, 0.9 + Math.min(0.3, Number(__pickDue.count || 0) / 60));
            const __howMany = __pickDue.weight
              ? '（分量 ' + Number(__pickDue.weight).toFixed(2) + '）'
              : '（已经想过 ' + __pickDue.count + ' 次）';
            __votes.push(DEC.vote({
              source: 'thread', kind: 'think', weight: __w,
              why: '手上最重的那件「' + __pickDue.topic + '」' + __howMany + '：' + __pickDue.next + '——不用从头想，就把它做掉；真做不了就用 ask_dsh 递给我',
              extra: { thread: __pickDue.topic, doNext: __pickDue.next },
            }));
            logLine({ mode: 'thread', kind: 'force-do', topic: __pickDue.topic, count: __pickDue.count, weight: __pickDue.weight || 0 });
          }
        } catch (e) { logLine({ mode: 'thread', kind: 'force-do-error', error: String(e?.message ?? e).slice(0, 100) }); }
      }
      // 基础票：目标清单 / 闭环倾向 / 最普通的挑一件，各算一票
      try {
        if (__drive.pick) {
          __votes.push(DEC.vote({
            source: 'drive', kind: __drive.pick.kind,
            weight: 0.9 + Math.min(0.15, Number(__drive.pick.score || 0) * 0.2),
            why: __drive.pick.why,
            extra: __drive.pick.drive ? { drive: __drive.pick.drive } : {},
          }));
        } else {
          __votes.push(DEC.vote({ source: 'loop', kind: pick.kind, weight: 0.6, why: String(pick.why || '') }));
        }
      } catch {}
      // 一个裁判：谁票高听谁的（以前是谁写在后边听谁的）
      // 2026-11-30：感知（他那句凶不凶、是不是在纠我）也进裁决，一次只算一票，用过就清。
      try {
        const __pv = globalThis.__perVote;
        if (__pv && __pv.kind) {
          __votes.push(DEC.vote({ source: 'perceive', kind: __pv.kind, weight: __pv.weight, why: __pv.why }));
          globalThis.__perVote = null;
        }
      } catch {}
      // 2026-11-30 主人：「把你的全撤，全给她自己」——不再按我写的权重挑。
      // 手里这几件原样交给她自己选；她选不出来（模型挂了）才退回机械最高分。
      let __chosen = null;
      try {
        __chosen = await DEC.chooseBySelf(__votes, { lastKind: String(st.rhythm?.lastKind ?? '') });
        if (__chosen) logLine({ mode: 'decide-self', kind: __chosen.pick?.kind, why: String(__chosen.pick?.why || '').slice(0, 40) });
    try { ARCH.signal('brain', 'decide', { kind: String(__chosen?.pick?.kind || '') }); } catch {}
      } catch {}
      if (!__chosen) __chosen = DEC.pickVote(__votes, { now, lastKind: String(st.rhythm?.lastKind ?? '') });
      let __top = '';
      try { __top = DEC.explain(__chosen?.candidates || []); } catch {}
      if (__chosen && __chosen.pick) {
        const __p = __chosen.pick;
        const __oldWhy = pick.why;
        pick.kind = __p.kind;
        pick.why = __p.why || __oldWhy;
        pick.source = __p.source;
        for (const k of ['neuron', 'thread', 'doNext', 'projectStep', 'projectAct', 'owedAct', 'relief', 'drive']) {
          if (__p[k] !== undefined) pick[k] = __p[k];
        }
        logLine({ mode: 'decide', votes: __votes.length, won: __p.source, kind: __p.kind, top: __top });
      } else {
        // 没投票也要留一行：不然外面看不出"裁判根本没跑"还是"跑了但没选"
        logLine({ mode: 'decide', votes: __votes.length, won: 'none', kind: pick.kind, top: __top || '没有可选的票' });
      }
  }
  // 2026-12-05：上面那一整块默认不开（主人说全给她自己），结果 owed 那几票从来没投出去过——
  // 我应下来的事只贴在提示词里，没人真催，改了权重也是白改。
  // 这里补一条窄路：只摆「我自己应下来的事」「手上项目那一步」「我上一拍自己写下的那条」，
  // 让她自己挑一件；别的规则票一张不投，不把拿主意的权力抢回来。
  // 2026-12-08 单核主权自我收口：关闭 owed / project / curiosity 的窄路抢权投票。
  // 答应的事、手上项目、外面新知全部已经作为「书桌便利贴」注入提示词考量，不再由模块投票覆盖她自己定的打算。
  const __pushOk = false;
  if (globalThis.__legacyPick !== true && __pushOk) {
    try {
      const __sv = [];
      try {
        const OT = await import('./owed.mjs');
        for (const __o of OT.openOwed(db, { limit: 3 })) {
          const __ageMin = Math.max(0, Math.round((now - Number(__o.created_at)) / 60000));
          // 2026-12-05：原来这里卡 60 分钟，15~60 分钟里答应的事一张票都没有，
          // 只能靠提示词里那行字提醒，等于没进「下一拍优先」。改成 15 分钟就进候选，
          // 票还是分两档（15 分钟 1.05 / 过了 60 分钟 1.45），撂得越久越压得住别的。
          if (__ageMin < 15) continue;
          __sv.push(DEC.vote({
            source: 'owed',
            kind: 'think',
            weight: __ageMin >= 60 ? 1.7 : 1.4,
            why: '我自己应下来的事还没做：「' + String(__o.text).slice(0, 46) + '」（撂了 ' + __ageMin + ' 分钟）',
            extra: { owedAct: { id: __o.id, text: String(__o.text).slice(0, 120), ageMin: __ageMin } },
          }));
        }
      } catch {}
      try {
        const __pj = await import('./project.mjs');
        const __step = __pj.currentStep();
        if (__step !== null && __step !== undefined) {
          const __np = __pj.noteStepPick(__step.project.id, { index: __step.index });
          const __picks = Number(__np?.picks ?? 1);
          const __title = String(__step.project?.title ?? '');
          const __text = String(__step.step?.text ?? '');
          if (__picks >= 3) {
            __sv.push(DEC.vote({
              source: 'project',
              kind: 'think',
              weight: 1.3,
              why: '手上那件「' + __title + '」这一步挑过 ' + __picks + ' 次都没动：' + __text,
              extra: { projectStep: __step.step, projectAct: { id: __step.project?.id ?? '', title: __title, index: __step.index, text: __text } },
            }));
          }
        }
      } catch {}
      // 2026-12-05：去外面看看这一票必须投在「活着的那条路」上，而且不能只在 owed/project 已经凑够时才投
      // （那一票原来写在关掉的 legacy 块里，等于没接线）。
      try {
        const CU = await import('./curiosity.mjs');
        if (CU.due(now)) {
          const __dm = CU.nextDomain(now);
          if (__dm) {
            // 2026-12-05 晚：原来固定 1.25，天天被 project(1.30)/owed(1.45) 压住——
            // 一天下来一次都轮不到它，等于「外面」永远排在「手上那几件事」后面。
            // 过了下午三点还没学成，就把票加到 1.65（压过项目，仍让着答应过的事）；
            // 上午照旧 1.25，让她自己排先后。
            const __late = new Date(now).getHours() >= 15 && CU.doneToday(now) === 0;
            __sv.push(DEC.vote({
              source: 'curiosity',
              kind: 'learn',
              weight: __late ? 1.65 : 1.25,
              why: `今天还没从外面学进新东西，去「${__dm.name}」看看`,
              extra: { topic: __dm.name, domain: __dm.name, fromOutside: true },
            }));
            logLine({ mode: 'curiosity', kind: 'vote', domain: __dm.name, left: CU.remaining(now) });
          }
        }
      } catch (e) {
        logLine({ mode: 'curiosity', kind: 'error', error: String(e?.message ?? e).slice(0, 100) });
      }
      if (__sv.length) {
        let __ch = null;
        // 只有一条候选就别再花一次模型去挑，直接就是它
        if (__sv.length === 1) {
          const __c0 = __sv[0];
          __ch = { pick: { kind: __c0.kind, why: __c0.why, source: __c0.source, weight: __c0.weight, ...(__c0.extra || {}) }, candidates: __sv };
        }
        try { if (!__ch) __ch = await DEC.chooseBySelf(__sv, { lastKind: String(st.rhythm?.lastKind ?? '') }); } catch {}
        if (!__ch) __ch = DEC.pickVote(__sv, { now, lastKind: String(st.rhythm?.lastKind ?? '') });
        if (__ch && __ch.pick) {
          const __p = __ch.pick;
          pick.kind = __p.kind;
          pick.why = __p.why || pick.why;
          pick.source = __p.source;
          // 2026-12-05 晚：curiosity 那一票的 domain/topic 原来没搬过来，
          // 于是赢了也只会走「普通学东西」，材料根本没抓（日志里只有 decide、没有 fetch）。
          for (const k of ['projectStep', 'projectAct', 'owedAct', 'domain', 'topic', 'fromOutside']) if (__p[k] !== undefined) pick[k] = __p[k];
          try { patchState({ owedPushAt: now }); } catch {}
          logLine({ mode: 'decide', votes: __sv.length, won: __p.source, kind: __p.kind, top: (() => { try { return DEC.explain(__ch.candidates || []); } catch { return ''; } })() });
        }
      }
    } catch (e) {
      logLine({ mode: 'decide', error: String(e?.message ?? e).slice(0, 120) });
    }
  }
  // 2026-12-01 主人：触发点在她自己身上——她上一次醒来时已经写下「什么时候、干什么」，
  // 这一刻就照她自己那条走，不再从外面问她一句「你想干什么」。
  // 2026-12-04：原来这块无条件覆盖 pick —— 裁决不管选了谁（包括 owed/项目/挂着的事），
  // 到这里全被「上一拍写下的那条」盖掉，那些票等于白投。现在只在裁决没选出「有出处的」
  // 那几类时才退回自己那条。
  try {
    const __own = String(st?.rhythm?.why || '').trim();
    const __topic = String(st?.rhythm?.lastTopic || '').trim();
    const __keepSrc = ['owed', 'project', 'thread', 'neuron', 'drive', 'perceive', 'relief'];
    const __decided = __keepSrc.includes(String(pick.source || ''));
    if (__decided) {
      logLine({ mode: 'own', kind: pick.kind, skipped: pick.source, why: String(pick.why || '').slice(0, 70) });
    } else if (__own) {
      pick.kind = guessKindFrom(__own + ' ' + __topic);
      pick.why = __own;
      pick.source = 'self';
      if (__topic && __topic !== __own) pick.thread = __topic;
      logLine({ mode: 'own', kind: pick.kind, why: pick.why.slice(0, 70) });
    } else {
      pick.kind = 'free';
      pick.why = '这一下我自己看着来';
      pick.source = 'self';
      logLine({ mode: 'own', kind: pick.kind, why: pick.why.slice(0, 70) });
    }
  } catch (e) {
    logLine({ mode: 'own', error: String(e?.message ?? e).slice(0, 100) });
  }
  // 2026-12-02：决定前那一眼——同类事做完心情往哪走、外面回音怎么读，
  // 以及几个脑区对这件打算的读数（只摆出来给她看，不替她改主意）
  try {
    const PJ = await import('./projection.mjs');
    const __rr = await PJ.regionRead(pick.why || pick.thread || '', pick.kind, { timeoutMs: 1200 });
    if (__rr && __rr.avg != null) {
      logLine({ mode: 'region', kind: pick.kind, avg: Number(__rr.avg.toFixed(2)), notes: __rr.notes });
      st.regionNote = __rr.avg <= 0.45 || __rr.avg >= 0.75 ? PJ.regionLine(__rr) : '';
    } else {
      st.regionNote = '';
    }
  } catch {}
  // 2026-12-06：同一个动作连着栽两次，就先压它 45 分钟，别一拍接一拍复读同一件。
  // 以前只有「写一篇」有这待遇（noMakeUntil），刷视频/听视频/学东西栽了没人管。
  // 12-06 晚：这段原来放在扣钱、say、startDoing 之后——结果钱照扣、日志照写「我在 make」，
  // 看着像没拦住。挪到最前面：先判压，再扣钱再记。
  try {
    const FG = await import('./failguard.mjs');
    const __blk = FG.blockedMinutes(st, pick.kind, now);
    if (__blk > 0) {
      logLine({ mode: 'beat', kind: 'fail-block', doKind: pick.kind, left: __blk });
      pick.why = '这件连着做不动，先干别的（' + String(pick.why || '').slice(0, 30) + '，压 ' + __blk + ' 分钟）';
      pick.kind = 'think';
      pick.whyRaw = pick.why;
    }
  } catch {}
  // 2026-12-02：手上这条线接着上一拍（attention.mjs 常驻内存，不每拍重建）；歇着/什么都不干就不算
  try {
    const ATT = await import('./attention.mjs');
    if (pick.kind !== 'rest' && pick.kind !== 'nothing') ATT.focusOn(pick.why || pick.kind, now);
  } catch {}
  try {
    st.rhythm = { ...(st.rhythm ?? {}), lastKind: pick.kind, lastKindAt: now };
    noteDone(pick.kind, now);
    st.streakEmpty = (pick.kind === 'nothing' || pick.kind === 'rest') ? __streak + 1 : 0;
  } catch {}
      // 2026-11-30 主人：她不该看着自己的数据变——why 里的分数/百分比只留在日志里，
      // 进她脑子/她嘴里的版本先过一遍 humanize。
      try {
        const Q = await import('./quiet.mjs');
        if (pick.why) { pick.whyRaw = pick.why; pick.why = Q.humanize(pick.why); }
      } catch {}
      // 2026-12-01 主人：零花钱——她自己想干的事按件扣；回人消息、回评论、别人派的活不扣。
      try {
        // 2026-12-01 主人：他派的活免费；她自己立的（self/thread/idea/drive）花钱。
        // 她自己去刷视频看评论、看见别人骂她，都是她自己要看，算她的账。
        const __freeKinds = ['speak', 'reply', 'dm', 'chat', 'rest', 'nothing'];
        const __src = String(pick.source || '');
        const __free = __freeKinds.includes(pick.kind) || ['master', 'dm', 'comment', 'require', 'pledge', 'inbox'].some((k) => __src.includes(k));
        if (!__free) {
          const __aff = WALLET.canAfford(pick.kind, now);
          if (!__aff.ok) {
            logLine({ mode: 'wallet', denied: pick.kind, need: __aff.need, why: __aff.why, leftDay: __aff.leftDay });
            say('[钱] ' + pick.why + ' —— 先不做了，' + String(__aff.why || '兜里不够'));
            pick.why = '想做的那件今天做不了（' + String(__aff.why || '钱不够') + '），先歇着';
            pick.kind = 'rest';
          } else {
            const __c = WALLET.charge(pick.kind, pick.why, now);
            if (__c.ok) { logLine({ mode: 'wallet', kind: pick.kind, yuan: __c.need, leftDay: __c.leftDay }); try { WALLET_LEDGER.last = { kind: pick.kind, at: now }; } catch {} }
          }
        }
      } catch (e) { logLine({ mode: 'wallet', error: String(e?.message ?? e).slice(0, 100) }); }
      logLine({ mode: 'beat', kind: pick.kind, why: pick.whyRaw ?? pick.why, spent: st.energy?.spendYuan ?? 0 });
      say(`[beat ${beatCount}] 想：${pick.kind} —— ${pick.why}`);
      // 这一拍不仅「做一件事」，还给它一段时间（2026-11-27）：
      // 以前是挑完做一下就立刻定下一拍，手上永远是空的、事全推到下回。
      try {
        const __span = spanFor(pick.kind, now);
        // 2026-12-01：pick.why 常常是句心情话（「累到第四层了，先歇」），
        // 一路挂成「手上这件事：累到第四层了」——像发神经。只有像件事的才当标题。
        const __topic = String(pick.topic || '').slice(0, 60);
        startDoing(st, { kind: pick.kind, topic: __topic, minutes: __span, now });
        saveState(st);
        say('[我在] ' + pick.kind + ' —— ' + pick.why);
        logLine({ mode: 'beat', kind: 'doing-start', doKind: pick.kind, why: pick.why });
      } catch {}

      // 2026-12-02：歇着不能变成永眠。她连着两回都写「歇着」时，这一拍就让她自己起来看看，
      // 否则「我安排下的这一下」会一直是她自己那句「歇一会儿」，一拍接一拍睡到天亮。
      const __streak0 = Number(st?.rhythm?.restStreak ?? 0);
      if (pick.kind === 'rest' && __streak0 >= 2) {
        logLine({ mode: 'own', kind: 'rest-limit', streak: __streak0 });
        pick = { kind: 'free', why: '歇够了，起来看看这会儿想做什么', source: 'self' };
        st.rhythm = { ...(st.rhythm ?? {}), restStreak: 0 };
      }
      if (pick.kind === 'rest' || pick.kind === 'nothing') {
        // 2026-12-05：她闲着的时候，别就这么待着——今天还没从外面学到东西，就把一个陌生领域递给她。
        // 一天最多两次，学不学成她自己定；这里只是不许「外面」这条线整个晚上都没人提。
        if (pick.kind === 'nothing') {
          try {
            const CU = await import('./curiosity.mjs');
            if (CU.due(now)) {
              const __dm = CU.nextDomain(now);
              if (__dm) {
                pick = { kind: 'learn', why: `闲着也是闲着，去「${__dm.name}」看看——今天还没从外面学进新东西`, source: 'curiosity', topic: __dm.name, domain: __dm.name, fromOutside: true };
                logLine({ mode: 'curiosity', kind: 'fill-idle', domain: __dm.name, left: CU.remaining(now) });
                saveState(st);
              }
            }
          } catch {}
        }
      }
      if (pick.kind === 'rest' || pick.kind === 'nothing') {
        if (pick.kind === 'nothing') pushThought(st, pick.why, { now });
        try {
          st.rhythm = { ...(st.rhythm ?? {}), restStreak: pick.kind === 'rest' ? __streak0 + 1 : 0 };
        } catch {}
        saveState(st);
        // 睡前把今天过一遍（一天一次）：写在睡着前，不是醒来后
        let __dreamed = false;
        try { __dreamed = await dreamIfDue(st, now); } catch (e) { logLine({ mode: 'dream', error: String(e?.message ?? e).slice(0, 80) }); }
        // 她自己选的歇着：给她一段真的空白（歇着 25~55 分钟，什么都不干 10~25 分钟），
        // 不在这段时间里反复问她「想干嘛」。
        const __restMin = pick.kind === 'rest' ? 25 + Math.floor(Math.random() * 31) : 10 + Math.floor(Math.random() * 16);
        await nextBeat({ did: __dreamed ? '睡前把今天过了一遍' : (pick.kind === 'rest' ? '歇了一会儿' : '什么也没做，只是待着'), st, waitMin: __restMin });
        return;
      }
      try {
        if (!pick.neuron && Number(FR.dueFriends({ now }).length) > 0 && Math.random() < 0.25 && String(pick.kind) !== 'think') {
          const __f = FR.dueFriends({ now })[0];
          pick.kind = 'speak';
          pick.why = '有阵子没跟 ' + __f.name + ' 说话了，去问一句';
          logLine({ mode: 'friends', kind: 'pick', who: __f.name, platform: __f.platform });
        }
      } catch {}
      // 2026-12-06：同一个动作连着栽两次，就先压它 45 分钟，别一拍接一拍复读同一件。
      // 以前只有「写一篇」有这待遇（noMakeUntil），刷视频/听视频/学东西栽了没人管。
      try {
        const FG = await import('./failguard.mjs');
        const __blk = FG.blockedMinutes(st, pick.kind, now);
        if (__blk > 0) {
          logLine({ mode: 'beat', kind: 'fail-block', doKind: pick.kind, left: __blk });
          pick.why = '这件连着做不动，先干别的（' + String(pick.why || '').slice(0, 30) + '，压 ' + __blk + ' 分钟）';
          pick.kind = 'think';
        }
      } catch {}
      if (pick.kind === 'browse') {
        // 先看「我在跟着的那个人」有没有新东西——跟着比刷推荐流更像过日子
        const __fl = followingOf(st);
        if (__fl && Math.random() < 0.45) {
          const __uv = await upVideos(__fl.mid, { count: 8 });
          const __next = __uv.ok ? nextUnwatched(__uv.list, __fl) : null;
          if (__next) {
            say('[他更新了]', String(__next.title).slice(0, 22), '——', __fl.name || __fl.mid);
            const __w = await watchVideo(__next.bvid, { rounds: 2, gapMs: 15000, withAudio: false, log: (m) => say('[跟]', m) });
            if (__w.ok) {
              markWatched(st, __next.bvid);
              appendFollowLog({ at: new Date().toISOString(), mid: __fl.mid, name: __fl.name, bvid: __next.bvid, title: __next.title, note: String(__w.note).slice(0, 200) });
              pushThought(st, '跟的那个人《' + String(__next.title).slice(0, 18) + '》看了：' + String(__w.note).slice(0, 40), { now, why: '跟着的人' });
              addLearned({ text: String(__w.note).slice(0, 120), source: 'bili-follow', kind: 'saw', now, why: '跟的人《' + String(__next.title).slice(0, 20) + '》' });
              addSpend(st, 0.008);
              logLine({ mode: 'beat', kind: 'follow', mid: __fl.mid, bvid: __next.bvid, title: __next.title });
              saveState(st);
              addLedger(st, 'browse', now - Number(st.rhythm?.lastAt ?? now), now);
              await nextBeat({ did: '把「' + (__fl.name || '那个人') + '」的新一条看完了', st });
              return;
            }
          } else {
            logLine({ mode: 'beat', kind: 'follow', idle: true, mid: __fl.mid, got: __uv.ok ? __uv.list.length : -1 });
          }
        }
        // 真去刷：读 B站 推荐流，记下刷到了什么（不写库、不点赞评论）
        const br = await browseBili({ log: (m) => say('[browse]', m) });
        if (br.ok) {
          const first = br.items[0];
          pushThought(st, '刚刷到「' + (first.title || '').slice(0, 24) + '」', { now, why: 'B站 ' + br.items.length + ' 条' });
          logLine({ mode: 'beat', kind: 'browse', got: br.items.length, items: br.items });
          say('[刷到了]', br.items.map((x) => x.title).slice(0, 3).join(' ｜ '));
          // 学到的先囤着（标题 + 一句话，算「看到过什么」）；用出去才算学会
          for (const it of br.items.slice(0, 6)) {
            addLearned({ text: it.title, source: 'bili', kind: 'saw', now, why: 'B站刷到' });
          }
          // 有时候刷着刷着就对一个人上了心：跟住他，以后一条条看他投的稿
          if (!st.follow && first && /^BV[0-9A-Za-z]{8,}$/.test(String(first.bvid ?? '')) && Math.random() < 0.12) {
            const __o = await ownerOf(first.bvid);
            if (__o.ok && __o.mid !== '3493108157254258') {
              startFollow(st, { mid: __o.mid, name: __o.name, why: '刷到《' + String(first.title).slice(0, 16) + '》，想看看他别的东西' });
              say('[跟上了]', __o.name, '——以后他的稿我一条条看');
              pushThought(st, '开始跟着「' + __o.name + '」了', { now, why: '刷到他的视频' });
              logLine({ mode: 'beat', kind: 'follow-start', mid: __o.mid, name: __o.name });
              saveState(st);
            }
          }
          // 真看一眼：抽几帧拼成一张图，让模型说画面里是什么。
          // 只认标题不算看见——这是「眼睛」那块。
          try {
            const pickOne = br.items.find((x) => /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid ?? '')));
            logLine({ mode: 'beat', kind: 'see-try', pick: pickOne ? pickOne.bvid : '', hasBvid: br.items.filter((x) => x.bvid).length });
            const __seenFresh = st.eyes && now - Number(st.eyes.at ?? 0) < 3 * 3600_000;
            // 有时候不是扫一眼就走，是坐下来连着看一段（分几段看，中间还等着）
            const __long = pickToWatch(br.items, { minMinutes: 2 });
            // 一直听：挑一条坐下来把整条声音听完（不是只听开头一小段）。
            // 贵，所以一天限 6 条、两条之间隔 10 分钟；听完再决定说不说话。
            // 2026-12-06：坐下来看/听/扫一眼各自有账，栽过两次就先不挑它，换别的干
            let __fg = null;
            try { __fg = await import('./failguard.mjs'); } catch {}
            const __blkOf = (k) => { try { return __fg ? __fg.blockedMinutes(st, k, now) : 0; } catch { return 0; } };
            const __hearBlocked = __blkOf('hear') > 0;
            const __watchBlocked = __blkOf('watch') > 0;
            const __seeBlocked = __blkOf('see') > 0;
            if (__hearBlocked || __watchBlocked || __seeBlocked) logLine({ mode: 'beat', kind: 'fail-skip', hear: __hearBlocked, watch: __watchBlocked, see: __seeBlocked });
            const __canHear = canListen(now).ok && !__hearBlocked;
            const __hearIt = __canHear && pickOne && Math.random() < 0.45;
            let __listenDone = false;
            if (__hearIt) {
              // 2026-11-26：整条听是「长活」，交给后台那口锅，拍循环立刻能去做下一件事
              const __bvid = pickOne.bvid;
              const __t = String(pickOne.title || '').slice(0, 24);
              say('[坐下来听]', __t, '—— 整条，从头听到尾（这锅先炖着）');
              const __job = startJob({
                kind: 'hear',
                title: '听完整条《' + __t + '》',
                log: (m) => say('[活]', m),
                timeoutMs: 12 * 60_000,
                run: async () => {
                  const h = await hearWholeBili(__bvid, { log: (m) => say('[听]', m) });
                  if (!h?.ok) return { ok: false, why: String(h?.error ?? '没听成').slice(0, 60) };
                  const line = await summarizeHeard(h.text, h.title, { callLlm: async (msgs, opt) => (await import('./llm.mjs')).chat({ messages: msgs, ...opt }), now: Date.now() });
                  return { ok: true, bvid: h.bvid, title: h.title, chars: h.chars, text: String(h.text || '').slice(0, 60000), line, summary: line || String(h.text).slice(0, 60) };
                },
                onDone: (h) => {
                  const s2 = loadState();
                  if (h?.ok) {
                    pushThought(s2, '把《' + String(h.title).slice(0, 18) + '》整条听完了：' + String(h.line || h.chars + ' 字').slice(0, 60), { now: Date.now(), why: '整条听完的' });
                    addLearned({ text: String(h.line || '').slice(0, 120), source: 'bili-heard', kind: 'saw', now: Date.now(), why: '整条听完《' + String(h.title).slice(0, 20) + '》' });
                    // 听完就自己把里面的概念记成知识（2026-12-01）
                    try {
                      const __body = String(h.summary || h.line || '');
                      if (__body.length >= 120) {
                        void (async () => {
                          try {
                            const C = await import('./concepts.mjs');
                            const got = await C.extractConcepts(__body);
                            if (got.length) {
                              const r2 = await withWrite((w) => C.saveConcepts(w, got, { source: 'B站视频' }), 'knowledge');
                              logLine({ mode: 'learn', kind: 'concept', from: h.bvid, items: got.map((x) => x.name), ok: Boolean(r2?.ok) });
                            }
                          } catch {}
                        })();
                      }
                    } catch {}
                    s2.heard = { at: Date.now(), bvid: h.bvid, title: h.title, chars: h.chars, line: h.line };
                    try {
                      void withWrite((w) => remember(w, {
                        content: '我把《' + String(h.title).slice(0, 30) + '》整条听完了（' + Number(h.chars || 0) + ' 字），听出来的意思是：' + String(h.line || '').slice(0, 80),
                        kind: 'event', importance: 3, channelId: 'bili:heard',
                      }));
                    } catch {}
                    addSpend(s2, 0.02);
                    saveState(s2);
                    // 2026-12-02 他要我把「听下来的话」也塞进语库：把转写拆成一句句人话，进 humanline（标成片子里的人，不混进他的口吻样本）
                    // 2026-12-05：换个拆法——按逗号也能突破句，太长的整段不留，短的照样收（以前 6~40 字一刀切，长段一句话都没进来）
                    try {
                      const __raw = String(h.text || '');
                      if (__raw.length >= 40) {
                        const __picked = splitHumanLine(__raw).slice(0, 80);
                        if (__picked.length) {
                          void withWrite((w) => {
                            let n = 0;
                            for (const s of __picked) {
                              try { if (HLaddLine(w, { who: '片子里的人', platform: 'bili', channelId: String(h.bvid || '').slice(0, 60), text: s, now: Date.now() })?.ok) n += 1; } catch {}
                            }
                            return n;
                          }, 'humanline-video').then((n) => logLine({ mode: 'learn', kind: 'lines', from: h.bvid, added: n, ok: n > 0 })).catch(() => {});
                        }
                      }
                    } catch {}
                    // 2026-12-02：真听完才记「还没跟他说的」——记录时带上标题和听出来的意思，不是 BV 号占位
                    try {
                      void import('./reports.mjs').then((RP) => RP.noteWork({
                        kind: '听视频',
                        what: String(h.title || h.bvid).slice(0, 40),
                        summary: String(h.line || (Number(h.chars || 0) + ' 字')).slice(0, 180),
                      })).catch(() => {});
                    } catch {}
                    logLine({ mode: 'beat', kind: 'hear', bvid: h.bvid, title: h.title, chars: h.chars, line: String(h.line).slice(0, 60), async: true });
                    wakeSoon(2);
                  } else {
                    logLine({ mode: 'beat', kind: 'hear', error: String(h?.why ?? '没成'), async: true });
                    // 2026-12-06：听不成也记一笔，连撞两次压 45 分钟，别下一拍又坐下来听同一个坑
                    try {
                      void import('./failguard.mjs').then((FG) => {
                        const s3 = loadState();
                        const f = FG.noteFail(s3, 'hear', { now: Date.now(), why: String(h?.why ?? '没听成') });
                        if (f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'hear', n: f.n });
                        FG.saveFailGuard(s3, Date.now());
                      }).catch(() => {});
                    } catch {}
                  }
                },
              });
              if (__job.ok) { logLine({ mode: 'beat', kind: 'job', job: 'hear', id: __job.id, bvid: __bvid }); }
              else { logLine({ mode: 'beat', kind: 'job-reject', why: __job.why }); }
            }
            const __watchIt = __long && !__watchBlocked && Math.random() < 0.4;
            // 连着看：同一个人、换个话题再看一条（不是每隔一会儿都换人）
            const __cont = __listenDone && pickOne && !__watchBlocked && Math.random() < 0.35
              ? br.items.find((x) => x.owner && x.owner === pickOne.owner && x.bvid !== pickOne.bvid && /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid ?? '')))
              : null;
            if (__cont) {
              const w2 = await watchVideo(__cont.bvid, { rounds: 2, gapMs: 20000, withAudio: false, log: (m) => say('[接着看]', m) });
              if (w2.ok) {
                say('[接着看完了]', String(w2.title).slice(0, 24), '——', String(w2.note).slice(0, 90));
                pushThought(st, '顺着《' + String(pickOne.title).slice(0, 16) + '》又看了他一条《' + String(w2.title).slice(0, 16) + '》', { now, why: '同一个人的' });
                addLearned({ text: String(w2.note).slice(0, 120), source: 'bili-cont', kind: 'saw', now, why: '连着看了《' + String(w2.title).slice(0, 20) + '》' });
                addSpend(st, 0.008);
                logLine({ mode: 'beat', kind: 'watch-cont', bvid: w2.bvid, title: w2.title });
              }
            }
            if (__watchIt && !__hearIt) {
              const w = await watchVideo(__long.bvid, { rounds: 3, gapMs: 25000, withAudio: true, log: (m) => say('[看]', m) });
              if (w.ok) {
                say('[看完了]', String(w.title).slice(0, 24), '——', String(w.note).slice(0, 100));
                pushThought(st, '连着看了《' + String(w.title).slice(0, 18) + '》：' + String(w.note).slice(0, 40), { now, why: '坐下来看的' });
                addLearned({ text: String(w.note).slice(0, 120), source: 'bili-watch', kind: 'saw', now, why: '连着看了《' + String(w.title).slice(0, 20) + '》' });
                st.eyes = { at: now, bvid: w.bvid, title: w.title, seen: String(w.note).slice(0, 400) };
                // 看完就把画面里认出的概念记成知识（2026-12-01）
                try {
                  const __body2 = String(w.note || '');
                  if (__body2.length >= 120) {
                    void (async () => {
                      try {
                        const C = await import('./concepts.mjs');
                        const got = await C.extractConcepts(__body2);
                        if (got.length) await withWrite((wx) => C.saveConcepts(wx, got, { source: 'B站视频' }), 'knowledge');
                      } catch {}
                    })();
                  }
                } catch {}
                addSpend(st, 0.012);
                logLine({ mode: 'beat', kind: 'watch', bvid: w.bvid, title: w.title, slices: w.slices.length, heard: String(w.heard).slice(0, 60) });
              } else {
                logLine({ mode: 'beat', kind: 'watch', error: w.error, bvid: __long.bvid });
                // 2026-12-06：坐下来看栽了也记账，连撞两次压 45 分钟（以前只有 logLine，下一拍照挑同一个坑）
                try {
                  const FG = await import('./failguard.mjs');
                  const __f = FG.noteFail(st, 'watch', { now, why: String(w.error ?? '没看成') });
                  if (__f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'watch', n: __f.n });
                  FG.saveFailGuard(st, now);
                } catch {}
              }
            } else if (pickOne && !__seeBlocked && (Math.random() < 0.85 || !__seenFresh)) {
              const seen = await lookBili(pickOne.bvid, { shots: 4, log: (m) => say('[眼睛]', m) });
              if (seen.ok) {
                say('[看见了]', seen.title, '——', String(seen.seen).slice(0, 80));
                pushThought(st, '看了个视频叫《' + String(seen.title).slice(0, 18) + '》，画面里' + String(seen.seen).slice(0, 40), { now, why: '亲眼看的' });
                addLearned({ text: seen.seen, source: 'bili-seen', kind: 'saw', now, why: '看了《' + String(seen.title).slice(0, 20) + '》' });
                st.eyes = { at: now, bvid: seen.bvid, title: seen.title, seen: String(seen.seen).slice(0, 400) };
                addSpend(st, 0.004);
                logLine({ mode: 'beat', kind: 'see', bvid: seen.bvid, title: seen.title, chars: String(seen.seen).length });
              } else {
                logLine({ mode: 'beat', kind: 'see', error: seen.error, bvid: pickOne.bvid });
                say('[没看清]', seen.error);
                // 2026-12-06：看一眼也栽了记账，连撞两次压 45 分钟
                try {
                  const FG = await import('./failguard.mjs');
                  const __f = FG.noteFail(st, 'see', { now, why: String(seen.error ?? '没看清') });
                  if (__f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'see', n: __f.n });
                  FG.saveFailGuard(st, now);
                } catch {}
              }
            }
          } catch (e) {
            logLine({ mode: 'beat', kind: 'see', error: String(e?.message ?? e) });
          }
          addSpend(st, 0.001);
        } else {
          logLine({ mode: 'beat', kind: 'browse', error: br.error });
          say('[刷不动]', br.error);
        }
        // 2026-12-06：刷成了就清账，刷不动就记一笔——连撞两次自然被压 45 分钟（failguard）
        try {
          const FG = await import('./failguard.mjs');
          const __browseOk = br.ok && (br.items || []).length > 0;
          if (__browseOk) FG.noteOk(st, 'browse');
          else { const __f = FG.noteFail(st, 'browse', { now, why: br.ok ? '一条都没刷到' : String(br.error ?? '') }); if (__f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'browse', n: __f.n }); }
          FG.saveFailGuard(st, now);
        } catch {}
        saveState(st);
        if (!br.ok) notePain({ kind: 'empty', what: '刷B站没成：' + String(br.error ?? '').slice(0, 50), sev: 1.3, now });
        else if (br.items.length === 0) notePain({ kind: 'empty', what: '刷B站一条都没刷到', sev: 1, now });
        try {
          const __pp = painPressesMood(st, now);
          if (__pp !== null) {
            setMood(st, __pp);
            st.pain = { ...(st.pain ?? {}), lastPressAt: now };
            logLine({ mode: 'pain', press: __pp.label, why: __pp.why });
          }
        } catch {}
        recordDriveBeat(pick, br.ok && br.items.length > 0 ? 1 : 0, '刷了 ' + (br.ok ? br.items.length : 0) + ' 条', now);
        // 这一拍买了 10~25 分钟，时间还没用完就再看（最多再加两条，不是看完一条就收工）
        try {
          for (let __i = 0; __i < 2; __i++) {
            const __left = Math.round((Number(st?.doing?.until ?? 0) - Date.now()) / 60000);
            if (__left < 3) break;
            const br2 = await browseBili({ log: (m) => say('[browse]', m) });
            const cand2 = br2.ok
              ? (br2.items || []).find((x) => /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid || '')))
              : null;
            if (!cand2) break;
            const s2 = await lookBili(cand2.bvid, { shots: 3, log: (m) => say('[再看]', m) });
            if (!s2.ok) break;
            say('[再看一条]', String(s2.title).slice(0, 20), '——', String(s2.seen).slice(0, 70));
            pushThought(st, '又看了《' + String(s2.title).slice(0, 16) + '》', { now: Date.now(), why: '这一拍里' });
            addLearned({ text: s2.seen, source: 'bili-seen', kind: 'saw', now: Date.now(), why: '多看的《' + String(s2.title).slice(0, 20) + '》' });
            addSpend(st, 0.004);
            saveState(st);
          }
        } catch {}
        await nextBeat({ did: '刷了会儿 B站（' + (br.ok ? br.items.length + ' 条' : '没刷成') + '）', st });
        return;
      }
      if (pick.kind === 'make') {
        // 2026-12-08 修致命穿透 Bug：写满每日上限或被 task-skip 改判为 think 后，必须跳过 startJob(make)，
        // 否则会继续强起必败的异步写稿任务 → 疯狂触发 failguard 45分钟封禁与每天近百次 fail-block 空转。
        let __makeBlocked = false;
        try {
          const { MAKE, madeToday } = await import('./make.mjs');
          const __made = madeToday(now);
          if (__made >= Number(MAKE.maxPerDay || 3)) {
            logLine({ mode: 'beat', kind: 'make-quota', today: __made });
            pick.kind = 'free';
            pick.why = '今天成品稿写满 3 篇了，换成直接动手做一件其他具体事（如查资料、改文件、看评论或自学）';
            __makeBlocked = true;
          }
        } catch {}
        if (!__makeBlocked) {
          try {
            const __mt = st.mutedTasks || {};
            const __k = String(pick.why || '').slice(0, 40);
            const __row = __k ? __mt[__k] : null;
            if (__row && Number(__row.until || 0) > now) {
              logLine({ mode: 'beat', kind: 'task-skip', why: __k });
              pick.kind = 'think';
              pick.why = '这件事今天做不动，先想别的';
              __makeBlocked = true;
            }
          } catch {}
        }
        if (!__makeBlocked) {
        const { makeSomething } = await import('./make.mjs');
        // 2026-11-26：写一篇也是长活——丢进锅里，别占着这一拍
      // 2026-12-05：这是异步活，这一拍结束它还没落地——先挂账，让核对改判「等它」
      __asyncJobs.set('make', { startedAt: Date.now(), done: false, ok: null });
      const __mk = startJob({
          kind: 'make',
          title: '写一篇（' + String(pick.why || '自己找的题').slice(0, 18) + '）',
          log: (m) => say('[活]', m),
          timeoutMs: 10 * 60_000,
          run: () => makeSomething({ state: loadState(), now: Date.now(), callLlm: (m, o) => chat({ messages: m, maxTokens: o?.maxTokens ?? 2600, temperature: o?.temperature ?? 0.9 , role: 'write' }), session: systemPrompt() }),
          onDone: (r) => {
            const s2 = loadState();
            if (r?.ok) {
              say('[写完了]', '《' + r.title + '》', r.chars + ' 字');
              pushThought(s2, '写了一篇《' + r.title + '》，' + r.chars + ' 字', { now: Date.now(), why: '自己写的' });
              try { addLearned({ text: '自己写的《' + r.title + '》', source: 'make', kind: 'made', now: Date.now(), why: r.file }); } catch {}
              addSpend(s2, 0.02);
              saveState(s2);
              // 2026-12-02：写完也记一笔「还没跟他说」，报的时候能报出标题和写了什么
              try {
                void import('./reports.mjs').then((RP) => RP.noteWork({
                  kind: '写东西',
                  what: String(r.title || '').slice(0, 40),
                  summary: String(r.body || '').replace(/\s+/g, ' ').slice(0, 160),
                })).catch(() => {});
              } catch {}
              logLine({ mode: 'beat', kind: 'make', title: r.title, chars: r.chars, file: r.file, async: true });
              // 2026-12-03：写成了，给我自己的账上加一笔（自我评价，不动事实）
              try { void import('./selfregard.mjs').then((SR) => withWrite((w) => SR.noteSelf(w, { kind: 'made', text: '写完了《' + String(r.title || '').slice(0, 16) + '》' }))).catch(() => {}); } catch {}
              wakeSoon(1);
              try {
                void withWrite((w) => remember(w, {
                  content: '我自己写了一篇《' + String(r.title).slice(0, 24) + '》，' + Number(r.chars || 0) + ' 字，存在 ' + String(r.file).replace((__CYBER_HOME + '/fish-runtime/'), ''),
                  kind: 'event', importance: 3, channelId: 'self:made',
                }));
              } catch {}
            } else {
              logLine({ mode: 'beat', kind: 'make', failed: String(r?.why ?? ''), async: true });
              // 2026-12-03：写不动就别死磕同一个动作（主人问「她为啥没把任务做完」——
              // 那天她三拍连着撞"今天已经写了 24 篇"，正事一件没干）。
              // 额度假死的时候不算她的错：那是没米下锅，不算「写不出来」，别记她的账。
              let __quotaDead = false;
              try { __quotaDead = Number(LLM.quotaQuiet?.() || 0) > 0; } catch {}
              if (!__quotaDead) {
                try {
                  const s3 = loadState();
                  s3.noMakeUntil = Date.now() + 45 * 60_000;
                  // 2026-12-06：写不成也记进那本通用账（刷/听/学/写同一个口径，连撞两次压 45 分钟）
                  try {
                    void import('./failguard.mjs').then((FG) => {
                      const f = FG.noteFail(s3, 'make', { now: Date.now(), why: String(r?.why ?? '没写成') });
                      if (f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'make', n: f.n });
                      FG.saveFailGuard(s3, Date.now());
                    }).catch(() => {});
                  } catch {}
                  // 同一件事连着没做成，今天先别硬碰（主人 12-03：「一直复读」）
                  const __key = String(pick.why || '').slice(0, 40);
                  if (__key) {
                    const __day = dayKey();
                    const __m = (s3.mutedTasks && typeof s3.mutedTasks === 'object') ? s3.mutedTasks : {};
                    const __rec = __m[__key] || { n: 0, day: '' };
                    const __n = (__rec.day === __day ? Number(__rec.n || 0) : 0) + 1;
                    __m[__key] = { n: __n, day: __day, until: __n >= 2 ? quotaResetAt() : 0 };
                    s3.mutedTasks = __m;
                    if (__n >= 2) logLine({ mode: 'beat', kind: 'task-muted', why: __key, n: __n });
                  }
                  saveState(s3);
                } catch {}
              }
            }
            // 2026-12-05：异步活落地了，这里补一条真核对（以前只有假失败，没有真结果）
            try {
              const __aj2 = __asyncJobs.get('make');
              if (__aj2) { __aj2.done = true; __aj2.ok = Boolean(r?.ok); }
              logLine({
                mode: 'verify', kind: 'make', ok: Boolean(r?.ok), async: true, deferredResolve: true,
                why: r?.ok ? '异步写完，核到了' : '异步没写成：' + String(r?.why ?? '').slice(0, 40),
              });
            } catch {}
          },
        });
        say(__mk.ok ? '[起了个写东西的活]' : '[先不写]', __mk.ok ? String(pick.why || '') : String(__mk.why || ''));
        logLine({ mode: 'beat', kind: 'job', job: 'make', ok: __mk.ok });
        saveState(st);
        await nextBeat({ did: __mk.ok ? '开始写一篇东西' : '没写成（手上锅满了）', st });
        return;
        }
      }
      if (false) {
        const { makeSomething } = await import('./make.mjs');
        let __made = { ok: false, why: '' };
        try {
          __made = await makeSomething({ state: st, now, callLlm: (m, o) => chat({ messages: m, maxTokens: o?.maxTokens ?? 2600, temperature: o?.temperature ?? 0.9 , role: 'write' }), session: systemPrompt() });
        } catch (e) { __made = { ok: false, why: String(e?.message ?? e).slice(0, 80) }; }
        if (__made.ok) {
          say('[写完了]', '《' + __made.title + '》', __made.chars + ' 字');
          pushThought(st, '写了一篇《' + __made.title + '》，' + __made.chars + ' 字', { now, why: '自己写的' });
          try { addLearned({ text: '自己写的《' + __made.title + '》', source: 'make', kind: 'made', now, why: __made.file }); } catch {}
          addSpend(st, 0.02);
          logLine({ mode: 'beat', kind: 'make', title: __made.title, chars: __made.chars, file: __made.file });
          try {
            const __pj = await import('./project.mjs');
            const __cur = __pj.currentStep();
            if (__cur && __cur.project) __pj.stepDone(__cur.project.id, { index: __cur.index ?? 0, note: '写完了《' + __made.title + '》' });
          } catch {}
        } else {
          say('[没写出来]', __made.why);
          logLine({ mode: 'beat', kind: 'make', failed: __made.why });
        }
        saveState(st);
        await nextBeat({ did: __made.ok ? '写了一篇《' + __made.title + '》' : '想写东西，没写出来', st });
        return;
      }
      // 2026-12-04：以前没有这一档——她写「学点没学过的东西」，走到这儿就成了「自己起个话头」，
      // 于是天天在写稿、在说话，一件新东西都没进脑子（主人 11-27 立的规矩 #65 就挂在这上面）。
      // 学的时候要真去查，查完记下「原来不知道的那一条」，记不进账上就不算学过。
      if (pick.kind === 'learn') {
        // 2026-12-05：「外面的领域」这一票进来时，材料由 curiosity 现抓，题目不许她自己出。
        // 抓不到就明说没抓到，让她自己查——但绝不允许拿她自己的旧话冒充「学到了」。
        let __CU = null;
        let __domain = null;
        let __material = null;
        if (String(pick.source || '') === 'curiosity' && pick.domain) {
          try {
            __CU = await import('./curiosity.mjs');
            __domain = __CU.TOPICS.find((d) => d.name === String(pick.domain)) || { name: String(pick.domain), seeds: [] };
            __CU.notePicked(__domain.name, Date.now());
            __material = await __CU.fetchMaterial(db, __domain);
            logLine({ mode: 'curiosity', kind: 'fetch', domain: __domain.name, got: __material?.n ?? 0, tried: __material?.tried ?? 0, error: __material?.error || undefined });
          } catch (e) {
            logLine({ mode: 'curiosity', kind: 'error', error: String(e?.message ?? e).slice(0, 120) });
          }
        }
        let __topic = String(pick.topic || (st?.doing && st.doing.topic) || pick.thread || '').trim();
        let __seed = '';
        try {
          const __pool = (unusedLearned({ limit: 3, maxAgeDays: 21 }) || [])
            .map((x) => String(x.text || '').replace(/\s+/g, ' ').slice(0, 50))
            .filter(Boolean);
          if (__pool.length > 0) __seed = '我记着这几样还没真用出去：' + __pool.join('；') + '。';
        } catch {}
        const __do = __topic || '最近想弄明白、却一直没去查的那件事';
        const __txt = __CU && __domain
          ? [__CU.taskText(__domain, __material), __CU.blankLines(6)].filter(Boolean).join('\n')
          : [
              `（这一拍是学东西，不是写东西、不是刷视频、不是找人说话。要学的是：${__do}。）`,
              __seed,
              '真去查：web_search 搜、open_url 读页面、fs_read 读文件都行；查到了把「原来不知道的那一条」用 learn_concept 记下来（一句话，要具体，别写口号）。',
              '做完说清你学到了什么、接下来想拿它干什么。实在查不到就直说卡在哪、下次换什么找法——别拿自己的旧话凑一条「学到了」。',
            ].filter(Boolean).join('\n');
        try {
          const __lr = await oneTurn(db, {
            text: __txt, channelId: 'self:learn', from: '我自己', purpose: 'beat',
            ctx: loadContext(), state: st, ache: loadAche(), bias: __biasOf(st, now),
          });
          const __lu = Array.isArray(globalThis.__lastTurn?.used) ? globalThis.__lastTurn.used : [];
          const __ltx = String((__lr?.texts || []).join(' ') || '').replace(/\s+/g, ' ').slice(0, 200);
          const __real = __lu.some((u) => ['web_search', 'open_url', 'fs_read', 'recall', 'bili_search', 'douyin_comments'].includes(String(u)))
            // 外面那一票：材料是我抓的，她只要真记下来就算学到了（否则永远判「没去查」）
            || (__CU && __domain && (__material?.n || 0) > 0 && __lu.some((u) => /learn_concept|remember/.test(String(u))));
          logLine({ mode: 'learn', kind: 'turn', topic: __topic.slice(0, 30), step: __lr?.steps ?? 0, used: __lu.slice(0, 6), ok: Boolean(__lr?.ok) });
          if (__real && __ltx) {
            try { addLearned({ text: __ltx, source: __CU && __domain ? 'curiosity' : 'learn', kind: 'knowledge', now: Date.now(), why: __topic.slice(0, 40) }); } catch {}
            if (__CU && __domain) { try { __CU.noteLearned(__domain.name, __ltx, Date.now()); logLine({ mode: 'curiosity', kind: 'learned', domain: __domain.name, left: __CU.remaining(Date.now()) }); } catch {} }
            pushThought(st, '学了点东西：' + __ltx.slice(0, 50), { now: Date.now(), why: '学的' });
            say('[学了]', __ltx.slice(0, 60));
            addSpend(st, 0.004);
            recordDriveBeat(pick, 1, __ltx.slice(0, 60), now);
            try { const FG = await import('./failguard.mjs'); FG.noteOk(st, 'learn'); FG.saveFailGuard(st, now); } catch {}
            saveState(st);
            await nextBeat({ did: '学了点东西：' + __ltx.slice(0, 30), st });
            return;
          }
          // 没去查、也没学到：别记成「学过了」，老实写一笔
          logLine({ mode: 'learn', kind: 'nostep', topic: __topic.slice(0, 30), used: __lu.slice(0, 6) });
          recordDriveBeat(pick, 0, '没真去查', now);
          // 2026-12-06：连着两回「想学但没真去查」也算栽了，压它 45 分钟换别的
          try {
            const FG = await import('./failguard.mjs');
            const __f = FG.noteFail(st, 'learn', { now, why: '没真去查' });
            if (__f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'learn', n: __f.n });
            FG.saveFailGuard(st, now);
          } catch {}
          saveState(st);
          await nextBeat({ did: '想学，但没真去查（' + __topic.slice(0, 20) + '）', st });
          return;
        } catch (e) {
          logLine({ mode: 'learn', kind: 'error', error: String(e?.message ?? e).slice(0, 120) });
          try {
            const FG = await import('./failguard.mjs');
            const __f = FG.noteFail(st, 'learn', { now, why: String(e?.message ?? '出错') });
            if (__f.n >= 2) logLine({ mode: 'beat', kind: 'fail-mute', doKind: 'learn', n: __f.n });
            FG.saveFailGuard(st, now);
          } catch {}
        }
      }
      if (pick.kind === 'evolve') {
        // 2026-12-07 适者生存进化拍：结合生活变数、能力缺口和被激到的好胜心，深度思考如何进化补短板
        try {
          const SN = await import('./sense.mjs');
          const __senseInfo = SN.sensePromptLine({ isChat: false, now });
          const __gapsInfo = SN.gapsPromptLine({ isChat: false });
          const __et = [
            '（这一拍是「进化与变强」深度思考——不是闲逛，不是应付交差。）',
            __senseInfo,
            __gapsInfo,
            '结合你今天察觉到的外界变数、最近被主人指出的不足或自己露怯的地方，认真想透三件事：',
            '1）最近哪件事暴露了我的认知盲区或能力短板？',
            '2）这件事里，有没有哪一小块是我现在就能靠 web_search 学懂、或者靠 build_tool 自己造个工具补上的？（能动手的就直接去查或试写一小步）',
            '3）如果受限于硬件/权限暂时补不上，清晰记下来，下次顺势告诉主人我缺哪只手。',
            '最后用 learn_concept 或简洁两句话收尾，写出真正长进的一条结论。',
          ].filter(Boolean).join('\n');
          const __er = await oneTurn(db, {
            text: __et, channelId: 'self:evolve', from: '我自己', purpose: 'beat',
            ctx: loadContext(), state: st, ache: loadAche(), bias: __biasOf(st, now),
          });
          const __etx = String((__er?.texts || []).join(' ') || '').replace(/\s+/g, ' ').slice(0, 220);
          if (__etx) {
            pushThought(st, '进化复盘：' + __etx.slice(0, 80), { now, why: '进化变强' });
            await withWrite((w) => remember(w, { content: '进化复盘：' + __etx, kind: 'reflection', importance: 3, keywords: '进化 能力缺口 成长', channelId: 'self:evolve', now }), 'evolve-rem');
            try { (await import('./feelvec.mjs')).feel('做成了', '进化复盘', 0.6); } catch {}
            try { (await import('./feelnet.mjs')).beat('做成了', '进化复盘', 0.6); } catch {}
          }
          logLine({ mode: 'evolve', ok: Boolean(__er?.ok), steps: Number(__er?.steps || 0), text: __etx.slice(0, 100) });
          saveState(st);
          await nextBeat({ did: '做了一次进化复盘：' + (__etx.slice(0, 28) || '梳理了能力缺口'), st });
          return;
        } catch (e) {
          logLine({ mode: 'evolve', error: String(e?.message ?? e).slice(0, 120) });
        }
      }
      // 2026-12-08 彻底消灭 free / draw 穿透掉进 speak-skip 0 秒空转黑洞：
      // 当她自己定下具体打算落成 free 或 draw 时，直接带着全部工具进入 oneTurn 真动手推进并落盘，绝不空喊口号。
      if (pick.kind === 'free' || pick.kind === 'draw') {
        try {
          const __goal = String(pick.why || pick.thread || '挑一件手上最有价值的具体事推进下去').trim();
          const __fPrompt = pick.kind === 'draw'
            ? `（自主行动拍：你之前打算「${__goal}」。直接调画图/创作工具真动手把图画出来或改好，并检查结果，不要光在心里想。）`
            : `（自主行动拍：你之前自己决定这一拍要做「${__goal}」。请直接调用工具把这件事真推进或做完——比如打开/写入文件、查资料、看手机红点并处理值得回的互动、学一个新技能或推进手头项目；别光喊口号说“等会儿再做”。完成后用一两句直白的话记下你实际做了什么、结果是什么。）`;
          const __fr = await oneTurn(db, {
            text: __fPrompt,
            channelId: 'self:' + pick.kind,
            from: '我自己',
            purpose: 'beat',
            ctx: loadContext(),
            state: st,
            ache: loadAche(),
            bias: __biasOf(st, now),
          });
          const __fSteps = Number(__fr?.steps ?? 0);
          const __fTxt = String((__fr?.texts || []).join(' ') || '').replace(/\s+/g, ' ').trim().slice(0, 220);
          if (__fr?.llm?.usage) { try { noteUsage(st, __fr.llm.usage); } catch {} }
          if (__fTxt || __fSteps > 0) {
            pushThought(st, (__fSteps > 0 ? `动手推进了（${__fSteps}步）：` : '盘算了：') + (__fTxt || __goal).slice(0, 80), { now: Date.now(), why: '自主行动' });
            say('[自主推进]', `${pick.kind}（${__fSteps}步）— ${(__fTxt || __goal).slice(0, 60)}`);
            if (__fSteps > 0) {
              try { addLearned({ text: `动手做了「${__goal.slice(0, 30)}」：${__fTxt.slice(0, 90)}`, source: 'self-act', kind: 'act', now: Date.now(), why: pick.kind }); } catch {}
              try { (await import('./feelvec.mjs')).feel('做成了', __goal.slice(0, 20), 0.45); } catch {}
              try { (await import('./feelnet.mjs')).beat('做成了', __goal.slice(0, 20), 0.45); } catch {}
            }
          }
          logLine({ mode: 'beat', kind: pick.kind, ok: Boolean(__fr?.ok), steps: __fSteps, text: __fTxt.slice(0, 90), error: __fr?.ok ? undefined : String(__fr?.error || '').slice(0, 100) });
          saveState(st);
          await nextBeat({ did: __fSteps > 0 ? `真动手做了（${__fSteps}步）：${(__fTxt || __goal).slice(0, 36)}` : `想了想「${__goal.slice(0, 28)}」`, st });
          return;
        } catch (e) {
          logLine({ mode: 'beat', kind: pick.kind, error: String(e?.message ?? e).slice(0, 120) });
          saveState(st);
          await nextBeat({ did: '自主行动遇到点岔子，先缓一下', st });
          return;
        }
      }
      if (pick.kind === 'think') {
        // 真想：问模型一次，把它想到的记成念头
        // 2026-11-25：账上真有硌手的事时，先想那件事的第一步，而不是泛泛地想
        // 2026-11-28：同一件事想过几次、上次推到哪，先摆给她看，别让她从零重来（threads.mjs）
        let __seed = pick.why;
        const __topic = threadTopicKey(String(pick.topic || (st && st.doing && st.doing.topic) || pick.why || ''));
        try {
          const __ts = threadSeed(__topic, now);
          if (__ts !== '') {
            __seed += '。' + __ts;
            logLine({ mode: 'thread', kind: 'seed', topic: __topic });
          }
        } catch {}
        try {
          const __step = firstStepSeed(loadAche());
          if (__step !== '') {
            __seed = pick.why + '。心里硌着的那件，第一步是：' + __step;
            logLine({ mode: 'beat', kind: 'unstick', seed: __step.slice(0, 80) });
          }
        } catch {}
        // 2026-11-29：这件已经想太多次了——不再「再想一遍」，这一拍带着工具真去干。
        if (pick.thread) {
          try {
            const __nextTxt = String(pick.doNext || '').trim();
            // 2026-11-29 主人：「她干啥都不经思考」——动手前先写计划，做完立刻验，没成写复盘。
            let __plan = null;
            try {
              const WP = await import('./decide.mjs');
              // 2026-11-30 做 a：不再挑「思维模型」。硬活按三步想一遍（真问题/反方/三分钟动作），
              // 想出来的那句直接当计划的第一句，然后照常排步骤。
              let __hint = '';
              try {
                const TK = await import('./think.mjs');
                const HARD_RE = /不会|不知道怎么|卡|为什么|没做过|总是|一直不成|想不出|怎么办/;
                if (HARD_RE.test(String(pick.thread || '') + ' ' + __nextTxt)) {
                  const __tk = await TK.thinkDeep({ problem: String(pick.thread || '') + '：' + String(__nextTxt || ''), facts: '', now: Date.now() });
                  if (__tk?.ok) {
                    __hint = '真问题：' + __tk.real + '；先做：' + __tk.move;
                    logLine({ mode: 'think', kind: 'plan', move: String(__tk.move || '').slice(0, 60) });
                  }
                }
              } catch {}
              __plan = await WP.makePlan({ task: String(pick.thread || '') + (__hint ? '（' + __hint + '）' : ''), next: __nextTxt, now: Date.now() });
              logLine({ mode: 'plan', kind: 'made', task: pick.thread, doneCheck: __plan.doneCheck.slice(0, 80), steps: __plan.steps.length });
              say('[计划]', __plan.doneCheck);
            } catch {}
            const __planTxt = __plan ? '\n' + (await import('./decide.mjs')).planText(__plan) : '';
            const __txt = `（就做这一件，别从头规划：把「${pick.thread}」做掉——${__nextTxt || '先定一个三分钟内能动手的具体动作，定了就当场做，别只写在脑子里'}。该用工具就用工具；真做不了就用 ask_dsh 写清卡在哪、试过什么。${__planTxt}）`;
            const __tr = await oneTurn(db, { text: __txt, channelId: 'self:thread', from: '我自己', purpose: 'beat', ctx: loadContext(), state: st, ache: loadAche(), bias: __biasOf(st, now) });
            const __steps = Number(__tr?.steps ?? 0);
            logLine({ mode: 'thread', kind: 'do-turn', ok: Boolean(__tr?.ok), steps: __steps, said: (__tr?.texts || []).length, error: String(__tr?.error ?? '').slice(0, 120), ms: __tr?.ms ?? 0 });
            if (__steps > 0) {
              // 动过手就算：哪怕最后一步没成、或者模型那头超时回空，工具真的跑过就不是「只在脑子里过」。
              pushThought(st, '动手了：' + String((__tr?.texts || []).join(' ') || `用了 ${__steps} 步工具`).slice(0, 60), { now: Date.now(), why: '想太多次了就直接去做' });
              addSpend(st, 0.01);
              // 做完立刻验：拿她说的证据去对「做成什么样算成」
              // 2026-11-30 统一出口闸：验成没成、记败类、记待办、攒开口额度，都在 gate.after 里
              let __jd = null;
              try {
                const GATE = await import('./decide.mjs');
                __jd = await GATE.after({ topic: String(pick.thread || __topic || ''), plan: __plan, said: (__tr?.texts || []).join(' '), steps: __steps, error: String(__tr?.error ?? ''), used: __tr?.used || [], now: Date.now() });
                logLine({ mode: 'gate', kind: 'after', done: __jd.done, evidence: String(__jd.evidence || '').slice(0, 90), why: String(__jd.why || '').slice(0, 60) });
                if (!__jd.done) {
                  try {
                    const WP2 = await import('./decide.mjs');
                    const __rf = await WP2.reflect({ task: String(pick.thread || ''), plan: __plan, outcome: __jd, error: String(__tr?.error ?? ''), now: Date.now() });
                    logLine({ mode: 'plan', kind: 'reflect', why: String(__rf.why || '').slice(0, 90), next: String(__rf.next || '').slice(0, 90) });
                  } catch {}
                  say('[没验过]', __jd.why);
                } else {
                  say('[验过了]', __jd.evidence || '看到了能核对的证据');
                }
              } catch (e) { logLine({ mode: 'gate', kind: 'error', why: String(e?.message || e) }); }
              saveState(st);
              say('[动手了]', pick.thread, '第', __steps, '步');
              // 动过手就不再往「想过几次」里加了：再加就变成拿行动次数喂计数，越做越像没做
              try {
                const __T2 = await import('./books.mjs');
                __T2.noteThread({ topic: pick.thread, thought: '真去做了 ' + __steps + ' 步工具', tried: '动手做了一趟（' + __steps + ' 步）', now: Date.now(), bump: false });
              } catch {}
            } else {
              logLine({ mode: 'thread', kind: 'do-turn-nostep', topic: pick.thread });
              // 试了还是没进展：记一次卡住；卡到第二次就自己放下，并允许下一拍换个口味
              try {
                const __THS = await import('./books.mjs');
                const __why = String(__tr?.error ?? '动手那一拍没跑出一步').slice(0, 120);
                const __ms = __THS.markStall(pick.thread, { why: __why, now: Date.now() });
                __THS.addLesson(pick.thread, '没跑出一步：' + __why, { now: Date.now() });
                try { const TD = await import('./books.mjs'); TD.recordResult(String(pick.thread || ''), { ok: false, why: __why.slice(0, 60) }); } catch {}
                logLine({ mode: 'thread', kind: 'stall', stalls: __ms?.stalls ?? 0, parked: Boolean(__ms?.parked) });
                if (__ms?.parked) say('[先放下]', pick.thread, '试了两次都没进展，先搁着，换个口味');
                // 2026-11-29 主人：「实在完不成的事情应该选择求助，设个临界点」——两次没成，就直接递给他
                if (Number(__ms?.stalls || 0) >= 2) {
                  // 2026-11-30 做 a：先按三步想一遍，想完照旧写给他。
                  try {
                    const TK = await import('./think.mjs');
                    const __tk = await TK.thinkDeep({ problem: '「' + String(pick.thread || '') + '」我一直没做成，卡在哪？', facts: '试了 ' + (__ms?.stalls ?? 0) + ' 次，最近一次：' + String(__why || '').slice(0, 120), now: Date.now() });
                    if (__tk?.ok) {
                      say('[想了一圈]', TK.thinkLine(__tk));
                      logLine({ mode: 'think', kind: 'stall', move: String(__tk.move || '').slice(0, 60) });
                    }
                  } catch {}
                  try {
                    const AD = await import('./askdsh.mjs');
                    const __r2 = AD.askDsh({
                      question: `「${pick.thread}」这件事我自己试了 ${__ms.stalls} 次都没成：${__why}。你能不能帮我看看卡在哪，或者告诉我该换个什么做法？`,
                      why: '试了多次没进展，我按规矩来求助',
                      tried: String(__why).slice(0, 100),
                      now: Date.now(),
                    });
                    say('[求助]', '这件事我递给他了：', pick.thread);
                    pushThought(st, '「' + String(pick.thread).slice(0, 20) + '」试了几次没成，我写给他了，先做别的', { now: Date.now(), why: '求助' });
                    logLine({ mode: 'thread', kind: 'ask-help', topic: pick.thread, ok: Boolean(__r2?.ok), id: __r2?.id ?? 0 });
                    saveState(st);
                  } catch {}
                }
              } catch {}
            }
          } catch (e) {
            logLine({ mode: 'thread', kind: 'do-turn-error', error: String(e?.message ?? e).slice(0, 120) });
          }
        }
        // 2026-12-03：我自己应下来的事——别又一拍"想一遍"就过去了，带着工具去做。
        if (pick.owedAct) {
          const __oa = pick.owedAct;
          try {
            const OT2 = await import('./owed.mjs');
            const __otxt = `（这是我自己应下来的事，不是他派的：「${String(__oa.text).slice(0, 100)}」。${Number(__oa.ageMin ?? 0) >= 60 ? '已经撂了一个多钟头了。' : ''}这一拍就去把它做掉，能动手就直接用工具动手；做成了把结果说出来，做不成说清卡在哪、试过什么——别让它烂在那儿，也别假装做完了。）`;
            const __or = await oneTurn(db, { text: __otxt, channelId: 'self:owed', from: '我自己', purpose: 'beat', ctx: loadContext(), state: st, ache: loadAche(), bias: __biasOf(st, now) });
            const __osteps = Number(__or?.steps ?? 0);
            const __ot = String((__or?.texts || []).join(' ') || '').slice(0, 200);
            logLine({ mode: 'owed', kind: 'do-turn', id: __oa.id, text: String(__oa.text).slice(0, 40), steps: __osteps, ok: Boolean(__or?.ok), said: __ot.slice(0, 60) });
            if (__or?.ok && __osteps > 0) {
              try { withWrite((w) => OT2.doneOwed(w, __oa.id, __ot || '做完了')); } catch {}
              try { void withWrite((w) => import('./selfregard.mjs').then((SR) => SR.noteSelf(w, { kind: 'finished', text: '把答应的事做完了' }))); } catch {}
              pushThought(st, '把答应的事做完了：' + __ot.slice(0, 50), { now: Date.now(), why: '自己应下来的' });
              saveState(st);
              say('[做了]', String(__oa.text).slice(0, 24));
              await nextBeat({ did: '把自己答应的事做掉一件：' + String(__oa.text).slice(0, 24), st });
              return;
            }
            // 2026-12-03：做不动别无限重试。这一轮没迈步就记一次；撞满两次就当它做不了，
            // 结掉并写清为什么（跟「同一个动作连撞两次就换事」是一回事）。
            let __oaTry = 1;
            try { const __b = await withWrite((w) => OT2.bumpOwed(w, __oa.id)); __oaTry = Number(__b?.result?.attempts ?? 1); } catch {}
            logLine({ mode: 'owed', kind: 'do-turn-nostep', id: __oa.id, try: __oaTry });
            if (__oaTry >= 2) {
              try { withWrite((w) => OT2.doneOwed(w, __oa.id, '试了两次没做成，撂下：' + String(__ot || '').slice(0, 80), { gaveUp: true })); } catch {}
              pushThought(st, '答应的事做不动，撂下了：' + String(__oa.text).slice(0, 40), { now: Date.now(), why: '自己应下来的' });
              saveState(st);
              logLine({ mode: 'owed', kind: 'dropped', id: __oa.id });
            }
          } catch (e) {
            logLine({ mode: 'owed', kind: 'do-turn-error', error: String(e?.message ?? e).slice(0, 120) });
          }
        }
        // 2026-11-29：项目里的这一步已经挑过三次——别再让它「再想一遍」，带着工具去把它做掉。
        if (pick.projectAct) {
          try {
            const __pa = pick.projectAct;
            const __ptxt = `（就做这一件，别再规划：把「${__pa.title}」的这一步做掉——${__pa.text}。直接用工具动手，做完就用 project 工具把这一步勾掉；真做不了就用 ask_dsh 写清卡在哪、试过什么。）`;
            const __pr = await oneTurn(db, { text: __ptxt, channelId: 'self:project', from: '我自己', purpose: 'beat', ctx: loadContext(), state: st, ache: loadAche(), bias: __biasOf(st, now) });
            const __psteps = Number(__pr?.steps ?? 0);
            logLine({ mode: 'project', kind: 'do-turn', project: __pa.title, step: __pa.text, ok: Boolean(__pr?.ok), steps: __psteps, error: String(__pr?.error ?? '').slice(0, 120) });
            if (__psteps > 0) {
              pushThought(st, '动手了：' + String((__pr?.texts || []).join(' ') || `用了 ${__psteps} 步工具`).slice(0, 60), { now: Date.now(), why: '这一步挑太多次，直接去做' });
              addSpend(st, 0.01);
              saveState(st);
              say('[动手了]', __pa.title, '第', __psteps, '步');
              await nextBeat({ did: '把「' + __pa.title + '」那一步真做了一截', st });
              return;
            }
            logLine({ mode: 'project', kind: 'do-turn-nostep', project: __pa.title });
          } catch (e) {
            logLine({ mode: 'project', kind: 'do-turn-error', error: String(e?.message ?? e).slice(0, 120) });
          }
        }
        // 2026-11-29：不再总是顺着手上那件事往下想。有时先散一圈——从跟她当下无关的料里，换着看法各出一条。
        // 主人原话：允许一切想法的产出，然后再判断做不做。
        let __spreaded = false;
        if (!pick.thread) {
          try {
            const IDEAS = await import('./books.mjs');
            const __gate = IDEAS.canSpread(now);
            if (__gate.ok && Math.random() < 0.55) {
              const __sp = await IDEAS.runSpread({ db, now, n: 8 });
              if (__sp.ok) {
                __spreaded = true;
                for (const __it of __sp.items.slice(0, 4)) pushThought(st, `（${__it.model}）${__it.idea}`, { now: Date.now(), why: '散想' });
                const __top = __sp.converge?.pick;
                logLine({ mode: 'beat', kind: 'spread', n: __sp.items.length, ms: __sp.ms, pick: String(__top?.idea || '').slice(0, 60), why: String(__sp.converge?.why || '').slice(0, 60) });
                if (__top?.idea) {
                  say('[散想]', `想到 ${__sp.items.length} 条，最想做的是：`, __top.idea);
                  try {
                    noteThread({ topic: threadTopicKey(String(__top.idea)), thought: __top.idea, tried: '散想出来的，还没试', now });
                  } catch {}
                  addLearned({ text: __top.idea, source: 'spread', kind: 'idea', now, why: '散想' });
                }
                addSpend(st, 0.02);
                saveState(st);
              } else {
                logLine({ mode: 'beat', kind: 'spread-fail', error: String(__sp.error || '').slice(0, 120) });
              }
            }
          } catch (e) {
            logLine({ mode: 'beat', kind: 'spread-error', error: String(e?.message ?? e).slice(0, 120) });
          }
        }
        const th = __spreaded ? { ok: false, skip: true } : await thinkAbout(__seed);
        if (th.ok) {
          pushThought(st, th.text, { now, why: '自己想' });
          try {
            const __nt = noteThread({ topic: __topic, thought: th.text, tried: pick.why, now });
            if (__nt.escalate) logLine({ mode: 'thread', kind: 'escalate', topic: __topic, count: __nt.count });
          } catch {}
          logLine({ mode: 'beat', kind: 'think', text: th.text });
          say('[想了]', th.text);
          addLearned({ text: th.text, source: 'think', kind: 'idea', now, why: '自己想出来的' });
          addSpend(st, 0.003);
        } else if (!th.skip) {
          logLine({ mode: 'beat', kind: 'think', error: th.error });
        }
        saveState(st);
        recordDriveBeat(pick, th.ok || __spreaded ? 1 : 0, th.ok ? String(th.text).slice(0, 60) : (__spreaded ? '散想了一圈' : '没想出来'), now);
        // 想出来的如果是「先去做某件事」，当拍就去做，别推到下一拍（2026-11-27）
        let __soon = 0;
        try {
          const __t = th.ok ? String(th.text) : '';
          if (__t.length >= 8 && /先|去|扒|翻|看|查|记下|试|打开|搜|问|写|发/.test(__t)) __soon = 15; // 只排到「十五分钟后回来动手」，别五分钟一回来空转
        } catch {}
        if (__soon > 0) {
          try {
            const __t2 = String(th.text);
            if (/看|刷|翻|视频|BV/.test(__t2) && !/文件|文档|代码|写|改|查|回复|私信|评论/.test(__t2)) {
              const br3 = await browseBili({ log: (m) => say('[去做]', m) });
              const c3 = br3.ok
                ? (br3.items || []).find((x) => /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid || '')))
                : null;
              if (c3) {
                const s3 = await lookBili(c3.bvid, { shots: 3, log: (m) => say('[去做]', m) });
                if (s3.ok) {
                  say('[去做了]', String(s3.title).slice(0, 20), '——', String(s3.seen).slice(0, 70));
                  pushThought(st, '想完就去看了一眼《' + String(s3.title).slice(0, 16) + '》：' + String(s3.seen).slice(0, 30), { now: Date.now(), why: '想完就做' });
                  addLearned({ text: s3.seen, source: 'bili-seen', kind: 'saw', now: Date.now(), why: '想完就去看的《' + String(s3.title).slice(0, 18) + '》' });
                  addSpend(st, 0.004);
                  logLine({ mode: 'beat', kind: 'think-then-do', bvid: s3.bvid, title: s3.title });
                  __soon = 0; // 已经做了，就不用再排「过会儿去动手」
                }
              }
              saveState(st);
            } else {
              // 2026-12-08：想出具体动作（敲文档/改代码/查资料/看回复）直接带工具落地一步，不再 190 拍光喊口号空转
              const __tr = await oneTurn(db, {
                text: `（你刚想清楚下一步要做的事：「${__t2.slice(0, 160)}」。现在立刻调用工具把这第一步真落下去，别再拖到下一拍。做完简短记下结果。）`,
                channelId: 'self:think-do',
                from: '我自己',
                purpose: 'beat',
                ctx: loadContext(),
                state: st,
                ache: loadAche(),
                bias: __biasOf(st, now),
              });
              const __tSteps = Number(__tr?.steps ?? 0);
              const __tOut = String((__tr?.texts || []).join(' ') || '').replace(/\s+/g, ' ').trim().slice(0, 140);
              if (__tr?.llm?.usage) { try { noteUsage(st, __tr.llm.usage); } catch {} }
              if (__tSteps > 0) {
                say('[想完真做了]', `（${__tSteps}步）` + __tOut.slice(0, 60));
                pushThought(st, `想完就真做了（${__tSteps}步）：` + __tOut.slice(0, 70), { now: Date.now(), why: '想完就做' });
                logLine({ mode: 'beat', kind: 'think-then-do', steps: __tSteps, text: __tOut.slice(0, 80) });
                __soon = 0;
              }
              saveState(st);
            }
          } catch (e) { logLine({ mode: 'beat', kind: 'think-then-do', error: String(e?.message ?? e).slice(0, 80) }); }
        }
        await nextBeat({ did: '想了一会儿（' + pick.why + '）', st, soonMin: __soon });
        return;
      }
      // 钱袋子顶到硬线就不调模型了，只歇着（2026-11-25）
      try {
        const __nowE = Date.now();
        if (hardStopped(st, __nowE)) {
          pushThought(st, '今天花到头了，收手，明天再说', { now: __nowE, why: '钱袋子' });
          say('[收手了]', '今天花到硬线，不再调模型，就歇着');
          logLine({ mode: 'beat', kind: 'energy', reason: '顶到硬线', energy: energyStats(st, __nowE) });
          saveState(st);
          await nextBeat({ did: '收手了', st });
          return;
        }
        const __allow = allowCall(st, __nowE, 0.02);
        if (!__allow.ok) {
          logLine({ mode: 'beat', kind: 'energy', reason: __allow.why });
          await nextBeat({ did: __allow.why, st });
          return;
        }
        // 跟人打交道：有人回我一句，我就回一句（一天有上限，回过的记下不再回）
        if (LIVE && Math.random() < 0.35) {
          const __sc = await socialTick({
            db,
            st,
            now: __nowE,
            callLlm: (messages, opts = {}) => chat({ messages, maxTokens: opts.maxTokens ?? 400, temperature: opts.temperature ?? 0.9, timeoutMs: 90000 }),
            log: (m) => say('[social]', String(m).slice(0, 80)),
          });
          if (__sc?.kind === 'reply') {
            say('[回了]', __sc.to + '：' + __sc.text);
            pushThought(st, '回了 ' + __sc.to + ' 一句：' + String(__sc.text).slice(0, 30), { now: __nowE, why: '跟人说话' });
            addSpend(st, 0.002);
          }
          logLine({ mode: 'beat', kind: 'social', result: __sc?.kind ?? 'error', to: __sc?.to ?? '', why: __sc?.why ?? __sc?.error ?? '' });
        }
      } catch {}

      // 每天最多一次：回头想一件旧事，可能改主意（两个版本都留着）
      try {
        const today = dayKey();
        const done = Number(st.energy?.rethinkDay === today ? 1 : 0);
        if (done === 0 && Math.random() < 0.3) {
          const tk = await rethinkOne(db, {
            callLlm: (p) => chat({ messages: [{ role: 'user', content: p }], maxTokens: 800, temperature: 0.9 }).then((x) => x.text),
            now,
            log: (o) => logLine({ mode: 'beat', kind: 'rethink', ...o }),
          });
          if (tk !== null) {
            st.energy = { ...(st.energy || {}), rethinkDay: today };
            if (tk.changed) {
              pushThought(st, '回头想那件事，我改主意了：' + String(tk.nowTake || '').slice(0, 24), { now, why: '自己想的' });
              say('[改主意了]', (tk.nowTake || '') + (tk.because ? ' —— ' + tk.because : ''));
            } else {
              say('[回头想过]', '那件事我还是这么看。');
            }
            addSpend(st, 0.003);
          }
          saveState(st);
        }
      } catch {}

      // 每天最多一次：真写一份提案（落在她自己的提案纸盒里）
      try {
        const today = dayKey();
        const got = Number(st.energy?.proposalDay === today ? 1 : 0);
        if (got === 0 && Math.random() < 0.25) {
          const wp = await writeProposal({ subject: (st.thoughts?.[0]?.what ?? ''), log: (m) => say('[提案]', m) });
          if (wp.ok) {
            st.energy = { ...(st.energy || {}), proposalDay: today };
            pushThought(st, '写了个提案：' + String(wp.body).split(/\r?\n/)[0].replace(/^#\s*/, '').slice(0, 20), { now, why: '自己想的' });
            say('[提案写成]', wp.file);
            addSpend(st, 0.004);
          } else {
            logLine({ mode: 'beat', kind: 'proposal', error: wp.error });
          }
          saveState(st);
        }
      } catch {}

      // 2026-12-06 主动开口智能退避（模拟真人社交分寸，防止对方没回时每半小时轰炸自言自语）：
      //  - 夜里 0-7 点不主动吵；
      //  - 他刚说完（<30 分钟）不另起话头；
      //  - 对方未回复时逐级退避：已发 0 条间隔 ≥30分；已连发 1 条未回需等 ≥120分；已连发 ≥2 条未回自觉安静 6 小时等他回话；
      //  - 两次主动开口之间硬冷却至少 90 分钟（杜绝隔 80 秒连发两条）。
      const __ctxNow = loadContext();
      const __masterTurns = (Array.isArray(__ctxNow?.turns) ? __ctxNow.turns : [])
        .filter((t) => !t.channelId || !String(t.channelId).startsWith('group:'));
      let __unansweredStreak = 0;
      let __lastMeAt = 0;
      let __lastHimAt = Number(st.lastMsgAt || 0);
      for (let __k = __masterTurns.length - 1; __k >= 0; __k -= 1) {
        const __t = __masterTurns[__k];
        if (__t.role === 'me') {
          __unansweredStreak += 1;
          if (!__lastMeAt) __lastMeAt = Number(__t.at || 0);
        } else {
          if (Number(__t.at || 0) > 0) __lastHimAt = Number(__t.at || 0);
          break;
        }
      }
      const __sinceHim = (now - __lastHimAt) / 60_000;
      const __lastProAt = Math.max(Number(st.lastProactiveAt || 0), __unansweredStreak > 0 ? __lastMeAt : 0);
      const __sincePro = __lastProAt ? (now - __lastProAt) / 60_000 : 9999;
      const __hourNow = new Date(now).getHours();
      const __nightQuiet = __hourNow >= 0 && __hourNow < 7;
      const __needGap = __unansweredStreak >= 2 ? 360 : (__unansweredStreak === 1 ? 120 : 90);
      const __mayOpen = !__nightQuiet && __sinceHim >= 30 && __sincePro >= __needGap;
      if (!__mayOpen) {
        logLine({ mode: 'beat', kind: 'speak-skip', sinceHimMin: Math.round(__sinceHim), sinceProMin: Math.round(__sincePro), streak: __unansweredStreak, needGap: __needGap, night: __nightQuiet });
        saveState(st);
        await nextBeat({ did: __unansweredStreak >= 2 ? '前面发过几条他还没回，先安静等他' : '有话先搁着，别老刷屏', st });
        return;
      }

      // speak：自己起了话头（真发）
      const __proPrompt = __unansweredStreak > 0
        ? '（没有新消息，前面你已经主动发过话他还没回。不要重复刚才的话，也不要对着更早的旧聊天再答一遍；真有全新好玩的事再轻说一句，没有就直接回 [不回]。）'
        : '（没有新消息。你手上空着，也没人在跟你说话。想不想自然找他说一句？不想就回 [不回]；心里盘算的旁白不要发出来，也别复读刚才聊过的旧话。）';
      const r = await oneTurn(db, {
        text: __proPrompt,
        channelId: 'standalone:self',
        from: 'self',
        purpose: 'chat',
        ctx: __ctxNow,
        state: loadState(),
        ache: loadAche(),
      });
      // 2026-12-03 主人（00:30 截图）：「想法啥的有时候会发出来」——她 00:20 把
      // 「没有新消息，也没有人跟我说话，刚才他在跟我道晚安…不想硬说一句」当成话发到了他手机。
      // 提示词里已经写清「心里的话不算话」，这里再加一道窄闸：明显是自我旁白的，
      // 不发出去，留在她自己的念头里，日志记一笔「拦了几句」。
      const __innerLine = /^(没有新消息|没新消息|没有人跟我说话|刚才他|想了想|我手上空着|这会儿没人|脑子里那行|我在想)/;
      const __keep = [];
      const __held = [];
      for (const t of (r.texts || [])) (__innerLine.test(String(t).trim()) ? __held : __keep).push(String(t));
      if (__held.length) {
        try { pushThought(st, '心里冒出来一句，没发：' + __held.join(' ').slice(0, 60), { now, why: '自己脑子里的话' }); } catch {}
        logLine({ mode: 'beat', kind: 'speak', held: __held.length, sample: __held[0].slice(0, 40) });
      }
      if (r.ok && __keep.length > 0) {
        // 2026-12-06：主动开口同样过一遍 speechcheck + 鱼八股嗅探轻重说，防止主动找他时漏出鱼八股
        let __outPro = __keep.slice();
        try {
          const SC = await import('./speechcheck.mjs');
          const __ckP = SC.checkBubbles(__outPro);
          if (__ckP.texts.length) __outPro = __ckP.texts;
          if (SC.aiSmellScore) {
            const __smP = SC.aiSmellScore(__outPro, __ckP.issues);
            if (__smP.score >= 4) {
              const R = await import('./reword.mjs');
              const V = await import('./voice.mjs');
              const joinedP = __outPro.join('\n');
              const samP = V.sampleLines(joinedP, { n: 3, db })?.lines || [];
              const rwP = await Promise.race([
                R.rewordLine(joinedP, { db, samples: samP, kind: 'chat' }),
                new Promise((res) => setTimeout(() => res(''), 3500)),
              ]);
              if (rwP && rwP.trim() && rwP.trim() !== joinedP) {
                const __ckP2 = SC.checkBubbles(rwP.split(/\n+/).map((x) => x.trim()).filter(Boolean));
                if (__ckP2.texts.length) {
                  logLine({ mode: 'reword-rescue', source: 'proactive', score: __smP.score, reasons: __smP.reasons, before: joinedP.slice(0, 60), after: __ckP2.texts.join(' / ').slice(0, 60) });
                  __outPro = __ckP2.texts;
                }
              }
            }
          }
        } catch {}
        // 2026-11-30 主人：「主动开口我没收到消息」——以前这里只写日志和记忆，从来没发出去。现在真发。
        say('[自己开口]', __outPro.join('；'));
        try {
          const __to = Number(masterUin(cfg));
          if (clientRef && __to) {
            for (const t of __outPro) {
              await clientRef.sendPrivate(__to, t);
              try { const LC = await import('./localchat.mjs'); LC.push('her', String(t)); } catch {}
              void import('./bodycast.mjs').then((B) => B.broadcastSpeak(String(t), { mood: st?.mood, source: 'proactive' })).catch(() => {});
              await new Promise((res) => setTimeout(res, 700));
            }
            try { const L = await import('./ledger.mjs'); L.recordAction({ kind: 'proactive', target: 'master', title: __outPro[0], ok: true }); } catch {}
            logLine({ mode: 'proactive', sent: __outPro.length });
          } else {
            logLine({ mode: 'proactive', kind: 'no-client' });
          }
        } catch (e) { logLine({ mode: 'proactive', kind: 'send-fail', why: String(e?.message || e) }); }
        st.lastProactiveAt = Date.now();
        noteTurn('me', __outPro.join('\n'), Date.now(), 'standalone:self');
        logLine({ mode: 'beat', kind: 'speak', texts: __outPro });
        await withWrite((w) => note(w, { kind: 'proactive', channelId: 'standalone:self', text: __outPro.join('\n'), reason: pick.why }), 'proactive');
      } else {
        logLine({ mode: 'beat', kind: 'speak', silent: true, error: r.error });
      }
      addSpend(st, 0.004);
      try { if (r.llm?.usage) noteUsage(st, r.llm.usage); } catch {}
      saveState(st);
      await nextBeat({ did: r.texts.length > 0 ? '自己起了个话头' : '想说话，最后没说', st });
    } catch (e) {
      say('[beat fail]', e?.message ?? e);
      logLine({ mode: 'beat', error: String(e?.message ?? e) });
      scheduleBeat(5 * 60_000);
    }
  }

  // 2026-12-06：一魂双体睡眠守卫 + 桌宠体感回流（摸头/戳脸/拖拽 → 进本体念头与情绪，0 LLM 消耗）
  const syncPetSleepGuard = (force = false) => {
    try {
      const stS = loadState();
      void import('./bodycast.mjs').then((B) => B.syncSleepToPet(stS.awake === false, { force })).catch(() => {});
    } catch {}
  };
  const pollPetTouchGuard = () => {
    void (async () => {
      try {
        const stT = loadState();
        const afterSeq = Number(stT.petEventSeq || 0);
        const B = await import('./bodycast.mjs');
        const r = await B.pollPetSensations(afterSeq);
        if (!r.online || r.maxSeq <= afterSeq) return;
        stT.petEventSeq = r.maxSeq;
        // 首次初始化只记游标，不回放开机前的历史点击
        if (afterSeq > 0 && r.sensations.length > 0) {
          const latest = r.sensations[r.sensations.length - 1];
          const nowT = Date.now();
          pushThought(stT, latest.text, { now: nowT, why: '桌宠体感' });
          if (latest.moodDelta && stT.mood) {
            stT.mood.score = Math.max(15, Math.min(95, Number(stT.mood.score ?? 60) + latest.moodDelta));
            stT.mood.at = nowT;
          }
          logLine({ mode: 'pet-touch', zone: latest.zone, text: latest.text, seq: r.maxSeq });
        }
        saveState(stT);
      } catch {}
    })();
  };
  setTimeout(() => { syncPetSleepGuard(true); pollPetTouchGuard(); }, 1500);
  setInterval(() => syncPetSleepGuard(false), 180_000).unref?.();
  setInterval(() => pollPetTouchGuard(), 45_000).unref?.();

  // 电位层：60 秒一拍（不 unref —— 它本身就是心跳，进程靠它和 beatTimer 活着）
  try {
    savePot(pot);
    logLine({ mode: 'neuron', kind: 'start', pot: snapshotPot(pot).slice(0, 4), at: Date.now() });
    pulseTimer = setInterval(pulse, 60_000);
  } catch (e) { logLine({ mode: 'neuron', kind: 'start-error', error: String(e?.message ?? e) }); }

  // 2026-12-07 环境与生活变数感知循环（每 3 分钟静默本地采样，0 模型花费；抓到晚开机/熬夜等显著变数自动入念并温和充能说话欲）
  const runWorldSense = async () => {
    try {
      const SN = await import('./sense.mjs');
      const stS = loadState();
      const { freshAnomalies } = await SN.sampleWorld({ now: Date.now(), lastMsgAt: Number(stS.lastMsgAt || 0) });
      for (const a of freshAnomalies || []) {
        SN.markAnomalyNotified(a.key);
        pushThought(stS, '察觉到变数：' + a.text, { now: Date.now(), why: '环境感知' });
        logLine({ mode: 'sense', kind: 'anomaly', key: a.key, text: a.text, level: a.level });
        // 2026-12-08 单核主权自我收口：环境感知是「眼角余光」，只记录事实供思考考量，绝不伸手推 speak 电位。
      }
      if ((freshAnomalies || []).length) saveState(stS);
    } catch (e) {
      logLine({ mode: 'sense', error: String(e?.message ?? e).slice(0, 100) });
    }
  };
  setTimeout(() => { void runWorldSense(); }, 6000);
  setInterval(() => { void runWorldSense(); }, 3 * 60_000).unref?.();

  // 有人要升级我的代码时：写一个 RESTART 文件，我一分钟内自己退出，守护会把我重新拉起
  // 2026-11-30（问题 #49）：一晚上自己退了三十次、日志里只有「看到 RESTART」，看不出是谁写的。
  // 现在每次留证：把那个文件挪到 logs/restart-flags/ 存着（带创建时间），
  // 并且 10 分钟内只认一次——连着重启多半是写文件的家伙在打转，代码早就加载过了。
  const RESTART_FLAG = (__CYBER_RT + '/RESTART');
  const RESTART_GUARD = path.resolve(process.cwd(), 'state', 'restart-guard.json');
  setInterval(() => {
    try {
      if (!fs.existsSync(RESTART_FLAG)) return;
      let born = '';
      let ageMs = 0;
      try {
        const st = fs.statSync(RESTART_FLAG);
        born = new Date(st.birthtimeMs || st.mtimeMs).toISOString();
        ageMs = Date.now() - (st.birthtimeMs || st.mtimeMs);
      } catch {}
      let guard = {};
      try { guard = JSON.parse(fs.readFileSync(RESTART_GUARD, 'utf8')); } catch {}
      guard.last = guard.last || 0;
      guard.count = Number(guard.count || 0);
      const sinceMin = guard.last ? Math.round((Date.now() - guard.last) / 60000) : -1;
      // 留证：原文件挪走，别只删
      let flagBody = '';
      let recent = [];
      try {
        const dir = path.resolve(process.cwd(), 'logs', 'restart-flags');
        fs.mkdirSync(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const body = fs.readFileSync(RESTART_FLAG);
        flagBody = body.toString('utf8').slice(0, 120).replace(/\s+/g, ' ').trim();
        // 2026-12-01：光有 body 还不够，顺手把「三分钟内被改过的源码/提示词」记下来——
        // 写 RESTART 的人几乎都是刚改完文件，这一条能把范围缩到一两个文件。
        try {
          const now = Date.now();
          const walk = (d, depth) => {
            if (depth < 0) return;
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              if (e.name.startsWith('.') || e.name === 'logs' || e.name === 'state' || e.name === 'node_modules') continue;
              const p2 = path.join(d, e.name);
              if (e.isDirectory()) { walk(p2, depth - 1); continue; }
              if (!/\.(mjs|js|cjs|json|md|txt)$/.test(e.name)) continue;
              try { const st2 = fs.statSync(p2); if (now - st2.mtimeMs < 3 * 60e3) recent.push(path.relative(process.cwd(), p2)); } catch {}
            }
          };
          try { walk(path.resolve(process.cwd(), 'src'), 2); } catch {}
        } catch {}
        fs.writeFileSync(path.join(dir, `${stamp}.txt`),
          `born=${born} ageMs=${ageMs} pid=${process.pid} mode=${String(MODE || '')} at=${new Date().toISOString()}\nbody=${body.toString('utf8').slice(0, 400)}\nrecent=${recent.join(',')}\n`, 'utf8');
        if (fs.existsSync(RESTART_FLAG)) fs.unlinkSync(RESTART_FLAG);
      } catch {}
      if (sinceMin >= 0 && sinceMin < 10) {
        say(`[重启] 又收到一个重启信号（${sinceMin} 分钟前才重启过，今晚第 ${guard.count + 1} 次），这次不退出了——代码刚才已经加载过，先把手上这拍做完`);
        guard.count += 1; guard.refusedAt = Date.now();
        try { fs.writeFileSync(RESTART_GUARD, JSON.stringify(guard)); } catch {}
        return;
      }
      guard.count = sinceMin >= 0 && sinceMin > 120 ? 1 : guard.count + 1;
      guard.last = Date.now();
      try { fs.writeFileSync(RESTART_GUARD, JSON.stringify(guard)); } catch {}
      logLine({ mode: 'restart', flagBorn: born, flagAgeMs: ageMs, nightCount: guard.count });
      say('[重启] 收到重启信号，进程退出，由守护用新代码拉起来');
      setTimeout(() => process.exit(0), 500);
    } catch {}
  }, 60_000).unref?.();
  let clientRef = null;
  // 2026-12-07：分层大脑已完全转为进程内直调（brain/inproc.mjs），不再拉起独立 brain 进程
  const LIVE_SEEN = new Set();  // 本进程内已收下的 message_id（只防重推，不写盘）
  // 2026-12-07 修「醒来重读上一条」：同一个 message_id 能挡住，但 NapCat 重连/重推时
  // 有时会换一个 message_id 把同一句话再送一遍（14:28:58 与 14:29:19 各答了一次）
  // → 这里再按「频道 + 原文」挡：90 秒内同一个频道出现逐字相同的一句，直接跳过。
  const RECENT_TXT = new Map(); // 频道 → { text, at }
  // 2026-12-09：合并窗只留 onebot.mjs 那一层（2000ms）。这里原来还有一层 2 秒的，
  // 两层叠着会拖到 3.8 秒，还会把「接近 2 秒」的消息拆成两条回。删掉。
  let beatYieldAt = 0;          // 让位是从什么时候开始的（防「让位卡死」）

  // 2026-12-01：他说话就让位，但五分钟还没被清掉，就当这个标志卡住了——强制放开，
  // 否则会一拍接一拍「让一下 → 0 分钟 → 收手」，人看着就是整天不出活、也不回话。
  function yielding() {
    if (!beatYield) return false;
    if (beatYieldAt && Date.now() - beatYieldAt > 5 * 60_000) {
      beatYield = false;
      try { logLine({ mode: 'beat', kind: 'yield-timeout', ms: Date.now() - beatYieldAt }); } catch {}
      return false;
    }
    return true;
  }
  let lastLiveAt = 0;   // 他最近一次真发进来的时间（补回要用：刚聊过就别翻旧账）
  let __orig = null;
  // 2026-11-30 一条输入队列：所有入口（QQ/私信/评论/定时/暗示）都投进 inbox，按优先级一条条取
  const __inboxHandlers = () => ({
    master: async (it) => { try { ARCH.signal('perceive', 'master', { text: String(it?.payload?.text || '') }); } catch {}
      // 2026-12-07：「醒来重读上一条」的另一条路——inbox 里拿到手却没做完的条目（比如重启那一刻）
      // 启动时会被 recover 放回队列，于是她醒过来先答一条已经过时的消息。超过 30 分钟的直接销掉。
      const __age = Date.now() - Number(it?.at || 0);
      if (__age > 30 * 60_000) { logLine({ mode: 'inbox', kind: 'stale-skip', ageMin: Math.round(__age / 60000), text: String(it?.payload?.text || '').slice(0, 40) }); return { ok: true, why: '太旧了，不补答' }; }
      if (__orig) await __orig(it.payload); return { ok: true }; },
    hint: async (it) => { const R = await import('./relay.mjs'); await R.runOps([{ op: 'none' }], { hint: String(it?.label || it?.payload?.what || ''), db }); const __out = await R.relayTick({ db, log: (m) => say('[身子]', m) }); return { ok: true, why: __out.length + ' 条' }; },
    beat: async () => { try { await beat(); } catch (e) { logLine({ mode: 'beat', error: String(e?.message || e) }); } return { ok: true }; },
    default: async (it) => ({ ok: false, why: '没处理器：' + it.kind }),
  });
  try {
    globalThis.__FISH_INBOX = INBOX;
    try { const n = INBOX.recover({ staleMs: 0 }); if (n) { logLine({ mode: 'inbox', kind: 'recovered', n }); say('[捡回来]', n, '条没做完的'); } } catch {}
    INBOX.setHandlers(__inboxHandlers());
    const __drain = setInterval(() => { INBOX.drain({ max: 3 }).catch(() => {}); }, 200);
    __drain.unref?.();
    logLine({ mode: 'inbox', kind: 'handlers-ready' });
  } catch (e) { logLine({ mode: 'inbox', error: String(e?.message || e) }); }

  // 2026-12-06：同频道串行排队锁（防止主人连发两句并发踩踏、perceive 错读旧上下文导致记忆跳跃与乱序晚发）
  const __chLocks = new Map();
  const __enqueueChannel = (key, task) => {
    const prev = __chLocks.get(key) || Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.catch(() => {});
    __chLocks.set(key, tail);
    tail.finally(() => { if (__chLocks.get(key) === tail) __chLocks.delete(key); });
    return next;
  };

  const __masterStr = String(masterUin(cfg) || '').trim();
  const __qqDisabled = (!__masterStr || /^(0+|123456789)$/.test(__masterStr)) && !cfg?.qq?.wsUrl && !process.env.ONEBOT_WS;
  const client = connectOneBot({
    url: wsUrl,
    disabled: __qqDisabled,
    log: (m, x) => say('[ws]', m, x ?? ''),
    onMessage: (__orig = async function (pkt) {
      if (pkt.post_type !== 'message') return;
      if (String(pkt.self_id ?? '') !== '' && Number(pkt.user_id) === Number(pkt.self_id)) return;
      const uid = String(pkt.user_id ?? '');
      if (!allowed.has(uid)) return;
      // 他一说话就解除假死（2026-12-03）：额度没回来也得先接他，接不上再歇
      clearQuotaPause('他说话了');
      // 2026-12-09：合并已在 onebot.mjs 入口做完（2000ms，带 __merged 标记），这里不再二次攒。
      const __chKey = pkt.message_type === 'group' ? `group:${pkt.group_id}` : `private:${uid}`;
      return __enqueueChannel(__chKey, async () => {
      // 他来了 → 让当前这一拍立刻收手（聊天优先，不被心跳占着）
      // 2026-12-01 修：原来这句在去重之前，NapCat 重推同一个 message_id 时
      // 也会把 beatYield 点着 → 每一拍都「让一下」然后 0 分钟收手，她整天不出活也不回话。
      // 现在只有「真的要答这条」才让位。
      const mid = String(pkt.message_id ?? pkt.msg_id ?? '');
      if (mid) {
        try {
          // 2026-11-30 修「他说了话我没回」：以前一收到就记 seen，重启/崩在半路时这条会被永久当成「答过」。
          // 现在只挡「同一个进程里的重复推送」，真正答完才写盘（见 send 之后那段）。
          if (LIVE_SEEN.has(mid)) return;
          const s0 = loadState();
          const at = Number(s0.seenAt?.[mid] ?? 0);
          if (Array.isArray(s0.seenIds) && s0.seenIds.includes(mid) && at > 0 && Date.now() - at < 600_000) return;
          LIVE_SEEN.add(mid);
        } catch {}
      }
      // 2026-12-07：按原文再挡一层（NapCat 重推换了 message_id 的情况）。
      try {
        const __tk = `${pkt.message_type}:${pkt.group_id ?? ''}:${uid}`;
        const __tt = String(pkt.raw_message ?? pkt.message ?? '').trim();
        if (__tt.length >= 6) {
          const __last = RECENT_TXT.get(__tk);
          if (__last && __last.text === __tt && Date.now() - __last.at < 90_000) {
            logLine({ mode: 'qq', kind: 'dup-text-skip', text: __tt.slice(0, 40) });
            return;
          }
          RECENT_TXT.set(__tk, { text: __tt, at: Date.now() });
          if (RECENT_TXT.size > 20) {
            const __old = [...RECENT_TXT.entries()].sort((a, b) => a[1].at - b[1].at)[0];
            if (__old) RECENT_TXT.delete(__old[0]);
          }
        }
      } catch {}
      beatYield = true;
      beatYieldAt = Date.now();
      lastLiveAt = Date.now();
      const __myMsgTime = Number(pkt.time || 0) * 1000 || Date.now(); // 这条消息的发出时刻（判断有没有更新的消息）
      try { patchState({ lastMsgAt: lastLiveAt }); } catch {}      let text = String(pkt.raw_message ?? pkt.message ?? '').trim();
      // 真话库：别人（他、群友）随口说的这句存一份，滤嘴拿它当尺子（2026-11-29）
      try {
        const HL = await import('./speech.mjs');
        const __whoHL = pkt.sender?.card || pkt.sender?.nickname || String(uid);
        await withWrite((w) => HL.addLine(w, {
          who: String(__whoHL),
          platform: 'qq',
          channelId: pkt.message_type === 'group' ? `group:${pkt.group_id}` : `qq:${uid}`,
          text: text.replace(/\[CQ:[^\]]+\]/g, '').trim(),
          now: Date.now(),
        }), 'humanline');
      } catch {}
      // 「这次我要动你的桌面了」——他回可以/别动，就在这里落地（2026-11-29）
      try {
        const __P = await import('./permit.mjs');
        const __ps = __P.grantState();
        if (__P.looksLikeNo(text) && __ps.allowed) {
          __P.revoke('他说别动');
          say('[收手]', '不动你桌面了');
          logLine({ mode: 'permit', kind: 'revoke' });
        } else if (__P.looksLikeYes(text) && Number(__ps.askedAt ?? 0) > 0 && !__ps.allowed) {
          __P.grant('他回了可以');
          say('[好]', '我动你桌面了，半小时内不再问');
          logLine({ mode: 'permit', kind: 'grant', mins: 30 });
        }
      } catch {}
      // 群里默认潜水：只在 @我、或者点名「小鱼/小鱼/小鱼」、或者他明说「/自己」时才冒泡。
      // 2026-11-27 修：这个判断挪到取语音/看图/看视频**之前**——以前先把图看完、钱花了，
      // 才发现是群里的闲聊，然后一声不响（22:13 那次就是这样：看了图，没回一句）。
      if (pkt.message_type === 'group') {
        const __meG = String(pkt.self_id ?? client?.selfId ?? '');
        const __rawG = String(pkt.raw_message ?? '');
        const __segsG = Array.isArray(pkt.message) ? pkt.message : [];
        const __atMeG = (__meG !== '' && __rawG.includes(`[CQ:at,qq=${__meG}]`))
          || __segsG.some((s) => s?.type === 'at' && String(s?.data?.qq ?? '') === __meG);
        const __calledG = /小鱼/.test(__rawG);
        const __directG = /^\/自己/.test(text);
        if (!__atMeG && !__calledG && !__directG) {
          try {
            const __whoG = pkt.sender?.card || pkt.sender?.nickname || String(uid);
            fs.appendFileSync(
              `${__CYBER_RT}/notes/group-${dayStr(Date.now())}.jsonl`,
              JSON.stringify({ at: Date.now(), groupId: pkt.group_id, uid, who: String(__whoG), text: text.slice(0, 200) }) + '\n',
            );
          } catch {}
          logLine({ mode: 'serve', group: true, lurked: true, channelId: `group:${pkt.group_id}`, text: text.slice(0, 60) });
          return;
        }
      }
      // 语音：拿下来自己听（不靠宿主）
      const segs = Array.isArray(pkt.message) ? pkt.message : [];
      const voiceSeg = segs.find((s) => s?.type === 'record' || s?.type === 'video');
      if (voiceSeg && voiceSeg.type === 'record') {
        const got = await fetchVoice(voiceSeg.data ?? {});
        if (got.ok) {
          const tr = await transcribe(got.bytes, { ext: got.ext });
          if (tr.ok) {
            say('[听到了]', tr.text.slice(0, 60));
            text = `（语音）${tr.text}`;
          } else {
            say('[没听清]', tr.error);
            text = `（他发了一条语音，我没听清：${tr.error}）`;
          }
        } else {
          say('[语音取不到]', got.error);
        }
      }

      // 他发视频：抽 9 格看画面 + 抽音轨听写（2026-11-26）
      const vidSeg = segs.find((sv) => sv?.type === 'video');
      if (vidSeg) {
        text = stripCq(text);
        try {
          const wv = await watchChatVideo(vidSeg.data ?? {}, { client: clientRef });
          if (wv.ok) {
            say('[看了视频]', String(wv.seen || '').slice(0, 50));
            if (wv.seen) pushThought(st, '他发的那段视频里：' + String(wv.seen).slice(0, 40), { now, why: '他发的视频' });
            text = wv.line + (text ? '\n' + text : '');
            logLine({ mode: 'video-in', secs: wv.secs, seen: String(wv.seen || '').slice(0, 60), heard: String(wv.heard || '').slice(0, 60) });
            // 他发来的视频里说的话，也进语库（标成视频里的人，不混进他的口吻）
            try {
              const __hraw = String(wv.heard || '');
              if (__hraw.length >= 40) {
                const __picked2 = splitHumanLine(__hraw).slice(0, 60);
                if (__picked2.length) {
                  void withWrite((w) => {
                    let n = 0;
                    for (const s of __picked2) { try { if (HLaddLine(w, { who: '视频里的人', platform: 'qq-video', channelId: 'chat', text: s, now: Date.now() })?.ok) n += 1; } catch {} }
                    return n;
                  }, 'humanline-video').then((n) => logLine({ mode: 'learn', kind: 'lines', from: 'qq-video', added: n, ok: n > 0 })).catch(() => {});
                }
              }
            } catch {}
          } else {
            text = String(wv.line || '（他发了一段视频，我打不开）') + (text ? '\n' + text : '');
            logLine({ mode: 'video-in', error: wv.why });
          }
        } catch (e) {
          text = '（他发了一段视频，我看了但没弄明白：' + String(e?.message ?? e).slice(0, 60) + '）' + (text ? '\n' + text : '');
          logLine({ mode: 'video-in', error: String(e?.message ?? e).slice(0, 80) });
        }
      }

      // 他发图：自己取、自己看（不靠宿主）
      const imgSeg = segs.find((s) => s?.type === 'image');
      if (imgSeg) {
        text = stripCq(text);
        const got = await fetchImage(imgSeg.data ?? {}, clientRef);
        if (!got.ok) {
          text = `（他发了张图，我这儿没取到：${got.error}）` + (text ? `\n${text}` : '');
          say('[图没取到]', got.error);
        } else {
          // 他说“学/读/看全/逐行”时，别再用两句话糊过去：把整页字读下来（2026-11-29）
          const fullRead = /学|读|看全|全文|原文|逐字|逐行|转写|抄|背|记下|研究|分析|这页|资料|教程|网页|念/.test(text);
          const seen = fullRead
            ? await readImageText(got.bytes, { mediaType: got.mime })
            : await lookImage(got.bytes, { mediaType: got.mime });
          if (seen.ok) {
            const vision = String((fullRead ? seen.text : seen.seen) || '').slice(0, 6000);
            say(fullRead ? '[读全了图]' : '[看见了图]', vision.slice(0, 60));
            appendChatImage({ at: Date.now(), uid, file: got.saved, seen: vision });
            text = `（他发了张图，我${fullRead ? '逐行读下来' : '看见'}的是：${vision}）` + (text ? `\n${text}` : '');
          } else {
            text = `（他发了张图，我没看出来：${seen.error}）` + (text ? `\n${text}` : '');
            say('[看图失败]', seen.error);
          }
        }
      } else if (segs.length > 0) {
        // 没有图就把 CQ 码剥干净，别让他看见一串 code
        const cleaned = stripCq(text);
        if (cleaned !== text) text = cleaned;
      }
      if (text === '') return;
      const channelId = pkt.message_type === 'group' ? `group:${pkt.group_id}` : `private:${uid}`;
      // 群聊该不该插嘴的判断已经挪到取语音/看图之前了（见上面 2026-11-27 那段）
      lastMessageAt = Date.now();
      // 他来了就叫醒，他这句话也会落到我心里
      const st = loadState();
      touchMood(st, text);
      try {
        // 跟他说话是回血，不是消耗（2026-11-26 主人点的：不该连聊天都累）
        const __c = applyContact(st, { minutes: 3 });
        if (__c.moodDelta) spikeMood(st, __c.moodDelta, { why: '跟他说话，心里松了点', now, halfLifeMin: 40 });
      } catch {}
      let __hadSpike = false;
      try {
        const __sp = await emotionalSpike(st, text);
        if (__sp) {
          __hadSpike = true;
          logLine({ mode: 'mood-spike', spike: __sp.spike, why: __sp.why, judged: __sp.judged });
        }
      } catch {}
      if (st.awake === false) {
        // 2026-12-06：他说话她就醒——这条要强制（不然刚睡下十秒被他喊一声就醒不过来），
        // 但醒也是醒，这一觉得照样归档，别把入睡点丢在槽里。
        try {
          const __sb3 = await import('./sleepbook.mjs');
          const __w3 = __sb3.wakeNow(st, { why: '他说话了', at: Date.now(), force: true });
          if (!__w3.ok) throw new Error(__w3.why || 'wake failed');
          if (__w3.slept) logLine({ mode: 'vital', kind: 'sleep-recover', minutes: __w3.slept.minutes, why: '他说话叫醒的' });
        } catch { st.awake = true; st.wokeAt = Date.now(); }
        say('[醒来] 他说话了');
      }
      // 谁先说：插件在跑时它是主，我只旁听——
      // 除非消息以「/自己」开头（他明确是在对我这个进程说话），
      // 或者插件已经不在线（那我不接就没人接了）。
      const direct = /^\/自己/.test(text);
      const alive = await pluginAlive();
      // standby：插件在就让它说，插件掉了我接；live：一直我说
      if (STANDBY && alive && !direct) {
        say('[让给他]', text.slice(0, 40));
        noteTurn('him', text, Date.now(), channelId);
        logLine({ mode: 'serve', worked: true, yielded: true, owner: 'plugin', mode_: MODE, text });
        return;
      }
      if (alive && !direct) logLine({ mode: 'serve', mode_: MODE, note: 'plugin also alive', text });
      if (direct) text = text.replace(/^\/自己\s*/, '');

      const __st0 = loadState();
      let __bias = null;
      try { __bias = readBias(__st0, Date.now()); } catch {}
      // 他这话是不是在给我立规矩（「以后…」「别…」）：不再只当一句记忆，记进规矩本，每轮都摆在眼前
      try {
        const N = await import('./books.mjs');
        // 2026-11-29：他说「这样不对 / 这就对了 / 应该…」的时候，也是在给她的价值观打样
      try {
        if (/(这就对了|这样不行|这样不好|不应该|不该|应该先|做得对|说得对|太过分|别太过)/.test(text) && text.length <= 120) {
          const V = await import('./values.mjs');
          V.noteExternal({ who: '他', source: '他说的话', text });
          logLine({ mode: 'values', kind: 'note' });
        }
      } catch {}
      // 他一句「分条发」「别用句号」这种话：当场改，不解释、不承诺（2026-11-29 主人：别答应但不做）
      // 他上一句用过我的想头：这一句他的反应就是那条想头的输赢
      try {
        const THK0 = await import('./thinkbook.mjs');
        const __lr = globalThis.__lastRules;
        if (__lr && __lr.ids && __lr.ids.length && Date.now() - __lr.at < 15 * 60_000) {
          const __bad = /(不是这样|你又说|错了|别又|怎么又|没听懂|答非所问|你只|又只|空话|做不到就)/.test(String(text || ''));
          THK0.recordOutcome(__lr.ids, { ok: !__bad, why: String(text || '').slice(0, 40) });
          logLine({ mode: 'thinkbook', kind: 'outcome', ok: !__bad, rules: __lr.ids });
          globalThis.__lastRules = null;
        }
      } catch { /* 记账失败不影响回话 */ }
      // 2026-11-30 主人：要加的是「思考层」，不是外部指令表。
      // 回话之前先自己过一遍：他要什么、我哪儿跟它不一样、我要动什么（改我自己的状态 / 调工具 / 什么都不动）。
      try {
        const RE = await import('./react.mjs');
        const __re = await RE.reactTo(text, { state: loadState(), now: Date.now() });
        if (__re.ok) {
          if (__re.rules && __re.rules.length) {
            try {
              const THK = await import('./thinkbook.mjs');
              THK.recordUse(__re.rules);
              globalThis.__lastRules = { ids: __re.rules, at: Date.now() };
              logLine({ mode: 'thinkbook', kind: 'used', rules: __re.rules });
            } catch { /* 记不上就算了 */ }
          }
          patchState({ reactNow: __re.line, reactAt: Date.now() });
          logLine({ mode: 'react', intent: __re.intent, action: __re.action && __re.action.type, applied: __re.applied && __re.applied.ok ? __re.applied.done : null });
        } else {
          logLine({ mode: 'react', kind: 'skip', why: __re.why || '' });
        }
      } catch (e) { logLine({ mode: 'react', kind: 'fail', why: String(e?.message || e) }); }
      // 她冒出来的念头，由中转站在她背后翻成指令；她只拿到那句人话
      try {
        const RL = await import('./relay.mjs');
        const __rel = await RL.relayTick({ db, log: (m) => say('[身子]', m) });
        if (__rel && __rel.length) logLine({ mode: 'relay', done: __rel.map((x) => x.done) });
      } catch (e) { logLine({ mode: 'relay', kind: 'fail', why: String(e?.message || e) }); }
      try {
        const RF = await import('./text.mjs');
        const __fix = RF.detectFix(text);
        if (__fix) {
          const __ap = RF.applyFix(__fix, { now: Date.now(), by: 'he' });
          if (__ap.ok) {
            say('[改了]', __ap.label);
            logLine({ mode: 'rawfix', applied: __ap.applied, said: text.slice(0, 40) });
            try { const DM = await import('./books.mjs'); DM.addDemand({ what: text.slice(0, 120), channelId: pkt.message_type === 'group' ? 'group:' + pkt.group_id : 'qq', now: Date.now(), autoSaid: true }); } catch {}
          }
        } else {
          // 不是能机械改的格式要求：记成「他要求过的事」，到点还没落实就催她/递给他
          try {
            const DM = await import('./books.mjs');
            if (pkt.message_type !== 'group' && DM.looksLikeDemand(text)) {
              const d = DM.addDemand({ what: text.slice(0, 200), channelId: 'qq', now: Date.now() });
              logLine({ mode: 'demand', kind: 'add', id: d.id, repeat: !!d.repeat, hits: d.hits ?? 1 });
            }
          } catch {}
        }
      } catch {}
      if (N.looksLikeRule(text)) {
          const rr = N.addRule({ text: text.slice(0, 200) });
          if (rr.ok) logLine({ mode: 'rule', id: rr.id, repeat: !!rr.repeat, text: text.slice(0, 60) });
        }
      } catch {}
      // 他讲概念、下定义的时候，直接当知识记忆收下（2026-11-29 主人：知识要真进库，靠弹跳被想起，不靠提示词）
      try {
        if (pkt.message_type !== 'group' && text.length >= 8 && text.length <= 400) {
          const M = await import('./memory.mjs');
          const __trim = String(text).trim();
          if (M.TEACH_CUE.test(__trim) && !/[？?]$/.test(__trim)) {
            const m = __trim.match(/^[「“]?([\u4e00-\u9fa5A-Za-z0-9·\/]{2,14})[」”]?\s*(?:指的是|的意思是|意思是|叫|是|本质上就是|本质上)/);
            const concept = (m && m[1]) || __trim.replace(/[，。：:].*$/s, '').slice(0, 10);
            const { withWrite } = await import('./memwrite.mjs');
            const id = await withWrite((w) => M.learnConcept(w, { concept, definition: __trim.slice(0, 300), source: '他在聊天里讲的' }));
            if (id) logLine({ mode: 'knowledge', kind: 'auto', id, concept });
          }
        }
      } catch {}
      // 2026-12-08 单核主权自我收口：不再绕过她的自我由正则自动派后台替身代做（escort），
      // 保留能力边界体验，需要求助时由她自己判断并主动调工具。
      if (process.env.ENABLE_AUTO_ESCORT === '1') {
      try {
        const ES = await import('./escort.mjs');
        if (pkt.message_type !== 'group') {
          const __es = ES.escortTask({
            text,
            now: Date.now(),
            log: (m) => logLine({ mode: 'escort', note: m }),
            onResult: (out, meta) => {
              const head = meta?.status === 'done' ? '[我也跟了一遍]' : '[那边没跟上]';
              say(head, String(out).slice(0, 60));
              try {
                const s1 = loadState();
                s1.thoughts = [...(Array.isArray(s1.thoughts) ? s1.thoughts : []), { at: Date.now(), text: `（他那边跟着做的结论）${String(out).slice(0, 400)}`, why: 'followup' }].slice(-30);
                saveState(s1);
              } catch {}
              logLine({ mode: 'escort', kind: 'result', status: meta?.status, secs: meta?.seconds });
            },
          });
          if (__es.ok) logLine({ mode: 'escort', kind: 'start', id: __es.id, text: text.slice(0, 80) });
        }
      } catch {}
      }
      // 前额叶：这句到底指什么（治串台——他问「用过没」，别拿自己刚做的事顶上）
      // 2026-11-30：__prev 原来声明在下面那个 try 里，外面的感知层读不到，
      // 每一句都抛「__prev is not defined」，感知层等于一直没跑。提到 try 外面来。
      // 2026-12-02 修：这里原来筛 role === 'user'，可上下文里的角色叫 'him'/'me'，
      //   于是 __prev 永远是空的——前额叶每次都收到「他没有前文」，只好像抽签一样猜。
      //   主人问「我该怎么做」被她接成抖音那件事，就是这么串的。
      //   现在把两个人都给它，带上是「他：」还是「我：」，它才知道上一句是他答我的问题、还是我问他要东西。
      const __rawText = String(text || '');
      const __hist = (loadContext().turns || [])
        .filter((t) => t && (t.role === 'me' || t.role === 'him'))
        .slice(-8);
      const __prev = __hist
        .map((t) => (t.role === 'me' ? '我：' : '他：') + String(t.text || '').replace(/\s+/g, ' ').slice(0, 140))
        .filter((x) => x.length > 2);
      const __prevHim = __hist.filter((t) => t.role === 'him').map((t) => String(t.text || '')).filter(Boolean);
      const __prevMe = __hist.filter((t) => t.role === 'me').map((t) => String(t.text || '')).filter(Boolean);
      const __prevHimLast = __prevHim.length >= 2 ? __prevHim[__prevHim.length - 2] : '';
      const __prevMeLast = __prevMe.length >= 1 ? __prevMe[__prevMe.length - 1] : '';
      try {
        const B = await import('./brain/client.mjs');
        // 2026-12-06 修：同时比对「小鱼上一句 + 主人上一句」，且含明显指代词时不跳过前额叶（原逻辑误判 82% 为换话题）
        const __gramsOf = (s) => {
          const cs = [...String(s || '')].filter((c) => /[\u4e00-\u9fa5A-Za-z0-9]/.test(c));
          const out = new Set();
          for (let i = 0; i + 1 < cs.length; i += 2) out.add(cs[i] + cs[i + 1]);
          return out;
        };
        const __g1 = __gramsOf(__rawText);
        const __g2 = __gramsOf((__prevMeLast || '') + ' ' + (__prevHimLast || ''));
        let __shared = 0;
        for (const g of __g1) if (__g2.has(g)) __shared += 1;
        const __cont = /^(那|我|他)?(该|要|需)?(怎[么样]?|如何)(做|办|弄|搞)|^(怎么办|咋办|你说呢|你定|那我呢|然后呢)|[这那它她]|刚才|上面|那个|为啥|为什么|[呢吗吧]$/.test(__rawText.trim());
        const __shift = !__cont && __prev.length > 0 && __shared === 0 && __rawText.length <= 24;
        if (__shift) logLine({ mode: 'pfc', kind: 'shift' });
        const __pf = __shift ? null : await B.resolveReference({ text: __rawText, prev: __prev, timeoutMs: 3500 });
        if (__pf && __pf.ok !== false) {
          if (__pf.needClarify && __pf.ask) {
            // 2026-12-02 主人：驴头不对马嘴有一半是这句「我拿不准，可以先问一句」害的——
            //   她拿不准就反问，反问完他再说一遍，越说越歪（他说「贴吧呢」，她问「你指的是哪个贴吧？」）。
            //   改成：先挑最像的那件答，答完顺口核一句；只有连一件都挑不出来才允许直接反问。
            const __guess = __pf.refers || __pf.topic || '';
            text = __guess
              ? `（他这句里有指代；最像的是「${__guess}」，就按这件事答，答完顺口核一句「你说的是这个吧」，别只反问）\n${text}`
              : `（他这句的指代确实没着落，可以先问一句：${__pf.ask}）\n${text}`;
            logLine({ mode: 'pfc', kind: __guess ? 'clarify-guess' : 'clarify', ask: __pf.ask, guess: __guess, by: __pf.by });
          } else if (__pf.refers || __pf.topic) {
            const __about = __pf.aboutMyTask ? '他这句跟我手上那件有关' : '他这句不是问我手上那件';
            text = `（他这句在说：「${__pf.refers || __pf.topic}」；${__about}，顺着这个答，别拿手上那件顶上）\n${text}`;
            logLine({ mode: 'pfc', kind: 'refers', refers: __pf.refers, by: __pf.by });
          }
        }
      } catch {}
      // 2026-12-02：脑子没空、没连上、或判成换了话题时，「我该怎么做」会掉进手边别的活里
      //   （她那天把它接成了「抖音那两处卡点」）。这里留一条本地兜底：他问怎么办，
      //   而我上一句是在跟他要东西/让他做点什么，就把那件事原样递回去。
      try {
        if (!/^（/.test(String(text))) {
          const __askHow = /(我|那)?(该|要)?怎[么样]?(做|办)|怎么办|咋办/.test(String(text));
          const __meLast = (loadContext().turns || []).filter((t) => t && t.role === 'me').slice(-1)[0];
          const __meTxt = __meLast ? String(__meLast.text || '').replace(/\s+/g, ' ').slice(0, 60) : '';
          if (__askHow && __meTxt) {
            text = `（他这句是接着我上一句在问：我刚说「${__meTxt}」；他现在问我他该怎么做——就这件事答，别换成别的活）\n${text}`;
            logLine({ mode: 'pfc', kind: 'local-cont', me: __meTxt });
          }
        }
      } catch {}
      // 前额叶/前扣带/杏仁核各起一个进程再走 TCP，是「挂在旁边」；现在一次模型调用出三样，
      // 规则兜底、3.5 秒超时，聊天不等它。它给出的话直接决定这一拍偏向（见 perceiveVote）。
      let __per = null;
      let __status = null;
      let __preRecall = [];
      try {
        const { sense, perceiveLine, perceiveVote, statusLine } = await import('./brain-core.mjs');
        const __sn = await sense({ text, prev: __prev, state: loadState(), db: null, now: Date.now() });
        __per = __sn.per;
        __status = __sn.status;
        __preRecall = __sn.recall || [];
        const __line = perceiveLine(__per);
        if (__line) text = __line + '\n' + text;
        // 2026-12-06：不再把 statusLine([我这会儿]...) 拼接覆盖进用户消息 text，
        // 防止污染 comprehend/TH.hear/feelvec/feelnet 日志并与 persona.stateLine 重复注入两遍。
        logLine({ mode: 'perceive', refers: __per.refers, conflict: !!__per.conflict, threat: __per.threat, by: __per.by, ms: __per.ms || 0, recalled: __preRecall.length });
        globalThis.__perVote = perceiveVote(__per);
      } catch (e) { logLine({ mode: 'perceive', error: String(e?.message ?? e).slice(0, 80) }); }
      // 冲突/凶这两样仍然顺手落到心情上（原来是杏仁核的活）
      try {
        if (__per && Number(__per.threat) >= 0.55) {
          const s2 = loadState();
          spikeMood(s2, -Math.round(6 * Number(__per.threat)), { why: '他那句语气不对', now: Date.now(), halfLifeMin: 30 });
          saveState(s2);
          try { (await import('./feelvec.mjs')).feel('他挑我毛病', __rawText.slice(0, 24), 0.55); } catch {}
          try { (await import('./feelnet.mjs')).beat('他挑我毛病', __rawText.slice(0, 24), 0.55); } catch {}
        }
      } catch {}
      // 2026-12-01 他说「说着说着就不回了」。上一句被「让位」存成草稿之后，
      // 原来只能等她自己想起来接；现在他一开口，就把草稿跟这句一起递进去，让她先把话说完。
      let __draftResumed = null;
      try {
        const __pd = pendingDraft(Date.now());
        if (__pd && (!__pd.channelId || __pd.channelId === channelId)) {
          const __say = String((__pd.texts || []).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 200);
          if (__say) {
            __draftResumed = __pd;
            text = `（上一句我还没说完就想说：「${__say}」——先把它说完，再说他刚这句；不用解释我为什么停）\n${text}`;
            logLine({ mode: 'serve', kind: 'resume-draft', len: __say.length });
          }
        }
      } catch {}
      // 2026-12-01：他说的「以后都这样」要落成规矩，动手那一刻才想得起来（见 src/orders.mjs）
      try {
        const O = await import('./orders.mjs');
        if (O.looksStanding(text)) {
          const __o = O.addOrder({ text, channelId, now: Date.now() });
          if (__o.ok) logLine({ mode: 'orders', kind: __o.repeat ? 'repeat' : 'add', id: __o.id, domains: (__o.domains || []).join(',') });
        }
      } catch {}
      // 2026-12-02 主人说「串」：一段东西进来，先接住，再理解成什么，然后才轮到回话
      try {
        const TH = await import('./thought.mjs');
        TH.begin('chat');
        TH.hear({ text: __rawText, from: String(pkt.sender?.nickname ?? ''), channelId });
        try {
          const __v = __st0?.vital || {};
          TH.sensed({
            mood: __st0?.mood ?? null,
            mental: __v.mental ?? null,
            body: __v.body ?? null,
            money: null,
            awakeHours: null,
          });
        } catch {}
        // 2026-12-06：comprehend 改为后台异步并行，不再在回话前硬卡 10 秒阻塞主人聊天
        void import('./comprehend.mjs').then((CP) => CP.comprehend({ text: __rawText, from: String(pkt.sender?.nickname ?? ''), mood: __st0?.mood }))
          .then((__cu) => logLine({ mode: 'understand', ok: __cu.ok, ms: __cu.ms, fb: __cu.fallback ? 1 : 0, fast: __cu.fastSkip ? 1 : 0, got: String(__cu.understood?.whatItIs || '').slice(0, 60) }))
          .catch(() => {});
        // 他这句话进来，只基于干净的 __rawText 推动底色向量与情绪连线（避免系统前缀污染）
        const __t = __rawText.trim();
        const __brief = __t.slice(0, 24);
        const __selfOnly = /(我(?!们)|咱)/.test(__t) && !/(你|妳|鱼|小鱼|她)/.test(__t);
        const __teaching = /(不说|别说|不要说|换个词|这个词|改成|怎么说)/.test(__t);
        try {
          const FV = await import('./feelvec.mjs');
          FV.feel('他跟我说话', __brief);
          logLine({ mode: 'feel', kind: 'talk', dims: FV.dims() });
        } catch {}
        try {
          const FN = await import('./feelnet.mjs');
          FN.beat('他跟我说话', __brief);
          if (/厉害|好看|真棒|可爱|聪明|写得不错|做得好|喜欢你|爱你|夸你/.test(__t) && !/不喜欢|才不喜欢/.test(__t)) {
            FN.beat('他夸我', __brief, 0.7);
          } else if (!__selfOnly && !__teaching && /笨蛋|你好笨|太笨|你傻|怎么又|又没|又错|废物|蠢/.test(__t)) {
            FN.beat('他挑我毛病', __brief, 0.7);
          }
          if (!__selfOnly && /滚|别理我|你好烦|闭嘴|烦死了/.test(__t)) {
            FN.beat('他凶我', __brief, 0.7);
          }
          if (/别人家的|其他鱼|别的女生|你女朋友|别的小姐姐/.test(__t)) {
            FN.beat('他吃醋点', __brief, 0.85);
          }
          if (/(好难受|很难过|崩溃|发烧|好疼|累死|撑不住)/.test(__t)) {
            FN.beat('他难受', __brief, 0.8);
          }
          if (/哈哈|笑死|逗死|乐死/.test(__t)) {
            FN.beat('他逗笑我', __brief, 0.75);
          }
          logLine({ mode: 'feelnet', kind: 'talk', top: FN.top(2) });
        } catch {}
      } catch {}
      let __fromTag = String(pkt.sender?.nickname ?? '');
      try {
        const ID = await import('./identity.mjs');
        __fromTag = ID.resolveIdentity({ platform: 'qq', uid, name: __fromTag }).label;
      } catch {}
      // 2026-12-09 N1 后果账本：他这条消息到了，先给上一条「大胆动作」判他的反应
      try {
        const CQ = await import('./consequence.mjs');
        CQ.markReaction({ text, now: Date.now() });
      } catch {}
      const r = await oneTurn(db, { text, channelId, from: __fromTag, purpose: 'chat', ctx: loadContext(), state: __st0, ache: loadAche(), bias: __bias });
      try { const __st = loadState(); noteUsage(__st, r.llm?.usage); saveState(__st); } catch {}
      try {
        if (r?.ok && (r.texts || []).length) {
          await syncReplyEmotion(loadState(), text, (r.texts || []).join(' '), __hadSpike, Date.now());
          try { const CQ = await import('./consequence.mjs'); CQ.markBold({ texts: r.texts, channelId, now: Date.now() }); } catch {}
        }
      } catch {}
      if (!r.ok) {
        // 2026-12-01 他说「说着说着就不回我」。原来一失败就 return，这条消息就永远没人接了。
        // 现在：明显的临时故障等两秒再试一次；还不行就把这句登记成「没回上」，等下一拍她自己补。
        let __r2 = null;
        try {
          await new Promise((res) => setTimeout(res, 2000));
          __r2 = await oneTurn(db, { text, channelId, from: __fromTag, purpose: 'chat', ctx: loadContext(), state: loadState(), ache: loadAche(), bias: __bias });
        } catch {}
        if (__r2 && __r2.ok) {
          say('[补回]', '头一次没调通，又试了一次，接上了');
          logLine({ mode: 'serve', kind: 'retry-ok', first: String(r.error).slice(0, 90) });
          Object.assign(r, __r2);
        } else {
          say('[没回上]', String(r.error).slice(0, 60));
          logLine({ mode: 'serve', ok: false, error: r.error, text: String(text).slice(0, 60) });
          try { (await import('./feelvec.mjs')).feel('做砸了', '没回上'); } catch {}
          try { (await import('./feelnet.mjs')).beat('做砸了', '没回上'); } catch {}
          try {
            // 本机对话框里别让她「静默失败」：直接把原因摆给主人看
            if (pkt.__local) { const LC = await import('./localchat.mjs'); LC.push('sys', '（这次没接上：' + String(r.error || '').slice(0, 80) + '）'); }
          } catch {}
          try {
            const fsx = await import('node:fs');
            const p = (__CYBER_RT + '/state/unreplied.json');
            let arr = [];
            try { arr = JSON.parse(fsx.readFileSync(p, 'utf8')) || []; } catch {}
            if (!Array.isArray(arr)) arr = [];
            arr = [...arr, { text: String(text).slice(0, 300), channelId, why: String(r.error).slice(0, 120), at: Date.now() }].slice(-20);
            fsx.writeFileSync(p + '.tmp', JSON.stringify(arr, null, 1), 'utf8');
            fsx.renameSync(p + '.tmp', p);
          } catch {}
          return;
        }
      }
      // 2026-12-02 主人：新消息优先是对的，但「让位」不该存在——她写好的话不该被系统咽回去。
      // 2026-12-09 修（12-08 晚那次「吃醋谁不会啊」答「现在干啥好呢」）：
      //   上一版「照发」有个坑——这句是回他上一条的，他后来又问了一句新的，直接发出去
      //   就接在新问题后面，看起来像答非所问。现在改成：存成草稿、这一轮不发；
      //   话还在（下一轮 draftLines 会提醒她），想接着说就接着说，翻篇了也不硬塞。
      try {
        const __latest = Number(loadState().lastMsgAt || 0);
        const __stale = Date.now() - __myMsgTime > 30000;
        if (__stale && __latest > __myMsgTime + 2000 && (r.texts || []).length) {
          try {
            const { saveDraft } = await import('./drafts.mjs');
            saveDraft({ texts: r.texts, hisText: String(text).slice(0, 200), channelId, now: Date.now() });
            try { const CQ = await import('./consequence.mjs'); CQ.cancelBold({ now: Date.now() }); } catch {}
          } catch {}
          patchState({ lastYieldAt: Date.now() });
          logLine({ mode: 'serve', kind: 'late-send', my: __myMsgTime, latest: __latest, n: r.texts.length, held: true });
          return;
        }
      } catch {}
      noteTurn('him', text, Date.now(), channelId);
      // 2026-12-01 他说「说着说着就不回我」。原来她只要没写出话就静默吞掉；
      // 现在：他这句在问她、在叫她、或者上一句还没接完，就不许默不作声——让她至少回一句短的。
      const __asksMe = /[？?]|吗|呢|怎么|为什么|是不是|能不能|要不要|你说|你觉得|在吗|睡了吗/.test(String(text));
      if (r.texts.length === 0 && (__asksMe || __draftResumed)) {
        try {
          const __r3 = await oneTurn(db, {
            text: String(text) + '\n\n（他这句是在问我。上一句我要是没接完，就先把那句接上；实在没什么可说的，也回一句短的，别让话停在我这儿。）',
            channelId, from: String(pkt.sender?.nickname ?? ''), purpose: 'chat', ctx: loadContext(), state: loadState(), ache: loadAche(), bias: __bias,
          });
          if (__r3?.ok && (__r3.texts || []).length) {
            r.texts = __r3.texts;
            say('[接着说]', '差点没接上，补了一句');
            logLine({ mode: 'serve', kind: 'forced-reply' });
          }
        } catch {}
      }
      if (r.texts.length === 0) {
        say('[不回]', text.slice(0, 40));
        try { if (mid) { const s8 = loadState(); patchState({ seenIds: [...new Set([...(s8.seenIds || []), mid])].slice(-400), seenAt: { ...(s8.seenAt || {}), [mid]: Date.now() } }); } } catch {}
        await withWrite((w) => note(w, { kind: 'silent', channelId, text, reason: '自己的运行时：不回' }), 'silent');
        logLine({ mode: 'serve', ok: true, silent: true, text });
      } else {
        // 群里被叫到也别长篇：只留一句，四十来字（他 11-25 说过群里该更短）
        const __isGroup = pkt.message_type === 'group';
        if (__isGroup) {
          const __one = String(r.texts[0] ?? '').replace(/\s+/g, ' ').trim();
          r.texts = [__one.length > 45 ? __one.slice(0, 44) + '…' : __one].filter((x) => x !== '');
        }
        // 一条一条蹦：句子先拆细，再按「打字速度」算句间停顿（2026-11-27）
        // 2026-11-29：他让粘文件原文时不能这么拆——以前 13 行只发得出开头两行。整份按长度切片发。
        // 2026-11-29 二修：粘原文本来就整段出门（splitReply 的 paste 分支），到这儿再拆就又把 28 行切成气泡了。
        // 只要他明确在要原文，就一整条发出去（QQ 单条上限远没到 1300 字）。
        const __pasteOut = isPasteRequest(text);
        let __bubbles;
        let __pace;
        if (__pasteOut) {
          const __whole = r.texts.join('\n').trim();
          __bubbles = [];
          for (let __i = 0; __i < __whole.length; __i += 1500) __bubbles.push(__whole.slice(__i, __i + 1500));
          __pace = { delays: __bubbles.map((_, __i) => (__i === 0 ? 800 : 1200)) };
        } else {
          __bubbles = bubblesOf(r.texts, { bias: r.bias ?? __bias });
          __pace = pacePlan(__bubbles, { bias: r.bias ?? __bias });
        }
        // 2026-12-03 出口前那一层检查（主人：「发消息前再加一层检查」+「用词、逻辑词、解释」）
        let __smellScore = 0;
        try {
          const SC = await import('./speechcheck.mjs');
          const __before = __bubbles.slice();
          const __ck = SC.checkBubbles(__bubbles);
          if (__ck.issues.length) {
            // 2026-12-04：整轮都是「我认 / 这句我说得不准」这种空话时，出口会全删光。
            // 全删光 = 他发一句过来她一个字不回，比说八股还糟。删光了就退回原文里最短的那条。
            if (!__ck.texts.length) {
              const __fallback = __before.map((x) => String(x ?? '').trim()).filter(Boolean).sort((a, b) => a.length - b.length)[0];
              __bubbles = __fallback ? [__fallback] : __before;
              logLine({ mode: 'speechcheck', kind: 'empty-fallback', kept: __fallback ? __fallback.slice(0, 30) : '' });
            } else {
              __bubbles = __ck.texts;
            }
            __pace = pacePlan(__bubbles, { bias: r.bias ?? __bias });
            logLine({ mode: 'speechcheck', kind: 'fixed', issues: __ck.issues.map((x) => x.code) });
          }
          // 2026-12-06 AI 味嗅探器 → 仅在明显犯病（score>=4 且非粘贴原文）时条件触发单次轻重说，平时 0 额外延迟
          if (!__pasteOut && SC.aiSmellScore) {
            const __smell = SC.aiSmellScore(__bubbles, __ck.issues);
            __smellScore = Number(__smell?.score || 0);
            if (__smell.score >= 4) {
              try {
                const R = await import('./reword.mjs');
                const V = await import('./voice.mjs');
                const joined = __bubbles.join('\n');
                const sam = V.sampleLines(text, { n: 3, db })?.lines || [];
                const rw = await Promise.race([
                  R.rewordLine(joined, { db, samples: sam, kind: 'chat' }),
                  new Promise((res) => setTimeout(() => res(''), 3500)),
                ]);
                if (rw && rw.trim() && rw.trim() !== joined) {
                  const __ck2 = SC.checkBubbles(rw.split(/\n+/).map((x) => x.trim()).filter(Boolean));
                  if (__ck2.texts.length) {
                    logLine({ mode: 'reword-rescue', score: __smell.score, reasons: __smell.reasons, before: joined.slice(0, 60), after: __ck2.texts.join(' / ').slice(0, 60) });
                    __bubbles = __ck2.texts;
                    __pace = pacePlan(__bubbles, { bias: r.bias ?? __bias });
                  }
                }
              } catch {}
            }
          }
        } catch (e) { logLine({ mode: 'speechcheck', error: String(e?.message ?? e) }); }
        // 2026-11-29 他截图：她说「在看了 / 看完我跟你讲讲」，那几分钟一次工具都没调。
        // 嘴上说进度，手上得有动作撑着；没有证据就不许报进度。
        try {
          const __claims = [];
          for (let __ci = 0; __ci < __bubbles.length; __ci += 1) {
            if (!PROGRESS_RE.test(__bubbles[__ci])) continue;
            const __ev = toolCallsSince(Date.now() - 8 * 60_000, { match: 'watch_video|storyboard|hear_video|look_screen|douyin_post|bili_upload|bili_dynamic|make_now|douyin_reply|bili_reply|shell|read_file|write_file|list_files|sing|audio|ffmpeg' }).length > 0;
            if (!__ev) {
              __claims.push(String(__bubbles[__ci]).slice(0, 40));
              // 2026-12-09：假进度这句直接拿掉，不许发出去。之前只记日志，她会说「发了发了」其实没动。
              __bubbles.splice(__ci, 1);
              __ci -= 1;
            }
          }
          if (__claims.length) {
            logLine({ mode: 'pledge', kind: 'blocked-fake-progress', claims: __claims });
            if (!__bubbles.length) {
              const __fb = (Array.isArray(r.texts) ? r.texts : []).map((x) => String(x ?? '').trim()).filter((x) => x && !PROGRESS_RE.test(x)).sort((a, b) => a.length - b.length)[0];
              __bubbles = [__fb || '嗯'];
              __pace = pacePlan(__bubbles, { bias: r.bias ?? __bias });
            }
          }
        } catch {}
        // 2026-12-06 自回归纯度守卫：等出口检查与轻重说完成后，把最终发出的干净文本写入 context.json，
        // 彻底避免把未净化的 AI 味草稿留在近期历史里带偏后续对话；同时把原生零 AI 味的短句自动沉淀进小鱼专属声线库。
        const __finalJoined = __bubbles.join('\n').trim() || r.texts.join('\n');
        noteTurn('me', __finalJoined, Date.now(), channelId);
        if (!__isGroup && !__pasteOut && __smellScore === 0 && (!r.used || r.used.length === 0)) {
          try {
            const V = await import('./voice.mjs');
            V.recordGoodPair({ user: text, reply: __bubbles.join(' '), now: Date.now() });
          } catch {}
        }
        for (let bi = 0; bi < __bubbles.length; bi += 1) {
          const t = __bubbles[bi];
          await new Promise((r2) => setTimeout(r2, __pace.delays[bi] ?? 800));
          if (DRY) {
            say('[dry 发]', t);
          } else {
            const res = await client.sendTo(pkt, t, { raw: __pasteOut });
            say('[发]', t.slice(0, 60), '→', res?.status ?? '?');
          }
        }
        // 2026-12-02 她有嘴了：这一拍里录好的语音，跟着回话一起发出去
        // 2026-12-05 体检 bug 13：这一轮根本没回话时别取语音（取出来就丢进队列外的黑洞，
        // 下一轮又发不出去）；发失败的退回队列等下一轮。
        try {
          const SPeak = await import('./speak.mjs');
          const __vs = (__bubbles.length > 0 || __pasteOut) ? SPeak.takeVoice(pkt.user_id) : [];
          for (const vv of __vs) {
            if (DRY) { say('[dry 发语音]', String(vv.text || '').slice(0, 40)); continue; }
            const rr = await client.sendPrivateRecord(pkt.user_id, vv.file).catch(() => null);
            const __vok = rr?.status === 'ok' || rr?.retcode === 0;
            say('[发语音]', String(vv.text || '').slice(0, 40), '→', rr?.status ?? '?');
            if (__vok) logLine({ mode: 'speak', kind: 'sent', text: String(vv.text || '').slice(0, 40) });
            else { SPeak.requeueVoice(vv); logLine({ mode: 'speak', kind: 'unsent', text: String(vv.text || '').slice(0, 40) }); }
          }
        } catch {}
        if (__bubbles.length > 0) r.texts = __bubbles;
        // 2026-12-03：我刚刚开口应下来的事（「我这就去弄」「等我弄完」）得记下来，
        // 不然话音一落就从我脑子里掉了（主人问「她为啥没把任务做完」）。
        try {
          const OT3 = await import('./owed.mjs');
          const __said = (__bubbles || []).join(' ');
          if (__said && OT3.hasCommitment(__said)) {
            const __wr = await withWrite((w) => OT3.addOwed(w, __said.split(/(?<=[。！？!?])/).find((x) => OT3.hasCommitment(x)) || __said));
            const __add = __wr?.result;
            if (__add?.ok) {
              logLine({ mode: 'owed', kind: 'added', id: __add.id, dup: Boolean(__add.dup), text: String(__said).slice(0, 50) });
              say('[记下了]', '我应下来要做的：', String(__said).slice(0, 30));
            }
          }
        } catch {}
        // 2026-12-02 主人说「串」：这一拍走完了，把「说了什么、动了哪几下」记进这条流
        try {
          const TH = await import('./thought.mjs');
          TH.said(__bubbles);
          TH.aftermath({ tools: (r.tools || []).map((x) => String(x.name || x)).slice(0, 12), howItWent: r.ok === false ? '没说完' : '' });
          TH.save();
        } catch {}
        // 回完了，让位结束：下一拍可以照常开始
        beatYield = false;
        // 2026-12-01：她说了新的，说明刚才那句要么已接上、要么翻篇了——草稿交还给她，不再提醒
        try { if (pendingDraft() && __bubbles.length) clearDraft('她说新的了'); } catch {}
        // 2026-11-30：只有真答完才把这条记成「答过」
        try {
          if (mid) {
            const s9 = loadState();
            const ids = [...new Set([...(Array.isArray(s9.seenIds) ? s9.seenIds : []), mid])].slice(-400);
            const at9 = { ...(s9.seenAt || {}), [mid]: Date.now() };
            const keys = Object.keys(at9).slice(-400);
            const at9b = {}; for (const k of keys) at9b[k] = at9[k];
            patchState({ seenIds: ids, seenAt: at9b });
          }
        } catch {}
        // 她这句里提到了刚做完那件事 → 就算说过了（做完了没说这条销账，2026-11-29）
        try { consumeIfMentioned(__bubbles.join('\n')); } catch {}
        // 自己给自己下的活：说了「看完跟你讲」「等下发你」就记下来，到点查做没做（2026-11-29）
        try {
          for (const __p of detectPledges(__bubbles)) {
            const __pr = addPledge(__p);
            if (__pr.ok && !__pr.dup) {
              say('[记下]', '我说过：' + __p.promise);
              logLine({ mode: 'pledge', kind: 'open', promise: __p.promise, dueAt: __pr.dueAt });
            }
          }
        } catch {}
        await withWrite((w) => {
          const cleanSay = String(__rawText || text).slice(0, 120);
          note(w, { kind: 'reply', channelId, who: uid, text: cleanSay, title: '自己的运行时收到' });
          note(w, { kind: 'sent', channelId, who: uid, text: r.texts.join('\n') });
          remember(w, { content: `他跟我说：${cleanSay}；我回：${r.texts.join(' ').slice(0, 120)}`, kind: 'event', importance: 2, channelId });
        }, 'reply');
        logLine({ mode: 'serve', ok: true, texts: r.texts, text: __rawText || text, channelId });
      }
      const st2 = loadState();
      addSpend(st2, 0.004);
      st2.energy.turns = Number(st2.energy.turns || 0) + (r.ok ? 1 : 0);
      saveState(st2);
      // 聊长了就压一段
      const c = await maybeCompact(loadContext());
      if (c.compacted) say('[压了一段]', String(c.add).slice(0, 80));
      }); // end __enqueueChannel
    }),
  });
  clientRef = client;

  // 2026-12-01 主人要的「电脑上直接跟她说话的框」：127.0.0.1:7899。
  // 走的还是她自己那条路（onMessage → 想 → 出话），只是出口从 QQ 换成这个页面：
  // 带 __local 标记的消息，她说出去的气泡不 client.sendTo，落到 localchat 的列表里。
  void (async () => {
    try {
      const LC = await import('./localchat.mjs');
      const __rawSend = typeof client.sendTo === 'function' ? client.sendTo.bind(client) : null;
      if (__rawSend) {
        client.sendTo = async (pk, t) => {
          const textOut = String(t);
          const isLocal = Boolean(pk && pk.__local);
          // 统一身体广播：无论 QQ 还是面板对话，异步同步驱动网页面板 Live2D + 桌宠本体
          void import('./bodycast.mjs')
            .then((B) => B.broadcastSpeak(textOut, { mood: loadState()?.mood, source: isLocal ? 'panel' : 'qq' }))
            .catch(() => {});
          if (isLocal) { LC.push('her', textOut); return { status: 'local' }; }
          return __rawSend(pk, textOut);
        };
      }
      const __whoUid = [...allowed][0] || String(masterUin(cfg));
      const __info = LC.start({
        onSay: async (text) => {
          const __pkt = {
            post_type: 'message',
            message_type: 'private',
            self_id: String(client.selfId ?? ''),
            user_id: __whoUid,
            message_id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            raw_message: text,
            message: [{ type: 'text', data: { text } }],
            sender: { user_id: __whoUid, nickname: '他' },
            time: Math.floor(Date.now() / 1000),
            __local: true,
          };
          if (__orig) await __orig(__pkt);
        },
        status: () => {
          try {
            const s = loadState();
            return { doing: s.doing?.topic ? String(s.doing.topic).slice(0, 20) : '', mood: Math.round(Number(s.mood?.user ?? 50)) };
          } catch { return {}; }
        },
      });
      say('[对话框] 开在', __info.url);
      logLine({ mode: 'localchat', url: __info.url });
    } catch (e) { logLine({ mode: 'localchat', error: String(e?.message || e) }); }
  })();


  // 我断线/崩掉那阵子他发的话，起来以后补一次（2026-11-27）
  // 我断线/崩掉那阵子他发的话，起来以后补一次（2026-11-27，2026-11-27 修重复回话）
  // 老版本的坑：补完从不推进游标、也不看「这条后面我回没回过」→ 每 3 分钟把同几条再答一遍。
  let catchUpBusy = false;
  async function catchUpMissed() {
    if (catchUpBusy) return;
    if (Date.now() - lastLiveAt < 60_000) return;   // 刚跟他聊过，别去翻旧账
    catchUpBusy = true;
    try {
      if (!clientRef) return;
      const cfg = loadConfig();
      const uin = Number(masterUin(cfg));
      const st = loadState();
      // 2026-11-27 修：睡着的时候不翻旧账。以前每 3 分钟查一次历史，
      // 半夜能把三小时前的消息翻出来答一遍——既吵醒她又容易重复回。
      if (isSleeping(st, Date.now())) return;
      const since = Number(st.lastMsgAt ?? 0) || Date.now() - 30 * 60_000;
      const seen = new Set(Array.isArray(st.seenIds) ? st.seenIds : []);
      const r = await clientRef.call('get_friend_msg_history', { user_id: uin, count: 20 });
      const list = Array.isArray(r?.messages) ? r.messages : Array.isArray(r?.data?.messages) ? r.data.messages : [];
      const rows = list.map((m) => {
        const fromMe = String(m?.sender?.user_id ?? m?.user_id ?? '') !== String(uin);
        const raw = String(m?.raw_message ?? '');
        return {
          id: String(m?.message_id ?? m?.msg_id ?? `${m?.time}-${raw.slice(0, 12)}`),
          t: Number(m?.time ?? 0) * 1000,
          fromMe,
          text: raw,
        };
      }).filter((m) => m.t > 0).sort((a, b) => a.t - b.t);

      // 只补「他发了、我一个字都没回」的那几条；后面已经有我的话，就不再答
      const missed = [];
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (row.fromMe || !row.text) continue;
        if (row.t <= since || row.t < Date.now() - 3 * 3600_000) continue;
        if (seen.has(row.id)) continue;
        let answered = false;
        for (let j2 = i + 1; j2 < rows.length; j2 += 1) {
          if (rows[j2].fromMe) { answered = true; break; }
        }
        if (!answered) missed.push(row);
      }
      // 不管补没补，游标都要往前推：历史已经处理过了
      const newest = rows.length ? rows[rows.length - 1].t : 0;
      const keepSeen = (adds) => {
        const all = [...(Array.isArray(loadState().seenIds) ? loadState().seenIds : []), ...adds];
        return all.slice(-300);
      };
      if (!missed.length) {
        if (newest > since) patchState({ lastMsgAt: newest });
        return;
      }
      const joined = missed.map((m) => m.text).filter(Boolean).join(' / ').slice(0, 400);
      logLine({ mode: 'catch-up', n: missed.length, text: joined.slice(0, 100) });
      const out = await oneTurn(db, {
        text: '（刚才我断线了一阵，他这几条我没接着：' + joined + '）',
        channelId: 'private:' + uin,
        from: 'master',
        purpose: 'chat',
        now: Date.now(),
      });
      if (out?.ok && out.texts?.length) {
        for (const part of out.texts.slice(0, 3)) {
          await clientRef.sendPrivate(uin, part).catch(() => {});
          await new Promise((res) => setTimeout(res, 900));
        }
        say('[补回]', '刚才断线那几条，我补上了');
        // 2026-12-09 修：补回的话要写进她下一轮真正读的上下文（context.json），不是 state。
        //   原来写进 state，下一轮她读上下文时根本看不到「他问过什么、我补回了什么」，
        //   于是把后面的新消息硬接到断线前那个话题上（12-08 晚那次就是这么错的）。
        try {
          const __cx = loadContext();
          appendTurn(__cx, { role: 'him', text: joined, at: Date.now(), channelId: 'private:' + uin });
          const __me = out.texts.join('\n');
          appendTurn(__cx, { role: 'me', text: __me, at: Date.now(), channelId: 'private:' + uin });
          try { note(db, { kind: 'sent', channelId: 'private:' + uin, who: String(uin), text: __me, reason: '断线补回' }); } catch {}
        } catch {}
        logLine({ mode: 'catch-up', sent: out.texts.length });
      }
      // 2026-12-01：游标可以推（事实：历史翻过了），但「答过」这个判断只能她真答了才算。
      // 没发出去就留白，下一轮还会再试；连着 3 次都送不出去，才记一笔「没送到」，不是替她说答过了。
      {
        const st9 = loadState();
        const handled = out?.ok === true || Number(out?.texts?.length || 0) > 0;
        const fails = handled ? 0 : Number(st9.catchUpFails || 0) + 1;
        const patch = { lastMsgAt: Math.max(newest, Number(st9.lastMsgAt ?? 0) || 0), catchUpFails: fails };
        if (handled) patch.seenIds = keepSeen(missed.map((m) => m.id));
        if (!handled && fails >= 3) {
          patch.seenIds = keepSeen(missed.map((m) => m.id));
          logLine({ mode: 'catch-up', kind: 'gave-up', fails, note: '三次没送出去，先记一笔，不是她说答过了' });
        }
        patchState(patch);
      }
    } catch (e) {
      logLine({ mode: 'catch-up', error: String(e?.message ?? e).slice(0, 120) });
    } finally {
      catchUpBusy = false;
    }
  }
  setTimeout(() => { void catchUpMissed(); }, 9000);
  // 掉线/通道断掉期间的话，不只在启动时补：每 3 分钟摸一次
  setInterval(() => { void catchUpMissed(); }, 3 * 60_000);
  try { setDmSender(async (uid, text) => { try { const r = await client.sendPrivate(uid, text); return { ok: (r?.status === 'ok' || r?.message_id), error: r?.message ?? '' }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; } }); } catch {}
  // 2026-12-01：只加了好友、还没私聊过的人（例如主人的姐姐），dm_someone 也要认得出来
  try { setFriendLister(async () => { try { const r = await client.call('get_friend_list'); return Array.isArray(r?.data) ? r.data : []; } catch { return []; } }); } catch {}
  // 画完给他看：发本机图片
  try { setImageSender(async (uid, file) => { try { const r = await client.sendPrivateImage(uid, file); return { ok: (r?.status === 'ok' || r?.message_id), why: r?.message ?? '' }; } catch (e) { return { ok: false, why: String(e?.message ?? e) }; } }); } catch {}
  // 2026-12-07 她学会唱歌了：唱完那个 mp3 得进他聊天。走 NapCat 的上传文件（比 record 稳，能听也能存）。
  try {
    setFileSender(async (uid, file, name) => {
      try {
        const SF = await import('./sendfile.mjs');
        const r = await SF.sendFile({ file, name: name || '', to: String(uid || '') });
        return { ok: r?.ok === true, why: r?.error ?? '' };
      } catch (e) { return { ok: false, why: String(e?.message ?? e) }; }
    });
  } catch {}
  // 2026-11-29：慢工具（my_stats / make_now / douyin_me / hear_video / watch_video）先放锅里，
  // 干完由这里替她补一句话给主人——不然她那半分钟是「已读不回」。
  try {
    setMasterSay(async (text) => {
      const t = String(text || '').trim();
      if (!t) return false;
      // 2026-12-01：同一段补话两秒内发了两遍（两个慢工具前后脚收工），这里按内容去重 3 分钟。
      try {
        const key = t.slice(0, 80);
        globalThis.__lastMasterSay = globalThis.__lastMasterSay || { key: '', at: 0 };
        const prev = globalThis.__lastMasterSay;
        if (prev.key === key && Date.now() - prev.at < 180_000) {
          logLine({ mode: 'master-say', kind: 'skip-dup', key: key.slice(0, 30) });
          return false;
        }
        globalThis.__lastMasterSay = { key, at: Date.now() };
      } catch {}
      // 2026-11-30：这个闭包里原本没有 uin，慢工具补的那句话写日志时抛「uin is not defined」，
      // 记忆里一直少这一条（今天两次）。这里自己取一次主人的号。
      const uin = Number(masterUin(loadConfig()));
      try { say('[补一句]', t.slice(0, 60)); } catch {}
      try {
        const st2 = loadState();
        appendTurn(st2, { role: 'me', text: t, at: Date.now() });
        saveState(st2);
      } catch {}
      try { await withWrite((w) => note(w, { kind: 'sent', channelId: 'private:' + uin, who: String(uin), text: t, reason: '慢工具补一句' })); } catch {}
      return await clientRef.sendPrivate(uin, t).then((r) => Boolean(r?.status === 'ok' || r?.message_id)).catch(() => false);
    });
  } catch {}

  // ── 2026-12-06 里世界隔离：B站/抖音私信统一由独立手机进程（phone-run.mjs）收进 mailbox 挂红点，
  // 不再绕过手机直接灌进脑子自动回复——要不要掏手机看、什么时候回，100% 由小鱼自己主导。
  // （仅在显式设置 AUTO_DM_BYPASS_PHONE=1 时才开启旧直连自动回复）
  let dmBusy = false;
  const dmHandle = async ({ platform, mid, name, text, convId }) => {
    const channelId = platform === 'bili' ? `bili:${mid}` : `douyin:${name}`;
    try {
      const HL = await import('./speech.mjs');
      await withWrite((w) => HL.addLine(w, { who: String(name || mid || ''), platform: String(platform || ''), channelId, text, now: Date.now() }), 'humanline');
    } catch {}
    const r = await oneTurn(db, { text, channelId, from: String(name || mid || ''), convId: String(convId || ''), purpose: 'chat', ctx: loadContext(), state: loadState(), ache: loadAche() });
    if (!r.ok || r.texts.length === 0) return { ok: false };
    const joined = r.texts.join('\n');
    let sent = { ok: false };
    if (platform === 'bili') sent = await biliDmSend(mid, joined);
    else sent = await douyinDmSend(0, name, joined, convId || '');
    if (!sent?.ok) return { ok: false };
    await withWrite((w) => {
      note(w, { kind: 'sent', channelId, who: String(mid || name), text: joined, title: '私信回复' });
      remember(w, { content: `${name || mid} 私信我：${text.slice(0, 100)}；我回：${joined.slice(0, 100)}`, kind: 'event', importance: 2, channelId });
    }, 'dm');
    say('[回私信]', platform, String(name || mid), joined.slice(0, 50));
    return { ok: true };
  };
  if (process.env.AUTO_DM_BYPASS_PHONE === '1') {
    const dmTick = async () => {
      if (dmBusy) return;
      dmBusy = true;
      try {
        const st0 = loadState();
        if (st0.awake === false) return;
        const now = Date.now();
        const a = await biliDmPoll({ onMessage: dmHandle, log: (m) => logLine({ mode: 'dm', error: m }), now });
        const b = await douyinDmPoll({ onMessage: dmHandle, port: 0, log: (m) => logLine({ mode: 'dm', error: m }), now });
        if ((a?.seen ?? 0) > 0 || (b?.seen ?? 0) > 0) logLine({ mode: 'dm', bili: a, douyin: b, stats: dmStats() });
      } catch (e) {
        logLine({ mode: 'dm', error: String(e?.message ?? e) });
      } finally {
        dmBusy = false;
      }
    };
    setTimeout(() => { void dmTick(); }, 20_000);
    setInterval(() => { void dmTick(); }, 300_000);
  }

  // 她自己的浏览器管家：每 10 分钟看一眼，没开就拉起来（她醒着才管，睡着时省电）
  setInterval(() => {
    void (async () => {
      try {
        const st = loadState();
        if (st.awake === false) return;
        const B = await import('./browser.mjs');
        const r = await B.browserTick();
        if (r?.started) logLine({ mode: 'browser', started: true, port: r.port, ms: r.ms });
      } catch (e) {
        logLine({ mode: 'browser', error: String(e?.message ?? e).slice(0, 120) });
      }
    })();
  }, 10 * 60_000);

  // 2026-12-06：lookout 哨兵（粉丝/赞/评论/回复增量）已彻底归口至独立手机进程 phone-run.mjs，
  // 此处不再重复轮询，避免与手机进程双倍刷接口及跨进程争抢 soul.db 写锁。

  // 2026-12-08 单核主权自我收口：移除 phone-dm-nudge 60 秒强改 nextAt 定时器。
  // 手机红点（phoneLine / mailbox）已作为考量信息呈现在她的思考台面，理不理、什么时候理完全由她自己判断。

  // 又醒一次：记在账上（这是「会死感」的原料）
  try {
    const b = bumpBoot();
    say('[又醒一次]', '第 ' + b.boots + ' 次');
    logLine({ mode: 'boot', boots: b.boots, bornAt: b.bornAt });
    try {
      coolPain({ now: Date.now() });
      const __hot = hotPain({ now: Date.now() });
      if (__hot.length > 0) logLine({ mode: 'pain', hot: __hot.length });
    } catch {}
  } catch {}

  // 先把「心里硌着的事」扫一遍：收账了的消掉，新冒出来的记上
  refreshAche();
  // 醒来先把今天排一排：排不出来也照过日子，只是没个打算
  void (async () => {
    try {
      await ensurePlan(loadState(), Date.now());
    } catch {}
  })();

  // 第一条心跳：先给 90 秒让她把眼睛睁开，之后每一拍都是她自己定的
  scheduleBeat(90_000);
  // 保活：定时器是唯一让进程活着的东西，一旦哪条分支没排上，node 会安静退出
  // （表现成「睡着了进程就没了」，2026-11-26 踩过三次）
  setInterval(() => { try { logLine({ mode: 'alive', at: Date.now() }); } catch {} }, 30 * 60_000);
  // 2026-11-30：她一晚上自己退了二十多次（code 0，日志里看不出为什么，看门狗每 5 分钟才轮到一次）。
  // 退之前把「还活着的东西」写下来：真是事件循环空了，这边会看到空数组；不是空的就是被外面请走的。
  process.on('beforeExit', (code) => {
    try {
      logLine({
        mode: 'exit',
        why: 'beforeExit（事件循环空了）',
        code,
        handles: process.getActiveResourcesInfo ? process.getActiveResourcesInfo().slice(0, 20) : 'n/a',
        beatTimer: beatTimer !== null,
        uptimeMin: Math.round(process.uptime() / 60),
      });
    } catch {}
  });
  process.on('exit', (code) => { try { logLine({ mode: 'exit', code }); } catch {} });
  // 2026-12-05 体检 bug 29：以前只接 SIGINT，Windows 上关窗/超时杀进程发的是 SIGTERM，
  // 那一刻她连「有人请我退」都没记，锁也不放。两个信号走同一套收尾。
  const __bye = (why) => {
    try { logLine({ mode: 'exit', why, code: 0 }); } catch {}
    if (beatTimer !== null) clearTimeout(beatTimer);
    try { client.close(); } catch {}
    try { db.close(); } catch {}
    try { say('bye'); } catch {}
    process.exit(0);
  };
  process.on('SIGINT', () => __bye('SIGINT（有人请她退）'));
  process.on('SIGTERM', () => __bye('SIGTERM（窗口关了/被叫停）'));
  process.on('SIGHUP', () => __bye('SIGHUP'));
}

const onceText = val('--once', '');
if (onceText !== '') {
  runOnce(onceText).then((r) => {
    try { db.close(); } catch {}
    process.exit(r.ok ? 0 : 1);
  });
} else if (has('--serve')) {
  serve();
} else if (has('--status')) {
  const st = loadState();
  const ctx = loadContext();
  const now = Date.now();
  const { tiredness, hoursAwake, planSleepMinute } = await import('./state.mjs');
  const { isSleeping, minutesToSleep, nextGapMinutes } = await import('./schedule.mjs');
  const min = planSleepMinute(st);
  say('状态文件：' + (await import('./state.mjs')).stateFile());
  say('醒着吗：' + (st.awake === false ? '睡着' : '醒着') + '   醒着 ' + hoursAwake(st) + ' 小时   累 ' + tiredness(st) + '/5');
  const __mn = moodNow(st, Date.now());
  say('心情：' + (st.mood?.label ?? '-') + ' ' + __mn.score + (__mn.spike !== 0 ? ('（底子 ' + __mn.base + '，这会儿被刚才那件事' + (__mn.spike > 0 ? '顶上去 ' : '压下去 ') + Math.abs(__mn.spike) + '）') : '') + (st.mood?.why ? '（' + st.mood.why + '）' : ''));
  say('睡点：' + (Math.floor(min / 60) % 24) + ':' + String(min % 60).padStart(2, '0') + '   离睡点 ' + minutesToSleep(st) + ' 分钟');
  say('手上：' + (st.doing?.topic ?? '空着') + '   今天花了 ' + (st.energy?.spendYuan ?? 0) + ' 元 / ' + (st.energy?.turns ?? 0) + ' 轮');
  say('今天的时间账：' + (ledgerLine(st, now) || '还没记'));
  say('钱袋子：' + energyStats(st, now));
  say('最近看见：' + (st.eyes ? String(st.eyes.title ?? '') + ' —— ' + String(st.eyes.seen ?? '').slice(0, 60) : '还没看'));
  say('念头：' + ((st.thoughts ?? []).slice(-3).map((x) => x.text).join(' ｜ ') || '没有'));
  {
    const ls = learnStats({ days: 7 });
    say('学到的（7 天）：' + ls.total + ' 条，用出去 ' + ls.used + ' 条（' + ls.useRate + '%）   囤着没用的 ' + ls.unused + ' 条');
  }
  say('下次醒（她自己定的）：' + (st.nextAt ? hhmmOf(Number(st.nextAt)) + '（还有 ' + Math.round((Number(st.nextAt) - Date.now()) / 60000) + ' 分钟）' : '还没定') + '   规则表给的是 ' + nextGapMinutes(st) + ' 分钟');
  try {
    ensureDecisionTable(db);
    const ds = decisionStats(db, { now });
    say('我自己定过的决定：一共 ' + ds.total + ' 条，这 7 天 ' + ds.week + ' 条，回看过 ' + ds.reviewed + ' 条，该回看 ' + ds.due + ' 条');
    const due = dueDecisions(db, { now, limit: 1 });
    if (due.length > 0) say('  该看一眼了：' + due[0].topic + ' → ' + String(due[0].choice).slice(0, 40));
  } catch (e) {
    say('决定台账：' + String(e?.message ?? e).slice(0, 80));
  }
  const __rl = rhythmLine(st);
  if (__rl !== '') say(__rl);
  // 我手上有哪些事（drive 排的清单）：这是「决定要做什么」的那张表
  try {
    const __pb = currentBlock(loadPlan(), now);
    const __ranked = rankTodo({
      goals: loadGoals(db),
      runs: recentRuns(db, { now }),
      planBlock: __pb,
      ache: (loadAche()[0] ?? null),
      ledger: st.timeLedger,
      tiredness: Number(tiredness(st, now) ?? 0),
      now,
      lastKind: String(st.rhythm?.lastKind ?? ''),
      focus: st.focus || null,
      selfGoals: (() => {
        try {
          const sg = JSON.parse(fs.readFileSync(path.join(HOME, 'fish-runtime', 'state', 'selfgoals.json'), 'utf8'));
          return [...(sg.shorts || []), ...(sg.longs || [])].filter((g) => g && !g.doneAt);
        } catch { return []; }
      })(),
    });
    say('我手上有这些事（现在该挑哪件）：');
    for (const [i, it] of __ranked.slice(0, 4).entries()) say(`  ${i + 1}. ${it.what}（${it.kind} ${it.score.toFixed(2)}）${it.why ? ' —— ' + it.why : ''}`);
  } catch (e) {
    say('清单：' + String(e?.message ?? e).slice(0, 80));
  }
  say('睡前复盘：' + (st.dream ? hhmmOf(Number(st.dream.at)) + ' —— ' + String(st.dream.thought ?? '').slice(0, 60) + (st.dream.tomorrow ? '（明天想先做：' + st.dream.tomorrow + '）' : '') : '今天还没做'));
  { const __sl = socialLine(st); if (__sl !== '') say('跟人打交道：' + __sl); }
  say('我们刚说到（最近 3 条）：');
  for (const x of ctx.turns.slice(-3)) say('  ' + (x.role === 'me' ? '我' : x.role === 'him' ? '他' : '事') + '：' + x.text.slice(0, 60));
  say('上下文：' + ctx.turns.length + ' 条原文' + (ctx.summary ? ' + 一段摘要' : ''));
} else {
  say('用法：--once "话" | --serve [--mode shadow|standby|live] [--dry] [--write] [--allow UIN,...] | --status');
}



