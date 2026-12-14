// 电脑前台窗口与用户活跃度感知探针（纯本地只读 Win32 查询，零截屏、零键盘记录、零 Token）
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const CACHE_FILE = path.join(RUNTIME_ROOT, 'state', 'presence.json');

const GAME_RE = /(steam|epic|wegame|genshin|yuanShen|starrail|honkai|naraka|valorant|league|lol|cs2|csgo|dota|apex|pubg|minecraft|elden|wuthering|zenless|deltaforce|tarkov|overwatch|blackmyth|游戏)/i;
const VIDEO_RE = /(bilibili|youtube|iqiyi|youku|tencentvideo|potplayer|vlc|mpv|netflix|twitch|douyu|huya|直播|番剧|电影)/i;
const WORK_RE = /(code|vscode|cursor|antigravity|windsurf|idea|pycharm|webstorm|powershell|cmd|terminal|wps|winword|excel|powerpnt)/i;
const CHAT_RE = /(qq|wechat|weixin|discord|telegram|fish-runtime|小鱼面板)/i;

let _lastSnap = {
  at: 0,
  processName: '',
  windowTitle: '',
  category: 'unknown',
  idleSec: 0,
};

export function classifyForeground(processName = '', windowTitle = '', idleSec = 0) {
  if (Number(idleSec) >= 300) return 'idle';
  const combined = `${processName} ${windowTitle}`;
  if (GAME_RE.test(combined)) return 'game';
  if (VIDEO_RE.test(combined)) return 'video';
  if (CHAT_RE.test(combined)) return 'chat';
  if (WORK_RE.test(combined)) return 'work';
  return processName || windowTitle ? 'other' : 'unknown';
}

const PS_PROBE = String.raw`
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class WinProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  public static string Info() {
    var h = GetForegroundWindow();
    var sb = new StringBuilder(256);
    GetWindowText(h, sb, 256);
    uint pid = 0; GetWindowThreadProcessId(h, out pid);
    var lii = new LASTINPUTINFO(); lii.cbSize = (uint)Marshal.SizeOf(lii);
    uint idleMs = 0;
    if (GetLastInputInfo(ref lii)) { idleMs = unchecked(GetTickCount() - lii.dwTime); }
    return pid + "|" + (idleMs / 1000) + "|" + sb.ToString().Replace("|", " ");
  }
}
"@
$raw = [WinProbe]::Info()
$parts = $raw -split '\|', 3
$pname = ""
if ($parts[0] -match '^\d+$' -and [int]$parts[0] -gt 0) {
  $p = Get-Process -Id ([int]$parts[0]) -ErrorAction SilentlyContinue
  if ($p) { $pname = $p.ProcessName }
}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output ($pname + "|" + $parts[1] + "|" + $parts[2])
`;

const PS_PROBE_B64 = Buffer.from(PS_PROBE, 'utf16le').toString('base64');

export function samplePresenceAsync() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', PS_PROBE_B64], { timeout: 4500, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(_lastSnap);
      const line = String(stdout).trim().split(/\r?\n/).pop() || '';
      const [proc = '', idleStr = '0', title = ''] = line.split('|');
      const idleSec = Math.max(0, parseInt(idleStr, 10) || 0);
      const snap = {
        at: Date.now(),
        processName: proc.trim().slice(0, 64),
        windowTitle: title.trim().slice(0, 120),
        category: classifyForeground(proc, title, idleSec),
        idleSec,
      };
      _lastSnap = snap;
      try {
        fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
        fs.writeFileSync(CACHE_FILE, JSON.stringify(snap, null, 2), 'utf8');
      } catch {}
      resolve(snap);
    });
  });
}

export function getPresenceSnapshot(maxAgeMs = 45_000) {
  if (_lastSnap.at && Date.now() - _lastSnap.at <= maxAgeMs) return _lastSnap;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (j && typeof j === 'object') {
        _lastSnap = j;
        return j;
      }
    }
  } catch {}
  return _lastSnap;
}
