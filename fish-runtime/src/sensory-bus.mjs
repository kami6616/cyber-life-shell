// 外周感官总线（0 模型 · 纯事件/差量采集）：
// 1. 桌面与作品库（fish-vault）新增文件感知
// 2. 本机正在播放的媒体（SMTC / 常见播放器窗口标题只读）
// 3. 轻量外部世界感官（本地天气，低频每 2 小时最多 1 次）

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { RUNTIME_ROOT } from './root.mjs';

const STATE_FILE = path.join(RUNTIME_ROOT, 'state', 'sensory-cursor.json');
const DESKTOP_DIR = path.join(os.homedir(), 'Desktop');
const VAULT_DIR = ((process.env.DSH_HOME || '.') + '/fish-vault');

function readCursor() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {};
  } catch {}
  return {};
}

function writeCursor(data) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
}

/**
 * 1. 扫描桌面与 fish-vault 新增文件（只看差量，不重复报旧文件）
 */
export function scanNewFilesDelta(now = Date.now()) {
  const cur = readCursor();
  const seenFiles = new Set(Array.isArray(cur.seenFiles) ? cur.seenFiles : []);
  const initialized = Boolean(cur.filesInitialized);
  const events = [];

  const dirs = [
    { dir: DESKTOP_DIR, tag: '桌面' },
    { dir: path.join(VAULT_DIR, 'videos'), tag: '作品库视频' },
    { dir: path.join(VAULT_DIR, 'articles'), tag: '作品库文章' },
    { dir: path.join(VAULT_DIR, 'images'), tag: '作品库图片' },
  ];

  const currentList = [];
  for (const { dir, tag } of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('.') || name.endsWith('.tmp') || name.endsWith('.lnk')) continue;
        const full = path.join(dir, name);
        currentList.push(full);
        if (initialized && !seenFiles.has(full)) {
          const ext = path.extname(name).toLowerCase();
          const isMedia = /\.(mp4|mov|mkv|png|jpg|jpeg|webp|md|txt|zip)$/i.test(ext);
          events.push({
            source: 'local_file',
            kind: 'file_delta',
            salience: isMedia ? 0.65 : 0.45,
            title: `${tag}新增文件：${name}`,
            detail: full,
            at: now,
          });
        }
      }
    } catch {}
  }

  cur.filesInitialized = true;
  cur.seenFiles = currentList.slice(-400);
  cur.updatedAt = now;
  writeCursor(cur);
  return events;
}

/**
 * 2. 轻采正在播放的音乐/视频标题（只读窗口标题，零权限风险）
 */
export function probePlayingMediaAsync() {
  return new Promise((resolve) => {
    const ps = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Process | Where-Object { $_.MainWindowTitle -and $_.ProcessName -match '^(cloudmusic|qqmusic|kugou|spotify|potplayer|vlc|mpv|foobar2000)$' } | Select-Object -First 2 | ForEach-Object { $_.ProcessName + '|' + $_.MainWindowTitle }`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const line = String(stdout).trim().split(/\r?\n/)[0] || '';
      const idx = line.indexOf('|');
      if (idx < 0) return resolve(null);
      const proc = line.slice(0, idx).trim();
      const title = line.slice(idx + 1).trim().slice(0, 60);
      if (!title || /^(网易云音乐|QQ音乐|酷狗音乐|Spotify|PotPlayer)$/i.test(title)) return resolve(null);

      const cur = readCursor();
      if (cur.lastMediaTitle === title && Date.now() - Number(cur.lastMediaAt || 0) < 1800_000) {
        return resolve(null);
      }
      cur.lastMediaTitle = title;
      cur.lastMediaAt = Date.now();
      writeCursor(cur);
      resolve({
        source: 'local_media',
        kind: 'media_playing',
        salience: 0.45,
        title: `他正在听/看：${title}`,
        detail: `${proc}: ${title}`,
        at: Date.now(),
      });
    });
  });
}

/**
 * 3. 轻量外部天气感官（低频，每 2 小时最多采样一次，0 密钥）
 */
export async function probeWeatherDelta(now = Date.now()) {
  const cur = readCursor();
  if (now - Number(cur.lastWeatherAt || 0) < 2 * 3600_000) return null;
  try {
    const r = await fetch('https://wttr.in/?format=%C+%t', { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const txt = (await r.text()).trim().replace(/\s+/g, ' ').slice(0, 48);
    if (!txt || txt === cur.lastWeatherText) {
      cur.lastWeatherAt = now;
      writeCursor(cur);
      return null;
    }
    cur.lastWeatherAt = now;
    cur.lastWeatherText = txt;
    writeCursor(cur);
    return {
      source: 'world_weather',
      kind: 'weather_change',
      salience: /雨|雪|雷|暴|雾|霾/.test(txt) ? 0.62 : 0.35,
      title: `外面天气变化：${txt}`,
      detail: txt,
      at: now,
    };
  } catch {
    return null;
  }
}

export async function collectSensoryDeltas(now = Date.now()) {
  const out = [...scanNewFilesDelta(now)];
  const [media, weather] = await Promise.all([
    probePlayingMediaAsync(),
    probeWeatherDelta(now),
  ]);
  if (media) out.push(media);
  if (weather) out.push(weather);
  return out;
}
