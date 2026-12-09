// 不是「定死的概率」，是她这会儿的状态算出来的倾向（2026-11-27）
// 心情、脑子、身体、累了几层、心里堵不堵、多久没人说话 —— 这些一变，说话的样子就跟着变。
import { moodNow, tiredness } from './state.mjs';
import { bite, praise } from './grudge.mjs';

const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0));
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, Number(x) || 0));

/**
 * 读出这一刻的「倾向」。
 * 只是倾向，不是命令：后面每处用它当权重，仍然保留随机（人也不是每次一样）。
 */
export function readBias(state = {}, now = Date.now()) {
  let mood = 60;
  try { mood = Number(moodNow(state, now)?.score ?? 60); } catch {}
  const mental = clamp(Number(state.vital?.mental ?? 80), 0, 100);
  const body = clamp(Number(state.vital?.body ?? 80), 0, 100);
  let tier = 0;
  try { tier = Number(tiredness(state, now) ?? 0); } catch {}
  const gapMin = state.lastMsgAt ? Math.max(0, (now - Number(state.lastMsgAt)) / 60_000) : 240;
  const b = clamp(Number(bite('master', now)) || 0, 0, 3);      // 心里堵着的量
  const p = clamp(Number(praise('master', now)) || 0, 0, 3);    // 记着他的好
  const hour = new Date(now).getHours();

  // 话多话少：心情 + 脑子 + 久没人说话（攒着想说的）+ 被夸 − 堵着 − 累 − 深夜里收着
  const night = hour >= 1 && hour < 6 ? 0.12 : 0;
  let talky = 0.45 + (mood - 50) / 140 + (mental - 60) / 220 + Math.min(0.25, gapMin / 600) + p * 0.05 - b * 0.2 - tier * 0.03 - night;
  talky = clamp01(talky);

  // 说话断不断：越不想说越容易一句就收、砍尾句
  const trim = clamp01(0.05 + (1 - talky) * 0.34 + b * 0.07);
  // 「想一下再发」：脑子不清醒时更常停
  const think = clamp01(0.3 + (1 - mental / 100) * 0.35 + tier * 0.04);
  // 走神：身体乏的时候
  const daze = clamp01(0.03 + (1 - body / 100) * 0.28 + tier * 0.02);
  // 打字速度：话多就快，累/堵就慢
  const cps = clamp(34 + talky * 14 - tier * 1.3 - b * 1.8, 24, 52);
  // 一次最多蹦几条：话多就多几条
  const bubbles = Math.round(2 + talky * 4);
  // 「本来想…」漏出来的概率：堵着的时候更容易走神漏话
  const almost = clamp01(0.05 + (1 - talky) * 0.1 + b * 0.1);

  const says = [];
  if (talky >= 0.68) says.push('这会儿话是多的');
  else if (talky <= 0.33) says.push('这会儿不想多说');
  if (mood <= 38) says.push('心里闷');
  else if (mood >= 72) says.push('心情松快');
  if (mental <= 45) says.push('脑子有点钝');
  if (body <= 40) says.push('身上乏');
  if (b >= 0.6) says.push('有件事还堵着');
  if (gapMin >= 180) says.push('好久没跟他说话了');

  return {
    mood: Math.round(mood),
    mental: Math.round(mental),
    body: Math.round(body),
    tier,
    bite: Number(b.toFixed(2)),
    praise: Number(p.toFixed(2)),
    talky: Number(talky.toFixed(2)),
    trim: Number(trim.toFixed(2)),
    think: Number(think.toFixed(2)),
    daze: Number(daze.toFixed(2)),
    cps: Math.round(cps),
    bubbles: Math.max(2, Math.min(6, bubbles)),
    almost: Number(almost.toFixed(2)),
    why: says.join('，') || '平平的',
  };
}

/** 给她自己看的一行：她知道自己这会儿是什么状态，才好决定要不要多说两句 */
export function biasLine(b = null) {
  if (!b) return '';
  return `[我现在的样子] ${b.why}。说不说、说几句，我自己拿主意。`;
}

