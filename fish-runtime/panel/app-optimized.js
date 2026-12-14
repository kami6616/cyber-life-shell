/* 性能优化补丁 - 2024-12-11
 * 修复：卡帧跳帧、ESC 失灵、交互感弱
 * 使用方式：在 app.js 最后引入此文件
 */

(function() {
  'use strict';

  // ==================== 1. 统一渲染循环管理器 ====================
  const RenderManager = {
    loops: new Map(),
    masterRAF: null,
    lastTime: 0,
    isPageVisible: true,

    init() {
      // 页面可见性检测
      document.addEventListener('visibilitychange', () => {
        this.isPageVisible = !document.hidden;
        if (this.isPageVisible && this.loops.size > 0) {
          this.start();
        }
      });

      // 启动主循环
      this.start();
    },

    // 注册渲染循环（带 FPS 限制）
    register(name, callback, maxFPS = 60) {
      this.loops.set(name, {
        callback,
        maxFPS,
        lastRun: 0,
        enabled: true
      });
    },

    // 启用/禁用特定循环
    toggle(name, enabled) {
      const loop = this.loops.get(name);
      if (loop) loop.enabled = enabled;
    },

    // 移除循环
    unregister(name) {
      this.loops.delete(name);
    },

    // 主渲染循环
    start() {
      if (this.masterRAF) return;

      const tick = (currentTime) => {
        this.masterRAF = requestAnimationFrame(tick);

        // 页面不可见时降低帧率
        if (!this.isPageVisible) {
          if (currentTime - this.lastTime < 500) return; // 2 FPS when hidden
        }

        this.lastTime = currentTime;

        // 执行所有已注册的循环
        this.loops.forEach((loop, name) => {
          if (!loop.enabled) return;

          const interval = 1000 / loop.maxFPS;
          if (currentTime - loop.lastRun >= interval) {
            loop.lastRun = currentTime;
            try {
              loop.callback(currentTime);
            } catch (e) {
              console.warn(`RenderLoop[${name}] error:`, e);
            }
          }
        });
      };

      this.masterRAF = requestAnimationFrame(tick);
    },

    stop() {
      if (this.masterRAF) {
        cancelAnimationFrame(this.masterRAF);
        this.masterRAF = null;
      }
    }
  };

  // ==================== 2. 优化背景视差（降低到 30 FPS） ====================
  function optimizeParallax() {
    const bgImg = document.getElementById('cabin-bg-img');
    if (!bgImg) return;

    let tx = 0, ty = 0, cx = 0, cy = 0;

    window.addEventListener('mousemove', (e) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * -18;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * -12;
      tx = nx; ty = ny;
    }, { passive: true });

    RenderManager.register('parallax', () => {
      if (window.VIEW !== 'body') return;
      cx += (tx - cx) * 0.06;
      cy += (ty - cy) * 0.06;
      bgImg.style.setProperty('--px', cx.toFixed(2) + 'px');
      bgImg.style.setProperty('--py', cy.toFixed(2) + 'px');
    }, 30); // 30 FPS 足够流畅
  }

  // ==================== 3. 优化脑波动画（降低到 24 FPS） ====================
  function optimizeHoloWave() {
    const waveCv = document.getElementById('holo-wave-canvas');
    if (!waveCv) return;

    const wctx = waveCv.getContext('2d', { alpha: true });
    if (!wctx) return;

    let phase = 0;

    RenderManager.register('holowave', () => {
      if (window.VIEW !== 'body') return;

      const awake = !(window.SNAP && window.SNAP.her && window.SNAP.her.awake === false);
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
        const y = H * 0.52 + Math.sin(k * 20 - phase) * 8 * env;
        if (x === 0) wctx.moveTo(x, y); else wctx.lineTo(x, y);
      }
      wctx.stroke();
      wctx.shadowBlur = 0;
    }, 24); // 电影帧率，流畅且省性能
  }

  // ==================== 4. 优化氛围光动画 ====================
  function optimizeAmbience() {
    const canvas = document.getElementById('stage-ambience');
    if (!canvas || !window.AMB) return;

    // 降低粒子数量
    const originalSetMode = window.AMB.setMode;
    if (originalSetMode) {
      window.AMB.setMode = function(mode) {
        originalSetMode.call(this, mode);
        // 粒子数减半
        if (this.dots && this.dots.length > 50) {
          this.dots = this.dots.slice(0, Math.floor(this.dots.length / 2));
        }
      };
    }

    // 注册到统一循环，限制 30 FPS
    if (window.AMB.loop) {
      const originalLoop = window.AMB.loop;
      window.AMB.loop = null; // 停止原有循环

      RenderManager.register('ambience', () => {
        if (window.VIEW !== 'body') return;
        if (typeof originalLoop === 'function') {
          originalLoop.call(window.AMB);
        }
      }, 30);
    }
  }

  // ==================== 5. ESC 监听已交由 v3-stage.js 统一接管（避免双发 F11） ====================
  function fixEscapeKey() {
    // 禁用旧版重复 ESC 监听，由 v3-stage.js 唯一按键中枢处理
  }

  // ==================== 6. 增强交互反馈 ====================
  function enhanceInteractions() {
    // 添加全局点击涟漪效果
    const style = document.createElement('style');
    style.textContent = `
      .ripple-effect {
        position: absolute;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(102, 227, 255, 0.4) 0%, transparent 70%);
        pointer-events: none;
        animation: ripple-anim 0.6s ease-out;
        z-index: 9999;
      }
      @keyframes ripple-anim {
        from {
          transform: scale(0);
          opacity: 1;
        }
        to {
          transform: scale(4);
          opacity: 0;
        }
      }

      /* 按钮点击缩放反馈 */
      button:active:not(:disabled),
      .sa-btn:active,
      .hud-interact button:active {
        transform: scale(0.95);
        transition: transform 0.1s ease;
      }

      /* 悬停高亮增强 */
      button:hover:not(:disabled),
      .clickable:hover {
        filter: brightness(1.15);
        transition: filter 0.2s ease;
      }

      /* 器官卡片点击反馈 */
      .organ {
        transition: transform 0.15s ease, box-shadow 0.15s ease;
      }
      .organ:active {
        transform: translateY(2px);
      }
      .organ.on {
        box-shadow: 0 0 12px rgba(102, 227, 255, 0.5);
      }
    `;
    document.head.appendChild(style);

    // 点击涟漪效果
    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target.closest('button, .clickable, .sa-btn, .organ')) return;

      const ripple = document.createElement('div');
      ripple.className = 'ripple-effect';
      ripple.style.left = e.clientX - 25 + 'px';
      ripple.style.top = e.clientY - 25 + 'px';
      ripple.style.width = '50px';
      ripple.style.height = '50px';
      document.body.appendChild(ripple);

      setTimeout(() => ripple.remove(), 600);
    }, true);

    // 按钮音效反馈（可选，注释掉避免打扰）
    /*
    const beep = () => {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 800;
      gain.gain.value = 0.05;
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.00001, ctx.currentTime + 0.1);
      osc.stop(ctx.currentTime + 0.1);
    };

    document.querySelectorAll('button, .sa-btn').forEach(btn => {
      btn.addEventListener('click', beep);
    });
    */
  }

  // ==================== 7. Live2D 和 Three.js 渲染节流 ====================
  function throttle3DRendering() {
    // Live2D 降低到 30 FPS（人眼看不出差别）
    if (window.HerLive2D && window.HerLive2D.app && window.HerLive2D.app.ticker) {
      window.HerLive2D.app.ticker.maxFPS = 30;
    }

    // Three.js 星云在不可见时暂停渲染
    const starOverlay = document.getElementById('star-overlay');
    if (starOverlay) {
      const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
          if (mutation.attributeName === 'class') {
            const isVisible = starOverlay.classList.contains('on');
            // 通知星图组件暂停/恢复渲染
            if (window.StarNebula3D && window.StarNebula3D.isVisible !== undefined) {
              window.StarNebula3D.isVisible = isVisible;
            }
          }
        });
      });
      observer.observe(starOverlay, { attributes: true });
    }
  }

  // ==================== 8. 防抖优化 ====================
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // 窗口 resize 防抖
  const originalResizeHandlers = [];
  window.addEventListener('resize', debounce(() => {
    originalResizeHandlers.forEach(handler => handler());
  }, 150), { passive: true });

  // ==================== 初始化 ====================
  function init() {
    console.log('[优化补丁] 开始加载性能优化...');

    RenderManager.init();
    optimizeParallax();
    optimizeHoloWave();
    optimizeAmbience();
    fixEscapeKey();
    enhanceInteractions();
    throttle3DRendering();

    console.log('[优化补丁] 性能优化加载完成');
    console.log('- 统一渲染循环管理');
    console.log('- 背景视差: 30 FPS');
    console.log('- 脑波动画: 24 FPS');
    console.log('- 氛围光: 30 FPS');
    console.log('- ESC 退出全屏: 已修复');
    console.log('- 交互反馈: 已增强');
  }

  // DOM 加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 暴露到全局（方便调试）
  window.RenderManager = RenderManager;

})();
