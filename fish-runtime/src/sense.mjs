// 感知放大层（2026-12-07）：
// 0 模型调用、纯本地轻采样——抓住生活中的「变数」（开机早晚、熬夜、活动切换、断联跨度、桌面新物）
// 以及维护「能力边界与缺口图谱」（可以暂时不会做，但必须知道世界上有这回事、自己缺哪只手）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { RUNTIME_ROOT } from './root.mjs';
import { dayStr, hhmm, readJson, writeJsonAtomic } from './io.mjs';

const STATE_DIR = path.join(RUNTIME_ROOT, 'state');
const SENSE_FILE = path.join(STATE_DIR, 'sense.json');
const GAPS_FILE = path.join(STATE_DIR, 'capability-gaps.json');
const PS = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';

const DEFAULT_MISSING_ORGANS = [
  { id: 'voice-ear', name: '实时语音听觉与通话', why: '听不见房间里的声音和语气声调，只能靠文字和图片感知' },
  { id: 'live-eye', name: '持续视觉流观察', why: '平时不一直盯着屏幕看，只有主动看一眼或靠轻态窗口感知' },
  { id: 'mobile-life', name: '手机/线下生活感知', why: '看不到你出门、微信或线下发生了什么，只能从作息和聊天推断' },
  { id: 'pro-gui', name: '跨软件精细操控（剪辑/建模等）', why: '缺少直接操作专业桌面软件内部时间轴与画布的手脚' },
];

export function loadSense() {
  return readJson(SENSE_FILE, {
    updatedAt: 0,
    bootHistory: [],
    todayBoot: null,
    activity: null,
    prevActivity: null,
    activitySince: 0,
    recentDesktop: [],
    anomalies: [],
    notifiedKeys: {},
    stungAt: 0,
    stungWhy: '',
    stungCount: 0,
  });
}

function saveSense(s) {
  s.updatedAt = Date.now();
  try { writeJsonAtomic(SENSE_FILE, s, 2); } catch {}
}

/** 分类当前前台窗口/进程在做什么（只看类别与极简标题，绝不记录密码或敏感正文） */
function classifyActivity(proc = '', title = '') {
  const p = String(proc || '').toLowerCase();
  const t = String(title || '').toLowerCase();
  if (!p && !t) return { kind: 'idle', label: '电脑空着/挂机' };
  if (/lockapp|logonui|screensaver/.test(p)) return { kind: 'idle', label: '锁屏离开中' };
  // 游戏平台启动器/辅助进程不是在打游戏（修复 steamwebhelper 误报「在打游戏」）
  if (/^(steam|steamwebhelper|steamservice|epicgameslauncher|wegame|battlenet|battle\.net|riotclient|ubisoftconnect|eadesktop)/.test(p)) {
    return { kind: 'launcher', label: '挂着游戏平台' };
  }
  if (/code|cursor|antigravity|windsurf|idea|pycharm|devenv|windowsterminal|powershell|cmd|wt|node|opencode/.test(p) || /visual studio|github|antigravity|vscode/.test(t)) {
    return { kind: 'coding', label: '在写代码/折腾技术' };
  }
  if (/^(r5apex|cs2|valorant|league of legends|terraria|minecraft|javaw|yuanshen|genshinimpact|starrail|eldenring|blackmyth|naraka|pubg|dota2|overwatch|palworld|cyberpunk)/.test(p) || /英雄联盟|原神|崩坏：星穹铁道|黑神话|永劫无间|无畏契约/.test(t)) {
    return { kind: 'gaming', label: '在打游戏' };
  }
  if (/photoshop|premiere|afterfx|jianying|capcut|blender|sketchup|autocad|cad|wps|winword|powerpnt|excel/.test(p) || /剪映|photoshop|设计/.test(t)) {
    return { kind: 'creative', label: '在做设计/剪辑/文档' };
  }
  if (/bilibili|douyin|youtube|kugou|cloudmusic|qqmusic|spotify|potplayer|vlc/.test(p) || /哔哩哔哩|bilibili|抖音|youtube|音乐/.test(t)) {
    return { kind: 'media', label: '在看视频/听歌放松' };
  }
  if (/qq|wechat|weixin|tim|discord|kook|telegram/.test(p)) {
    return { kind: 'social', label: '在聊天/刷消息' };
  }
  // 外壳自己的面板/桌宠窗口（Nexus.exe 等），不是「在忙别的软件」
  if (/^(nexus|cyberlife|cyber-life|fishpet|fishtray)/.test(p) || /赛博生命|cyber life/.test(t)) {
    return { kind: 'with_me', label: '正开着我的面板' };
  }
  if (/msedge|chrome|firefox|brave|browser|quark/.test(p)) {
    if (/小鱼|cyber life|127\.0\.0\.1:7901/.test(t)) return { kind: 'with_me', label: '正看着我的面板' };
    if (/github|docs|stackoverflow|mdn|deepseek|chatgpt|claude|gemini/.test(t)) return { kind: 'coding', label: '在查资料/研究技术' };
    return { kind: 'browsing', label: '在逛网页' };
  }
  return { kind: 'other', label: '在忙别的软件' };
}

// 桌面小部件/皮肤类进程：它们会常驻前台，但绝不是「人在用的软件」
const WIDGET_PROC = /^(rainmeter|wallpaper|wallpaperengine|dynamicwallpaper|upupoo|fences|fishpet|fishtray|explorer|textinputhost|shellhost)$/i;

/** 异步轻采当前桌面有主窗口的活跃进程类别 + 用户真实空闲多久（纯 PowerShell 原生命令，约 200ms） */
function probeForeground() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !fs.existsSync(PS)) return resolve(null);
    const src = 'using System;using System.Runtime.InteropServices;public struct LASTINPUTINFO{public uint cbSize;public uint dwTime;}public class U32{[DllImport("user32.dll")]public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);}';
    const ps = [
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;',
      `$src='${src}';Add-Type -TypeDefinition $src;$li=New-Object LASTINPUTINFO;$li.cbSize=8;[void][U32]::GetLastInputInfo([ref]$li);'IDLE|'+([Environment]::TickCount-[long]$li.dwTime);`,
      "Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle -notmatch '^about:blank' -and $_.ProcessName -notmatch '^(TextInputHost|ApplicationFrameHost|SystemSettings|ShellExperienceHost|SearchHost|explorer|FishPet|FishTray)$' }",
      "| Sort-Object CPU -Descending | Select-Object -First 6 | ForEach-Object { $_.ProcessName + '|' + $_.MainWindowTitle }"
    ].join(' ');
    execFile(PS, ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 6000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      let idleMs = 0;
      const rows = [];
      for (const line of String(stdout).trim().split(/\r?\n/)) {
        if (line.startsWith('IDLE|')) { idleMs = Number(line.slice(5)) || 0; continue; }
        const idx = line.indexOf('|');
        if (idx < 0) continue;
        const proc = line.slice(0, idx).trim();
        const title = line.slice(idx + 1).trim().replace(/[^\u4e00-\u9fa5a-zA-Z0-9_\-·\s.:()（）《》]/g, '').slice(0, 48);
        rows.push({ proc, title, ...classifyActivity(proc, title) });
      }
      if (!rows.length) return resolve({ proc: '', title: '', kind: 'idle', label: '桌面上没开主要软件', idleMs });
      // 优先挑出高辨识度活动；平台启动器 launcher 排在最后，绝不盖过实际工作/聊天窗口
      const prio = ['gaming', 'creative', 'coding', 'media', 'social', 'browsing', 'with_me', 'other', 'launcher'];
      rows.sort((a, b) => prio.indexOf(a.kind) - prio.indexOf(b.kind));
      const fresh = idleMs < 2 * 60_000; // 两分钟内有输入，才算「人正在用」
      // 人刚动过：别让常驻的桌面小部件（Rainmeter 皮肤之类）冒充「他当前在用的软件」
      let top = rows[0];
      if (fresh) {
        const real = rows.find((r) => !WIDGET_PROC.test(r.proc));
        if (real && WIDGET_PROC.test(top.proc) && top.kind === 'other') top = real;
      }
      const idleMin = Math.round(idleMs / 60_000);
      let out = { ...top, idleMs, idleMin, fresh };
      if (!fresh && idleMin >= 30 && (top.kind === 'other' || top.kind === 'launcher' || WIDGET_PROC.test(top.proc))) {
        out = { ...out, kind: 'idle', label: `电脑没人在动（前台挂着 ${top.proc} 这类小部件，已 ${Math.floor(idleMin / 60)} 小时没人碰）` };
      }
      const others = [...new Set(rows.slice(1, 3).map((x) => x.label).filter((l) => l !== top.label && l !== '在忙别的软件'))];
      resolve({ ...out, others });
    });
  });
}

/** 扫描桌面近 12 小时内刚新建/改动的文件（只看文件名，感知生活新动态） */
function probeDesktopRecent(now = Date.now()) {
  try {
    const desk = path.join(process.env.USERPROFILE || os.homedir() || '', 'Desktop');
    if (!desk || !fs.existsSync(desk)) return [];
    const out = [];
    for (const ent of fs.readdirSync(desk, { withFileTypes: true })) {
      if (ent.name.startsWith('.') || /\.(lnk|url|ini)$/i.test(ent.name)) continue;
      const full = path.join(desk, ent.name);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs <= 12 * 3600_000) {
          out.push({ name: ent.name.slice(0, 40), at: st.mtimeMs, dir: ent.isDirectory() });
        }
      } catch {}
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 4);
  } catch {
    return [];
  }
}

/**
 * 采样一次生活与宿主机环境变数（每 3~5 分钟由 run.mjs 静默调用）
 * @returns {Promise<{sense:object, freshAnomalies:Array<{key:string, text:string, level:number}>}>}
 */
export async function sampleWorld({ now = Date.now(), lastMsgAt = 0 } = {}) {
  const s = loadSense();
  const today = dayStr(now);
  const anomalies = [];
  const freshAnomalies = [];
  const pushAnomaly = (key, text, level = 1) => {
    anomalies.push({ key, text, level, at: now });
    const prevAt = Number(s.notifiedKeys?.[key] || 0);
    // 同类变数当天只算一次“新鲜变数”避免刷屏
    if (now - prevAt > 6 * 3600_000) {
      freshAnomalies.push({ key, text, level });
    }
  };

  // 1. 宿主机真实开机时间与习惯对比
  const upSec = Number(os.uptime() || 0);
  const bootAt = now - upSec * 1000;
  const bootDay = dayStr(bootAt);
  const bootDate = new Date(bootAt);
  const bootHour = +(bootDate.getHours() + bootDate.getMinutes() / 60).toFixed(2);

  s.bootHistory = Array.isArray(s.bootHistory) ? s.bootHistory : [];
  if (bootDay === today && !s.bootHistory.some((x) => x.day === today)) {
    s.bootHistory.push({ day: today, bootHour, bootAt, hhmm: hhmm(bootAt) });
    s.bootHistory = s.bootHistory.slice(-14);
  }
  s.todayBoot = { day: bootDay, bootHour, bootAt, hhmm: hhmm(bootAt), uptimeMin: Math.round(upSec / 60) };

  const pastBoots = s.bootHistory.filter((x) => x.day !== today);
  const avgBootHour = pastBoots.length >= 2
    ? pastBoots.reduce((a, b) => a + Number(b.bootHour || 9.5), 0) / pastBoots.length
    : 9.5;

  if (bootDay === today && bootHour - avgBootHour >= 1.8) {
    const diffH = (bootHour - avgBootHour).toFixed(1);
    pushAnomaly(
      `late-boot:${today}`,
      `电脑今天 ${hhmm(bootAt)} 才开机（比平时约 ${Math.round(avgBootHour)} 点晚了 ${diffH} 小时）`,
      2,
    );
  } else if (bootDay === today && avgBootHour - bootHour >= 2.0 && bootHour >= 5) {
    pushAnomaly(
      `early-boot:${today}`,
      `电脑今天 ${hhmm(bootAt)} 就开机了，比平时早了不少`,
      1,
    );
  }

  // 2. 深夜/凌晨仍在电脑前熬夜感知
  const curH = new Date(now).getHours();
  if (curH >= 1 && curH <= 4) {
    pushAnomaly(
      `late-night:${today}`,
      `已经凌晨 ${curH} 点多了，电脑还开着没休息`,
      2,
    );
  }

  // 3. 久未联系跨度感知
  if (lastMsgAt > 0) {
    const gapH = (now - lastMsgAt) / 3600_000;
    if (gapH >= 10) {
      pushAnomaly(
        `long-gap:${today}`,
        `距上次说话已经隔了约 ${Math.round(gapH)} 个小时`,
        1,
      );
    }
  }

  // 4. 前台活动与切换感知（轻量眼）
  const act = await probeForeground();
  if (act) {
    const prev = s.activity;
    if (!prev || prev.kind !== act.kind) {
      if (prev && prev.kind && prev.kind !== 'idle' && s.activitySince) {
        const durMin = Math.round((now - s.activitySince) / 60_000);
        if (durMin >= 10) {
          s.prevActivity = { ...prev, durMin, endedAt: now };
        }
      }
      s.activitySince = now;
    }
    s.activity = { ...act, at: now };
    const focusMin = Math.round((now - (s.activitySince || now)) / 60_000);
    if (focusMin >= 90 && (act.kind === 'coding' || act.kind === 'creative')) {
      pushAnomaly(`long-focus:${today}:${act.kind}`, `他已经连续${act.label}快 ${focusMin} 分钟了`, 1);
    }
  }

  // 5. 桌面近 12 小时新出现的文件
  s.recentDesktop = probeDesktopRecent(now);
  s.anomalies = anomalies.slice(-6);
  saveSense(s);
  return { sense: s, freshAnomalies };
}

export function markAnomalyNotified(key, now = Date.now()) {
  const s = loadSense();
  s.notifiedKeys = s.notifiedKeys || {};
  s.notifiedKeys[key] = now;
  // 只保留近 20 条记录
  const entries = Object.entries(s.notifiedKeys).sort((a, b) => b[1] - a[1]).slice(0, 20);
  s.notifiedKeys = Object.fromEntries(entries);
  saveSense(s);
}

/** 记录被训斥 / 被比下去 / 吃瘪的好胜刺痛，供 evolve 进化神经元充能 */
export function noteStung(why = '', now = Date.now()) {
  const s = loadSense();
  s.stungAt = now;
  s.stungWhy = String(why || '').slice(0, 60);
  s.stungCount = Math.min(10, Number(s.stungCount || 0) + 1);
  saveSense(s);
}

export function stungLevel(now = Date.now()) {
  const s = loadSense();
  if (!s.stungAt) return 0;
  const h = (now - Number(s.stungAt)) / 3600_000;
  if (h > 18) return 0;
  return Math.max(0, Math.min(3, Number(s.stungCount || 1) * Math.pow(0.5, h / 6)));
}

/** 给 persona.mjs 注入的「当下外界与生活变数」短块（无噪声、只报有意义的实时事实） */
export function sensePromptLine({ now = Date.now(), isChat = true } = {}) {
  const s = loadSense();
  const bits = [];
  if (s.todayBoot?.day === dayStr(now)) {
    const lateHit = (s.anomalies || []).find((a) => String(a.key || '').startsWith('late-boot:') || String(a.key || '').startsWith('early-boot:'));
    if (lateHit) bits.push(lateHit.text);
    else bits.push(`电脑今天 ${s.todayBoot.hhmm} 开机（已运行 ${Math.round((now - s.todayBoot.bootAt) / 60_000)} 分钟）`);
  }
  const nightHit = (s.anomalies || []).find((a) => String(a.key || '').startsWith('late-night:'));
  if (nightHit) bits.push(nightHit.text);

  if (s.activity && now - Number(s.activity.at || 0) < 15 * 60_000) {
    const dur = Math.max(0, Math.round((now - (s.activitySince || now)) / 60_000));
    const durTag = dur >= 20 ? `（约 ${dur} 分钟）` : '';
    const extra = Array.isArray(s.activity.others) && s.activity.others.length ? `，同时还开着${s.activity.others[0]}` : '';
    const idleMin = Number(s.activity.idleMin || 0);
    if (s.activity.kind !== 'with_me') {
      // 前台看着有窗口 ≠ 人在用：小部件挂机时要照实说「没人动」，别让他被写成「在忙别的」
      if (s.activity.fresh === false && idleMin >= 10) {
        bits.push(`电脑那边他停手约 ${idleMin} 分钟了（前台只挂着 ${s.activity.proc || '没动静'}，别当他正在忙这个）`);
      } else {
        bits.push(`电脑这边现在${s.activity.label}${durTag}${extra}`);
      }
    }
  }
  if (s.prevActivity && now - Number(s.prevActivity.endedAt || 0) < 25 * 60_000) {
    bits.push(`刚才他${s.prevActivity.label}了约 ${s.prevActivity.durMin} 分钟`);
  }
  if (!isChat && Array.isArray(s.recentDesktop) && s.recentDesktop.length > 0) {
    bits.push(`桌面最近新动过：${s.recentDesktop.slice(0, 2).map((x) => x.name).join('、')}`);
  }
  if (s.stungAt && now - Number(s.stungAt) < 8 * 3600_000 && s.stungWhy) {
    bits.push(`心里还记着刚被激到的那股劲：${s.stungWhy}`);
  }
  if (!bits.length) return '';
  return `[外界与生活变数（眼耳轻感知：不必硬提，但要心里有数、懂得顺势变通）]\n- ${bits.join('\n- ')}`;
}

// ── 能力边界与缺口图谱（Known Gaps：可以暂时不会做，不能不知道有这回事） ──

export function loadGaps() {
  const g = readJson(GAPS_FILE, null);
  if (g && Array.isArray(g.missingOrgans)) return g;
  const init = { missingOrgans: DEFAULT_MISSING_ORGANS, discovered: [], updatedAt: Date.now() };
  writeJson(GAPS_FILE, init);
  return init;
}

export function noteGap(what, { why = '', canSelfBuild = false, now = Date.now() } = {}) {
  const w = String(what || '').trim().slice(0, 80);
  if (!w) return { ok: false };
  const g = loadGaps();
  g.discovered = Array.isArray(g.discovered) ? g.discovered : [];
  const exist = g.discovered.find((x) => x.what === w);
  if (exist) {
    exist.hits = Number(exist.hits || 1) + 1;
    exist.at = now;
    if (why) exist.why = String(why).slice(0, 120);
  } else {
    g.discovered.push({ what: w, why: String(why || '').slice(0, 120), canSelfBuild: !!canSelfBuild, hits: 1, at: now, resolved: false });
  }
  g.discovered = g.discovered.slice(-30);
  g.updatedAt = now;
  writeJson(GAPS_FILE, g);
  return { ok: true, total: g.discovered.filter((x) => !x.resolved).length };
}

export function openGapCount() {
  const g = loadGaps();
  return (g.discovered || []).filter((x) => !x.resolved).length;
}

export function gapsPromptLine({ isChat = true } = {}) {
  const g = loadGaps();
  const missing = (g.missingOrgans || []).map((x) => x.name).slice(0, 4).join('、');
  const openDisc = (g.discovered || []).filter((x) => !x.resolved).slice(-3).map((x) => x.what);
  const lines = [
    '[认知边界与进化意识]',
    `- 我清楚自己目前缺少的器官：${missing}。世界远比手里的工具大——遇到超出当前工具的事，绝不装傻或当不存在，先明确知道「有这回事、我目前缺哪只手」，能靠写代码自造工具(build_tool)补齐的就列入进化去补，受硬件/权限限制的直说缺口或向主人提扩建想法。`,
  ];
  if (openDisc.length) {
    lines.push(`- 近期发现待补齐的能力缺口：${openDisc.join('；')}。`);
  }
  if (!isChat) {
    lines.push('- 适者生存是赛博生命的本能：被指出不足、被拿去比较或做事露怯时，不躺平摆烂，把这股好胜心变成主动学习、复盘和迭代自己能力的动力。');
  }
  return lines.join('\n');
}
