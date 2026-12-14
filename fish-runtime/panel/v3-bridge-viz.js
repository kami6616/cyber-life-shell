/**
 * V3 四平台连接桥 + 桌宠一键拉起控制台 + 全屏记忆星图遗忘曲线可视化（v3-bridge-viz.js）
 */
(function () {
  let bridgeOpen = false;
  let biliPollTimer = null;
  let vizOpen = false;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  // ── 1. 顶栏连接桥弹窗 & 桌宠拉起按钮改造 ──
  function mountTopBridgeAndPet() {
    // 顶部连接桥弹窗 DOM
    if (!document.getElementById('v3-bridge-modal')) {
      const modal = document.createElement('div');
      modal.id = 'v3-bridge-modal';
      modal.className = 'v3-bridge-modal';
      modal.innerHTML = `
        <div class="v3-bm-card">
          <div class="v3-bm-head">
            <div>
              <b>平台连接桥</b>
              <span>一键检测、扫码上号与专用通道管理（QQ · B站 · 抖音 · 贴吧）</span>
            </div>
            <button type="button" id="v3-bm-close">关闭</button>
          </div>
          <div class="v3-bm-grid" id="v3-bm-grid">
            <div class="v3-vp-empty">正在检测四平台连接状态…</div>
          </div>
          <div class="v3-bm-qr-zone" id="v3-bm-qr-zone" style="display:none"></div>
          <div class="v3-bm-msg" id="v3-bm-msg"></div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.addEventListener('click', (e) => { if (e.target === modal) closeBridge(); });
      modal.querySelector('#v3-bm-close').addEventListener('click', closeBridge);
    }

    const bridgeBtn = document.getElementById('hud-btn-bridge');
    if (bridgeBtn) bridgeBtn.addEventListener('click', openBridge);

    // 顶栏桌宠一键拉起/控制按钮
    const petLaunchBtn = document.getElementById('hud-btn-pet-launch');
    if (petLaunchBtn) {
      petLaunchBtn.addEventListener('click', async () => {
        const online = petLaunchBtn.dataset.online === '1';
        if (online) {
          // 已在线：打开右侧桌宠控制详单
          if (typeof window.select === 'function') window.select('pet');
          else document.getElementById('pill-pet')?.click();
          return;
        }
        petLaunchBtn.disabled = true;
        petLaunchBtn.textContent = '拉起中…';
        try {
          const r = await fetch('/api/pet/launch', { method: 'POST' });
          const d = await r.json();
          petLaunchBtn.textContent = d.ok ? '已发起拉起' : '拉起失败';
          setTimeout(refreshTopStatus, 2500);
        } catch {
          petLaunchBtn.textContent = '拉起失败';
        } finally {
          setTimeout(() => { petLaunchBtn.disabled = false; refreshTopStatus(); }, 3200);
        }
      });
    }

    // 顶栏轮盘快捷按钮（除了按 Tab，也可以鼠标一点开轮盘）
    const wheelBtn = document.getElementById('hud-btn-wheel');
    if (wheelBtn) wheelBtn.addEventListener('click', () => window.V3Vault?.toggleWheel?.());

    refreshTopStatus();
    setInterval(refreshTopStatus, 12000);
  }

  async function refreshTopStatus() {
    try {
      const r = await fetch('/api/bridge/status', { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      const petBtn = document.getElementById('hud-btn-pet-launch');
      if (petBtn && d.pet) {
        petBtn.dataset.online = d.pet.online ? '1' : '0';
        petBtn.classList.toggle('online', Boolean(d.pet.online));
        petBtn.innerHTML = d.pet.online
          ? `<i></i><span>桌宠在线 · ${esc(d.pet.shape || '全身')}</span>`
          : `<i></i><span>拉起桌宠</span>`;
      }
      const bBtn = document.getElementById('hud-btn-bridge');
      if (bBtn && d.platforms) {
        const onCnt = Object.values(d.platforms).filter((x) => x.connected).length;
        const em = bBtn.querySelector('em');
        if (em) em.textContent = `${onCnt}/4`;
      }
      if (bridgeOpen) renderBridgeGrid(d);
    } catch {}
  }

  function openBridge() {
    bridgeOpen = true;
    document.getElementById('v3-bridge-modal')?.classList.add('on');
    refreshTopStatus();
  }

  function closeBridge() {
    bridgeOpen = false;
    if (biliPollTimer) { clearInterval(biliPollTimer); biliPollTimer = null; }
    document.getElementById('v3-bridge-modal')?.classList.remove('on');
    const qz = document.getElementById('v3-bm-qr-zone');
    if (qz) { qz.style.display = 'none'; qz.innerHTML = ''; }
  }

  function renderBridgeGrid(d) {
    const grid = document.getElementById('v3-bm-grid');
    if (!grid || !d?.platforms) return;
    const p = d.platforms;
    const pet = d.pet || {};
    grid.innerHTML = `
      <div class="v3-plat-card ${p.qq.connected ? 'ok' : ''}">
        <div class="v3-pc-top"><b>QQ · NapCat</b><span class="v3-pc-dot">${p.qq.connected ? '在线' : '未连'}</span></div>
        <p>${esc(p.qq.detail)}</p>
        <div class="v3-pc-acts">
          <button type="button" data-act="qq-launch">${p.qq.connected ? '重启 NapCat' : '一键拉起 NapCat'}</button>
        </div>
      </div>

      <div class="v3-plat-card ${p.bili.connected ? 'ok' : ''}">
        <div class="v3-pc-top"><b>哔哩哔哩</b><span class="v3-pc-dot">${p.bili.connected ? '已登录' : '未配置'}</span></div>
        <p>${esc(p.bili.detail)}</p>
        <div class="v3-pc-acts">
          <button type="button" data-act="bili-qr">扫码上号 / 续期</button>
        </div>
      </div>

      <div class="v3-plat-card ${p.douyin.connected ? 'ok' : ''}">
        <div class="v3-pc-top"><b>抖音</b><span class="v3-pc-dot">${p.douyin.connected ? '在线' : '待启动'}</span></div>
        <p>${esc(p.douyin.detail)}</p>
        <div class="v3-pc-acts">
          <button type="button" data-act="douyin-login">前台扫码登录</button>
        </div>
      </div>

      <div class="v3-plat-card ${p.tieba.connected ? 'ok' : ''}">
        <div class="v3-pc-top"><b>百度贴吧</b><span class="v3-pc-dot">${p.tieba.connected ? '已配置' : '未配置'}</span></div>
        <p>${esc(p.tieba.detail)}</p>
        <div class="v3-pc-cookie-row">
          <input type="password" id="v3-tb-in" placeholder="粘贴 BDUSS 或 Cookie…">
          <button type="button" data-act="tieba-save">校验保存</button>
        </div>
      </div>

      <div class="v3-plat-card wide ${pet.online ? 'ok' : ''}">
        <div class="v3-pc-top"><b>桌面宠物 · 大肥鱼本体（39555）</b><span class="v3-pc-dot">${pet.online ? '运行中 · ' + esc(pet.shape) : '未启动'}</span></div>
        <p>${pet.online ? '双端动作与表情已实时联动' : '点击一键拉起桌面宠物程序'}</p>
        <div class="v3-pc-acts">
          <button type="button" data-act="pet-launch">${pet.online ? '重新拉起' : '一键拉起桌宠'}</button>
          ${pet.online ? '<button type="button" class="danger" data-act="pet-stop">关闭桌宠</button>' : ''}
        </div>
      </div>
    `;

    grid.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => runBridgeAction(btn.dataset.act));
    });
  }

  async function runBridgeAction(act) {
    const msg = document.getElementById('v3-bm-msg');
    const qz = document.getElementById('v3-bm-qr-zone');
    const sayMsg = (t) => { if (msg) msg.textContent = t; };

    if (act === 'qq-launch') {
      sayMsg('正在拉起 NapCat…');
      const d = await (await fetch('/api/bridge/qq/launch', { method: 'POST' })).json();
      sayMsg(d.ok ? (d.message || '已拉起') : ('失败：' + d.error));
      setTimeout(refreshTopStatus, 5000);
    } else if (act === 'douyin-login') {
      sayMsg('正在桌面前台拉起抖音专用 Edge 浏览器…');
      const d = await (await fetch('/api/bridge/douyin/login', { method: 'POST' })).json();
      sayMsg(d.ok ? d.message : ('失败：' + d.error));
      setTimeout(refreshTopStatus, 4000);
    } else if (act === 'tieba-save') {
      const val = document.getElementById('v3-tb-in')?.value || '';
      const d = await (await fetch('/api/bridge/tieba/cookie', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cookie: val }),
      })).json();
      sayMsg(d.ok ? d.message : ('失败：' + d.error));
      refreshTopStatus();
    } else if (act === 'pet-launch') {
      sayMsg('正在拉起桌宠…');
      const d = await (await fetch('/api/pet/launch', { method: 'POST' })).json();
      sayMsg(d.ok ? '已拉起大肥鱼桌宠，几秒后自动连线' : ('失败：' + d.error));
      setTimeout(refreshTopStatus, 2500);
    } else if (act === 'pet-stop') {
      await fetch('/api/pet/stop', { method: 'POST' });
      sayMsg('已关闭桌宠');
      setTimeout(refreshTopStatus, 1200);
    } else if (act === 'bili-qr') {
      if (biliPollTimer) { clearInterval(biliPollTimer); biliPollTimer = null; }
      sayMsg('正在向 B 站官方申请登录二维码…');
      const d = await (await fetch('/api/bridge/bili/qr', { method: 'POST' })).json();
      if (!d.ok) { sayMsg('获取二维码失败：' + (d.error || '')); return; }
      if (qz) {
        const qrImg = 'https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=' + encodeURIComponent(d.url);
        qz.style.display = 'flex';
        qz.innerHTML = `
          <img src="${qrImg}" alt="B站登录二维码" width="168" height="168">
          <div class="v3-qr-info">
            <b>请用手机 B 站 App 扫码登录</b>
            <span id="v3-bili-qr-st">等待扫码…</span>
            <a href="${esc(d.url)}" target="_blank" rel="noreferrer">若图片未加载点此查看授权链接</a>
          </div>
        `;
      }
      sayMsg('二维码已生成，请扫码确认');
      const key = d.qrcode_key;
      biliPollTimer = setInterval(async () => {
        try {
          const pr = await (await fetch('/api/bridge/bili/poll?key=' + encodeURIComponent(key))).json();
          const st = document.getElementById('v3-bili-qr-st');
          if (pr.status === 'scanned') {
            if (st) st.textContent = '已扫码，请在手机上点击确认登录…';
          } else if (pr.status === 'confirmed') {
            clearInterval(biliPollTimer); biliPollTimer = null;
            if (st) st.textContent = '登录成功 ✓ 已自动写入凭据';
            sayMsg(pr.message || 'B 站登录成功');
            refreshTopStatus();
          } else if (pr.status === 'expired') {
            clearInterval(biliPollTimer); biliPollTimer = null;
            if (st) st.textContent = '二维码已过期，请重新点击扫码上号';
          }
        } catch {}
      }, 2200);
    }
  }

  // ── 2. 全屏记忆星图：内嵌「记忆演化 / 半衰期 / 艾宾浩斯遗忘曲线」仪表盘 ──
  function mountMemoryViz() {
    const toolbar = document.querySelector('#star-overlay .star-toolbar');
    const stage = document.getElementById('star-stage');
    if (!toolbar || !stage || document.getElementById('v3-mem-viz-btn')) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'v3-mem-viz-btn';
    btn.className = 'star-tool-btn v3-viz-toggle';
    btn.textContent = '演化与遗忘曲线';
    toolbar.insertBefore(btn, toolbar.firstChild);

    const drawer = document.createElement('div');
    drawer.id = 'v3-mem-viz-drawer';
    drawer.className = 'v3-mem-viz-drawer';
    stage.appendChild(drawer);

    btn.addEventListener('click', () => {
      vizOpen = !vizOpen;
      btn.classList.toggle('on', vizOpen);
      drawer.classList.toggle('on', vizOpen);
      if (vizOpen) loadMemoryAnalytics(drawer);
    });
  }

  async function loadMemoryAnalytics(drawer) {
    drawer.innerHTML = '<div class="v3-vp-empty">正在测算全库记忆半衰期与遗忘曲线…</div>';
    try {
      const d = await (await fetch('/api/memory/analytics', { cache: 'no-store' })).json();
      if (!d.ok) { drawer.innerHTML = `<div class="v3-vp-empty">${esc(d.error || '读取失败')}</div>`; return; }

      // 1) 艾宾浩斯双曲线 SVG
      const W = 320, H = 128, pad = 16;
      const toPts = (arr, key) => arr.map((p, i) => {
        const x = pad + (i / Math.max(1, arr.length - 1)) * (W - pad * 2);
        const y = H - pad - (p[key] / 100) * (H - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      const basePts = toPts(d.curve, 'base');
      const reinfPts = toPts(d.curve, 'reinforced');

      // 2) 近 14 天新增/回想趋势 SVG
      const maxTr = Math.max(1, ...d.trend.map((x) => Math.max(x.added, x.recalled, x.faded)));
      const trendBars = d.trend.map((t) => {
        const hAdd = Math.max(2, Math.round((t.added / maxTr) * 76));
        const hRec = Math.max(0, Math.round((t.recalled / maxTr) * 76));
        return `<div class="v3-tr-col" title="${esc(t.day)} · 新增 ${t.added} / 加固 ${t.recalled} / 沉降 ${t.faded}">
          <div class="v3-tr-bars">
            <i class="add" style="height:${hAdd}px"></i>
            ${hRec ? `<i class="rec" style="height:${hRec}px"></i>` : ''}
          </div>
          <span>${esc(t.day.slice(-2))}</span>
        </div>`;
      }).join('');

      // 3) 半衰期分布
      const hlMax = Math.max(1, ...Object.values(d.halfLifeBins || {}));
      const hlHtml = Object.entries(d.halfLifeBins || {}).map(([k, v]) => `
        <div class="v3-hl-row">
          <span>${esc(k)}</span>
          <div class="v3-hl-bar"><i style="width:${Math.round((v / hlMax) * 100)}%"></i></div>
          <em>${v}</em>
        </div>
      `).join('');

      // 4) 濒危记忆抢救列表
      const endHtml = (d.endangered || []).slice(0, 8).map((x) => `
        <div class="v3-end-item" data-mid="${x.id}">
          <div class="v3-end-meta">
            <span class="v3-end-ret">${x.retention}% 留存</span>
            <em>半衰期 ${x.halfLifeDays} 天 · 已过 ${x.ageDays} 天</em>
            <button type="button" class="v3-reinforce-btn" data-id="${x.id}">帮她回想</button>
          </div>
          <p>${esc(x.text)}</p>
        </div>
      `).join('') || '<div class="v3-vp-empty">目前没有即将沉底的濒危记忆</div>';

      drawer.innerHTML = `
        <div class="v3-viz-grid">
          <div class="v3-viz-kpis">
            <div class="v3-kpi"><span>活跃记忆</span><b>${d.activeCount}</b></div>
            <div class="v3-kpi cyan"><span>平均留存率</span><b>${d.avgRetention}%</b></div>
            <div class="v3-kpi"><span>永久核心</span><b>${d.buckets.permanent}</b></div>
            <div class="v3-kpi amber"><span>正在淡化 / 濒危</span><b>${d.buckets.fading + d.buckets.endangered}</b></div>
          </div>

          <div class="v3-viz-card">
            <h4>艾宾浩斯遗忘曲线（30 天留存对比）</h4>
            <svg viewBox="0 0 ${W} ${H}" class="v3-curve-svg">
              <polyline points="${reinfPts}" fill="none" stroke="#66e3ff" stroke-width="2.2" />
              <polyline points="${basePts}" fill="none" stroke="#f6a94e" stroke-width="1.8" stroke-dasharray="4 3" />
            </svg>
            <div class="v3-curve-leg">
              <span><i style="background:#66e3ff"></i>回想加固曲线</span>
              <span><i style="background:#f6a94e"></i>自然遗忘基线</span>
            </div>
          </div>

          <div class="v3-viz-card">
            <h4>记忆半衰期分布</h4>
            <div class="v3-hl-list">${hlHtml}</div>
          </div>

          <div class="v3-viz-card">
            <h4>近 14 天记忆变化（新增 / 加固）</h4>
            <div class="v3-tr-chart">${trendBars}</div>
          </div>

          <div class="v3-viz-card span2">
            <h4>濒危记忆抢救（点「帮她回想」立刻刷新留存强度）</h4>
            <div class="v3-end-list">${endHtml}</div>
          </div>
        </div>
      `;

      drawer.querySelectorAll('.v3-reinforce-btn').forEach((b) => {
        b.addEventListener('click', async () => {
          b.disabled = true;
          b.textContent = '加固中…';
          const r = await (await fetch('/api/memory/reinforce', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: Number(b.dataset.id) }),
          })).json();
          if (r.ok) {
            b.textContent = '已点亮 ✓';
            setTimeout(() => loadMemoryAnalytics(drawer), 600);
          } else {
            b.textContent = '失败';
            b.disabled = false;
          }
        });
      });
    } catch (e) {
      drawer.innerHTML = `<div class="v3-vp-empty">测算失败：${esc(e.message)}</div>`;
    }
  }

  window.V3Bridge = {
    open: openBridge,
    close: closeBridge,
    isOpen: () => bridgeOpen,
    refresh: refreshTopStatus,
  };

  window.addEventListener('DOMContentLoaded', () => {
    mountTopBridgeAndPet();
    mountMemoryViz();
  });
})();
