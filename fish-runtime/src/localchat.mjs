// 本机对话框：http://127.0.0.1:7899
// 主人 2026-12-01 要的「直接在电脑上给她一个能说话的框」。
// 它不绕过她的脑子：消息照样从 onMessage → 让她想 → 出话；只是出口不往 QQ 发，落到这个页面上。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { openDb, releaseDb } from './memory.mjs';

const PORT = Number(process.env.FISH_CHAT_PORT || 7899);
const HOST = '127.0.0.1';
const FILE = ((process.env.DSH_HOME || '.') + '/fish-runtime/state/localchat.json');
const CHAT_IMG_DIR = ((process.env.DSH_HOME || '.') + '/fish-runtime/state/chat-images');
const SOUL_DB_PATH = ((process.env.DSH_HOME || '.') + '/fish-soul/soul.db');
const MAX = 600;

let _nebCache = null;
function buildSoulNebula() {
  if (_nebCache && Date.now() - _nebCache.at < 10 * 60_000) return _nebCache.data;
  const LEVEL_COLOR = {
    fact: '#7fd9ff', event: '#ffbe78', episode: '#b49bff', feeling: '#ff8fb1',
    thought: '#78f0c8', reflection: '#d0b8ff', stance: '#ffd86b', lesson: '#98ea80',
    knowledge: '#8fc0ff', diary: '#ffc4dc', skill: '#7ef0c8', core: '#ffe27a',
    weekly: '#ffc498', note: '#b4e4ff', source: '#d0d8e8',
  };
  const LEVEL_NAME = {
    fact: '事实', event: '事情', episode: '经历', feeling: '感受', thought: '念头', reflection: '复盘',
    stance: '立场', lesson: '学到的', knowledge: '知道的', diary: '日记', skill: '本事', core: '底子',
    weekly: '这一周', note: '笔记', source: '出处', conversation: '聊天',
  };
  const db = openDb({ write: false });
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT id, kind, content, keywords, importance, channel, channel_id, created_at
      FROM memory
      WHERE status = 'active' AND length(trim(coalesce(content, ''))) > 1
      ORDER BY importance DESC, id DESC
      LIMIT 6000
    `).all();
  } finally {
    releaseDb(db);
  }
  const byWs = {}, byLevel = {}, byProv = { 'soul.db': rows.length };
  const kwMap = new Map();
  const groups = new Map();
  rows.forEach((r, idx) => {
    const ch = String(r.channel || '').trim();
    const ws = ch === 'qq' ? '私聊与日常' : ch === 'douyin' ? '抖音' : ch === 'bili' ? 'B站' : (String(r.channel_id || '').startsWith('self:') ? '内心自省' : (ch || '鱼魂记忆库'));
    const lv = String(r.kind || 'fact');
    byWs[ws] = (byWs[ws] || 0) + 1;
    byLevel[lv] = (byLevel[lv] || 0) + 1;
    const gk = ws + '|' + lv;
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(idx);
    const kwRaw = String(r.keywords || '').trim();
    const toks = kwRaw ? kwRaw.split(/[\s,，、;；|/]+/).filter((w) => w.length >= 2 && w.length <= 14) : [];
    for (const tk of toks.slice(0, 5)) {
      let arr = kwMap.get(tk);
      if (!arr) { arr = []; kwMap.set(tk, arr); }
      if (arr.length < 36) arr.push(idx);
    }
  });
  const order = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const total = Math.max(1, rows.length);
  let seed = 20261210;
  const rnd = () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2);
  const pos = new Array(rows.length);
  const GA = Math.PI * (3 - Math.sqrt(5));
  order.forEach(([, list], gi) => {
    const share = list.length / total;
    let cx = 0, cy = 0, cz = 0;
    if (gi > 0) {
      const t = order.length > 2 ? (gi - 1) / (order.length - 2) : 0.5;
      const rad = 0.56 + t * 0.40;
      const yy = 1 - t * 1.5;
      const rho = Math.sqrt(Math.max(0, 1 - yy * yy));
      cx = Math.cos(gi * GA) * rho * rad;
      cz = Math.sin(gi * GA) * rho * rad;
      cy = yy * rad * 0.78;
    }
    const sigma = 0.05 + Math.sqrt(share) * 0.24;
    if (gi === 0) {
      for (const i of list) {
        const u = rnd();
        const rad = Math.min(0.52, 0.03 + 0.46 * (-Math.log(1 - u * 0.94)) / 2.9);
        const arm = Math.floor(rnd() * 3);
        const ang = arm * (Math.PI * 2 / 3) + rad * 6.0 + gauss() * 0.26;
        pos[i] = { x: Math.cos(ang) * rad, y: gauss() * 0.032 * (1.25 - rad), z: Math.sin(ang) * rad };
      }
    } else {
      for (const i of list) {
        pos[i] = { x: cx + gauss() * sigma, y: cy + gauss() * sigma * 0.75, z: cz + gauss() * sigma };
      }
    }
  });
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of pos) {
    if (p.x < mn[0]) mn[0] = p.x; if (p.x > mx[0]) mx[0] = p.x;
    if (p.y < mn[1]) mn[1] = p.y; if (p.y > mx[1]) mx[1] = p.y;
    if (p.z < mn[2]) mn[2] = p.z; if (p.z > mx[2]) mx[2] = p.z;
  }
  const span = Math.max(1e-6, mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  const deg = new Uint16Array(rows.length);
  const edges = [];
  const seenE = new Set();
  for (const [, arr] of kwMap) {
    if (arr.length < 2) continue;
    for (let i = 0; i < arr.length - 1 && edges.length < 10000; i += 1) {
      const a = arr[i], b = arr[i + 1];
      if (a === b) continue;
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (seenE.has(k)) continue;
      seenE.add(k);
      edges.push({ s: a, t: b, w: 0.45, k: 'keyword' });
      deg[a] += 1; deg[b] += 1;
    }
  }
  const nodes = rows.map((r, i) => {
    const p = pos[i] || { x: 0, y: 0, z: 0 };
    const ch = String(r.channel || '').trim();
    const ws = ch === 'qq' ? '私聊与日常' : ch === 'douyin' ? '抖音' : ch === 'bili' ? 'B站' : (String(r.channel_id || '').startsWith('self:') ? '内心自省' : (ch || '鱼魂记忆库'));
    const lv = String(r.kind || 'fact');
    return {
      id: r.id,
      x: +((p.x - (mn[0] + mx[0]) / 2) / span).toFixed(4),
      y: +(-((p.y - (mn[1] + mx[1]) / 2) / span)).toFixed(4),
      z: +((p.z - (mn[2] + mx[2]) / 2) / span).toFixed(4),
      r: +(0.85 + Math.min(1.4, (Number(r.importance) || 1) * 0.26)).toFixed(2),
      c: LEVEL_COLOR[lv] || '#7fd9ff',
      s: String(r.content || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      t: Number(r.created_at) || 0,
      k: lv,
      imp: Number(r.importance) || 1,
      ws,
      prov: 'soul.db',
      dg: deg[i],
    };
  });
  const data = {
    at: Date.now(),
    builtAt: Date.now(),
    stats: { nodes: nodes.length, edges: edges.length, byWs, byLevel, byProv },
    levelNames: LEVEL_NAME,
    levelColors: LEVEL_COLOR,
    nodes,
    edges,
  };
  _nebCache = { at: Date.now(), data };
  return data;
}

let lines = [];
let seq = 0;
let onSay = null;
let statusFn = null;
let herAt = 0;      // 她上一次出声的时刻（判断「正在说」）
let busyAt = 0;     // 上一次收到他的话的时刻（判断「她正在想」）

function load() {
  try {
    const arr = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (Array.isArray(arr)) {
      lines = arr.slice(-MAX).map((x) => ({
        seq: Number(x.seq) || 0,
        who: String(x.who || 'her'),
        text: String(x.text || ''),
        image: x.image ? String(x.image) : '',
        at: Number(x.at) || Date.now(),
      }));
      seq = lines.length ? lines[lines.length - 1].seq : 0;
    }
  } catch { /* 第一次没有文件 */ }
}

function save() {
  try {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(lines.slice(-MAX)), 'utf8');
    fs.renameSync(tmp, FILE);
  } catch { /* 落盘失败不影响说话 */ }
}

export function push(who, text, extra = null) {
  const t = String(text ?? '').trim();
  const img = extra && extra.image ? String(extra.image) : '';
  const imgPath = extra && extra.imagePath ? String(extra.imagePath) : '';
  const filePath = extra && extra.filePath ? String(extra.filePath) : '';
  const fileName = extra && extra.fileName ? String(extra.fileName) : '';
  if (!t && !img && !imgPath && !filePath) return { ok: false };
  const cut = who === 'sys' ? 200 : 1500;
  const parts = t
    ? (who === 'her' && t.length > cut ? t.match(new RegExp(`[\\s\\S]{1,${cut}}`, 'g')) : [t.slice(0, cut)])
    : [''];
  for (let i = 0; i < parts.length; i += 1) {
    seq += 1;
    const row = { seq, who, text: parts[i], at: Date.now() };
    if (i === 0 && img) row.image = img;
    if (i === 0 && imgPath) row.imagePath = imgPath;
    if (i === 0 && filePath) { row.filePath = filePath; row.fileName = fileName || path.basename(filePath); }
    lines.push(row);
  }
  if (lines.length > MAX) lines = lines.slice(-MAX);
  if (who === 'her') { herAt = Date.now(); busyAt = 0; }
  save();
  return { ok: true, seq };
}

function corsHeaders(req) {
  const origin = String(req?.headers?.origin || '');
  const allow = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin) ? origin : 'http://127.0.0.1:7901';
  return {
    'access-control-allow-origin': allow,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  };
}

function json(res, code, obj, req = null) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...corsHeaders(req) });
  res.end(body);
}

const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>大肥鱼</title>
<style>
:root{--bg:#0b0e12;--panel:#11161d;--line:#1e2731;--txt:#e6edf5;--dim:#7f8b99;--me:#2b6cb0;--her:#1a222c}
*{box-sizing:border-box}
html,body{height:100%;margin:0;background:var(--bg);color:var(--txt);font:15px/1.65 "Microsoft YaHei UI","Segoe UI",system-ui,sans-serif}
#app{display:flex;flex-direction:column;height:100%}
header{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--panel);-webkit-app-region:drag}
header .ava{width:30px;height:30px;border-radius:50%;background:#17324a;display:grid;place-items:center;font-size:16px}
header .nm{font-weight:600}
header .st{color:var(--dim);font-size:12px;margin-left:auto;text-align:right;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#list{flex:1;overflow:auto;padding:18px 16px 8px;display:flex;flex-direction:column;gap:10px;scroll-behavior:smooth}
.row{display:flex;gap:8px;align-items:flex-end;max-width:86%}
.row.her{align-self:flex-start}
.row.he{align-self:flex-end;flex-direction:row-reverse}
.row .a{width:26px;height:26px;border-radius:50%;background:#17324a;display:grid;place-items:center;font-size:13px;flex:0 0 auto}
.row.he .a{background:#233;font-size:12px}
.bub{padding:9px 13px;border-radius:14px;white-space:pre-wrap;word-break:break-word;background:var(--her);border:1px solid var(--line)}
.row.he .bub{background:var(--me);border-color:#2b6cb0}
.row.sys{align-self:center;max-width:92%}
.row.sys .bub{background:transparent;border:1px dashed var(--line);color:var(--dim);font-size:12px}
.time{align-self:center;color:var(--dim);font-size:11px;margin:6px 0}
#typing{align-self:flex-start;color:var(--dim);font-size:12px;padding:0 6px 6px;height:18px}
#typing i{display:inline-block;width:5px;height:5px;border-radius:50%;background:var(--dim);margin-right:3px;animation:b 1.2s infinite}
#typing i:nth-child(2){animation-delay:.2s}#typing i:nth-child(3){animation-delay:.4s}
@keyframes b{0%,60%,100%{opacity:.25;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}
footer{border-top:1px solid var(--line);background:var(--panel);padding:10px 12px;display:flex;gap:8px;align-items:flex-end}
textarea{flex:1;resize:none;height:44px;max-height:140px;padding:11px 12px;border-radius:12px;border:1px solid var(--line);background:#0e141b;color:var(--txt);font:inherit;outline:none}
textarea:focus{border-color:#2b6cb0}
button{height:44px;padding:0 16px;border-radius:12px;border:0;background:#2b6cb0;color:#fff;font:inherit;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
</style></head>
<body><div id="app">
<header><div class="ava">🐟</div><div><div class="nm">大肥鱼</div></div><div class="st" id="st">连接中…</div></header>
<div id="list"></div>
<div id="typing"></div>
<footer><textarea id="in" placeholder="跟她说点什么…（Enter 发送，Shift+Enter 换行）"></textarea><button id="send">发送</button></footer>
</div>
<script>
let lastSeq = 0, typingOn = false, sending = false;
const list = document.getElementById('list'), stEl = document.getElementById('st'),
      ty = document.getElementById('typing'), input = document.getElementById('in'), btn = document.getElementById('send');
function nearBottom(){ return list.scrollHeight - list.scrollTop - list.clientHeight < 80; }
function addRow(m){
  if (m.who === 'sys') {
    const r = document.createElement('div'); r.className = 'row sys';
    const b = document.createElement('div'); b.className = 'bub'; b.textContent = m.text; r.appendChild(b); list.appendChild(r); return;
  }
  const r = document.createElement('div'); r.className = 'row ' + (m.who === 'he' ? 'he' : 'her');
  const a = document.createElement('div'); a.className = 'a'; a.textContent = m.who === 'he' ? '我' : '🐟';
  const b = document.createElement('div'); b.className = 'bub'; b.textContent = m.text;
  r.appendChild(a); r.appendChild(b); list.appendChild(r);
}
function render(ms){
  const stick = nearBottom();
  for (const m of ms) { if (m.seq > lastSeq) { addRow(m); lastSeq = m.seq; } }
  if (stick) list.scrollTop = list.scrollHeight;
}
async function poll(){
  try {
    const r = await fetch('/api/poll?after=' + lastSeq, { cache: 'no-store' });
    const d = await r.json();
    render(d.lines || []);
    typingOn = !!d.thinking;
    ty.innerHTML = typingOn ? '<i></i><i></i><i></i> 她在想…' : '';
    stEl.textContent = d.status || '';
  } catch { stEl.textContent = '她那边没连上'; }
  setTimeout(poll, typingOn ? 600 : 1200);
}
async function send(){
  const text = input.value.trim();
  if (!text || sending) return;
  sending = true; btn.disabled = true; input.value = '';
  addRow({ who: 'he', text }); list.scrollTop = list.scrollHeight;
  try { await fetch('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }); } catch {}
  sending = false; btn.disabled = false; input.focus();
}
btn.onclick = send;
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
poll();
</script></body></html>`;

export function start(opts = {}) {
  onSay = typeof opts.onSay === 'function' ? opts.onSay : null;
  statusFn = typeof opts.status === 'function' ? opts.status : null;
  load();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://${HOST}:${PORT}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/toggle-fullscreen') {
      // 仅当前台窗口标题确实是小鱼面板时，代发 F11 退出/切换 Edge --start-fullscreen 窗口级全屏
      const ps = 'Add-Type -AssemblyName System.Windows.Forms; Add-Type \'using System; using System.Text; using System.Runtime.InteropServices; public class FW { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); }\'; $h=[FW]::GetForegroundWindow(); $sb=New-Object Text.StringBuilder 256; [void][FW]::GetWindowText($h,$sb,256); $t=$sb.ToString(); if($t -match "大肥鱼|星轨状态舱|7901"){ [System.Windows.Forms.SendKeys]::SendWait("{F11}") }';
      execFile('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { timeout: 3000 }, () => {});
      return json(res, 200, { ok: true }, req);
    }
    if (req.method === 'GET' && u.pathname === '/api/nebula') {
      try {
        return json(res, 200, buildSoulNebula(), req);
      } catch (e) {
        return json(res, 500, { ok: false, error: String(e?.message || e) }, req);
      }
    }
    if (req.method === 'GET' && u.pathname.startsWith('/chat-img/')) {
      const fn = path.basename(decodeURIComponent(u.pathname.slice('/chat-img/'.length)));
      const fp = path.join(CHAT_IMG_DIR, fn);
      if (!fn || !fs.existsSync(fp)) { res.writeHead(404); res.end('not found'); return; }
      const ext = path.extname(fn).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'public, max-age=86400', ...corsHeaders(req) });
      fs.createReadStream(fp).pipe(res);
      return;
    }
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(PAGE);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/poll') {
      const after = Number(u.searchParams.get('after') || 0);
      let status = '';
      try { const s = statusFn?.() || {}; status = [s.mood ? `心情 ${s.mood}` : '', s.doing ? `手上：${s.doing}` : ''].filter(Boolean).join(' · '); } catch {}
      json(res, 200, {
        lines: lines.filter((l) => l.seq > after),
        thinking: busyAt > 0 && Date.now() - busyAt < 240_000 && Date.now() - herAt > busyAt,
        status,
      });
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/say') {
      let raw = '';
      req.on('data', (c) => { raw += c; if (raw.length > 16 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        let payload = {};
        try { payload = JSON.parse(raw || '{}') || {}; } catch {}
        const text = String(payload.text || '').trim();
        let imagePath = String(payload.imagePath || '').trim();
        let imageUrl = String(payload.imageUrl || '').trim();
        const dataUrl = String(payload.imageDataUrl || '').trim();
        if (!imagePath && dataUrl) {
          const m = dataUrl.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
          if (!m) return json(res, 400, { ok: false, error: '图片格式不支持' }, req);
          const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 12 * 1024 * 1024) return json(res, 413, { ok: false, error: '图片太大（上限12MB）' }, req);
          fs.mkdirSync(CHAT_IMG_DIR, { recursive: true });
          const fn = `panel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
          imagePath = path.join(CHAT_IMG_DIR, fn);
          fs.writeFileSync(imagePath, buf);
          imageUrl = `http://127.0.0.1:${PORT}/chat-img/${encodeURIComponent(fn)}`;
        }
        if (!text && !imagePath) return json(res, 400, { ok: false, error: '空话' }, req);
        push('he', text || '[图片]', imageUrl ? { image: imageUrl } : null);
        busyAt = Date.now();
        json(res, 200, { ok: true, imageUrl }, req);
        try {
          await onSay?.(text, { imagePath, imageUrl });
        } catch (e) {
          push('sys', '（这条没送到她那儿：' + String(e?.message || e).slice(0, 80) + '）');
        }
      });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/clear') {
      lines = []; seq = 0; save();
      json(res, 200, { ok: true });
      return;
    }
    json(res, 404, { ok: false, error: 'not found' });
  });
  server.on('error', () => { /* 端口被占用就安静算了，别把她的进程带崩 */ });
  server.listen(PORT, HOST);
  return { port: PORT, url: `http://${HOST}:${PORT}` };
}
