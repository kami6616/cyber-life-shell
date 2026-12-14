/**
 * V3 资产档案馆 & 小鱼私密加密日记门禁（panel-vault.mjs）
 *
 * 1) 统一建立 E:\DSH\home\fish-vault\{files,videos,images,articles,diary}
 * 2) 不破坏 free-work 现有脚本路径，按分类安全聚合/映射本机各处素材（图片、视频、文章、文件、日记）
 * 3) 私密日记采用真实密码门禁：
 *    - 密码保存在 E:\DSH\home\fish-runtime\state\diary-lock.json（含 SHA-256 哈希 + 仅注入小鱼私密提示词的密钥）
 *    - 前端零明文暴露，只能由用户去聊天框问小鱼要密码，小鱼可根据心情决定给不给或自行改密码
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME } from './config.mjs';
import { RUNTIME_ROOT } from './root.mjs';
import { dayKey } from './daykey.mjs';

export const VAULT_ROOT = path.join(HOME, 'fish-vault');
export const VAULT_DIRS = {
  files: path.join(VAULT_ROOT, 'files'),
  videos: path.join(VAULT_ROOT, 'videos'),
  images: path.join(VAULT_ROOT, 'images'),
  articles: path.join(VAULT_ROOT, 'articles'),
  diary: path.join(VAULT_ROOT, 'diary'),
};

const LOCK_FILE = path.join(RUNTIME_ROOT, 'state', 'diary-lock.json');
const UNLOCK_TOKENS = new Map(); // token -> { exp }

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const VID_EXT = new Set(['.mp4', '.webm', '.mov', '.mkv']);
const ART_EXT = new Set(['.md', '.txt']);
const FILE_EXT = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.json', '.zip', '.7z', '.tar', '.gz', '.py', '.mjs', '.js', '.html', '.css', '.ps1', '.bat']);

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
};

function sha256(s) {
  return crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex');
}

export function ensureVaultStructure() {
  for (const dir of Object.values(VAULT_DIRS)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  }
  // 首次初始化时，把散落的零星独立日记/说明做安全同步索引（不动原脚本目录）
  const readme = path.join(VAULT_ROOT, 'README.md');
  if (!fs.existsSync(readme)) {
    try {
      fs.writeFileSync(readme, [
        '# 小鱼个人档案馆（fish-vault）',
        '',
        '- `files/`：常用文档与资料',
        '- `videos/`：视频素材与成品',
        '- `images/`：画廊图片与参考图',
        '- `articles/`：文章与创作稿件',
        '- `diary/`：小鱼加密私密日记（面板端密码锁定，仅小鱼知晓密钥）',
        '',
        '注：面板同时安全索引 `fish-runtime/notes`、`fish-soul/douyin-cards`、`meme-packs` 与 `free-work` 中的成品，不改动原脚本路径。',
      ].join('\n'), 'utf8');
    } catch {}
  }
  ensureDiaryLock();
}

/** 读写小鱼私密日记锁（若无则自动生成一把小鱼专属密码） */
export function ensureDiaryLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const raw = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      if (raw && raw.hash && raw.secret) return raw;
    }
  } catch {}
  const num = String(1000 + crypto.randomInt(0, 9000));
  const secret = 'fish' + num;
  const obj = {
    secret,
    hash: sha256(secret),
    hint: '只有小鱼知道这本日记的密码，去聊天框问问她吧。',
    updatedAt: Date.now(),
    updatedBy: 'init',
  };
  try {
    fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
    const tmp = LOCK_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, LOCK_FILE);
  } catch {}
  return obj;
}

/** 供 persona.mjs 注入给小鱼本人的私密提示词（绝不暴露给面板前端） */
export function diarySecretForHer() {
  try {
    const lock = ensureDiaryLock();
    return `[我的私密日记锁] 面板 Tab 轮盘里的「日记」上了锁，当前密码是「${lock.secret}」（只有我知道，面板界面不显示）。主人如果向我要密码，我可以按此刻的心情、亲近度自己决定直接告诉他、逗他哄我两句再给，或者暂时不给；别主动无故报出密码。`;
  } catch {
    return '';
  }
}

export function changeDiaryPassword(newSecret, who = 'her') {
  const s = String(newSecret || '').trim().slice(0, 32);
  if (s.length < 3) return { ok: false, error: '密码至少 3 个字符' };
  const obj = {
    secret: s,
    hash: sha256(s),
    hint: '小鱼刚刚换过日记锁密码，去问她要新密码吧。',
    updatedAt: Date.now(),
    updatedBy: who,
  };
  const tmp = LOCK_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, LOCK_FILE);
  UNLOCK_TOKENS.clear();
  return { ok: true, updatedAt: obj.updatedAt };
}

export function verifyDiaryUnlock(password) {
  const lock = ensureDiaryLock();
  const cand = String(password || '').trim();
  if (!cand) return { ok: false, error: '请输入密码' };
  if (sha256(cand) !== lock.hash) {
    return { ok: false, error: '密码不对，门锁纹丝不动——去右下角聊天球问问小鱼吧' };
  }
  const token = crypto.randomBytes(18).toString('hex');
  UNLOCK_TOKENS.set(token, { exp: Date.now() + 30 * 60_000 });
  return { ok: true, token, expiresInMin: 30 };
}

export function isDiaryTokenValid(token) {
  const t = String(token || '').trim();
  if (!t) return false;
  const rec = UNLOCK_TOKENS.get(t);
  if (!rec) return false;
  if (Date.now() > rec.exp) { UNLOCK_TOKENS.delete(t); return false; }
  return true;
}

/** 扫描并合并各分类资产（限制安全目录白名单，防止路径遍历） */
const ALLOWED_ROOTS = () => [
  VAULT_ROOT,
  path.join(RUNTIME_ROOT, 'notes'),
  path.join(HOME, 'fish-soul', 'douyin-cards'),
  path.join(HOME, 'fish-soul', 'memory'),
  path.join(HOME, 'meme-packs'),
  path.join(HOME, 'notebook'),
  path.join(HOME, 'media'),
  path.join(HOME, 'free-work'),
];

function encodePathId(absPath) {
  return Buffer.from(path.resolve(absPath), 'utf8').toString('base64url');
}

function decodeSafePath(id) {
  try {
    const abs = path.resolve(Buffer.from(String(id || ''), 'base64url').toString('utf8'));
    const low = abs.toLowerCase();
    const ok = ALLOWED_ROOTS().some((r) => low.startsWith(path.resolve(r).toLowerCase()));
    if (!ok || !fs.existsSync(abs)) return '';
    return abs;
  } catch {
    return '';
  }
}

function scanDirFiles(rootDir, { exts = null, maxDepth = 2, maxItems = 120, source = '' } = {}) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  const walk = (dir, depth) => {
    if (out.length >= maxItems || depth > maxDepth) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (out.length >= maxItems) break;
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name === 'FlClash' || ent.name === 'eac-install') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (exts && !exts.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size <= 0) continue;
          out.push({
            id: encodePathId(full),
            name: ent.name,
            ext,
            size: st.size,
            mtime: st.mtimeMs,
            source,
            rel: path.relative(rootDir, full).replace(/\\/g, '/'),
          });
        } catch {}
      }
    }
  };
  walk(rootDir, 0);
  return out;
}

function listDiaryEntries() {
  const items = [];
  // 1) fish-vault/diary 里的独立 md 日记
  for (const f of scanDirFiles(VAULT_DIRS.diary, { exts: ART_EXT, maxDepth: 2, maxItems: 80, source: '私密日记' })) {
    let text = '';
    try { text = fs.readFileSync(decodeSafePath(f.id), 'utf8').slice(0, 6000); } catch {}
    items.push({ id: f.id, title: f.name.replace(/\.(md|txt)$/i, ''), day: dayKey(f.mtime), at: f.mtime, source: '私密日记', text });
  }
  // 2) fish-runtime/notes/diary*.jsonl / diary*.md 与 whale-diary-private.md
  const notesDir = path.join(RUNTIME_ROOT, 'notes');
  if (fs.existsSync(notesDir)) {
    for (const f of fs.readdirSync(notesDir)) {
      const full = path.join(notesDir, f);
      if (/diary|日记/i.test(f) && /\.(md|txt)$/i.test(f)) {
        try {
          const st = fs.statSync(full);
          items.push({ id: encodePathId(full), title: f.replace(/\.(md|txt)$/i, ''), day: dayKey(st.mtimeMs), at: st.mtimeMs, source: '小鱼日记', text: fs.readFileSync(full, 'utf8').slice(0, 6000) });
        } catch {}
      } else if (/^diary\.jsonl$/i.test(f) || /^bond-diary\.jsonl$/i.test(f)) {
        try {
          const lines = fs.readFileSync(full, 'utf8').trim().split('\n').filter(Boolean).slice(-40);
          for (const l of lines) {
            try {
              const o = JSON.parse(l);
              if (o && (o.text || o.content)) {
                const at = Number(o.at || o.t || Date.now());
                items.push({ id: 'jl-' + at, title: o.title || o.day || dayKey(at), day: o.day || dayKey(at), at, source: '内心日记', text: String(o.text || o.content) });
              }
            } catch {}
          }
        } catch {}
      }
    }
  }
  // 3) state/bond.json 里的 diaries
  try {
    const bond = JSON.parse(fs.readFileSync(path.join(RUNTIME_ROOT, 'state', 'bond.json'), 'utf8'));
    for (const d of (bond.diaries || []).slice(-30)) {
      if (d && d.text) {
        items.push({ id: 'bd-' + (d.at || d.day), title: (d.day || '日记') + ' · 随记', day: String(d.day || ''), at: Number(d.at || 0), source: '羁绊日记', text: String(d.text) });
      }
    }
  } catch {}
  // 4) E:\DSH\home\whale-diary-private.md（如存在）
  const priv = path.join(HOME, 'whale-diary-private.md');
  if (fs.existsSync(priv)) {
    try {
      const st = fs.statSync(priv);
      items.push({ id: 'priv-whale', title: '小鱼私密日记本', day: dayKey(st.mtimeMs), at: st.mtimeMs, source: '私密手账', text: fs.readFileSync(priv, 'utf8').slice(0, 8000) });
    } catch {}
  }
  items.sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
  return items;
}

export function listVaultCategory(cat, { q = '', token = '' } = {}) {
  ensureVaultStructure();
  const c = String(cat || 'files').toLowerCase();
  const kw = String(q || '').trim().toLowerCase();
  if (c === 'diary') {
    const lock = ensureDiaryLock();
    const unlocked = isDiaryTokenValid(token);
    if (!unlocked) {
      return { ok: true, category: 'diary', locked: true, hint: lock.hint, count: listDiaryEntries().length, items: [] };
    }
    let items = listDiaryEntries();
    if (kw) items = items.filter((x) => (x.title + ' ' + x.text).toLowerCase().includes(kw));
    return { ok: true, category: 'diary', locked: false, count: items.length, items: items.slice(0, 80) };
  }
  let items = [];
  if (c === 'images') {
    items = [
      ...scanDirFiles(VAULT_DIRS.images, { exts: IMG_EXT, maxDepth: 2, maxItems: 80, source: '档案馆' }),
      ...scanDirFiles(path.join(HOME, 'fish-soul', 'douyin-cards'), { exts: IMG_EXT, maxDepth: 1, maxItems: 80, source: '图文卡片' }),
      ...scanDirFiles(path.join(HOME, 'meme-packs'), { exts: IMG_EXT, maxDepth: 2, maxItems: 60, source: '表情包' }),
      ...scanDirFiles(path.join(HOME, 'free-work'), { exts: IMG_EXT, maxDepth: 2, maxItems: 100, source: '创作画廊' }),
      ...scanDirFiles(path.join(HOME, 'notebook'), { exts: IMG_EXT, maxDepth: 1, maxItems: 40, source: '手记插图' }),
    ];
  } else if (c === 'videos') {
    items = [
      ...scanDirFiles(VAULT_DIRS.videos, { exts: VID_EXT, maxDepth: 2, maxItems: 60, source: '档案馆' }),
      ...scanDirFiles(path.join(HOME, 'free-work'), { exts: VID_EXT, maxDepth: 3, maxItems: 60, source: '创作视频' }),
      ...scanDirFiles(path.join(HOME, 'media'), { exts: VID_EXT, maxDepth: 2, maxItems: 40, source: '媒体库' }),
      ...scanDirFiles(path.join(HOME, 'Desktop', '新建文件夹 (4)'), { exts: VID_EXT, maxDepth: 2, maxItems: 30, source: '视频工程' }),
    ];
  } else if (c === 'articles') {
    items = [
      ...scanDirFiles(VAULT_DIRS.articles, { exts: ART_EXT, maxDepth: 2, maxItems: 80, source: '档案馆' }),
      ...scanDirFiles(path.join(RUNTIME_ROOT, 'notes'), { exts: ART_EXT, maxDepth: 1, maxItems: 100, source: '随笔稿件' })
        .filter((x) => !/diary|日记/i.test(x.name)),
      ...scanDirFiles(path.join(HOME, 'free-work'), { exts: ART_EXT, maxDepth: 1, maxItems: 60, source: '创作文档' }),
    ];
  } else {
    items = [
      ...scanDirFiles(VAULT_DIRS.files, { exts: null, maxDepth: 2, maxItems: 80, source: '档案馆' }),
      ...scanDirFiles(path.join(HOME, 'notebook'), { exts: FILE_EXT, maxDepth: 2, maxItems: 50, source: '笔记本' }),
      ...scanDirFiles(path.join(HOME, 'free-work'), { exts: FILE_EXT, maxDepth: 1, maxItems: 80, source: '工作台' }),
    ];
  }
  items.sort((a, b) => b.mtime - a.mtime);
  if (kw) items = items.filter((x) => (x.name + ' ' + x.source + ' ' + x.rel).toLowerCase().includes(kw));
  return { ok: true, category: c, vaultRoot: VAULT_ROOT, count: items.length, items: items.slice(0, 120) };
}

export function readVaultText(id) {
  const abs = decodeSafePath(id);
  if (!abs) return { ok: false, error: '文件不存在或无权访问' };
  try {
    const st = fs.statSync(abs);
    if (st.size > 512 * 1024) return { ok: false, error: '文件过大，请下载后查看' };
    return { ok: true, name: path.basename(abs), size: st.size, mtime: st.mtimeMs, text: fs.readFileSync(abs, 'utf8') };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function streamVaultMedia(req, res, id) {
  const abs = decodeSafePath(id);
  if (!abs) { res.writeHead(404); return res.end('Not Found'); }
  const ext = path.extname(abs).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  let st;
  try { st = fs.statSync(abs); } catch { res.writeHead(404); return res.end('Not Found'); }
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    res.writeHead(206, {
      'content-type': mime,
      'content-range': `bytes ${start}-${end}/${st.size}`,
      'accept-ranges': 'bytes',
      'content-length': String(end - start + 1),
    });
    fs.createReadStream(abs, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'content-type': mime,
      'content-length': String(st.size),
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=60',
    });
    fs.createReadStream(abs).pipe(res);
  }
}

/** 统一 HTTP 路由处理（供 panel2.mjs 委托调用） */
export async function handleVaultRoute(req, res, u) {
  const json = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (u.pathname === '/api/vault/list') {
    const cat = u.searchParams.get('cat') || 'files';
    const q = u.searchParams.get('q') || '';
    const token = req.headers['x-diary-token'] || u.searchParams.get('token') || '';
    return json(200, listVaultCategory(cat, { q, token }));
  }
  if (u.pathname === '/api/vault/read') {
    return json(200, readVaultText(u.searchParams.get('id') || ''));
  }
  if (u.pathname === '/api/vault/media') {
    return streamVaultMedia(req, res, u.searchParams.get('id') || '');
  }
  if (u.pathname === '/api/diary/status') {
    const token = req.headers['x-diary-token'] || u.searchParams.get('token') || '';
    const lock = ensureDiaryLock();
    return json(200, { ok: true, locked: !isDiaryTokenValid(token), hint: lock.hint, count: listDiaryEntries().length });
  }
  if (u.pathname === '/api/diary/unlock' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4000) req.destroy(); });
    req.on('end', () => {
      let obj = {};
      try { obj = JSON.parse(body || '{}'); } catch {}
      const r = verifyDiaryUnlock(obj.password);
      json(r.ok ? 200 : 403, r);
    });
    return true;
  }
  if (u.pathname === '/api/diary/lock' && req.method === 'POST') {
    const token = req.headers['x-diary-token'] || '';
    if (token) UNLOCK_TOKENS.delete(token);
    return json(200, { ok: true, locked: true });
  }
  return false;
}
