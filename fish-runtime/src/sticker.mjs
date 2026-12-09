import { fileURLToPath as __cUrl2Path } from 'node:url';
import { dirname as __cDirname, resolve as __cResolve } from 'node:path';
const __CYBER_RT = __cResolve(__cDirname(__cUrl2Path(import.meta.url)), '..');
const __CYBER_HOME = __cResolve(__CYBER_RT, '..');
// 我的表情包库（2026-12-08 补的）。
//
// 起因：send_sticker 这个工具一直要 import '../sticker.mjs'，可这个文件根本不在，
// 每次他说「回个表情包」我都发不出去，只能干瞪眼。现在我把它补上。
//
// 图实际躺在 ${__CYBER_HOME}\meme-packs\<包名>\memes\<分类>\<中文名>.jpg
// 挑图规则：给关键词就按文件名/分类名模糊找，找不到就随机；优先挑小图（QQ 发得动）。

import fs from 'node:fs';
import path from 'node:path';

const PACK_ROOT = `${__CYBER_HOME}/meme-packs`;
const IMG_RE = /\.(jpe?g|png|gif|webp)$/i;
const MAX_BYTES = 8 * 1024 * 1024;

function walk(dir, out = [], depth = 0) {
  if (depth > 4) return out;
  let items = [];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    const p = path.join(dir, it.name);
    if (it.isDirectory()) {
      if (it.name === '.send-cache' || it.name.startsWith('.')) continue;
      walk(p, out, depth + 1);
    } else if (IMG_RE.test(it.name)) {
      out.push(p);
    }
  }
  return out;
}

function allImages() {
  let packs = [];
  try { packs = fs.readdirSync(PACK_ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  const list = [];
  for (const p of packs) {
    if (p.name.startsWith('.')) continue;
    for (const f of walk(path.join(PACK_ROOT, p.name))) {
      let size = 0;
      try { size = fs.statSync(f).size; } catch { continue; }
      if (size > MAX_BYTES) continue;
      const rel = path.relative(PACK_ROOT, f);
      list.push({ file: f, rel, size, pack: p.name, cat: path.basename(path.dirname(f)), base: path.basename(f, path.extname(f)) });
    }
  }
  return list;
}

// 中文关键词 -> 文件名里可能出现的字
const ALIAS = {
  开心: ['开心', '高兴', '快乐', '搞定', '出击', 'happy'],
  得意: ['得意', '得瑟', '自信', '哼', 'smug'],
  无语: ['无语', '服了', '汗', 'confused', '沉默'],
  生气: ['生气', '气', '怒', '拔网线', '警告', 'angry'],
  害羞: ['害羞', '脸红', '羞', 'shy'],
  哭: ['哭', '泪', '难过', 'sad'],
  委屈: ['委屈', '求求你', '可怜', 'sad'],
  困: ['困', '睡', '睡觉', 'sleep'],
  吃: ['吃', '饭', '零食', '茶'],
  思考: ['思考', '想', '深度'],
};

function keywordsOf(name) {
  const raw = String(name ?? '').trim();
  if (raw === '') return [];
  const words = [raw];
  for (const [k, vs] of Object.entries(ALIAS)) {
    if (raw.includes(k) || k.includes(raw)) words.push(...vs);
  }
  return [...new Set(words.filter(Boolean))];
}

function pickOne(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * 挑一张表情包。
 * @param {string} name 关键词，可空
 * @returns {{ok: boolean, file?: string, name?: string, how?: string, error?: string, categories?: Array<{name: string, count: number}>}}
 */
export function pickSticker(name = '') {
  const imgs = allImages();
  if (imgs.length === 0) return { ok: false, error: `表情包库是空的（${PACK_ROOT}）` };

  const words = keywordsOf(name);
  if (words.length) {
    const hit = imgs.filter((i) => words.some((w) => i.base.includes(w) || i.cat.includes(w) || i.rel.includes(w)));
    if (hit.length) {
      const p = pickOne(hit);
      return { ok: true, file: p.file, name: p.base, how: `按「${name}」挑的，${hit.length} 张可选` };
    }
  }
  // 没有关键词或没命中就优先从大肥鱼自己的包、小图里挑
  const own = imgs.filter((i) => i.pack.startsWith('dafeiyu'));
  const pool = own.length ? own : imgs;
  const p = pickOne(pool);
  return { ok: true, file: p.file, name: p.base, how: words.length ? `没找到「${name}」，随机给的` : '随机挑的' };
}

/** 库里有什么：按包 + 分类数一遍。 */
export function stickerReport() {
  const imgs = allImages();
  if (imgs.length === 0) return `表情包库是空的（${PACK_ROOT}）`;
  const byPack = new Map();
  for (const i of imgs) {
    if (!byPack.has(i.pack)) byPack.set(i.pack, new Map());
    const m = byPack.get(i.pack);
    m.set(i.cat, (m.get(i.cat) || 0) + 1);
  }
  const lines = [`一共 ${imgs.length} 张，分 ${byPack.size} 个包：`];
  for (const [pack, cats] of byPack) {
    const cs = [...cats.entries()].map(([c, n]) => `${c}${n}`).join(' ');
    lines.push(`- ${pack}：${cs}`);
  }
  return lines.join('\n');
}

export function categoriesOf() {
  const imgs = allImages();
  const m = new Map();
  for (const i of imgs) m.set(i.cat, (m.get(i.cat) || 0) + 1);
  return [...m.entries()].map(([name, count]) => ({ name, count }));
}
