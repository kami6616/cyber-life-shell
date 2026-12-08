// 说话的节奏：句子怎么拆成一条一条，条与条之间停多久（2026-12-06 校准真人手感）
// 真人聊 QQ/抖音：单泡短（6~24 字）、一般 1~2 条（最多 3 条）、首条快出、泡与泡之间按真实手机打字速度留呼吸感。
export const PACE = {
  cpsMin: 6,
  cpsMax: 10,
  firstMin: 350,
  firstMax: 850,
  minDelay: 1200,
  maxDelay: 4200,
  thinkMin: 900,
  thinkMax: 1800,
  longPauseRate: 0.12,
  longPauseMin: 2200,
  longPauseMax: 3800,
  totalCapMs: 14000,
  maxBubbles: 3,
};

const SENT_RE = /[^。！？!?…；;\n]+[。！？!?…；;]*/g;
const THINK_RE = /嗯|其实|不知道|可能|要不|我是说|说实话|想想|算了|…|\.\.\./;

/** 把一个段落切成短句气泡：超过 24 字按句末/空格/逗号自然切开，太碎的并到上一句 */
export function sentencesOf(para) {
  const p = String(para || '').trim();
  if (!p) return [];
  if ([...p].length <= 24) return [p];
  let parts = (p.match(SENT_RE) || [p]).map((s) => s.trim()).filter(Boolean);
  // 若因为没写句号（用空格或逗号连接）仍超 24 字，再按空格/逗号细切
  const refined = [];
  for (const seg of parts) {
    if ([...seg].length <= 24) {
      refined.push(seg);
      continue;
    }
    const subs = seg.split(/(?:\s+|[，,])/).map((x) => x.trim()).filter(Boolean);
    let cur = '';
    for (const sub of subs) {
      const next = cur ? cur + '，' + sub : sub;
      if ([...next].length > 24 && cur) {
        refined.push(cur);
        cur = sub;
      } else {
        cur = next;
      }
    }
    if (cur) refined.push(cur);
  }
  const out = [];
  for (const s of refined) {
    if (out.length && [...s].length <= 4 && [...out[out.length - 1]].length + [...s].length <= 24) {
      out[out.length - 1] += ' ' + s;
    } else {
      out.push(s);
    }
  }
  return out;
}

/** splitReply 给的段落 → 真正要发的一条一条。最多 3 条，防止刷屏话密 */
export function bubblesOf(texts, { bias = null } = {}) {
  const cap = Math.max(1, Math.min(PACE.maxBubbles, Number(bias?.bubbles ?? PACE.maxBubbles)));
  const out = [];
  for (const t of Array.isArray(texts) ? texts : []) {
    for (const s of sentencesOf(t)) {
      if (s) out.push(s);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/** 每条之前停多久（ms）：首条快出，后续按真人手速（6~10 字/秒）自然留呼吸停顿 */
export function pacePlan(bubbles, { bias = null } = {}) {
  const rawCps = Number(bias?.cps || 0);
  const cps = rawCps >= 4 && rawCps <= 14 ? rawCps : (PACE.cpsMin + Math.random() * (PACE.cpsMax - PACE.cpsMin));
  const thinkP = Number(bias?.think ?? 0.35);
  const dazeP = Number(bias?.daze ?? PACE.longPauseRate);
  const delays = [];
  let total = 0;
  for (let i = 0; i < bubbles.length; i += 1) {
    const b = bubbles[i];
    let d;
    if (i === 0) {
      d = PACE.firstMin + Math.random() * (PACE.firstMax - PACE.firstMin);
    } else {
      const chars = [...b].length;
      // 模拟「想半秒 + 按字数敲键盘」的真实节奏
      d = 550 + (chars / cps) * 1000 + Math.random() * 450;
      if (THINK_RE.test(b) && Math.random() < Math.max(0.2, thinkP)) {
        d += PACE.thinkMin + Math.random() * (PACE.thinkMax - PACE.thinkMin);
      }
      if (Math.random() < dazeP) d += PACE.longPauseMin + Math.random() * (PACE.longPauseMax - PACE.longPauseMin);
      d = Math.max(PACE.minDelay, Math.min(PACE.maxDelay, d));
    }
    if (total + d > PACE.totalCapMs) d = Math.max(400, PACE.totalCapMs - total);
    total += d;
    delays.push(Math.round(d));
  }
  return { delays, cps: Math.round(cps) };
}
