const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 连续看 / 连续听（2026-11-25）
// 以前她只能「看一眼」（摊开九格拼图，等于看完就走）。
// 这里是把一个视频分成几段，隔一会儿看一帧、听一段，边看边记，
// 像真坐着看一样，而不是一次性扫完。
//
// 用法：
//   const w = await watchVideo('BVxxx', { rounds: 3, gapMs: 20000 });
//   w = { ok, title, duration, slices:[{at, seen}], heard, note }
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { transcribe } from './hear.mjs';

const PKG = (__CYBER_RT + '/src/vendor');
const VL_BASE = 'https://maas.qianwenaiapi.com/compatible-mode/v1';
const VL_MODEL = 'qwen3-vl-plus';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function cfgAll() {
  try {
    return JSON.parse(fs.readFileSync(path.join(HOME, 'fish-soul-config.json'), 'utf8'));
  } catch {
    return {};
  }
}

function vlKey() {
  const c = cfgAll();
  return String(c?.embedding?.apiKey ?? c?.voice?.sttApiKey ?? '').trim();
}

async function biliClient(log = () => {}) {
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  const BiliClient = mod.BiliClient ?? mod.default;
  return new BiliClient({ log });
}

async function vl(bytes, mediaType, prompt, { maxTokens = 320 } = {}) {
  const key = vlKey();
  if (key === '') return { ok: false, error: '没有 vl 的 key' };
  const body = {
    model: VL_MODEL,
    max_tokens: maxTokens,
    messages: [{
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: `data:${mediaType};base64,${bytes.toString('base64')}` } },
        { type: 'text', text: prompt },
      ],
    }],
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
    if (!r.ok || j === null) return { ok: false, error: `${r.status} ${JSON.stringify(j).slice(0, 140)}` };
    const text = String(j?.choices?.[0]?.message?.content ?? '').trim();
    return text === '' ? { ok: false, error: '空正文' } : { ok: true, text };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

const SLICE_PROMPT = [
  '这是那个视频里我正在看的一帧（就一秒的画面，不是拼图）。',
  '用第一人称说一句我看到了什么：画面里是谁/什么东西、在干什么、有没有字或数字。',
  '看不清就说看不清。一两句，别评论。',
].join('\n');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

function appendSeen(row) {
  try {
    const dir = path.join(HOME, 'fish-runtime', 'notes');
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toLocaleDateString('sv-SE');
    fs.appendFileSync(path.join(dir, `seen-${day}.jsonl`), JSON.stringify(row) + '\n', 'utf8');
  } catch { /* 记不上不影响看 */ }
}

/**
 * 连续看一个视频：分 rounds 段，每段看一帧（可选每段听一小段声音）。
 * gapMs 是「看完这一段等一会儿」——真看的时候中间是连着播的，这里用等待模拟。
 */
export async function watchVideo(bvid, {
  rounds = 6,
  gapMs = 20000,
  withAudio = true,
  audioSeconds = 60,
  log = () => {},
  onSlice = null,
} = {}) {
  const id = String(bvid ?? '').trim();
  if (!/^BV[0-9A-Za-z]{8,}$/.test(id)) return { ok: false, error: '不是 BV 号' };
  const n = Math.max(1, Math.min(6, Number(rounds) || 3));
  try {
    const client = await biliClient(log);
    const info = await client.view(id).catch(() => null);
    if (!info) return { ok: false, error: '拿不到这个视频的信息' };
    const duration = Number(info.duration ?? 0);
    const pages = await client.call('api', '/x/player/pagelist', { params: { bvid: id } }).catch(() => null);
    const cid = Number(pages?.data?.[0]?.cid ?? 0);
    if (!cid) return { ok: false, error: '拿不到 cid' };

    const vf = await import(new URL('./vendor/video-frames.js', import.meta.url).href);
    // playUrl 返回的是 { url, size, height }，不是字符串（第一版踩过）
    const __pu = await vf.playUrl(client, id, cid, 120).catch(() => null);
    const url = String(__pu?.url ?? '');
    const dir = path.join(HOME, 'fish-runtime', 'tmp');
    fs.mkdirSync(dir, { recursive: true });

    const total = duration > 0 ? duration : 600;
    const slices = [];
    let heard = '';

    for (let i = 0; i < n; i += 1) {
      const at = Math.max(1, Math.round((total * (i + 0.5)) / n));
      const out = path.join(dir, `watch-${id}-${i}.jpg`);
      try {
        if (url !== '') {
          await vf.seekMontage(url, out, { points: [at], cols: 1, rows: 1, scale: 720, referer: 'https://www.bilibili.com/', userAgent: UA });
        }
        if (!fs.existsSync(out)) {
          // 抽不到这一帧就退回收到的封面，别断了这一轮
          await vf.grabMontage(url, out, { seconds: 6, step: 2, cols: 1, rows: 1, scale: 720, referer: 'https://www.bilibili.com/', userAgent: UA }).catch(() => {});
        }
        const bytes = fs.readFileSync(out);
        const seen = await vl(bytes, 'image/jpeg', SLICE_PROMPT);
        const row = { at, seen: seen.ok ? seen.text : '', error: seen.ok ? '' : seen.error };
        slices.push(row);
        appendSeen({ at: Date.now(), bvid: id, title: String(info.title ?? ''), kind: 'watch-slice', sliceAt: at, seen: row.seen, error: row.error });
        if (typeof onSlice === 'function') { try { await onSlice(row, i); } catch { /* 回调出错不影响看 */ } }
      } catch (e) {
        slices.push({ at, seen: '', error: String(e?.message ?? e).slice(0, 80) });
      }

      // 听声音：短的就听开头一段；长的（>10 分钟）开头和中间各听一段，
      // 否则 20 分钟的视频只听前 60 秒，等于没听见后面在说什么。
      if (withAudio && (i === 0 || (i === Math.floor(n / 2) && total > 600)) && url !== '') {
        try {
          const va = await import(new URL('./vendor/video-audio.js', import.meta.url).href);
          const from = i === 0 ? 0 : Math.max(0, Math.round(total / 2));
          const wav = await va.extractAudio(url, { dir, from, seconds: Math.max(10, Math.min(90, audioSeconds)) });
          const file = typeof wav === 'string' ? wav : (wav?.file ?? wav?.path ?? '');
          if (file && fs.existsSync(file)) {
            const tr = await transcribe(fs.readFileSync(file), { ext: 'wav' });
            if (tr?.ok && tr.text) heard = (heard ? heard + ' … ' : '') + String(tr.text).slice(0, 400);
          }
        } catch { /* 听不清不算失败 */ }
      }

      if (i < n - 1) await sleep(gapMs);
    }

    const seenText = slices.map((s) => s.seen).filter((x) => x !== '').join(' / ');
    const note = [seenText, heard ? '（听到：' + heard.slice(0, 120) + '）' : ''].filter(Boolean).join('');
    log(`[看完了] ${String(info.title ?? '').slice(0, 30)}（${n} 段${heard ? ' + 听了一段' : ''}）`);
    const base = { bvid: id, title: String(info.title ?? ''), owner: String(info.owner ?? ''), duration, slices, heard, note };
    // 一段都没看清的时候必须带上原因：以前这里 ok=false 但 error 是空的，
    // 工具那边就显示成「没看成：」后面空着，看不出卡在拉流、抽帧还是转写（本子 #4）。
    if (!slices.some((s) => s.seen !== '')) {
      const reasons = [...new Set(slices.map((s) => String(s.error ?? '').trim()).filter(Boolean))];
      const why = reasons.length > 0 ? reasons.slice(0, 2).join('；') : `看了 ${n} 段，一帧都没看清（没抽到画面）`;
      return { ok: false, error: why, ...base };
    }
    return { ok: true, ...base };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** 从一串标题里挑一条值得看长的（有时长、不太短的） */
export function pickToWatch(items, { minMinutes = 3 } = {}) {
  const list = Array.isArray(items) ? items : [];
  const fit = list.filter((x) => /^BV[0-9A-Za-z]{8,}$/.test(String(x.bvid ?? '')));
  if (fit.length === 0) return null;
  const long = fit.find((x) => Number(x.duration ?? 0) >= minMinutes * 60);
  return long ?? fit[0];
}
