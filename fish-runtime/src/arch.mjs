const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 主人：把零零散散的东西整理成四层——感知、大脑、神经、成长。
// 这个文件是四层在代码里的落点：登记每一层、以及「信号」往哪里记。
// 它只记账，不改变任何行为；图与清单在 <CYBER_HOME>\free-work\arch\layers.png / layers.md。
import fs from 'node:fs';
import path from 'node:path';

export const LAYERS = {
  perceive: { name: '感知', desc: '外面的事变成信号：他说话、群、私信、图、视频、屏幕、网页、平台数据' },
  brain: { name: '大脑', desc: '理解 → 推理 → 决策 → 产生信号' },
  nerve: { name: '神经', desc: '把信号送到嘴/手/脚/各器官，收反应' },
  grow: { name: '成长', desc: '记忆、学习、复盘、写自己的代码' },
};

const DIR = (__CYBER_RT + '/logs');

function dayFile(now = Date.now()) {
  const d = new Date(now);
  const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return path.join(DIR, 'signals-' + stamp + '.jsonl');
}

/** 记一条信号：哪一层、什么动作、带一点上下文（截断，别把正文写进来） */
export function signal(layer, kind, extra = {}) {
  try {
    if (!LAYERS[layer]) return;
    const brief = {};
    for (const [k, v] of Object.entries(extra)) {
      const s = typeof v === 'string' ? v : JSON.stringify(v);
      brief[k] = String(s ?? '').slice(0, 80);
    }
    fs.appendFileSync(dayFile(), JSON.stringify({ at: Date.now(), layer, name: LAYERS[layer].name, kind, ...brief }) + '\n', 'utf8');
  } catch {}
}

export function layerOf(kind) {
  const k = String(kind || '');
  if (/^(chat|dm|group|image|video|voice|screen|web|platform)$/.test(k)) return 'perceive';
  if (/^(decide|think|judge|react)$/.test(k)) return 'brain';
  if (/^(tool|say|send|dispatch)$/.test(k)) return 'nerve';
  return 'grow';
}

export function todayCounts(now = Date.now()) {
  const out = { perceive: 0, brain: 0, nerve: 0, grow: 0 };
  try {
    const lines = fs.readFileSync(dayFile(now), 'utf8').trim().split('\n');
    for (const l of lines) {
      try { const o = JSON.parse(l); if (out[o.layer] !== undefined) out[o.layer] += 1; } catch {}
    }
  } catch {}
  return out;
}
