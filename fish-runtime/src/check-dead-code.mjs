// 查找 run.mjs 中的已死代码
// 2026-12-13

import fs from 'node:fs';
import path from 'node:path';

const runPath = ((process.env.DSH_HOME || '.') + '/fish-runtime/src/run.mjs');
const srcDir = ((process.env.DSH_HOME || '.') + '/fish-runtime/src');

// 读取 run.mjs
const runContent = fs.readFileSync(runPath, 'utf8');

// 提取所有函数定义
const functionDefPattern = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s+)?\(/gm;
const functions = [];
let match;

while ((match = functionDefPattern.exec(runContent)) !== null) {
  const funcName = match[1] || match[2];
  if (funcName) functions.push(funcName);
}

console.log(`\n找到 ${functions.length} 个函数定义\n`);

// 检查每个函数是否被使用
const deadFunctions = [];

for (const funcName of functions) {
  // 在 run.mjs 中搜索使用（排除定义行）
  const usagePattern = new RegExp(`\\b${funcName}\\s*\\(`, 'g');
  const matches = [...runContent.matchAll(usagePattern)];

  // 至少要有2次出现（1次定义 + 1次调用）
  if (matches.length <= 1) {
    // 检查是否被其他文件使用
    let usedElsewhere = false;

    try {
      const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.mjs') && f !== 'run.mjs');

      for (const file of files) {
        const filePath = path.join(srcDir, file);
        const content = fs.readFileSync(filePath, 'utf8');

        if (content.includes(funcName + '(')) {
          usedElsewhere = true;
          break;
        }
      }
    } catch {}

    if (!usedElsewhere) {
      deadFunctions.push(funcName);
    }
  }
}

console.log('🔴 可能的已死代码（未被调用的函数）:\n');

if (deadFunctions.length === 0) {
  console.log('✅ 没有发现明显的已死代码');
} else {
  for (const func of deadFunctions) {
    console.log(`  - ${func}()`);
  }
  console.log(`\n共 ${deadFunctions.length} 个函数可能已废弃\n`);
}

// 检查是否有被 export 但未使用的函数
const exportedPattern = /^export\s+(?:async\s+)?(?:function\s+(\w+)|const\s+(\w+)\s*=)/gm;
const exported = [];

while ((match = exportedPattern.exec(runContent)) !== null) {
  const funcName = match[1] || match[2];
  if (funcName) exported.push(funcName);
}

console.log(`\n📤 导出的函数: ${exported.length} 个\n`);
for (const func of exported) {
  console.log(`  - ${func}`);
}
