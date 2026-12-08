#!/usr/bin/env node
/**
 * 灵魂与记忆「拎包入住」导入器 (scripts/import-soul.mjs)
 *
 * 用法示例：
 *   1) 导入人设/角色卡（支持 SillyTavern V2 JSON、Markdown 或纯文本）：
 *      node scripts/import-soul.mjs --persona ./my-character.json
 *      node scripts/import-soul.mjs --persona ./my-persona.md --name "团子"
 *
 *   2) 导入历史记忆（支持 .md / .txt 按段或列表条导入、.json / .jsonl 对话或记忆导入）：
 *      node scripts/import-soul.mjs --memories ./old-memories.md
 *      node scripts/import-soul.mjs --memories ./chat-export.jsonl --importance 3
 *
 *   3) 一次全迁入：
 *      node scripts/import-soul.mjs --name "团子" --master "阿明" --persona ./card.json --memories ./mem.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { ensureSoulDb } from '../fish-runtime/src/init-db.mjs';
import { openDb, remember } from '../fish-runtime/src/memory.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);

function argVal(flag, fallback = '') {
  const i = args.indexOf(flag);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  const eq = args.find((a) => a.startsWith(flag + '='));
  return eq ? eq.slice(flag.length + 1) : fallback;
}

if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
  console.log(`
Cyber-Life Shell · 灵魂与记忆拎包入住工具

用法:
  npm run import-soul -- --persona <角色卡.json或人设.md> [--memories <记忆.md|.txt|.json|.jsonl>] [--name 名字] [--master 主人称呼]

参数:
  --name <名字>        设置角色名字（同步更新 fish-soul-config.json 与 persona.json）
  --master <称呼>      设置主人称呼（写入 fish-soul-config.json）
  --persona <路径>     导入人设文件：支持 SillyTavern chara_card_v2 (.json) / Markdown (.md) / 文本 (.txt)
  --memories <路径>    导入记忆文件：支持 Markdown 列表、纯文本段落、JSON 数组或 JSONL（自动去重写入 soul.db）
  --kind <类型>        记忆分类，默认 fact（可选: fact / event / preference / relation）
  --importance <1-5>   导入记忆默认重要度，默认 3
`);
  process.exit(0);
}

const personaFile = argVal('--persona');
const memoriesFile = argVal('--memories');
let newName = argVal('--name');
const newMaster = argVal('--master');
const memKind = argVal('--kind', 'fact');
const memImportance = Math.max(1, Math.min(5, Number(argVal('--importance', '3')) || 3));

const dbPath = path.join(ROOT, 'fish-soul', 'soul.db');
ensureSoulDb(dbPath);

// 1. 导入人设与角色卡
if (personaFile) {
  const abs = path.resolve(personaFile);
  if (!fs.existsSync(abs)) {
    console.error(`[import-soul] 找不到人设文件: ${abs}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(abs, 'utf8');
  let desc = '';
  let cardName = newName;
  if (/\.json$/i.test(abs)) {
    const j = JSON.parse(raw);
    const d = j.data || j;
    cardName = cardName || String(d.name || j.name || '').trim();
    const parts = [
      d.description,
      d.personality ? `\n## 性格\n${d.personality}` : '',
      d.scenario ? `\n## 背景与关系\n${d.scenario}` : '',
      d.first_mes ? `\n## 口吻参考\n${d.first_mes}` : '',
      d.system_prompt ? `\n## 额外约定\n${d.system_prompt}` : '',
    ].filter(Boolean);
    desc = parts.join('\n').trim();
  } else {
    desc = raw.trim();
  }
  if (!desc) {
    console.error('[import-soul] 人设内容为空，已取消');
    process.exit(1);
  }
  newName = cardName || newName || '小鱼';
  const card = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: { name: newName, description: desc },
  };
  fs.mkdirSync(path.join(ROOT, 'fish-soul'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'fish-soul', 'persona.json'), JSON.stringify(card, null, 2), 'utf8');
  fs.writeFileSync(path.join(ROOT, 'fish-runtime', 'prompts', 'persona.md'), desc + '\n', 'utf8');
  console.log(`[import-soul] 已导入人设「${newName}」（${desc.length} 字） -> fish-soul/persona.json & prompts/persona.md`);
}

// 2. 更新配置文件里的角色名与主人称呼
if (newName || newMaster) {
  const cfgPath = path.join(ROOT, 'fish-soul-config.json');
  const exPath = path.join(ROOT, 'fish-soul-config.example.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(fs.existsSync(cfgPath) ? cfgPath : exPath, 'utf8')); } catch {}
  if (newName) {
    cfg.agentName = newName;
    cfg.callNames = Array.from(new Set([newName, ...(Array.isArray(cfg.callNames) ? cfg.callNames : [])]));
    cfg.qq = cfg.qq || {};
    cfg.qq.callNames = cfg.callNames;
  }
  if (newMaster) cfg.masterName = newMaster;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  console.log(`[import-soul] 已更新 fish-soul-config.json (agentName=${cfg.agentName}, masterName=${cfg.masterName})`);
}

// 3. 导入历史记忆进 soul.db
if (memoriesFile) {
  const abs = path.resolve(memoriesFile);
  if (!fs.existsSync(abs)) {
    console.error(`[import-soul] 找不到记忆文件: ${abs}`);
    process.exit(1);
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const items = [];
  if (/\.jsonl$/i.test(abs)) {
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        const o = JSON.parse(t);
        const text = o.content || o.text || o.memory || (o.user && o.assistant ? `用户曾说：${o.user}；我曾回：${o.assistant}` : '');
        if (text && String(text).trim().length >= 4) {
          items.push({ content: String(text).trim(), kind: o.kind || memKind, importance: Number(o.importance || memImportance) });
        }
      } catch {}
    }
  } else if (/\.json$/i.test(abs)) {
    const j = JSON.parse(raw);
    const arr = Array.isArray(j) ? j : (Array.isArray(j.memories) ? j.memories : (Array.isArray(j.messages) ? j.messages : []));
    for (const o of arr) {
      const text = typeof o === 'string' ? o : (o.content || o.text || o.memory || '');
      if (text && String(text).trim().length >= 4) {
        items.push({ content: String(text).trim(), kind: (o && o.kind) || memKind, importance: Number((o && o.importance) || memImportance) });
      }
    }
  } else {
    // Markdown 或 TXT：优先识别列表项 (- / * / 1.)，否则按空行切分段落
    const lines = raw.split(/\r?\n/);
    const bullets = lines.filter((l) => /^\s*([-*•]|\d+\.)\s+/.test(l)).map((l) => l.replace(/^\s*([-*•]|\d+\.)\s+/, '').trim());
    const blocks = bullets.length >= 2 ? bullets : raw.split(/\r?\n\s*\r?\n/).map((b) => b.replace(/\s+/g, ' ').trim());
    for (const b of blocks) {
      if (b.length >= 4 && !/^#+\s/.test(b)) items.push({ content: b, kind: memKind, importance: memImportance });
    }
  }

  const db = openDb({ write: true });
  let imported = 0;
  for (const it of items) {
    const id = remember(db, {
      content: it.content,
      kind: it.kind,
      importance: it.importance,
      ownerId: 'imported',
      channelId: 'import:soul',
    });
    if (id > 0) imported += 1;
  }
  console.log(`[import-soul] 共解析 ${items.length} 条，成功入住 soul.db：${imported} 条记忆`);
}
