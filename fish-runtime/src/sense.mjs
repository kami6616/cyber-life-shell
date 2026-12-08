// 感知放大层（2026-12-07）：
// 0 模型调用、纯本地轻采样——抓住生活中的「变数」（开机早晚、熬夜、活动切换、断联跨度、桌面新物）
// 以及维护「能力边界与缺口图谱」（可以暂时不会做，但必须知道世界上有这回事、自己缺哪只手）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { RUNTIME_ROOT } from './root.mjs';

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

function dayStr(ts = Date.now()) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function hhmm(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {}
}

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
  writeJson(SENSE_FILE, s);
}

/** 分类当前前台窗口/进程在做什么（只看类别与极简标题，绝不记录密码或敏感正文） */
function classifyActivity(proc = '', title = '') {
  const p = String(proc || '').toLowerCase();
  const t = String(title || '').toLowerCase();
  if (!p && !t) return { kind: 'idle', label: '电脑空着/挂机' };
  if (/lockapp|logonui|screensaver/.test(p)) return { kind: 'idle', label: '锁屏离开中' };
  if (/code|cursor|antigravity|windsurf|idea|pycharm|devenv|windowsterminal|powershell|cmd|wt|node|opencode/.test(p) || /visual studio|github|antigravity|vscode/.test(t)) {
    return { kind: 'coding', label: '在写代码/折腾技术' };
  }
  if (/apex|cs2|valorant|league|wegame|steam|terraria|minecraft|yuanshen|starrail|game|pcl/.test(p) || /steam|apex|英雄联盟|游戏/.test(t)) {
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
  if (/msedge|chrome|firefox|brave|browser|quark/.test(p)) {
    if (/小鱼|cyber life|127\.0\.0\.1:7901/.test(t)) return { kind: 'with_me', label: '正看着我的面板' };
    if (/github|docs|stackoverflow|mdn|deepseek|chatgpt|claude|gemini/.test(t)) return { kind: 'coding', label: '在查资料/研究技术' };
    return { kind: 'browsing', label: '在逛网页' };
  }
  return { kind: 'other', label: '在忙别的软件' };
}

/** 异步轻采当前桌面有主窗口的活跃进程类别（纯 PowerShell 原生命令，免 C# 编译，500ms 内完成） */
function probeForeground() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !fs.existsSync(PS)) return resolve(null);
    const ps = [
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;',
      "Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle -notmatch '^about:blank' -and $_.ProcessName -notmatch '^(TextInputHost|ApplicationFrameHost|SystemSettings|ShellExperienceHost|SearchHost|explorer|FishPet|FishTray)$' }",
      "| Sort-Object CPU -Descending | Select-Object -First 6 | ForEach-Object { $_.ProcessName + '|' + $_.MainWindowTitle }"
    ].join(' ');
    execFile(PS, ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const rows = String(stdout).trim().split(/\r?\n/).map((line) => {
        const idx = line.indexOf('|');
        if (idx < 0) return null;
        const proc = line.slice(0, idx).trim();
        const title = line.slice(idx + 1).trim().replace(/[^\u4e00-\u9fa5a-zA-Z0-9_\-·\s.:()（）《》]/g, '').slice(0, 48);
        return { proc, title, ...classifyActivity(proc, title) };
      }).filter(Boolean);
      if (!rows.length) return resolve({ proc: '', title: '', kind: 'idle', label: '桌面上没开主要软件' });
      // 优先挑出高辨识度活动（游戏 > 创作 > 写代码 > 影音 > 社交 > 逛网页）
      const prio = ['gaming', 'creative', 'coding', 'media', 'social', 'browsing', 'with_me', 'other'];
      rows.sort((a, b) => prio.indexOf(a.kind) - prio.indexOf(b.kind));
      const top = rows[0];
      const others = [...new Set(rows.slice(1, 3).map((x) => x.label).filter((l) => l !== top.label && l !== '在忙别的软件'))];
      resolve({ ...top, others });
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
        if (durMin >= 35) {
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
    if (s.activity.kind !== 'with_me') {
      bits.push(`电脑这边现在${s.activity.label}${durTag}${extra}`);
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
