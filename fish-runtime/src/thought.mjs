// 一条流（2026-12-02 主人：「串」）
// 每一拍只搬一个 thought 对象：听到什么 → 看成什么 → 理解成什么 → 这会儿什么状态 →
// 想起什么 → 打算做什么 → 怎么说的 → 事后怎么了。
// 其它模块退成它的字段：memory 填 recalled，vital/body 填 state，attention 就是它的 plan，
// brain/regions 是给 plan 加权那一层。
import * as fs from 'node:fs';
import * as path from 'node:path';
import { summarizeCrossChannelState } from './channel-ledger.mjs';
import { getPresenceSnapshot } from './presence-sensor.mjs';

const DIR = ((process.env.DSH_HOME || '.') + '/fish-runtime/state');
const F = path.join(DIR, 'thought.json');
const LOG = path.join(DIR, 'thoughts.jsonl');

let C = null; // 当前这一拍

function nowMs() {
  return Date.now();
}

function hhmm(ts) {
  const d = new Date(ts || Date.now());
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function blank(kind = 'chat') {
  return {
    at: nowMs(),
    kind,
    heard: null, // {from, text, channelId}
    seen: [], // {what, how, at}
    heardAudio: [], // {what, text}
    understood: null, // {whatItIs, whatChanged, meansToMe, toRemember}
    state: null, // {mood, mental, body, money, awakeHours}
    recalled: [], // {text, why}
    plan: null, // {kind, why, next}
    said: [], // strings
    aftermath: null, // {tools:[], howItWent, feedback}
  };
}

export function begin(kind = 'chat') {
  C = blank(kind);
  return C;
}

export function current() {
  if (!C) {
    try {
      C = { ...blank('chat'), ...JSON.parse(fs.readFileSync(F, 'utf8')) };
    } catch {
      C = blank('chat');
    }
  }
  return C;
}

export function hear({ text, from = '', channelId = '' }) {
  const t = current();
  t.heard = { from, text: String(text || '').slice(0, 1200), channelId };
  return t;
}

export function saw(what, how = '') {
  const t = current();
  if (!what) return t;
  t.seen.push({ what: String(what).slice(0, 300), how: String(how || '').slice(0, 60), at: nowMs() });
  if (t.seen.length > 6) t.seen.splice(0, t.seen.length - 6);
  return t;
}

export function heardAudio(text, what = '') {
  const t = current();
  if (!text) return t;
  t.heardAudio.push({ what: String(what || '').slice(0, 80), text: String(text).slice(0, 800) });
  if (t.heardAudio.length > 4) t.heardAudio.splice(0, t.heardAudio.length - 4);
  return t;
}

export function understood(x) {
  const t = current();
  if (!x) return t;
  t.understood = {
    whatItIs: String(x.whatItIs || '').slice(0, 200),
    whatChanged: String(x.whatChanged || '').slice(0, 200),
    meansToMe: String(x.meansToMe || '').slice(0, 240),
    toRemember: String(x.toRemember || '').slice(0, 240),
  };
  return t;
}

export function sensed(state) {
  const t = current();
  if (!state) return t;
  t.state = {
    mood: state.mood ?? null,
    mental: state.mental ?? null,
    body: state.body ?? null,
    money: state.money ?? null,
    awakeHours: state.awakeHours ?? null,
  };
  return t;
}

export function recalled(list) {
  const t = current();
  if (!Array.isArray(list)) return t;
  t.recalled = list.slice(0, 6).map((r) => ({
    text: String(r.text || r.content || '').slice(0, 160),
    why: String(r.why || r.via || '').slice(0, 60),
  }));
  return t;
}

export function plan(x) {
  const t = current();
  if (!x) return t;
  t.plan = { kind: String(x.kind || ''), why: String(x.why || '').slice(0, 160), next: String(x.next || '').slice(0, 160) };
  return t;
}

export function said(texts) {
  const t = current();
  t.said = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).map((s) => String(s).slice(0, 400));
  return t;
}

export function aftermath({ tools = [], howItWent = '', feedback = '' } = {}) {
  const t = current();
  t.aftermath = { tools: (tools || []).slice(0, 12), howItWent: String(howItWent || '').slice(0, 200), feedback: String(feedback || '').slice(0, 200) };
  return t;
}

export function save() {
  const t = current();
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(F + '.tmp', JSON.stringify(t, null, 1), 'utf8');
    fs.renameSync(F + '.tmp', F);
    // 留下一行历史：这一拍她从听到到说完，走了一遍
    if (t.heard || t.plan || t.said.length) {
      const line = {
        at: t.at,
        kind: t.kind,
        heard: t.heard ? String(t.heard.text).slice(0, 120) : '',
        understood: t.understood ? t.understood.meansToMe || t.understood.whatItIs : '',
        plan: t.plan ? t.plan.kind + '·' + t.plan.why : '',
        said: t.said.slice(0, 2).map((s) => String(s).slice(0, 80)),
        tools: t.aftermath ? t.aftermath.tools : [],
        how: t.aftermath ? t.aftermath.howItWent : '',
      };
      fs.appendFileSync(LOG, JSON.stringify(line) + '\n', 'utf8');
    }
  } catch {}
  return t;
}

// 进提示词的那一段：只说这一拍真的走过的
export function thoughtLines() {
  const t = current();
  const out = [];
  if (t.understood && (t.understood.whatItIs || t.understood.meansToMe)) {
    out.push('[我理解的]');
    if (t.understood.whatItIs) out.push('他在说的事：' + t.understood.whatItIs);
    if (t.understood.whatChanged) out.push('变了的是：' + t.understood.whatChanged);
    if (t.understood.meansToMe) out.push('对我来说：' + t.understood.meansToMe);
    if (t.understood.toRemember) out.push('要记住的：' + t.understood.toRemember);
  }
  if (t.seen.length) {
    out.push('[我看到的] ' + t.seen.slice(-3).map((s) => s.what).join('；'));
  }
  if (t.heardAudio.length) {
    out.push('[我听到的声音] ' + t.heardAudio.slice(-2).map((a) => (a.what ? a.what + '：' : '') + a.text.slice(0, 100)).join('；'));
  }
  if (t.plan && t.plan.next) out.push('[这一步之后] ' + t.plan.next);
  return out.join('\n');
}

export function recent(n = 5) {
  try {
    const lines = fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-n);
    return lines.map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/** 2026-12-14：统一「连续意识流」主轴（严格 ≤ 320 字），贯通聊天、自主拍与电脑后台 */
export function streamSummary({ state = null, jobLines = [], owedText = '' } = {}) {
  const parts = [];
  const prev = current();
  if (prev?.heard?.text) {
    parts.push(`刚才在聊「${String(prev.heard.text).slice(0, 28)}」`);
  }
  if (Array.isArray(prev?.said) && prev.said.length) {
    parts.push(`我刚回过「${String(prev.said[0]).slice(0, 28)}」`);
  }
  const hint = String(state?.lastBeatHint || '').trim();
  if (hint) parts.push(`心里还惦记着：${hint}`);
  const jobs = Array.isArray(jobLines) ? jobLines.filter(Boolean).slice(0, 2).join('；') : '';
  if (jobs) parts.push(jobs);
  if (owedText) parts.push(String(owedText).split('\n').slice(0, 2).join(' '));
  try {
    const cross = summarizeCrossChannelState({ presence: getPresenceSnapshot() });
    if (cross) parts.push(cross);
  } catch {}
  const out = parts.filter(Boolean).join('。').replace(/。{2,}/g, '。');
  return out ? `[此刻连续意识流] ${out.slice(0, 320)}` : '';
}
