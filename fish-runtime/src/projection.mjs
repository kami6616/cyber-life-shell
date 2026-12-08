// 决定前那一眼：这件事想起来是什么味道（历史心情）、外面的回音怎么读（平台反馈）、
// 以及几个脑区对这件打算摇不摇头。
// 不改她的选择，只把这三样摆到眼前；她看完了怎么定，是她的事。

import { openDb } from './memory.mjs';
import { loadEcho } from './echo.mjs';
import { ask, brainReady } from './brain/client.mjs';

const KIND_NAMES = {
  make: '写东西',
  browse: '刷视频',
  draw: '画图',
  speak: '开口说话',
  chat: '跟他聊',
  social: '在外头接话',
  publish: '发出去',
  learn: '学东西',
  think: '想事',
  admin: '收拾自己',
  rest: '歇着',
  nothing: '什么都不干'
};

function words(text) {
  return String(text || '')
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8);
}

// 同类的事，上回做完心情往哪走
export function moodByKind(kind, { db = null, days = 120, now = Date.now() } = {}) {
  const d = db || openDb({ write: false });
  const since = now - days * 86400_000;
  const out = { kind, n: 0, avg: 0, worst: 0, best: 0 };
  try {
    const rows = d
      .prepare('SELECT mood_delta FROM drive_run WHERE kind=? AND mood_delta IS NOT NULL AND ended_at>? LIMIT 200')
      .all(String(kind), since);
    const vals = rows.map((r) => Number(r.mood_delta) || 0);
    if (vals.length) {
      out.n = vals.length;
      out.avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      out.worst = Math.min(...vals);
      out.best = Math.max(...vals);
    }
  } catch {}
  try {
    const rows = d
      .prepare("SELECT delta FROM mood_event WHERE kind='done' AND at>? LIMIT 200")
      .all(since);
    if (rows.length) {
      const vals = rows.map((r) => Number(r.delta) || 0);
      out.n = Math.max(out.n, vals.length);
      out.avg = (out.avg * out.n + vals.reduce((a, b) => a + b, 0)) / (out.n + vals.length || 1);
    }
  } catch {}
  return out;
}

// 提到这件事时，心里是什么味道（按字面相近的旧事）
export function moodAbout(topic, { db = null, days = 200, now = Date.now() } = {}) {
  const d = db || openDb({ write: false });
  const ws = words(topic);
  if (!ws.length) return null;
  const since = now - days * 86400_000;
  const like = ws.map(() => 'detail LIKE ?').join(' OR ');
  let rows = [];
  try {
    rows = d
      .prepare(`SELECT detail, feel, delta, at FROM mood_event WHERE at>? AND (${like}) ORDER BY at DESC LIMIT 12`)
      .all(since, ...ws.map((w) => `%${w}%`));
  } catch {
    return null;
  }
  if (!rows.length) return null;
  const avg = rows.reduce((a, r) => a + (Number(r.delta) || 0), 0) / rows.length;
  const feels = [...new Set(rows.map((r) => String(r.feel || '')).filter(Boolean))].slice(0, 3);
  const last = rows[0];
  return { n: rows.length, avg, feels, last: { feel: last.feel, delta: last.delta, at: last.at } };
}

// 决定前给她看的一句
export function moodLine(topic = '', kind = '') {
  const parts = [];
  if (topic) {
    const about = moodAbout(topic);
    if (about) {
      const dir = about.avg > 0.5 ? '心里是松的' : about.avg < -0.5 ? '有点压' : '不冷不热';
      parts.push(`一想到「${String(topic).slice(0, 24)}」，${dir}（${about.n} 次，平均 ${about.avg > 0 ? '+' : ''}${about.avg.toFixed(1)}）`);
    }
  }
  if (kind) {
    const k = moodByKind(kind);
    if (k.n >= 3) {
      const dir = k.avg > 1 ? '做完人轻一点' : k.avg < -1 ? '做完反倒更沉' : '做完也那样';
      parts.push(`这类事（${KIND_NAMES[kind] || kind}）${dir}（${k.n} 次，平均 ${k.avg > 0 ? '+' : ''}${k.avg.toFixed(1)}）`);
    }
  }
  if (!parts.length) return '';
  return `[这件事想起来是什么味道]\n${parts.join('；')}。`;
}

// 外面的回音：不是数字，是「值不值得接着这么做」
export function feedbackLine() {
  let e = null;
  try {
    e = loadEcho();
  } catch {
    return '';
  }
  if (!e) return '';
  const score = Number(e.feedScore || 0);
  const last = e.lastDelta || null;
  if (!e.posts || !e.posts.length) return '';
  const bits = [];
  if (Number.isFinite(score) && Math.abs(score) > 0.02) {
    bits.push(score > 0.3 ? '最近发出去的东西有人接，可以顺着这个路子再试' : score < -0.2 ? '最近发出去的，看的人比上回少；先别按老套路再发一条' : '外头反应一般，没什么水花');
  }
  if (last && (last.likes || last.comments)) {
    bits.push(`上一回多了 ${Number(last.likes) || 0} 个赞、${Number(last.comments) || 0} 条评论`);
  }
  if (!bits.length) return '';
  return `[外面的回音]\n${bits.join('；')}。`;
}

// 几个脑区对这件打算的读数（不在跑就返回 null）
export async function regionRead(topic = '', kind = '', { timeoutMs = 1200 } = {}) {
  if (typeof brainReady !== 'function') return null;
  try {
    if (!brainReady()) return null;
  } catch {
    return null;
  }
  const payload = { text: String(topic || kind).slice(0, 200), topic: String(topic || '').slice(0, 200), kind: String(kind || '') };
  const jobs = [
    ['pfc', 'plan', payload],
    ['acc', 'plan', payload],
    ['hypothalamus', 'plan', payload]
  ];
  const guard = new Promise((res) => {
    const t = setTimeout(() => res([]), Math.max(600, timeoutMs + 400));
    if (t && typeof t.unref === 'function') t.unref();
  });
  const got = await Promise.race([
    Promise.all(
      jobs.map(async ([to, k, p]) => {
        try {
          const r = await ask(to, k, p, timeoutMs);
          return { to, ok: !!r?.ok, ...(r || {}) };
        } catch {
          return null;
        }
      })
    ),
    guard
  ]);
  const live = got.filter((x) => x && x.ok);
  if (!live.length) return null;
  const scores = live.map((x) => Number(x.score)).filter((n) => Number.isFinite(n));
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const notes = live.map((x) => String(x.why || x.note || '').trim()).filter(Boolean).slice(0, 2);
  return { avg, n: live.length, notes };
}

export function regionLine(r) {
  if (!r || r.avg == null) return '';
  const head = r.avg >= 0.6 ? '几个脑区都点头' : r.avg <= 0.35 ? '几个脑区都不太想干' : '脑区没什么意见';
  const why = r.notes.length ? `（${r.notes.join('；')}）` : '';
  return `[脑区这会儿的看法]\n${head}${why}。`;
}
