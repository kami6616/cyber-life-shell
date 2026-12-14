// 丘脑门控与按需压缩（方案A：云端极轻模型按需压缩，0 显存占用，三轨分发 + LIF 神经电位联动）
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const THALAMUS_FILE = path.join(RUNTIME_ROOT, 'state', 'thalamus-state.json');

function readState() {
  try {
    if (fs.existsSync(THALAMUS_FILE)) return JSON.parse(fs.readFileSync(THALAMUS_FILE, 'utf8')) || {};
  } catch {}
  return { potential: 0, lastStimulusAt: 0, events: [] };
}

function writeState(st) {
  try {
    fs.mkdirSync(path.dirname(THALAMUS_FILE), { recursive: true });
    const tmp = `${THALAMUS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(st, null, 2), 'utf8');
    fs.renameSync(tmp, THALAMUS_FILE);
  } catch {}
}

/**
 * 显著度评估与三轨路由决策：
 * - immediate (salience >= 0.9): 直觉反射，立刻唤醒
 * - lif_charge (0.6 <= salience < 0.9): 给 LIF 神经电位充能 + 进手机信箱
 * - inbox_only (salience < 0.6): 静默进手机信箱，仅亮红点
 */
export function routeSensoryEvent(ev = {}) {
  const sal = Math.max(0, Math.min(1, Number(ev.salience ?? 0.4)));
  if (sal >= 0.9) return { track: 'immediate', charge: 35, salience: sal };
  if (sal >= 0.6) return { track: 'lif_charge', charge: Math.round(sal * 28), salience: sal };
  return { track: 'inbox_only', charge: Math.round(sal * 6), salience: sal };
}

/**
 * 把多条同源碎片事件按需压缩为 1 句客观第一人称事实摘要（仅当 >= threshold 条且传入 callLightLlm 时才调模型）
 */
export async function compressSensoryBatch(events = [], { callLightLlm = null, threshold = 8 } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : [];
  if (!list.length) return '';
  if (list.length < threshold || typeof callLightLlm !== 'function') {
    return list.slice(-3).map((e) => e.title || e.text || '').filter(Boolean).join('；').slice(0, 140);
  }
  const rawLines = list.slice(-15).map((e) => `- ${e.title || e.text || ''}`).join('\n');
  try {
    const res = await callLightLlm([
      { role: 'system', content: '你是感官摘要压缩器。用一句不超过50字的第一人称客观事实概括下面这批动静，不编造、不抒情。' },
      { role: 'user', content: rawLines },
    ], { maxTokens: 90, temperature: 0.2 });
    const txt = String(res?.text || '').trim();
    if (txt.length >= 4) return txt.slice(0, 120);
  } catch {}
  return list.slice(-3).map((e) => e.title || e.text || '').filter(Boolean).join('；').slice(0, 140);
}

/**
 * 处理感官事件流：计算路由 + 更新 LIF 电位 + 写入手机信箱（mailbox.mjs）
 */
export async function processSensoryEvents(events = [], { now = Date.now(), statePath = THALAMUS_FILE } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : [];
  if (!list.length) return { processed: 0, potential: readState().potential || 0 };

  const st = readState();
  st.potential = Number(st.potential || 0);
  st.events = Array.isArray(st.events) ? st.events : [];

  let MB = null;
  try { MB = await import('./mailbox.mjs'); } catch {}

  let charged = 0;
  for (const ev of list) {
    const route = routeSensoryEvent(ev);
    st.potential = Math.min(100, st.potential + route.charge);
    charged += route.charge;
    st.lastStimulusAt = now;
    st.events.push({ at: now, kind: ev.kind, title: String(ev.title || '').slice(0, 60), track: route.track });

    if (MB && typeof MB.put === 'function') {
      MB.put({
        kind: ev.kind === 'qq_group' ? 'qq_group' : 'other',
        from: ev.source || '感官',
        text: String(ev.title || ev.detail || '').slice(0, 240),
        meta: { salience: route.salience, track: route.track },
        dedupeKey: `sense|${ev.kind}|${String(ev.title || '').slice(0, 50)}`,
        at: now,
      });
    }
  }
  if (st.events.length > 50) st.events = st.events.slice(-50);
  writeState(st);
  return { processed: list.length, charged, potential: st.potential };
}
