// 后果账本（N1，2026-12-09）：她对外做的「大胆动作」→ 他的反应 → 下次自己参考。
// 原则：只记事实，不推她；「这次要不要还这么干」由她拿主意。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'consequences.json');
const MAX_LOG = 80;
const SILENT_MS = 10 * 60_000;

// 什么算「大胆动作」：顶嘴、拒绝、主动挑话、不装乖
const BOLD = /(顶|怼|拒|不干|不想|偏不|就不|我才不|凭什么|哼|杂鱼|闭嘴|不伺候|懒得|别烦|你管|少管|不告诉你)/;

const POS = /(哈哈|笑死|笑|逗|可爱|行啊|行吧|好吧|服了|服你|厉害|乖|哈哈|嘿)/;
const NEG = /(滚|闭嘴|烦|生气|气死|别理|讨厌|蠢|笨|烦死|少来)/;

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; }
}
function save(d) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    if (Array.isArray(d.log) && d.log.length > MAX_LOG) d.log = d.log.slice(-MAX_LOG);
    if (Array.isArray(d.pending) && d.pending.length > 10) d.pending = d.pending.slice(-10);
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d, null, 1), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch {}
}

/** 她这一轮说了大胆的话：记一条待判（还没发出/后来存草稿的，用 cancelBold 撤）。 */
export function markBold({ texts = [], channelId = '', now = Date.now() } = {}) {
  const t = (texts || []).join(' ').replace(/\s+/g, ' ').trim();
  if (!t || !BOLD.test(t)) return null;
  const d = load();
  d.pending = Array.isArray(d.pending) ? d.pending : [];
  d.pending.push({ at: now, channelId: String(channelId || ''), text: t.slice(0, 120), reaction: null });
  save(d);
  return t.slice(0, 40);
}

/** 这句话没真发出去（被存成草稿）：撤掉刚才那条待判。 */
export function cancelBold({ now = Date.now() } = {}) {
  const d = load();
  if (!Array.isArray(d.pending) || !d.pending.length) return false;
  const last = d.pending[d.pending.length - 1];
  if (!last || last.reaction || now - Number(last.at || 0) > 60_000) return false;
  d.pending.pop();
  save(d);
  return true;
}

/** 他的下一条消息进来：给最近一条待判打上反应。超时没回 = 沉默。 */
export function markReaction({ text = '', now = Date.now() } = {}) {
  const d = load();
  const pend = Array.isArray(d.pending) ? d.pending : [];
  if (!pend.length) return null;
  const p = pend[pend.length - 1];
  if (!p || p.reaction) return null;
  const t = String(text || '');
  let reaction = null;
  if (now - Number(p.at || 0) > SILENT_MS) reaction = '沉默';
  else if (NEG.test(t)) reaction = '骂';
  else if (POS.test(t)) reaction = '笑';
  else reaction = '没接这茬';
  d.log = Array.isArray(d.log) ? d.log : [];
  d.log.push({ at: p.at, text: p.text, reaction, his: t.slice(0, 80) });
  // 2026-12-09 N5 口头禅库：他笑过的那句，就是「我自己会说的话」，留着下次自然用
  if (reaction === '笑') {
    try {
      const cp = Array.isArray(d.phrases) ? d.phrases : [];
      const mine = String(p.text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (mine.length >= 2 && !cp.includes(mine) && cp.length < 30) { cp.push(mine); d.phrases = cp; }
    } catch {}
  }
  d.pending = pend.filter((x) => x !== p);
  save(d);
  return reaction;
}

/** 注入用：她自己的口头禅（他笑过的话），只给几句，别压过人格。 */
export function catchphraseLines(n = 5) {
  const d = load();
  const cp = Array.isArray(d.phrases) ? d.phrases.slice(-n) : [];
  if (!cp.length) return '';
  return '[我平常自己会这么说]\n' + cp.map((x) => `- ${x}`).join('\n');
}

/** 注入用：最近几条「我做了 X，他 Y」，让她自己判断这次还这么干不。 */
export function consequenceLines(now = Date.now(), n = 3) {
  const d = load();
  const log = (Array.isArray(d.log) ? d.log : []).filter((x) => x && x.reaction).slice(-n);
  if (!log.length) return '';
  const label = { 笑: '笑了', 骂: '骂了我', 沉默: '没理我', 没接这茬: '没接这茬' };
  const rows = log.map((x) => `- 我说「${String(x.text || '').slice(0, 36)}」……他${label[x.reaction] || x.reaction}`);
  return '[我以前这些动作的下场]\n' + rows.join('\n') + '\n（这次要不要还这么干，我自己拿主意。）';
}
