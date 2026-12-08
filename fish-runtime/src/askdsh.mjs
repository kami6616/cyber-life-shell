// 递给桌面那个我的纸条（2026-11-29 主人说「你俩可以合体吗」→ 身体分开，但要能互相叫）。
//
// 她用这个工具写一条请求：「这件事我修不了，卡在哪、试过什么」。
// 我这边有三趟定时跟进（08:30 / 13:00 / 20:30）会先看她那张单子；
// 我在线的时候也能随时读这个文件。
// 反过来我给她派活直接写进她的项目/待办（tools 的 project / add_goal），不走这里。

import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'asks-dsh.json');
const LIMITS = { maxOpen: 12, keepDone: 40 };

function readAll() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { items: Array.isArray(j.items) ? j.items : [], seq: Number(j.seq) || 0 };
  } catch {
    return { items: [], seq: 0 };
  }
}
function writeAll(j) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ seq: j.seq, items: j.items.slice(-120) }, null, 2) + '\n', 'utf8');
}

// 2026-11-29：同一个人一晚上为了同一堵墙递了六条（#6~#10 全是「抖音要过验证」），
// 因为她每条措辞都不一样，按前 24 字比对根本认不出是同一件事。
// 现在按二元组重叠比相似度：很像（≥0.45），或者像（≥0.30）且两边都在说验证/登录这些门，就算同一条。
const GATE = /验证|登录态|没登录|cookie|风控|-101|扫码|掉号/;
function grams(s) {
  const t = String(s || '').replace(/[\s\p{P}]/gu, '').toLowerCase();
  const out = new Set();
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2));
  return out;
}
function sim(a, b) {
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.min(A.size, B.size);
}
function sameAsk(a, b) {
  const s = sim(a, b);
  if (s >= 0.45) return true;
  return s >= 0.3 && GATE.test(a) && GATE.test(b);
}

/** 她写一条请求给我。返回 {ok, id, repeat, count, hint} */
export function askDsh({ question, why = '', tried = '', now = Date.now() } = {}) {
  const q = String(question || '').trim();
  if (q.length < 4) return { ok: false, error: '要说清是什么事（至少四个字）' };
  const db = readAll();
  const key = q.slice(0, 24);
  const open = db.items.filter((x) => x.status === 'open');
  const dup = open.find((x) => String(x.question).slice(0, 24) === key)
    || open.find((x) => sameAsk(String(x.question), q));
  if (dup) {
    dup.count = Number(dup.count || 1) + 1;
    dup.lastAt = now;
    const addTried = String(tried || '').trim();
    if (addTried && !String(dup.tried || '').includes(addTried.slice(0, 30))) {
      dup.tried = (String(dup.tried || '') + (dup.tried ? '；' : '') + addTried).slice(0, 400);
    }
    writeAll(db);
    return { ok: true, id: dup.id, repeat: true, count: dup.count };
  }
  const openCount = db.items.filter((x) => x.status === 'open').length;
  if (openCount >= LIMITS.maxOpen) {
    return { ok: false, error: `我这儿已经压着 ${openCount} 条等他了，再多他也看不过来。先挑最要紧的那件，或者等他把手上的做完。` };
  }
  db.seq += 1;
  const item = {
    id: db.seq,
    at: now,
    question: q.slice(0, 400),
    why: String(why || '').slice(0, 300),
    tried: String(tried || '').slice(0, 300),
    count: 1,
    status: 'open',
  };
  db.items.push(item);
  const done = db.items.filter((x) => x.status !== 'open');
  if (done.length > LIMITS.keepDone) {
    const drop = new Set(done.slice(0, done.length - LIMITS.keepDone).map((x) => x.id));
    db.items = db.items.filter((x) => !drop.has(x.id));
  }
  writeAll(db);
  return { ok: true, id: item.id };
}

/** 我这边处理完标掉（我或者她都能调） */
export function closeAskDsh(id, { answer = '', status = 'done', now = Date.now() } = {}) {
  const db = readAll();
  const hit = db.items.find((x) => Number(x.id) === Number(id));
  if (!hit) return { ok: false, error: '没有这一条' };
  hit.status = status === 'blocked' ? 'blocked' : 'done';
  hit.answer = String(answer || '').slice(0, 600);
  hit.closedAt = now;
  writeAll(db);
  return { ok: true, id: hit.id, status: hit.status };
}

export function listAsksDsh({ status = 'open' } = {}) {
  const db = readAll();
  const items = status === 'all' ? db.items : db.items.filter((x) => x.status === status);
  return items;
}

/** 给她提示词用：我递出去、还没人接的 */
export function askDshLines(now = Date.now()) {
  const open = listAsksDsh({ status: 'open' });
  if (!open.length) return [];
  const lines = ['[我递给他、还没回的]'];
  for (const it of open.slice(0, 3)) {
    const days = Math.floor((now - Number(it.at || now)) / 86400_000);
    lines.push(`#${it.id} ${String(it.question).slice(0, 70)}${Number(it.count) > 1 ? `（递了 ${it.count} 次）` : ''}${days >= 1 ? `（放了 ${days} 天）` : ''}`);
  }
  lines.push('（这些是等他那边修的，别一遍遍在同一个地方重试；有新情况就补一条。）');
  return lines;
}
