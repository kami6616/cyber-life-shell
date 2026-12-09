// 反向他者视角模型（2026-12-09）：沉淀「我认为对方怎么看我」
// 不是由外部写死，而是她自己从一次次真实互动中不断修正的被注视感。
import path from 'node:path';
import { HOME } from './config.mjs';
import { readJson, writeJsonAtomic } from './io.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'other-model.json');

function load() { return readJson(FILE, {}) || {}; }
function save(d) { try { writeJsonAtomic(FILE, d, 2); } catch {} }

/** 更新她对某个联系人「他现在怎么看我」的沉淀印象 */
export function updateOtherView(whoKey, { view = '', evidence = '', now = Date.now() } = {}) {
  const k = String(whoKey || 'master').trim();
  const v = String(view || '').trim().slice(0, 120);
  if (!k || v.length < 3) return null;
  const d = load();
  const prev = d[k] || { history: [] };
  const hist = Array.isArray(prev.history) ? prev.history : [];
  if (prev.view && prev.view !== v) {
    hist.push({ at: prev.updatedAt || now, view: prev.view });
  }
  d[k] = {
    view: v,
    evidence: String(evidence || '').slice(0, 100),
    updatedAt: now,
    history: hist.slice(-8),
  };
  save(d);
  return d[k];
}

/** 读取她对某人的反向视角，作为内在被注视感注入 */
export function otherViewLine(whoKey = 'master') {
  const row = load()[String(whoKey || 'master').trim()];
  if (!row || !row.view) return '';
  return `[我觉得他此刻怎么看我] ${row.view}${row.evidence ? `（上次给我的感觉：${row.evidence}）` : ''}。`;
}
