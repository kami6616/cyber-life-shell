// 统一社交视觉感知层（2026-12-09）：给社交判断装上“眼睛”
// 使用原生支持多模态的 deepseek-v4.1-flash（role: 'look'）看懂表情包、评论配图、页面局部截图。
import crypto from 'node:crypto';
import { chat } from './llm.mjs';

const CACHE = new Map(); // key -> { at, text }
const CACHE_TTL_MS = 30 * 60_000;

function getCache(k) {
  const hit = CACHE.get(k);
  if (!hit) return '';
  if (Date.now() - hit.at > CACHE_TTL_MS) { CACHE.delete(k); return ''; }
  return hit.text;
}
function setCache(k, text) {
  if (!text) return;
  if (CACHE.size > 200) CACHE.clear();
  CACHE.set(k, { at: Date.now(), text });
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
    const ct = res.headers.get('content-type') || 'image/png';
    if (!ct.startsWith('image/')) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 4 * 1024 * 1024) return '';
    return `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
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

  const r = await chat({
    role: 'look',
    maxTokens: 180,
    temperature: 0.2,
    messages: [{ role: 'user', content }],
  });
  const out = r?.ok ? String(r.text || '').trim() : '';
  if (out) setCache(key, out);
  return out;
}

/** 看懂页面局部截图（抖音私信窗口 / 评论区容器） */
export async function seeShot(pngBuffer, { prompt = '这是社交软件的局部截图。请简明列出：1) 画面里有哪些表情包/图片及含义；2) 哪些评论下面已经有作者/UP主回复过；3) 画面里显示的时间或新消息提示。只说看到的事实，不超过120字。' } = {}) {
  if (!pngBuffer || !Buffer.isBuffer(pngBuffer) || pngBuffer.length < 200) return '';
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
