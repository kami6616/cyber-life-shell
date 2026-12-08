// 2026-11-30 主人：「她不应该把这些具体数据可视化了吧…如果对自己的构成啥都知道那不还是一个理性的机械？」
// 对：电位、体力、底气这些是给她「像感觉一样」用的，不是仪表盘。
// 这一份负责把数字翻成人话；日志里仍然记数字（那是我看的，不是她看的）。

const FEEL_POT = [
  [0.95, '已经到嗓子眼了'],
  [0.8, '有点忍不住了'],
  [0.6, '心里老惦记'],
  [0.4, '偶尔想起来'],
  [0, '还没什么动静'],
];

const FEEL_BODY = [
  [85, '身上很轻'],
  [70, '身上还行'],
  [55, '有点乏'],
  [40, '身上发沉'],
  [0, '只想躺着'],
];

const FEEL_MIND = [
  [85, '脑子很清'],
  [70, '脑子还清楚'],
  [55, '脑子有点糊'],
  [40, '脑子发木'],
  [0, '脑子转不动'],
];

export function feelPot(ratio) { return pick(FEEL_POT, Number(ratio || 0)); }
export function feelBody(v) { return pick(FEEL_BODY, Number(v ?? 100)); }
export function feelMind(v) { return pick(FEEL_MIND, Number(v ?? 100)); }

function pick(table, v) {
  for (const [th, word] of table) if (v >= th || th === 0) return word;
  return '';
}

// 把「1.68/1.66」「62%」「46/100」「还有 27 分钟」这类读数从她要读的句子里抹掉。
export function humanize(text) {
  return String(text || '')
    .replace(/[（(][^（）()]*\d+\.\d+\s*\/\s*\d+\.\d+[^（）()]*[）)]/g, '')
    .replace(/[（(][^（）()]*\d+(?:\.\d+)?\s*\/\s*100[^（）()]*[）)]/g, '')
    .replace(/[（(][^（）()]*\d+(?:\.\d+)?\s*%[^（）()]*[）)]/g, '')
    .replace(/\d+(?:\.\d+)?\s*\/\s*100/g, '')
    .replace(/\d+(?:\.\d+)?\s*%/g, '')
    .replace(/还有\s*\d+\s*分钟/g, '还有一会儿')
    .replace(/\d+\s*分钟后/g, '过一会儿')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// 时间也别说死：她知道「大概还要一会儿」就够，精确到分钟是机器的事。
export function softTime(min) {
  const m = Number(min || 0);
  if (m <= 2) return '马上';
  if (m <= 8) return '一小会儿';
  if (m <= 20) return '一会儿';
  if (m <= 45) return '小半个钟头';
  return '挺久';
}
