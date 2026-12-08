// 工作记忆：眼前这几分钟是真的清楚，再久一点就只剩个大概，更久就没了。
// 不删数据，只决定「这一轮给她看多少」——跟人一样，不是录像回放。

const MIN = 60_000;

export const WM = {
  fullMs: 6 * MIN, // 6 分钟内：原话都在眼前
  blurMs: 45 * MIN, // 6~45 分钟：只剩前半句和轮廓
  maxFull: 6,
  maxBlur: 4,
};

function cut(t, n) {
  const s = String(t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** 把 turns 分成「还在眼前」「有点糊了」两摞 */
export function splitWorking(turns, { now = Date.now(), cfg = WM } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const full = [];
  const blur = [];
  for (const t of list) {
    const at = Number(t?.at || 0);
    if (!at) continue;
    const age = now - at;
    if (age <= cfg.fullMs) full.push(t);
    else if (age <= cfg.blurMs) blur.push(t);
    // 更老的：不进眼前，也不糊着——交给摘要（context.summary）
  }
  return {
    full: full.slice(-cfg.maxFull),
    blur: blur.slice(-cfg.maxBlur),
  };
}

/** 提示词里那两段 */
export function workingLines(turns, { now = Date.now(), cfg = WM } = {}) {
  const { full, blur } = splitWorking(turns, { now, cfg });
  const lines = [];
  if (full.length > 0) {
    lines.push('[还在眼前的（刚才这几分钟，原话都记着）]');
    for (const t of full) lines.push(`${t.role === 'me' ? '我' : '他'}：${cut(t.text, 160)}`);
  }
  if (blur.length > 0) {
    lines.push('');
    lines.push('[有点糊了（更早一点说的，只剩个大概）]');
    for (const t of blur) lines.push(`${t.role === 'me' ? '我' : '他'}：${cut(t.text, 24)}…`);
    lines.push('（这些我记不清原话，别当成刚说的接着聊；真要用到就问一句。）');
  }
  return lines;
}

/** 隔了多久：用来决定「要不要问一句『刚才说到哪』」 */
export function gapMinutes(turns, now = Date.now()) {
  const last = (Array.isArray(turns) ? turns : []).reduce((a, t) => Math.max(a, Number(t?.at || 0)), 0);
  return last === 0 ? 9999 : Math.round((now - last) / MIN);
}
