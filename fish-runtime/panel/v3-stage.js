/**
 * V3 统一交互中枢 + Shift 清屏 + 全视口无框 Live2D 穿透 + 活体数据驱动动效（v3-stage.js）
 */
(function () {
  let lastEscAt = 0;
  let shiftDownAlone = false;
  let cleanMode = false;
  let lastSnap = null;
  let prevDayFires = -1;

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function setCleanMode(on) {
    cleanMode = typeof on === 'boolean' ? on : !cleanMode;
    document.body.classList.toggle('v3-clean-mode', cleanMode);
    let badge = document.getElementById('v3-clean-badge');
    if (!badge) {
      badge = document.createElement('button');
      badge.id = 'v3-clean-badge';
      badge.type = 'button';
      badge.className = 'v3-clean-badge';
      badge.innerHTML = '<span>纯净互动中</span><em>按 Shift 或点此恢复</em>';
      badge.addEventListener('click', () => setCleanMode(false));
      document.body.appendChild(badge);
    }
    badge.classList.toggle('on', cleanMode);
    window.V3FloatChat?.syncVisibility?.();
  }

  function closeTopmostOverlay() {
    const lb = document.getElementById('ph-lightbox');
    if (lb && lb.classList.contains('on')) {
      lb.classList.remove('on');
      return true;
    }
    if (window.V3Bridge?.isOpen?.()) {
      window.V3Bridge.close();
      return true;
    }
    if (window.V3FloatChat?.isOpen?.()) {
      window.V3FloatChat.close();
      return true;
    }
    if (window.V3Vault?.isOpen?.()) {
      window.V3Vault.close();
      return true;
    }
    const starOv = document.getElementById('star-overlay');
    if (starOv && starOv.classList.contains('on')) {
      if (window.StarNebula3D?.hide) window.StarNebula3D.hide();
      starOv.classList.remove('on');
      window.V3FloatChat?.syncVisibility?.();
      return true;
    }
    const archDrawer = document.getElementById('hud-arch-drawer');
    const feedDrawer = document.getElementById('hud-feed-drawer');
    const chatDrawer = document.getElementById('chat-drawer');
    const modelBar = document.getElementById('model-bar');
    let closed = false;
    if (archDrawer && archDrawer.classList.contains('open')) {
      window.openArchDrawer ? window.openArchDrawer(false) : archDrawer.classList.remove('open');
      closed = true;
    }
    if (feedDrawer && feedDrawer.classList.contains('open')) {
      feedDrawer.classList.remove('open');
      closed = true;
    }
    if (chatDrawer && chatDrawer.classList.contains('open')) {
      chatDrawer.classList.remove('open');
      closed = true;
    }
    if (modelBar && !modelBar.classList.contains('folded')) {
      modelBar.classList.add('folded');
      const fb = modelBar.querySelector('.hc-fold');
      if (fb) fb.textContent = '▾';
      closed = true;
    }
    if (cleanMode) {
      setCleanMode(false);
      closed = true;
    }
    return closed;
  }

  function exitFullscreenOnce() {
    const now = Date.now();
    if (now - lastEscAt < 450) return;
    lastEscAt = now;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }
    const isWindowFs = window.innerHeight >= screen.height - 4 && window.innerWidth >= screen.width - 4;
    if (isWindowFs) {
      fetch('/api/toggle-fullscreen', { method: 'POST' }).catch(() => {
        fetch('http://127.0.0.1:7899/api/toggle-fullscreen', { method: 'POST' }).catch(() => {});
      });
    }
  }

  // 唯一全局按键中枢（捕获阶段，优先级最高，彻底杜绝 ESC 双发）
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Shift') {
      if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !isTypingTarget(e.target)) {
        shiftDownAlone = true;
      }
      return;
    }
    shiftDownAlone = false;

    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) window.V3Vault?.toggleWheel?.();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (closeTopmostOverlay()) return;
      exitFullscreenOnce();
    }
  }, true);

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Shift' && shiftDownAlone) {
      shiftDownAlone = false;
      if (!isTypingTarget(document.activeElement) && document.body.dataset.activeView !== 'phone') {
        const starOn = document.getElementById('star-overlay')?.classList.contains('on');
        if (!starOn && !window.V3Vault?.isOpen?.() && !window.V3Bridge?.isOpen?.()) {
          setCleanMode();
        }
      }
    }
  }, true);

  // ── 活体数据驱动引擎（脑波真实状态响应 + 体征色温呼吸 + 电位脉冲） ──
  function startLivingWave() {
    const cv = document.getElementById('holo-wave-canvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    let phase = 0;

    function draw() {
      const w = cv.width, h = cv.height;
      ctx.clearRect(0, 0, w, h);

      const awake = lastSnap?.her?.awake !== false;
      const mood = Number(lastSnap?.her?.mood?.score ?? 62);
      const strain = Number(lastSnap?.feel?.strain ?? 0.2);
      const doing = Boolean(lastSnap?.her?.doing && (lastSnap.her.doing.topic || lastSnap.her.doing.kind));
      const thinking = Boolean(document.querySelector('.her-dialog.sending')) ||
        /想|看图/.test(document.getElementById('hd-mine')?.textContent || '');

      const speed = !awake ? 0.018 : thinking ? 0.14 : doing ? 0.095 : (0.045 + strain * 0.07);
      const amp = !awake ? 3.5 : thinking ? 12.5 : doing ? 9.5 : (5.5 + (mood / 100) * 4.5 + strain * 4.5);
      const freq = !awake ? 0.022 : thinking ? 0.068 : doing ? 0.052 : 0.036;
      phase += speed;

      // 背景微弱标尺中线
      ctx.strokeStyle = 'rgba(116, 220, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      // 双层活体脑波
      const tracks = [
        { k: 1.0, pOff: 0, color: thinking ? '#78f2ff' : (!awake ? '#5e88b8' : '#66e3ff'), width: 1.8, alpha: 0.92 },
        { k: 0.58, pOff: 1.7, color: mood < 42 ? '#f6a94e' : '#85a6ff', width: 1.2, alpha: 0.52 },
      ];
      for (const tr of tracks) {
        ctx.save();
        ctx.globalAlpha = tr.alpha;
        ctx.strokeStyle = tr.color;
        ctx.lineWidth = tr.width;
        ctx.shadowColor = tr.color;
        ctx.shadowBlur = thinking ? 10 : 5;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const env = Math.sin((x / w) * Math.PI);
          const y = h / 2 +
            Math.sin(x * freq + phase + tr.pOff) * amp * tr.k * env +
            Math.sin(x * freq * 2.3 - phase * 1.4) * (amp * 0.28 * tr.k) * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 更新全息卡片实时态标
      const liveTag = document.querySelector('#hud-holo-scan .holo-live');
      if (liveTag) {
        liveTag.innerHTML = '<i></i>' + (!awake ? '深睡慢波' : thinking ? '活跃运算' : '实时监测');
        liveTag.classList.toggle('active-spike', thinking);
      }

      if (!document.hidden) requestAnimationFrame(draw);
      else setTimeout(() => requestAnimationFrame(draw), 500);
    }
    requestAnimationFrame(draw);
  }

  function syncLivingVitals(snap) {
    if (!snap || !snap.her) return;
    lastSnap = snap;
    const pot = snap.potential || {};
    const dayFires = Number(pot.dayFires || 0);
    if (prevDayFires >= 0 && dayFires > prevDayFires) {
      // 检测到真实放电：给神经电位卡片触发一次脉冲光波
      const potCard = document.querySelector('#organs [data-id="potential"]');
      if (potCard) {
        potCard.classList.remove('v3-fire-pulse');
        void potCard.offsetWidth;
        potCard.classList.add('v3-fire-pulse');
      }
    }
    prevDayFires = dayFires;

    // 根据体征给页面挂动态呼吸等级（驱动 LED 流光速率与色温）
    const mental = Number(snap.her.vital?.mental ?? 80);
    const body = Number(snap.her.vital?.body ?? 80);
    const mood = Number(snap.her.mood?.score ?? 60);
    const tier = Math.min(mental, body) < 35 ? 'low' : mood >= 72 ? 'high' : 'normal';
    document.body.dataset.vitalState = tier;
    document.body.dataset.awake = snap.her.awake === false ? 'sleep' : 'wake';
  }

  async function pollLivingSnap() {
    try {
      const r = await fetch('/api/snapshot', { cache: 'no-store' });
      if (r.ok) syncLivingVitals(await r.json());
    } catch {}
    setTimeout(pollLivingSnap, 4500);
  }

  // 监听面板视角切换，增加平滑转场类并同步右下角悬浮聊天球
  function enhanceViewTransitions() {
    const viewButtons = document.querySelectorAll('.tabs button[data-view]');
    viewButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (cleanMode) setCleanMode(false);
        const target = btn.dataset.view;
        const el = document.getElementById('view-' + target);
        if (el) {
          el.classList.remove('v3-view-enter');
          void el.offsetWidth;
          el.classList.add('v3-view-enter');
        }
        setTimeout(() => window.V3FloatChat?.syncVisibility?.(), 40);
      });
    });

    // 监听全息脑波卡片点击进入全屏星图
    const holo = document.getElementById('hud-holo-scan');
    if (holo) {
      holo.addEventListener('click', () => {
        setTimeout(() => window.V3FloatChat?.syncVisibility?.(), 60);
      });
    }
  }

  window.V3Stage = {
    setCleanMode,
    isCleanMode: () => cleanMode,
    closeTopmostOverlay,
    syncLivingVitals,
  };

  window.addEventListener('DOMContentLoaded', () => {
    startLivingWave();
    pollLivingSnap();
    enhanceViewTransitions();
    document.addEventListener('contextmenu', (e) => {
      if (!e.target || !e.target.closest('input, textarea')) e.preventDefault();
    });
  });
})();
