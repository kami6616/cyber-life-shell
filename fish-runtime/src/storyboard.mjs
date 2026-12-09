import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 分镜图（storyboard）—— 2026-11-28 接进来的插件，视频 → 几格画面 + 时间索引。
// 她的进程是 SYSTEM，PATH 里没有 ffmpeg，所以这里显式给 FFMPEG_PATH（跟 run.mjs 一致）。
// 插件本身零依赖，只调系统 ffmpeg，所以直接用 CLI 壳，不需要走 DSH 工具。
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const PKG = `${__CYBER_RT}/src/vendor/storyboard`;
const CLI = path.join(PKG, 'bin', 'storyboard.mjs');
const OUT_DIR = path.join(HOME, 'fish-soul', 'workspace', 'storyboards');
const FFMPEG = `${__CYBER_HOME}/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe`;
const MAX_MS = 240_000;

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function envFor() {
  const env = { ...process.env };
  if (!env.FFMPEG_PATH && fs.existsSync(FFMPEG)) env.FFMPEG_PATH = FFMPEG;
  return env;
}

/**
 * 一个视频出一条分镜。
 * video 可以是本机路径，也可以是 http(s) 链接（插件会自己下）。
 * 返回 { ok, file, json, text, seconds } 或 { ok:false, error }。
 */
export async function storyboardOne({ video, frames, strategy, from, to, textOnly } = {}) {
  const src = String(video ?? '').trim();
  if (!src) return { ok: false, error: '要给一个视频路径或链接' };
  const isUrl = /^https?:\/\//i.test(src);
  if (!isUrl && !fs.existsSync(src)) return { ok: false, error: '本机没这个文件：' + src };
  if (!fs.existsSync(CLI)) return { ok: false, error: '分镜插件没装好（找不到 bin/storyboard.mjs）' };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const base = path.join(OUT_DIR, 'sb-' + stamp());
  const outPng = base + '.png';
  const outJson = base + '.json';
  const argv = [CLI, src, '--out', outPng, '--manifest', outJson];
  if (Number(frames) > 0) argv.push('--frames', String(Math.min(48, Math.max(2, Math.round(Number(frames))))));
  if (strategy) argv.push('--strategy', String(strategy));
  if (Number(from) > 0) argv.push('--from', String(Number(from)));
  if (Number(to) > 0) argv.push('--to', String(Number(to)));
  if (textOnly) argv.push('--text');

  const t0 = Date.now();
  const r = await new Promise((resolve) => {
    execFile(process.execPath, argv, { cwd: PKG, env: envFor(), timeout: MAX_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
  const ms = Date.now() - t0;
  const log = (r.stdout + '\n' + r.stderr).trim();
  const lines = log.split(/\r?\n/).filter(Boolean);
  const pick = (tag) => lines.find((l) => l.startsWith('[' + tag + ']')) ?? '';
  if (r.err && !fs.existsSync(outPng)) {
    const why = (pick('sheet') || lines.slice(-3).join(' | ') || String(r.err?.message ?? r.err)).slice(0, 300);
    return { ok: false, error: '分镜没出成：' + why };
  }
  const sheetLine = pick('sheet');
  const planLine = pick('plan');
  const audioLine = pick('audio');
  const size = fs.existsSync(outPng) ? fs.statSync(outPng).size : 0;
  const bits = [];
  if (planLine) bits.push(planLine.replace(/^\[plan\]\s*/, ''));
  if (audioLine) bits.push(audioLine.replace(/^\[audio\]\s*/, ''));
  if (sheetLine) bits.push(sheetLine.replace(/^\[sheet\]\s*/, ''));
  const text = `分镜出来了（${(ms / 1000).toFixed(1)} 秒${size ? `，图 ${Math.round(size / 1024)}KB` : '，只出文字'}）：\n${bits.join('\n')}` +
    (fs.existsSync(outPng) ? `\n图：${outPng}` : '') +
    (fs.existsSync(outJson) ? `\n索引：${outJson}` : '');
  return { ok: true, file: fs.existsSync(outPng) ? outPng : null, json: fs.existsSync(outJson) ? outJson : null, text, seconds: ms / 1000 };
}
