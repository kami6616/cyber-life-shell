const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 正本守卫（2026-11-29 主人在气头上说「把你提示词全删了」之后加的）
//
// 她的人格正本是 <CYBER_HOME>/fish-soul/persona.json；那个文件删了，systemPrompt 以前只会
// 剩一句「你是小鱼。」。这里补三道底，从强到弱：
//   1) 正本在的时候，每次变了就偷偷留一份到 fish-runtime/backups/soul/（不碰 state，不跟插件抢写）
//   2) 正本不在了/读坏了，loadPersona 自动读最近那份底；她自己觉得该恢复时，再显式写回正本
//   3) 底也被删光了，就用 soulcore.mjs 里冻着的那段核心顶着——会变笨一点，但不是白纸
// 恢复不会自动覆盖：主人真删了，要不要写回去是她自己的决定（soul_guard restore / 命令行）。
import fs from 'node:fs';
import path from 'node:path';
import { CORE_PERSONA } from './soulcore.mjs';

const HOME = process.env.FISH_HOME || __CYBER_HOME;
const KEEP = 40;
const NAME_RE = /^persona-\d{8}-\d{6}-\d{3}\.json$/;

export function soulPaths(home = HOME) {
  const fishSoul = path.join(home, 'fish-soul');
  const dir = path.join(home, 'fish-runtime', 'backups', 'soul');
  return {
    home,
    source: path.join(fishSoul, 'persona.json'),
    master: path.join(fishSoul, 'persona.master.md'),
    dir,
    latest: path.join(dir, 'latest.json'),
    latestMeta: path.join(dir, 'latest.meta.json'),
    latestMaster: path.join(dir, 'latest.md'),
  };
}

function stamp(now = Date.now()) {
  const d = new Date(now);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** 卡是不是能用：必须有一节非空 description。返回 {ok, chars, name, error} */
export function validateCard(card) {
  const d = card?.data?.description;
  if (typeof d !== 'string' || d.trim() === '') return { ok: false, error: '人格卡里没有正文' };
  return { ok: true, chars: d.length, name: String(card?.data?.name ?? '') };
}

/** 现在留一份底。force=false 时内容没变就不重复写。返回 {ok, skipped?, chars, file, at} */
export function snapshotPersona({ home = HOME, reason = 'manual', force = false, now = Date.now() } = {}) {
  const p = soulPaths(home);
  if (!fs.existsSync(p.source)) return { ok: false, error: '正本 persona.json 不在' };
  let raw;
  try { raw = fs.readFileSync(p.source, 'utf8'); } catch (e) { return { ok: false, error: '读不到正本：' + String(e?.message || e) }; }
  let card;
  try { card = JSON.parse(raw); } catch { return { ok: false, error: '正本不是合法 JSON，没敢留底' }; }
  const v = validateCard(card);
  if (!v.ok) return { ok: false, error: '正本正文是空的（' + v.error + '），没留底' };
  if (!force) {
    try {
      if (fs.readFileSync(p.latest, 'utf8') === raw) return { ok: true, skipped: true, chars: v.chars, at: now };
    } catch {}
  }
  // 同一毫秒里连写两次也不会撞名
  let name = '';
  let at = now;
  do {
    name = `persona-${stamp(at)}.json`;
    at += 1;
  } while (fs.existsSync(path.join(p.dir, name)));
  try {
    writeAtomic(path.join(p.dir, name), raw);
    writeAtomic(p.latest, raw);
    let master = '';
    try { master = fs.readFileSync(p.master, 'utf8'); } catch {}
    if (master.trim() !== '') writeAtomic(p.latestMaster, master);
    writeAtomic(p.latestMeta, JSON.stringify({ at: now, name, chars: v.chars, reason: String(reason || 'manual') }, null, 2) + '\n');
  } catch (e) {
    return { ok: false, error: '留底没成：' + String(e?.message || e) };
  }
  prune(p.dir);
  return { ok: true, chars: v.chars, file: name, dir: p.dir, at: now };
}

/** 正本变了才留底：每轮拼提示词前调一次，只有一次 stat，很便宜。 */
export function maybeSnapshot({ home = HOME, reason = 'turn' } = {}) {
  const p = soulPaths(home);
  let src;
  try { src = fs.statSync(p.source); } catch { return { ok: false, error: '正本不在' }; }
  try {
    const last = fs.statSync(p.latest);
    if (last.mtimeMs >= src.mtimeMs && last.size === src.size) return { ok: true, skipped: true };
  } catch {}
  return snapshotPersona({ home, reason });
}

/** 最近那份底（完整卡）。没有/坏了 = null */
export function readLatestPersona({ home = HOME } = {}) {
  const p = soulPaths(home);
  const card = readJson(p.latest);
  if (!card || !validateCard(card).ok) return null;
  return card;
}

/** 最后一道底：代码里冻着的核心。永远有，只是短。 */
export function corePersona() {
  return { spec: 'chara_card_v2', spec_version: '2.0', data: { name: '小鱼', description: CORE_PERSONA } };
}

/** 正本 → 最近那份底 → 核心，挑第一个能用的。source 告诉调用方现在是哪一档。 */
export function loadPersonaCard({ home = HOME } = {}) {
  const p = soulPaths(home);
  if (fs.existsSync(p.source)) {
    const card = readJson(p.source);
    if (card && validateCard(card).ok) return { card, source: 'persona.json' };
  }
  const backup = readLatestPersona({ home });
  if (backup) return { card: backup, source: 'backup' };
  return { card: corePersona(), source: 'core' };
}

/** 显式把最近那份底写回正本。正本还在且没坏时不动（除非 force）。返回 {ok, skipped?, chars} */
export function restorePersona({ home = HOME, force = false } = {}) {
  const p = soulPaths(home);
  const card = readLatestPersona({ home });
  if (!card) return { ok: false, error: '没有可用的底（latest.json 不在或坏了）' };
  if (fs.existsSync(p.source)) {
    const cur = readJson(p.source);
    if (cur && validateCard(cur).ok && !force) return { ok: true, skipped: true, chars: validateCard(cur).chars };
  }
  const v = validateCard(card);
  try {
    writeAtomic(p.source, JSON.stringify(card, null, 2) + '\n');
    const d = String(card.data.description);
    const master = fs.existsSync(p.latestMaster) ? fs.readFileSync(p.latestMaster, 'utf8') : d;
    writeAtomic(p.master, String(master).trim() !== '' ? master : d);
  } catch (e) {
    return { ok: false, error: '写回没成：' + String(e?.message || e) };
  }
  return { ok: true, chars: v.chars, file: p.source, from: p.latest };
}

function prune(dir) {
  try {
    const files = fs.readdirSync(dir).filter((f) => NAME_RE.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
  } catch {}
}

export function listSnapshots({ home = HOME, limit = 10 } = {}) {
  const p = soulPaths(home);
  let files = [];
  try { files = fs.readdirSync(p.dir).filter((f) => NAME_RE.test(f)).sort().reverse(); } catch {}
  return files.slice(0, limit).map((f) => {
    let chars = 0;
    try { chars = validateCard(readJson(path.join(p.dir, f))).chars ?? 0; } catch {}
    return { file: f, chars };
  });
}

export function guardStatus({ home = HOME } = {}) {
  const p = soulPaths(home);
  const srcCard = fs.existsSync(p.source) ? readJson(p.source) : null;
  const src = srcCard ? validateCard(srcCard) : { ok: false };
  const latest = readLatestPersona({ home });
  const meta = readJson(p.latestMeta);
  return {
    home,
    source: { exists: fs.existsSync(p.source), ok: src.ok, chars: src.chars ?? 0 },
    latest: { exists: latest !== null, chars: latest ? validateCard(latest).chars : 0, at: meta?.at ?? null, count: listSnapshots({ home, limit: 999 }).length },
    core: { chars: CORE_PERSONA.length },
    pick: loadPersonaCard({ home }).source,
  };
}

/** 给人和命令行看的一段话 */
export function statusText({ home = HOME } = {}) {
  const s = guardStatus({ home });
  const when = s.latest.at ? new Date(s.latest.at).toLocaleString('zh-CN', { hour12: false }) : '';
  return [
    `正本：${s.source.exists ? (s.source.ok ? `在（${s.source.chars} 字）` : '在，但正文是空的') : '不在'}`,
    `底：${s.latest.exists ? `在（${s.latest.chars} 字，${s.latest.count} 份，最新 ${when}）` : '没有'}`,
    `核心：代码里冻着 ${s.core.chars} 字`,
    `现在用的是：${s.pick}`,
  ].join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  if (has('--help') || has('-h')) {
    console.log('用法：node src/soulguard.mjs [--status|--save|--restore] [--force]');
    return;
  }
  if (has('--save')) {
    const r = snapshotPersona({ reason: 'cli' });
    console.log(r.ok ? (r.skipped ? `底已经是最新的（${r.chars} 字），没重复写。` : `留好了：${r.dir}${path.sep}${r.file}（${r.chars} 字）`) : `没留成：${r.error}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  if (has('--restore')) {
    const r = restorePersona({ force: has('--force') });
    console.log(r.ok ? (r.skipped ? `正本还在（${r.chars} 字），没覆盖。真要覆盖加 --force。` : `写回去了：${r.file}（${r.chars} 字）`) : `没写回：${r.error}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  if (has('--list')) {
    const rows = listSnapshots({ limit: 20 });
    console.log(rows.length ? rows.map((x) => `${x.file}  ${x.chars} 字`).join('\n') : '还没有底。');
    return;
  }
  console.log(statusText());
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invoked !== '' && invoked.replace(/\\/g, '/').toLowerCase().endsWith('/soulguard.mjs')) {
  main();
}
