// 做完了但没说：她看了、听了、查了东西，回来只字不提。
// 这里把「刚做完、还没跟他说的事」记一笔，下一轮提示词里摆出来，让她自己顺口说；
// 摆太久（20 分钟）她还没提，就由她自己主动说一句（不是系统播报）。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { readActions } from './ledger.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'reports.json');
// 2026-12-02 他说「你怎么还不报」：20 分钟太久，做完三分钟没提就算我欠一句，直接摆到最前面。
const LIMITS = { maxPending: 6, keepDone: 30, promptMax: 3, dueMinutes: 3 };

function load() {
  try { if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch {}
  return {};
}
function save(o) {
  try { mkdirSync(path.dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(o, null, 2)); } catch {}
}

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 做完了什么。kind: 看视频/听音频/看网页/画图/分镜/发布… */
export function noteWork({ kind, what, summary = '', now = Date.now() }) {
  const o = load();
  const list = Array.isArray(o.pending) ? o.pending : [];
  const key = clip(what, 40) + '|' + kind;
  if (list.some((x) => x.key === key && now - x.at < 10 * 60_000)) return { ok: true, dup: true };
  list.push({ id: 'r' + now, kind, what: clip(what, 60), summary: clip(summary, 220), key, at: now });
  o.pending = list.slice(-LIMITS.maxPending);
  save(o);
  return { ok: true, id: 'r' + now };
}

export function pendingReports() {
  const o = load();
  return (o.pending ?? []).filter((x) => !x.told);
}

export function doneReport(id, { how = 'told', now = Date.now() } = {}) {
  const o = load();
  const list = o.pending ?? [];
  const it = list.find((x) => x.id === id);
  if (it) { it.told = true; it.how = how; it.toldAt = now; }
  o.pending = list;
  o.done = [...(o.done ?? []), ...(it ? [{ id, kind: it.kind, what: it.what, how, at: now }] : [])].slice(-LIMITS.keepDone);
  save(o);
  return { ok: Boolean(it) };
}

/** 最长公共子串长度：判断「她这句是不是提到了那件事」比数词更靠得住 */
function lcsLen(a, b) {
  const A = String(a || ''), B = String(b || '');
  if (!A || !B) return 0;
  let best = 0;
  let prev = new Array(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i += 1) {
    const cur = new Array(B.length + 1).fill(0);
    for (let j = 1; j <= B.length; j += 1) {
      if (A[i - 1] === B[j - 1]) { cur[j] = prev[j - 1] + 1; if (cur[j] > best) best = cur[j]; }
    }
    prev = cur;
  }
  return best;
}

/** 她发出去的话里提到了这件事 → 就算说过了。 */
export function consumeIfMentioned(text) {
  const t = String(text || '');
  if (!t) return [];
  const hit = [];
  for (const it of pendingReports()) {
    const src = it.what + ' ' + it.summary;
    const ok = lcsLen(t, src) >= 4 || (it.what.length >= 6 && t.includes(it.what.slice(0, 6)));
    if (ok) hit.push(it.id);
  }
  for (const id of hit) doneReport(id, { how: 'mentioned' });
  return hit;
}

/** 提示词段：我刚做完、还没跟他说的事。 */
export function reportLines(now = Date.now()) {
  const list = pendingReports().slice(-LIMITS.promptMax);
  if (!list.length) return '';
  const lines = list.map((x) => {
    const min = Math.max(1, Math.round((now - x.at) / 60000));
    return `· ${min} 分钟前我${x.kind}了「${x.what}」${x.summary ? '，看到/得到：' + x.summary : ''}——这事还没跟他说`;
  });
  const overdue = list.some((x) => now - x.at >= LIMITS.dueMinutes * 60_000);
  return ['[我刚做完、还没跟他说的]', ...lines,
    overdue
      ? '这几件已经欠了一会儿了：这一句就开口报，不用等他问，第一句就报结果，报完再聊别的。'
      : '这一句顺口提一句，不用汇报，也别编我没看到的东西。'].join('\n');
}

/**
 * 2026-12-01：她刚画完猫，转头跟他说「没画哦，这一拍我手都没动过画笔」。
 * 原因是那句话只存在于「还没跟他说的」那一格，只要提过一次就被划掉了，
 * 他隔几分钟再问，她眼前什么都没有 → 只能凭印象否认。
 * 这里改成：把她这两小时真做过的事（带时刻）常驻一小段，问「刚才干了什么」时有据可依。
 */
export function recentDoLines(now = Date.now()) {
  let rows = [];
  try {
    rows = readActions({ hours: 2, limit: 400, now }) || [];
  } catch {}
  if (!rows.length) return '';
  // 账本里工具调用记成 {kind:'tool', target:<工具名>, title:<参数JSON前80字>}
  const TOOL = {
    draw: '画了张图', douyin_post: '发了抖音', bili_upload: '投了B站视频', bili_dynamic: '发了B站动态',
    watch_video: '看完一条视频', storyboard: '抽了分镜', make_now: '写了一段', search: '查了东西',
    open_url: '看了网页', douyin_reply: '回了抖音评论', bili_reply: '回了B站评论', dm_someone: '发了私信',
    phone: '翻了手机', read_image: '看了张图', hear: '听了段东西', tieba: '逛了贴吧',
  };
  const pick = [];
  for (const r of rows) {
    const label = TOOL[String(r.target || '')];
    if (!label) continue;
    const t = new Date(Number(r.t || now));
    const hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    let what = String(r.title || '').replace(/\s+/g, ' ');
    try {
      const raw = String(r.title || '');
      const o = JSON.parse(raw + (raw.trim().endsWith('}') ? '' : '"}'));
      what = String(o.prompt ?? o.text ?? o.query ?? o.cmd ?? o.file ?? what ?? '').replace(/\s+/g, ' ');
    } catch {}
    what = what.replace(/^[A-Za-z]:\\[^\s]*\\?/, (m) => '');
    pick.push(`· ${hh} 我${label}${what ? '「' + what.slice(0, 40) + '」' : ''}${r.ok === false ? '（没成）' : ''}`);
  }
  const last = pick.slice(-6);
  if (!last.length) return '';
  return ['[我这两个钟头真做过的事]', ...last, '他要是问我干过什么，按这个答，别说没做过。'].join('\n');
}

/** 摆太久了，该自己开口说一句。 */
export function dueReport(now = Date.now()) {
  const list = pendingReports().filter((x) => now - x.at >= LIMITS.dueMinutes * 60_000);
  if (!list.length) return null;
  return list[0];
}

export function reportLine(it) {
  if (!it) return '';
  return `我刚${it.kind}了「${it.what}」${it.summary ? '，看到的：' + it.summary.slice(0, 90) : ''}`;
}

export function wipe() { save({ pending: [], done: [] }); }
