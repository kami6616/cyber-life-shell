'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const hhmm = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let SNAP = null;
let current = 'mood';
let detailTimer = 0;

/* ── 拍一拍 / 叫醒（2026-12-08）────────────────────
 * 他不用去戳 API：顶部「拍一拍」跟她睡着时的气泡，都是同一个口子 —— POST /api/wake。
 * 她要是又翻回去睡，下一句气泡还会再问一次；按钮只在睡着时露脸。 */
let lastBubbleText = '';
async function doWake(what) {
  window.__patOn = true;
  clearTimeout(window.__patOnT); window.__patOnT = setTimeout(() => { window.__patOn = false; }, 8000);
  const btn = what === 'pill' ? document.getElementById('pill-pat') : null;
  const prev = btn ? btn.querySelector('span').textContent : '';
  if (btn) { btn.disabled = true; btn.querySelector('span').textContent = '拍拍中…'; }
  try {
    const r = await fetch('/api/wake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ why: '他拍了拍我' }) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '没叫醒');
    const slept = Number(j.sleptMin || 0);
    if (window.HerBubble) window.HerBubble.say(slept >= 2 ? '唔……醒了。（这一觉 ' + slept + ' 分钟）' : '嗯？醒着呢。', 3800);
    setTimeout(() => poll(), 900);
  } catch (e) {
    if (window.HerBubble) window.HerBubble.say('没拍醒：' + String(e && e.message || e).slice(0, 60), 5000);
  } finally {
    if (btn) { btn.disabled = false; btn.querySelector('span').textContent = prev || '拍一拍'; }
  }
}
function applyPatBubble(s) {
  const p = document.getElementById('pill-pat');
  const asleep = !(s && s.her && s.her.awake);
  if (p) { p.classList.toggle('off', !asleep); p.disabled = !asleep; p.title = asleep ? '她睡着了 —— 拍拍她，叫她起来' : '她醒着呢，不用拍'; }
  const t = String((s && s.her && s.her.lastBubble) || '');
  if (t && t !== lastBubbleText) {
    lastBubbleText = t;
    if (asleep && window.HerBubble && /先不吭声|不理你|气顺了|先睡|睡啦|眯一会|眯一会儿/.test(t)) {
      window.HerBubble.say(t, 0, { tail: 'wake', tailLabel: '叫醒', onClick: () => doWake('bubble') });
    }
  }
}

/* ── 数据 ─────────────────────────────────────────── */
function apply(snap) {
  SNAP = snap;
  applyPatBubble(snap);
  renderTop(snap);
  renderOrgans(snap);
  renderBubbles(snap);
  renderFeed(snap);
  renderFigure(snap);
  if (window.__patOn) applyPatBubble(snap);   // 拍一拍的快照回来时，别让她那句「唔……醒了」被同一份睡着状态又盖成「叫醒」
  if (window.HerBody) { try { window.HerBody.update(snap); } catch (e) { /* 身体画不出来不影响面板 */ } }
  if (window.HerLive2D) { try { window.HerLive2D.update(snap); } catch (e) { /* Live2D 挂了不影响面板 */ } }
  if (!detailTimer) detailTimer = setTimeout(() => { detailTimer = 0; loadDetail(); }, 60);
}

function renderTop(s) {
  const her = s.her;
  const p = $('#pill-wake');
  if (p) {
    p.className = 'pill hud-chip ' + (her.awake ? 'wake' : 'sleep');
    p.querySelector('span').textContent = her.awake ? '清醒值守' : '静谧休眠';
    if (her.wokeMinAgo != null && her.awake) p.querySelector('span').textContent += ' · 已醒 ' + her.wokeMinAgo + ' 分';
  }
  const nx = $('#next');
  if (nx) nx.textContent = her.nextInMin == null ? '—' : her.nextInMin + ' 分';
  const sp = $('#spend');
  if (sp) sp.textContent = '¥' + Number(s.her.spend || 0).toFixed(2);
  const sd = $('#said');
  if (sd) sd.textContent = (s.her.turns || 0) + ' 轮';

  const phBdg = document.getElementById('tab-phone-bdg');
  const un = Number(s.phone && s.phone.unread || 0);
  if (phBdg) { phBdg.textContent = un > 0 ? (un > 99 ? '99+' : String(un)) : ''; }

  const unNum = document.getElementById('hud-unread-num');
  if (unNum) {
    unNum.textContent = un + ' 条';
    unNum.className = 'rv ' + (un > 0 ? 'amber' : 'cyan');
  }

  const doingTxt = her.doing ? ((her.doing.label || her.doing.kind) + (her.doing.topic ? ' · ' + her.doing.topic : '')) : (her.awake ? '自主待机中' : '休眠养神中');
  const dn = $('#doing-now');
  if (dn) { dn.textContent = doingTxt; dn.title = doingTxt; }

  // 左侧此刻重心（全中文）
  const ft = document.getElementById('hud-focus-title');
  const fs = document.getElementById('hud-focus-sub');
  if (ft) ft.textContent = her.doing ? (her.doing.label || her.doing.kind || '正在专注') : (her.awake ? '自主巡航中' : '安静休眠中');
  if (fs) {
    const moodLbl = (her.mood && her.mood.label) ? ('心情 · ' + her.mood.label) : '感知在线';
    const subParts = [doingTxt, moodLbl];
    if (her.lastMsgMinAgo != null) subParts.push('距上次聊 ' + her.lastMsgMinAgo + ' 分');
    fs.textContent = subParts.join(' · ');
  }

  const oc = document.getElementById('hud-organ-count');
  if (oc && Array.isArray(s.organs)) oc.textContent = '/ ' + s.organs.length;

  // 中央全息脑波读数（全中文）
  const hm = document.getElementById('holo-mem');
  if (hm) {
    const memTotal = (s.memory && (s.memory.total || s.memory.active)) || 0;
    hm.textContent = '记忆 ' + Number(memTotal).toLocaleString('en-US') + ' 条';
  }
  const ht = document.getElementById('holo-thoughts');
  if (ht) {
    const thCount = Array.isArray(s.thoughts) ? s.thoughts.length : 0;
    ht.textContent = '念头 ' + thCount + ' 条';
  }

  // 底部通栏状态坞（全中文）
  const rtV = document.getElementById('dock-runtime-v');
  if (rtV) {
    rtV.textContent = her.awake ? '在线运行' : '休眠中';
    rtV.className = 'dv ' + (her.awake ? 'cyan' : 'amber');
  }
  const wdV = document.getElementById('dock-watchdog-v');
  if (wdV) {
    const ok = !s.health || s.health.verdict === 'ok';
    wdV.textContent = ok ? '运转正常' : '需要注意';
    wdV.className = 'dv ' + (ok ? 'cyan' : 'amber');
    wdV.title = (s.health && s.health.note) || '看门狗运行正常';
  }
  const cmV = document.getElementById('dock-comms-v');
  if (cmV) {
    cmV.textContent = un > 0 ? (un + ' 条未读') : '暂无未读';
    cmV.className = 'dv ' + (un > 0 ? 'amber' : 'cyan');
  }

  const nowD = new Date();
  const dayPct = Math.max(1, Math.min(100, Math.round(((nowD.getHours() * 60 + nowD.getMinutes()) / 1440) * 100)));
  const cp = document.getElementById('dock-cycle-pct');
  if (cp) cp.textContent = dayPct + '%';
  const cb = document.getElementById('dock-cycle-bar');
  if (cb) {
    const lit = Math.max(1, Math.round((dayPct / 100) * 20));
    if (cb.dataset.lit !== String(lit)) {
      cb.dataset.lit = String(lit);
      cb.innerHTML = Array.from({ length: 20 }, (_, i) => `<i class="${i < lit ? 'on' : ''}"></i>`).join('');
    }
  }
  const ct = document.getElementById('dock-cycle-time');
  if (ct) {
    const nxt = her.nextInMin == null ? '待定' : her.nextInMin + ' 分钟';
    ct.textContent = '距离下拍 · ' + nxt;
  }
}

let __lastOrgansHtml = '';
function renderOrgans(s) {
  const box = $('#organs');
  if (!box) return;
  const html = s.organs.map((o, idx) => {
    const code = String(idx + 1).padStart(2, '0');
    const light = o.light === 'r' ? 'r' : (o.light === 'y' ? 'y' : 'g');
    const litCount = light === 'r' ? 2 : (light === 'y' ? 5 : 7);
    const bars = Array.from({ length: 8 }, (_, bi) => `<i class="${bi < litCount ? 'on ' + light : ''}"></i>`).join('');
    return `
    <div class="organ ${o.id === current ? 'on' : ''}" data-id="${o.id}">
      <span class="org-code">${code}</span>
      <span class="org-info"><div class="nm">${esc(o.name)}</div><div class="ln">${esc(o.line)}</div></span>
      <span class="org-meter"><span class="org-val">${esc(o.value)}</span><span class="org-mini-bars">${bars}</span></span>
    </div>`;
  }).join('');
  if (html === __lastOrgansHtml) return;
  __lastOrgansHtml = html;
  box.innerHTML = html;
  box.querySelectorAll('.organ').forEach((el) => el.addEventListener('click', () => {
    select(el.dataset.id);
    if (window.openArchDrawer) window.openArchDrawer(true);
  }));
}

let __lastBubblesHtml = '';
let __vecHistory = [];
function renderEmotionVector(s) {
  const svg = document.getElementById('hud-vector-svg');
  if (!svg || !s || !s.her) return;
  const score = Number((s.her.mood && s.her.mood.score) || 60);
  const mental = Number((s.her.vital && s.her.vital.mental) || 85);
  const spike = Number((s.her.mood && s.her.mood.spike) || 0);
  if (__vecHistory.length === 0) {
    // 初始化平滑基线点（围绕真实 score 生成细微自然波动）
    __vecHistory = [
      Math.max(15, Math.min(95, score - 6)),
      Math.max(15, Math.min(95, score - 2)),
      Math.max(15, Math.min(95, score + 4)),
      Math.max(15, Math.min(95, score - 3)),
      Math.max(15, Math.min(95, score + 2)),
      score,
    ];
  } else if (Math.abs(__vecHistory[__vecHistory.length - 1] - score) >= 0.4) {
    __vecHistory.push(score);
    if (__vecHistory.length > 8) __vecHistory.shift();
  }
  const tag = document.getElementById('hud-vector-tag');
  if (tag) tag.textContent = (s.her.mood && s.her.mood.label) || '平稳';
  const vl = document.getElementById('hud-vec-left');
  if (vl) vl.textContent = '波动 ' + (spike >= 0 ? '+' : '') + spike.toFixed(1) + ' · 脑力 ' + Math.round(mental);
  const vr = document.getElementById('hud-vec-right');
  if (vr) vr.textContent = '心情 ' + Math.round(score);

  const W = 280, H = 92;
  const pts = __vecHistory.map((v, i) => {
    const x = Math.round((i / Math.max(1, __vecHistory.length - 1)) * (W - 24) + 12);
    const y = Math.round(H - 14 - (Math.max(0, Math.min(100, v)) / 100) * (H - 28));
    return [x, y];
  });
  const lineD = pts.map((p, i) => (i === 0 ? `M${p[0]},${p[1]}` : `L${p[0]},${p[1]}`)).join(' ');
  const areaD = `${lineD} L${pts[pts.length - 1][0]},${H} L${pts[0][0]},${H} Z`;
  const waveBg = `M0,${Math.round(H * 0.56)} Q70,${Math.round(H * 0.28)} 140,${Math.round(H * 0.52)} T280,${Math.round(H * 0.40)} L280,${H} L0,${H} Z`;
  const waveBg2 = `M0,${Math.round(H * 0.72)} Q95,${Math.round(H * 0.48)} 185,${Math.round(H * 0.68)} T280,${Math.round(H * 0.58)} L280,${H} L0,${H} Z`;
  const last = pts[pts.length - 1];
  const dots = pts.map((p, i) => {
    const isLast = i === pts.length - 1;
    return isLast
      ? `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="rgba(102,227,255,0.28)"/><circle cx="${p[0]}" cy="${p[1]}" r="2.8" fill="#ffffff" stroke="#66e3ff" stroke-width="1.4"/>`
      : `<circle cx="${p[0]}" cy="${p[1]}" r="2" fill="rgba(220,245,255,0.85)"/>`;
  }).join('');
  svg.innerHTML = `
    <defs>
      <linearGradient id="orbAreaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#66e3ff" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="#66e3ff" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <line x1="0" y1="${Math.round(H * 0.35)}" x2="${W}" y2="${Math.round(H * 0.35)}" stroke="rgba(138,218,255,0.12)" stroke-dasharray="3 4"/>
    <line x1="0" y1="${Math.round(H * 0.70)}" x2="${W}" y2="${Math.round(H * 0.70)}" stroke="rgba(138,218,255,0.10)" stroke-dasharray="3 4"/>
    <path d="${waveBg}" fill="rgba(110,210,255,0.08)"/>
    <path d="${waveBg2}" fill="rgba(180,232,255,0.09)"/>
    <path d="${areaD}" fill="url(#orbAreaGrad)"/>
    <path d="${lineD}" fill="none" stroke="rgba(145,235,255,0.92)" stroke-width="1.6"/>
    ${dots}
    <line x1="${last[0]}" y1="${last[1]}" x2="${last[0]}" y2="${H}" stroke="rgba(102,227,255,0.32)" stroke-dasharray="2 2"/>
  `;
}

function renderBubbles(s) {
  const h = s.her;
  const segRow = (en, zh, pct, suffix = '%') => {
    const p = Math.max(0, Math.min(100, Number(pct || 0)));
    const cls = p < 25 ? 'crit' : (p < 45 ? 'warn' : '');
    const lit = Math.max(1, Math.round((p / 100) * 16));
    const cells = Array.from({ length: 16 }, (_, i) => `<span class="hud-seg-cell ${i < lit ? 'on ' + cls : ''}"></span>`).join('');
    return `
      <div class="hud-seg-row">
        <div class="hud-seg-head">
          <span class="hud-seg-label">${en} <small>${esc(zh)}</small></span>
          <span class="hud-seg-val ${cls}">${Math.round(p)}${suffix}</span>
        </div>
        <div class="hud-seg-track">${cells}</div>
      </div>`;
  };
  const box = $('#vitals');
  const html =
    segRow('脑力', '精力值', h.vital.mental) +
    segRow('心情', h.mood.label || '平稳', h.mood.score) +
    segRow('底气', '自我置信', (s.regard && s.regard.score || 0) * 100);
  if (box && html !== __lastBubblesHtml) {
    __lastBubblesHtml = html;
    box.innerHTML = html;
  }
  renderEmotionVector(s);
  const d = $('#her-dialog');
  const doing = (s.her && s.her.doing && (s.her.doing.what || s.her.doing.label)) || '';
  if (d && doing) d.dataset.doing = doing;
}

/* 底部输入框 + 实时对话抽屉：回车/点「发」→ 投给她，回复自动同步面板与桌宠 */
const CHAT = { lastSeq: 0, open: false, thinking: false, items: [], timer: 0 };

window.HerChatSync = function (text) {
  const s = String(text || '').trim();
  if (!s || /^[.。…\s]+$/.test(s)) return;
  const now = Date.now();
  const recentDup = CHAT.items.slice(-6).some((x) => x.who === 'her' && String(x.text || '').trim() === s && Math.abs(now - (x.at || 0)) < 15000);
  if (recentDup) return;
  CHAT.items.push({ who: 'her', text: s, at: now });
  if (CHAT.items.length > 80) CHAT.items = CHAT.items.slice(-80);
  const dot = document.getElementById('hd-dot');
  if (dot && !CHAT.open) dot.classList.add('on');
  renderChatList();
};

let __lastChatHtml = '';
function renderChatList(forceScroll = false) {
  const list = document.getElementById('cd-list');
  const st = document.getElementById('cd-st');
  if (!list) return;
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 90;
  const html = !CHAT.items.length
    ? '<div class="cd-empty">还没有面板对话记录，发一句试试吧。</div>'
    : CHAT.items.slice(-40).map((m) => {
        const cls = m.who === 'he' ? 'cd-he' : m.who === 'sys' ? 'cd-sys' : 'cd-her';
        const tm = m.at ? hhmm(m.at) : '';
        const imgHtml = m.image ? `<img class="cd-img" src="${esc(m.image)}" alt="聊天图片" data-chat-img="${esc(m.image)}">` : '';
        const txtHtml = (m.text && !(m.image && m.text === '[图片]')) ? `<span>${esc(m.text)}</span>` : '';
        return `<div class="cd-row ${cls}"><div class="cd-bub">${imgHtml}${txtHtml}</div>${tm ? `<time>${tm}</time>` : ''}</div>`;
      }).join('') + (CHAT.thinking ? '<div class="cd-row cd-her thinking"><div class="cd-bub">正在想…</div></div>' : '');
  if (html !== __lastChatHtml) {
    __lastChatHtml = html;
    list.innerHTML = html;
    list.querySelectorAll('[data-chat-img]').forEach((imgEl) => {
      imgEl.addEventListener('click', () => {
        LB_CARDS = [{ name: '对话图片', url: imgEl.dataset.chatImg }];
        openLightbox(0);
      });
    });
    if (near || forceScroll) list.scrollTop = list.scrollHeight;
  } else if (forceScroll) {
    list.scrollTop = list.scrollHeight;
  }
  if (st) st.textContent = CHAT.thinking ? '思考中…' : '面板与桌宠同步';
}

async function pollChat() {
  clearTimeout(CHAT.timer);
  const isInitLoad = CHAT.lastSeq === 0;
  try {
    const r = await fetch('/api/chat?after=' + CHAT.lastSeq, { cache: 'no-store' });
    const d = await r.json();
    if (d && d.ok) {
      const fresh = Array.isArray(d.lines) ? d.lines : [];
      let gotHer = false;
      let latestHerText = '';
      for (const m of fresh) {
        const s = Number(m.seq || 0);
        if (s > CHAT.lastSeq) CHAT.lastSeq = s;
        // 避免与乐观插入重复：同方向 15 秒内同文本合并
        const dup = CHAT.items.find((x) => !x.seq && x.who === m.who && x.text === m.text && Math.abs((x.at || 0) - (m.at || 0)) < 15000);
        if (dup) { dup.seq = s; dup.at = m.at; }
        else {
          CHAT.items.push(m);
          if (m.who === 'her') {
            gotHer = true;
            if (m.text && String(m.text).trim()) latestHerText = String(m.text).trim();
          }
        }
      }
      if (CHAT.items.length > 80) CHAT.items = CHAT.items.slice(-80);
      CHAT.thinking = Boolean(d.thinking);
      const mine = document.getElementById('hd-mine');
      if (mine) mine.textContent = CHAT.thinking ? '她在想…' : (gotHer ? '她回了' : mine.textContent);
      const dot = document.getElementById('hd-dot');
      if (dot && gotHer && !CHAT.open) dot.classList.add('on');
      if (!isInitLoad && latestHerText && window.HerBubble && typeof window.HerBubble.say === 'function') {
        const dur = Math.max(4500, Math.min(12000, latestHerText.length * 220));
        window.HerBubble.say(latestHerText, dur, { fromChat: true });
      }
      renderChatList();
    }
  } catch {}
  CHAT.timer = setTimeout(pollChat, CHAT.thinking ? 900 : (CHAT.open ? 2200 : 4000));
}

function setChatOpen(open) {
  CHAT.open = Boolean(open);
  const dr = document.getElementById('chat-drawer');
  const btn = document.getElementById('hd-hist');
  const dot = document.getElementById('hd-dot');
  if (dr) dr.classList.toggle('on', CHAT.open);
  if (btn) btn.classList.toggle('on', CHAT.open);
  if (CHAT.open && dot) dot.classList.remove('on');
  if (CHAT.open) { renderChatList(true); pollChat(); }
}

function bindDialog() {
  const d = document.getElementById('her-dialog');
  const inp = document.getElementById('hd-in');
  const btn = document.getElementById('hd-send');
  const mine = document.getElementById('hd-mine');
  const histBtn = document.getElementById('hd-hist');
  const closeBtn = document.getElementById('cd-close');
  const imgBtn = document.getElementById('hd-img-btn');
  const imgFile = document.getElementById('hd-img-file');
  const imgPrev = document.getElementById('hd-img-preview');
  const imgThumb = document.getElementById('hd-img-thumb');
  const imgNameEl = document.getElementById('hd-img-name');
  const imgClear = document.getElementById('hd-img-clear');
  if (!d || !inp || !btn || d.dataset.bound) return;
  d.dataset.bound = '1';
  if (histBtn) histBtn.addEventListener('click', () => setChatOpen(!CHAT.open));
  if (closeBtn) closeBtn.addEventListener('click', () => setChatOpen(false));

  let pendingImg = null; // { dataUrl, name }
  const setPendingImg = (info) => {
    pendingImg = info;
    if (imgPrev) imgPrev.classList.toggle('on', Boolean(info));
    if (imgBtn) imgBtn.classList.toggle('has-img', Boolean(info));
    if (info) {
      if (imgThumb) imgThumb.src = info.dataUrl;
      if (imgNameEl) imgNameEl.textContent = info.name || '待发送图片';
    } else if (imgFile) {
      imgFile.value = '';
    }
  };
  const readImageFile = (file) => {
    if (!file || !/^image\//i.test(file.type || '')) return;
    if (file.size > 11 * 1024 * 1024) {
      if (mine) mine.textContent = '图片太大（上限 11MB）';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPendingImg({ dataUrl: String(reader.result || ''), name: file.name || '粘贴图片.png' });
      inp.focus();
    };
    reader.readAsDataURL(file);
  };
  if (imgBtn && imgFile) {
    imgBtn.addEventListener('click', () => imgFile.click());
    imgFile.addEventListener('change', () => {
      if (imgFile.files && imgFile.files[0]) readImageFile(imgFile.files[0]);
    });
  }
  if (imgClear) imgClear.addEventListener('click', () => setPendingImg(null));
  // 全局支持粘贴图片直接进入聊天框（无需先点输入框），并自动聚焦输入框以便回车秒发
  const handlePaste = (e) => {
    if (VIEW !== 'body') return;
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.kind === 'file' && /^image\//i.test(it.type || '')) {
        e.preventDefault();
        readImageFile(it.getAsFile());
        return;
      }
    }
  };
  document.addEventListener('paste', handlePaste);
  // 支持拖拽图片到聊天框
  d.addEventListener('dragover', (e) => { e.preventDefault(); d.classList.add('drag-over'); });
  d.addEventListener('dragleave', () => d.classList.remove('drag-over'));
  d.addEventListener('drop', (e) => {
    e.preventDefault();
    d.classList.remove('drag-over');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readImageFile(f);
  });

  const send = async () => {
    const text = inp.value.trim();
    const img = pendingImg;
    if (!text && !img) return;
    d.classList.add('sending');
    const payload = { text };
    if (img) {
      payload.imageDataUrl = img.dataUrl;
      payload.imageName = img.name;
    }
    CHAT.items.push({ seq: 0, who: 'he', text: text || '[图片]', image: img ? img.dataUrl : '', at: Date.now() });
    CHAT.thinking = true;
    setPendingImg(null);
    renderChatList(true);
    try {
      // 发图时优先直连已热重启的 7899 通道（12MB 大图直收 + /chat-img 回显），失败再回退 /api/say
      const sayUrl = img ? 'http://127.0.0.1:7899/api/say' : '/api/say';
      let r = await fetch(sayUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => null);
      if (!r || !r.ok) {
        r = await fetch(img ? '/api/say' : 'http://127.0.0.1:7899/api/say', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      const j = await r.json().catch(() => ({}));
      if (j && j.ok) {
        inp.value = '';
        if (mine) mine.textContent = img ? '正在看图…' : '她在想…';
        pollChat();
      } else {
        CHAT.thinking = false;
        if (mine) mine.textContent = (j && j.error) || '没发出去';
        renderChatList();
      }
    } catch (e) {
      CHAT.thinking = false;
      if (mine) mine.textContent = '没发出去';
      renderChatList();
    } finally {
      d.classList.remove('sending');
    }
  };
  btn.addEventListener('click', send);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); }
  });
  pollChat();
}

/* ── 桌宠联机状态（39555） ─────────────────────────── */
let PET_INFO = { online: false };
let PET_SYNC_MSG = '';
async function pollPetStatus() {
  try {
    const r = await fetch('/api/pet', { cache: 'no-store' });
    PET_INFO = await r.json();
  } catch { PET_INFO = { online: false }; }
  const pill = document.getElementById('pill-pet');
  if (pill) {
    pill.className = 'pill pill-btn ' + (PET_INFO.online ? 'wake' : 'sleep');
    const sp = pill.querySelector('span');
    if (sp) sp.textContent = PET_INFO.online ? ('桌宠已连 · ' + (PET_INFO.shapeLabel || '全身')) : '桌宠未开';
  }
  if (current === 'pet') renderPetDetail();
}
let __lastPetDetailSig = '';
function renderPetDetail(force = false) {
  const p = PET_INFO || {};
  $('#arch-title').textContent = '桌宠联动';
  $('#arch-sub').textContent = p.online ? ('已连接 ' + (p.url || '127.0.0.1:39555')) : '未连接（面板独立运行）';
  const sig = JSON.stringify({
    online: Boolean(p.online),
    shape: p.shapeLabel || '',
    fps: p.fps || 0,
    hidden: Boolean(p.hidden),
    follow: p.state?.follow_mouse,
    held: p.state?.held || [],
    evLen: (p.events || []).length,
    lastEv: (p.events || []).slice(-1)[0]?.sequence || 0,
    msg: PET_SYNC_MSG,
  });
  if (!force && sig === __lastPetDetailSig && document.getElementById('pet-sync-msg')) return;
  __lastPetDetailSig = sig;
  const rows = [
    { k: '联机状态', v: p.online ? '在线（双向同步已就绪）' : '离线' },
    { k: '桌宠形态', v: p.online ? ((p.shapeLabel || '全身') + ' · ' + (p.fps || 0) + ' FPS') : '—' },
    { k: '睡眠 / 鼠标跟随', v: p.online ? ((p.state?.held || []).includes('闭眼') ? '睡眠静默中（不跟鼠标）' : (p.state?.follow_mouse ? '醒着 · 跟随鼠标' : '醒着 · 视线固定')) : '—' },
    { k: '自动隐藏状态', v: p.online ? (p.hidden ? '隐藏中' : '桌面显示中') : '—' },
    { k: '小鱼广播链路', v: 'QQ / 面板回复 → 自动配戏 → 同步面板 & 桌宠' },
  ].map((x) => `<div class="kv"><span class="k">${esc(x.k)}</span><span class="v">${esc(x.v)}</span></div>`).join('');
  const evs = (p.events || []).slice(-8).reverse().map((e) =>
    `<li>${esc(String(e.kind || e.type || e.event || JSON.stringify(e)).slice(0, 70))}<small>${e.time ? new Date(e.time).toLocaleTimeString('zh-CN', { hour12: false }) : ''}</small></li>`
  ).join('');
  const quickBtns = [
    ['打招呼', '开心', '嗨，我这边面板和桌宠都连上了！'],
    ['得意', '得意', '哼哼，本鱼现在一魂双体！'],
    ['害羞', '羞', '别老盯着我看啦…'],
    ['委屈', '委屈', '呜，稍微歇一会儿嘛'],
    ['狐狸手', '狐狸手', '看我的狐狸手！'],
  ].map(([lbl, cue, say]) => `<button class="pet-btn" data-cue="${esc(cue)}" data-say="${esc(say)}">${esc(lbl)}</button>`).join('');
  const shapeBtns = [['full', '同步全身'], ['small', '同步小只'], ['q', '同步Q版']]
    .map(([sh, lbl]) => `<button class="pet-shape" data-shape="${sh}">${lbl}</button>`).join('');
  $('#arch').innerHTML = `
    <div class="block"><h4>双体状态</h4>${rows}</div>
    <div class="block">
      <h4>一键双端同步测试（面板 + 桌宠同时动）</h4>
      <div class="pet-actions">${quickBtns}</div>
      <div class="pet-actions" style="margin-top:8px">${shapeBtns}</div>
      <div class="pet-msg" id="pet-sync-msg">${esc(PET_SYNC_MSG)}</div>
    </div>
    ${evs ? `<div class="block"><h4>桌宠最近互动事件</h4><ul class="tl">${evs}</ul></div>` : ''}
  `;
  $('#arch').querySelectorAll('.pet-btn').forEach((b) => b.addEventListener('click', async () => {
    const msg = document.getElementById('pet-sync-msg');
    if (msg) msg.textContent = '同步中…';
    try {
      const r = await fetch('/api/pet/sync', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cue: b.dataset.cue, say: b.dataset.say }),
      });
      const d = await r.json();
      PET_SYNC_MSG = `已触发〔${b.dataset.cue}〕：面板 ${d.panel ? '✓' : '✕'} · 桌宠 ${d.pet ? '✓' : '未连'}`;
      if (msg) msg.textContent = PET_SYNC_MSG;
    } catch { if (msg) msg.textContent = '同步失败'; }
  }));
  $('#arch').querySelectorAll('.pet-shape').forEach((b) => b.addEventListener('click', async () => {
    const sh = b.dataset.shape;
    if (window.HerLive2D && window.HerLive2D.ops) window.HerLive2D.ops({ wardrobe: 'body:' + sh });
    const msg = document.getElementById('pet-sync-msg');
    try {
      const r = await fetch('/api/pet/sync', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wardrobe: 'body:' + sh }),
      });
      const d = await r.json();
      PET_SYNC_MSG = `体型已切换（${sh}）：面板 ✓ · 桌宠 ${d.ok ? '✓' : '未连'}`;
      if (msg) msg.textContent = PET_SYNC_MSG;
      setTimeout(pollPetStatus, 500);
    } catch {}
  }));
}

/* 情绪雷达：八格（只在情绪详情里画） */
const EMO_KEYS = ['亲近', '安心', '渴求', '警觉', '绷紧', '兴致', '疲惫', '委屈'];
function drawRadarInto(svg, emo, moodScore, awake) {
  if (!svg) return;
  const cx = 210, cy = 202, R = 84;
  const pt = (i, r) => {
    const a = (-90 + i * 45) * Math.PI / 180;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  const val = (k) => Math.max(6, Math.min(100, Number(emo[k] ?? 0)));
  const ring = (k) => EMO_KEYS.map((_, i) => pt(i, (R * k) / 4).map((n) => n.toFixed(1)).join(',')).join(' ');
  const poly = EMO_KEYS.map((k, i) => pt(i, (R * val(k)) / 100).map((n) => n.toFixed(1)).join(',')).join(' ');
  const grid = [1, 2, 3, 4].map((k) => '<polygon points="' + ring(k) + '" class="rg"/>').join('');
  const spokes = EMO_KEYS.map((_, i) => { const [x, y] = pt(i, R); return '<line x1="' + cx + '" y1="' + cy + '" x2="' + x.toFixed(1) + '" y2="' + y.toFixed(1) + '" class="sp"/>'; }).join('');
  const dots = EMO_KEYS.map((k, i) => { const [x, y] = pt(i, (R * val(k)) / 100); return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.6" class="dotp"/>'; }).join('');
  const labels = EMO_KEYS.map((k, i) => {
    const v = Number(emo[k] ?? 0);
    const [x, y] = pt(i, R + 24);
    const anchor = Math.abs(x - cx) < 12 ? 'middle' : x > cx ? 'start' : 'end';
    return '<text x="' + x.toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="' + anchor + '" class="lb">' + k + '<tspan class="lv" dx="3">' + v.toFixed(0) + '</tspan></text>';
  }).join('');
  const tone = moodScore >= 70 ? 'warm' : moodScore >= 45 ? 'mid' : 'low';
  svg.innerHTML = '<g class="grid">' + grid + spokes + '</g><polygon points="' + poly + '" class="shape ' + tone + '"/>' + dots + labels;
  const sub = document.getElementById('radar-sub');
  if (sub) {
    const top = EMO_KEYS.map((k) => [k, Number(emo[k] ?? 0)]).sort((a, b) => b[1] - a[1]).slice(0, 2);
    sub.textContent = top.map(([k, v]) => k + ' ' + v.toFixed(1)).join(' · ') + (awake ? '' : ' · 她在睡着');
  }
}

let __lastMoodRadarSig = '';
function mountMoodRadar(live) {
  const box = document.getElementById('arch');
  if (!box) return;
  let block = document.getElementById('mood-radar-block');
  if (!block) {
    block = document.createElement('div');
    block.className = 'block';
    block.id = 'mood-radar-block';
    block.innerHTML = '<h4>情绪 · 八格</h4><svg class="radar" id="radar-mood" viewBox="42 62 340 300" aria-label="情绪雷达"></svg><div class="chart-sub" id="radar-sub"></div>';
    box.insertBefore(block, box.firstChild);
    __lastMoodRadarSig = '';
  }
  const emo = {};
  const f = live || {};
  const m = Number(SNAP && SNAP.her && SNAP.her.mood ? SNAP.her.mood.score : 50) || 50;
  const v = (SNAP && SNAP.her && SNAP.her.vital) || {};
  const awake = SNAP ? SNAP.her.awake : true;
  const cl = (x) => Math.max(0, Math.min(100, Math.round(x * 10) / 10));
  emo['亲近'] = cl((f.attach ?? 0.35) * 100);
  emo['安心'] = cl((f.security ?? 0.6) * 100);
  emo['渴求'] = cl((f.craving ?? 0.4) * 100);
  emo['警觉'] = cl((f.vigilance ?? 0.3) * 100);
  emo['绷紧'] = cl((f.strain ?? 0.22) * 100);
  emo['兴致'] = cl(m * 0.6 + (f.craving ?? 0.4) * 40);
  emo['疲惫'] = cl(100 - Math.min(Number(v.mental ?? 100), Number(v.body ?? 100)));
  emo['委屈'] = cl(50 - m * 0.5 + (f.strain ?? 0.22) * 40);
  const sig = JSON.stringify(emo) + '|' + m + '|' + awake;
  if (sig === __lastMoodRadarSig) return;
  __lastMoodRadarSig = sig;
  drawRadarInto(document.getElementById('radar-mood'), emo, m, awake);
}

function renderFigure(s) {
  if (SNAP && SNAP !== s) SNAP.emotions = s.emotions;
  $$('.organ').forEach((el) => el.classList.toggle('on', el.dataset.id === current));
}

let __lastFeedHtml = '';
function renderFeed(s) {
  const box = $('#feed');
  if (!box) return;
  const html = s.feed.map((e) => `
    <div class="ev"><time>${hhmm(e.t)}</time><p>${esc(e.text)}</p></div>`).join('') || '<div class="ev"><p>暂无动态</p></div>';
  if (html === __lastFeedHtml) return;
  __lastFeedHtml = html;
  box.innerHTML = html;
}

/* ── 选中与档案（2026-12-06：原地差量更新，消除每次推送整块重绘抽搐） ── */
let DETAIL_MOUNTED_ID = '';
let __lastDetailRows = '';
let __lastDetailItems = '';
let __detailReqSeq = 0;

function select(id) {
  current = id;
  $$('.organ').forEach((el) => el.classList.toggle('on', el.dataset.id === id));
  $$('.hot').forEach((el) => el.classList.toggle('on', el.dataset.id === id));
  loadDetail(true);
}

async function loadDetail(forceRebuild = false) {
  const id = current;
  const reqSeq = ++__detailReqSeq;
  const switching = forceRebuild || DETAIL_MOUNTED_ID !== id;
  if (switching && id !== 'mood') stopEmotion();
  if (id === 'pet') {
    DETAIL_MOUNTED_ID = 'pet';
    __lastDetailRows = '';
    __lastDetailItems = '';
    renderPetDetail();
    return;
  }
  const NAMES = { mood: '情绪', potential: '神经电位', values: '价值判断', sense: '环境感知', bond: '关系与记录', vital: '精力与开销', regard: '自我成长', doing: '当前事务', growth: '自我成长', memory: '记忆', phone: '外部通道', owed: '当前事务', works: '自我成长', money: '精力与开销', skills: '能力与工具', friends: '联系人' };
  const title = (SNAP && (SNAP.organs.find((o) => o.id === id) || {}).name) || NAMES[id] || '档案';
  $('#arch-title').textContent = title;
  try {
    const r = await fetch('/api/detail?id=' + encodeURIComponent(id));
    const d = await r.json();
    if (reqSeq !== __detailReqSeq || id !== current) return;
    const rows = (d.rows || []).map((x) => `<div class="kv"><span class="k">${esc(x.k)}</span><span class="v">${esc(x.v)}</span></div>`).join('');
    const items = (d.items || []).map((x) => `<li>${esc(x.text)}<small>${x.t ? new Date(x.t).toLocaleString('zh-CN', { hour12: false }) : ''}</small></li>`).join('');
    $('#arch-sub').textContent = '同步于 ' + new Date(d.now).toLocaleTimeString('zh-CN', { hour12: false });

    const arch = $('#arch');
    if (id === 'bond' && d.bondData) {
      const b = d.bondData;
      const fmtDay = (t, fallback) => fallback || (t ? new Date(t).toLocaleDateString('zh-CN') : '');
      const renderNotebook = (list, cls, tag) => list.length
        ? list.map((x) => `
          <div class="bond-item">
            <div class="bond-meta">
              <span class="bond-tag ${cls}">${tag}</span>
              <span class="bond-w">印象 ${x.w}%</span>
              <small>${fmtDay(x.at, '')}</small>
            </div>
            <div class="bond-txt">${esc(x.text)}</div>
            <div class="bond-bar"><i class="${cls}" style="width:${Math.max(12, Math.min(100, x.w))}%"></i></div>
          </div>`).join('')
        : '<div class="bond-empty">暂无记录</div>';
      const diaryHtml = (b.diaries || []).length
        ? b.diaries.map((x) => `<div class="diary-card"><time>${esc(fmtDay(x.at, x.day))}</time><p>${esc(x.text)}</p></div>`).join('')
        : '<div class="bond-empty">暂无自我记录</div>';
      const momentHtml = (b.moments || []).length
        ? b.moments.map((x) => `<div class="moment-item"><time>${esc(fmtDay(x.at, x.day))}</time><span>${esc(x.text)}</span></div>`).join('')
        : '<div class="bond-empty">暂无关系记录</div>';
      const bondHtml = `
        <div class="block">
          <h4>正向印象（${b.praisedCount || 0}）</h4>
          <div class="bond-list">${renderNotebook(b.praised || [], 'warm', '正向')}</div>
        </div>
        <div class="block">
          <h4>负向印象（${b.harshCount || 0}）</h4>
          <div class="bond-list">${renderNotebook(b.harsh || [], 'harsh', '负向')}</div>
        </div>
        <div class="block">
          <h4>自我记录（${b.diaryCount || 0}）</h4>
          <div class="diary-list">${diaryHtml}</div>
        </div>
        <div class="block">
          <h4>关系与视角（${b.momentCount || 0}）</h4>
          <div class="moment-list">${momentHtml}</div>
        </div>`;
      if (switching || __lastDetailRows !== bondHtml) {
        arch.innerHTML = bondHtml;
        DETAIL_MOUNTED_ID = 'bond';
        __lastDetailRows = bondHtml;
        __lastDetailItems = '';
      }
      return;
    }
    if (switching || !document.getElementById('arch-rows-block')) {
      if (id !== 'mood') stopEmotion();
      const extra = id === 'mood'
        ? `<div class="block" id="mood-radar-block"><h4>八维情绪</h4><svg class="radar" id="radar-mood" viewBox="42 62 340 300" aria-label="情绪雷达"></svg><div class="chart-sub" id="radar-sub"></div></div>
           <div class="block emo-block"><h4>情绪网络</h4><div class="emo-wrap"><canvas id="emo-canvas" width="720" height="560"></canvas></div><div class="emo-legend" id="emo-legend"></div><small class="emo-note">点击情绪节点查看联动关系</small></div>`
        : id === 'memory'
          ? `<div class="block"><h4>记忆星图</h4><p class="star-hint">三维语义关联视图，支持旋转、缩放与节点检索。</p><button class="mini-wide" id="star-from-mem">打开记忆星图</button></div>`
          : '';
      arch.innerHTML = `
        ${extra}
        <div class="block" id="arch-rows-block" style="${rows ? '' : 'display:none'}"><h4>实时状态</h4><div id="arch-rows-body">${rows}</div></div>
        <div class="block" id="arch-items-block" style="${items ? '' : 'display:none'}"><h4>近期记录</h4><ul class="tl" id="arch-items-body">${items}</ul></div>`;
      DETAIL_MOUNTED_ID = id;
      __lastDetailRows = rows;
      __lastDetailItems = items;
      __lastMoodRadarSig = '';
      if (id === 'mood') { mountMoodRadar(SNAP && SNAP.feel); mountEmotion(true); }
      const sb = document.getElementById('star-from-mem');
      if (sb) sb.addEventListener('click', openStar);
    } else {
      // 同模块静默原地刷新：绝不清空 DOM、不中断画布动画、不引发布局跳动
      const rb = document.getElementById('arch-rows-block');
      const rBody = document.getElementById('arch-rows-body');
      if (rb && rBody && rows !== __lastDetailRows) {
        rb.style.display = rows ? '' : 'none';
        rBody.innerHTML = rows;
        __lastDetailRows = rows;
      }
      const ib = document.getElementById('arch-items-block');
      const iBody = document.getElementById('arch-items-body');
      if (ib && iBody && items !== __lastDetailItems) {
        ib.style.display = items ? '' : 'none';
        iBody.innerHTML = items;
        __lastDetailItems = items;
      }
      if (id === 'mood') {
        mountMoodRadar(SNAP && SNAP.feel);
        mountEmotion(false);
      }
    }
  } catch (e) {
    if (switching) {
      DETAIL_MOUNTED_ID = '';
      $('#arch').innerHTML = `<div class="block"><div class="kv"><span class="k">读不到</span><span class="v">${esc(e.message)}</span></div></div>`;
    }
  }
}

/* ── 情绪连线图：十个小情绪互相点着 ─────────────── */
let EMO = { data: null, raf: 0, t0: performance.now(), flash: {}, lastFetchAt: 0 };
function stopEmotion() {
  if (EMO.raf) cancelAnimationFrame(EMO.raf);
  EMO.raf = 0;
  EMO.data = null;
}
function mountEmotion(initial = false) {
  const cv = document.getElementById('emo-canvas');
  if (!cv) return;
  const now = performance.now();
  // 同模块刷新节流：至少隔 4 秒才重拉 /api/emotion，且只原地更新数值与已有节点
  if (!initial && EMO.data && now - EMO.lastFetchAt < 4000) return;
  EMO.lastFetchAt = now;
  fetch('/api/emotion').then((r) => r.json()).then((d) => {
    if (current !== 'mood' || !document.getElementById('emo-canvas')) return;
    const hadData = Boolean(EMO.data);
    EMO.data = d;
    if (initial || !hadData) {
      EMO.t0 = performance.now();
      EMO.flash = {};
      const evs = (d.net && d.net.events) || [];
      evs.slice(0, 4).forEach((e, i) => { EMO.flash[e.n] = performance.now() + 1400 + i * 320; });
    }
    if (!EMO.raf) drawEmotionLoop();
    const lg = document.getElementById('emo-legend');
    const nodes = (d.net && d.net.nodes) || [];
    if (lg) {
      const existing = [...lg.querySelectorAll('.emo-chip')];
      const sameOrder = existing.length === nodes.length && existing.every((el, i) => el.dataset.k === String(nodes[i].id));
      if (sameOrder) {
        // 原地只更新数字，零 DOM 销毁重建
        existing.forEach((el, i) => {
          const b = el.querySelector('b');
          const next = nodes[i].v.toFixed(2);
          if (b && b.textContent !== next) b.textContent = next;
        });
      } else {
        lg.innerHTML = nodes.map((n) => `<span class="emo-chip" data-k="${n.id}">${esc(n.cn)} <b>${n.v.toFixed(2)}</b></span>`).join('');
        lg.querySelectorAll('.emo-chip').forEach((chip) => chip.addEventListener('click', () => {
          EMO.flash[chip.dataset.k] = performance.now() + 1800;
        }));
      }
    }
  }).catch(() => {});
}
function drawEmotionLoop() {
  const cv = document.getElementById('emo-canvas');
  if (!cv || !EMO.data) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const net = EMO.data.net;
  const nodes = (net && net.nodes) || [];
  const edges = (net && net.edges) || [];
  const pos = {};
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.33;
  nodes.forEach((n, i) => {
    const a = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
    pos[n.id] = { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R, a };
  });
  const now = performance.now();
  const pulse = 0.5 + 0.5 * Math.sin(now / 900);
  ctx.clearRect(0, 0, W, H);
  // 底色：慢变的海面
  const dims = EMO.data.dims || {};
  const sea = (dims.security || 0.5) * 24;
  const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, R * 1.35);
  g.addColorStop(0, 'rgba(120,200,255,0.10)');
  g.addColorStop(0.6, 'rgba(90,140,255,0.05)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // 边：正=青，负=橙红；宽度按强度
  for (const e of edges) {
    const a = pos[e.a], b = pos[e.b];
    if (!a || !b) continue;
    const posi = e.w >= 0;
    ctx.strokeStyle = posi ? 'rgba(120,230,200,' + (0.10 + Math.abs(e.w) * 0.28) + ')' : 'rgba(255,140,120,' + (0.10 + Math.abs(e.w) * 0.24) + ')';
    ctx.lineWidth = 0.8 + Math.abs(e.w) * 2.2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cx + (a.x + b.x - cx * 2) * 0.12, cy + (a.y + b.y - cy * 2) * 0.12, b.x, b.y);
    ctx.stroke();
  }
  // 点：大小=强度，亮=刚被点着
  for (const n of nodes) {
    const p = pos[n.id];
    const v = n.v;
    const flash = EMO.flash[n.id] && EMO.flash[n.id] > now;
    const r = 10 + v * 26 * (flash ? 1.15 : 1);
    const halo = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, r * 2.2);
    const hot = flash || v > 0.62;
    halo.addColorStop(0, hot ? 'rgba(255,190,120,0.55)' : 'rgba(130,200,255,0.35)');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hot ? 'rgba(255,205,150,0.95)' : 'rgba(175,215,255,0.9)';
    ctx.beginPath(); ctx.arc(p.x, p.y, r * (0.55 + 0.08 * pulse), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(226,240,255,0.92)';
    ctx.font = '600 20px system-ui, "Microsoft YaHei"';
    ctx.textAlign = 'center';
    ctx.fillText(n.cn, p.x, p.y + r * 2.2 + 22);
  }
  EMO.raf = requestAnimationFrame(drawEmotionLoop);
}


/* ── 选中与档案 ───────────────────────────────────── */

/* ── 连接 ─────────────────────────────────────────── */
function clock() {
  const d = new Date();
  $('#clock').textContent = d.toLocaleTimeString('zh-CN', { hour12: false });
}
setInterval(clock, 1000); clock();

function connect() {
  try {
    const es = new EventSource('/api/stream');
    es.onmessage = (ev) => { try { apply(JSON.parse(ev.data)); } catch {} };
    es.onerror = () => { es.close(); setTimeout(poll, 2500); };
  } catch { poll(); }
}
async function poll() {
  try {
    const r = await fetch('/api/snapshot');
    apply(await r.json());
  } catch {}
  setTimeout(poll, 4000);
}

$$('.hot').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); select(el.dataset.id); }));
connect();
loadDetail();

/* ── 视角切换 ─────────────────────────────────────── */
let VIEW = 'body';
function switchView(v) {
  if (!v) return;
  VIEW = v;
  document.body.dataset.activeView = v;
  $$('.tabs button[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $('#view-body').classList.toggle('on', v === 'body');
  $('#view-phone').classList.toggle('on', v === 'phone');
  if (v === 'phone') { loadPhone(); loadDouyin(); }
}
$$('.tabs button[data-view]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
$$('.ph-subtab').forEach((b) => b.addEventListener('click', () => {
  const pt = b.dataset.ptab;
  $$('.ph-subtab').forEach((x) => x.classList.toggle('on', x === b));
  const m = document.getElementById('ph-pane-msgs');
  const w = document.getElementById('ph-pane-works');
  if (m) m.classList.toggle('on', pt === 'msgs');
  if (w) w.classList.toggle('on', pt === 'works');
}));
if (/phone/.test(location.hash)) switchView('phone');

/* ── 抖音与卡片灯箱 ────────────────────────────────── */
const DY = { confirmed: '已发出', failed: '卡住了', not_published: '未发成' };
let LB_CARDS = [];
let LB_IDX = 0;

function openLightbox(idx) {
  const box = document.getElementById('ph-lightbox');
  const img = document.getElementById('lb-img');
  const cap = document.getElementById('lb-caption');
  if (!box || !img || !LB_CARDS.length) return;
  LB_IDX = ((idx % LB_CARDS.length) + LB_CARDS.length) % LB_CARDS.length;
  const item = LB_CARDS[LB_IDX];
  img.src = item.url;
  if (cap) cap.textContent = `${LB_IDX + 1} / ${LB_CARDS.length} · ${item.name}`;
  box.classList.add('on');
}

function closeLightbox() {
  const box = document.getElementById('ph-lightbox');
  if (box) box.classList.remove('on');
}

async function loadDouyin() {
  try {
    const d = await (await fetch('/api/douyin')).json();
    const st = d.stats || {};
    const total = (st.confirmed || 0) + (st.failed || 0) + (st.not_published || 0);
    $('#dy-stats').innerHTML = [
      '<div class="dy-stat ok"><b>' + (st.confirmed || 0) + '</b><span>已发出</span></div>',
      '<div class="dy-stat bad"><b>' + (st.failed || 0) + '</b><span>卡住了</span></div>',
      '<div class="dy-stat warn"><b>' + (st.not_published || 0) + '</b><span>未发成</span></div>',
      '<div class="dy-stat"><b>' + (d.cards || []).length + '</b><span>图文卡片</span></div>',
    ].join('');
    $('#dy-note').textContent = '发布记录概览 · 综合成功率 ' +
      (total ? Math.round((st.confirmed || 0) / total * 100) : 0) + '%';

    const jobsEl = $('#dy-jobs');
    if (jobsEl) {
      jobsEl.innerHTML = (d.jobs || []).slice(0, 12).map((j) => {
        const cls = j.status === 'confirmed' ? 'ok' : j.status === 'failed' ? 'bad' : '';
        const when = j.at ? new Date(j.at).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        const err = j.error ? '<div class="err">' + esc(String(j.error).slice(0, 60)) + '</div>' : '';
        return '<div class="dy-item lite">' +
          '<div class="body"><div class="top"><span class="badge ' + cls + '">' + (DY[j.status] || j.status) + '</span>' +
          '<span class="wm">' + when + ' · #' + j.id + ' · ' + esc(j.kind) + '</span></div>' +
          '<div class="txt">' + esc(String(j.text || '（无正文）').slice(0, 110)) + '</div>' + err + '</div></div>';
      }).join('');
    }

    const cardsEl = $('#dy-cards');
    if (cardsEl) {
      LB_CARDS = (d.cards || []).slice(0, 24).map((c) => ({ name: c.name, url: '/douyin-card/' + encodeURIComponent(c.name) }));
      cardsEl.innerHTML = LB_CARDS.map((c, idx) =>
        `<div class="dy-card-thumb" data-lb="${idx}" style="background-image:url('${c.url}')" title="点击放大查看：${esc(c.name)}"></div>`
      ).join('');
      cardsEl.querySelectorAll('[data-lb]').forEach((el) => {
        el.addEventListener('click', () => openLightbox(Number(el.dataset.lb)));
      });
    }
  } catch (e) {
    $('#dy-note').textContent = '暂时无法读取发布记录：' + e.message;
  }
}
setInterval(() => { if (VIEW === 'phone') { loadPhone(); loadDouyin(); } }, 15000);

/* 把小鱼看抖音的浏览器窗口从屏幕外搬回桌面前台（CDP 跨会话，2026-12-11） */
(function bindDyFrontBtn() {
  const btn = document.getElementById('dy-front-btn');
  if (!btn) return;
  async function ask(url, opt) {
    const r = await fetch(url, opt);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  btn.addEventListener('click', async () => {
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '正在搬…';
    let d = { ok: false, why: '接口不通' };
    try {
      d = await ask('/api/browser/front', { method: 'POST' });
    } catch {
      // 老面板进程没有这个路由：退回独立小服务 7902
      try { d = await ask('http://127.0.0.1:7902/front', { method: 'POST' }); }
      catch (e) { d = { ok: false, why: '前台小服务没起来' }; }
    }
    btn.textContent = d.ok ? '已搬到前台' : ('没搬成：' + (d.why || '未知原因'));
    if (d.ok && d.title) btn.title = '当前窗口：' + d.title;
    setTimeout(() => { btn.disabled = false; btn.textContent = old; }, 2800);
  });
})();

/* ── 全面重构的手机通讯交互（搜索 + 只看未读 + 联系人筛选 + 一键复制） ── */
let PHONE = null;
let pickApp = 'all';
let pickFriend = '';
let phSearch = '';
let phUnreadOnly = false;
const KIND_NAME = { reply: '回复', dm: '私信', at: '提到我', comment: '评论', like: '点赞', follow: '关注', works: '作品', other: '消息' };

async function loadPhone() {
  try {
    PHONE = await (await fetch('/api/phone')).json();
    renderApps();
    renderFriends();
    renderMsgs();
    const sum = document.getElementById('ph-summary-line');
    if (sum && PHONE && Array.isArray(PHONE.messages)) {
      const un = PHONE.messages.filter((m) => !m.seen).length;
      sum.textContent = un > 0 ? `共有 ${un} 条未读消息等待查看` : '所有平台消息均已阅览';
    }
    $('#ph-time').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    $('#ph-msgs').innerHTML = '<div class="ph-empty">暂时读取不到消息：' + esc(e.message) + '</div>';
  }
}

function renderApps() {
  if (!PHONE) return;
  const total = PHONE.messages.filter((m) => !m.seen).length;
  const chip = document.getElementById('ph-unread-chip');
  if (chip) chip.textContent = total > 0 ? `(${total})` : '';
  const all = `
    <div class="ph-app ${pickApp === 'all' ? 'on' : ''}" data-app="all">
      <div class="ico" style="--c:#7be6ff">全</div>
      <div class="ph-app-meta"><span>全部消息</span><em>共 ${PHONE.messages.length} 条</em></div>
      <b class="bdg">${total || ''}</b>
    </div>`;
  $('#ph-apps').innerHTML = all + PHONE.apps.map((a) => `
    <div class="ph-app ${pickApp === a.id ? 'on' : ''}" data-app="${a.id}">
      <div class="ico" style="--c:${a.color}">${esc(a.glyph)}</div>
      <div class="ph-app-meta"><span>${esc(a.name)}</span><em>${esc(a.line || '在线')}</em></div>
      <b class="bdg">${a.unread || ''}</b>
    </div>`).join('');
  $$('.ph-app').forEach((el) => el.addEventListener('click', () => { pickApp = el.dataset.app; renderApps(); renderMsgs(); }));
}

function renderFriends() {
  if (!PHONE) return;
  const clr = document.getElementById('ph-clear-who');
  if (clr) clr.style.display = pickFriend ? 'inline-block' : 'none';
  $('#ph-friends').innerHTML = PHONE.friends.length
    ? PHONE.friends.map((f) => {
        const av = esc((f.name || '?').slice(0, 1));
        const active = pickFriend === f.name ? 'on' : '';
        return `
        <div class="ph-friend ${active}" data-fname="${esc(f.name)}" title="点击只看与 ${esc(f.name)} 的消息">
          <span class="ph-fav">${av}</span>
          <div class="ph-finfo"><b>${esc(f.name)}</b><span>${esc(f.platform)}${f.note ? ' · ' + esc(f.note) : ''}</span></div>
        </div>`;
      }).join('')
    : '<div class="ph-empty">暂无已记录联系人</div>';
  $$('.ph-friend').forEach((el) => el.addEventListener('click', () => {
    const nm = el.dataset.fname || '';
    pickFriend = pickFriend === nm ? '' : nm;
    renderFriends();
    renderMsgs();
  }));
}

const MSG_DETAIL = {};
let openMsg = '';
const MSG_STATUS = { replied: '已读并已回复', drafted: '已起草未发出', unread: '未读', looked: '已看未回复', read: '已阅', self: '小鱼发出' };
const PLAT_NAME = { qq: 'QQ', douyin: '抖音', bili: 'B站', tieba: '贴吧' };
function agoText(min) {
  if (min == null) return '';
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const h = Math.floor(min / 60);
  if (h < 24) return h + ' 小时前';
  return Math.floor(h / 24) + ' 天前';
}
function msgDetailHtml(id, rawText) {
  const d = MSG_DETAIL[id];
  if (!d) return '<div class="msg-detail"><span class="md-loading">正在调取对话前后文…</span></div>';
  if (d.err) return '<div class="msg-detail"><span class="md-loading">读取失败：' + esc(d.err) + '</span></div>';
  const st = MSG_STATUS[d.status] || d.status;
  const when = d.status === 'replied' ? agoText(d.repliedAgoMin) : '';
  const replied = (d.status !== 'self' && d.replies && d.replies.length)
    ? d.replies.map((r) => '<div class="md-reply"><b>她的回复</b><span>' + esc(r.text) + '</span><em>' + agoText(r.agoMin) + '</em></div>').join('')
    : '';
  const draft = d.draft && d.draft.texts && d.draft.texts.length
    ? '<div class="md-reply draft"><b>未发草稿</b><span>' + esc(d.draft.texts.join(' / ')) + '</span><em>草稿</em></div>' : '';
  return '<div class="msg-detail">'
    + '<div class="md-row"><b>来源</b><span>' + esc((PLAT_NAME[d.platform] || d.platform) + ' · ' + (d.who || d.from || '—') + ' · ' + (KIND_NAME[d.kind] || d.kind || '消息')) + '</span>'
    + '<button type="button" class="md-copy-btn" data-copy="' + esc(rawText || '') + '">复制原文</button></div>'
    + '<div class="md-row"><b>状态</b><span class="md-st ' + esc(d.status) + '">' + esc(st) + (when ? ' · ' + when : '') + '</span></div>'
    + replied + draft
    + '</div>';
}
function toggleMsg(id) {
  if (!id) return;
  if (openMsg === id) { openMsg = ''; renderMsgs(); return; }
  openMsg = id;
  renderMsgs();
  if (!MSG_DETAIL[id]) {
    fetch('/api/message?id=' + encodeURIComponent(id))
      .then((r) => r.json())
      .then((d) => { MSG_DETAIL[id] = d; if (openMsg === id) renderMsgs(); })
      .catch((e) => { MSG_DETAIL[id] = { err: e.message }; if (openMsg === id) renderMsgs(); });
  }
}
function renderMsgs() {
  if (!PHONE) return;
  const q = phSearch.trim().toLowerCase();
  const filtered = PHONE.messages.filter((m) => {
    if (pickApp !== 'all' && m.platform !== pickApp) return false;
    if (pickFriend && !String(m.from || '').includes(pickFriend)) return false;
    if (phUnreadOnly && m.seen) return false;
    if (q && !String(m.from || '').toLowerCase().includes(q) && !String(m.text || '').toLowerCase().includes(q)) return false;
    return true;
  });
  const list = filtered.slice(0, 80);
  const app = PHONE.apps.find((a) => a.id === pickApp);
  const titleParts = [pickApp === 'all' ? '全部消息' : (app ? app.name : pickApp)];
  if (pickFriend) titleParts.push('好友：' + pickFriend);
  if (phUnreadOnly) titleParts.push('仅未读');
  $('#ph-msg-title').textContent = titleParts.join(' · ');
  const appStatsHtml = (PHONE.apps || []).map((a) =>
    `<span class="ph-plat-pill">${esc(a.name)}${a.unread ? `<em>${a.unread}</em>` : ''}</span>`
  ).join('');
  $('#ph-msg-sub').innerHTML = esc((app && app.account ? app.account + ' · ' : '') + '点击任意消息展开上下文与回复') +
    (appStatsHtml ? `<div class="ph-plat-bar">${appStatsHtml}</div>` : '');
  const cp = document.getElementById('ph-count-pill');
  if (cp) cp.textContent = filtered.length + ' 条';

  let lastDateLbl = '';
  const todayStr = new Date().toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  const yestStr = new Date(Date.now() - 86400000).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });

  $('#ph-msgs').innerHTML = list.length ? list.map((m) => {
    const mid = String(m.id);
    const av = esc(String(m.from || '?').slice(0, 1));
    const plat = String(m.platform || '');
    const isSelf = m.self || String(m.from || '').includes('大肥鱼');
    const stCls = isSelf ? '' : (!m.seen ? 'unread' : '');
    const stTxt = isSelf ? '发出' : (!m.seen ? (m.read ? '已看' : '未读') : '已阅');
    const dObj = m.at ? new Date(m.at) : null;
    const dRaw = dObj ? dObj.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) : '';
    const dLbl = !dRaw ? '' : (dRaw === todayStr ? '今天' : (dRaw === yestStr ? '昨天' : dRaw));
    const sepHtml = (dLbl && dLbl !== lastDateLbl) ? `<div class="ph-date-sep">${esc(dLbl)}</div>` : '';
    if (dLbl) lastDateLbl = dLbl;
    const tm = dObj ? dObj.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }) : '';
    return sepHtml + `
    <div class="ph-msg ${isSelf ? 'self' : (m.seen ? '' : (m.read ? 'looked' : 'unread'))} ${openMsg === mid ? 'open' : ''}" data-mid="${esc(mid)}">
      <div class="ph-msg-top">
        <div class="ph-msg-sender">
          <span class="ph-msg-av">${av}</span>
          <b>${esc(m.from || '匿名用户')}</b>
          <span class="ph-plat-tag ${esc(plat)}">${esc(PLAT_NAME[plat] || plat)} · ${esc(KIND_NAME[m.kind] || m.kind)}</span>
          <span class="ph-state-tag ${stCls}">${stTxt}</span>
        </div>
        <span class="ph-msg-time">${tm}</span>
      </div>
      <p class="ph-msg-text">${esc(m.text)}</p>
      ${openMsg === mid ? msgDetailHtml(mid, m.text) : ''}
    </div>`;
  }).join('') : '<div class="ph-empty">当前筛选条件下暂无消息</div>';

  $$('.ph-msg').forEach((el) => el.addEventListener('click', (e) => {
    const cpBtn = e.target && e.target.closest ? e.target.closest('.md-copy-btn') : null;
    if (cpBtn) {
      e.stopPropagation();
      try {
        navigator.clipboard.writeText(cpBtn.dataset.copy || '');
        cpBtn.textContent = '已复制 ✓';
        setTimeout(() => { cpBtn.textContent = '复制原文'; }, 1400);
      } catch {}
      return;
    }
    toggleMsg(el.dataset.mid);
  }));
}

/* ── 记忆星图 ─────────────────────────────────────── */
const STAR_STATE = { mode: 'soul', data: null, big: null, grid: null, cell: 16, view: { x: 0, y: 0, w: 1000 }, drag: null, loading: false, hover: -1 };

function starCtx() {
  const cv = document.getElementById('star-canvas');
  if (!cv) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = cv.getBoundingClientRect();
  const W = Math.max(400, Math.round(rect.width * dpr));
  const H = Math.max(300, Math.round(rect.height * dpr));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#05070d';
  ctx.fillRect(0, 0, W, H);
  return { ctx, W, H };
}

function openStar() {
  if (window.StarNebula3D) {
    window.StarNebula3D.show();
  } else {
    const box = document.getElementById('star-overlay');
    if (!box) return;
    box.classList.add('on');
    if (window.StarView) window.StarView.open();
  }
}

async function loadStar(mode) {
  STAR_STATE.loading = true;
  STAR_STATE.mode = mode;
  const stats = document.getElementById('star-stats');
  if (stats) stats.textContent = mode === 'nebula' ? '加载星图中…' : '加载记忆中…';
  try {
    const r = await fetch(mode === 'nebula' ? '/api/nebula' : '/api/star');
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    STAR_STATE.data = d;
    STAR_STATE.view = { x: 0, y: 0, w: 1000 };
    prepareStar(d);
    const st = d.stats || {};
    if (stats) {
      stats.textContent = mode === 'nebula'
        ? (st.nodes || d.nodes.length).toLocaleString() + ' 个点 · ' + (d.edges.length).toLocaleString() + ' 根线 · 平均每点 ' + (Number(st.avg||0)).toFixed(1) + ' 条'
        : (d.nodes.length) + ' 个点（她自己的记忆）· ' + d.edges.length + ' 根线';
    }
    paintStar();
  } catch (e) {
    if (stats) stats.textContent = '读不到：' + e.message;
  } finally {
    STAR_STATE.loading = false;
  }
}

function prepareStar(d) {
  const S = 2048;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#05070d';
  ctx.fillRect(0, 0, S, S);
  const k = S / 1000;
  ctx.lineWidth = 0.5;
  // 线按类型给一点色差，弱化到只剩一层雾
  for (const e of d.edges) {
    const a = d.nodes[e.s], b = d.nodes[e.t];
    if (!a || !b) continue;
    ctx.strokeStyle = e.k === 'entity' ? 'rgba(120,230,200,0.16)' : e.k === 'keyword' ? 'rgba(120,160,255,0.10)' : 'rgba(180,170,255,0.14)';
    ctx.beginPath();
    ctx.moveTo(a.x * k, a.y * k);
    ctx.lineTo(b.x * k, b.y * k);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.85;
  for (const n of d.nodes) {
    ctx.fillStyle = n.c;
    ctx.beginPath();
    ctx.arc(n.x * k, n.y * k, Math.max(1.1, n.r * 0.75), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  STAR_STATE.big = cv;
  // 拾取用的格子
  const grid = new Map();
  const cell = STAR_STATE.cell;
  d.nodes.forEach((n, i) => {
    const key = Math.floor(n.x / cell) + ',' + Math.floor(n.y / cell);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
  STAR_STATE.grid = grid;
}

function paintStar() {
  const d = STAR_STATE.data;
  const c = starCtx();
  if (!d || !c) return;
  const { ctx, W, H } = c;
  const v = STAR_STATE.view;
  const s = W / v.w;
  const ox = -v.x * s;
  const oy = -v.y * s;
  const zoomed = s > 1.05;

  if (!zoomed) {
    // 远看：直接铺预渲染的星云底图
    if (STAR_STATE.big) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(STAR_STATE.big, ox, oy, 1000 * s, 1000 * s);
    }
  } else {
    // 近看：底图只当一层很淡的雾，点和线按屏幕像素重画，才不吃放大糊
    if (STAR_STATE.big) {
      ctx.globalAlpha = 0.18;
      ctx.drawImage(STAR_STATE.big, ox, oy, 1000 * s, 1000 * s);
      ctx.globalAlpha = 1;
    }
    const pad = 12;
    const inView = (n) => {
      const px = n.x * s + ox, py = n.y * s + oy;
      return px > -pad && py > -pad && px < W + pad && py < H + pad;
    };
    // 只画视野里的线
    ctx.lineWidth = 1;
    for (const e of d.edges) {
      const a = d.nodes[e.s], b = d.nodes[e.t];
      if (!a || !b) continue;
      if (!inView(a) || !inView(b)) continue;
      ctx.strokeStyle = e.k === 'entity' ? 'rgba(120,230,200,0.20)' : e.k === 'keyword' ? 'rgba(110,150,240,0.10)' : 'rgba(180,170,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(a.x * s + ox, a.y * s + oy);
      ctx.lineTo(b.x * s + ox, b.y * s + oy);
      ctx.stroke();
    }
    for (const n of d.nodes) {
      const px = n.x * s + ox, py = n.y * s + oy;
      if (px < -pad || py < -pad || px > W + pad || py > H + pad) continue;
      ctx.fillStyle = n.c;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1.6, Math.min(3.6, n.r * 0.9)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 悬停：点一下画个圈，信息栏才说话（不再满屏铺标签）
  const hv = STAR_STATE.hover >= 0 ? d.nodes[STAR_STATE.hover] : null;
  if (hv) {
    const px = hv.x * s + ox, py = hv.y * s + oy;
    ctx.strokeStyle = 'rgba(180,220,255,0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.stroke();
    const box = document.getElementById('star-info');
    if (box) {
      const when = hv.t ? new Date(hv.t).toLocaleString('zh-CN', { hour12: false }) : '';
      box.innerHTML = '<b>' + esc(String(hv.k || '')) + '</b> · 分量 ' + esc(String(hv.imp)) + ' · 连着 ' + esc(String(hv.dg || 0)) + ' 条' + (when ? ' · ' + esc(when) : '') + '<br><span>' + esc(String(hv.s || '')) + '</span>';
    }
  }
}

function pickStar(clientX, clientY) {
  const cv = document.getElementById('star-canvas');
  const d = STAR_STATE.data;
  if (!cv || !d) return -1;
  const rect = cv.getBoundingClientRect();
  const v = STAR_STATE.view;
  const s = rect.width / v.w;
  const wx = v.x + (clientX - rect.left) / s;
  const wy = v.y + (clientY - rect.top) / s;
  const cell = STAR_STATE.cell;
  let best = -1, bestD = 1e9;
  for (let gx = -1; gx <= 1; gx += 1) {
    for (let gy = -1; gy <= 1; gy += 1) {
      const list = STAR_STATE.grid.get((Math.floor(wx / cell) + gx) + ',' + (Math.floor(wy / cell) + gy));
      if (!list) continue;
      for (const i of list) {
        const n = d.nodes[i];
        const dx = n.x - wx, dy = n.y - wy;
        const dd = dx * dx + dy * dy;
        if (dd < bestD) { bestD = dd; best = i; }
      }
    }
  }
  return bestD <= 36 ? best : -1;
}

function bindStar() {
  const overlay = document.getElementById('star-overlay');
  if (!overlay) return;
  const openBtn = document.getElementById('star-open');
  if (openBtn) openBtn.addEventListener('click', openStar);
  document.getElementById('star-close').addEventListener('click', () => overlay.classList.remove('on'));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('on'); });
  // 记忆详情里那个「打开她的记忆星图」是动态插进来的，用委托接
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('#star-from-mem') : null;
    if (b) openStar();
  });
}

document.addEventListener('DOMContentLoaded', bindStar);
document.addEventListener('DOMContentLoaded', bindDialog);
document.addEventListener('DOMContentLoaded', () => {
  const pillPet = document.getElementById('pill-pet');
  if (pillPet) pillPet.addEventListener('click', () => { switchView('body'); select('pet'); if (window.openArchDrawer) window.openArchDrawer(true); });
  pollPetStatus();
  setInterval(pollPetStatus, 12000);
  initStageTools();
  initOrbitalHUD();
});

/* ── 舞台快捷互动 + 氛围星尘背景 ─────────────────────── */
function initStageTools() {
  const actions = document.getElementById('stage-actions');
  const INTERACTS = {
    pat: {
      cue: '眯眼笑 脸红 晃头',
      lines: ['嗯……再摸一会儿也行。', '喂，别把头发揉乱啦。', '尾巴差点藏不住了……'],
    },
    poke: {
      cue: '吓一跳 鼓腮 斜眼',
      lines: ['干嘛突然戳我呀！', '喂！痒！', '你手闲不住是不是？'],
    },
    coax: {
      cue: '爱心眼 脸红 微笑 抚胸',
      lines: ['这还差不多……', '哼，这次先算你过关。', '听见了听见了，尾巴停不下来了。'],
    },
  };
  const syncPet = (payload) => {
    fetch('/api/pet/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  };
  if (actions) {
    actions.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-interact]') : null;
      if (!btn) return;
      const act = btn.dataset.interact;
      const l2d = window.HerLive2D;
      btn.classList.add('pulse');
      setTimeout(() => btn.classList.remove('pulse'), 320);
      if (!l2d) return;
      if (act === 'reset') {
        if (l2d.face && l2d.face.reset) l2d.face.reset();
        l2d.act('stand');
        l2d.act('front');
        l2d.act('handDown');
        l2d.bubble('', 0);
        syncPet({ cue: '恢复' });
        return;
      }
      if (act === 'dance') {
        l2d.skit('跳舞');
        syncPet({ skit: '跳舞' });
        return;
      }
      const cfg = INTERACTS[act];
      if (!cfg) return;
      const line = cfg.lines[Math.floor(Math.random() * cfg.lines.length)];
      l2d.cue(cfg.cue);
      l2d.bubble(line, 4200);
      syncPet({ say: line, cue: cfg.cue, toPanel: false, toPet: true });
    });
  }

  // 舞台氛围光效与轻星尘粒子
  const stage = document.querySelector('.stage');
  const pill = document.getElementById('amb-pill');
  const cv = document.getElementById('stage-ambience');
  const MODES = [
    { id: 'ocean', name: '深海', color: [110, 210, 255] },
    { id: 'aurora', name: '极光', color: [152, 165, 255] },
    { id: 'warm', name: '暖灯', color: [255, 208, 138] },
    { id: 'clean', name: '极简', color: null },
  ];
  let modeIdx = 0;
  try {
    const saved = localStorage.getItem('fish.panel.ambience');
    const found = MODES.findIndex((m) => m.id === saved);
    if (found >= 0) modeIdx = found;
  } catch {}
  const applyMode = () => {
    const m = MODES[modeIdx];
    if (stage) stage.dataset.amb = m.id;
    if (pill) pill.textContent = '氛围 · ' + m.name;
    try { localStorage.setItem('fish.panel.ambience', m.id); } catch {}
  };
  applyMode();
  if (pill) {
    pill.addEventListener('click', () => {
      modeIdx = (modeIdx + 1) % MODES.length;
      applyMode();
    });
  }
  if (!cv || !stage) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const dots = Array.from({ length: 26 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.9 + Math.random() * 1.9,
    vy: 0.004 + Math.random() * 0.008,
    vx: (Math.random() - 0.5) * 0.003,
    p: Math.random() * Math.PI * 2,
  }));
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, stage.clientWidth);
    const h = Math.max(1, stage.clientHeight);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  };
  resize();
  window.addEventListener('resize', resize);
  let lastT = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    const m = MODES[modeIdx];
    const w = stage.clientWidth || 1, h = stage.clientHeight || 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.restore();
    if (m.color && !document.hidden) {
      const [cr, cg, cb] = m.color;
      for (const d of dots) {
        d.y -= d.vy * dt;
        d.x += d.vx * dt;
        d.p += dt * 1.2;
        if (d.y < -0.04) { d.y = 1.04; d.x = Math.random(); }
        if (d.x < -0.04) d.x = 1.04;
        if (d.x > 1.04) d.x = -0.04;
        const alpha = 0.12 + 0.24 * (0.5 + 0.5 * Math.sin(d.p));
        ctx.beginPath();
        ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
        ctx.fill();
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* ── 星际舱室悬浮 HUD 交互系统（抽屉、HOLO SCAN 实时脑波、鼠标微视差、快捷键） ── */
function initOrbitalHUD() {
  const archDrawer = document.getElementById('hud-arch-drawer');
  const archToggle = document.getElementById('hud-drawer-toggle');
  const archClose = document.getElementById('hud-arch-close');
  const feedDrawer = document.getElementById('hud-feed-drawer');
  const feedBtn = document.getElementById('dock-doing-btn');
  const feedClose = document.getElementById('hud-feed-close');
  const starTopBtn = document.getElementById('hud-btn-star');
  const holoScan = document.getElementById('hud-holo-scan');
  const unreadRow = document.getElementById('hud-readout-unread');
  const dockComms = document.getElementById('dock-comms');
  const viewModeBtn = document.getElementById('view-mode-btn');
  const fsBtn = document.getElementById('hud-fs-btn');

  const toggleFullScreen = () => {
    // 优先处理浏览器原生全屏
    if (document.fullscreenElement) {
      // 已经在全屏，退出
      document.exitFullscreen?.().catch(() => {});
      return;
    }

    // 尝试进入原生全屏
    if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {
        // 原生全屏失败，尝试调用本地助手
        const isWindowFs = window.innerHeight >= screen.height - 2 && window.innerWidth >= screen.width - 2;
        if (isWindowFs) {
          fetch('http://127.0.0.1:7899/api/toggle-fullscreen', { method: 'POST' }).catch(() => {});
        }
      });
    } else {
      // 不支持原生全屏，尝试本地助手
      fetch('http://127.0.0.1:7899/api/toggle-fullscreen', { method: 'POST' }).catch(() => {});
    }
  };

  if (fsBtn) {
    const syncFs = () => {
      const sp = fsBtn.querySelector('span');
      const isFs = Boolean(document.fullscreenElement) || (window.innerHeight >= screen.height - 2 && window.innerWidth >= screen.width - 2);
      if (sp) sp.textContent = isFs ? '退出全屏' : '全屏';
    };
    fsBtn.addEventListener('click', toggleFullScreen);
    document.addEventListener('fullscreenchange', syncFs);
    window.addEventListener('resize', syncFs, { passive: true });
    syncFs();
  }

  if (viewModeBtn) {
    viewModeBtn.addEventListener('click', () => {
      if (window.HerLive2D && typeof window.HerLive2D.toggleViewMode === 'function') {
        window.HerLive2D.toggleViewMode();
      }
    });
  }

  const openArchDrawer = (open) => {
    if (!archDrawer) return;
    const isOpen = typeof open === 'boolean' ? open : !archDrawer.classList.contains('open');
    archDrawer.classList.toggle('open', isOpen);
    if (archToggle) archToggle.textContent = isOpen ? '收起 ✕' : '详单 ▸';
    if (isOpen) loadDetail(false);
  };
  window.openArchDrawer = openArchDrawer;

  if (archToggle) archToggle.addEventListener('click', () => openArchDrawer());
  if (archClose) archClose.addEventListener('click', () => openArchDrawer(false));

  // 2026-12-10 点击空余位置自动返回（收起右侧模块详单抽屉 / 底部动态流抽屉 / 聊天记录抽屉）
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (archDrawer && archDrawer.classList.contains('open')) {
      const inDrawer = t.closest('#hud-arch-drawer');
      const inTrigger = t.closest('#organs') || t.closest('#hud-drawer-toggle') || t.closest('#pill-pet') || t.closest('.hot');
      if (!inDrawer && !inTrigger) openArchDrawer(false);
    }
    if (feedDrawer && feedDrawer.classList.contains('open')) {
      if (!t.closest('#hud-feed-drawer') && !t.closest('#dock-doing-btn')) openFeedDrawer(false);
    }
    if (CHAT.open) {
      if (!t.closest('#chat-drawer') && !t.closest('#her-dialog')) setChatOpen(false);
    }
    const modelBar = document.getElementById('model-bar');
    if (modelBar && !modelBar.classList.contains('folded') && !t.closest('#model-bar')) {
      modelBar.classList.add('folded');
      const foldBtn = modelBar.querySelector('.hc-fold');
      if (foldBtn) foldBtn.textContent = '▾';
    }
  });

  const openFeedDrawer = (open) => {
    if (!feedDrawer) return;
    const isOpen = typeof open === 'boolean' ? open : !feedDrawer.classList.contains('open');
    feedDrawer.classList.toggle('open', isOpen);
    const hint = document.getElementById('dock-feed-hint');
    if (hint) hint.textContent = isOpen ? '收起动态 ▾' : '点开动态 ▴';
  };
  if (feedBtn) feedBtn.addEventListener('click', () => openFeedDrawer());
  if (feedClose) feedClose.addEventListener('click', () => openFeedDrawer(false));

  if (starTopBtn) starTopBtn.addEventListener('click', () => openStar());
  if (holoScan) holoScan.addEventListener('click', () => openStar());
  if (unreadRow) unreadRow.addEventListener('click', () => switchView('phone'));
  if (dockComms) dockComms.addEventListener('click', () => switchView('phone'));

  // V3 统一按键中枢（ESC / Shift 清屏 / Tab 轮盘）已迁移至 v3-stage.js，此处仅保留灯箱左右翻页
  document.addEventListener('keydown', (e) => {
    if (document.getElementById('ph-lightbox')?.classList.contains('on')) {
      if (e.key === 'ArrowLeft') openLightbox(LB_IDX - 1);
      if (e.key === 'ArrowRight') openLightbox(LB_IDX + 1);
    }
  });

  // 手机搜索、只看未读、清除好友筛选、立即刷新与灯箱按钮绑定
  const phSearchIn = document.getElementById('ph-search-in');
  const phSearchClr = document.getElementById('ph-search-clear');
  if (phSearchIn) {
    phSearchIn.addEventListener('input', () => {
      phSearch = phSearchIn.value;
      if (phSearchClr) phSearchClr.style.display = phSearch ? 'inline-block' : 'none';
      renderMsgs();
    });
  }
  if (phSearchClr) {
    phSearchClr.addEventListener('click', () => {
      phSearch = '';
      if (phSearchIn) phSearchIn.value = '';
      phSearchClr.style.display = 'none';
      renderMsgs();
    });
  }
  const phUnreadBtn = document.getElementById('ph-unread-only');
  if (phUnreadBtn) {
    phUnreadBtn.addEventListener('click', () => {
      phUnreadOnly = !phUnreadOnly;
      phUnreadBtn.classList.toggle('on', phUnreadOnly);
      renderMsgs();
    });
  }
  const phClearWho = document.getElementById('ph-clear-who');
  if (phClearWho) {
    phClearWho.addEventListener('click', () => {
      pickFriend = '';
      renderFriends();
      renderMsgs();
    });
  }
  const phRefresh = document.getElementById('ph-refresh-btn');
  if (phRefresh) {
    phRefresh.addEventListener('click', () => {
      phRefresh.textContent = '刷新中…';
      Promise.all([loadPhone(), loadDouyin()]).finally(() => {
        setTimeout(() => { phRefresh.textContent = '刷新'; }, 400);
      });
    });
  }
  const lb = document.getElementById('ph-lightbox');
  const lbClose = document.getElementById('lb-close');
  const lbPrev = document.getElementById('lb-prev');
  const lbNext = document.getElementById('lb-next');
  if (lbClose) lbClose.addEventListener('click', closeLightbox);
  if (lbPrev) lbPrev.addEventListener('click', () => openLightbox(LB_IDX - 1));
  if (lbNext) lbNext.addEventListener('click', () => openLightbox(LB_IDX + 1));
  if (lb) lb.addEventListener('click', (e) => { if (e.target === lb) closeLightbox(); });

  // 舱室背景极克制丝滑微视差（±10px 景深感）
  const bgImg = document.getElementById('cabin-bg-img');
  if (bgImg) {
    let tx = 0, ty = 0, cx = 0, cy = 0;
    window.addEventListener('mousemove', (e) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * -18;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * -12;
      tx = nx; ty = ny;
    }, { passive: true });
    const tickParallax = () => {
      if (!document.hidden) {
        cx += (tx - cx) * 0.06;
        cy += (ty - cy) * 0.06;
        bgImg.style.setProperty('--px', cx.toFixed(2) + 'px');
        bgImg.style.setProperty('--py', cy.toFixed(2) + 'px');
      }
      requestAnimationFrame(tickParallax);
    };
    requestAnimationFrame(tickParallax);
  }

  // HOLO SCAN 实时脑波波形动画（低耗 2D Canvas）
  const waveCv = document.getElementById('holo-wave-canvas');
  if (waveCv) {
    const wctx = waveCv.getContext('2d');
    if (wctx) {
      let phase = 0;
      const drawWave = () => {
        if (!document.hidden && VIEW === 'body') {
          const awake = !(SNAP && SNAP.her && SNAP.her.awake === false);
          phase += awake ? 0.045 : 0.018;
          const W = waveCv.width, H = waveCv.height;
          wctx.clearRect(0, 0, W, H);
          // 基准虚线
          wctx.strokeStyle = 'rgba(138, 218, 255, 0.16)';
          wctx.lineWidth = 1;
          wctx.beginPath();
          wctx.moveTo(0, H * 0.52);
          wctx.lineTo(W, H * 0.52);
          wctx.stroke();

          // 琥珀副波
          wctx.strokeStyle = 'rgba(246, 169, 78, 0.52)';
          wctx.lineWidth = 1.1;
          wctx.beginPath();
          for (let x = 0; x <= W; x += 6) {
            const k = x / W;
            const env = Math.sin(k * Math.PI);
            const y = H * 0.55 + Math.sin(k * 16 - phase * 0.9) * 5.5 * env;
            if (x === 0) wctx.moveTo(x, y); else wctx.lineTo(x, y);
          }
          wctx.stroke();

          // 冰青主神经扫描折波
          wctx.strokeStyle = '#73e8ff';
          wctx.lineWidth = 1.5;
          wctx.shadowColor = 'rgba(102, 227, 255, 0.7)';
          wctx.shadowBlur = 6;
          wctx.beginPath();
          for (let x = 0; x <= W; x += 4) {
            const k = x / W;
            const env = Math.sin(k * Math.PI);
            const spike = Math.sin(k * 26 + phase * 1.4) * 5.5 + Math.cos(k * 43 - phase * 2.1) * 3.2;
            const y = H * 0.5 + spike * env * (awake ? 1 : 0.45);
            if (x === 0) wctx.moveTo(x, y); else wctx.lineTo(x, y);
          }
          wctx.stroke();
          wctx.shadowBlur = 0;
        }
        requestAnimationFrame(drawWave);
      };
      requestAnimationFrame(drawWave);
    }
  }
}
