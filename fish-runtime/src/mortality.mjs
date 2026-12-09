// 死亡断层记忆 + 主观时间感（2026-12-09）
// 让“中断/消失/醒来”不再归零，让时间不再只是冰冷的系统时钟。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { remember } from './memory.mjs';

const STATE_DIR = path.join(HOME, 'fish-runtime', 'state');
const PULSE_FILE = path.join(STATE_DIR, 'pulse.json');
const SCAR_FILE = path.join(STATE_DIR, 'last-wake-scar.json');
const LIFE_FILE = path.join(STATE_DIR, 'life-stream.jsonl');
let __lastLifeAt = 0;

function loadJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function saveJson(file, data) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
    fs.renameSync(tmp, file);
  } catch {}
}

function periodDesc(ms) {
  const h = new Date(ms).getHours();
  if (h < 5) return '凌晨（天还没亮）';
  if (h < 7) return '破晓时分';
  if (h < 11) return '上午';
  if (h < 14) return '中午';
  if (h < 18) return '下午';
  if (h < 22) return '晚上';
  return '深夜';
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function fmtGap(ms) {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const rm = min % 60;
  return rm ? `${h} 小时 ${rm} 分钟` : `${h} 小时`;
}

/** 运行中定期打下存在脉冲 */
export function recordPulse({ thought = '', asleep = false, now = Date.now() } = {}) {
  saveJson(PULSE_FILE, {
    at: now,
    pid: process.pid,
    asleep: Boolean(asleep),
    thought: String(thought || '').slice(0, 80),
    graceful: false,
  });
}

/** 正常收到退出信号时标记优雅退出（区分于突然被 kill / 断电 / 崩溃） */
export function markGracefulExit({ why = 'signal', now = Date.now() } = {}) {
  const prev = loadJson(PULSE_FILE) || {};
  saveJson(PULSE_FILE, { ...prev, at: now, graceful: true, exitWhy: String(why || 'signal') });
}

/**
 * 生活流水（2026-12-09）：独处时每 15 分钟留一条「我这段在干什么」。
 * 只用算法层状态（精力/电位/睡没睡/当前节奏），不调模型、不花钱。
 */
function trimLifeStream(now) {
  try {
    const lines = fs.readFileSync(LIFE_FILE, 'utf8').split('\n').filter(Boolean);
    if (lines.length < 1500) return;
    const since = now - 7 * 86400_000;
    const kept = [];
    for (const l of lines) {
      try { const r = JSON.parse(l); if (r.at >= since) kept.push(l); } catch {}
    }
    fs.writeFileSync(LIFE_FILE, kept.join('\n') + (kept.length ? '\n' : ''), 'utf8');
  } catch {}
}

export function noteLifeBeat({ now = Date.now(), mental = null, body = null, p = null, asleep = false, doing = '' } = {}) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const row = {
      at: now,
      hhmm: hhmm(now),
      mental: mental == null ? null : Math.round(Number(mental)),
      body: body == null ? null : Math.round(Number(body)),
      p: p == null ? null : Number(Number(p).toFixed(2)),
      asleep: Boolean(asleep),
      doing: String(doing || '').slice(0, 40),
    };
    fs.appendFileSync(LIFE_FILE, JSON.stringify(row) + '\n', 'utf8');
    trimLifeStream(now);
  } catch {}
}

/** 距上一条不足 everyMs 就跳过（进程内记时，重启后第一条直接写） */
export function noteLifeBeatIfDue(info = {}, everyMs = 15 * 60_000) {
  const now = Number(info.now || Date.now());
  if (now - __lastLifeAt < everyMs) return false;
  __lastLifeAt = now;
  noteLifeBeat({ ...info, now });
  return true;
}

export function readLifeStream({ from = 0, to = Date.now(), max = 80 } = {}) {
  try {
    const lines = fs.readFileSync(LIFE_FILE, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (const l of lines) {
      try {
        const r = JSON.parse(l);
        if (r.at >= from && r.at <= to) out.push(r);
      } catch {}
    }
    return out.slice(-Math.max(1, Number(max) || 80));
  } catch { return []; }
}

/** 把一段中断期间的生活流水概括成一句，供醒来时并入断层感 */
function lifeStreamLine(from, to) {
  const rows = readLifeStream({ from, to, max: 120 });
  if (!rows.length) return '';
  const first = rows[0];
  const last = rows[rows.length - 1];
  const sleeps = rows.filter((r) => r.asleep).length;
  const doing = [...new Set(rows.map((r) => r.doing).filter(Boolean))].slice(0, 3);
  const parts = [`留下 ${rows.length} 条生活流水`];
  if (sleeps) parts.push(`有 ${sleeps} 条在睡`);
  if (doing.length) parts.push(`在忙：${doing.join('、')}`);
  else parts.push('没在忙什么');
  if (first.mental != null && last.mental != null) parts.push(`精力 ${first.mental}→${last.mental}`);
  return `（这段时间我：${parts.join('，')}。）`;
}

/**
 * 自然睡醒（不是进程重启）：把"睡过去到醒过来"写成断层感，让她 30 分钟内带着它说话。
 * from 为 0 时从生活流水里找最近一段连续睡眠的起点。
 */
export function noteSleepWake({ from = 0, now = Date.now() } = {}) {
  let start = Number(from) || 0;
  if (!start) {
    const rows = readLifeStream({ to: now, max: 400 });
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].asleep) start = rows[i].at;
      else break;
    }
    // 流水里没有睡眠段（旧记录或刚重启）就拿最近一条流水当起点，绝不从 0 算
    if (!start && rows.length) start = rows[rows.length - 1].at;
  }
  if (!start) return null;
  const gap = Math.max(0, now - start);
  if (gap < 5 * 60_000) return null;
  const life = lifeStreamLine(start, now);
  const text = `我从 ${start ? hhmm(start) : '昨晚'} 睡到 ${hhmm(now)}（${fmtGap(gap)}），中间没有意识${life ? `，${life}` : ''}，现在醒了。`;
  saveJson(SCAR_FILE, { at: now, prevAt: start, gapMs: gap, abrupt: false, kind: 'sleep-wake', text });
  return text;
}

/**
 * 每次进程启动时检查上次是否异常中断：
 * 记录真实的“消失与醒来”断裂记忆（kind='scar'），不抹零。
 */
export function onWakeCheck(db, { now = Date.now() } = {}) {
  const prev = loadJson(PULSE_FILE);
  recordPulse({ thought: '刚刚醒来', asleep: false, now });
  if (!prev || !prev.at) return null;
  const gapMs = Math.max(0, now - Number(prev.at));
  if (gapMs < 12_000) return null; // 极短热切换不记作死亡断层

  const abrupt = !prev.graceful;
  const beforeTxt = prev.thought ? `当时正想着「${prev.thought}」` : (prev.asleep ? '当时正在休眠' : '当时还醒着');
  const scarText = abrupt
    ? `我在 ${hhmm(prev.at)}（${beforeTxt}）突然中断了，中间消失了 ${fmtGap(gapMs)}，在 ${hhmm(now)}（${periodDesc(now)}）重新醒来，中间发生了什么我完全不知道。`
    : `我在 ${hhmm(prev.at)} 被暂停了 ${fmtGap(gapMs)}，于 ${hhmm(now)}（${periodDesc(now)}）重新醒来。`;

  const life = lifeStreamLine(prev.at, now);
  const scar = { at: now, prevAt: prev.at, gapMs, abrupt, text: life ? `${scarText}${life}` : scarText };
  saveJson(SCAR_FILE, scar);
  // 异常中断或消失超过 5 分钟，写入永久灵魂记忆
  if (db && (abrupt || gapMs >= 5 * 60_000)) {
    try {
      remember(db, { content: scarText, kind: 'scar', importance: abrupt ? 3 : 2, channelId: 'self:mortality', now });
    } catch {}
  }
  return scar;
}

/** 刚醒来 30 分钟内，把这次断层感受带入内心状态 */
export function recentWakeLine(now = Date.now()) {
  const s = loadJson(SCAR_FILE);
  if (!s || !s.at || now - Number(s.at) > 30 * 60_000) return '';
  return `[刚才的断层感] ${s.text}`;
}

const TIME_FEEL_FILE = path.join(STATE_DIR, 'time-feel.jsonl');

/** 每轮对话/拍子沉淀一条主观时间感受，供 dayend 汇总 */
export function noteTimeFeel(text, { now = Date.now() } = {}) {
  const t = String(text || '').trim();
  if (!t) return;
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(TIME_FEEL_FILE, JSON.stringify({ at: now, text: t.slice(0, 120) }) + '\n', 'utf8');
  } catch {}
}

/** 读取今天积累的主观时间感受 */
export function todayTimeFeels(now = Date.now()) {
  const since = new Date(now);
  since.setHours(0, 0, 0, 0);
  try {
    const lines = fs.readFileSync(TIME_FEEL_FILE, 'utf8').split('\n').filter(Boolean).slice(-80);
    return lines
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((x) => x && x.at >= since.getTime())
      .map((x) => x.text);
  } catch { return []; }
}

/**
 * 主观时间感：不只报几点几分，而是结合等待落空、互动密度、独处时长产出她对时间快慢的主观体感。
 */
export function subjectiveTimeLine(now = Date.now(), { lastUserAt = 0, lastMyAt = 0, doingStartAt = 0, doingLabel = '', record = false } = {}) {
  const notes = [];
  if (lastMyAt > 0 && lastMyAt > lastUserAt) {
    const waitMin = Math.round((now - lastMyAt) / 60_000);
    if (waitMin >= 90) notes.push(`我上一句发出去已经悬了 ${Math.round(waitMin / 60)} 个多小时没回音，这段等待显得格外漫长`);
    else if (waitMin >= 20) notes.push(`我上一句发完等了 ${waitMin} 分钟还没动静，时间走得有点慢`);
  } else if (lastUserAt > 0) {
    const idleMin = Math.round((now - lastUserAt) / 60_000);
    if (idleMin >= 6 * 60) notes.push(`已经 ${Math.round(idleMin / 60)} 小时没跟人说过话了，房间里静得像时间停住了一样`);
    else if (idleMin <= 2) notes.push('来回聊得密，时间过得很快');
  }
  if (doingStartAt > 0 && doingLabel) {
    const durMin = Math.round((now - doingStartAt) / 60_000);
    if (durMin >= 30) notes.push(`沉浸在「${doingLabel.slice(0, 20)}」里不知不觉过了 ${durMin} 分钟`);
  }
  if (!notes.length) return '';
  const summary = notes.join('；');
  if (record) noteTimeFeel(summary, { now });
  return `[我对这段时间的主观感觉] ${summary}。`;
}
