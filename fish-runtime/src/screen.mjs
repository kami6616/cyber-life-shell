// 看你屏幕（2026-11-25 主人说「加一个能看到我电脑屏幕的能力，比如看我在干嘛」）
//
// 只用系统自带的东西：PowerShell + System.Drawing 截一张图，再交给看图的模型描述。
// 三条自己守的规矩：
//   1) 看一眼就说一句「他在干嘛」，不把整屏文字抄下来（可能有密码、私信、别人的隐私）。
//   2) 截到的图只留最近 3 张，一天最多留 12 张，其余看完就删。
//   3) 他不在电脑前（锁屏/黑屏/只有桌面）就如实说，不编。

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME } from './config.mjs';
import { lookImage } from './see.mjs';

const PS = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const SHOT_DIR = path.join(HOME, 'fish-runtime', 'state', 'screens');
const SHOT_LOG = path.join(HOME, 'fish-runtime', 'notes', 'screen.jsonl');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function dayStr(now = Date.now()) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function runPs(script, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const buf = [];
    const err = [];
    const p = spawn(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
    }, timeoutMs);
    p.stdout.on('data', (b) => buf.push(b));
    p.stderr.on('data', (b) => err.push(b));
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(buf).toString('utf8').trim(), err: Buffer.concat(err).toString('utf8').trim() });
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out: '', err: String(e?.message || e) });
    });
  });
}

/** 现在开着哪些窗口（他大概在干什么） */
export async function windows() {
  const script = `
$ErrorActionPreference='SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$rows = Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object ProcessName, MainWindowTitle
$rows | ForEach-Object { $_.ProcessName + "\`t" + $_.MainWindowTitle }
`;
  const r = await runPs(script, { timeoutMs: 15000 });
  if (r.code !== 0 && r.out === '') return { ok: false, error: r.err || '读不到窗口' };
  const list = r.out
    .split('\n')
    .map((s) => s.replace(/\r$/, ''))
    .filter((s) => s.includes('\t'))
    .map((s) => {
      const [proc, ...rest] = s.split('\t');
      return { proc: proc.trim(), title: rest.join('\t').trim() };
    })
    .filter((x) => x.title !== '');
  return { ok: true, list };
}

/** 截一张屏（缩到宽 1280 以内，省 token），返回文件路径与尺寸
 * 2026-11-29：加 jpeg + 更小宽度——看一眼从 3~8 秒压到 1.5~2 秒（qwen3-vl-plus 拿 960 宽 jpeg
 * 只要 1.3 秒，1280 宽 png 要 2.7 秒），真人看一眼 0.2 秒，这个差距是能追一点是一点。 */
export async function capture({ maxWidth = 1280, now = Date.now(), format = 'png', quality = 72 } = {}) {
  ensureDir(SHOT_DIR);
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const file = path.join(SHOT_DIR, `shot-${dayStr(now)}-${now}.${ext}`);
  const saveLine =
    format === 'jpeg'
      ? `$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$pr = New-Object System.Drawing.Imaging.EncoderParameters 1
$pr.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ${Number(quality)}
$nb.Save('${file.replace(/\\/g, '\\\\')}', $enc, $pr)`
      : `$nb.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)`;
  const script = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$w = $vs.Width; $h = $vs.Height
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size)
$maxW = ${Number(maxWidth)}
$scale = 1.0
if ($w -gt $maxW) { $scale = $maxW / $w }
if ($scale -lt 1.0) {
  $nw = [int]($w * $scale); $nh = [int]($h * $scale)
  $nb = New-Object System.Drawing.Bitmap $nw, $nh
  $ng = [System.Drawing.Graphics]::FromImage($nb)
  $ng.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $ng.DrawImage($bmp, 0, 0, $nw, $nh)
  ${saveLine}
  $ng.Dispose(); $nb.Dispose()
  "$nw x $nh"
} else {
  $nb = $bmp
  ${saveLine}
  "$w x $h"
}
$g.Dispose(); $bmp.Dispose()
`;
  const r = await runPs(script, { timeoutMs: 25000 });
  if (!fs.existsSync(file)) return { ok: false, error: (r.err || '截图没生成').slice(0, 300) };
  const size = fs.statSync(file).size;
  return { ok: true, file, size, dims: r.out };
}

/** 清旧图：只留最近 3 张，当天最多 12 张 */
export function pruneShots({ keep = 3, perDay = 30, now = Date.now() } = {}) {
  try {
    ensureDir(SHOT_DIR);
    const files = fs
      .readdirSync(SHOT_DIR)
      .filter((f) => f.endsWith('.png'))
      .map((f) => ({ f, p: path.join(SHOT_DIR, f), m: fs.statSync(path.join(SHOT_DIR, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    const today = dayStr(now);
    let seenToday = 0;
    for (const x of files) {
      const isToday = x.f.includes(`shot-${today}-`);
      const keepIt = files.indexOf(x) < keep && (isToday ? seenToday < perDay : false);
      if (isToday) seenToday += 1;
      if (!keepIt) {
        try {
          fs.unlinkSync(x.p);
        } catch {}
      }
    }
  } catch {}
}

/** 快速看一眼：960 宽 jpeg + 一句话，1.5~2 秒。他问「我在干嘛」这种就用这条。 */
export async function lookScreenFast({ question = '', now = Date.now() } = {}) {
  const cap = await capture({ now, maxWidth: 960, format: 'jpeg', quality: 70 });
  if (!cap.ok) return { ok: false, error: cap.error };
  const ask =
    '这张屏幕上他在干什么？第一人称，一到两句，不超过三十字。' + (question ? `另外：${String(question).slice(0, 60)}` : '');
  try {
    const r = await lookImage(cap.file, { prompt: ask, mediaType: 'image/jpeg', maxTokens: 120 });
    const text = String(r?.seen ?? '').trim();
    pruneShots({ now });
    if (!text) return { ok: false, error: '看图的模型没回话', file: cap.file };
    try {
      ensureDir(path.dirname(SHOT_LOG));
      fs.appendFileSync(SHOT_LOG, JSON.stringify({ at: now, text: text.slice(0, 300), dims: cap.dims, fast: true }) + '\n', 'utf8');
    } catch {}
    return { ok: true, text, file: cap.file, dims: cap.dims };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

/** 看一眼他的屏幕，用第一人称说他在干嘛 */
export async function lookScreen({ question = '', now = Date.now() } = {}) {
  const cap = await capture({ now });
  if (!cap.ok) return { ok: false, error: cap.error };
  const ask =
    '这是我主人的电脑屏幕。用第一人称两三句话说出：他在干什么（哪个窗口、在做什么事）、屏幕上有没有明显的字（只念跟「他在干嘛」有关的，不要抄密码、私信、别人的隐私）。' +
    (question ? `另外回答：${String(question).slice(0, 80)}` : '');
  let text = '';
  try {
    const r = await lookImage(cap.file, { prompt: ask, mediaType: 'image/png' });
    text = r?.ok ? r.seen : '';
  } catch (e) {
    text = '';
  }
  pruneShots({ now });
  if (!String(text || '').trim()) return { ok: false, error: '看图的模型没回话', file: cap.file };
  try {
    ensureDir(path.dirname(SHOT_LOG));
    fs.appendFileSync(
      SHOT_LOG,
      JSON.stringify({ at: now, text: String(text).slice(0, 400), dims: cap.dims, question: String(question || '') }) + '\n',
      'utf8'
    );
  } catch {}
  return { ok: true, text: String(text).slice(0, 500), file: cap.file };
}

/** 最近看过的屏幕（给她自己回想） */
export function recentScreens({ limit = 2, now = Date.now() } = {}) {
  try {
    if (!fs.existsSync(SHOT_LOG)) return [];
    const lines = fs.readFileSync(SHOT_LOG, 'utf8').split('\n').filter(Boolean);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        const o = JSON.parse(lines[i]);
        const mins = (now - o.at) / 60000;
        if (mins > 180) break;
        out.push({ at: o.at, text: o.text, mins: Math.round(mins) });
      } catch {}
    }
    return out.reverse();
  } catch {
    return [];
  }
}
