// 统一社交视觉感知层（2026-12-09）：给社交判断装上“眼睛”
// 使用原生支持多模态的 deepseek-v4.1-flash（role: 'look'）看懂表情包、评论配图、页面局部截图。
import crypto from 'node:crypto';
import path from 'node:path';
import { HOME } from './config.mjs';
import { readJson, writeJsonAtomic } from './io.mjs';
import { chat } from './llm.mjs';

const CACHE_FILE = path.join(HOME, 'fish-runtime', 'state', 'eye-cache.json');
const CACHE_TTL_MS = 7 * 24 * 3600_000; // 磁盘持久化缓存 7 天，重启不丢，同表情包/配图 0 Token 命中
const CACHE_MAX = 400;
let CACHE = null;

function loadCache() {
  if (CACHE) return CACHE;
  const raw = readJson(CACHE_FILE, {}) || {};
  CACHE = new Map(Object.entries(raw));
  return CACHE;
}
function persistCache() {
  if (!CACHE) return;
  if (CACHE.size > CACHE_MAX) {
    const entries = [...CACHE.entries()].sort((a, b) => Number(a[1]?.at || 0) - Number(b[1]?.at || 0));
    for (const [k] of entries.slice(0, CACHE.size - CACHE_MAX)) CACHE.delete(k);
  }
  try { writeJsonAtomic(CACHE_FILE, Object.fromEntries(CACHE.entries()), 1); } catch {}
}
function getCache(k) {
  const m = loadCache();
  const hit = m.get(k);
  if (!hit) return '';
  if (Date.now() - Number(hit.at || 0) > CACHE_TTL_MS) { m.delete(k); return ''; }
  return String(hit.text || '');
}
function setCache(k, text) {
  if (!text) return;
  const m = loadCache();
  m.set(k, { at: Date.now(), text: String(text).slice(0, 300) });
  persistCache();
}

async function fetchAsDataUrl(url, referer = '') {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return '';
  try {
    const res = await fetch(u, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return '';
    const rawCt = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
    if (!rawCt.startsWith('image/')) return '';
    // 网关仅稳定接受 png/jpeg/gif/webp，部分图床返回 image/jpg 或 application/octet-stream 需规范化
    const ct = rawCt === 'image/jpg' ? 'image/jpeg' : rawCt;
    if (!/^image\/(png|jpeg|gif|webp)$/.test(ct)) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 3 * 1024 * 1024) return '';
    return `data:${ct};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

/** 看懂单张/多张表情包或评论配图 URL */
export async function seeImageUrls(urls, { prompt = '简短描述这些图片/表情包的内容和情绪（如：狗头滑稽、比心、猫咪无语、截图内容），每张一句话。', referer = '' } = {}) {
  const list = (Array.isArray(urls) ? urls : [urls]).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 3);
  if (!list.length) return '';
  const key = 'url:' + list.join('|');
  const cached = getCache(key);
  if (cached) return cached;

  const content = [];
  for (const u of list) {
    const dataUrl = await fetchAsDataUrl(u, referer);
    if (dataUrl) content.push({ type: 'image_url', image_url: { url: dataUrl } });
  }
  if (!content.length) return '';
  content.push({ type: 'text', text: prompt });

  let r = await chat({
    role: 'look',
    maxTokens: 180,
    temperature: 0.2,
    messages: [{ role: 'user', content }],
  });
  // 若网关拒绝特定 base64 载荷（如 400 An image is taken as a public https URL），自动回退直接传公网 https URL 再试一次
  if (!r?.ok && /HTTP 400|public https URL/i.test(String(r?.error || ''))) {
    const pub = list.filter((u) => /^https:\/\//i.test(u));
    if (pub.length) {
      r = await chat({
        role: 'look',
        maxTokens: 180,
        temperature: 0.2,
        messages: [{ role: 'user', content: [...pub.map((url) => ({ type: 'image_url', image_url: { url } })), { type: 'text', text: prompt }] }],
      });
    }
  }
  const out = r?.ok ? String(r.text || '').trim() : '';
  if (!r?.ok) console.warn(`[social-eye] look 图片识别失败 (${list.length}张): ${String(r?.error || '').slice(0, 140)}`);
  if (out) setCache(key, out);
  return out;
}

/** 看懂页面局部截图（抖音私信窗口 / 评论区容器） */
export async function seeShot(pngBuffer, { prompt = '这是社交软件的局部截图。请简明列出：1) 画面里有哪些表情包/图片及含义；2) 哪些评论下面已经有作者/UP主回复过；3) 画面里显示的时间或新消息提示。只说看到的事实，不超过120字。' } = {}) {
  if (!pngBuffer || !Buffer.isBuffer(pngBuffer) || pngBuffer.length < 200 || pngBuffer.length > 3 * 1024 * 1024) return '';
  const hash = crypto.createHash('md5').update(pngBuffer).digest('hex');
  const cached = getCache('shot:' + hash);
  if (cached) return cached;

  const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  const r = await chat({
    role: 'look',
    maxTokens: 240,
    temperature: 0.2,
    messages: [{
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: dataUrl } },
        { type: 'text', text: prompt },
      ],
    }],
  });
  const out = r?.ok ? String(r.text || '').trim() : '';
  if (out) setCache('shot:' + hash, out);
  return out;
}
