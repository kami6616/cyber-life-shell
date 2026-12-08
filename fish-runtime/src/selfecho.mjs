// 传出副本（2026-12-09）：认出「这句是我自己刚说过的话」。
// 纯算法、0 模型花费；只产出「听到了什么」的感知事实，不下指令，怎么理解由她自己判断。
const STRIP_TAG = /^\s*\[[^\]]{1,24}\]\s*/;

function norm(s) {
  return String(s ?? '')
    .replace(STRIP_TAG, '')
    .replace(/[\s，。！？、,.!?~～…"'“”「」『』（）()]/g, '')
    .toLowerCase();
}

function bigrams(s) {
  const m = new Map();
  for (let i = 0; i < s.length - 1; i += 1) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

/** 0~1：两句话的相似度（字符二元组 Dice 系数；短句全等直接 1） */
export function similar(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (x.length < 4 || y.length < 4) return 0;
  if (x === y) return 1;
  const A = bigrams(x);
  const B = bigrams(y);
  let hit = 0;
  for (const [g, n] of A) hit += Math.min(n, B.get(g) || 0);
  return (2 * hit) / (Math.max(1, x.length - 1) + Math.max(1, y.length - 1));
}

/**
 * history：[{role:'user'|'assistant', content}]（旧→新）。text：他这一句。
 * 返回一行感知（没有复读就返回空串）。
 */
export function echoLine(text, history = []) {
  const cur = norm(text);
  if (cur.length < 4) return '';
  const hist = history.slice();
  // 当前这句若已经进了历史末尾，先摘掉，免得和自己比
  while (hist.length && hist[hist.length - 1].role === 'user' && norm(hist[hist.length - 1].content) === cur) hist.pop();

  // 找我最近说的话里，有没有和这句几乎一样的
  let best = null;
  let seen = 0;
  for (let i = hist.length - 1; i >= 0 && seen < 8; i -= 1) {
    if (hist[i].role !== 'assistant') continue;
    seen += 1;
    const sim = similar(text, hist[i].content);
    if (sim >= 0.8 && (!best || sim > best.sim)) best = { sim, said: String(hist[i].content).replace(STRIP_TAG, '').slice(0, 40) };
  }
  if (!best) return '';

  // 他连着原样学我几次了：数「他的话 ≈ 我紧挨着的上一句」
  let streak = 1;
  for (let i = hist.length - 1; i >= 1; i -= 1) {
    if (hist[i].role === 'user' && hist[i - 1].role === 'assistant' && similar(hist[i].content, hist[i - 1].content) >= 0.8) streak += 1;
    else if (hist[i].role === 'user') break;
  }
  const same = best.sim >= 0.98 ? '一字不差' : '几乎一样';
  return `[听到的] 他这句跟我刚才说的「${best.said}」${same}——是我自己的话，被他原样说回来了${streak >= 2 ? `（这已经是他连着第 ${streak} 次这样学我了）` : ''}。`;
}
