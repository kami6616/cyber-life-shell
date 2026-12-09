import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 听：把一条语音消息变成文字。
// 不经过宿主的 VoiceService（那套要写库算额度，插件在跑时我们只读），
// 直接打 maas 的 ASR，额度自己在本进程里数。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadConfig, logLine } from './config.mjs';

const FFMPEG = `${__CYBER_HOME}/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe`;

function sttCfg() {
  const cfg = loadConfig();
  const v = cfg.voice ?? {};
  return {
    base: String(v.sttBaseURL ?? 'https://maas.qianwenaiapi.com/compatible-mode/v1').replace(/\/+$/, ''),
    model: String(v.sttModel ?? 'qwen3-asr-flash'),
    key: String(cfg.embedding?.apiKey ?? v.sttApiKey ?? ''),
  };
}

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let err = '';
    const p = spawn(cmd, args, { windowsHide: true });
    const t = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stderr.on('data', (b) => { err += String(b); });
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, error: String(e?.message ?? e) }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, code, err: err.slice(-400) }); });
  });
}

/** 转成 16k 单声道 wav：silk/amr/mp4 这些 ASR 都不吃 */
export async function toWav(bytes, ext = 'amr') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-hear-'));
  const src = path.join(dir, 'in.' + ext.replace(/[^a-z0-9]/gi, ''));
  const dst = path.join(dir, 'out.wav');
  fs.writeFileSync(src, bytes);
  const r = await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-ac', '1', '-ar', '16000', '-f', 'wav', dst]);
  if (!r.ok || !fs.existsSync(dst)) return { ok: false, error: '转码失败：' + (r.err || r.error || '') };
  const out = fs.readFileSync(dst);
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true, wav: out };
}

/** 语音字节 → 文字 */
export async function transcribe(bytes, { ext = 'amr' } = {}) {
  const c = sttCfg();
  if (!c.key) return { ok: false, error: '没有 ASR 的 key' };
  const conv = await toWav(bytes, ext);
  if (!conv.ok) return conv;
  // 百炼 Qwen-ASR：没有 /audio/transcriptions，得走 /chat/completions + input_audio
  const dataUri = 'data:audio/wav;base64,' + conv.wav.toString('base64');
  try {
    const res = await fetch(c.base + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key },
      body: JSON.stringify({
        model: c.model,
        messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: dataUri } }] }],
        stream: false,
      }),
      signal: AbortSignal.timeout(90000),
    });
    const text = await res.text();
    if (!res.ok) {
      logLine({ mode: 'hear', status: res.status, body: text.slice(0, 300) });
      return { ok: false, error: 'ASR ' + res.status + '：' + text.slice(0, 160) };
    }
    let out = '';
    try {
      const j = JSON.parse(text);
      const content = j?.choices?.[0]?.message?.content;
      if (typeof content === 'string') out = content.trim();
      else if (Array.isArray(content)) out = content.map((x) => String(x?.text ?? '')).join('').trim();
      else out = String(j?.text ?? '').trim();
    } catch {
      out = text.trim();
    }
    if (out === '') return { ok: false, error: 'ASR 没听出字' };
    logLine({ mode: 'hear', ok: true, chars: out.length, text: out.slice(0, 80) });
    return { ok: true, text: out };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** 从 OneBot 的 record 段里把音频字节拿下来 */
export async function fetchVoice(seg) {
  const url = String(seg?.url ?? seg?.file ?? '');
  const ext = (url.match(/\.(amr|silk|mp3|wav|m4a|ogg|opus|flac)(\?|$)/i)?.[1] ?? 'amr').toLowerCase();
  if (!url) return { ok: false, error: '这条语音没有地址' };
  try {
    if (!/^https?:/i.test(url)) {
      // NapCat 有时给的是本机绝对路径
      if (fs.existsSync(url)) return { ok: true, bytes: fs.readFileSync(url), ext };
      return { ok: false, error: '语音文件找不到：' + url };
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return { ok: false, error: '下载语音失败 ' + res.status };
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) return { ok: false, error: '语音是空的' };
    return { ok: true, bytes, ext };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}
