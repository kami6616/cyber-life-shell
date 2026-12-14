/**
 * V3 Tab 径向轮盘档案馆 + 小鱼加密日记门禁 + 全局右下角悬浮聊天球（v3-vault-ui.js）
 */
(function () {
  const SECTORS = [
    { id: 'files',    label: '文件', sub: '文档与资料', icon: '📁', angle: -90 },
    { id: 'videos',   label: '视频', sub: '影音与成片', icon: '🎬', angle: -18 },
    { id: 'images',   label: '图片', sub: '画廊与卡片', icon: '🖼️', angle: 54 },
    { id: 'articles', label: '文章', sub: '随笔与文稿', icon: '📜', angle: 126 },
    { id: 'diary',    label: '日记', sub: '私密密码锁', icon: '🔒', angle: 198 },
  ];

  let wheelOpen = false;
  let panelCat = '';
  let diaryToken = '';
  let currentItems = [];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
  const fmtTime = (ms) => ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

  function buildDom() {
    if (document.getElementById('v3-wheel-mask')) return;

    // 1. Tab 模糊背景 + 5 扇区科幻径向轮盘
    const mask = document.createElement('div');
    mask.id = 'v3-wheel-mask';
    mask.className = 'v3-wheel-mask';
    mask.innerHTML = `
      <div class="v3-wheel-core" id="v3-wheel-core">
        <div class="v3-wheel-ring outer"></div>
        <div class="v3-wheel-ring inner"></div>
        <div class="v3-wheel-center">
          <b>星轨档案库</b>
          <span id="v3-wheel-hint">选择一项进入 · Tab/Esc 退出</span>
        </div>
        ${SECTORS.map((s) => {
          const rad = (s.angle * Math.PI) / 180;
          const r = 156;
          const x = Math.round(Math.cos(rad) * r);
          const y = Math.round(Math.sin(rad) * r);
          return `<button type="button" class="v3-sector" data-cat="${s.id}" style="--tx:${x}px;--ty:${y}px">
            <span class="v3-sec-ico">${s.icon}</span>
            <b>${s.label}</b>
            <em>${s.sub}</em>
          </button>`;
        }).join('')}
      </div>
    `;
    document.body.appendChild(mask);

    mask.addEventListener('click', (e) => {
      const btn = e.target.closest('.v3-sector');
      if (btn) {
        openCategory(btn.dataset.cat);
      } else if (e.target === mask) {
        closeWheel();
      }
    });
    mask.querySelectorAll('.v3-sector').forEach((btn) => {
      btn.addEventListener('mouseenter', () => {
        const s = SECTORS.find((x) => x.id === btn.dataset.cat);
        const h = document.getElementById('v3-wheel-hint');
        if (s && h) h.textContent = s.label + ' · ' + s.sub;
      });
    });

    // 2. 统一全屏玻璃浏览工作台（文件 / 视频 / 图片 / 文章 / 加密日记）
    const panel = document.createElement('div');
    panel.id = 'v3-vault-panel';
    panel.className = 'v3-vault-panel';
    panel.innerHTML = `
      <div class="v3-vp-shell">
        <header class="v3-vp-head">
          <div class="v3-vp-tabs" id="v3-vp-tabs">
            ${SECTORS.map((s) => `<button type="button" data-cat="${s.id}">${s.icon} ${s.label}</button>`).join('')}
          </div>
          <div class="v3-vp-tools">
            <input type="text" id="v3-vp-search" placeholder="搜索文件名、标题或内容…" autocomplete="off">
            <button type="button" id="v3-vp-relock" class="v3-vp-btn" style="display:none">重新上锁</button>
            <button type="button" id="v3-vp-close" class="v3-vp-close" title="关闭 (ESC)">关闭</button>
          </div>
        </header>
        <div class="v3-vp-body" id="v3-vp-body"></div>
      </div>
    `;
    document.body.appendChild(panel);

    panel.querySelector('#v3-vp-close').addEventListener('click', () => closeAll());
    panel.querySelector('#v3-vp-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cat]');
      if (b) openCategory(b.dataset.cat);
    });
    const searchIn = panel.querySelector('#v3-vp-search');
    let stimer = 0;
    searchIn.addEventListener('input', () => {
      clearTimeout(stimer);
      stimer = setTimeout(() => loadCategory(panelCat, searchIn.value), 180);
    });
    panel.querySelector('#v3-vp-relock').addEventListener('click', async () => {
      if (diaryToken) {
        await fetch('/api/diary/lock', { method: 'POST', headers: { 'x-diary-token': diaryToken } }).catch(() => {});
      }
      diaryToken = '';
      loadCategory('diary');
    });

    // 面板内不再放悬浮球（已迁移为 Windows 桌面级独立悬浮球）
  }

  function openWheel() {
    buildDom();
    wheelOpen = true;
    document.getElementById('v3-wheel-mask').classList.add('on');
    window.V3FloatChat?.syncVisibility?.();
  }

  function closeWheel() {
    wheelOpen = false;
    document.getElementById('v3-wheel-mask')?.classList.remove('on');
    window.V3FloatChat?.syncVisibility?.();
  }

  function toggleWheel() {
    if (panelCat) { closeAll(); return; }
    if (wheelOpen) closeWheel();
    else openWheel();
  }

  function closeAll() {
    closeWheel();
    panelCat = '';
    document.getElementById('v3-vault-panel')?.classList.remove('on');
    window.V3FloatChat?.syncVisibility?.();
  }

  function openCategory(cat) {
    buildDom();
    closeWheel();
    panelCat = cat || 'files';
    const panel = document.getElementById('v3-vault-panel');
    panel.classList.add('on');
    panel.querySelectorAll('#v3-vp-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.cat === panelCat));
    const searchIn = document.getElementById('v3-vp-search');
    if (searchIn) searchIn.value = '';
    loadCategory(panelCat, '');
    window.V3FloatChat?.syncVisibility?.();
  }

  async function loadCategory(cat, q = '') {
    const body = document.getElementById('v3-vp-body');
    const relockBtn = document.getElementById('v3-vp-relock');
    if (!body) return;
    body.innerHTML = '<div class="v3-vp-empty">正在读取档案数据…</div>';
    if (relockBtn) relockBtn.style.display = 'none';

    try {
      const headers = diaryToken ? { 'x-diary-token': diaryToken } : {};
      const r = await fetch(`/api/vault/list?cat=${encodeURIComponent(cat)}&q=${encodeURIComponent(q)}`, { headers, cache: 'no-store' });
      const d = await r.json();
      if (!d.ok) {
        body.innerHTML = `<div class="v3-vp-empty">读取失败：${esc(d.error || '未知错误')}</div>`;
        return;
      }
      if (cat === 'diary') {
        if (d.locked) {
          renderDiaryLock(body, d);
          return;
        }
        if (relockBtn) relockBtn.style.display = 'inline-flex';
        renderDiaryList(body, d.items || []);
        return;
      }
      currentItems = d.items || [];
      if (cat === 'images') renderImages(body, currentItems);
      else if (cat === 'videos') renderVideos(body, currentItems);
      else if (cat === 'articles') renderArticles(body, currentItems);
      else renderFiles(body, currentItems);
    } catch (e) {
      body.innerHTML = `<div class="v3-vp-empty">网络异常：${esc(e.message)}</div>`;
    }
  }

  function renderDiaryLock(body, data) {
    body.innerHTML = `
      <div class="v3-diary-lock">
        <div class="v3-lock-orb">
          <div class="v3-lock-ring"></div>
          <span>🔒</span>
        </div>
        <h3>小鱼的私密日记</h3>
        <p class="v3-lock-sub">已封存 ${Number(data.count || 0)} 篇私密记录 · 密码仅小鱼本人知晓</p>
        <p class="v3-lock-hint">${esc(data.hint || '去聊天框问问小鱼，看看她愿不愿意告诉你密码吧。')}</p>
        <div class="v3-lock-form">
          <input type="password" id="v3-diary-pwd" placeholder="输入小鱼告诉你的密码…" autocomplete="off">
          <button type="button" id="v3-diary-unlock-btn">解锁进入</button>
        </div>
        <div class="v3-lock-msg" id="v3-lock-msg"></div>
        <button type="button" class="v3-lock-ask-btn" id="v3-lock-ask-btn">💬 直接点这里去问小鱼要密码</button>
      </div>
    `;
    const pwdIn = body.querySelector('#v3-diary-pwd');
    const btn = body.querySelector('#v3-diary-unlock-btn');
    const msg = body.querySelector('#v3-lock-msg');
    const doUnlock = async () => {
      const password = pwdIn.value.trim();
      if (!password) { msg.textContent = '先输入密码呀'; return; }
      btn.disabled = true;
      msg.textContent = '正在核验密钥…';
      try {
        const r = await fetch('/api/diary/unlock', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ password }),
        });
        const j = await r.json();
        if (j.ok && j.token) {
          diaryToken = j.token;
          msg.textContent = '解锁成功 ✓';
          loadCategory('diary');
        } else {
          msg.textContent = j.error || '密码不对';
          pwdIn.classList.add('v3-shake');
          setTimeout(() => pwdIn.classList.remove('v3-shake'), 420);
        }
      } catch {
        msg.textContent = '核验失败，请重试';
      } finally {
        btn.disabled = false;
      }
    };
    btn.addEventListener('click', doUnlock);
    pwdIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') doUnlock(); });
    body.querySelector('#v3-lock-ask-btn').addEventListener('click', () => {
      closeAll();
      document.querySelector('.tabs button[data-view="body"]')?.click();
      const inp = document.getElementById('hd-in');
      if (inp) {
        inp.value = '小鱼，你日记本的密码是多少呀，能给我看看吗？';
        inp.focus();
      }
    });
  }

  function renderDiaryList(body, items) {
    if (!items.length) {
      body.innerHTML = '<div class="v3-vp-empty">日记本里暂时还是空的，等小鱼写下第一篇悄悄话吧。</div>';
      return;
    }
    body.innerHTML = `<div class="v3-diary-grid">${items.map((x) => `
      <article class="v3-diary-card">
        <div class="v3-dc-head">
          <b>${esc(x.title || '无题')}</b>
          <span>${esc(x.source)} · ${esc(x.day || fmtTime(x.at))}</span>
        </div>
        <div class="v3-dc-text">${esc(x.text)}</div>
      </article>
    `).join('')}</div>`;
  }

  function renderImages(body, items) {
    if (!items.length) { body.innerHTML = '<div class="v3-vp-empty">暂未找到图片素材</div>'; return; }
    body.innerHTML = `<div class="v3-img-grid">${items.map((x) => `
      <div class="v3-img-card" data-id="${esc(x.id)}" data-name="${esc(x.name)}">
        <div class="v3-img-thumb" style="background-image:url('/api/vault/media?id=${encodeURIComponent(x.id)}')"></div>
        <div class="v3-img-meta"><b title="${esc(x.name)}">${esc(x.name)}</b><span>${esc(x.source)} · ${fmtSize(x.size)}</span></div>
      </div>
    `).join('')}</div>`;
    body.querySelectorAll('.v3-img-card').forEach((card) => {
      card.addEventListener('click', () => {
        const lb = document.getElementById('ph-lightbox');
        const img = document.getElementById('lb-img');
        const cap = document.getElementById('lb-caption');
        if (lb && img) {
          img.src = '/api/vault/media?id=' + encodeURIComponent(card.dataset.id);
          if (cap) cap.textContent = card.dataset.name;
          lb.classList.add('on');
        }
      });
    });
  }

  function renderVideos(body, items) {
    if (!items.length) { body.innerHTML = '<div class="v3-vp-empty">暂未找到视频文件（可放入 E:\\DSH\\home\\fish-vault\\videos）</div>'; return; }
    const first = items[0];
    body.innerHTML = `
      <div class="v3-split">
        <div class="v3-split-list">${items.map((x, i) => `
          <button type="button" class="v3-list-row ${i === 0 ? 'on' : ''}" data-id="${esc(x.id)}" data-name="${esc(x.name)}">
            <b>${esc(x.name)}</b>
            <span>${esc(x.source)} · ${fmtSize(x.size)} · ${fmtTime(x.mtime)}</span>
          </button>
        `).join('')}</div>
        <div class="v3-split-stage">
          <div class="v3-stage-title" id="v3-vid-title">${esc(first.name)}</div>
          <video id="v3-vid-player" class="v3-vid-player" controls autoplay muted src="/api/vault/media?id=${encodeURIComponent(first.id)}"></video>
        </div>
      </div>
    `;
    body.querySelectorAll('.v3-list-row').forEach((row) => {
      row.addEventListener('click', () => {
        body.querySelectorAll('.v3-list-row').forEach((r) => r.classList.toggle('on', r === row));
        const p = document.getElementById('v3-vid-player');
        const t = document.getElementById('v3-vid-title');
        if (t) t.textContent = row.dataset.name;
        if (p) { p.src = '/api/vault/media?id=' + encodeURIComponent(row.dataset.id); p.play().catch(() => {}); }
      });
    });
  }

  function renderArticles(body, items) {
    if (!items.length) { body.innerHTML = '<div class="v3-vp-empty">暂未找到文章与文稿</div>'; return; }
    body.innerHTML = `
      <div class="v3-split">
        <div class="v3-split-list">${items.map((x, i) => `
          <button type="button" class="v3-list-row ${i === 0 ? 'on' : ''}" data-id="${esc(x.id)}">
            <b>${esc(x.name)}</b>
            <span>${esc(x.source)} · ${fmtSize(x.size)} · ${fmtTime(x.mtime)}</span>
          </button>
        `).join('')}</div>
        <div class="v3-split-stage v3-reader" id="v3-art-reader"><div class="v3-vp-empty">正在载入文稿…</div></div>
      </div>
    `;
    const loadOne = async (id) => {
      const box = document.getElementById('v3-art-reader');
      if (!box) return;
      box.innerHTML = '<div class="v3-vp-empty">加载中…</div>';
      const r = await fetch('/api/vault/read?id=' + encodeURIComponent(id));
      const d = await r.json();
      if (!d.ok) { box.innerHTML = `<div class="v3-vp-empty">${esc(d.error)}</div>`; return; }
      box.innerHTML = `<div class="v3-stage-title">${esc(d.name)}</div><pre class="v3-reader-pre">${esc(d.text)}</pre>`;
    };
    body.querySelectorAll('.v3-list-row').forEach((row) => {
      row.addEventListener('click', () => {
        body.querySelectorAll('.v3-list-row').forEach((r) => r.classList.toggle('on', r === row));
        loadOne(row.dataset.id);
      });
    });
    loadOne(items[0].id);
  }

  function renderFiles(body, items) {
    if (!items.length) { body.innerHTML = '<div class="v3-vp-empty">暂无文件记录</div>'; return; }
    body.innerHTML = `<div class="v3-file-table">${items.map((x) => `
      <div class="v3-file-row">
        <span class="v3-file-ext">${esc((x.ext || 'FILE').replace('.', '').toUpperCase())}</span>
        <div class="v3-file-info"><b>${esc(x.name)}</b><span>${esc(x.source)} · ${esc(x.rel)}</span></div>
        <span class="v3-file-size">${fmtSize(x.size)}</span>
        <span class="v3-file-time">${fmtTime(x.mtime)}</span>
        <a class="v3-file-dl" href="/api/vault/media?id=${encodeURIComponent(x.id)}" download="${esc(x.name)}">打开/下载</a>
      </div>
    `).join('')}</div>`;
  }

  // ── 全局悬浮简易聊天球 ──
  let fcOpen = false;
  let fcLines = [];
  let fcLastSeq = 0;

  function initFloatChat() {
    const fab = document.getElementById('v3-fc-fab');
    const pop = document.getElementById('v3-fc-pop');
    const close = document.getElementById('v3-fc-close');
    const inp = document.getElementById('v3-fc-in');
    const sendBtn = document.getElementById('v3-fc-send');
    if (!fab || !pop) return;

    const setOpen = (on) => {
      fcOpen = typeof on === 'boolean' ? on : !fcOpen;
      pop.classList.toggle('on', fcOpen);
      if (fcOpen) {
        document.getElementById('v3-fc-dot')?.classList.remove('on');
        pollFc();
        setTimeout(() => inp?.focus(), 80);
      }
    };
    fab.addEventListener('click', () => setOpen());
    close.addEventListener('click', () => setOpen(false));

    const doSend = async () => {
      const text = (inp.value || '').trim();
      if (!text) return;
      inp.value = '';
      fcLines.push({ who: 'he', text, at: Date.now() });
      renderFcList(true);
      try {
        await fetch('/api/say', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
        });
      } catch {
        fetch('http://127.0.0.1:7899/api/say', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
        }).catch(() => {});
      }
      setTimeout(pollFc, 1200);
    };
    sendBtn.addEventListener('click', doSend);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doSend(); } });

    async function pollFc() {
      try {
        const r = await fetch('/api/chat?after=0', { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        const rows = Array.isArray(d.lines) ? d.lines.slice(-30) : [];
        const maxSeq = rows.reduce((m, x) => Math.max(m, Number(x.seq || 0)), 0);
        if (maxSeq > fcLastSeq) {
          if (fcLastSeq > 0 && !fcOpen) document.getElementById('v3-fc-dot')?.classList.add('on');
          fcLastSeq = maxSeq;
        }
        if (rows.length) {
          fcLines = rows;
          renderFcList(false);
        }
      } catch {}
    }

    function renderFcList(forceBottom) {
      const box = document.getElementById('v3-fc-list');
      if (!box) return;
      box.innerHTML = fcLines.slice(-24).map((x) => `
        <div class="v3-fc-msg ${x.who === 'he' ? 'he' : 'she'}">
          <span>${esc(x.text || '')}</span>
        </div>
      `).join('') || '<div class="v3-fc-empty">随时可以喊小鱼聊几句</div>';
      if (forceBottom || fcOpen) box.scrollTop = box.scrollHeight;
    }

    setInterval(pollFc, 4000);
    pollFc();

    window.V3FloatChat = {
      isOpen: () => fcOpen,
      close: () => setOpen(false),
      openWithDraft: (txt) => {
        syncVisibility();
        setOpen(true);
        if (inp) { inp.value = txt || ''; inp.focus(); }
      },
      syncVisibility,
    };
    syncVisibility();
  }

  function syncVisibility() {
    const wrap = document.getElementById('v3-float-chat-wrap');
    if (!wrap) return;
    // 在手机页、全屏星图、轮盘工作台、或 Shift 清屏模式下高亮显示悬浮球；主舱室底部已有聊天条，同样保留半透明极简悬浮球方便随手点开
    const inSub = document.body.dataset.activeView === 'phone' ||
      Boolean(panelCat) ||
      wheelOpen ||
      document.getElementById('star-overlay')?.classList.contains('on') ||
      window.V3Stage?.isCleanMode?.();
    wrap.classList.toggle('prominent', inSub);
  }

  window.V3Vault = {
    openWheel,
    closeWheel,
    toggleWheel,
    openCategory,
    close: closeAll,
    isOpen: () => wheelOpen || Boolean(panelCat),
  };

  window.addEventListener('DOMContentLoaded', buildDom);
})();
