// 写 RESTART 的唯一入口（规矩 #61 指的就是这个文件）
// 2026-12-04：这条规矩在 her 的本子里写着「只走 <CYBER_HOME>\fish-runtime\src\flag-restart.mjs」，
// 可 12-02 之后这个文件被删了，规矩指着一个不存在的文件——她照着做也做不到。
// 现在把它补回来，内容和 run.mjs 的 handler 对齐：带 who/pid/原因，10 分钟内不许连写。
//
// 用法：
//   node src/flag-restart.mjs "改完 decide.mjs 的候选去重，重启生效" who=lead
//   import { flagRestart } from './flag-restart.mjs'; await flagRestart({ why, who });
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FLAG = path.join(ROOT, 'RESTART');
const GUARD = path.join(ROOT, 'state', 'restart-guard.json');
const MIN_GAP_MS = 10 * 60_000;

export function flagRestart({ why = '', who = 'self', force = false } = {}) {
  const reason = String(why || '').replace(/\s+/g, ' ').trim();
  if (!reason) return { ok: false, error: '得说清为什么重启（一句就行）' };
  let guard = {};
  try { guard = JSON.parse(fs.readFileSync(GUARD, 'utf8')); } catch {}
  const last = Number(guard.last || 0);
  if (!force && last && Date.now() - last < MIN_GAP_MS) {
    const min = Math.round((Date.now() - last) / 60000);
    return { ok: false, refused: true, error: `${min} 分钟前才重启过，代码已经加载了；真有新改动就等够 10 分钟再写` };
  }
  const body = `body=${who} ${Date.now()} ${reason}\nwho=${who}\npid=${process.pid}\nat=${new Date().toISOString()}\n`;
  try {
    fs.writeFileSync(FLAG, body, 'utf8');
    return { ok: true, file: FLAG, body: body.trim() };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

// 命令行：node src/flag-restart.mjs "原因" who=xxx
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  const whoArg = args.find((a) => a.startsWith('who='));
  const why = args.filter((a) => !a.startsWith('who=')).join(' ');
  const r = flagRestart({ why, who: whoArg ? whoArg.slice(4) : 'cli' });
  console.log(JSON.stringify(r, null, 1));
  if (!r.ok) process.exit(1);
}
