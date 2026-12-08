const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 本机对话框：http://127.0.0.1:7899
// 主人 2026-12-01 要的「直接在电脑上给她一个能说话的框」。
// 它不绕过她的脑子：消息照样从 onMessage → 让她想 → 出话；只是出口不往 QQ 发，落到这个页面上。
import http from 'node:http';
import fs from 'node:fs';

const PORT = Number(process.env.FISH_CHAT_PORT || 7899);
const HOST = '127.0.0.1';
const FILE = (__CYBER_RT + '/state/localchat.json');
const MAX = 600;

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
      lines = arr.slice(-MAX).map((x) => ({ seq: Number(x.seq) || 0, who: String(x.who || 'her'), text: String(x.text || ''), at: Number(x.at) || Date.now() }));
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

export function push(who, text) {
  const t = String(text ?? '').trim();
  if (!t) return { ok: false };
  const cut = who === 'sys' ? 200 : 1500;
  const parts = who === 'her' && t.length > cut ? t.match(new RegExp(`[\\s\\S]{1,${cut}}`, 'g')) : [t.slice(0, cut)];
  for (const p of parts) {
    seq += 1;
    lines.push({ seq, who, text: p, at: Date.now() });
  }
  if (lines.length > MAX) lines = lines.slice(-MAX);
  if (who === 'her') { herAt = Date.now(); busyAt = 0; }
  save();
  return { ok: true, seq };
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

const PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>小鱼</title>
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
<header><div class="ava">🐟</div><div><div class="nm">小鱼</div></div><div class="st" id="st">连接中…</div></header>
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
      req.on('data', (c) => { raw += c; });
      req.on('end', async () => {
        let text = '';
        try { text = String(JSON.parse(raw || '{}').text || '').trim(); } catch {}
        if (!text) return json(res, 400, { ok: false, error: '空话' });
        push('he', text);
        busyAt = Date.now();
        json(res, 200, { ok: true });
        try { await onSay?.(text); } catch (e) { push('sys', '（这条没送到她那儿：' + String(e?.message || e).slice(0, 80) + '）'); }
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
