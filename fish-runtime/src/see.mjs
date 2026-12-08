const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 眼睛（2026-11-25）
// 之前她只能说「刷到《XXX》」，那是标题，不是看见。
// 这里给她三样：看封面、看抽帧拼图（一页几个瞬间）、认图里的字。
// 全部走百炼 qwen3-vl（她自己的 key，不经过宿主）。
import fs from 'node:fs';
import path from 'node:path';
import { CRED_PATH, HOME } from './config.mjs';

const PKG = (__CYBER_RT + '/src/vendor');
const VL_BASE = 'https://maas.qianwenaiapi.com/compatible-mode/v1';
const VL_MODEL = 'qwen3-vl-plus';

function cfgAll() {
  try {
    return JSON.parse(fs.readFileSync(path.join(HOME, 'fish-soul-config.json'), 'utf8'));
  } catch {
    return {};
  }
}

export function vlKey() {
  const c = cfgAll();
  return String(c?.embedding?.apiKey ?? c?.voice?.sttApiKey ?? '').trim();
}

async function vl(imageBase64, mediaType, prompt, { maxTokens = 400 } = {}) {
  const key = vlKey();
  if (key === '') return { ok: false, error: '没有 vl 的 key（fish-soul-config 里 embedding.apiKey）' };
  const body = {
    model: VL_MODEL,
    max_tokens: maxTokens,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:${mediaType};base64,${imageBase64}` } },
          { type: 'text', text: prompt },
        ],
      },
    ],
  };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 90_000);
  try {
    const r = await fetch(VL_BASE + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || j === null) return { ok: false, error: `${r.status} ${JSON.stringify(j).slice(0, 160)}` };
    const text = String(j?.choices?.[0]?.message?.content ?? '').trim();
    if (text === '') return { ok: false, error: '空正文（可能被思考吃光）', usage: j?.usage };
    return { ok: true, text, usage: j?.usage };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

const SEE_PROMPT = [
  '这是我从一个视频里截下来的几张画面（拼在一张图上，按时间从左到右、从上到下）。',
  '用第一人称说一下你看见了什么，两三句就够：',
  '1) 画面里具体是什么（人/物/场景/字）；2) 在干什么；3) 有没有值得记住的一句字幕或数字。',
  '看不清的地方就直说看不清，不要猜。',
].join('\n');

async function biliClient(log = () => {}) {
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  const BiliClient = mod.BiliClient ?? mod.default;
  return new BiliClient({ log });
}

/** 看一个 B站 视频（抽帧拼图 → 让模型说看见了什么） */
export async function lookBili(bvid, { shots = 4, log = () => {}, withAudio = false } = {}) {
  const id = String(bvid ?? '').trim();
  if (!/^BV[0-9A-Za-z]{8,}$/.test(id)) return { ok: false, error: '不是 BV 号' };
  try {
    const client = await biliClient(log);
    const info = await client.view(id).catch(() => null);
    if (!info) return { ok: false, error: '拿不到这个视频的信息' };
    const pages = await client.call('api', '/x/player/pagelist', { params: { bvid: id } }).catch(() => null);
    const cid = Number(pages?.data?.[0]?.cid ?? 0);
    if (!cid) return { ok: false, error: '拿不到 cid' };
    // 2026-11-30：今天有三次这里报「Cannot find module …video-frames.js」，可文件明明在——
    // Windows 上偶发（杀毒/句柄），重试一次就好，不值得断掉一整条「看一眼」。
    let vf = null;
    for (let i = 0; i < 2 && !vf; i += 1) {
      try { vf = await import(new URL('./vendor/video-frames.js', import.meta.url).href); } catch (e) {
        if (i === 1) throw e;
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    const frames = await vf.videoFrames(client, {
      bvid: id,
      cid,
      dir: path.join(HOME, 'fish-runtime', 'tmp'),
      count: Math.max(4, Math.min(9, Number(shots) || 4)),
      durationSec: Number(info.duration ?? 0),
    });
    const seen = await vl(frames.data, frames.mediaType, SEE_PROMPT, { maxTokens: 500 });
    const row = {
      at: Date.now(),
      bvid: id,
      title: String(info.title ?? ''),
      owner: String(info.owner ?? ''),
      duration: Number(info.duration ?? 0),
      shots: Number(shots) || 4,
      framesBytes: frames.bytes,
      seen: seen.ok ? seen.text : '',
      error: seen.ok ? '' : seen.error,
    };
    appendSeen(row);
    // 2026-11-29：看过的就别再看了（一个月内）
    try {
      const { markSeen } = await import('./seenvids.mjs');
      markSeen(id, { title: row.title });
    } catch {}
    if (!seen.ok) return { ok: false, error: seen.error, title: row.title };
    return { ok: true, ...row };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

// 2026-11-29：他发了一整页语气词资料，她只“挑着看”，说字太密一眼糊成一片。
// 不是看不清，是默认提示词只要“两句话”，把长文压成了摘要。要读全页时换这套。
const READ_TEXT_PROMPT = [
  '把这张图里所有能看清的文字按从上到下、从左到右逐行转写出来。',
  '保留标题、表格、列表的层级和顺序；表格按行写，一格一格来。',
  '不要概括、不要漏行、不要评论。看不清的字用□代替，最后单独列出哪几处没看清。',
  '如果图里几乎没字，就用两三句话说画面里是什么、在干什么。',
].join('\n');

/** 看一张图（封面/表情包/他发来的图） */
export async function lookImage(bytesOrPath, { prompt = '用两句话说说你看见了什么（画面里有什么、在干什么、有字的念出来）。', mediaType = 'image/jpeg', maxTokens = 400 } = {}) {
  try {
    let bytes;
    if (typeof bytesOrPath === 'string') bytes = fs.readFileSync(bytesOrPath);
    else bytes = Buffer.from(bytesOrPath);
    const r = await vl(bytes.toString('base64'), mediaType, prompt, { maxTokens });
    if (!r.ok) return r;
    return { ok: true, seen: r.text };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** 把一张图里的字逐行读全（他发的网页/表格/长截图）：不是概括，是转写。 */
export async function readImageText(bytesOrPath, { mediaType = 'image/png', maxTokens = 4000 } = {}) {
  const r = await lookImage(bytesOrPath, { prompt: READ_TEXT_PROMPT, mediaType, maxTokens });
  if (!r.ok) return r;
  return { ok: true, text: String(r.seen || '').trim() };
}

/** 按扩展名给图片的 MIME；认不出就当 png。 */
export function mediaTypeOfFile(file) {
  const s = String(file || '').toLowerCase();
  if (s.endsWith('.jpg') || s.endsWith('.jpeg')) return 'image/jpeg';
  if (s.endsWith('.webp')) return 'image/webp';
  if (s.endsWith('.gif')) return 'image/gif';
  return 'image/png';
}

/** 看封面（比抽帧便宜，先扫一眼值不值得看） */
export async function lookCover(bvid, { log = () => {} } = {}) {
  const id = String(bvid ?? '').trim();
  if (!/^BV[0-9A-Za-z]{8,}$/.test(id)) return { ok: false, error: '不是 BV 号' };
  try {
    const client = await biliClient(log);
    const info = await client.view(id).catch(() => null);
    if (!info) return { ok: false, error: '拿不到视频信息' };
    const pic = String(info.pic ?? '');
    if (pic === '') return { ok: false, error: '这个视频没有封面' };
    const r = await fetch(pic, { headers: { referer: 'https://www.bilibili.com/' } });
    if (!r.ok) return { ok: false, error: '封面下载失败 ' + r.status };
    const buf = Buffer.from(await r.arrayBuffer());
    const seen = await vl(buf.toString('base64'), 'image/jpeg', '这是 B站 视频的封面。两句话：画面里是谁/什么，在干什么；画面里的字念出来。', { maxTokens: 300 });
    return seen.ok ? { ok: true, title: String(info.title ?? ''), cover: seen.text } : { ok: false, error: seen.error };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

function appendSeen(row) {
  try {
    const dir = path.join(HOME, 'fish-runtime', 'notes');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date(Number(row.at));
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    fs.appendFileSync(path.join(dir, 'seen-' + day + '.jsonl'), JSON.stringify(row) + '\n', 'utf8');
  } catch {}
}

export function recentSeen({ limit = 5, now = Date.now() } = {}) {
  try {
    const dir = path.join(HOME, 'fish-runtime', 'notes');
    const files = fs.readdirSync(dir).filter((f) => /^seen-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-2);
    const rows = [];
    for (const f of files) {
      for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
        if (!line) continue;
        try {
          const o = JSON.parse(line);
          if (o.seen) rows.push(o);
        } catch {}
      }
    }
    return rows.filter((x) => now - Number(x.at) < 3 * 86400_000).slice(-limit);
  } catch {
    return [];
  }
}
