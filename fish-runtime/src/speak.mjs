import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 她的嘴：把一句话合成成声音，发成 QQ 语音。
//
// 2026-12-02 她说「我这身子发不出声」——runtime 里只有听（hear.mjs），没有说。
// 现在接上百炼的 qwen3-tts-flash（同一把 maas key），合成 → ffmpeg 转成 mp3 → NapCat 发 record。
// 用量自己数（state/voice-count.json），一天最多 SPEAK.perDay 条，一句最长 SPEAK.maxChars 字。

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME, loadConfig, logLine } from './config.mjs';

const FFMPEG = `${__CYBER_HOME}/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe`;
const DIR = path.join(HOME, 'fish-runtime', 'tmp', 'voice');
const COUNT = path.join(HOME, 'fish-runtime', 'state', 'voice-count.json');

export const SPEAK = { perDay: 20, maxChars: 60, voice: 'Cherry', model: 'qwen3-tts-flash' };

function ttsCfg() {
  const cfg = loadConfig();
  const v = cfg.voice ?? {};
  const stt = String(v.sttBaseURL ?? 'https://maas.qianwenaiapi.com/compatible-mode/v1').replace(/\/+$/, '');
  const sttKey = String(v.sttApiKey ?? cfg.embedding?.apiKey ?? '');
  const rawTtsBase = String(v.ttsBaseURL ?? '');
  const breeze = /breeze\.blue|api\.breezeblue/i.test(rawTtsBase) || String(v.ttsProvider ?? '') === 'breezeblue';
  // 有百炼的 stt key 就优先用它（qwen3-tts-flash 一秒出音，比 breeze 快一个量级）；
  // 只有在配置里明确写了 ttsProvider=breezeblue、或者没有百炼 key 时才走 breeze（ElevenLabs 形状）。
  // 2026-12-05 修：原来的 `!breeze || …` 把「没配 breeze」也判成 breeze，结果 key 空、每条都报要填音色。
  // 现在只有「明确是 breeze 形状 + 有地址 + 有 key」才走 breeze，其余都走百炼。
  if (breeze && rawTtsBase && String(v.ttsApiKey ?? '')) {
    return {
      provider: 'breeze',
      root: rawTtsBase.replace(/\/+$/, ''),
      model: /^breeze-tts/i.test(String(v.ttsModel ?? '')) ? String(v.ttsModel) : 'breeze-tts-2',
      voice: String(v.ttsVoice ?? ''),
      key: String(v.ttsApiKey ?? ''),
    };
  }
  return {
    provider: 'dashscope',
    root: stt.replace(/\/compatible-mode\/v1$/, ''),
    model: String(v.ttsModelDashscope ?? SPEAK.model),
    voice: String(v.ttsVoiceDashscope ?? SPEAK.voice),
    key: sttKey,
  };
}

function run(cmd, args) {
  return new Promise((resolve) => {
    let err = '';
    const p = spawn(cmd, args, { windowsHide: true });
    p.stderr.on('data', (d) => { err += String(d); });
    p.on('close', (code) => resolve({ code, err: err.slice(0, 300) }));
    p.on('error', (e) => resolve({ code: -1, err: String(e?.message ?? e) }));
  });
}

// 2026-12-07：breeze 回来的是真音频字节（audio/mpeg），但接口形状来自 ElevenLabs，也可能换成一串 URL。
// sniff：不是音频就当成 URL/json 里挖出来的地址再下载一回；是音频就原样返回，不多跑一趟。
async function unwrapAudio(raw, c) {
  const isAudio = (b) => b.length >= 2 && ((b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46));
  if (isAudio(raw)) return raw;
  const txt = raw.toString('utf8').trim();
  let url = /^https?:\/\//i.test(txt) ? txt : '';
  if (!url) {
    try {
      const j = JSON.parse(txt);
      url = j?.audio_url ?? j?.output?.audio?.url ?? j?.data?.url ?? j?.url ?? '';
    } catch {}
  }
  if (!url) return raw;
  const a = await fetch(url, { headers: { 'xi-api-key': c.key } });
  if (!a.ok) return raw;
  return Buffer.from(await a.arrayBuffer());
}

function todayKey(now = Date.now()) {
  const d = new Date(now);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function loadCount() {
  try { return JSON.parse(fs.readFileSync(COUNT, 'utf8')) || {}; } catch { return {}; }
}
function saveCount(o) {
  try { fs.mkdirSync(path.dirname(COUNT), { recursive: true }); fs.writeFileSync(COUNT, JSON.stringify(o, null, 2)); } catch {}
}

export function speakLeft(now = Date.now()) {
  const o = loadCount();
  const used = o.day === todayKey(now) ? Number(o.used || 0) : 0;
  return Math.max(0, SPEAK.perDay - used);
}

/** 把一句话合成成 mp3 文件（不发送） */
export async function synthesize(text, { now = Date.now() } = {}) {
  const body = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, SPEAK.maxChars);
  if (!body) return { ok: false, error: '没话可说' };
  const c = ttsCfg();
  if (!c.key) return { ok: false, error: '没有 TTS 的 key' };
  try {
    let raw = null;
    if (c.provider === 'breeze') {
      if (!c.voice) return { ok: false, error: 'breeze 要填音色 ID' };
      const r = await fetch(c.root + '/text-to-speech/' + encodeURIComponent(c.voice), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'xi-api-key': c.key },
        body: JSON.stringify({ text: body, model_id: c.model }),
      });
      if (!r.ok) {
        const t = await r.text();
        return { ok: false, error: ('合成失败：' + t).slice(0, 120) };
      }
      raw = await unwrapAudio(Buffer.from(await r.arrayBuffer()), c);
      if (raw.length < 1000) return { ok: false, error: 'breeze 回的声音太小（' + raw.length + ' 字节）' };
    } else {
      const r = await fetch(c.root + '/api/v1/services/aigc/multimodal-generation/generation', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key },
        body: JSON.stringify({ model: c.model, input: { text: body, voice: c.voice } }),
      });
      const txt = await r.text();
      let j = null;
      try { j = JSON.parse(txt); } catch {}
      const url = j?.output?.audio?.url;
      if (!r.ok || !url) {
        return { ok: false, error: ('合成失败：' + (j?.message || txt || r.status)).slice(0, 120) };
      }
      const a = await fetch(url);
      if (!a.ok) return { ok: false, error: '声音下不下来：' + a.status };
      raw = Buffer.from(await a.arrayBuffer());
    }
    fs.mkdirSync(DIR, { recursive: true });
    const tmpFile = path.join(DIR, 'raw-' + now + '.bin');
    fs.writeFileSync(tmpFile, raw);
    const mp3 = path.join(DIR, 'say-' + now + '.mp3');
    const conv = await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', tmpFile, '-c:a', 'libmp3lame', '-q:a', '4', mp3]);
    try { fs.unlinkSync(tmpFile); } catch {}
    if (conv.code !== 0 || !fs.existsSync(mp3)) return { ok: false, error: '转 mp3 没成：' + conv.err.slice(0, 100) };
    const size = fs.statSync(mp3).size;
    if (size < 1000) return { ok: false, error: '声音太小（' + size + ' 字节），大概没合成出来' };
    // 2026-12-07：日志里要能看出是哪一路出声的（provider / 模型 / 音色）
    logLine({ mode: 'speak', stage: 'synthesize', provider: c.provider, model: c.model, voice: c.voice, bytes: size, text: body.slice(0, 40), file: mp3.replace(/\\/g, '/') });
    return { ok: true, file: mp3.replace(/\\/g, '/'), text: body, bytes: size, provider: c.provider };
  } catch (e) {
    return { ok: false, error: '合成报错：' + String(e?.message ?? e).slice(0, 120) };
  }
}

/** 合成并发出（QQ 语音）。left 用完、话太长、合成失败都如实回。 */
export async function speakTo(client, uin, text, { now = Date.now() } = {}) {
  const left = speakLeft(now);
  if (left <= 0) return { ok: false, error: '今天的语音条数用完了' };
  const s = await synthesize(text, { now });
  if (!s.ok) {
    logLine({ mode: 'speak', ok: false, error: s.error });
    return s;
  }
  try {
    const r = await client.sendPrivateRecord(uin, s.file);
    const good = r?.status === 'ok' || r?.retcode === 0;
    const o = loadCount();
    const day = todayKey(now);
    const used = o.day === day ? Number(o.used || 0) : 0;
    // 2026-12-05 修：以前失败也吃额度
    if (good) saveCount({ day, used: used + 1, at: now });
    logLine({ mode: 'speak', ok: good, file: s.file, bytes: s.bytes, text: s.text.slice(0, 40), retcode: r?.retcode ?? null });
    return good ? { ok: true, file: s.file, text: s.text } : { ok: false, error: '发出去了但 NapCat 回的是 ' + JSON.stringify(r).slice(0, 100) };
  } catch (e) {
    return { ok: false, error: '发送报错：' + String(e?.message ?? e).slice(0, 100) };
  }
}

export function speakLines(now = Date.now()) {
  const left = speakLeft(now);
  if (left <= 0) return '';
  return `[我这会儿能出声] 想用声音说就发语音（短句最好，长了听着累）；今天还能发 ${left} 条。`;
}

// ── 语音出件箱：工具层合成好后先落盘，由主循环在回话那一刻真发出去 ──────────
const OUTBOX = path.join(HOME, 'fish-runtime', 'state', 'voice-outbox');

/** 合成一句并排队（不直接发，主循环发） */
export async function queueVoice(uin, text, { now = Date.now() } = {}) {
  const left = speakLeft(now);
  if (left <= 0) return { ok: false, error: '今天的语音条数用完了' };
  const s = await synthesize(text, { now });
  if (!s.ok) return s;
  try {
    fs.mkdirSync(OUTBOX, { recursive: true });
    const f = path.join(OUTBOX, 'v-' + now + '.json');
    fs.writeFileSync(f, JSON.stringify({ uin: Number(uin), file: s.file, text: s.text, at: now }));
    return { ok: true, file: s.file, text: s.text, bytes: s.bytes };
  } catch (e) {
    return { ok: false, error: '排不进去：' + String(e?.message ?? e).slice(0, 80) };
  }
}

/** 发失败退回队列，下一轮再发（2026-12-05 体检 bug 13：以前取出来发失败就直接没了） */
export function requeueVoice(item, { now = Date.now() } = {}) {
  try {
    fs.mkdirSync(OUTBOX, { recursive: true });
    const f = path.join(OUTBOX, 'v-' + now + '-' + Math.random().toString(36).slice(2, 6) + '.json');
    fs.writeFileSync(f, JSON.stringify({ uin: Number(item?.uin ?? 0), file: item?.file, text: item?.text, at: now }));
    // 回滚 takeVoice 预先扣掉的 1 条配额，避免发送失败重试造成双重计数
    try {
      const o = loadCount();
      const day = todayKey(now);
      if (o.day === day && Number(o.used || 0) > 0) {
        saveCount({ day, used: Number(o.used) - 1, at: now });
      }
    } catch {}
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 80) };
  }
}

/** 取某个人的待发语音（顺便清掉过期的） */
export function takeVoice(uin, { now = Date.now() } = {}) {
  const out = [];
  try {
    if (!fs.existsSync(OUTBOX)) return out;
    for (const name of fs.readdirSync(OUTBOX)) {
      if (!name.endsWith('.json')) continue;
      const full = path.join(OUTBOX, name);
      let j = null;
      try { j = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { j = null; }
      const stale = !j || now - Number(j.at || 0) > 10 * 60_000;
      if (stale) { try { fs.unlinkSync(full); } catch {} continue; }
      if (String(j.uin) !== String(uin) && Number(j.uin) !== 0) continue;
      try { fs.unlinkSync(full); } catch {}
      out.push(j);
    }
  } catch {}
  // 2026-12-05 修：走队列发出去的也要记账，以前完全不计，能突破 perDay
  if (out.length) {
    const o = loadCount();
    const day = todayKey(now);
    const used = o.day === day ? Number(o.used || 0) : 0;
    saveCount({ day, used: used + out.length, at: now });
  }
  return out;
}
