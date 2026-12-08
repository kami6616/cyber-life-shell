// draw.mjs —— 她自己的手能画图（2026-11-27）。
//
// 用火山方舟的 seedream：`.credentials.yaml` 里的 ARK_API_KEY 就够，不用另配。
// 出图是同步的长请求（实测 1024x1024 约 38 秒），所以调用方要接受「等一会儿」。
// 结果落到 fish-soul/workspace/drawings/，路径可以直接交给发抖音、发图那些工具。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, credRef } from './config.mjs';

const DRAW = {
  base: 'https://ark.cn-beijing.volces.com/api/v3',
  // 2026-11-29 主人点名换 5.5（`doubao-seedream-5-5-261028`，方舟 /models 里查到的真名）
  model: process.env.SEEDREAM_MODEL || 'doubao-seedream-5-5-261028',
  timeoutMs: 240_000,
  dir: path.join(HOME, 'fish-soul', 'workspace', 'drawings'),
  inbox: path.join(HOME, 'fish-runtime', 'state', 'chat-images'),
};

/** 他最近发过来的那张图（聊天里落的盘）。给 draw({ref:'last'}) 用。 */
export function lastInboundImage() {
  try {
    const files = fs.readdirSync(DRAW.inbox)
      .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))
      .map((f) => ({ f, at: fs.statSync(path.join(DRAW.inbox, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at);
    return files.length ? path.join(DRAW.inbox, files[0].f) : null;
  } catch {
    return null;
  }
}

const SHAPES = {
  square: { size: '1024x1024', label: '方图' },
  portrait: { size: '1024x1536', label: '竖图' },
  landscape: { size: '1536x1024', label: '横图' },
};

function arkKey() {
  return credRef('ARK_API_KEY');
}

/** 画一张。prompt 用中文写清画什么、什么风格、什么光。 */
export async function drawOne({ prompt, shape = 'square', ref = null, now = Date.now() } = {}) {
  const p = String(prompt ?? '').trim();
  if (p.length < 4) return { ok: false, error: '得说清画什么（至少几个字）' };
  const key = arkKey();
  if (!key) return { ok: false, error: '没有画图的钥匙（ARK_API_KEY）' };
  const s = SHAPES[shape] ?? SHAPES.square;
  // 参考图：给本地路径就转成 data URL（接口认这个），给 http 链接直接塞。
  // ref:'last' = 用他刚发过来的那张（聊天图落盘的目录里最新一张）。
  let refVal = null;
  let refUsed = '';
  if (ref) {
    let rf = String(ref).trim();
    if (rf === 'last' || rf === '他发的' || rf === '刚才那张') rf = lastInboundImage() || '';
    if (!rf) return { ok: false, error: '没有找到他最近发来的图；给我一个本机路径或链接' };
    refUsed = rf;
    if (/^https?:\/\//i.test(rf)) refVal = rf;
    else {
      try {
        const buf = fs.readFileSync(rf);
        const ext = (path.extname(rf).slice(1) || 'jpeg').toLowerCase().replace('jpg', 'jpeg');
        refVal = `data:image/${ext};base64,` + buf.toString('base64');
      } catch (e) {
        return { ok: false, error: `参考图读不到：${String(e?.message ?? e)}` };
      }
    }
  }
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(`${DRAW.base}/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: DRAW.model,
        prompt: p,
        size: s.size,
        response_format: 'url',
        watermark: false,
        ...(refVal ? { image: refVal } : {}),
      }),
      signal: AbortSignal.timeout(DRAW.timeoutMs),
    });
  } catch (e) {
    const why = e?.name === 'TimeoutError' ? '等太久超时了' : String(e?.message ?? e);
    return { ok: false, error: `画图那头没接上：${why}` };
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = j?.error?.code ?? r.status;
    const msg = j?.error?.message ?? '不知道原因';
    return { ok: false, error: `没画成（${code}）：${String(msg).slice(0, 160)}` };
  }
  const url = j?.data?.[0]?.url;
  if (!url) return { ok: false, error: '画回来了，但没给图' };
  // 立刻下载：方舟给的链接有时效，过几个小时就没了。
  let buf;
  try {
    const ir = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!ir.ok) throw new Error('HTTP ' + ir.status);
    buf = Buffer.from(await ir.arrayBuffer());
  } catch (e) {
    return { ok: false, error: `图下来了但存不到盘：${String(e?.message ?? e)}`, url };
  }
  fs.mkdirSync(DRAW.dir, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  // 5.5 有时候回的是 PNG（字节头 89 50 4E 47），落盘后缀得跟着改，不然别的工具按 jpg 解会报错
  const ext = buf.length > 4 && buf[0] === 0x89 && buf[1] === 0x50 ? 'png' : 'jpg';
  const file = path.join(DRAW.dir, `draw-${stamp}.${ext}`);
  fs.writeFileSync(file, buf);
  return {
    ok: true,
    file,
    url,
    shape: s.label,
    size: s.size,
    ms: Date.now() - t0,
    kb: Math.round(buf.length / 1024),
    model: DRAW.model,
    ref: refUsed || '',
  };
}

/** 最近画过的几张（给她自己想起「前两天画的那个」用）。 */
export function recentDrawings(limit = 5) {
  try {
    return fs.readdirSync(DRAW.dir)
      .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))
      .map((f) => ({ f, at: fs.statSync(path.join(DRAW.dir, f)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map((x) => path.join(DRAW.dir, x.f));
  } catch {
    return [];
  }
}
