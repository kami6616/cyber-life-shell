import './root.mjs';
// 面板服务：只读快照 + SSE 推送。不改她任何东西。
// 起：node src/panel2.mjs [port]  默认 7901
import http from 'node:http';
import { spawn } from 'node:child_process';
import { dayKey } from './daykey.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildStar } from './star.mjs';
import * as FEELNET from './feelnet.mjs';
import * as FEELVEC from './feelvec.mjs';
import { learnStats, recentOpinions } from './learn.mjs';
import { getPetState, getPetEvents, inferCue, broadcastSpeak, syncOpToPet, syncSleepToPet } from './bodycast.mjs';
import { listRegions } from './brain/inproc.mjs';
import * as __SB from './sleepbook.mjs';
import { ensureVaultStructure, handleVaultRoute } from './panel-vault.mjs';
import { handleBridgeRoute } from './panel-bridge.mjs';
import { handleMemoryVizRoute } from './panel-memory-viz.mjs';

try { ensureVaultStructure(); } catch {}

let STAR = null;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'panel');
const STATE = path.join(ROOT, 'state');
const LOGS = path.join(ROOT, 'logs');
const SOUL = ((process.env.DSH_HOME || '.') + '/fish-soul/soul.db');
const PORT = Number(process.argv[2] || process.env.PANEL_PORT || 7901);
// 小鱼的运行时往这里塞「让模型做什么」，浏览器每 1.2 秒取一次并清空
const MODEL_Q = [];
// 面板说话：她的回复逐条落在 state/localchat.json（run.mjs:3739 的 LC.push），这里只轮询读、不改她
const LC_PATH = path.join(ROOT, 'state', 'localchat.json');
let herWatch = null;
function watchHerReplies(t0) {
  if (herWatch) return;
  const seen = new Set();
  const until = Date.now() + 180000;
  herWatch = setInterval(() => {
    try {
      const arr = JSON.parse(fs.readFileSync(LC_PATH, 'utf8'));
      const rows = Array.isArray(arr) ? arr : (arr.rows || []);
      for (const row of rows) {
        if (!row || row.who !== 'her') continue;
        if (Number(row.at) < t0 - 1500) continue;
        const key = String(row.seq != null ? row.seq : row.at) + '|' + String(row.text || '').slice(0, 24);
        if (seen.has(key)) continue;
        seen.add(key);
        const txt = String(row.text || '').trim();
        if (!txt) continue;
        // 若 bodycast 已刚推过同句，此处仅做防漏兜底（同文本 3 秒去重）
        const already = MODEL_Q.some((x) => x.say === txt && Date.now() - x.at < 3000);
        if (already) continue;
        const cue = inferCue(txt);
        MODEL_Q.push({ at: Date.now(), say: txt, cue, ms: Math.min(11000, Math.max(3200, txt.length * 220)) });
      }
    } catch { /* 文件还没生成 / 正在写 */ }
    if (Date.now() > until) { clearInterval(herWatch); herWatch = null; }
  }, 700);
  herWatch.unref?.();
}

const j = (p, def) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return def; } };
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
// 有的时间戳是纳秒（ms×1e6）或微秒，统一成毫秒
const msAt = (v) => { const n = num(v); if (n > 1e17) return Math.round(n / 1e6); if (n > 1e14) return Math.round(n / 1e3); return n; };
const fix1 = (v) => Math.round(num(v) * 10) / 10;
const KIND_CN = {
  douyin_reply: '回抖音评论', bili_reply: '回B站评论', tieba_reply: '回贴吧', tool: '用工具', proactive: '主动开口',
  write: '写东西', make: '写东西', browse: '刷视频', watch: '看视频', hear: '听视频', think: '想事情',
  chat: '陪他说话', rest: '歇着', sleep: '睡觉', social: '跟人说话', admin: '收拾自己', project: '推项目',
  drive: '自己找事', owed: '做答应的事', speak: '开口说话', learn: '学东西', image: '画图', post: '发东西',
};
const cnKind = (k) => KIND_CN[k] || '别的事';
const MAIL_CN = { reply: '评论回复', dm: '私信', comment: '新评论', mention: '有人@我', like: '点赞', follow: '新关注', friend: '好友申请', system: '平台通知', other: '消息', mail: '消息' };
const cnError = (raw) => {
  const s = String(raw || '');
  if (!s) return '';
  const MAP = [
    [/plog is not defined/i, '发布时内里的记录出了错，整条没发出去'],
    [/传完图没进到编辑页/, '图传上去了，可没进到编辑页'],
    [/没选出推荐歌曲|没有选出/, '没挑到歌（现在可以跳过配乐）'],
    [/编辑页上没找到/, '编辑页上没找到发布按钮'],
    [/timeout|超时/i, '等超时了'],
    [/ECONN|fetch failed|socket/i, '网断了'],
  ];
  for (const [re, out] of MAP) if (re.test(s)) return out;
  return s.replace(/^\w*Error:\s*/, '').slice(0, 40) || '出了点岔子';
};
const bool = (v) => v === true || v === 'true' || v === 1 || v === '1';
const day = (t = Date.now()) => { const d = new Date(t + 8 * 3600e3); return d.toISOString().slice(0, 10); };
const minAgo = (t, now = Date.now()) => (t ? Math.max(0, Math.round((now - num(t)) / 60000)) : null);

// 2026-12-06 优化（P1-2）：长驻单例只读连接复用，避免高频轮询反复开关 SQLite 句柄
let _roDb = null;
function db(fn, def) {
  try {
    if (!_roDb) {
      _roDb = new DatabaseSync(SOUL, { readOnly: true });
      try { _roDb.exec('PRAGMA busy_timeout=3000'); } catch {}
    }
    return fn(_roDb);
  } catch {
    try { _roDb && _roDb.close(); } catch {}
    _roDb = null;
    return def;
  }
}
const one = (sql, ...a) => db((d) => { const r = d.prepare(sql).get(...a); return r || null; }, null);
const all = (sql, ...a) => db((d) => d.prepare(sql).all(...a), []);

// ── 她的身体 ────────────────────────────────────────────────
const BEAT_LABEL = {
  'sleeping-skip': '睡着跳过',
  'fail-block': '卡壳绕开',
  'phone-dm-nudge': '查看新私信',
  drive: '自己找事',
  project: '推进项目',
  make: '写东西',
  hear: '听视频',
  watch: '看视频',
  browse: '刷视频',
  think: '想事情',
  rest: '歇着',
  chat: '陪他说话',
  speak: '主动开口',
  evolve: '进化变强',
  learn: '学东西',
  admin: '收拾整理',
  owed: '做答应的事',
  sleep: '自主入睡',
  'self-wake': '自然醒来',
  use: '消化学习',
  social: '刷刷动态',
  free: '自主活动',
  study: '学习研究',
  review: '复盘整理',
};

function liveMoodOf(mood, now) {
  const base = num(mood?.score, 50);
  const rawSp = num(mood?.spike, 0);
  const spAt = num(mood?.spikeAt, 0);
  const halfMin = Math.max(5, num(mood?.spikeHalfMin, 25));
  const elapsedMin = spAt ? Math.max(0, (now - spAt) / 60000) : 9999;
  const effSpike = spAt && rawSp ? rawSp * Math.pow(0.5, elapsedMin / halfMin) : 0;
  const score = Math.max(5, Math.min(98, Math.round((base + effSpike) * 10) / 10));
  let label = mood?.label || '—';
  if (Math.abs(effSpike) >= 10) {
    if (score <= 30) label = '受惊/低落';
    else if (score <= 44) label = '有点沉';
    else if (score >= 82) label = '挺开心';
  }
  const why = (Math.abs(effSpike) >= 4 && mood?.spikeWhy) ? String(mood.spikeWhy) : String(mood?.why || '');
  return { label, score, base, spike: Math.round(effSpike * 10) / 10, why: why.slice(0, 40) };
}

function her(st, now) {
  const doing = st.doing || {};
  const mood = liveMoodOf(st.mood || {}, now);
  const vital = st.vital || {};
  const energy = st.energy || {};
  const nextAt = num(st.nextAt);
  const rawUsage = j(path.join(STATE, 'usage-today.json'), {});
  const realUsage = rawUsage && rawUsage.day === day(now) ? rawUsage : null;
  const realSpend = realUsage ? Math.round(num(realUsage.spendYuan) * 100) / 100 : Math.round(num(energy.spendYuan) * 100) / 100;
  const realTurns = realUsage ? num(realUsage.calls) : num(energy.turns);
  const saidToday = (() => {
    try {
      const r = one("SELECT COUNT(*) n FROM behavior_log WHERE at >= ? AND kind IN ('sent','reply')", [dayStart(now)]);
      return num(r?.n, 0);
    } catch { return num(energy.said); }
  })();
  const wokeHours = st.awake && st.wokeAt ? Math.max(0, (now - num(st.wokeAt)) / 3_600_000) : 0;
  const rawMental = num(vital.mental, 100);
  const rawBody = num(vital.body, 100);
  const liveMental = st.awake ? Math.max(12, Math.min(rawMental, Math.round((100 - wokeHours * 3.2) * 10) / 10)) : rawMental;
  const liveBody = st.awake ? Math.max(15, Math.min(rawBody, Math.round((100 - wokeHours * 2.8) * 10) / 10)) : rawBody;
  const doingActive = Boolean(
    doing.kind && (
      num(doing.until) > now ||
      (String(doing.topic || '').trim() && now - num(doing.startedAt) < 20 * 60_000)
    )
  );
  return {
    awake: bool(st.awake),
    // 2026-12-08：刚聊过天就别在面板上写"睡着"——她可能正回着话，只是账上翻成了 false。
    recentlyTalked: (minAgo(st.lastMsgAt, now) ?? 9e9) <= 6,
    wokeMinAgo: minAgo(st.wokeAt, now),
    sleepReason: st.sleepReason || '',
    nextInMin: nextAt ? Math.max(0, Math.round((nextAt - now) / 60000)) : null,
    nextWhy: st.nextWhy || '',
    nextSource: st.nextSource || '',
    doing: doingActive ? {
      kind: doing.kind, label: BEAT_LABEL[doing.kind] || doing.kind,
      topic: String(doing.topic || '').slice(0, 60),
      leftMin: doing.until ? Math.max(0, Math.round((num(doing.until) - now) / 60000)) : null,
    } : null,
    mood,
    vital: { mental: liveMental, body: liveBody },
    spend: realSpend,
    turns: realTurns, said: saidToday,
    streak: num(st.streakEmpty),
    lastMsgMinAgo: minAgo(st.lastMsgAt, now),
  };
}

// ── 零件清单 ────────────────────────────────────────────────
function emotions(snap) {
  const f = snap.feel || {};
  const m = num(snap.her.mood.score, 50);
  const v = snap.her.vital || {};
  const clamp = (x) => Math.max(0, Math.min(100, Math.round(x * 10) / 10));
  return {
    亲近: clamp(f.attach * 100),
    安心: clamp(f.security * 100),
    渴求: clamp(f.craving * 100),
    警觉: clamp(f.vigilance * 100),
    绷紧: clamp(f.strain * 100),
    兴致: clamp(m * 0.6 + f.craving * 40),
    疲惫: clamp(100 - Math.min(num(v.mental, 100), num(v.body, 100))),
    委屈: clamp(50 - m * 0.5 + f.strain * 40),
  };
}

function cleanBondText(s) {
  return String(s || '')
    .replace(/\[我这会儿\][^\n]*(\n|$)/g, '')
    .replace(/（他这句在说：[^）]*）/g, '')
    .replace(/（我拿不准他指什么[^）]*）/g, '')
    .replace(/心素\.?/g, '主人')
    .replace(/\s+/g, ' ')
    .trim();
}

function readBondSummary() {
  const gr = j(path.join(STATE, 'grudge.json'), { items: [] });
  const gItems = Array.isArray(gr.items) ? gr.items : [];
  const praised = gItems.filter((x) => x && x.kind === 'praised');
  const harsh = gItems.filter((x) => x && x.kind === 'harsh');
  const bd = j(path.join(STATE, 'bond.json'), { items: [] });
  const moments = Array.isArray(bd.items) ? [...bd.items] : [];
  // 2026-12-09：融合活着的反向他者视角与近期日记/断层记忆，避免 bond.json 停更导致面板冻结
  try {
    const oth = j(path.join(STATE, 'other-model.json'), {});
    for (const [who, v] of Object.entries(oth)) {
      if (v && v.view) moments.push({ day: day(v.updatedAt || Date.now()), text: `[他者视角·${who}] ${v.view}`, at: num(v.updatedAt) });
    }
  } catch {}
  const sf = j(path.join(STATE, 'self.json'), { statements: [] });
  const diaries = Array.isArray(sf.statements) ? [...sf.statements] : [];
  try {
    const dbDiaries = all("SELECT content, created_at FROM memory WHERE kind IN ('diary','scar','pain') ORDER BY created_at DESC LIMIT 8");
    for (const r of dbDiaries.reverse()) {
      diaries.push({ day: day(r.created_at), text: String(r.content || ''), at: num(r.created_at) });
    }
  } catch {}
  return {
    praisedCount: praised.length,
    harshCount: harsh.length,
    momentCount: moments.length,
    diaryCount: diaries.length,
    latestDiary: diaries.length ? String(diaries[diaries.length - 1].text || '').slice(0, 80) : '',
    praised: praised.slice(-6).reverse().map((x) => ({ text: cleanBondText(x.text).slice(0, 90), w: Math.round(num(x.w, 0.3) * 100), at: num(x.at) })),
    harsh: harsh.slice(-6).reverse().map((x) => ({ text: cleanBondText(x.text).slice(0, 90), w: Math.round(num(x.w, 0.3) * 100), at: num(x.at) })),
    moments: moments.slice(-6).reverse().map((x) => ({ day: String(x.day || ''), text: cleanBondText(x.text).slice(0, 110), at: num(x.at) })),
    diaries: diaries.slice(-6).reverse().map((x) => ({ day: String(x.day || ''), text: String(x.text || '').slice(0, 140), at: num(x.at) })),
  };
}

const NEURON_CN = {
  speak: '说话', browse: '看东西', think: '想事情', make: '写东西',
  learn: '学东西', evolve: '进化变强', admin: '收拾整理', rest: '歇着',
};

const NEURON_BASE_THETA = {
  speak: 1.00, browse: 1.00, think: 1.10, make: 1.25,
  learn: 1.15, evolve: 1.08, admin: 1.20, rest: 0.95,
};

function readPotentialSummary(now = Date.now()) {
  const raw = j(path.join(STATE, 'potential.json'), {});
  const ns = raw.neurons || {};
  const list = Object.entries(ns).map(([k, v]) => {
    let p = num(v?.p);
    const lastFire = num(v?.lastFireAt, 0);
    const idleHours = lastFire > 0 ? Math.max(0, (now - lastFire) / 3_600_000) : 1;
    if (p >= 2.5 && idleHours > 12) {
      p = Math.max(0.22, p * Math.pow(0.5, Math.min(4, idleHours / 24)));
    }
    const adapt = Math.max(0.8, num(v?.adapt, 1.0));
    const th = (NEURON_BASE_THETA[k] || 1.1) * adapt;
    const pct = Math.min(100, Math.max(0, Math.round((p / th) * 100)));
    return { id: k, name: NEURON_CN[k] || k, p: fix1(p), theta: fix1(th), adapt: fix1(adapt), pct, fires: num(v?.fires), lastFireAt: lastFire };
  }).sort((a, b) => b.pct - a.pct);
  return {
    at: num(raw.at),
    dayFires: num(raw.dayFires),
    totalFires: num(raw.fires),
    top: list[0] || null,
    neurons: list,
  };
}

function readValuesSummary() {
  const raw = j(path.join(STATE, 'values.json'), {});
  const principles = Array.isArray(raw.principles) ? raw.principles : [];
  const external = Array.isArray(raw.external) ? raw.external : [];
  const weights = raw.weights && typeof raw.weights === 'object' ? raw.weights : {};
  const taste = raw.taste && typeof raw.taste === 'object' ? raw.taste : {};
  return {
    principlesCount: principles.length,
    externalCount: external.length,
    principles,
    external: external.slice(-8).reverse(),
    weights,
    taste,
    updatedAt: num(raw.updatedAt),
  };
}

function readSenseSummary() {
  const raw = j(path.join(STATE, 'sense.json'), {});
  const act = raw.activity || {};
  const prev = raw.prevActivity || {};
  const boot = raw.todayBoot || {};
  const gaps = Array.isArray(raw.gaps) ? raw.gaps : [
    '实时连续视觉流（需按需截屏/抽帧）',
    '全双工实时语音听觉（需音频转写）',
  ];
  return {
    updatedAt: num(raw.updatedAt),
    proc: String(act.proc || ''),
    title: String(act.title || '').slice(0, 48),
    label: String(act.label || '待采样'),
    prevProc: String(prev.proc || ''),
    prevLabel: String(prev.label || ''),
    prevDurMin: num(prev.durMin),
    bootHhmm: String(boot.hhmm || ''),
    uptimeMin: num(boot.uptimeMin),
    anomalies: Array.isArray(raw.anomalies) ? raw.anomalies : [],
    recentDesktop: Array.isArray(raw.recentDesktop) ? raw.recentDesktop : [],
    gaps,
  };
}

function organs(snap) {
  const light = (v, good = 40, bad = 15) => (v >= good ? 'ok' : v >= bad ? 'warn' : 'bad');
  const h = snap.her, m = snap.memory, g = snap.growth || {}, b = snap.bond || {};
  const pot = snap.potential || {}, val = snap.values || {}, sns = snap.sense || {};
  const doingSub = h.doing
    ? [h.doing.topic || '', h.doing.leftMin > 0 ? ('还剩 ' + h.doing.leftMin + ' 分') : ''].filter(Boolean).join(' · ') || '进行中'
    : ('下一拍 ' + (h.nextInMin ?? '?') + ' 分钟后');
  return [
    { id: 'mood', name: '情绪', value: h.mood.label, line: '指数 ' + fix1(h.mood.score) + (h.mood.why ? ' · ' + h.mood.why : ''), light: light(h.mood.score, 55, 35) },
    { id: 'potential', name: '神经电位', value: pot.top ? (pot.top.name + ' ' + pot.top.pct + '%') : '蓄能中', line: '今日触发 ' + (pot.dayFires || 0) + ' 次 · 8 节点', light: pot.top ? 'ok' : 'warn' },
    { id: 'values', name: '价值判断', value: (val.principlesCount || 0) + ' 原则', line: '四维权衡 · 感悟 ' + (val.externalCount || 0) + ' 条', light: 'ok' },
    { id: 'sense', name: '环境感知', value: sns.label || '待采样', line: (sns.proc ? sns.proc + ' · ' : '') + (snap.health?.note || ('运行 ' + Math.round((sns.uptimeMin || 0) / 60) + 'h')), light: sns.updatedAt ? 'ok' : 'warn' },
    { id: 'bond', name: '关系与记录', value: '正向 ' + (b.praisedCount || 0) + ' · 负向 ' + (b.harshCount || 0), line: '他视角 ' + (b.momentCount || 0) + ' · 日记 ' + (b.diaryCount || 0), light: 'ok' },
    { id: 'vital', name: '精力与开销', value: fix1(h.vital.mental) + ' / ' + fix1(h.vital.body), line: '今日 ¥' + h.spend + ' · ' + h.turns + ' 次', light: light(Math.min(h.vital.mental, h.vital.body), 50, 28) },
    { id: 'doing', name: '当前事务', value: h.doing ? (h.doing.label || h.doing.kind) : (h.awake ? '空闲' : (h.recentlyTalked ? '刚对话' : '休眠')), line: doingSub + (snap.owed.length ? ' · 待办 ' + snap.owed.length : ''), light: h.doing ? 'ok' : h.awake ? 'warn' : (h.recentlyTalked ? 'warn' : 'bad') },
    { id: 'growth', name: '自我成长', value: Math.round(snap.regard.score * 100) + '% 置信', line: '目标 ' + (g.goalsOpen || 0) + ' · 作品 ' + (snap.works.madeTotal || 0) + ' · 观点 ' + (g.opinions || 0), light: light(snap.regard.score * 100, 55, 30) },
    { id: 'memory', name: '记忆', value: m.total.toLocaleString() + ' 条', line: '今日 +' + m.today + ' · 3D 星图', light: m.total ? 'ok' : 'warn' },
    { id: 'skills', name: '能力与工具', value: snap.tools + ' 项', line: '自建工具 ' + (snap.mineCount || 0) + ' 项', light: 'ok' },
  ];
}

// ── 今日流水 ────────────────────────────────────────────────
function ledgerToday(now) {
  const out = { minutes: {}, raw: {}, counts: {} };
  try {
    const t = day(now);
    for (const line of fs.readFileSync(path.join(STATE, 'ledger.jsonl'), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const ts = num(o.t ?? o.at, 0);
      if (String(o.day || (ts ? day(ts) : '')) !== t) continue;
      const k = o.kind || 'other';
      out.counts[k] = (out.counts[k] || 0) + 1;
      out.minutes[k] = (out.minutes[k] || 0) + num(o.minutes);
      out.raw[k] = (out.raw[k] || 0) + num(o.minutesRaw ?? o.minutes);
    }
  } catch {}
  return out;
}

function feed(now) {
  const items = [];
  try {
    const f = path.join(LOGS, 'run-' + day(now) + '.jsonl');
    const lines = fs.readFileSync(f, 'utf8').trim().split('\n').slice(-400);
    for (const line of lines) {
      let o; try { o = JSON.parse(line); } catch { continue; }
      const t = num(o.at, now);
      let text = '';
      if (['usage', 'alive', 'pfc', 'lookout', 'inbox'].includes(o.mode)) continue;
      if (o.mode === 'beat') {
        if (!o.kind || ['wake', 'rhythm', 'timesense', 'doing-start', 'doing-end', 'speak-skip'].includes(o.kind)) continue;
        text = '打算 ' + (BEAT_LABEL[o.kind] || o.kind);
      } else if (o.mode === 'serve') {
        if (!o.chars) continue;
        text = '聊天回复 ' + o.chars + ' 字';
      } else if (o.mode === 'draft') text = '补发草稿 ' + (o.n || '');
      else if (o.mode === 'owed') text = '答应的事 · ' + (o.kind || '');
      else if (o.mode === 'boot') text = '醒来第 ' + (o.boots || '?') + ' 次';
      else if (o.mode === 'speak') text = '语音开口';
      else if (o.mode === 'video-in') text = '收到一段视频';
      else if (o.mode === 'feel') text = '情绪波动' + (o.what ? ' · ' + o.what : '');
      else if (o.mode === 'understand') {
        const cleanGot = String(o.got || '').replace(/心素\.?/g, '主人').replace(/[\[\]]+/g, '').trim();
        if (!cleanGot) continue;
        text = '听懂：' + cleanGot.slice(0, 34);
      } else if (o.mode === 'memsweep') text = '整理记忆';
      else if (o.mode === 'thought') text = '念头：' + String(o.text || '').slice(0, 30);
      else if (o.mode === 'pet-touch') text = String(o.text || '桌面触碰').slice(0, 36);
      else if (o.mode === 'proactive') text = '主动开口聊了句';
      else if (o.mode === 'dream') text = '睡前复盘了今天';
      else {
        const mapped = { restart: '热更新重启', exit: '歇息停机', 'reword-rescue': '优化口语表达' }[o.mode];
        if (!mapped) continue;
        text = mapped;
      }
      items.push({ t, text: String(text).slice(0, 40) });
    }
  } catch {}
  return items.slice(-6).reverse();
}

function snapshot() {
  const now = Date.now();
  const st = j(path.join(STATE, 'state.json'), {});
  const phone = j(path.join(STATE, 'mailbox.json'), {});
  const mails = Array.isArray(phone) ? phone : (phone.items || []);
  const unread = mails.filter((m) => !m.seen && !m.markedAt).length;
  const byKind = {};
  for (const m of mails.filter((x) => !x.seen && !x.markedAt)) byKind[m.kind || 'other'] = (byKind[m.kind || 'other'] || 0) + 1;

  const memTotal = num((one('SELECT COUNT(*) AS n FROM memory') || {}).n);
  // 修复列名 Bug：memory 表时间戳列为 created_at（原查 at 导致恒为 0）
  const memToday = num((one('SELECT COUNT(*) AS n FROM memory WHERE created_at >= ?', new Date(day(now) + 'T00:00:00+08:00').getTime()) || {}).n);
  const regardRow = one('SELECT SUM(delta) AS s FROM self_regard');
  // 与 selfregard.mjs 同口径：0.5 + 加权和（这里近似，按条数不做半衰）
  const regardApprox = (() => {
    try {
      const rows = all('SELECT delta, at FROM self_regard');
      const s = rows.reduce((a, r) => a + num(r.delta) * Math.pow(0.5, (now - num(r.at)) / (45 * 86400e3)), 0);
      return Math.min(0.95, Math.max(0.05, 0.5 + s));
    } catch { return 0.5 + num((regardRow || {}).s) * 0.1; }
  })();
  const owed = all("SELECT id, text, created_at FROM owed WHERE status = 'open' AND created_at >= ? ORDER BY created_at DESC LIMIT 20", [now - 48 * 3600_000])
    .filter((r) => r && r.text).map((r) => ({ id: r.id, text: String(r.text).slice(0, 80), ageMin: minAgo(r.created_at, now) ?? 0 }));

  const made = (() => { try { return fs.readFileSync(path.join(ROOT, 'notes', 'made.jsonl'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } })();
  const madeToday = made.filter((l) => l.includes(day(now))).length;

  const friends = j(path.join(STATE, 'friends.json'), {});
  const friendsSrc = Array.isArray(friends) ? friends : (Array.isArray(friends?.list) ? friends.list : Object.values(friends || {}));
  const friendList = friendsSrc.map((v) => (typeof v === 'string' ? { name: v } : v));

  const mineFiles = (() => {
    try { return fs.readdirSync(path.join(ROOT, 'src', 'mine')).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')); }
    catch { return []; }
  })();
  const sg = j(path.join(STATE, 'selfgoals.json'), { shorts: [], longs: [] });
  const goalsOpen = [...(sg.shorts || []), ...(sg.longs || [])].filter((g) => !g.doneAt).length;
  const ls = (() => { try { return learnStats({ days: 7, now }); } catch { return { total: 0, used: 0, useRate: 0 }; } })();
  const ops = (() => { try { return recentOpinions({ limit: 8, now }); } catch { return []; } })();

  const snap = {
    t: now,
    her: her(st, now),
    money: st.energy || {},
    phoneCounts: byKind,
    memory: { total: memTotal, today: memToday },
    regard: { score: regardApprox },
    owed,
    works: { madeToday, madeTotal: made.length },
    friends: friendList.filter(Boolean).slice(0, 12),
    feel: (() => {
      const f = j(path.join(STATE, 'feelvec.json'), {});
      const d2 = f.dims || {};
      return {
        attach: num(d2.attach, 0.35), vigilance: num(d2.vigilance, 0.28),
        security: num(d2.security, 0.62), craving: num(d2.craving, 0.42), strain: num(d2.strain, 0.22),
      };
    })(),
    phone: { unread, line: Object.entries(byKind).map(([k, v]) => (MAIL_CN[k] || '消息') + ' ' + v).join(' · ') || '空的' },
    tools: 66 + mineFiles.length,
    mineCount: mineFiles.length,
    growth: { goalsOpen, useRate: ls.useRate || 0, learned7d: ls.total || 0, opinions: ops.length, brainMode: 'inproc', regions: listRegions().length },
    bond: (() => {
      const b = readBondSummary();
      return { praisedCount: b.praisedCount, harshCount: b.harshCount, momentCount: b.momentCount, diaryCount: b.diaryCount, latestDiary: b.latestDiary };
    })(),
    health: (() => {
      const h = j(path.join(STATE, 'health.json'), {});
      return { verdict: String(h.verdict || ''), note: String(h.note || ''), at: String(h.at || '') };
    })(),
    potential: readPotentialSummary(),
    values: readValuesSummary(),
    sense: readSenseSummary(),
    ledger: ledgerToday(now),
    feed: feed(now),
    thoughts: (Array.isArray(st.thoughts) ? st.thoughts : []).slice(-4).map((t) => String(t && t.text ? t.text : t).slice(0, 70)),
  };
  snap.organs = organs(snap);
  snap.emotions = emotions(snap);
  return snap;
}

// ── 单个零件的档案 ──────────────────────────────────────────
function detail(id) {
  const now = Date.now();
  const st = j(path.join(STATE, 'state.json'), {});
  const rows = [];
  const items = [];
  if (id === 'memory') {
    const byKind = all("SELECT kind, COUNT(*) AS n FROM memory WHERE status='active' OR status IS NULL GROUP BY kind ORDER BY n DESC LIMIT 12");
    for (const r of byKind) rows.push({ k: r.kind || '未分类', v: r.n + ' 条' });
    const recent = all('SELECT content, kind, created_at FROM memory ORDER BY created_at DESC LIMIT 12');
    for (const r of recent) items.push({ t: num(r.created_at), text: '[' + (r.kind || '') + '] ' + String(r.content || '').slice(0, 80) });
  } else if (id === 'owed') {
    const list = all("SELECT id, text, status, attempts, created_at FROM owed ORDER BY created_at DESC LIMIT 20");
    for (const r of list) rows.push({ k: '#' + r.id + ' ' + r.status, v: String(r.text || '').slice(0, 50) + ' · 试过 ' + num(r.attempts) });
  } else if (id === 'regard') {
    const list = all('SELECT kind, delta, text, at FROM self_regard ORDER BY at DESC LIMIT 14');
    for (const r of list) items.push({ t: num(r.at), text: (r.delta > 0 ? '+' : '') + Number(r.delta).toFixed(2) + ' ' + String(r.text || '').slice(0, 60) });
    const sum = all('SELECT COUNT(*) AS n, SUM(delta) AS s FROM self_regard')[0] || {};
    rows.push({ k: '记账条数', v: num(sum.n) }, { k: '净和', v: Number(num(sum.s)).toFixed(2) });
  } else if (id === 'phone') {
    const phone = j(path.join(STATE, 'mailbox.json'), {});
    const mails = (Array.isArray(phone) ? phone : phone.items || []).slice(-40).reverse();
    for (const m of mails) items.push({ t: msAt(m.at), text: (m.seen ? '· ' : '● ') + (m.kind || '') + ' ' + String(m.text || m.title || '').slice(0, 70) });
    const cnt = {};
    for (const m of mails) cnt[m.kind || 'other'] = (cnt[m.kind || 'other'] || 0) + 1;
    for (const [k, v] of Object.entries(cnt)) rows.push({ k, v: v + ' 条' });
  } else if (id === 'mood') {
    const feel = j(path.join(STATE, 'feelvec.json'), {});
    const dims = feel.dims || {};
    const emo = emotions(snapshot());
    for (const [k, v] of Object.entries(emo)) rows.push({ k, v: fix1(v) + ' 分' });
    const ev = all('SELECT at, kind, why, delta FROM mood_event ORDER BY at DESC LIMIT 10');
    for (const e of ev) { const why = String(e.why || e.kind || ''); if (!/[\u4e00-\u9fa5]/.test(why)) continue; items.push({ t: num(e.at), text: why.slice(0, 60) }); }
    const NAMES = { attach: '亲近', vigilance: '警觉', security: '安心', craving: '渴求', strain: '绷紧' };
    for (const e of (Array.isArray(feel.events) ? feel.events.slice(-6).reverse() : [])) {
      // 2026-12-09：情绪反馈改用两位小数，0.011 不再被 fix1 截成 0
      items.push({ t: num(e.at), text: (NAMES[e.dim] || e.dim) + ' ' + (e.d > 0 ? '+' : '') + (Math.round(num(e.d) * 100) / 100).toFixed(2) + ' · ' + String(e.why || '').slice(0, 40) });
    }
  } else if (id === 'vital') {
    const v = st.vital || {};
    const e = st.energy || {};
    const w = j(path.join(STATE, 'wallet.json'), {});
    rows.push({ k: '大脑精力', v: fix1(num(v.mental)) + ' / 100' }, { k: '身体精力', v: fix1(num(v.body)) + ' / 100' });
    rows.push({ k: '醒着时长', v: (minAgo(st.wokeAt, now) ?? 0) + ' 分钟' });
    const ru = j(path.join(STATE, 'usage-today.json'), {});
    const isToday = ru && ru.day === day(now);
    const spYuan = isToday ? num(ru.spendYuan) : num(e.spendYuan);
    const callsN = isToday ? num(ru.calls) : num(e.turns);
    rows.push({ k: '今日花费', v: '¥' + fix1(spYuan) + '（预算 ¥' + fix1(num(e.budgetYuan, 15)) + '）' });
    rows.push({ k: '模型调用', v: callsN + ' 次' + (isToday ? `（入 ${(num(ru.pt)/1e6).toFixed(2)}M / 出 ${(num(ru.ct)/1e6).toFixed(2)}M）` : '') });
    if (w && w.leftDay != null) rows.push({ k: '今日结余', v: '¥' + fix1(w.leftDay) });
    const l = ledgerToday(now);
    const ledgerKeys = Object.keys(l.counts || {});
    for (const k of ledgerKeys.sort((a, b) => (l.counts[b] || 0) - (l.counts[a] || 0)).slice(0, 6)) {
      const mins = num(l.minutes[k]);
      const cnt = num(l.counts[k]);
      rows.push({ k: '今日动作 · ' + cnKind(k), v: mins > 0 ? `${fix1(mins)} 分钟（${cnt} 次）` : `${cnt} 次` });
    }
  } else if (id === 'doing') {
    const d = st.doing || {};
    const nextMin = st.nextAt ? Math.max(0, Math.round((num(st.nextAt) - now) / 60000)) : null;
    rows.push({ k: '当前事务', v: d.kind ? (BEAT_LABEL[d.kind] || cnKind(d.kind)) : (st.awake ? '空闲' : ((minAgo(st.lastMsgAt, now) ?? 9e9) <= 6 ? '刚对话' : '休眠')) });
    rows.push({ k: '当前主题', v: String(d.topic || '—').slice(0, 44) });
    rows.push({ k: '下次触发', v: nextMin == null ? '—' : `${nextMin} 分钟后` });
    rows.push({ k: '排程依据', v: String(st.nextWhy || '—').slice(0, 44) });
    const owedOpen = all("SELECT id, text, status, attempts, created_at FROM owed WHERE status='open' ORDER BY created_at DESC LIMIT 6");
    for (const r of owedOpen) items.push({ t: num(r.created_at), text: `[挂心 #${r.id}] ${String(r.text || '').slice(0, 56)}` });
    const jobs = j(path.join(STATE, 'jobs.json'), { running: [], done: [] });
    for (const x of (Array.isArray(jobs.running) ? jobs.running : [])) {
      items.push({ t: num(x.startedAt), text: `🔥 后台处理中：${x.kind || ''} · ${String(x.title || '').slice(0, 46)}` });
    }
    for (const x of (Array.isArray(jobs.done) ? jobs.done.slice(-5).reverse() : [])) {
      items.push({ t: num(x.at), text: `${x.ok ? '✓' : '✕'} ${x.kind || ''} · ${String(x.title || x.note || '').slice(0, 46)}` });
    }
  } else if (id === 'growth') {
    const ls = (() => { try { return learnStats({ days: 7, now }); } catch { return { total: 0, used: 0, unused: 0, useRate: 0, selfMade: 0 }; } })();
    const sg = j(path.join(STATE, 'selfgoals.json'), { shorts: [], longs: [] });
    const arc = j(path.join(STATE, 'life-arc.json'), { active: [] });
    const made = (() => { try { return fs.readFileSync(path.join(ROOT, 'notes', 'made.jsonl'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } })();
    const shorts = (sg.shorts || []).filter((g) => !g.doneAt);
    const longs = (sg.longs || []).filter((g) => !g.doneAt);
    const regardSum = all('SELECT COUNT(*) AS n, SUM(delta) AS s FROM self_regard')[0] || {};
    rows.push({ k: '脑区架构', v: '7 脑区进程内零延迟直调' });
    rows.push({ k: '7天真实学习', v: `${ls.total} 条（用出 ${ls.used} · ${ls.useRate}%）` });
    rows.push({ k: '自信基准记账', v: `${num(regardSum.n)} 笔（净值 ${Number(num(regardSum.s)).toFixed(2)}）` });
    rows.push({ k: '近期目标 / 作品', v: `${shorts.length + longs.length} 个目标 · 共 ${made.length} 篇` });
    for (const a of (arc.active || []).slice(0, 3)) items.push({ t: num(a.updatedAt), text: `[跨天主线] ${String(a.title || '').slice(0, 56)}` });
    for (const g of shorts.slice(-3)) items.push({ t: num(g.createdAt), text: `[近期目标] ${String(g.text || '').slice(0, 60)}` });
    for (const g of longs.slice(-2)) items.push({ t: num(g.createdAt), text: `[长期目标] ${String(g.text || '').slice(0, 60)}` });
    const ops = (() => { try { return recentOpinions({ limit: 3, now }); } catch { return []; } })();
    for (const op of ops.reverse()) items.push({ t: num(op.at), text: `[独立观点] ${String(op.take || '').slice(0, 64)}` });
    for (const l of made.slice(-4).reverse()) { try { const o = JSON.parse(l); items.push({ t: num(o.at), text: `[写成作品] 《${String(o.title || '').slice(0, 48)}》` }); } catch {} }
  } else if (id === 'works') {
    const made = (() => { try { return fs.readFileSync(path.join(ROOT, 'notes', 'made.jsonl'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } })();
    for (const l of made.slice(-12).reverse()) { try { const o = JSON.parse(l); items.push({ t: num(o.at), text: String(o.title || '').slice(0, 60) }); } catch {} }
    rows.push({ k: '总共', v: made.length + ' 篇（每日上限 3 篇防灌水）' });
  } else if (id === 'money') {
    const w = j(path.join(STATE, 'wallet.json'), {});
    const e = st.energy || {};
    rows.push({ k: '今天花', v: '¥' + fix1(num(e.spendYuan)) });
    rows.push({ k: '调用次数', v: num(e.turns) + ' 次' });
    rows.push({ k: '今天额度', v: '¥' + fix1(num(e.budgetYuan, 15)) });
    if (w && typeof w === 'object') {
      if (w.leftDay != null) rows.push({ k: '今天还剩', v: '¥' + fix1(w.leftDay) });
      if (w.spent != null) rows.push({ k: '账上已花', v: '¥' + fix1(w.spent) });
      if (Array.isArray(w.tasks)) rows.push({ k: '挂着的事', v: w.tasks.length + ' 件' });
      const hours = w.hours && typeof w.hours === 'object' ? Object.values(w.hours)[0] : null;
      if (hours != null) rows.push({ k: '这个钟头', v: '¥' + fix1(hours) });
      if (Array.isArray(w.log)) rows.push({ k: '记了几笔', v: w.log.length + ' 笔' });
    }
  } else if (id === 'skills') {
    let mineList = [];
    try {
      mineList = fs.readdirSync(path.join(ROOT, 'src', 'mine'))
        .filter((f) => f.endsWith('.mjs') && !f.startsWith('_'))
        .map((f) => {
          const full = path.join(ROOT, 'src', 'mine', f);
          const stat = fs.statSync(full);
          const raw = fs.readFileSync(full, 'utf8');
          const m = raw.match(/description:\s*['"`]([^'"`]{2,80})['"`]/);
          return { name: f.slice(0, -4), desc: m ? m[1] : '自造工具', at: stat.mtimeMs };
        });
    } catch {}
    rows.push({ k: '核心能力', v: '55+ 项（读写 / 检索 / 影音 / 视觉 / 联动）' });
    rows.push({ k: '自建工具', v: `${mineList.length} 项（独立沙箱）` });
    rows.push({ k: '安全约束', v: '3 项底层约束（预算 / 系统文件 / 凭据隔离）' });
    for (const m of mineList) items.push({ t: m.at, text: `[自造] ${m.name}：${m.desc}` });
  }
  let bondData = null;
  if (id === 'bond') {
    bondData = readBondSummary();
  } else if (id === 'potential') {
    const pot = readPotentialSummary();
    rows.push({ k: '今日过闸放电', v: `${pot.dayFires} 次（累计 ${pot.totalFires} 次）` });
    for (const n of pot.neurons) {
      rows.push({ k: `${n.name} (${n.id})`, v: `电位 ${n.p} / 阈值 ${n.adapt}（${n.pct}% · 累计 ${n.fires} 次）` });
      if (n.lastFireAt) items.push({ t: n.lastFireAt, text: `[神经元过闸] ${n.name}（累计 ${n.fires} 次）` });
    }
    items.sort((a, b) => b.t - a.t);
  } else if (id === 'values') {
    const val = readValuesSummary();
    rows.push({ k: '决策模型', v: '安全底线 × 四维权衡' });
    rows.push({ k: '核心底线', v: `${val.principlesCount} 条` });
    rows.push({ k: '外部沉淀与感悟', v: `${val.externalCount} 条` });
    for (const [i, p] of val.principles.entries()) rows.push({ k: `底线 #${i + 1}`, v: String(p) });
    for (const ex of val.external) {
      items.push({ t: num(ex.at), text: `[${ex.who || ex.source || '感悟'}] ${String(ex.text || '').slice(0, 80)}` });
    }
  } else if (id === 'sense') {
    const sns = readSenseSummary();
    const h = j(path.join(STATE, 'health.json'), {});
    rows.push({ k: '守护进程状态', v: h.note ? `${h.note}（${h.verdict || 'ok'}）` : '运行正常' });
    rows.push({ k: '当前前台进程', v: sns.proc ? `${sns.label} · ${sns.proc}` : sns.label });
    if (sns.title) rows.push({ k: '活跃窗口', v: sns.title });
    if (sns.prevProc) rows.push({ k: '上一活跃进程', v: `${sns.prevProc}（约 ${sns.prevDurMin} 分钟）` });
    if (sns.bootHhmm) rows.push({ k: '系统运行时长', v: `${sns.bootHhmm}（已连续 ${Math.round(sns.uptimeMin / 60)} 小时）` });
    for (const g of sns.gaps) items.push({ t: sns.updatedAt, text: `能力待补 · ${g}` });
    for (const a of sns.anomalies) items.push({ t: sns.updatedAt, text: `[感知变数] ${typeof a === 'string' ? a : (a.text || a.note || JSON.stringify(a))}` });
    for (const dsk of sns.recentDesktop.slice(0, 5)) items.push({ t: sns.updatedAt, text: `[桌面近变动] ${typeof dsk === 'string' ? dsk : (dsk.name || JSON.stringify(dsk))}` });
  } else if (id === 'friends') {
    const f = j(path.join(STATE, 'friends.json'), {});
    const src = Array.isArray(f) ? f : (Array.isArray(f?.list) ? f.list : Object.values(f || {}));
    for (const v of src.slice(0, 12)) rows.push({ k: typeof v === 'string' ? v : String(v.name || v.nick || '?'), v: typeof v === 'object' ? `${v.platform || ''} · ${v.note || '熟人'}` : '熟人' });
  }
  return { id, rows, items, bondData, now };
}

// ── 手机：各个平台 + 未读 + 朋友 ─────────────────────────────
const PLAT = [
  { id: 'qq', name: 'QQ', glyph: '企鹅', color: '#4fc3f7', account: '大肥鱼 · 1825235095' },
  { id: 'douyin', name: '抖音', glyph: '音', color: '#ff7aa2', account: '天上掉下来只鱼妹妹' },
  { id: 'bili', name: '哔哩哔哩', glyph: 'B', color: '#62d9ff', account: '天上掉下来只鱼妹妹' },
  { id: 'tieba', name: '贴吧', glyph: '贴', color: '#ffd479', account: '贴吧' },
];
function platOf(m) {
  const mp = (m.meta && m.meta.platform) || '';
  if (mp) return mp === 'bilibili' ? 'bili' : mp;
  const f = String(m.from || '');
  if (/^B站|bili/i.test(f)) return 'bili';
  if (/^抖音|douyin/i.test(f)) return 'douyin';
  if (/贴吧|tieba/i.test(f)) return 'tieba';
  return 'qq';
}
function phone() {
  const now = Date.now();
  const box = j(path.join(STATE, 'mailbox.json'), {});
  const items = (Array.isArray(box) ? box : box.items || []).slice(-200);
  const map = items.map((m) => {
    let from = String(m.from || '').replace(/^(B站|抖音|贴吧)[·\s]*/, '').trim().slice(0, 40);
    if (/^\d{6,}$/.test(from)) from = '私信 ' + from.slice(-5);
    return {
      id: m.id, kind: m.kind || 'other', platform: platOf(m),
      from, text: String(m.text || '').slice(0, 160),
      at: msAt(m.at), seen: !!m.seen, read: !!m.readAt, repliedAt: num(m.repliedAt) || 0,
    };
  });

  // QQ 那一家：她自己跟他的对话（从上下文里取，最后一条「他」的话没回就算一条未读）
  const ctx = j(path.join(STATE, 'context.json'), {});
  const turns = (ctx.turns || []).slice(-30);
  let qqTailHim = false;
  for (const t of turns) {
    const him = t.role === 'him';
    map.push({
      id: 'qq-' + num(t.at), kind: 'dm', platform: 'qq',
      from: him ? '他' : '她', text: String(t.text || '').slice(0, 160),
      at: num(t.at), seen: true, tail: false,
    });
    qqTailHim = him;
  }
  if (qqTailHim && map.length) {
    for (let i = map.length - 1; i >= 0; i--) {
      if (map[i].platform === 'qq') { map[i].seen = false; map[i].tail = true; break; }
    }
  }
  map.sort((a, b) => b.at - a.at);

  const apps = PLAT.map((p) => {
    const mine = map.filter((m) => m.platform === p.id);
    const unread = mine.filter((m) => !m.seen).length;
    const last = mine[0];
    return { ...p, unread, total: mine.length, line: last ? last.text.slice(0, 40) : '还没有消息', lastAt: last ? last.at : 0 };
  });

  const friendsRaw = j(path.join(STATE, 'friends.json'), {});
  const friendsSrc = Array.isArray(friendsRaw) ? friendsRaw
    : Array.isArray(friendsRaw.list) ? friendsRaw.list
      : Object.values(friendsRaw || {});
  const friends = friendsSrc
    .map((v) => (typeof v === 'string' ? { name: v } : v)).filter(Boolean)
    .map((v) => ({ name: String(v.name || v.nick || v.id || '?').slice(0, 20), platform: v.platform || v.channel || '', note: String(v.note || v.why || '').slice(0, 30), talks: num(v.talks) }));

  const stats = { qq: 0, douyin: 0, bili: 0, tieba: 0 };
  for (const m of map) stats[m.platform] = (stats[m.platform] || 0) + 1;
  return { apps, messages: map.slice(0, 120), friends, now, stats };
}

// ── 一条消息的前因后果：谁发的、她回过没、后来怎么处理 ────────────
const LOG_LABEL = {
  chat: '在想怎么回', usage: '跑了模型', say: '开口说了', serve: '让位 / 补发',
  understand: '听明白了', pfc: '前额叶在判断', inbox: '收到一条', video: '看了视频',
  videoin: '看了发来的视频', lookout: '去别处看了一眼', beat: '过了一拍',
  feel: '情绪动了一下', draft: '补发草稿', memsweep: '整理记忆', relay: '中转了一句',
};
function stripMarks(s) {
  return String(s || '').split('\n')
    .filter((l) => l && !/^\s*[\[（(]/.test(l))
    .join(' ').trim();
}
function logNear(from, to) {
  const out = [];
  for (let d = -1; d <= 1; d += 1) {
    const day = dayKey(from + d * 86400000);
    let txt = '';
    try { txt = fs.readFileSync(path.join(ROOT, 'logs', 'run-' + day + '.jsonl'), 'utf8'); } catch { continue; }
    for (const line of txt.trim().split('\n')) {
      if (!line) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const at = num(o.at);
      if (at < from || at > to) continue;
      out.push({ at, mode: String(o.mode || ''), kind: String(o.kind || '') });
    }
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}
const SEEN_MODES = new Set(['chat', 'say', 'serve', 'understand', 'pfc', 'draft', 'video', 'videoin', 'feel', 'inbox', 'relay']);
/**
 * 她在**这个平台**上到底回了什么。
 * 2026-12-07 主人报的：抖音那条消息的"回复"里塞着她和主人在 QQ 里聊的那些话，
 * 一问一答的气泡变成了大杂院。所以非 QQ 平台只认平台自己的回帖记录，
 * 不许再拿 context.json 里的聊天回合硬凑。
 *
 * 2026-12-07 又报：「回了的看不见，没回的却挂个回过了」——
 *   · B站的 parent/root 都指向**对方那条**，她自己的回复 rpid 是 B站另发的号，notes\replied.jsonl 里那个 rpid
 *     和 mailbox 的 meta.rpid 永远对不上（实测 47/47 对不上）。所以 B站按「楼层脉络」认：
 *     去 https://api.bilibili.com/x/v2/reply/reply?oid=…&root=<对方那条> 里找作者是她自己的回复，
 *     楼层里没有（比如 20 条没翻到她）就退回 notes\replied.jsonl 里「同一 oid + 正文里出现对方名字」的台账。
 *   · 认不出来就照实说没认出来，不许拿同一段时间里别的帖子上的回复来凑。
 */
const SELF_NAMES = ['天上掉下来只鱼妹妹', '大肥鱼'];
const BILI_MEM = new Map(); // rpid → { at, replies:[{at,text}], miss }
let BILI_ME = { mid: '', cookie: '', at: 0 };
function biliMe() {
  if (BILI_ME.cookie && Date.now() - BILI_ME.at < 600_000) return BILI_ME;
  try {
    const raw = JSON.parse(fs.readFileSync(((process.env.DSH_HOME || '.') + '/fish-soul/bili-auth.json'), 'utf8'));
    const ck = (raw.cookies && typeof raw.cookies === 'object') ? raw.cookies : raw;
    const cookie = Object.entries(ck).filter(([, v]) => typeof v === 'string').map(([k, v]) => k + '=' + v).join('; ');
    BILI_ME = { mid: String(raw.mid || raw.uid || ck.DedeUserID || ''), cookie, at: Date.now() };
  } catch {}
  return BILI_ME;
}
function biliFloorReplies(oid, root, mid) {
  return fetch(`https://api.bilibili.com/x/v2/reply/reply?oid=${encodeURIComponent(oid)}&root=${encodeURIComponent(root)}&ps=20&pn=1&type=1`, {
    headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.bilibili.com/', cookie: biliMe().cookie },
    signal: AbortSignal.timeout(6000),
  })
    .then((r) => r.json())
    .then((d) => {
      const reps = Array.isArray(d?.data?.replies) ? d.data.replies : [];
      const byRpid = new Map(reps.map((x) => [String(x?.rpid ?? ''), x]));
      return reps
        .filter((x) => String(x?.member?.mid ?? '') === mid || SELF_NAMES.includes(String(x?.member?.uname ?? '')))
        .map((x) => {
          // 她的话里写着「回复 @某人 :…」，那个 @ 的人才是她真正在回的那条
          const msg = String(x?.content?.message ?? '');
          const m = msg.match(/^回复\s*@([^\s:：]+)\s*[:：]/);
          const parent = byRpid.get(String(x?.parent ?? ''));
          return {
            at: num(x?.ctime) * 1000,
            text: msg,
            replyTo: m ? m[1].trim() : String(parent?.member?.uname ?? '').trim(),
            parent: String(x?.parent ?? ''),
          };
        })
        .filter((x) => x.at && x.text);
    })
    .catch(() => []);
}
/** 只读 B站那一边。缓存两分钟，别每次点开都打一次接口。 */
async function biliRepliesFor(item, who) {
  const meta = item?.meta || {};
  const root = String(meta.rpid || '').trim();
  const oid = String(meta.oid || '').trim();
  const wantTheirWord = String(item?.text || '').slice(0, 120);
  const mineWord = (t) => String(t || '').replace(/^回复\s*@[^\s:：]+\s*[:：]\s*/, '').trim().slice(0, 12);
  if (root && oid) {
    const hit = BILI_MEM.get(root);
    if (hit && Date.now() - hit.miss < 120_000) return hit.replies;
    const mid = biliMe().mid;
    if (mid) {
      const reps = await biliFloorReplies(oid, root, mid);
      BILI_MEM.set(root, { at: Date.now(), miss: Date.now(), replies: reps });
      if (reps.length) return reps;
    }
    BILI_MEM.set(root, { at: Date.now(), miss: Date.now(), replies: [] });
  }
  // 台账兜底：notes\replied.jsonl 的 rpid 对不上 mailbox，只能按「同一 oid + 对方名字 / 对方原话」认
  let lines = [];
  try { lines = fs.readFileSync(path.join(ROOT, 'notes', 'replied.jsonl'), 'utf8').trim().split('\n'); } catch {}
  const out = [];
  for (const line of lines) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (String(o.where || '') !== 'bili') continue;
    if (oid && String(o.oid || '') !== '' && String(o.oid) !== oid) continue;
    const word = String(o.theirWord || '');
    const theirCore = mineWord(word);
    const byName = who && (word.includes('@' + who) || String(o.to || '').trim() === who);
    const byWord = theirCore.length >= 6 && mineWord(wantTheirWord).length >= 6
      && (theirCore.includes(mineWord(wantTheirWord).slice(0, 8)) || mineWord(wantTheirWord).includes(theirCore.slice(0, 8)));
    if (!byName && !byWord) continue;
    out.push({ at: num(o.at), text: String(o.mine || ''), replyTo: String(o.to || '').trim(), parent: '' });
  }
  return out.filter((x) => x.at && x.text);
}
async function sentOnPlatform(platform, { name = '', at = 0, item = null } = {}) {
  const out = [];
  const nick = String(name || '').trim();
  const since = at - 5 * 60_000;
  const until = Math.max(Date.now(), at + 2 * 3600_000);
  const take = (t, text) => {
    if (!t || t < since || t > until) return;
    const s = stripMarks(text).slice(0, 300);
    if (s) out.push({ at: t, text: s });
  };
  if (platform === 'douyin') {
    // 抖音私信只认对这个人的那条通道记录；回复必须晚于对方那条，不然是之前的话
    let rep = {};
    try { rep = JSON.parse(fs.readFileSync(path.join(STATE, 'repeat.json'), 'utf8')).out || {}; } catch {}
    for (const [k, v] of Object.entries(rep)) {
      if (!k.startsWith('douyin-dm|')) continue;
      const who = k.slice('douyin-dm|'.length).split('|')[0].trim();
      if (nick && who !== nick) continue;
      for (const r of (v.recent || [])) if (num(r.at) > at) take(num(r.at), r.text);
      if (num(v.at) > at) take(num(v.at), v.text);
    }
  } else if (platform === 'bili') {
    const reps = await biliRepliesFor(item, nick);
    const uni = (s) => String(s || '').replace(/\s+/g, '');
    const takeB = (t, text) => {
      if (!t || t < since || t > until) return;
      const s = stripMarks(text).slice(0, 300);
      if (s) out.push({ at: t, text: s, replyTo: '' });
    };
    const theirWord = stripMarks(String(item?.text || ''));
    // B站那个「回复我的」里每条都带着对方原话（@我 的那种前面还有一层「回复 @我 :」），取里面的核心
    const coreOf = (t) => {
      const w = uni(String(t || '').replace(/^回复\s*@[^\s:：]+\s*[:：]\s*/, ''));
      const i = theirWord ? w.indexOf(theirWord) : -1;
      if (i >= 0) return w.slice(Math.max(0, i - 60), i + theirWord.length + 60);
      return w.length >= 4 ? w : '';
    };
    const wantCore = coreOf(theirWord) || uni(theirWord);
    const picked = [];
    for (const r of reps) {
      if (!(num(r.at) >= at - 5 * 60_000)) continue;
      const replyTo = String(r.replyTo || '').trim();
      if (nick && replyTo && replyTo !== nick) {
        // 她回的是别人：先看正文里有没有对方那句原话，对不上就不算
        if (wantCore && uni(r.text).includes(wantCore.slice(0, 10))) picked.push(r);
        continue;
      }
      picked.push(r);
    }
    // 脉络里她的回复互相「回复 @她自己」（楼上那句是她的、她接在下面），连起来才是一整段
    for (let k = 0; k < picked.length; k++) {
      if (k === 0 || String(picked[k].replyTo || '') === SELF_NAMES[0] || String(picked[k].replyTo || '') === SELF_NAMES[1] || String(picked[k].replyTo || '') === '') {
        takeB(num(picked[k].at), picked[k].text);
      }
    }
  }
  out.sort((a, b) => a.at - b.at);
  const seen = new Set();
  return out.filter((r) => (seen.has(r.at + '|' + r.text) ? false : (seen.add(r.at + '|' + r.text), true)));
}
async function messageDetail(id) {
  const sid = String(id || '');
  const box = j(path.join(STATE, 'mailbox.json'), {});
  const items = Array.isArray(box) ? box : box.items || [];
  const item = items.find((m) => String(m.id) === sid);
  let at = 0, from = '', text = '', platform = 'qq', seen = false, kind = '', looksAt = 0, repliedAt = 0;
  if (item) {
    at = msAt(item.at); from = String(item.from || ''); text = String(item.text || '');
    platform = platOf(item); seen = !!item.seen; kind = String(item.kind || '');
    looksAt = num(item.readAt); repliedAt = num(item.repliedAt);
  } else if (sid.startsWith('qq-')) {
    at = num(sid.slice(3)); platform = 'qq';
  }
  const who = String(item?.meta?.name || from).replace(/^(B站|抖音|贴吧)[·\s]*/, '').trim();
  const ctx = j(path.join(STATE, 'context.json'), {});
  const turns = (ctx.turns || []).map((t) => ({ at: num(t.at), role: String(t.role || ''), text: String(t.text || '') }));
  if (!text) {
    const t0 = turns.find((t) => t.at === at);
    if (t0) { from = t0.role === 'him' ? '他' : '她'; text = t0.text; }
  }
  // QQ 本来就是一问一答，取聊天回合；别的平台只取那个平台自己的回帖。
  const replies = platform === 'qq'
    ? turns
      .filter((t) => t.role === 'me' && t.at >= at && t.at <= Math.max(Date.now(), at + 2 * 3600_000))
      .map((t) => ({ at: t.at, text: stripMarks(t.text).slice(0, 300) }))
      .filter((r) => r.text)
      .slice(0, 3)
    : (await sentOnPlatform(platform, { name: who, at, item })).slice(-3);
  let draft = null;
  const dr = j(path.join(STATE, 'draft.json'), {});
  if (dr && !dr.done && num(dr.at) >= at - 60_000 && num(dr.at) <= at + 3600_000) {
    draft = { at: num(dr.at), texts: (dr.texts || []).map((s) => stripMarks(s).slice(0, 200)).filter(Boolean) };
  }
  const now = Date.now();
  const ago = (t) => (t ? Math.max(0, Math.round((now - t) / 60000)) : null);
  const replyAt = repliedAt || (replies.length ? replies[replies.length - 1].at : 0);
  let status = 'read';
  if (item && String(item.from || '') === '她') status = 'self';
  else if (String(from) === '她') status = 'self';
  // 2026-12-07：replyAt 在很久以前（超过「对方这条」之后 5 分钟），就不是对这条的回，别摆出来
  else if (replyAt && replyAt >= at - 5 * 60_000 && replyAt <= Math.max(at + 2 * 3600_000, now)) status = 'replied';
  else if (draft) status = 'drafted';
  else if (!seen && looksAt) status = 'looked';
  else if (!seen) status = 'unread';
  return {
    ok: true, id: sid, platform, from, who, text: String(text).slice(0, 800), at,
    seen, kind, status,
    replies: status === 'replied' ? replies.map((r) => ({ ...r, agoMin: ago(r.at) })) : [],
    draft, looksAt, repliedAt, replyAt,
    repliedAgoMin: status === 'replied' ? ago(replyAt) : null,
  };
}

// ── 抖音：她自己发过 / 试过的东西 ──────────────────────────
const CARDS = ((process.env.DSH_HOME || '.') + '/fish-soul/douyin-cards');
function douyin() {
  const now = Date.now();
  const stats = { confirmed: 0, failed: 0, not_published: 0 };
  for (const r of all('SELECT status, COUNT(*) AS n FROM douyin_post_job GROUP BY status')) stats[r.status] = num(r.n);
  const jobs = all('SELECT id, text, status, card_path, error, created_at, kind FROM douyin_post_job ORDER BY id DESC LIMIT 120')
    .map((r) => ({
      id: r.id, status: r.status, kind: r.kind || 'note',
      text: String(r.text || '').slice(0, 220),
      card: r.card_path ? String(r.card_path).split(/[\\/]/).pop() : '',
      error: cnError(r.error),
      at: num(r.created_at),
    }));
  let cards = [];
  try { cards = fs.readdirSync(CARDS).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).map((f) => ({ name: f, at: fs.statSync(path.join(CARDS, f)).mtimeMs })).sort((a, b) => b.at - a.at); } catch {}
  const social = j(path.join(STATE, 'state.json'), {}).social || {};
  return { stats, jobs, cards: cards.slice(0, 40), social: { today: num(social.today), lastAt: num(social.lastAt) }, now };
}

// ── 静态服务 ────────────────────────────────────────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };

function sendStatic(res, file) {
  try {
    const buf = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
}


// ── 星云全图：从独立星云进程（7891）拿整张图，排好位置缓存十分钟 ────────────────
const LEVEL_COLOR = {
  fact: '#7fd9ff', event: '#ffbe78', episode: '#a99bff', feeling: '#ff8fb1',
  thought: '#8fe3c2', reflection: '#c7b6ff', stance: '#ffd479', lesson: '#9fe08a',
  knowledge: '#9fb6e8', diary: '#ffd0e0', skill: '#8fe0c0', core: '#ffe08a',
  weekly: '#ffc9a3', note: '#bfe4ff', source: '#c9c9c9',
};
function loadLocalNebulaFromSoul() {
  const rows = all(`
    SELECT id, kind, content, keywords, importance, channel, channel_id, created_at
    FROM memory
    WHERE status = 'active' AND length(trim(coalesce(content, ''))) > 1
    ORDER BY importance DESC, id DESC
    LIMIT 8000
  `);
  if (!rows || !rows.length) throw new Error('本地 soul.db 暂无活跃记忆');
  const byWs = {};
  const kwMap = new Map();
  const nodes = rows.map((r, idx) => {
    const ch = String(r.channel || '').trim();
    const ws = ch === 'qq' ? '私聊与日常' : ch === 'douyin' ? '抖音' : ch === 'bili' ? 'B站' : (String(r.channel_id || '').startsWith('self:') ? '内心自省' : (ch || '鱼魂记忆库'));
    byWs[ws] = (byWs[ws] || 0) + 1;
    const kwRaw = String(r.keywords || '').trim();
    const toks = kwRaw ? kwRaw.split(/[\s,，、;；|/]+/).filter((w) => w.length >= 2 && w.length <= 14) : [];
    for (const tk of toks.slice(0, 6)) {
      let arr = kwMap.get(tk);
      if (!arr) { arr = []; kwMap.set(tk, arr); }
      if (arr.length < 40) arr.push(idx);
    }
    return {
      id: r.id,
      label: String(r.content || '').replace(/\s+/g, ' ').trim(),
      level: String(r.kind || 'fact'),
      importance: Number(r.importance) || 1,
      createdAt: Number(r.created_at) || 0,
      ws,
      cluster: ws,
      project: String(r.channel_id || '—').slice(0, 24),
      provider: 'soul.db',
      degree: 0,
    };
  });
  const edges = [];
  const edgeSeen = new Set();
  for (const [, arr] of kwMap) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length - 1 && edges.length < 12000; i += 1) {
      const a = arr[i], b = arr[i + 1];
      if (a === b) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (edgeSeen.has(key)) continue;
      edgeSeen.add(key);
      edges.push({ s: a, d: b, w: 0.45, t: 'keyword' });
      nodes[a].degree += 1;
      nodes[b].degree += 1;
    }
  }
  return { builtAt: Date.now(), nodes, edges, stats: { byWorkspace: byWs, avgDegree: nodes.length ? +(edges.length * 2 / nodes.length).toFixed(2) : 0 } };
}

let NEB = null;
async function nebulaGraph() {
  if (NEB && Date.now() - NEB.at < 10 * 60_000) return NEB.data;
  let g = null;
  try {
    const r = await fetch('http://127.0.0.1:7891/api/memory-nebula/graph?limit=20000', {
      headers: { 'user-agent': 'fish-panel' },
      signal: AbortSignal.timeout(2000),
    });
    if (r.ok) {
      const jg = await r.json();
      if (jg && Array.isArray(jg.nodes) && jg.nodes.length > 0) g = jg;
    }
  } catch {}
  if (!g) g = loadLocalNebulaFromSoul();
  const raw = g.nodes || [];

  // 按「工作区 + 层级」分团：鱼魂记忆库一个团太大，按 fact/event/knowledge… 拆开才看得出结构
  const groups = new Map();
  raw.forEach((n, i) => {
    const key = (n.cluster || n.ws || '别的') + '|' + (n.level || '其他');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const order = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const total = Math.max(1, raw.length);

  let seed = 20261203;
  const rnd = () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2);

  const pos = new Array(raw.length);
  const centers = [];
  const GA = Math.PI * (3 - Math.sqrt(5));
  order.forEach(([key, list], gi) => {
    const share = list.length / total;
    let cx = 0, cy = 0, cz = 0;
    if (gi > 0) {
      const t = order.length > 2 ? (gi - 1) / (order.length - 2) : 0.5;
      const rad = 0.60 + t * 0.38;
      const yy = 1 - t * 1.5;
      const rho = Math.sqrt(Math.max(0, 1 - yy * yy));
      cx = Math.cos(gi * GA) * rho * rad;
      cz = Math.sin(gi * GA) * rho * rad;
      cy = yy * rad * 0.85;
    }
    const sigma = 0.045 + Math.sqrt(share) * 0.25;
    centers.push({ key, x: cx, y: cy, z: cz, n: list.length, sigma });
    if (gi === 0) {
      // 最大的一团铺成三条旋臂的盘，看着像星系；剩下的撒在外层球壳上当晚辈星团
      for (const i of list) {
        const u = rnd();
        const rad = Math.min(0.50, 0.03 + 0.46 * (-Math.log(1 - u * 0.94)) / 2.9);
        const arm = Math.floor(rnd() * 3);
        const ang = arm * (Math.PI * 2 / 3) + rad * 6.2 + gauss() * 0.26;
        pos[i] = { x: Math.cos(ang) * rad, y: gauss() * 0.030 * (1.25 - rad), z: Math.sin(ang) * rad };
      }
    } else {
      // 大一点的团再按 project 拆成几个子团，免得糊成一坨
      const subs = new Map();
      for (const i of list) {
        const k2 = String(raw[i].project || '—');
        if (!subs.has(k2)) subs.set(k2, []);
        subs.get(k2).push(i);
      }
      const subArr = [...subs.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 6);
      const subOff = subArr.map((s, k) => {
        const ang = k * 2.39996 + gi * 1.7;
        const rr = k === 0 ? 0 : Math.min(0.13, 0.05 + Math.sqrt(s[1].length / Math.max(1, list.length)) * 0.10);
        return {
          x: cx + Math.cos(ang) * rr,
          y: cy + (rnd() - 0.5) * rr * 0.7,
          z: cz + Math.sin(ang) * rr,
          sigma: Math.max(0.010, sigma * 0.42 * Math.sqrt(s[1].length / Math.max(1, list.length))),
        };
      });
      const idxOf = new Map();
      subArr.forEach((s, k) => { for (const i of s[1]) idxOf.set(i, k); });
      for (const i of list) {
        const o = subOff[idxOf.get(i) || 0];
        pos[i] = { x: o.x + gauss() * o.sigma, y: o.y + gauss() * o.sigma * 0.8, z: o.z + gauss() * o.sigma };
      }
    }
  });

  // 归一化到 [-0.5, 0.5]，三个轴共用一个尺度，团与团的距离才不变形
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const pnt of pos) { const v = [pnt.x, pnt.y, pnt.z]; for (let j = 0; j < 3; j += 1) { if (v[j] < mn[j]) mn[j] = v[j]; if (v[j] > mx[j]) mx[j] = v[j]; } }
  const span = Math.max(1e-6, mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  const AX = ['x', 'y', 'z'];
  const normAxis = (pnt, j) => (pnt[AX[j]] - (mn[j] + mx[j]) / 2) / span;

  const nodes = raw.map((n, i) => {
    const pnt = pos[i] || { x: 0, y: 0, z: 0 };
    return {
      id: n.id,
      x: +normAxis(pnt, 0).toFixed(4),
      y: +(-normAxis(pnt, 1)).toFixed(4),
      z: +normAxis(pnt, 2).toFixed(4),
      r: +(0.55 + Math.min(1.5, (Number(n.importance) || 1) * 0.22)).toFixed(2),
      c: LEVEL_COLOR[n.level] || '#8fa6c8',
      s: String(n.label || '').slice(0, 140),
      t: Number(n.createdAt) || 0,
      k: String(n.level || ''),
      imp: Number(n.importance) || 1,
      ws: String(n.ws || ''),
      prov: String(n.provider || n.adapter || 'sqlite'),
      dg: Number(n.degree) || 0,
    };
  });

  const edges = [];
  for (const e of g.edges || []) {
    const a = Number(e.s), b = Number(e.d);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) continue;
    if (!nodes[a] || !nodes[b]) continue;
    edges.push({ s: a, t: b, w: Number(e.w) || 0.3, k: e.t || 'semantic' });
  }

  const st = g.stats || {};
  const byLevel = {}, byProv = {};
  for (const n of nodes) {
    const lk = n.k || '其他';
    byLevel[lk] = (byLevel[lk] || 0) + 1;
    byProv[n.prov] = (byProv[n.prov] || 0) + 1;
  }
  const LEVEL_NAME = {
    fact: '事实', event: '事情', episode: '经历', feeling: '感受', thought: '念头', reflection: '复盘',
    stance: '立场', lesson: '学到的', knowledge: '知道的', diary: '日记', skill: '本事', core: '底子',
    weekly: '这一周', note: '笔记', source: '出处', conversation: '聊天',
  };
  const data = {
    at: Date.now(),
    builtAt: g.builtAt || 0,
    stats: { nodes: nodes.length, edges: edges.length, avg: st.avgDegree || 0, byWs: st.byWorkspace || {}, byLevel, byProv },
    levelNames: LEVEL_NAME,
    levelColors: LEVEL_COLOR,
    clusters: order.map(([key, l]) => ({ k: key, n: l.length })),
    nodes,
    edges,
  };
  NEB = { at: Date.now(), data };
  return data;
}

// 2026-12-06 安全加固（P1-5）：防 DNS Rebinding 与外部网页 localhost CSRF
function isLocalHostHeader(host) {
  const h = String(host || '').trim().toLowerCase();
  return !h || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h);
}
function isLocalOrigin(origin) {
  const o = String(origin || '').trim().toLowerCase();
  if (!o) return true;
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(o);
}
function isCrossSiteRequest(req) {
  const origin = String(req.headers['origin'] || '').trim();
  if (origin && !isLocalOrigin(origin)) return true;
  const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return true;
  return false;
}

const server = http.createServer(async (req, res) => {
  if (!isLocalHostHeader(req.headers['host'])) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: 'forbidden host' }));
  }
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method !== 'GET' && req.method !== 'HEAD' && isCrossSiteRequest(req)) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: 'cross-site request blocked' }));
  }
  try {
    if (u.pathname === '/api/ping') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, service: 'cyber-life-panel', pid: process.pid, port: PORT }));
    }
    if (u.pathname === '/api/snapshot') {
      const body = JSON.stringify(snapshot());
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(body);
    }
    if (u.pathname === '/api/detail') {
      const body = JSON.stringify(detail(u.searchParams.get('id') || 'mood'));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(body);
    }
    if (u.pathname === '/api/phone') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(phone()));
    }
    if (u.pathname === '/api/message') {
      messageDetail(u.searchParams.get('id') || '')
        .then((d) => {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify(d));
        })
        .catch((e) => {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: String(e?.message ?? e).slice(0, 160) }));
        });
      return;
    }
    // ---- 他手动叫她起来（2026-12-08）：他说了算，走 sleepbook 那一套，这一觉照样归档 ----
    // 面板顶部「拍一拍」和她气泡上的「叫醒」都走这里；GET 也让认（他直接用浏览器开一下就是拍一下）
    if (u.pathname === '/api/wake' && (req.method === 'POST' || req.method === 'GET')) {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 8000) req.destroy(); });
      req.on('end', () => {
        let why = '';
        try { why = String((JSON.parse(body || '{}') || {}).why || '').slice(0, 80); } catch {}
        const S0 = (() => { try { return JSON.parse(fs.readFileSync(path.join(STATE, 'state.json'), 'utf8')) || {}; } catch { return {}; } })();
        try {
          const SB = __SB;
          const st0 = S0;
          const r = SB.wakeNow(st0, { why: '他手动叫我起来' + (why ? '：' + why : ''), at: Date.now(), force: true });
          res.writeHead(200, cors);
          return res.end(JSON.stringify({ ok: !!r.ok, wokeAt: r.wokeAt || 0, sleptMin: r.minutes || 0, error: r.ok ? '' : r.why || '没叫醒' }));
        } catch (e) {
          res.writeHead(500, cors);
          return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
        }
      });
      return;
    }
    // ---- 让她去睡（2026-12-08）：跟「他手动叫醒」对着的一手，理由写清楚，面板和日志上都看得见 ----
    // POST /api/sleep {why?, until?}   until 直接写 nextAt（'+8h' / '08:30' / 毫秒时间戳都认）
    if (u.pathname === '/api/sleep' && req.method === 'POST') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 8000) req.destroy(); });
      req.on('end', async () => {
        let why = '', until = '';
        try { const o = JSON.parse(body || '{}') || {}; why = String(o.why || '').slice(0, 80); until = String(o.until || '').slice(0, 20); } catch {}
        const S0 = (() => { try { return JSON.parse(fs.readFileSync(path.join(STATE, 'state.json'), 'utf8')) || {}; } catch { return {}; } })();
        const pick = (s) => {
          const t = String(s || '').trim();
          if (/^\+\d+m$/.test(t)) return Date.now() + Number(t.slice(1, -1)) * 60_000;
          if (/^\+\d+h$/.test(t)) return Date.now() + Number(t.slice(1, -1)) * 3600_000;
          const m = /^(\d{1,2}):(\d{2})$/.exec(t);
          if (m) { const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0); if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1); return d.getTime(); }
          const n = Number(t);
          return Number.isFinite(n) && n > 1e12 ? n : 0;
        };
        try {
          const SB = __SB;
          const st0 = S0;
          const r = SB.sleepNow(st0, { why: '他叫我先睡' + (why ? '：' + why : ''), at: Date.now(), force: true });
          if (r.ok && until) {
            const t = pick(until);
            if (t) { st0.nextAt = t; st0.nextWhy = '他定的：睡到 ' + new Date(t).toTimeString().slice(0, 5); st0.nextSource = 'his-request'; st0.nextSetAt = Date.now(); __SB._internal.save(st0); }
          }
          res.writeHead(200, cors);
          return res.end(JSON.stringify({ ok: !!r.ok, sleptAt: r.sleptAt || 0, error: r.ok ? '' : r.why || '没睡成' }));
        } catch (e) {
          res.writeHead(500, cors);
          return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
        }
      });
      return;
    }
    if (u.pathname === '/api/douyin') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(douyin()));
    }
    // ---- 把抖音浏览器窗口搬到前台（CDP 跨会话；2026-12-11）----
    if (u.pathname === '/api/browser/front' && (req.method === 'POST' || req.method === 'GET')) {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      const done = (obj) => { try { res.writeHead(200, cors); res.end(JSON.stringify(obj)); } catch {} };
      try {
        const child = spawn(process.execPath, [path.join(ROOT, 'src', 'browser-front.mjs')], { cwd: ROOT, windowsHide: true });
        let out = '';
        const cap = (c) => { out += String(c); if (out.length > 4000) out = out.slice(-4000); };
        child.stdout.on('data', cap);
        child.stderr.on('data', cap);
        const timer = setTimeout(() => { try { child.kill(); } catch {} }, 30_000);
        child.on('exit', () => {
          clearTimeout(timer);
          const line = out.trim().split('\n').filter(Boolean).pop() || '';
          try { done(JSON.parse(line)); } catch { done({ ok: false, why: '脚本没吐 JSON', detail: line.slice(-300) }); }
        });
        child.on('error', (e) => { clearTimeout(timer); done({ ok: false, why: '起不了脚本', detail: String(e.message || e) }); });
      } catch (e) {
        done({ ok: false, why: '接口出错', detail: String((e && e.message) || e) });
      }
      return;
    }
    // ---- 聊天框上传图片的安全回显路由（仅读 state/chat-images） ----
    if (u.pathname.startsWith('/chat-img/')) {
      const fn = path.basename(decodeURIComponent(u.pathname.slice('/chat-img/'.length)));
      const fp = path.join(STATE, 'chat-images', fn);
      if (!fn || !fs.existsSync(fp)) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(fn).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'public, max-age=86400' });
      return fs.createReadStream(fp).pipe(res);
    }
    // ---- 面板底下的输入框：支持发文字与发图片（base64 dataURL 落盘进 state/chat-images），走 localchat（7899） ----
    // POST /api/say {text?, imageDataUrl?, imageName?}
    if (u.pathname === '/api/say') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (req.method !== 'POST') { res.writeHead(405, cors); return res.end(JSON.stringify({ ok: false, error: 'method not allowed' })); }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 16 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        let payload = {};
        try { payload = JSON.parse(body || '{}') || {}; } catch { payload = {}; }
        const text = String(payload.text || '').trim();
        const dataUrl = String(payload.imageDataUrl || '').trim();
        let imagePath = '';
        let imageUrl = '';
        if (dataUrl) {
          const m = dataUrl.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
          if (!m) { res.writeHead(400, cors); return res.end(JSON.stringify({ ok: false, error: 'invalid image format' })); }
          const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 12 * 1024 * 1024) { res.writeHead(413, cors); return res.end(JSON.stringify({ ok: false, error: 'image too large' })); }
          const dir = path.join(STATE, 'chat-images');
          fs.mkdirSync(dir, { recursive: true });
          const fn = `panel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
          imagePath = path.join(dir, fn);
          fs.writeFileSync(imagePath, buf);
          imageUrl = '/chat-img/' + encodeURIComponent(fn);
        }
        if (!text && !imagePath) { res.writeHead(400, cors); return res.end(JSON.stringify({ ok: false, error: 'empty' })); }
        try {
          const r = await fetch('http://127.0.0.1:7899/api/say', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text, imagePath, imageUrl }),
          });
          const d = await r.json().catch(() => ({}));
          watchHerReplies(Date.now());
          res.writeHead(200, cors);
          return res.end(JSON.stringify({ ok: d.ok !== false, she: d, imageUrl }));
        } catch (e) {
          res.writeHead(502, cors);
          return res.end(JSON.stringify({ ok: false, error: String((e && e.message) || e) }));
        }
      });
      return;
    }
    // ---- 网页端实时聊天记录拉取（对接 localchat 7899 + state/localchat.json 兜底） ----
    if (u.pathname === '/api/chat') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      const after = num(u.searchParams.get('after'), 0);
      fetch('http://127.0.0.1:7899/api/poll?after=' + after)
        .then((r) => r.json())
        .then((d) => {
          const stNow = j(path.join(STATE, 'state.json'), {});
          const liveMood = liveMoodOf(stNow.mood || {}, Date.now());
          const status = (!d.status || d.status === '心情 50') ? `心情 ${fix1(liveMood.score)} · ${liveMood.label}` : d.status;
          res.writeHead(200, cors);
          res.end(JSON.stringify({ ok: true, lines: (d.lines || []).slice(-60), thinking: !!d.thinking, status }));
        })
        .catch(() => {
          const arr = j(LC_PATH, []);
          const rows = Array.isArray(arr) ? arr : (arr.rows || []);
          res.writeHead(200, cors);
          res.end(JSON.stringify({ ok: true, lines: rows.filter((x) => num(x.seq) > after).slice(-60), thinking: false, status: '本地记录' }));
        });
      return;
    }
    if (u.pathname.startsWith('/api/vault/') || u.pathname.startsWith('/api/diary/')) {
      const handled = await handleVaultRoute(req, res, u);
      if (handled !== false) return;
    }
    if (u.pathname.startsWith('/api/bridge/') || u.pathname === '/api/pet/launch' || u.pathname === '/api/pet/stop' || u.pathname === '/api/toggle-fullscreen') {
      const handled = await handleBridgeRoute(req, res, u);
      if (handled !== false) return;
    }
    if (u.pathname.startsWith('/api/memory/')) {
      const handled = await handleMemoryVizRoute(req, res, u);
      if (handled !== false) return;
    }
    // ---- 桌宠本体联动状态与同步接口（C:\Users\admin\大肥鱼插件 HttpApi 39555） ----
    if (u.pathname === '/api/pet') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      Promise.all([getPetState(), getPetEvents()])
        .then(([stPet, evPet]) => {
          res.writeHead(200, cors);
          res.end(JSON.stringify({ ...stPet, events: evPet.events || [], now: Date.now() }));
        })
        .catch((e) => {
          res.writeHead(200, cors);
          res.end(JSON.stringify({ online: false, error: String(e?.message || e), now: Date.now() }));
        });
      return;
    }
    if (u.pathname === '/api/pet/sync' && req.method === 'POST') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 8000) req.destroy(); });
      req.on('end', async () => {
        let obj = {};
        try { obj = JSON.parse(body || '{}'); } catch {}
        try {
          const stNow = readJson(path.join(STATE, 'state.json'), {});
          if (obj.sleep !== undefined || (!obj.say && !obj.text && !obj.cue && !obj.wardrobe && stNow?.awake === false)) {
            const wantSleep = obj.sleep !== undefined ? Boolean(obj.sleep) : (stNow?.awake === false);
            const r = await syncSleepToPet(wantSleep, { force: true });
            res.writeHead(200, cors);
            return res.end(JSON.stringify(r));
          }
          if (obj.say || obj.text) {
            const r = await broadcastSpeak(String(obj.say || obj.text), {
              cue: String(obj.cue || ''),
              toPanel: obj.toPanel !== false,
              toPet: obj.toPet !== false,
              source: 'panel-sync',
            });
            res.writeHead(200, cors);
            return res.end(JSON.stringify(r));
          }
          const r = await syncOpToPet(obj);
          res.writeHead(200, cors);
          return res.end(JSON.stringify(r));
        } catch (e) {
          res.writeHead(500, cors);
          return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
        }
      });
      return;
    }
    if (u.pathname === '/api/pet/cmd') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (isCrossSiteRequest(req)) { res.writeHead(403, cors); return res.end(JSON.stringify({ ok: false, error: 'cross-site blocked' })); }
      const PB = await import('./pet-bridge.mjs');
      if (req.method === 'GET') {
        res.writeHead(200, cors);
        return res.end(JSON.stringify({ ok: true, cmds: PB.drainPetCommands() }));
      }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
      req.on('end', () => {
        try {
          const obj = JSON.parse(body || '{}');
          const cmd = PB.enqueuePetCommand(obj);
          res.writeHead(200, cors);
          res.end(JSON.stringify({ ok: true, cmd }));
        } catch {
          res.writeHead(400, cors);
          res.end(JSON.stringify({ ok: false, error: 'bad json' }));
        }
      });
      return;
    }
    // ---- 让小鱼的运行时控制模型（她说什么、做什么表情、什么动作、穿什么） ----
    // POST /api/model  {text?, say?, dialog?, act?, skit?, mood?, eyes?, acc?, wardrobe?, look?}
    // GET  /api/model?op=...  同样收一份，方便命令行/工具直连
    // GET  /api/model         取出并清空待执行的队列
    if (u.pathname === '/api/model') {
      const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (isCrossSiteRequest(req)) { res.writeHead(403, cors); return res.end(JSON.stringify({ ok: false, error: 'cross-site blocked' })); }
      const pushOp = (obj) => {
        const now = Date.now();
        const op = { at: now };
        for (const k of ['say', 'dialog', 'text', 'cue', 'act', 'skit', 'mood', 'eyes', 'acc', 'wardrobe', 'look', 'hand', 'handMs', 'ms']) {
          if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') op[k] = obj[k];
        }
        if (!Object.keys(op).length || Object.keys(op).length === 1) return false;
        MODEL_Q.push(op);
        while (MODEL_Q.length > 40) MODEL_Q.shift();
        return true;
      };
      if (req.method === 'GET' && !u.search && !u.searchParams.has('op')) {
        const out = MODEL_Q.splice(0, MODEL_Q.length).filter((x) => Date.now() - x.at < 120000);
        res.writeHead(200, cors);
        return res.end(JSON.stringify({ now: Date.now(), ops: out }));
      }
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 20000) req.destroy(); });
      req.on('end', () => {
        let obj = {};
        try { obj = body ? JSON.parse(body) : {}; } catch { obj = {}; }
        for (const [k, v] of u.searchParams) if (obj[k] === undefined) obj[k] = v;
        const ok = pushOp(obj);
        res.writeHead(ok ? 200 : 400, cors);
        res.end(JSON.stringify({ ok, queued: MODEL_Q.length }));
      });
      return;
    }
    if (u.pathname === '/api/emotion') {
      // 十个小情绪的连线图：底色（feelvec 五条）+ 连线层（feelnet）+ 最近几次点亮
      let net = null, dims = null, tone = '';
      try { dims = FEELVEC.dims(); tone = FEELVEC.tone(); } catch { /* 情绪层还没跑起来 */ }
      try { FEELNET.sync(dims, { persist: false }); net = FEELNET.snapshot(); } catch { /* 连线层坏了不影响面板 */ }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ now: Date.now(), net, dims, tone }));
    }
    if (u.pathname === '/api/nebula') {
      nebulaGraph().then((data) => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(data));
      }).catch((e) => {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: String((e && e.message) || e) }));
      });
      return;
    }
    if (u.pathname === '/api/star') {
      const force = u.searchParams.get('fresh') === '1';
      if (force || !STAR || Date.now() - STAR.at > 10 * 60_000) {
        STAR = { at: Date.now(), data: buildStar() };
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(STAR.data));
    }
    if (u.pathname.startsWith('/douyin-card/')) {
      const name = path.basename(decodeURIComponent(u.pathname.slice('/douyin-card/'.length)));
      const file = path.join(CARDS, name);
      const base = path.resolve(CARDS).toLowerCase();
      if (!path.resolve(file).toLowerCase().startsWith(base)) { res.writeHead(403); return res.end(); }
      return sendStatic(res, file);
    }
    if (u.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const tick = () => { try { res.write('data: ' + JSON.stringify(snapshot()) + '\n\n'); } catch {} };
      tick();
      const h = setInterval(tick, 2500);
      req.on('close', () => clearInterval(h));
      return;
    }
    if (u.pathname === '/favicon.ico') {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0b1628"/><circle cx="32" cy="32" r="22" fill="#2b6cb0" opacity=".28"/><text x="32" y="42" text-anchor="middle" font-size="30">🐟</text></svg>';
      res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=86400' });
      return res.end(svg);
    }
    let p = u.pathname === '/' ? '/index.html' : u.pathname;
    const file = path.join(WEB, p.replace(/^\/+/, ''));
    if (!file.startsWith(WEB)) { res.writeHead(403); return res.end(); }
    return sendStatic(res, file);
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(String(e && e.message));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(JSON.stringify({ ok: true, port: PORT, url: 'http://127.0.0.1:' + PORT + '/' }));
});
