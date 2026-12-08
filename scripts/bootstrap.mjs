// 空壳首次启动自检与初始化脚本：建目录、生成默认配置文件、初始化空白 soul.db（90项表与索引）
import fs from 'node:fs';
import path from 'node:path';
import { ensureSoulDb } from '../fish-runtime/src/init-db.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

const DIRS = [
  'fish-soul',
  'fish-soul/memory',
  'fish-runtime/state',
  'fish-runtime/logs',
  'fish-runtime/notes',
  'fish-runtime/backups/soul',
  'fish-runtime/tmp',
  'fish-runtime/work',
  'fish-runtime/src/mine',
  'fish-runtime/panel/model',
];

for (const d of DIRS) {
  fs.mkdirSync(path.join(ROOT, d), { recursive: true });
}

function copyIfMissing(exampleRel, targetRel) {
  const src = path.join(ROOT, exampleRel);
  const dst = path.join(ROOT, targetRel);
  if (!fs.existsSync(dst) && fs.existsSync(src)) {
    fs.copyFileSync(src, dst);
    console.log(`[init] 已生成默认配置: ${targetRel}`);
    return true;
  }
  return false;
}

copyIfMissing('.credentials.example.yaml', '.credentials.yaml');
copyIfMissing('fish-soul-config.example.json', 'fish-soul-config.json');
copyIfMissing('fish-soul/persona.example.json', 'fish-soul/persona.json');

const dbPath = path.join(ROOT, 'fish-soul', 'soul.db');
ensureSoulDb(dbPath);
const memeDbPath = path.join(ROOT, 'fish-soul', 'memory', 'memes.db');
ensureSoulDb(memeDbPath);

console.log(`[init] 灵魂数据库就绪: ${dbPath}`);
console.log('[init] 空壳身体初始化完成！');
console.log('  1) 编辑 .credentials.yaml 填入你的大模型 API Key');
console.log('  2) 编辑 fish-runtime/prompts/persona.md 写入你的角色设定（或运行 npm run import-soul 导入）');
console.log('  3) 编辑 fish-soul-config.json 开启 QQ / B站 / 抖音 / 桌宠桥（可选，不配也能直接在 7901 面板对话）');
console.log('  4) 运行 npm start 一键拉起守护进程 + 赛博身体 + Web 状态面板 (http://127.0.0.1:7901)');
