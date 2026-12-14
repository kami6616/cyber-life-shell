// 他发来的图：自己取下来（不靠宿主）
// NapCat 给的是 image 段：{file, url, file_id}；有的版本给 base64:// 或本地路径。
import fs from 'node:fs';
import path from 'node:path';

const HOME = ((process.env.DSH_HOME || '.') + '');
const DIR = path.join(HOME, 'fish-runtime', 'state', 'chat-images');
const NOTE = path.join(HOME, 'fish-runtime', 'notes', 'chat-images.jsonl');

function mimeOf(buf) {
  if (!buf || buf.length < 12) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf[0] === 0x52 && buf[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

function save(buf, mime) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const ext = mime.split('/')[1] === 'jpeg' ? 'jpg' : mime.split('/')[1];
    const p = path.join(DIR, `msg-${Date.now()}.${ext}`);
    fs.writeFileSync(p, buf);
    // 只留最近 40 张
    const files = fs
      .readdirSync(DIR)
      .filter((f) => f.startsWith('msg-'))
      .sort();
    for (const f of files.slice(0, Math.max(0, files.length - 40))) {
      try { fs.unlinkSync(path.join(DIR, f)); } catch {}
    }
    return p;
  } catch {
    return '';
  }
}

async function fromUrl(u) {
  if (typeof u !== 'string' || u === '') return null;
  if (u.startsWith('base64://')) {
    return Buffer.from(u.slice('base64://'.length), 'base64');
  }
  if (u.startsWith('file://')) {
    try {
      const p = decodeURI(u.replace(/^file:\/\//, '')).replace(/^\/([A-Za-z]:)/, '$1');
      return fs.readFileSync(p);
    } catch {
      return null;
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(u) || u.startsWith('/')) {
    try {
      return fs.readFileSync(u);
    } catch {
      return null;
    }
  }
  if (!/^https?:/.test(u)) return null;
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const ab = await r.arrayBuffer();
    return Buffer.from(ab);
  } catch {
    return null;
  }
}

/** 取一张图：先 url，再 file，再让 OneBot 用 get_image 吐 base64 */
export async function fetchImage(data = {}, client = null) {
  if (data.localPath && fs.existsSync(String(data.localPath))) {
    try {
      const lp = String(data.localPath);
      const buf = fs.readFileSync(lp);
      if (buf && buf.length > 50) return { ok: true, bytes: buf, mime: mimeOf(buf), saved: lp, via: 'local' };
    } catch {}
  }
  const tries = [];
  if (data.url) tries.push(data.url);
  if (data.file && /base64:|^https?:|^[A-Za-z]:[\\/]/.test(String(data.file))) tries.push(String(data.file));
  for (const t of tries) {
    const buf = await fromUrl(t);
    if (buf && buf.length > 200) {
      const mime = mimeOf(buf);
      return { ok: true, bytes: buf, mime, saved: save(buf, mime), via: 'seg' };
    }
  }
  // 让 OneBot 帮我们取（有些图 url 过期/需要 Cookie）
  const call = client?.call;
  if (typeof call === 'function' && data.file) {
    try {
      const r = await call('get_image', { file: String(data.file) });
      const f = r?.file ?? r?.data?.file ?? '';
      const buf = await fromUrl(String(f));
      if (buf && buf.length > 200) {
        const mime = mimeOf(buf);
        return { ok: true, bytes: buf, mime, saved: save(buf, mime), via: 'get_image' };
      }
    } catch (e) {
      return { ok: false, error: `get_image 失败：${String(e?.message ?? e)}` };
    }
  }
  return { ok: false, error: '这张图没取到（url 过期，或者 NapCat 不给 base64）' };
}

export function appendChatImage(row) {
  try {
    fs.mkdirSync(path.dirname(NOTE), { recursive: true });
    fs.appendFileSync(NOTE, JSON.stringify(row) + '\n');
    const lines = fs.readFileSync(NOTE, 'utf8').trim().split('\n');
    if (lines.length > 400) fs.writeFileSync(NOTE, lines.slice(-400).join('\n') + '\n');
  } catch {}
}

/** 读取最近 30 分钟内主人发过的最后一张图（跨重启、跨 QQ/本地窗口共享视觉记忆） */
export function recentChatImage(maxAgeMs = 30 * 60_000, now = Date.now()) {
  try {
    if (!fs.existsSync(NOTE)) return null;
    const lines = fs.readFileSync(NOTE, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 10); i -= 1) {
      try {
        const row = JSON.parse(lines[i]);
        if (row && row.seen && now - Number(row.at || 0) <= maxAgeMs) return row;
      } catch {}
    }
  } catch {}
  return null;
}

/** 把 CQ 码里的图片/表情片段剥掉，只留他打的话 */
export function stripCq(text) {
  return String(text ?? '')
    .replace(/\[CQ:image[^\]]*\]/g, '')
    .replace(/\[CQ:video[^\]]*\]/g, '')
    .replace(/\[CQ:record[^\]]*\]/g, '')
    .replace(/\[CQ:mface[^\]]*\]/g, '')
    .replace(/\[CQ:face[^\]]*\]/g, '')
    .replace(/\[CQ:reply[^\]]*\]/g, '')
    .replace(/\[CQ:at[^\]]*\]/g, '')
    .replace(/https?:\/\/[^\s]+\.(jpg|jpeg|png|gif|webp|mp4|mov|m4v)[^\s]*/gi, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}
