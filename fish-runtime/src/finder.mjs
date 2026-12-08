const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 在他电脑上找文件（2026-11-29）。
//
// 起因：他让我找「E 盘一个日语歌的音译，名字是字母」，我这边只有 fs_list（一次列一层、60 条）
// 和 glob（只在自己那三片地方顺手），根本翻不到 → 我居然把脑子里一句念头当成答案回了过去。
// 这个模块补的是「按名字/按内容在整块盘上找一遍」，只读、有上限、不碰系统目录。

import fs from 'node:fs';
import path from 'node:path';

const SKIP = new Set([
  'node_modules', '.git', '.pnpm-store', 'RECYCLE.BIN', 'System Volume Information',
  'Windows', 'Program Files', 'Program Files (x86)', 'AppData', 'ProgramData',
  '$WinREAgent', 'Recovery', 'PerfLogs', 'Config.Msi',
]);
const TEXT_EXT = new Set(['.txt', '.md', '.lrc', '.srt', '.ass', '.json', '.csv', '.html', '.htm']);

function nameMatch(name, needle) {
  const n = name.toLowerCase();
  const q = String(needle || '').toLowerCase();
  if (!q) return true;
  if (q.startsWith('*') || q.includes('?')) {
    const re = new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    return re.test(n);
  }
  return n.includes(q);
}

/**
 * 找文件。
 * @param {object} o
 * @param {string} [o.roots]      从哪儿找起（默认 E:/ 和 <USER_HOME>），多个用 ; 或 , 隔开
 * @param {string} [o.name]       文件名里包含这段（支持 * 通配）
 * @param {string} [o.ext]        后缀过滤，例如 .txt 或 txt（多个用逗号）
 * @param {string} [o.contains]   文件内容里包含这段（只查文本类小文件）
 * @param {number} [o.max]        最多回几条，默认 20（上限 60）
 * @param {number} [o.depth]      最深层数，默认 6
 * @param {number} [o.budgetMs]   最多找多久，默认 20000
 */
export function findFile({ roots = '', name = '', ext = '', contains = '', max = 20, depth = 6, budgetMs = 20000 } = {}) {
  const rootList = (String(roots || '').trim()
    ? String(roots).split(/[;,]/)
    : [__CYBER_HOME]
  ).map((r) => r.trim()).filter(Boolean);
  const exts = String(ext || '').split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean)
    .map((x) => (x.startsWith('.') ? x : '.' + x));
  const limit = Math.max(1, Math.min(60, Number(max) || 20));
  const maxDepth = Math.max(1, Math.min(12, Number(depth) || 6));
  const deadline = Date.now() + Math.max(2000, Math.min(60000, Number(budgetMs) || 20000));
  const out = [];
  let scanned = 0;
  let timedOut = false;

  const dig = (dir, d) => {
    if (out.length >= limit || Date.now() > deadline) { if (Date.now() > deadline) timedOut = true; return; }
    if (d > maxDepth) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= limit || Date.now() > deadline) return;
      if (e.name.startsWith('$')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP.has(e.name)) continue;
        dig(p, d + 1);
        continue;
      }
      if (!e.isFile()) continue;
      scanned++;
      const extName = path.extname(e.name).toLowerCase();
      if (exts.length && !exts.includes(extName)) continue;
      if (!nameMatch(e.name, name)) continue;
      let st = null;
      try { st = fs.statSync(p); } catch { continue; }
      if (contains) {
        if (!TEXT_EXT.has(extName) || st.size > 300000) continue;
        let s = '';
        try { s = fs.readFileSync(p, 'utf8').slice(0, 200000); } catch { continue; }
        if (!s.toLowerCase().includes(String(contains).toLowerCase())) continue;
      }
      out.push({ path: p, size: st.size, mtime: st.mtime.getTime() });
    }
  };

  for (const r of rootList) {
    const abs = path.resolve(r);
    if (!fs.existsSync(abs)) continue;
    dig(abs, 0);
  }
  out.sort((a, b) => b.mtime - a.mtime);

  if (!out.length) {
    return {
      ok: true,
      text: `没找到${name ? `名字里有「${name}」的` : ''}${exts.length ? exts.join('/') + ' ' : ''}文件（看了 ${scanned} 个文件${timedOut ? '，时间到了先停' : ''}）。换个关键词、换个盘，或问他要文件名/大概目录。`,
      scanned,
      timedOut,
    };
  }
  const lines = out.map((o) => `${o.path}  (${Math.round(o.size / 1024)}KB, ${new Date(o.mtime).toLocaleDateString('zh-CN')})`);
  return {
    ok: true,
    text: `找到 ${out.length} 个（看了 ${scanned} 个文件${timedOut ? '，时间到了先停' : ''}）：\n${lines.join('\n')}`,
    count: out.length,
    scanned,
    timedOut,
    items: out,
  };
}
