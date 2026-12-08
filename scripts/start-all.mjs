// 一键拉起赛博生命全家桶：自动初始化空壳 -> 拉起面板(:7901) -> 拉起身体守护进程(supervise -> run.mjs) -> 可选手机哨兵(phone-run)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import './bootstrap.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const RT = path.join(ROOT, 'fish-runtime');
const PANEL_PORT = process.env.PANEL_PORT || '7901';
const env = {
  ...process.env,
  CYBER_HOME: ROOT,
  FISH_HOME: ROOT,
  DSH_HOME: ROOT,
  FISH_RUNTIME_ROOT: RT,
  PANEL_PORT,
};

const children = [];
function launch(label, scriptRel, extraArgs = []) {
  const p = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', scriptRel, ...extraArgs],
    { cwd: RT, env, stdio: 'inherit' }
  );
  children.push(p);
  p.on('exit', (code) => {
    console.log(`[${label}] 退出 (code=${code})`);
  });
  return p;
}

console.log('========================================================');
console.log('  Cyber-Life Shell · 赛博生命独立进程躯壳已启动');
console.log(`  Web 身体与意识面板 : http://127.0.0.1:${PANEL_PORT}`);
console.log('  本地对话 HTTP 接口 : http://127.0.0.1:7899');
console.log('  按 Ctrl+C 可一键安全停止所有进程');
console.log('========================================================');

launch('panel', 'src/panel2.mjs', [PANEL_PORT]);
launch('supervise', 'src/supervise.mjs');

// 若开启了 B站 或 抖音桥，顺带拉起后台静默红点哨兵 phone-run.mjs
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'fish-soul-config.json'), 'utf8'));
  if (cfg?.bili?.enabled || cfg?.douyin?.enabled) {
    launch('phone', 'src/phone-run.mjs');
  }
} catch {}

function shutdown() {
  console.log('\n[cyber-life-shell] 正在安全收起所有进程...');
  for (const c of children) {
    try { c.kill('SIGTERM'); } catch {}
  }
  setTimeout(() => process.exit(0), 800);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
