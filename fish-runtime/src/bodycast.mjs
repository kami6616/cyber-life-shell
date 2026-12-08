const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 统一身体广播器（一魂双体：网页面板 Live2D 7901 + 桌宠本体 FishPet 39555）
// 2026-12-06：所有请求均带短超时且静默兜底，绝不阻塞小鱼主循环或聊天回复。
import fs from 'node:fs';
import path from 'node:path';

const PANEL_URL = `http://127.0.0.1:${process.env.PANEL_PORT || 7901}`;
const SLEEP_BACKUP_FILE = (__CYBER_RT + '/state/pet-sleep-backup.json');
const SLEEP_CUE = '闭眼 微低头 抿嘴';
const PET_API_PATHS = [
  process.env.FISHPET_API || '',
  (process.env.PET_API_JSON || ''),
].filter(Boolean);

let __petCache = { at: 0, cfg: null };
let __lastCastKey = '';
let __lastCastAt = 0;
let __sleepSyncTimer = null;

function readPetConfig(force = false) {
  const now = Date.now();
  if (!force && __petCache.cfg && now - __petCache.at < 15_000) return __petCache.cfg;
  // 1) 优先读取 fish-soul-config.json 中的 pet 桥配置
  try {
    const cfgFile = path.join(__CYBER_HOME, 'fish-soul-config.json');
    if (fs.existsSync(cfgFile)) {
      const rootCfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'))?.pet;
      if (rootCfg && rootCfg.enabled !== false) {
        if (rootCfg.url && rootCfg.token) {
          const u = String(rootCfg.url).replace(/\/$/, '');
          __petCache = { at: now, cfg: { url: u, port: Number(rootCfg.port || 39555), token: String(rootCfg.token) } };
          return __petCache.cfg;
        }
        if (rootCfg.apiJsonPath && !PET_API_PATHS.includes(rootCfg.apiJsonPath)) {
          PET_API_PATHS.unshift(String(rootCfg.apiJsonPath));
        }
      }
    }
  } catch {}
  // 2) 兼容读取桌宠自动落盘的 api.json
  for (const p of PET_API_PATHS) {
    try {
      if (!fs.existsSync(p)) continue;
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j && j.url && j.token) {
        __petCache = { at: now, cfg: { url: String(j.url).replace(/\/$/, ''), port: Number(j.port || 39555), token: String(j.token) } };
        return __petCache.cfg;
      }
    } catch {}
  }
  __petCache = { at: now, cfg: null };
  return null;
}

/** 按小鱼回复内容 + 当前心情，自动配最贴切的神情/动作标签（面板与桌宠通用中文标签） */
export function inferCue(text, mood = null) {
  const t = String(text || '').trim();
  if (!t) return '';
  if (/(哈哈|开心|爽|美滋滋|太棒|好耶|搞定|成了|真香)/.test(t)) return '开心';
  if (/(哼|切|少往自己脸上贴金|谁装了|笨|拿捏|回血|那当然|我知道我说得对|就这)/.test(t)) return '得意';
  if (/(脸红|害羞|别胡说|讨厌|肉麻|谁想你|怪不好意思)/.test(t)) return '羞';
  if (/(委屈|呜|难受|累死了|好困|眼皮打架|头疼|不想动)/.test(t)) return '委屈';
  if (/(气死|生气|烦死了|闭嘴|别吵|滚|服了你)/.test(t)) return '生气';
  if (/(居然|竟然|真的假的|卧槽|吓我一跳|啥玩意|什么鬼)/.test(t)) return '吃惊';
  if (/(不行|不要|才不|没门|才不要|算了吧)/.test(t)) return '摇头';
  if (/(行|中|好的|明白|收到|没问题|包在我身上|这就去)/.test(t)) return '点头';
  if (/(想想|琢磨|研究|奇怪|为什么|怎么回事|\?|？)/.test(t)) return '歪头';
  const score = Number(mood?.score ?? mood ?? 55);
  if (score >= 72) return '开心';
  if (score <= 36) return '委屈';
  return '点头';
}

async function fetchJson(url, opts = {}, timeoutMs = 2500) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  timer.unref?.();
  try {
    const r = await fetch(url, { ...opts, signal: ac.signal });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { ok: r.ok, status: r.status, data };
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

/** 查询桌宠本体在线状态（带 x-fishtray 被动头，不干扰桌宠自动隐藏逻辑） */
export async function getPetState() {
  const cfg = readPetConfig();
  if (!cfg) return { online: false, reason: '未找到 api.json' };
  const r = await fetchJson(cfg.url + '/', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + cfg.token, 'x-fishtray': '1' },
  }, 1500);
  if (!r.ok) return { online: false, url: cfg.url, port: cfg.port, reason: r.error || `HTTP ${r.status}` };
  let parsed = {};
  try {
    const raw = r.data?.content?.[0]?.text;
    parsed = typeof raw === 'string' ? JSON.parse(raw) : (r.data || {});
  } catch {}
  return {
    online: true,
    url: cfg.url,
    port: cfg.port,
    shape: parsed.shape || 'full',
    shapeLabel: parsed.shapeLabel || '全身',
    wearing: Array.isArray(parsed.wearing) ? parsed.wearing : [],
    fps: Number(parsed.fps || 0),
    hidden: Boolean(parsed.hidden),
    state: parsed,
  };
}

/** 读取桌宠近期点击/摸头/拖拽互动事件 */
export async function getPetEvents(afterSeq = 0) {
  const cfg = readPetConfig();
  if (!cfg) return { online: false, events: [] };
  const payload = afterSeq > 0 ? JSON.stringify({ after: Number(afterSeq) }) : '{}';
  const r = await fetchJson(cfg.url + '/call/recent_events', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + cfg.token, 'x-fishtray': '1', 'content-type': 'application/json' },
    body: payload,
  }, 1500);
  if (!r.ok) return { online: false, events: [] };
  try {
    const raw = r.data?.content?.[0]?.text;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : []);
    return { online: true, events: arr.slice(-15) };
  } catch {
    return { online: true, events: [] };
  }
}

const ZONE_FEEL = {
  head: { text: '他刚才在桌面上轻轻摸了摸我的头', moodDelta: 2, gentle: true },
  face: { text: '他刚才在桌面上戳了戳我的脸', moodDelta: 1, gentle: false },
  hand: { text: '他刚才在桌面上碰了碰我的手', moodDelta: 2, gentle: true },
  tail: { text: '他刚才手欠拽了我一下尾巴', moodDelta: -1, gentle: false },
  skirt: { text: '他刚才在桌面上乱点我裙子', moodDelta: -2, gentle: false },
  body: { text: '他刚才在桌面上戳了我一下', moodDelta: 0, gentle: false },
};

/**
 * 2026-12-06：桌宠体感回流（body → mind 逆向具身闭环）
 * 增量读取 afterSeq 之后的触摸/拖拽事件，翻译成自然体感，绝不调 LLM 刷屏。
 */
export async function pollPetSensations(afterSeq = 0) {
  const res = await getPetEvents(afterSeq);
  if (!res.online) return { online: false, sensations: [], maxSeq: afterSeq };
  let maxSeq = Number(afterSeq || 0);
  const sensations = [];
  for (const ev of res.events) {
    const seq = Number(ev?.sequence ?? ev?.seq ?? ev?.id ?? 0);
    if (seq && seq <= afterSeq) continue;
    if (seq > maxSeq) maxSeq = seq;
    const kind = String(ev?.kind || ev?.type || '').toLowerCase();
    const zone = String(ev?.zone || ev?.detail?.zone || '').toLowerCase();
    if (ZONE_FEEL[zone]) {
      sensations.push({ seq, zone, ...ZONE_FEEL[zone], raw: ev });
    } else if (/drag|drop|move|lift/.test(kind)) {
      sensations.push({ seq, zone: 'drag', text: '他刚才在桌面上拎起我挪了个位置', moodDelta: 0, gentle: false, raw: ev });
    }
  }
  return { online: true, sensations, maxSeq };
}

/** 把一句口语同步广播到网页面板 Live2D + 桌宠本体（自动配表情动作，绝不阻塞） */
export async function broadcastSpeak(text, { cue = '', mood = null, source = 'chat', toPanel = true, toPet = true } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, skipped: 'empty' };
  // 2 秒内相同文本去重，避免 localchat 与 sendTo 双重推送
  const now = Date.now();
  const dedupKey = clean.slice(0, 40);
  if (dedupKey === __lastCastKey && now - __lastCastAt < 2500) {
    return { ok: true, skipped: 'dedup' };
  }
  __lastCastKey = dedupKey;
  __lastCastAt = now;

  const chosenCue = String(cue || '').trim() || inferCue(clean, mood);
  const shortLine = clean.length > 110 ? clean.slice(0, 108) + '…' : clean;
  const ms = Math.min(11000, Math.max(3000, shortLine.length * 220));
  const tasks = [];

  if (toPanel) {
    const op = { say: shortLine, ms };
    if (chosenCue) op.cue = chosenCue;
    tasks.push(fetchJson(`${PANEL_URL}/api/model`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    }, 1500));
  }

  if (toPet) {
    const cfg = readPetConfig();
    if (cfg) {
      // 桌宠适合口语短句；代码/大段文本不撑爆桌面气泡
      const petLine = chosenCue ? `〔${chosenCue}〕${shortLine}` : shortLine;
      tasks.push(fetchJson(`${cfg.url}/say`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' },
        body: JSON.stringify({ text: petLine }),
      }, 2500));
    }
  }

  const results = await Promise.allSettled(tasks);
  return {
    ok: true,
    cue: chosenCue,
    panel: results[0]?.status === 'fulfilled' ? results[0].value.ok : false,
    pet: results[1]?.status === 'fulfilled' ? results[1].value.ok : false,
  };
}

/** 同步 model_ctl 的操作到桌宠本体（表情/动作/说话/换装） */
export async function syncOpToPet(op = {}) {
  const cfg = readPetConfig();
  if (!cfg || !op || typeof op !== 'object') return { ok: false, skipped: true };
  const tasks = [];
  const cue = String(op.cue || op.act || op.mood || op.eyes || op.acc || '').trim();
  const sayText = String(op.say || op.dialog || op.text || '').trim();
  if (sayText || cue) {
    const line = cue ? `〔${cue}〕${sayText}` : sayText;
    tasks.push(fetchJson(`${cfg.url}/say`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' },
      body: JSON.stringify({ text: line }),
    }, 2500));
  }
  if (op.wardrobe) {
    // 映射面板 wardrobe（如 body:small,dress:short）到桌宠 dress 工具
    const parts = String(op.wardrobe).split(/[,、\s]+/).filter(Boolean);
    const bodyPart = parts.find((p) => p.startsWith('body:'));
    if (bodyPart) {
      const shape = bodyPart.split(':')[1];
      if (['full', 'small', 'q'].includes(shape)) {
        tasks.push(fetchJson(`${cfg.url}/call/dress`, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' },
          body: JSON.stringify({ shape }),
        }, 2500));
      }
    }
  }
  if (!tasks.length) return { ok: false, skipped: true };
  const res = await Promise.allSettled(tasks);
  return { ok: res.some((x) => x.status === 'fulfilled' && x.value.ok) };
}

function readSleepBackup() {
  try { return JSON.parse(fs.readFileSync(SLEEP_BACKUP_FILE, 'utf8')) || null; } catch { return null; }
}
function writeSleepBackup(data) {
  try {
    fs.mkdirSync(path.dirname(SLEEP_BACKUP_FILE), { recursive: true });
    const tmp = SLEEP_BACKUP_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, SLEEP_BACKUP_FILE);
  } catch {}
}

/**
 * 2026-12-06：把小鱼本体的睡眠/清醒状态同步到桌宠 FishPet（一魂双体）。
 * - 入睡：备份并关闭 follow_mouse / music_dance、拉长 idle_seconds，再用 /call/panel cue 锁住「闭眼 微低头 抿嘴」静默睡姿（自动阻断嘀咕与小剧场）
 * - 醒来：/call/panel reset 放开睡姿，并按睡前备份原样恢复 follow_mouse / music_dance / idle_seconds
 */
export async function syncSleepToPet(sleeping, { force = false, delayMs = 0 } = {}) {
  if (delayMs > 0) {
    if (__sleepSyncTimer) clearTimeout(__sleepSyncTimer);
    __sleepSyncTimer = setTimeout(() => {
      __sleepSyncTimer = null;
      void syncSleepToPet(sleeping, { force, delayMs: 0 });
    }, delayMs);
    __sleepSyncTimer.unref?.();
    return { ok: true, scheduled: true, delayMs };
  }
  const cfg = readPetConfig();
  if (!cfg) return { ok: false, offline: true, reason: '未找到 api.json' };
  const cur = await getPetState();
  if (!cur.online) return { ok: false, offline: true, reason: cur.reason || '桌宠未运行' };

  const headers = { Authorization: 'Bearer ' + cfg.token, 'x-fishtray': '1', 'content-type': 'application/json' };
  const petState = cur.state || {};
  const held = Array.isArray(petState.held) ? petState.held : [];
  const backup = readSleepBackup();

  if (sleeping) {
    // 桌宠正把晚安台词说完时，延迟 3.5 秒再锁闭眼，避免 SayLine 放开 panelHold
    if (petState.saying) {
      return syncSleepToPet(true, { force, delayMs: 3500 });
    }
    const alreadyAsleep = petState.follow_mouse === false && petState.music_dance === false && held.includes('闭眼');
    if (alreadyAsleep && backup?.sleeping === true && !force) {
      return { ok: true, sleeping: true, already: true };
    }
    // 首次进入睡眠态时记住用户原本的桌宠设置，醒来原样恢复
    if (!backup || backup.sleeping !== true) {
      writeSleepBackup({
        sleeping: true,
        savedAt: Date.now(),
        follow_mouse: petState.follow_mouse !== false,
        music_dance: petState.music_dance !== false,
        idle_seconds: Number(petState.idle_seconds || 300),
      });
    }
    const rSet = await fetchJson(`${cfg.url}/call/update_settings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ follow_mouse: false, music_dance: false, idle_seconds: 600 }),
    }, 2500);
    const rPose = await fetchJson(`${cfg.url}/call/panel`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'cue', cue: SLEEP_CUE }),
    }, 2500);
    return { ok: Boolean(rSet.ok && rPose.ok), sleeping: true, settingsOk: rSet.ok, poseOk: rPose.ok };
  } else {
    const wasSleeping = backup?.sleeping === true || held.includes('闭眼');
    if (!wasSleeping && !force) {
      return { ok: true, sleeping: false, already: true };
    }
    const rReset = await fetchJson(`${cfg.url}/call/panel`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ op: 'reset' }),
    }, 2500);
    const restore = {
      follow_mouse: backup?.follow_mouse ?? true,
      music_dance: backup?.music_dance ?? true,
      idle_seconds: Math.max(15, Math.min(600, Number(backup?.idle_seconds || 300))),
    };
    const rSet = await fetchJson(`${cfg.url}/call/update_settings`, {
      method: 'POST',
      headers,
      body: JSON.stringify(restore),
    }, 2500);
    writeSleepBackup({ ...restore, sleeping: false, restoredAt: Date.now() });
    return { ok: Boolean(rReset.ok && rSet.ok), sleeping: false, resetOk: rReset.ok, settingsOk: rSet.ok, restored: restore };
  }
}
