const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 说过的话要落地：她答应了「看完跟你讲」，就得真去调工具、真来讲。
//
// 2026-11-29 他指的毛病：她回「在看了 现在从头往下看」「看完我跟你讲讲」，
// 但那几分钟里一次 watch_video 都没调；话说了，事没做，也没人追究。
// 这个模块只做三件事：把这类自己给自己下的活记下来、到点查有没有真做、没做就认。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

/** 2026-11-30：我们加在正文前的（…）评注被当成他的话存进来了，存账前统一剥掉 */
const __stripAnno = (s) => String(s || '').replace(/^（[^）]{0,90}）\s*/g, '').trim();

import { join, dirname } from 'node:path';

const FILE = (__CYBER_RT + '/state/pledges.json');
const LIMITS = { keep: 60, maxOpen: 8, defaultDueMin: 12 };

const PROMISE_RE = /((?:我等下|我待会儿|我一会儿|我回头|我马上|我这就|我先|我看完|我听完|我弄完|我弄好了|弄完|看完|听完)[^\n。！？]{0,20}(?:跟你讲|跟你说|给你看|给你说|发你|告诉你|给你发|讲给你|给你讲))/;

// 她说这些进度时，手上得真有事
export const PROGRESS_RE = /(在看了|正在看|正在做|看完了|弄好了|弄完了|这就去|马上就去|已经在弄|刚弄完|刚看完)/;

function load() {
  try {
    if (!existsSync(FILE)) return { items: [], seq: 0 };
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    return { items: Array.isArray(j.items) ? j.items : [], seq: Number(j.seq || 0) };
  } catch { return { items: [], seq: 0 }; }
}

function save(s) {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(s, null, 2), 'utf8');
  } catch {}
}

function matchOf(promise) {
  if (/看|视频|片子|镜头/.test(promise)) return 'watch_video|storyboard|look_screen';
  if (/听|声音|播客/.test(promise)) return 'hear_video|listen';
  if (/发|投|上传/.test(promise)) return 'douyin_post|bili_upload|douyin_reply|bili_reply';
  if (/写|稿/.test(promise)) return 'make_now';
  return '';
}

function dueMinutes(promise) {
  if (/马上|这就|立刻/.test(promise)) return 4;
  if (/一会儿|等下|待会儿|回头/.test(promise)) return 10;
  return LIMITS.defaultDueMin;
}

/** 从她即将发出去的话里挑出「自己给自己下的活」。 */
export function detect(texts) {
  const out = [];
  for (const t of Array.isArray(texts) ? texts : []) {
    const s = String(t || '');
    const m = s.match(PROMISE_RE);
    if (!m) continue;
    const promise = m[1].slice(0, 60);
    out.push({ promise, match: matchOf(promise), dueMin: dueMinutes(promise) });
  }
  return out;
}

export function addPledge({ promise, match = '', dueMin = LIMITS.defaultDueMin, now = Date.now() } = {}) {
  const s = load();
  if (!promise) return { ok: false, why: '空承诺' };
  const dup = s.items.find((x) => x.status === 'open' && x.promise === promise);
  if (dup) return { ok: true, id: dup.id, dup: true };
  const open = s.items.filter((x) => x.status === 'open').length;
  if (open >= LIMITS.maxOpen) return { ok: false, why: '还没做完的承诺已经 ' + open + ' 条了' };
  const id = String((s.seq += 1));
  s.items.push({ id, promise, match, status: 'open', at: now, dueAt: now + Math.max(2, dueMin) * 60_000 });
  s.items = s.items.slice(-LIMITS.keep);
  save(s);
  return { ok: true, id, dueAt: now + Math.max(2, dueMin) * 60_000 };
}

export function duePledges(now = Date.now()) {
  return load().items.filter((x) => x.status === 'open' && Number(x.dueAt || 0) <= now);
}

export function openPledges(now = Date.now()) {
  return load().items.filter((x) => x.status === 'open');
}

export function settle(id, { status = 'kept', note = '', now = Date.now() } = {}) {
  const s = load();
  const it = s.items.find((x) => String(x.id) === String(id));
  if (!it) return { ok: false };
  it.status = status;
  it.note = String(note || '').slice(0, 200);
  it.settledAt = now;
  save(s);
  return { ok: true, item: it };
}

/** 2026-12-03（问题 #81）：说到没做到的那种「看完跟你讲」，多半是话迟了一步，不是没做。
 *  先给一拍、往后挪八分钟再算账；第二次还空手，才记进本子。 */
export function extend(id, { ms = 8 * 60_000, now = Date.now() } = {}) {
  const s = load();
  const it = s.items.find((x) => String(x.id) === String(id));
  if (!it) return { ok: false };
  it.dueAt = now + ms;
  it.lateOnce = true;
  save(s);
  return { ok: true, item: it };
}

export function pledgeLines(now = Date.now()) {
  const open = openPledges(now);
  if (!open.length) return '';
  const lines = open.slice(-3).map((x) => {
    const left = Math.round((Number(x.dueAt || 0) - now) / 60_000);
    return left > 0 ? `· 我说过「${x.promise}」（还有 ${left} 分钟）` : `· 我说过「${x.promise}」（到点了，还没做）`;
  });
  return [
    '[我嘴上说过的]',
    ...lines,
    '说出去的话得用手上的动作撑住：说了要讲，就真去看、真来说；还没动手就直说还没看，别报假进度。',
  ].join('\n');
}

export function pledgeStats(now = Date.now()) {
  const s = load();
  const kept = s.items.filter((x) => x.status === 'kept').length;
  const missed = s.items.filter((x) => x.status === 'missed' || x.status === 'missed-b') .length;
  return { total: s.items.length, open: openPledges(now).length, kept, missed, keptRate: kept + missed ? Math.round((kept / (kept + missed)) * 100) : 0 };
}

export function wipe() { save({ items: [], seq: 0 }); }
