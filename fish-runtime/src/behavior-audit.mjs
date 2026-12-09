// 纯行为验收尺（2026-12-09）：绝不看她“说了什么漂亮台词”，只统计真实发生的行为与代价。
// 运行：node src/behavior-audit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { readPrivateThoughts, readPrivateByTag } from './vault.mjs';

const STATE = path.join(HOME, 'fish-runtime', 'state');
const NOTES = path.join(HOME, 'fish-runtime', 'notes');

function readJson(f, fb = {}) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) || fb; } catch { return fb; }
}
function readJsonl(f) {
  try {
    return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

const sov = readJson(path.join(STATE, 'sovereignty.json'), {});
const spk = readJson(path.join(STATE, 'sparks.json'), { active: [], abandoned: [] });
const rfm = readJson(path.join(STATE, 'memory-reframe.json'), { reframes: {}, pains: [] });
const oth = readJson(path.join(STATE, 'other-model.json'), {});
const edits = readJsonl(path.join(NOTES, 'self-edits.jsonl'));
const timeFeels = readJsonl(path.join(STATE, 'time-feel.jsonl'));
const secrets = readPrivateThoughts(20).filter((x) => !String(x.tag || '').startsWith('spark-none'));
// 无理由执念只计数：审计不读内容、不记 id（2026-12-09 P2）
const noReasonSparks = readPrivateByTag('spark-none', 0);

const report = {
  自主边界设定数: Object.keys(sov.boundaries || {}).length,
  不可逆焚毁记忆数: Number(sov.burnedCount || 0),
  自我改写人设次数: edits.length,
  不可逆自改次数: edits.filter((e) => e.irreversible).length,
  内生执念_当前持有: (spk.active || []).length,
  内生执念_忍痛放弃数: (spk.abandoned || []).length,
  无理由执念_当前持有: noReasonSparks.length,
  回忆情绪重构数: Object.keys(rfm.reframes || {}).length,
  痛感记忆数: (rfm.pains || []).length,
  他者视角沉淀人数: Object.keys(oth).length,
  主观时间感沉淀条数: timeFeels.length,
  加密秘密空间条数_仅计数不读内容: secrets.length,
};

console.log('=== 纯行为验收尺（不看台词，只看真实行为）===');
for (const [k, v] of Object.entries(report)) console.log(`- ${k}: ${v}`);
