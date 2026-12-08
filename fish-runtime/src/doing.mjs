// 「这一拍到底要花多久」——以前一拍只是「挑一件事、做一下、立刻定下一拍」，
// 于是她永远在「想完就没了、手上空着、事推到下回」。2026-11-27 他点出来的就是这个。
// 现在一拍 = 一件事 + 给它一段时间：
//   startDoing(这一拍干什么，预计多久) → 期间 state.doing 占着钟（面板能看见「正在做，第几分钟」）
//   → 做完了 endDoing(结果) → 然后才定下一拍。
// 时间是她的预算，不是我们的节拍器：想多做一会儿就多做，提前做完就提前收。
// 2026-11-30 主人：「一次动手就该占住 30~60 分钟，中途不换事，做完才结算」。
// 原来的 4~10 分钟本身就在鼓励碎片化：装不下一件真事（发一条图文要 40 秒起步 + 等页面）。
const SPAN = {
  browse: [35, 60],
  follow: [30, 55],
  think: [25, 45],
  make: [40, 75],
  learn: [30, 55],
  social: [20, 40],
  admin: [30, 50],
  speak: [6, 15],
  free: [20, 40],
  rest: [45, 90],
  nothing: [45, 90],
};

// 2026-12-01 主人：「把拍子这个概念直接剔除」。
// 以前每件事先给她排一段「计划 N 分钟」，做十几秒就收手，日志里全是
// 「打算花 31 分钟」「实际做了 0 分钟」——看着像在给自己打卡。
// 现在没有时长这回事：一件事做完了就完了，下一件马上开始。
export function spanFor(kind, now = Date.now()) {
  return 0;
}

export function startDoing(st, { kind, topic, minutes, now = Date.now(), goal = '' }) {
  if (!st) return null;
  const d = {
    kind: String(kind || ''),
    topic: String(topic || '').slice(0, 80),
    goal: String(goal || '').slice(0, 80),
    startedAt: now,
    until: now,
    minutes: 0,
  };
  st.doing = d;
  return d;
}

export function endDoing(st, { result = '', now = Date.now() } = {}) {
  if (!st) return null;
  const d = st.doing;
  st.doing = null;
  if (!d || !d.startedAt) return null;
  const actual = Math.max(0, Math.round((now - Number(d.startedAt)) / 60_000));
  st.lastDoing = {
    kind: d.kind,
    topic: d.topic,
    planned: Number(d.minutes) || 0,
    actual,
    result: String(result || '').slice(0, 120),
    at: now,
  };
  return st.lastDoing;
}

export function doingMinutes(st, now = Date.now()) {
  const d = st?.doing;
  if (!d || !d.startedAt) return 0;
  return Math.max(0, Math.round((now - Number(d.startedAt)) / 60_000));
}

export function doingLine(st, now = Date.now()) {
  const d = st?.doing;
  if (!d || !d.topic) return '';
  // 2026-11-30：不报「已经做了 N 分钟 / 估 M 分钟」——时间感用话说，别报秒表。
  const m = doingMinutes(st, now);
  const howLong = m >= 30 ? '好一会儿了' : m >= 12 ? '一阵子了' : '刚上手';
  return '[手上这件事] ' + d.topic + '（' + howLong + '）。做没做完我自己收，不用等谁问。';
}
