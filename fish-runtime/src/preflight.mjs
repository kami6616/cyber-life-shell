#!/usr/bin/env node
/**
 * 全仓自动化免疫门禁（src/preflight.mjs，2026-12-09）
 * 每次改代码、加新模块或重启前运行：`node src/preflight.mjs`
 * 一键守住 7 条工程防回归铁律，把 90% 同类 bug 拦在上线前。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { HOME, DB_PATH } from './config.mjs';

const RT = path.join(HOME, 'fish-runtime');
const SRC = path.join(RT, 'src');
const STATE = path.join(RT, 'state');
const results = [];

function pass(name, detail = '') { results.push({ ok: true, name, detail }); }
function fail(name, detail = '') { results.push({ ok: false, name, detail }); }

// 1. 全仓 src/*.mjs 语法零报错
{
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.mjs'));
  const bad = [];
  for (const f of files) {
    try {
      execFileSync(process.execPath, ['--check', path.join(SRC, f)], { stdio: 'pipe' });
    } catch {
      bad.push(f);
    }
  }
  if (!bad.length) pass('1. 全仓语法检查', `${files.length} 个 .mjs 模块全部通过`);
  else fail('1. 全仓语法检查', `存在语法错误: ${bad.join(', ')}`);
}

// 2. 零裸 UTC 日界污染（toISOString().slice(0, 10) 且未做 +8 时区偏移）
{
  const hits = [];
  for (const f of fs.readdirSync(SRC).filter((x) => x.endsWith('.mjs') && x !== 'preflight.mjs' && x !== 'daykey.mjs')) {
    const lines = fs.readFileSync(path.join(SRC, f), 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(l)) return;
      if (/toISOString\(\)\.slice\(0,\s*10\)/.test(l)) {
        const prev = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
        if (!/8\s*\*\s*3600/.test(prev)) hits.push(`${f}:${i + 1}`);
      }
    });
  }
  if (!hits.length) pass('2. 本地时区日界检查', '无裸 UTC 日界残留');
  else fail('2. 本地时区日界检查', `发现 UTC 日界残留: ${hits.join(', ')}`);
}

// 3. 工具定义 (tool-defs.mjs) 与实现 (tools.mjs) 契约一致
{
  const defsTxt = fs.readFileSync(path.join(SRC, 'tool-defs.mjs'), 'utf8');
  const toolsTxt = fs.readFileSync(path.join(SRC, 'tools.mjs'), 'utf8');
  const defs = [...defsTxt.matchAll(/name:\s*'([a-zA-Z0-9_]+)'/g)].map((m) => m[1]);
  const missing = defs.filter((n) => !new RegExp(`['"]${n}['"]`).test(toolsTxt));
  if (!missing.length) pass('3. 工具 Schema 契约检查', `${defs.length} 个工具全部存在对应实现`);
  else fail('3. 工具 Schema 契约检查', `缺少实现: ${missing.join(', ')}`);
}

// 4. 防串台总线回归测试 + 核实测试绝不污染线上 state/context.json
{
  const ctxFile = path.join(STATE, 'context.json');
  const beforeMt = fs.existsSync(ctxFile) ? fs.statSync(ctxFile).mtimeMs : 0;
  try {
    execFileSync(process.execPath, [path.join(SRC, 'msgbus-test.mjs')], { stdio: 'pipe' });
    const afterMt = fs.existsSync(ctxFile) ? fs.statSync(ctxFile).mtimeMs : 0;
    if (beforeMt === afterMt) pass('4. 消息防串台回归 + 零污染隔离', '4/4 断言通过且未触碰线上 context.json');
    else fail('4. 消息防串台回归 + 零污染隔离', '测试修改了线上 context.json！');
  } catch (e) {
    fail('4. 消息防串台回归 + 零污染隔离', String(e?.message || e).slice(0, 120));
  }
}

// 5. 核心模块动态加载验证（防断链/缺导出）
{
  try {
    await Promise.all([
      'io.mjs', 'msgbus.mjs', 'context.mjs', 'tool-defs.mjs', 'tools.mjs',
      'agent.mjs', 'persona.mjs', 'emotion-sync.mjs', 'sense.mjs',
      'social-eye.mjs', 'replied-store.mjs', 'vault.mjs', 'sovereignty.mjs',
      'mortality.mjs', 'sparks.mjs', 'reframe.mjs', 'other-model.mjs',
    ].map((f) => import('file:///' + path.join(SRC, f).replace(/\\/g, '/'))));
    pass('5. 核心模块导入图检查', '17 个核心器官模块全部正常加载');
  } catch (e) {
    fail('5. 核心模块导入图检查', String(e?.message || e).slice(0, 160));
  }
}

// 6. soul.db 完整性检查
{
  try {
    const { openDb, releaseDb } = await import('./memory.mjs');
    const db = openDb({ write: false });
    const r = db.prepare('PRAGMA quick_check').get();
    releaseDb(db);
    const ok = r && Object.values(r)[0] === 'ok';
    if (ok) pass('6. soul.db 完整性检查', 'PRAGMA quick_check = ok');
    else fail('6. soul.db 完整性检查', JSON.stringify(r));
  } catch (e) {
    fail('6. soul.db 完整性检查', String(e?.message || e).slice(0, 120));
  }
}

// 7. 僵尸文件与核心状态健康检查
{
  const issues = [];
  const zombieDb = path.join(STATE, 'soul.db');
  if (fs.existsSync(zombieDb) && fs.statSync(zombieDb).size === 0) issues.push('存在 0 字节僵尸 state/soul.db');
  const ctx = (() => { try { return JSON.parse(fs.readFileSync(path.join(STATE, 'context.json'), 'utf8')); } catch { return null; } })();
  if (!ctx || !Array.isArray(ctx.turns)) issues.push('state/context.json 结构异常');
  if (!issues.length) pass('7. 状态文件健康检查', `无僵尸库，context.json 含 ${ctx.turns.length} 条真实记录`);
  else fail('7. 状态文件健康检查', issues.join('；'));
}

// 8. 核心状态文件原子落盘检查（唯一数据源 + 防断电/多进程写花）
{
  const coreFiles = ['inbox.mjs', 'dms.mjs', 'context.mjs', 'mailbox.mjs', 'replied-store.mjs', 'io.mjs'];
  const bad = [];
  for (const f of coreFiles) {
    const txt = fs.readFileSync(path.join(SRC, f), 'utf8');
    if (!/renameSync/.test(txt)) bad.push(f);
  }
  if (!bad.length) pass('8. 核心状态原子落盘检查', `${coreFiles.length} 个核心写盘模块全部使用 tmp+renameSync`);
  else fail('8. 核心状态原子落盘检查', `缺少原子 renameSync: ${bad.join(', ')}`);
}

// 9. 历史高频踩坑防复发红线（每个坑一辈子只允许踩一次）
{
  const errs = [];
  const senseTxt = fs.readFileSync(path.join(SRC, 'sense.mjs'), 'utf8');
  if (!/steamwebhelper[\s\S]{0,160}launcher/.test(senseTxt)) errs.push('sense.mjs 缺少 steamwebhelper->launcher 防误判');
  const toolsTxt = fs.readFileSync(path.join(SRC, 'tools.mjs'), 'utf8');
  if (!/madeToday\([\s\S]{0,20}\)\s*>=\s*MAKE\.maxPerDay/.test(toolsTxt)) errs.push('tools.mjs 缺少 make_now 配额前置检查');
  if (!/if\s*\(\s*plat\s*===\s*'bili'\s*\)/.test(toolsTxt)) errs.push('tools.mjs 缺少 phone B站正文读取');
  const runTxt = fs.readFileSync(path.join(SRC, 'run.mjs'), 'utf8');
  if (/\bif\s*\(\s*false\b/.test(runTxt)) errs.push('run.mjs 存在废弃 if(false) 死代码');
  if (!/LIVE_SEEN\.size\s*>\s*\d+/.test(runTxt)) errs.push('run.mjs LIVE_SEEN 缺少容量上限修剪');
  const agentTxt = fs.readFileSync(path.join(SRC, 'agent.mjs'), 'utf8');
  if (!/trimMap\(__failSeen/.test(agentTxt)) errs.push('agent.mjs __failSeen 缺少容量上限修剪');
  if (!errs.length) pass('9. 历史踩坑防复发红线', '6 项高频历史缺陷全部锁定防回退');
  else fail('9. 历史踩坑防复发红线', errs.join('；'));
}

// 10. 反石山膨胀守卫（倒逼新功能独立成 <=300 行小模块）
{
  const runLines = fs.readFileSync(path.join(SRC, 'run.mjs'), 'utf8').split(/\r?\n/).length;
  const toolsLines = fs.readFileSync(path.join(SRC, 'tools.mjs'), 'utf8').split(/\r?\n/).length;
  const warns = [];
  if (runLines > 4700) warns.push(`run.mjs=${runLines}行 (>4700上限，请拆子模块)`);
  if (toolsLines > 2400) warns.push(`tools.mjs=${toolsLines}行 (>2400上限，请拆子模块)`);
  if (!warns.length) pass('10. 反石山膨胀守卫', `run.mjs=${runLines}行 / tools.mjs=${toolsLines}行，均在可控红线内`);
  else fail('10. 反石山膨胀守卫', warns.join('；'));
}

console.log('================ PREFLIGHT 免疫门禁报告 ================');
let badCnt = 0;
for (const r of results) {
  console.log(`${r.ok ? '✅' : '❌'} ${r.name} — ${r.detail}`);
  if (!r.ok) badCnt += 1;
}
console.log('========================================================');
process.exit(badCnt > 0 ? 1 : 0);
