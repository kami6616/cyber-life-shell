// 无头 Edge 渲染画面 → PNG 帧 →（可选）mp4。给小鱼做视频用。
// p5 / p5.brush / 纯 Canvas2D 都行：页面只要提供 window.__ready 和 window.__setT(t秒)，
// 每帧由这里逐帧设时间、截图，所以动画是确定的，不会卡在负载上。
//
// 用法:
//   node render.mjs <sketch.html> --out <目录> [--fps 24] [--seconds 10] [--width 1080] [--height 1080] [--mp4] [--still]
//
// 例:
//   node render.mjs p5-skeleton.html --out <CYBER_HOME>/fish-runtime/tmp/v1 --seconds 6 --fps 30 --mp4
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const FFMPEG = (process.env.FFMPEG_PATH || 'ffmpeg');

function argv() {
  const a = process.argv.slice(2);
  const o = { html: a[0], out: null, fps: 24, seconds: 10, width: 1080, height: 1080, mp4: false, still: false, at: null };
  for (let i = 1; i < a.length; i += 1) {
    const k = a[i];
    if (k === '--out') o.out = a[++i];
    else if (k === '--fps') o.fps = Number(a[++i]);
    else if (k === '--seconds') o.seconds = Number(a[++i]);
    else if (k === '--width') o.width = Number(a[++i]);
    else if (k === '--height') o.height = Number(a[++i]);
    else if (k === '--at') o.at = String(a[++i]).split(',').map(Number);
    else if (k === '--mp4') o.mp4 = true;
    else if (k === '--still') o.still = true;
  }
  return o;
}

const o = argv();
if (!o.html || !fs.existsSync(o.html)) {
  console.error('用法: node render.mjs <sketch.html> --out <目录> [--fps 24] [--seconds 10] [--width 1080] [--height 1080] [--mp4] [--still]');
  process.exit(2);
}
if (!o.out) o.out = path.join(path.dirname(o.html), 'frames-' + Date.now());
const framesDir = path.join(o.out, 'frames');
fs.mkdirSync(framesDir, { recursive: true });

const fileUrl = 'file:///' + path.resolve(o.html).replace(/\\/g, '/');

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--disable-gpu', '--allow-file-access-from-files', '--hide-scrollbars', '--mute-audio', '--no-first-run'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: o.width, height: o.height, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('[页面错误]', String(e && e.message || e).slice(0, 300)));
  await page.goto(fileUrl, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__ready === true', { timeout: 60000 });
  const total = o.still ? (o.at ? o.at.length : 1) : Math.max(1, Math.round(o.fps * o.seconds));
  for (let i = 0; i < total; i += 1) {
    const t = o.at ? o.at[i] : i / o.fps;
    await page.evaluate((tt) => window.__setT(tt), t);
    await page.screenshot({ path: path.join(framesDir, `f${String(i).padStart(5, '0')}.png`), type: 'png' });
  }
  console.log(`帧: ${total} 张 → ${framesDir}`);
} finally {
  await browser.close();
}

if (o.mp4) {
  const mp4 = path.join(o.out, 'out.mp4');
  const r = spawnSync(FFMPEG, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-framerate', String(o.fps), '-i', path.join(framesDir, 'f%05d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', mp4,
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('转 mp4 失败:', String(r.stderr || '').slice(-400));
    process.exit(1);
  }
  console.log('mp4:', mp4);
}
