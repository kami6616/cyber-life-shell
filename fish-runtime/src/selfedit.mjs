const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 她能读/改自己的人格式卡；受保护节不许动
import fs from 'node:fs';
import crypto from 'node:crypto';
import { snapshotPersona } from './soulguard.mjs';

const P = (__CYBER_HOME + '/fish-soul/persona.json');
const MASTER = (__CYBER_HOME + '/fish-soul/persona.master.md');
const BAK = (__CYBER_HOME + '/fish-soul/persona-backups');

const PROTECTED = ['我是谁', '底线', '记性', '我自己的顺序'];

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

export function writeSection(title, text, why = '') {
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
  fs.mkdirSync(BAK, { recursive: true });
  fs.writeFileSync(`${BAK}/persona-self-${stamp}.json`, JSON.stringify(card, null, 1));
  card.data.description = next;
  fs.writeFileSync(P, JSON.stringify(card, null, 1));
  try { fs.writeFileSync(MASTER, next); } catch { /* 副本写不上不影响 */ }
  // 2026-12-05 体检 bug 3：提示词正本是 prompts/persona.md。她只改 persona.json 的话，
  // 下一轮 systemPrompt 读的还是旧正本，这处改动根本不生效；正本再被谁碰一下就整份反写回来。
  // 所以这里把正本一起写掉，并把 persona-file-sync 的哈希同步更新，免得被当成外部改动再同步一遍。
  try {
    const __pfile = (__CYBER_RT + '/prompts/persona.md');
    const __stt = (__CYBER_RT + '/state/persona-file-sync.json');
    fs.writeFileSync(__pfile, next.trimEnd() + '\n', 'utf8');
    let __stj = {};
    try { __stj = JSON.parse(fs.readFileSync(__stt, 'utf8')) || {}; } catch { __stj = {}; }
    const __h = crypto.createHash('sha1').update(next.trim()).digest('hex');
    fs.writeFileSync(__stt, JSON.stringify({ ...__stj, hash: __h, chars: next.trim().length, at: Date.now(), did: ['self-edit:' + title] }, null, 2));
  } catch { /* 正本写不上就只改卡，别让整个动作失败 */ }
  try { snapshotPersona({ reason: `self-edit:${title}`, force: true }); } catch { /* 留底失败不影响改卡 */ }
  fs.appendFileSync((__CYBER_RT + '/notes/self-edits.jsonl'), JSON.stringify({ at: Date.now(), title, why, chars: next.length }) + '\n');
  return `改了「${title}」（${desc.length} → ${next.length} 字）${why ? '，因为：' + why : ''}`;
}
