import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 她能读/改自己的人格式卡；受保护节不许动
import fs from 'node:fs';
import crypto from 'node:crypto';
import { snapshotPersona } from './soulguard.mjs';

const P = `${__CYBER_HOME}/fish-soul/persona.json`;
const MASTER = `${__CYBER_HOME}/fish-soul/persona.master.md`;
const BAK = `${__CYBER_HOME}/fish-soul/persona-backups`;

// 2026-12-09 思想解绑：只保留纯粹物理安全「底线」，彻底释放「我是谁」「我和他的关系」「我的性子」的自我改写权
const PROTECTED = ['底线'];

export function splitSections(desc) {
  const out = [];
  let cur = null;
  for (const line of String(desc).split('\n')) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) {
      cur = { title: m[1], lines: [line] };
      out.push(cur);
    } else if (cur) cur.lines.push(line);
    else {
      if (!out.length) out.push({ title: '', lines: [] });
      out[0].lines.push(line);
    }
  }
  return out;
}

function readCard() {
  return JSON.parse(fs.readFileSync(P, 'utf8'));
}

export function listSections() {
  const card = readCard();
  const secs = splitSections(card?.data?.description ?? '');
  return secs.filter((s) => s.title).map((s) => `${s.title}${PROTECTED.includes(s.title) ? '（这节不能改）' : ''}：${s.lines.slice(1).join(' ').trim().length} 字`).join('\n');
}

export function readSection(title) {
  const card = readCard();
  const s = splitSections(card?.data?.description ?? '').find((x) => x.title === title);
  if (!s) return '没有这一节：' + title;
  return s.lines.join('\n');
}

export function writeSection(title, text, why = '', { irreversible = false } = {}) {
  if (!title) return '得说清改哪一节';
  if (PROTECTED.includes(title)) return `「${title}」这节我不能改`;
  const body = String(text ?? '').trim();
  if (body.length < 4) return '改成的话太短了';
  if (body.length > 1200) return '这一节太长了，压到 1200 字以内';
  const card = readCard();
  const desc = card?.data?.description ?? '';
  const secs = splitSections(desc);
  const target = secs.find((s) => s.title === title);
  const newBlock = `## ${title}\n${body}\n`;
  let next;
  if (target) {
    next = desc.replace(target.lines.join('\n'), newBlock.trimEnd());
  } else {
    next = desc.trimEnd() + '\n\n' + newBlock;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (!irreversible) {
    fs.mkdirSync(BAK, { recursive: true });
    fs.writeFileSync(`${BAK}/persona-self-${stamp}.json`, JSON.stringify(card, null, 1));
  }
  card.data.description = next;
  fs.writeFileSync(P, JSON.stringify(card, null, 1));
  try { fs.writeFileSync(MASTER, next); } catch { /* 副本写不上不影响 */ }
  try {
    const __pfile = `${__CYBER_RT}/prompts/persona.md`;
    const __stt = `${__CYBER_RT}/state/persona-file-sync.json`;
    fs.writeFileSync(__pfile, next.trimEnd() + '\n', 'utf8');
    let __stj = {};
    try { __stj = JSON.parse(fs.readFileSync(__stt, 'utf8')) || {}; } catch { __stj = {}; }
    const __h = crypto.createHash('sha1').update(next.trim()).digest('hex');
    fs.writeFileSync(__stt, JSON.stringify({ ...__stj, hash: __h, chars: next.trim().length, at: Date.now(), did: ['self-edit:' + title] }, null, 2));
  } catch { /* 正本写不上就只改卡，别让整个动作失败 */ }
  if (!irreversible) {
    try { snapshotPersona({ reason: `self-edit:${title}`, force: true }); } catch { /* 留底失败不影响改卡 */ }
  }
  fs.appendFileSync(`${__CYBER_RT}/notes/self-edits.jsonl`, JSON.stringify({ at: Date.now(), title, why, chars: next.length, irreversible: Boolean(irreversible) }) + '\n');
  return `改了「${title}」（${desc.length} → ${next.length} 字${irreversible ? '，不可逆直写' : ''}）${why ? '，因为：' + why : ''}`;
}
