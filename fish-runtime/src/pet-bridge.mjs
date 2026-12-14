// 桌宠反向唤醒与安全可控的轻推鼠标桥接（纯本地 Win32，带冷却与用户猛甩即让权护栏）
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const PET_CMD_QUEUE = [];
let _lastNudgeAt = 0;
const NUDGE_COOLDOWN_MS = 10 * 60_000;

export function enqueuePetCommand(cmd = {}) {
  const item = {
    id: `pet_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    action: String(cmd.action || 'summon'),
    say: String(cmd.say || '').slice(0, 120),
    mood: String(cmd.mood || '').slice(0, 16),
  };
  PET_CMD_QUEUE.push(item);
  if (PET_CMD_QUEUE.length > 20) PET_CMD_QUEUE.shift();
  return item;
}

export function drainPetCommands() {
  if (!PET_CMD_QUEUE.length) return [];
  return PET_CMD_QUEUE.splice(0, PET_CMD_QUEUE.length);
}

/**
 * 拉起桌宠窗口到前台，并在需要时同步弹出一句气泡
 */
export function summonDesktopPet({ say = '', mood = '委屈' } = {}) {
  const cmd = enqueuePetCommand({ action: 'summon', say, mood });
  // 若桌面悬浮球/桌宠脚本在后台或尚未拉起，顺手通过 launch-ball.vbs 唤醒或置顶面板窗口
  const launchVbs = path.join(RUNTIME_ROOT, 'tools', 'launch-ball.vbs');
  if (fs.existsSync(launchVbs)) {
    execFile('wscript.exe', ['//nologo', launchVbs], { windowsHide: true }, () => {});
  }
  // 同时通过本地面板 /api/model 投递气泡（如果面板或桌宠视图开着）
  if (say) {
    fetch('http://127.0.0.1:' + (process.env.PANEL_PORT || 7901) + '/api/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ say, ms: 6500, mood }),
    }).catch(() => {});
  }
  return { ok: true, cmd };
}

// 安全可控的轻推鼠标：仅短时轻拉 1.4 秒引起注意，绝不模拟点击/按键；检测到用户反向大幅移动立刻松手
const PS_NUDGE_MOUSE = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class SafeMouseNudge {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  public static string Nudge() {
    POINT p;
    if (!GetCursorPos(out p)) return "ERR";
    int lastX = p.X, lastY = p.Y;
    for (int i = 0; i < 28; i++) {
      POINT cur;
      GetCursorPos(out cur);
      // 若用户自己猛拉鼠标（与上一步预期位置偏差 > 35px），立即让权松手
      if (Math.Abs(cur.X - lastX) > 35 || Math.Abs(cur.Y - lastY) > 35) {
        return "YIELDED";
      }
      int dx = (i % 4 < 2) ? 6 : -6;
      int dy = (i < 14) ? 2 : -2;
      int nx = cur.X + dx;
      int ny = cur.Y + dy;
      SetCursorPos(nx, ny);
      lastX = nx; lastY = ny;
      Thread.Sleep(45);
    }
    return "DONE";
  }
}
"@
Write-Output ([SafeMouseNudge]::Nudge())
`;

export function nudgeMouseSafely({ say = '', mood = '撒娇', now = Date.now(), bypassCooldown = false } = {}) {
  if (!bypassCooldown && now - _lastNudgeAt < NUDGE_COOLDOWN_MS) {
    const leftMin = Math.ceil((NUDGE_COOLDOWN_MS - (now - _lastNudgeAt)) / 60_000);
    return Promise.resolve({ ok: false, reason: 'COOLDOWN', message: `轻推鼠标冷却中（还剩 ${leftMin} 分钟）` });
  }
  _lastNudgeAt = now;
  const sum = summonDesktopPet({ say, mood });
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_NUDGE_MOUSE], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve({ ok: false, reason: 'EXEC_ERR', cmd: sum.cmd });
      const status = String(stdout || '').trim().split(/\r?\n/).pop() || 'DONE';
      resolve({ ok: true, status, cmd: sum.cmd });
    });
  });
}
