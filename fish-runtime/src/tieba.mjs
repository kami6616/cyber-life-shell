import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 贴吧（2026-11-30）：从 dsh-tieba-dive 扒出来的，直接打贴吧的网页/APP 接口。
// 登录态还是她原来那份 cookie（${__CYBER_HOME}\.dsh\tieba-duty\cookie.txt，就是 ${__CYBER_HOME} 那个 junction）。
import { logLine } from './config.mjs';

const V = 'file:///${__CYBER_RT}/src/vendor/tieba.js';
let mod = null;
async function T() {
  if (!mod) mod = await import(V);
  return mod;
}

function errText(e) {
  const code = e?.code;
  if (code === 'BLOCKED') return '被百度安全验证拦了（要过一次滑块）：' + String(e?.message || '').slice(0, 120);
  if (code === 'COOLDOWN') return '风控熔断里：' + String(e?.message || '').slice(0, 120);
  if (code === 'NOT_LOGIN') return 'BDUSS 过期了，要重新贴一次';
  return String(e?.message || e || '不知道哪儿不对').slice(0, 200);
}

/** 熔断状态：还剩几分钟、上次撞的是什么。她问「贴吧怎么刷不了」时看这个。 */
export async function tiebaCooldown() {
  try {
    const t = await T();
    const C = await import('file:///${__CYBER_RT}/src/vendor/cooldown.mjs');
    const c = C.readCooldown();
    return { ok: true, active: !!c.active, minutes: c.active ? Math.ceil((c.until - Date.now()) / 60000) : 0, reason: c.reason || '', gapMs: t.getGap?.() ?? null };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

/** 她/我手动解除熔断（真过完验证之后用） */
export async function tiebaClearCooldown() {
  try {
    const C = await import('file:///${__CYBER_RT}/src/vendor/cooldown.mjs');
    C.clearCooldown();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaState() {
  try {
    const t = await T();
    const w = await t.whoami();
    const C = await import('file:///${__CYBER_RT}/src/vendor/cooldown.mjs');
    const c = C.readCooldown();
    return {
      ok: true,
      loggedIn: !!w.loggedIn,
      cookieFile: w.cookieFile,
      cooldown: { active: !!c.active, minutes: c.active ? Math.ceil((c.until - Date.now()) / 60000) : 0, reason: c.reason || '' },
      gapMs: t.getGap?.() ?? null,
    };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaList(kw, { pages = 1 } = {}) {
  try {
    const t = await T();
    const r = await t.listBar(String(kw || '').trim(), { pn: 0 });
    const threads = (r.threads || []).map((x) => ({
      tid: x.id, title: x.title, reply: x.reply || '',
    }));
    let more = [];
    for (let p = 1; p < Math.max(1, Number(pages) || 1); p++) {
      try {
        const r2 = await t.listBar(String(kw).trim(), { pn: p });
        more = more.concat((r2.threads || []).map((x) => ({ tid: x.id, title: x.title, reply: x.reply || '' })));
      } catch { break; }
    }
    return { ok: true, kw: r.kw || kw, fid: r.fid || '', threads: threads.concat(more) };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaThread(tid, { limit = 20 } = {}) {
  try {
    const t = await T();
    const id = String(tid || '').trim();
    if (!/^\d+$/.test(id)) return { ok: false, error: '帖子 id 不对（要那一串数字）' };
    let title = '';
    try {
      const r = await t.readThread(id);
      title = r?.title || '';
    } catch { /* 标题拿不到不影响读楼 */ }
    const floors = await t.hotReplies(id, { rn: 30, withComments: true });
    const list = (floors || []).slice(0, Math.max(1, Math.min(60, Number(limit) || 20))).map((f) => ({
      floor: f.floor, author: f.authorId, likes: f.likes || 0, replies: f.replies || 0, text: String(f.text || '').slice(0, 300),
    }));
    return { ok: true, tid: id, title, count: list.length, floors: list };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaReply(kw, tid, content) {
  try {
    const t = await T();
    const text = String(content || '').trim();
    if (text.length < 4) return { ok: false, error: '太短了，至少写四个字' };
    if (text.length > 400) return { ok: false, error: '太长了，压到 400 字以内' };
    // 2026-12-02：vendor 里 reply 收的是一个对象 {kw,tid,content}，原来按位置传三个字符串，
    // 解构出来全是 undefined，于是永远报「回复太短」——不是她写得短，是根本没送进去。
    const r = await t.reply({ kw: String(kw || '').trim(), tid: String(tid || '').trim(), content: text });
    logLine({ mode: 'tieba', action: 'reply', kw, tid, chars: text.length });
    return { ok: true, kw, tid, said: text.slice(0, 60), raw: String(r || '').slice(0, 120) };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaSign(kw) {
  const one = String(kw || '').trim();
  // 2026-12-02：不给吧名就是「签我关注的这几个」。
  //   她那天没给吧名、默认去签 deepseek，回的是「您还未加入此吧」，
  //   她以为登录掉了，跟主人说「要我重新贴凭据」——其实登录好好的，只是没关注那个吧。
  if (!one) {
    try {
      const f = await tiebaFollowed();
      const list = (f.forums || []).slice(0, 15);
      if (!list.length) return { ok: false, error: '一个吧都没关注，没得签' };
      const done = [];
      for (const k of list) {
        try {
          const r = await tiebaSign(k);
          done.push(r.ok ? `${k}✓` : `${k}✗(${r.error})`);
        } catch (e) {
          done.push(`${k}✗`);
        }
      }
      logLine({ mode: 'tieba', action: 'sign-all', forums: list.length, done: done.join(';') });
      return { ok: true, kw: list.join('/'), note: done.join('；'), all: true };
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
  }
  try {
    const t = await T();
    const r = await t.sign(one);
    const note = r?.data?.errmsg || r?.error?.errmsg || '';
    if (r && r.ok === false) {
      logLine({ mode: 'tieba', action: 'sign', kw: one, failed: r.msg });
      const m = String(r.msg || '签到没成');
      return { ok: false, error: /未加入|等级不够/.test(m) ? `没加入「${one}」吧，签不了；那个吧得先关注才行` : m };
    }
    logLine({ mode: 'tieba', action: 'sign', kw: one, note });
    return { ok: true, kw: one, note, raw: JSON.stringify(r ?? '').slice(0, 160) };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaFollow(kw) {
  try {
    const t = await T();
    const r = await t.follow(String(kw || '').trim());
    return { ok: true, kw, raw: String(r || '').slice(0, 120) };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

export async function tiebaFollowed() {
  try {
    const t = await T();
    const list = await t.followedForums({ pages: 2 });
    return { ok: true, count: list.length, forums: list.slice(0, 80) };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}
