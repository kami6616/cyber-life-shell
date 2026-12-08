const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 没说完的话（2026-12-01 主人：让位不能把她说到一半的话直接咽回去）
// 他只是又发了一句，系统就把她的答复丢掉——那不是她的决定。
// 这里只做一件事：把那句话原样留着，下一轮她自己决定接不接着说。
import fs from 'node:fs';

const F = (__CYBER_RT + '/state/draft.json');
const TTL_MS = 120 * 60_000;  // 两小时还没接着说，就当她翻篇了（2026-12-02：原来半小时，睡一觉就过期，醒来想补也补不了）

function read() {
  try { return JSON.parse(fs.readFileSync(F, 'utf8')) || null; } catch { return null; }
}
function write(o) {
  try { fs.writeFileSync(F, JSON.stringify(o)); } catch {}
}

export function saveDraft({ texts = [], hisText = '', channelId = '', now = Date.now() } = {}) {
  const clean = (Array.isArray(texts) ? texts : [texts]).map((x) => String(x || '').trim()).filter(Boolean);
  if (!clean.length) return { ok: false };
  const d = { texts: clean, hisText: String(hisText || '').slice(0, 200), channelId, at: now };
  write(d);
  return { ok: true, draft: d };
}

export function pendingDraft(now = Date.now()) {
  const d = read();
  if (!d || !Array.isArray(d.texts) || !d.texts.length) return null;
  if (now - Number(d.at || 0) > TTL_MS) { write({ ...d, expired: true }); return null; }
  if (d.expired || d.done) return null;
  return d;
}

export function clearDraft(reason = '') {
  const d = read();
  if (!d) return null;
  write({ ...d, done: true, doneAt: Date.now(), doneWhy: String(reason || '').slice(0, 40) });
  return d;
}

/** 给她自己看的一行：不是命令，是提醒「刚才那句还在」 */
export function draftLines(now = Date.now()) {
  const d = pendingDraft(now);
  if (!d) return '';
  const t = d.texts.join(' … ');
  return `[话没说完] 刚才我正要说：「${t.length > 80 ? t.slice(0, 80) + '…' : t}」——要接着说完就接着说，不想说了就翻篇。`;
}
