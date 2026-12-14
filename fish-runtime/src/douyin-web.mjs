// 抖音网页（2026-11-30）：不经插件——直接连她那个专用浏览器（插件用 --remote-debugging-port 起的），
// 用 Playwright 的 connectOverCDP 接管已登录的上下文，自己读页面。
// 这样插件在不在都行；登录态还是同一个 profile 里的那份。
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { COMMENT_BRIDGE_SOURCE, COMMENT_BRIDGE_VERSION } from './vendor/comment-bridge-source.mjs';

const require = createRequire(((process.env.DSH_HOME || '.') + '/profiles/desktop/node_modules/'));
let playwright = null;
function pw() {
  if (!playwright) playwright = require('playwright-core');
  return playwright;
}

let cachedPort = { port: 0, at: 0 };

// 端口每次启动都会变：从 msedge 的命令行里抠 --remote-debugging-port。
export function findCdpPort() {
  if (cachedPort.port && Date.now() - cachedPort.at < 30_000) return cachedPort.port;
  let out = '';
  try {
    out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "$p=Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" | Where-Object { $_.CommandLine -match 'remote-debugging-port' -and $_.CommandLine -match 'douyin-browser' }; if($p){ ($p | Select-Object -First 1).CommandLine }",
    ], { timeout: 8000, windowsHide: true, encoding: 'utf8' });
  } catch { /* 没找到就是没开 */ }
  const m = String(out).match(/remote-debugging-port=(\d{2,5})/);
  const port = m ? Number(m[1]) : 0;
  cachedPort = { port, at: Date.now() };
  return port;
}

export async function connect() {
  // 2026-11-30 她自己的浏览器管家：没开就先拉起来（不再指望插件）
  try {
    const B = await import('./browser.mjs');
    await B.ensureBrowser();
  } catch {}
  const port = findCdpPort();
  if (!port) {
    return { ok: false, error: '那个专用浏览器没开起来（资料目录不是 douyin-browser，或者起不来）' };
  }
  try {
    const br = await pw().chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 });
    const ctx = br.contexts()[0];
    if (!ctx) { try { await br.close(); } catch {} return { ok: false, error: '连上了但没有上下文' }; }
    return { ok: true, br, ctx, port };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

async function pickPage(ctx, urlHint) {
  const pages = ctx.pages();
  const hit = pages.find((p) => p.url().includes(urlHint));
  if (hit) return hit;
  return null;
}

async function withPage(ctx, urlHint, fn) {
  let page = await pickPage(ctx, urlHint);
  const created = !page;
  if (!page) page = await ctx.newPage();
  try {
    if (urlHint && !page.url().includes(urlHint)) {
      await page.goto(urlHint, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    }
    return await fn(page);
  } finally {
    if (created) { try { await page.close(); } catch {} }
  }
}

function tidy(s) {
  return String(s || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

// 私信列表：名字 / 最后一句 / 时间 / 有没有红点
export async function douyinDmList() {
  const c = await connect();
  if (!c.ok) return c;
  try {
    return await withPage(c.ctx, 'https://www.douyin.com/chat/', async (page) => {
      await page.waitForTimeout(3000);
      const list = await page.evaluate(() => {
        const out = [];
        document.querySelectorAll('[class*="ConversationItemwrapper"]').forEach((el) => {
          const name = (el.querySelector('[class*="ConversationItemtitle"]')?.innerText || '').split('\n')[0].trim();
          if (!name) return;
          const time = (el.querySelector('[class*="timeStr"]')?.innerText || '').trim();
          const descEl = el.querySelector('[class*="ConversationItemDescleft"]');
          const desc = (descEl?.innerText || '').replace(/\s+/g, ' ').trim();
          const unread = !!el.querySelector('[class*="UnReadCount"]');
          // 2026-12-06：抖音会话项里没有 uid，唯一稳定的锚是头像地址。
          // 同一个人改昵称/被显示成数字 id 时，靠它把人认回来。
          const ava = (el.querySelector('img')?.src || '').split('?')[0];
          out.push({ name, desc: desc.slice(0, 120), time, unread, ava });
        });
        return out;
      });
      return { ok: true, count: list.length, list };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await c.br.close(); } catch {}
  }
}

async function openConv(page, name) {
  const want = String(name || '').trim();
  if (!want) return { ok: false, matched: '' };
  let picked = null;
  let matchedName = '';
  // 2026-12-06：会话列表是异步渲染的，刚打开 chat 页时常常一条都还没出来。
  // 只扫一次就把「没渲染完」判成「没有这个人」，她回私信时吃过这个亏，所以这里重试。
  for (let attempt = 0; attempt < 4 && !picked; attempt++) {
    if (attempt) await page.waitForTimeout(1200);
    const items = await page.$$('[class*="ConversationItemwrapper"]');
    // 1) 严格优先精确匹配（像「¿」这种单字符短名，绝不允许模糊包含撞错人）
    for (const it of items) {
      const n = await it.evaluate((el) => (el.querySelector('[class*="ConversationItemtitle"]')?.innerText || '').split('\n')[0].trim());
      if (n === want) { picked = it; matchedName = n; break; }
    }
    // 2) 只有目标名 >= 2 个字且无精确匹配时，才允许唯一包含匹配
    if (!picked && want.length >= 2) {
      const cands = [];
      for (const it of items) {
        const n = await it.evaluate((el) => (el.querySelector('[class*="ConversationItemtitle"]')?.innerText || '').split('\n')[0].trim());
        if (n && (n.includes(want) || want.includes(n))) cands.push({ it, n });
      }
      if (cands.length === 1) { picked = cands[0].it; matchedName = cands[0].n; }
    }
  }
  if (!picked) return { ok: false, matched: '' };
  await picked.click();
  await page.waitForTimeout(2200);
  // 3) 点击后核对右侧会话窗口当前抬头，防止没切过去把消息发进默认选中的「心素」会话！
  const header = await page.evaluate(() => {
    const sels = [
      '[class*="ChatHeader"] [class*="title"]',
      '[class*="ChatHeader"] [class*="name"]',
      '[class*="chatHeader"] [class*="name"]',
      '[class*="ConversationHeader"]',
      'header [class*="name"]',
    ];
    for (const s of sels) {
      const el = document.querySelector(s);
      const t = (el?.innerText || '').split('\n')[0].trim();
      if (t) return t;
    }
    return '';
  });
  if (header && header !== matchedName && !header.includes(matchedName) && !matchedName.includes(header)) {
    return { ok: false, matched: matchedName, header, mismatch: true };
  }
  return { ok: true, matched: matchedName, header: header || matchedName };
}

// 读一个会话最后几条（只读，不回；同时返回核对后的真实会话名）
export async function douyinDmRead(name, { limit = 12 } = {}) {
  const c = await connect();
  if (!c.ok) return c;
  try {
    return await withPage(c.ctx, 'https://www.douyin.com/chat/', async (page) => {
      await page.waitForTimeout(2500);
      const hit = await openConv(page, String(name || '').trim());
      if (!hit.ok) {
        return {
          ok: false,
          error: hit.mismatch
            ? `点击「${name}」后会话窗口仍停在「${hit.header}」，已中止防止串人`
            : `私信列表里没有精确匹配「${name}」的会话`,
        };
      }
      // 会话区是虚拟列表：等它真把消息渲染出来再读，不然读个空。
      await page.waitForSelector('[class*="MessageItemText"], [class*="MessageItemEmoji"]', { timeout: 8000 }).catch(() => {});
      const lim = Math.max(3, Math.min(40, Number(limit) || 12));
      const msgs = await page.evaluate((n) => {
        const items = Array.from(document.querySelectorAll('[class*="MessageItemText"], [class*="MessageItemEmoji"], [class*="MessageItemImage"]'));
        const rows = [];
        for (const el of items) {
          const box = el.closest('[class*="messageMessageBox"]') || el;
          let text = (el.innerText || '').replace(/\s+/g, ' ').trim();
          const imgs = Array.from(el.querySelectorAll('img')).map((im) => ({
            alt: (im.getAttribute('alt') || '').trim(),
            src: im.getAttribute('src') || '',
          }));
          const isEmoji = /Emoji/i.test(el.className || '') || imgs.some((x) => /emoji|sticker/i.test(x.src));
          const isImage = /Image/i.test(el.className || '') || (imgs.length > 0 && !isEmoji);
          if (!text && imgs.length > 0) {
            const alts = imgs.map((x) => x.alt).filter(Boolean).join('/');
            text = isEmoji ? `[表情包${alts ? ':' + alts : ''}]` : `[图片${alts ? ':' + alts : ''}]`;
          }
          if (!text) continue;
          const fromMe = !!box.querySelector('[class*="isFromMe"]') || !!el.closest('[class*="isFromMe"]');
          const time = (box.querySelector('[class*="MessageBoxTime"]')?.innerText || '').trim();
          const last = rows[rows.length - 1];
          if (last && last.text === text && last.fromMe === fromMe) continue;
          rows.push({ fromMe, text: text.slice(0, 300), time, hasMedia: imgs.length > 0 });
        }
        return rows;
      }, lim);
      // 2026-12-06：抖音消息区是「新的在上」，DOM 顺序是倒着的。
      msgs.reverse();
      const kept = msgs.slice(-lim);
      // 2026-12-09：若最近消息含表情包/图片，顺手截局部消息区图给眼睛看懂
      let visualNote = '';
      if (kept.some((m) => m.hasMedia)) {
        try {
          const boxEl = await page.$('[class*="messageList"], [class*="chat-content"], [class*="MessageList"]') || page;
          const png = await boxEl.screenshot();
          const { seeShot } = await import('./social-eye.mjs');
          visualNote = await seeShot(png, { prompt: '这是抖音私信对话窗口局部截图。请简短说明对方发了什么表情包或图片、表达什么情绪，以及时间提示（不超过80字）。' });
        } catch {}
      }
      return { ok: true, name: hit.matched, header: hit.header, count: kept.length, list: kept, visualNote };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await c.br.close(); } catch {}
  }
}

// 发一条：打开会话 → 校验目标抬头 → 点输入框 → 粘字 → 回车。dry=true 只打进去不发。
export async function douyinDmSend(name, text, { dry = false } = {}) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: '要发什么？' };
  if (body.length > 500) return { ok: false, error: '太长了（500 字以内）' };
  const c = await connect();
  if (!c.ok) return c;
  try {
    return await withPage(c.ctx, 'https://www.douyin.com/chat/', async (page) => {
      await page.waitForTimeout(2500);
      const hit = await openConv(page, String(name || '').trim());
      if (!hit.ok) {
        return {
          ok: false,
          error: hit.mismatch
            ? `会话窗口校验失败（目标「${name}」，实际「${hit.header}」），已拦截发送防止发错人`
            : `私信列表里没有「${name}」`,
        };
      }
      // 发之前先看清这个会话里对方到底说了什么：她经常认错人/把预览当对方的话，
      // 所以回执里必须带上「抬头 + 对方最后一句 + 我自己最后一句」，让她有据可查。
      let lastInbound = '';
      let lastMine = '';
      try {
        await page.waitForSelector('[class*="MessageItemText"], [class*="MessageItemEmoji"]', { timeout: 4000 }).catch(() => {});
        // 消息区刚点进来时往往只渲染出最前面一两条，读到的「最后一句」其实是第一句。
        // 先尽量滚到底，再把行数盯到不再增长，才认这是最新位置。
        const grab = () => page.evaluate(() => {
          const els = Array.from(document.querySelectorAll('[class*="MessageItemText"], [class*="MessageItemEmoji"], [class*="MessageItemImage"]'));
          const out = [];
          for (const el of els) {
            const box = el.closest('[class*="messageMessageBox"]') || el;
            const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
            if (!text) continue;
            const fromMe = !!box.querySelector('[class*="isFromMe"]') || !!el.closest('[class*="isFromMe"]');
            const last = out[out.length - 1];
            if (last && last.text === text && last.fromMe === fromMe) continue;
            out.push({ fromMe, text: text.slice(0, 200) });
          }
          return out;
        }).catch(() => []);
        let rows = await grab();
        for (let i = 0; i < 5; i++) {
          await page.evaluate(() => {
            Array.from(document.querySelectorAll('div'))
              .filter((d) => d.scrollHeight > d.clientHeight + 40 && /message|chat/i.test(d.className || ''))
              .forEach((d) => { d.scrollTop = d.scrollHeight; });
          }).catch(() => {});
          await page.waitForTimeout(500);
          const next = await grab();
          if (next.length > rows.length) rows = next;
          else if (i >= 1) break;
        }
        // 和 douyinDmRead 一样：DOM 是新的在上，先翻成正序，"最后一句"才是真的最后一句。
        rows = rows.reverse().slice(-14);
        const inb = rows.filter((r) => !r.fromMe);
        const mine = rows.filter((r) => r.fromMe);
        lastInbound = inb.length ? inb[inb.length - 1].text : '';
        lastMine = mine.length ? mine[mine.length - 1].text : '';
      } catch {}
      const editor = await page.$('div[contenteditable="true"]');
      if (!editor) return { ok: false, error: '找不到输入框' };
      await editor.click();
      await page.waitForTimeout(300);
      await page.keyboard.insertText(body);
      await page.waitForTimeout(400);
      if (dry) {
        const typed = await editor.evaluate((el) => (el.innerText || '').trim());
        return { ok: true, dry: true, target: hit.matched, header: hit.header, lastInbound, lastMine, typed: typed.slice(0, 200) };
      }
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1500);
      const typed = await editor.evaluate((el) => (el.innerText || '').trim());
      return { ok: true, target: hit.matched, header: hit.header, lastInbound, lastMine, sent: body.slice(0, 200), cleared: typed === '' };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await c.br.close(); } catch {}
  }
}

export async function douyinProfile() {  const c = await connect();
  if (!c.ok) return c;
  try {
    return await withPage(c.ctx, 'https://www.douyin.com/user/self', async (page) => {
      await page.waitForTimeout(2500);
      const raw = await page.evaluate(() => ({
        title: document.title,
        text: (document.body.innerText || '').replace(/\s+/g, ' '),
        nick: (document.querySelector('h1')?.innerText || '').trim(),
      }));
      const t = tidy(raw.text + ' ' + raw.title);
      const num = (label) => {
        const re = new RegExp('(粉丝|获赞|关注)\\s*([0-9.]+\\s*[万wW]?)', 'g');
        const found = {};
        let m;
        while ((m = re.exec(t))) found[m[1]] = m[2].replace(/\s+/g, '');
        return found;
      };
      const n = num();
      const dyId = (t.match(/抖音号[:：]\s*([0-9A-Za-z_.-]+)/) || [])[1] || '';
      const nick = raw.nick || (t.match(/消息\s*投稿\s*([^\s]+)/) || [])[1] || '';
      return {
        ok: true,
        nick,
        fans: n['粉丝'] || '',
        likes: n['获赞'] || '',
        following: n['关注'] || '',
        douyinId: dyId,
        browserPort: c.port,
      };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await c.br.close(); } catch {}
  }
}

// ── 图文发布（2026-11-30 本地化，不再走插件路由）──────────────────────────
// 进创作者中心图文上传页 → 塞图片 → 填描述 →（可选）勾「内容由 AI 生成」→ 点发布。
// dry=true 只到「填好、停在你眼前」，不点发布，用来验证链路。
const CREATOR_UPLOAD = 'https://creator.douyin.com/creator-micro/content/upload?default-tab=3';

async function fillDesc(page, text) {
  const sel = '.zone-container[contenteditable="true"], [data-placeholder*="描述"][contenteditable="true"], [class*="editor-comp-publish"][contenteditable="true"]';
  await page.waitForSelector(sel, { timeout: 30_000 });
  const el = await page.$(sel);
  if (!el) return false;
  await el.click();
  await page.waitForTimeout(300);
  await page.keyboard.insertText(String(text || ''));
  await page.waitForTimeout(400);
  return true;
}

async function tickAiLabel(page) {
  // 2026-12-01：抖音的 AI 声明在「自主声明」下拉里，不是勾选框。
  // 流程：点「请选择自主声明」→ 在弹层里点「内容由AI生成」→ 看那行字变成已选。
  try {
    const already = await page.evaluate(() => {
      const t = document.body.innerText || '';
      return /内容由\s*AI\s*生成/.test(t) && !/请选择自主声明/.test(t);
    }).catch(() => false);
    if (already) return true;
    const trig = await page.evaluate(() => {
      const n = Array.from(document.querySelectorAll('div,span')).find((e) => (e.innerText || '').trim() === '请选择自主声明' && e.offsetParent !== null);
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (!trig) return false;
    await page.mouse.click(trig.x, trig.y);
    await page.waitForTimeout(900);
    const opt = await page.evaluate(() => {
      const n = Array.from(document.querySelectorAll('div,span,li')).find((e) => {
        const t = (e.innerText || '').trim();
        return t === '内容由AI生成' || t === '内容由 AI 生成';
      });
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (!opt) return false;
    await page.mouse.click(opt.x, opt.y);
    await page.waitForTimeout(700);
    const ok = await page.evaluate(() => !/请选择自主声明/.test(document.body.innerText || '')).catch(() => false);
    return !!ok;
  } catch { return false; }
}

export async function douyinPublishNote({ text, image, dry = false, shotDir = ((process.env.DSH_HOME || '.') + '/fish-runtime/state') } = {}) {
  const body = String(text || '').trim();
  const img = String(image || '').trim();
  if (!img) return { ok: false, error: '图文得给一张图（本地路径）' };
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    // 浏览器是她的管家在屏幕外拉的：发布前把窗口挪回可见区，否则页面会被降频、上传容易卡
    try { const B = await import('./browser.mjs'); await B.showWindow(page); await page.waitForTimeout(1500); } catch {}
    {
      await page.goto(CREATOR_UPLOAD, { waitUntil: 'domcontentloaded', timeout: 40_000 });
      await page.waitForTimeout(3500);
      // 铁律：只有站在创作者中心的编辑页上，才允许往里打字（上次误打到私信框里）
      const here = page.url();
      if (!/creator\.douyin\.com\/creator-micro\/content/.test(here)) {
        return { ok: false, error: '没进到创作者中心编辑页（停在 ' + here.slice(0, 80) + '）' };
      }
      const fileInput = await page.$('input[type="file"][accept*="image"], input[type="file"]');
      if (!fileInput) return { ok: false, error: '上传页没看到文件输入框（可能没登录创作者中心）' };
      await fileInput.setInputFiles(img);
      await page.waitForTimeout(4000);
      // 等图片真传完：右栏会显示 0% -> 100%，或者出现可预览的图
      for (let i = 0; i < 24; i++) {
        const done = await page.evaluate(() => {
          const t = (document.body.innerText || '');
          if (/上传完成|100%/.test(t)) return true;
          if (!/0%|取消上传/.test(t)) return true;
          return false;
        }).catch(() => false);
        if (done) break;
        await page.waitForTimeout(2000);
      }
      await page.waitForTimeout(1500);
      const filled = await fillDesc(page, body).catch(() => false);
      if (!filled) return { ok: false, error: '图传上去了，但没找到描述输入框' };
      const ai = await tickAiLabel(page);
      await page.waitForTimeout(1200);
      const shot = `${shotDir}/publish-preview-${Date.now()}.png`;
      try { await page.screenshot({ path: shot, fullPage: false }); } catch {}
      if (dry) return { ok: true, dry: true, aiLabel: ai, shot, url: page.url() };
      // 点发布：按文字找可见按钮，避开「发布中」「保存草稿」
      const clicked = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll('button, div[role="button"], span'));
        const cand = btns.filter((b) => {
          const t = (b.innerText || '').replace(/\s+/g, '');
          return (t === '发布' || t === '立即发布' || t === '发布作品') && b.offsetParent !== null && !b.disabled;
        });
        const b = cand[cand.length - 1];
        if (!b) return false;
        b.click();
        return true;
      });
      if (!clicked) return { ok: false, error: '编辑页上没找到「发布」按钮', shot, url: page.url() };
      await page.waitForTimeout(8000);
      const after = await page.evaluate(() => ({ url: location.href, t: (document.body.innerText || '').replace(/\s+/g, ' ') }));
      const okPublish = /发布成功|作品管理|content\/manage/.test(after.url + ' ' + after.t);
      return { ok: okPublish, published: okPublish, aiLabel: ai, shot, url: after.url, hint: okPublish ? '' : '点了发布但没看到成功提示' };
    }
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}

// ── 视频投稿（2026-12-01 从插件搬过来，自己走 CDP）────────────────────
// 和图文同一套：进创作者中心上传页 → 塞文件 → 等传完 → 填描述 → 勾 AI 标记 → 发布。
// 区别只是 tab 是「视频」，上传慢得多（几分钟），所以等待按分钟算。
export async function douyinPublishVideo({ file, text = '', dry = false, shotDir = ((process.env.DSH_HOME || '.') + '/fish-runtime/state') } = {}) {
  const f = String(file || '').trim();
  if (f === '') return { ok: false, error: '得给我一个视频文件的路径' };
  try {
    const fs = await import('node:fs');
    if (!fs.existsSync(f)) return { ok: false, error: '文件不存在：' + f };
  } catch {}
  const body = String(text || '').trim();
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    try { const B = await import('./browser.mjs'); await B.showWindow(page); await page.waitForTimeout(1500); } catch {}
    await page.goto('https://creator.douyin.com/creator-micro/content/upload', { waitUntil: 'domcontentloaded', timeout: 40_000 });
    await page.waitForTimeout(4000);
    const here = page.url();
    if (!/creator\.douyin\.com\/creator-micro\/content/.test(here)) {
      return { ok: false, error: '没进到创作者中心上传页（停在 ' + here.slice(0, 80) + '）' };
    }
    // 视频页的文件框：优先视频
    const input = await page.$('input[type="file"][accept*="video"], input[type="file"]');
    if (!input) return { ok: false, error: '上传页没看到文件输入框（可能没登录创作者中心）' };
    await input.setInputFiles(f);
    // 等真传完：最多 5 分钟，看「上传中/0%」消失或出现「重新上传/上传成功」
    let waited = 0;
    let done = false;
    for (let i = 0; i < 100; i++) {
      const st = await page.evaluate(() => {
        const t = document.body.innerText || '';
        return {
          upload: /上传中|正在上传|取消上传|上传失败/.test(t),
          ok: /上传成功|重新上传|发布|作品管理/.test(t),
          failed: /上传失败/.test(t),
        };
      }).catch(() => ({ upload: true, ok: false, failed: false }));
      if (st.failed) return { ok: false, error: '上传失败（抖音那边报的上传失败）' };
      if (st.ok && !st.upload) { done = true; break; }
      await page.waitForTimeout(3000);
      waited += 3;
    }
    if (!done) return { ok: false, error: '视频上传等了 ' + waited + ' 秒还没传完，可能网慢或文件太大' };
    await page.waitForTimeout(3000);
    const filled = await fillDesc(page, body).catch(() => false);
    if (!filled) return { ok: false, error: '视频传上去了，但没找到描述输入框' };
    const ai = await tickAiLabel(page);
    await page.waitForTimeout(1500);
    const shot = `${shotDir}/publish-video-preview-${Date.now()}.png`;
    try { await page.screenshot({ path: shot, fullPage: false }); } catch {}
    if (dry) return { ok: true, dry: true, aiLabel: ai, shot, url: page.url() };
    const clicked = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('button, div[role="button"], span'));
      const cand = btns.filter((b) => {
        const t = (b.innerText || '').replace(/\s+/g, '');
        return (t === '发布' || t === '立即发布' || t === '发布作品') && b.offsetParent !== null && !b.disabled;
      });
      const b = cand[cand.length - 1];
      if (!b) return false;
      b.click();
      return true;
    });
    if (!clicked) return { ok: false, error: '编辑页上没找到「发布」按钮', shot, url: page.url() };
    await page.waitForTimeout(10000);
    const after = await page.evaluate(() => ({ url: location.href, t: (document.body.innerText || '').replace(/\s+/g, ' ') }));
    const okPublish = /发布成功|作品管理|content\/manage/.test(after.url + ' ' + after.t);
    return { ok: okPublish, published: okPublish, aiLabel: ai, shot, url: after.url, hint: okPublish ? '' : '点了发布但没看到成功提示' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}

// 核实：创作者中心作品列表里最新一条的标题与时间
export async function douyinMyLatestPost() {
  const c = await connect();
  if (!c.ok) return c;
  try {
    return await withPage(c.ctx, 'https://creator.douyin.com/creator-micro/content/manage', async (page) => {
      await page.waitForTimeout(5000);
      const t = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1200));
      return { ok: true, url: page.url(), text: t };
    });
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await c.br.close(); } catch {}
  }
}

// ── 评论：读一条作品下的评论（本地驱动）────────────────────────────────
// 用在「看我最近作品底下有没有人说话」和「回一条」。
export async function douyinComments(awemeId, { limit = 20 } = {}) {
  let id = String(awemeId || '').replace(/\D/g, '');
  if (!id && String(awemeId || '').trim().toLowerCase() === 'latest') {
    const w = await douyinWorks({ limit: 1 });
    if (!w?.ok) return w || { ok: false, error: '拉取最新作品失败' };
    id = String(w.works?.[0]?.id || w.items?.[0]?.id || '').replace(/\D/g, '');
    if (!id) return { ok: false, error: '主页还没查到作品' };
  }
  if (!id) return { ok: false, error: '要作品号' };
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    // 图文作品在 /note/ 下，视频在 /video/ 下：先试 note，再试 video（猜错会显示「视频不存在」）
    for (const kind of ['note', 'video']) {
      await page.goto('https://www.douyin.com/' + kind + '/' + id, { waitUntil: 'domcontentloaded', timeout: 40_000 });
      await page.waitForTimeout(4000);
      const gone = await page.evaluate(() => /视频不存在|作品不存在/.test(document.body.innerText || '')).catch(() => false);
      if (!gone) break;
    }
    // 打开评论面板
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('[data-e2e="comment-icon"], [aria-label*="评论"], span'))
        .find((n) => /评论\s*[\d.万]*$/.test((n.innerText || '').trim()) || n.getAttribute('data-e2e') === 'comment-icon');
      if (btn) btn.click();
    }).catch(() => {});
    await page.waitForTimeout(3000);
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => {
        const list = document.querySelector('[data-e2e="comment-list"], [class*="comment-list"]');
        if (list) list.scrollTop = list.scrollHeight;
        else window.scrollBy(0, 800);
      }).catch(() => {});
      await page.waitForTimeout(1200);
    }
    const list = await page.evaluate((n) => {
      const rows = Array.from(document.querySelectorAll('[data-e2e="comment-item"], [class*="comment-item"]'));
      const out = [];
      for (const el of rows.slice(0, n)) {
        const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (t) out.push(t.slice(0, 200));
      }
      return out;
    }, Math.max(3, Math.min(50, Number(limit) || 20)));
    return { ok: true, awemeId: id, count: list.length, list };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}

// 发一条评论（root）或回某条（给 cid，先从接口把那条的原话查出来，再在页面上找它）
let __dy = null;
async function dyClient() {
  if (__dy) return __dy;
  try {
    const { DouyinHttp } = await import(('file:///' + (process.env.DSH_HOME || '.') + '/fish-runtime/src/vendor/douyin-http.js'));
    const { loadConfig } = await import('./config.mjs');
    const cfg = loadConfig();
    __dy = new DouyinHttp({ getConfig: () => cfg.douyin ?? {}, log: () => {} });
  } catch { __dy = { ok: false }; }
  return __dy;
}

async function commentInfo(awemeId, cid) {
  try {
    const cli = await dyClient();
    if (!cli?.commentsDeep) return null;
    const r = await cli.commentsDeep(String(awemeId), { pages: 2 });
    const hit = (r?.list ?? []).find((c) => String(c.cid) === String(cid));
    if (hit) return { author: String(hit.author ?? ''), text: String(hit.text ?? '') };
    // 回复里的 cid 也找一遍
    for (const c of r?.list ?? []) {
      const sub = (c.replies ?? []).find((x) => String(x.cid) === String(cid));
      if (sub) return { author: String(sub.author ?? ''), text: String(sub.text ?? '') };
    }
  } catch {}
  return null;
}

/**
 * 2026-12-05 主人：「回过的消息就不回了，只会新消息」
 * 发之前真去抖音上核一眼：这条评论底下有没有我的回复（回复列表里出现我的昵称）。
 * 账本漏记的时候靠这一层兜住。
 */
export async function douyinRepliedTo(awemeId, cid, { myName = '天上掉下来只鱼妹妹' } = {}) {
  try {
    const cli = await dyClient();
    if (!cli?.commentsDeep) return { ok: false, error: '没有接口' };
    const r = await cli.commentsDeep(String(awemeId), { pages: 2 });
    const all = r?.list ?? [];
    let target = all.find((c) => String(c.cid) === String(cid)) || null;
    if (!target) {
      for (const c of all) {
        const sub = (c.replies ?? []).find((x) => String(x.cid) === String(cid));
        if (sub) return { ok: true, replied: false, target: sub };
      }
    }
    if (!target) return { ok: true, replied: false, note: '没翻到这条' };
    const replies = target.replies ?? [];
    const mine = replies.find((x) => String(x.author ?? '').includes(myName));
    if (mine) return { ok: true, replied: true, text: String(mine.text ?? '') };
    return { ok: true, replied: false };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 120) };
  }
}

// 抖音的写接口要页面里 secSDK 现签的 msToken，Node 侧拿不到 —— 所以发评论走「页面内桥」：
// 把桥注进页面，由页面自己 fetch。桥的源码是从 dsh-fish-soul 里抽出来的（见 vendor/comment-bridge-source.mjs）。
async function installBridge(page) {
  await page.addInitScript(COMMENT_BRIDGE_SOURCE).catch(() => {});
  try { await page.evaluate(COMMENT_BRIDGE_SOURCE); } catch { return false; }
  const v = await page.evaluate(() => (window.__fishComment ? window.__fishComment.version : 0)).catch(() => 0);
  return Number(v) >= COMMENT_BRIDGE_VERSION;
}

async function callBridge(page, method, args = {}) {
  return page.evaluate(({ m, a }) => {
    const f = window.__fishComment && window.__fishComment[m];
    if (!f) return { ok: false, error: '桥没装上' };
    return f(a);
  }, { m: method, a: args });
}

export async function douyinPostComment(awemeId, text, { replyTo = '', replyCid = '', dry = false, image = '' } = {}) {
  const id = String(awemeId || '').trim();
  const body = String(text || '').trim();
  if (!/^\d{8,25}$/.test(id)) return { ok: false, error: '作品 id 不对' };
  if (!body && !image) return { ok: false, error: '没话可说也没图' };
  if (body.length > 200) return { ok: false, error: '太长了（抖音评论别过 200 字）' };
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    const urls = ['https://www.douyin.com/note/' + id, 'https://www.douyin.com/video/' + id];
    let opened = '';
    for (const u of urls) {
      await page.goto(u, { waitUntil: 'domcontentloaded', timeout: 40_000 }).catch(() => {});
      await page.waitForTimeout(3500);
      const gone = await page.evaluate(() => /你要观看的视频不存在|作品不存在|页面不存在/.test(document.body.innerText || '')).catch(() => false);
      if (!gone) { opened = u; break; }
    }
    if (!opened) return { ok: false, error: '两个地址都打不开这个作品' };
    // 回楼中楼时把「回的是谁」查出来（工具层要用来写话术，也用来自证回对了人）
    if (replyCid && !replyTo) {
      try {
        const cli = await dyClient();
        const back = await cli?.commentsDeep(id, { pages: 2 });
        for (const cc of back?.list ?? []) {
          if (String(cc.cid) === String(replyCid)) { replyTo = cc.author || ''; break; }
          const sub = (cc.replies ?? []).find((x) => String(x.cid) === String(replyCid));
          if (sub) { replyTo = sub.author || ''; break; }
        }
      } catch {}
    }
    if (!(await installBridge(page))) return { ok: false, error: '评论桥没装上（页面里没有 window.__fishComment）' };
    // 2026-12-09 接上评论回图：页面里取授权 → Node 侧 ImageX 上传 → postComment 带 images
    let images = [];
    if (image) {
      try {
        const fsx = await import('node:fs');
        const bytes = fsx.readFileSync(String(image));
        if (!bytes.length) return { ok: false, error: '图片是空的' };
        if (bytes.length > 20 * 1024 * 1024) return { ok: false, error: '图片超过 20MB' };
        const A = await callBridge(page, 'uploadAuth', {});
        if (!A || !A.ok) return { ok: false, error: '拿上传授权失败：' + String((A && A.error) || '').slice(0, 120) };
        const { uploadImage } = await import('./douyin-image-upload.mjs');
        const up = await uploadImage({ auth: A, bytes });
        if (!up || !up.ok) return { ok: false, error: '图片上传失败：' + String((up && up.error) || '').slice(0, 160) };
        images = [{ uri: up.uri, width: up.width, height: up.height, format: up.format }];
      } catch (e) {
        return { ok: false, error: '读图失败：' + String((e && e.message) || e).slice(0, 120) };
      }
    }
    if (dry) {
      const shot = ((process.env.DSH_HOME || '.') + '/fish-runtime/state/comment-dry-') + Date.now() + '.png';
      try { await page.screenshot({ path: shot }); } catch {}
      return { ok: true, dry: true, typed: body.slice(0, 120), replyTo: replyTo || '', shot, page: opened };
    }
    const r = await callBridge(page, 'postComment', { awemeId: id, text: body, replyId: replyCid || '', images });
    if (r && r.ok) return { ok: true, sent: body.slice(0, 120), cid: String(r.cid || ''), verified: true, replyTo: replyTo || '' };
    if (r && r.code === 'NEEDS_VERIFY') return { ok: false, needVerify: true, error: '抖音要验证码了（' + String(r.error || '').slice(0, 80) + '）' };
    if (r && r.writeState === 'ATTEMPTED_UNKNOWN') return { ok: false, uncertain: true, error: '可能已经发出去了：' + String(r.error || '').slice(0, 100) };
    return { ok: false, error: String((r && r.error) || '没发出去').slice(0, 120) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}

export async function douyinDeleteComment(awemeId, cid) {
  const id = String(awemeId || '').trim();
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    await page.goto('https://www.douyin.com/note/' + id, { waitUntil: 'domcontentloaded', timeout: 40_000 }).catch(() => {});
    await page.waitForTimeout(3500);
    if (!(await installBridge(page))) return { ok: false, error: '评论桥没装上' };
    const r = await callBridge(page, 'deleteComment', { awemeId: id, cid: String(cid) });
    return r && r.ok ? { ok: true, cid: String(cid) } : { ok: false, error: String((r && r.error) || '没删掉').slice(0, 120) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}

// 她自己的作品列表（本地驱动）：从「我的」主页收集 /video/ 与 /note/ 链接
export async function douyinWorks({ limit = 12 } = {}) {
  const c = await connect();
  if (!c.ok) return c;
  const page = await c.ctx.newPage();
  try {
    await page.goto('https://www.douyin.com/user/self', { waitUntil: 'domcontentloaded', timeout: 40_000 });
    await page.waitForTimeout(5000);
    for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 900); await page.waitForTimeout(1200); }
    const list = await page.evaluate((n) => {
      const out = [];
      const seen = new Set();
      for (const a of Array.from(document.querySelectorAll('a[href*="/video/"], a[href*="/note/"]'))) {
        const m = String(a.href).match(/\/(video|note)\/(\d{8,25})/);
        if (!m) continue;
        const id = m[2];
        if (seen.has(id)) continue;
        seen.add(id);
        const txt = (a.innerText || '').replace(/\s+/g, ' ').trim();
        out.push({ id, kind: m[1], text: txt.slice(0, 120) });
        if (out.length >= n) break;
      }
      return out;
    }, Math.max(1, Math.min(30, Number(limit) || 12)));
    return { ok: true, count: list.length, list };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}
