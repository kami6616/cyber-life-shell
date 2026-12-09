import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
/**
 * 收视频：他在 QQ 里发一段视频，她要看画面也要听声音。
 *
 * 之前只处理图片（`imgin.mjs`），视频段落是被剥掉 CQ 码之后当纯文字，
 * 所以她只能回「视频本身没打开」。这里补上：下下来 → 抽 9 格拼成一张 → 看图；再抽音轨 → 听写。
 *
 * 规矩：
 * - 只处理 3 分钟以内的（长的只听前 3 分钟，并注明「后面没听」）；
 * - 画面 9 格、声音最多 180 秒；
 * - 画面看不出、声音听不出，都要明说，不许编。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lookImage } from './see.mjs';
import { transcribe } from './hear.mjs';
import { stripCq } from './imgin.mjs';

const run = promisify(execFile);
const HOME = `${__CYBER_RT}`;
const VID_DIR = path.join(HOME, 'state', 'chat-videos');
const FFMPEG = `${__CYBER_HOME}/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe`;
const FFPROBE = `${__CYBER_HOME}/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffprobe.exe`;

function extOf(name, fallback = 'mp4') {
  const m = String(name ?? '').match(/\.([a-z0-9]{2,5})(?:\?|$)/i);
  return m ? m[1].toLowerCase() : fallback;
}

/** 把 OneBot 给的视频段变成一段本地文件。返回 {ok, file, from, size} */
export async function fetchVideo(data = {}, client = null) {
  const cand = data.url || data.file || data.path || data.file_id || '';
  try { fs.mkdirSync(VID_DIR, { recursive: true }); } catch { /* 建不了就算了 */ }
  const stamp = Date.now();
  const save = (buf, ext) => {
    const f = path.join(VID_DIR, `vid-${stamp}.${ext}`);
    fs.writeFileSync(f, buf);
    return f;
  };
  // 1) http(s)
  if (/^https?:\/\//i.test(String(cand))) {
    try {
      const r = await fetch(cand, { headers: { 'user-agent': 'Mozilla/5.0' } });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 1024) return { ok: true, file: save(buf, extOf(cand)), from: 'url', size: buf.length };
      }
    } catch { /* 走下面 */ }
  }
  // 2) data / base64
  if (/^base64:\/\//i.test(String(cand))) {
    const b = String(cand).replace(/^base64:\/\//i, '');
    return { ok: true, file: save(Buffer.from(b, 'base64'), 'mp4'), from: 'base64', size: b.length };
  }
  // 3) 本地绝对路径 / file://
  const local = String(cand).replace(/^file:\/\//i, '');
  if (/^[a-zA-Z]:[\\/]/.test(local) && fs.existsSync(local)) {
    return { ok: true, file: save(fs.readFileSync(local), extOf(local)), from: 'path', size: fs.statSync(local).size };
  }
  // 4) 让 OneBot 把文件吐出来（NapCat 对视频支持 get_file；不支持就走到这里失败）
  if (client && String(cand) !== '') {
    for (const api of ['get_file', 'get_video']) {
      try {
        const r = await client.call(api, { file: cand, file_id: data.file_id ?? cand });
        const base64 = r?.data?.base64 ?? r?.base64 ?? '';
        if (base64) {
          const buf = Buffer.from(base64, 'base64');
          if (buf.length > 1024) return { ok: true, file: save(buf, 'mp4'), from: api, size: buf.length };
        }
      } catch { /* 这个 API 不认，换下一个 */ }
    }
  }
  return { ok: false, why: '视频没下下来（链接或文件都拿不到）' };
}

export async function durationOf(file) {
  try {
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { timeout: 30_000 });
    const d = Number(String(stdout).trim());
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch { return 0; }
}

/** 抽 9 格拼成一张 jpg（分辨率 3×480 宽，足够看清人在干什么） */
export async function frameSheet(file, { seconds = 900 } = {}) {
  const sheet = file.replace(/\.[a-z0-9]+$/i, '') + '-sheet.jpg';
  const dur = await durationOf(file);
  const span = Math.max(1, Math.min(dur || seconds, seconds));
  const fps = (9 / span).toFixed(4);
  try {
    await run(FFMPEG, ['-y', '-v', 'error', '-i', file, '-t', String(span), '-vf', `fps=${fps},scale=480:-1,tile=3x3`, '-frames:v', '1', sheet], { timeout: 120_000 });
    if (fs.existsSync(sheet)) return { ok: true, file: sheet, dur, span };
  } catch { /* 抽不出来 */ }
  return { ok: false, dur, why: '画面抽不出来' };
}

/** 听写音轨（最多 180 秒） */
export async function hearVideo(file, { seconds = 900 } = {}) {
  try {
    const buf = fs.readFileSync(file);
    const r = await transcribe(buf, { ext: extOf(file), maxSeconds: seconds });
    const text = String(r?.text ?? r?.transcript ?? '').trim();
    if (!text) return { ok: false, why: '没有声音，或者听不出字' };
    return { ok: true, text: text.slice(0, 2000), chars: text.length };
  } catch (e) {
    return { ok: false, why: '听写失败：' + String(e?.message ?? e).slice(0, 60) };
  }
}

/** 一段视频 → 她看到 + 听到的一段话（给模型当正文用） */
export async function watchChatVideo(data, { client = null, maxSeconds = 900 } = {}) {
  const got = await fetchVideo(data, client);
  if (!got.ok) return { ok: false, why: got.why, line: `（他发了一段视频，我打不开：${got.why}）` };
  const dur = await durationOf(got.file);
  const secs = Math.round(dur || 0);
  const sheet = await frameSheet(got.file, { seconds: maxSeconds });
  let seenLine = '';
  if (sheet.ok) {
    const look = await lookImage(fs.readFileSync(sheet.file), {
      prompt: '这是一段视频里按时间均匀取的 9 格画面（从左到右、从上到下）。用三五句说说这一段拍的是什么：场景、人物、在做什么、画面上的字。不要评价，只说你看见的。',
    });
    seenLine = String(look?.seen ?? look?.text ?? '').trim();
  }
  const heard = await hearVideo(got.file, { seconds: maxSeconds });
  const parts = [];
  parts.push(`（他发了一段 ${secs > 0 ? secs + ' 秒' : '不短的'}视频${secs > maxSeconds ? `，我只看了前 ${maxSeconds} 秒` : ''}`);
  parts.push(seenLine ? '，画面上是：' + seenLine.replace(/\s+/g, ' ').slice(0, 300) : (sheet.ok ? '，画面我看了，但说不出个所以然' : '，画面没抽出来'));
  parts.push(heard.ok ? '；声音里听到：' + heard.text.replace(/\s+/g, ' ').slice(0, 300) : '；声音没听到（' + (heard.why || '没声音') + '）');
  parts.push('）');
  try {
    fs.appendFileSync(path.join(HOME, 'notes', 'chat-videos.jsonl'), JSON.stringify({
      at: Date.now(), file: got.file.replace(/\\/g, '/'), secs, seen: seenLine.slice(0, 200), heard: (heard.text ?? '').slice(0, 200),
    }) + '\n', 'utf8');
  } catch { /* 记账失败不影响 */ }
  return { ok: true, secs, seen: seenLine, heard: heard.text ?? '', file: got.file, line: parts.join('') };
}

export { stripCq };
export const _paths = { VID_DIR, FFMPEG, FFPROBE, os };
