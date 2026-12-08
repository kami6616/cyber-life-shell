// 打开一个网页读正文（A3）
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '“', rdquo: '”', mdash: '—', hellip: '…', middot: '·' };

function decode(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
}

export function htmlToText(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  let s = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decode(s);
  s = s.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter((l) => l.length > 0).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return { title: decode(title), text: s };
}

export async function openUrl(url, { maxChars = 3500, timeoutMs = 20000 } = {}) {
  const u = String(url ?? '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: '只认 http(s) 地址' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(u, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'accept-language': 'zh-CN,zh;q=0.9',
      },
    });
    const ct = String(r.headers.get('content-type') ?? '');
    if (!r.ok) return { ok: false, error: `打不开（HTTP ${r.status}）` };
    if (ct.includes('json')) {
      const j = await r.text();
      return { ok: true, url: u, title: '', text: j.slice(0, maxChars) };
    }
    const body = await r.text();
    const { title, text } = htmlToText(body);
    const cut = text.slice(0, maxChars);
    return { ok: true, url: u, title, chars: text.length, text: cut + (text.length > maxChars ? '\n…（后面还有很多，先看到这儿）' : '') };
  } catch (e) {
    return { ok: false, error: `打不开：${e?.name === 'AbortError' ? '超时' : String(e?.message ?? e)}` };
  } finally {
    clearTimeout(timer);
  }
}
