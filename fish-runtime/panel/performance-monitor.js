/* 性能监控面板 - 显示实时 FPS 和优化状态
 * 按 Ctrl+Shift+P 切换显示/隐藏
 */

(function() {
  'use strict';

  let visible = false;
  let panel = null;
  let stats = {
    fps: 0,
    frameTime: 0,
    renderLoops: 0,
    lastFrameTime: performance.now()
  };

  function createPanel() {
    panel = document.createElement('div');
    panel.id = 'perf-monitor';
    panel.innerHTML = `
      <div class="pm-header">性能监控 <button id="pm-close">✕</button></div>
      <div class="pm-body">
        <div class="pm-row">
          <span class="pm-label">FPS</span>
          <span class="pm-value" id="pm-fps">60</span>
        </div>
        <div class="pm-row">
          <span class="pm-label">帧耗时</span>
          <span class="pm-value" id="pm-frame">16ms</span>
        </div>
        <div class="pm-row">
          <span class="pm-label">渲染循环</span>
          <span class="pm-value" id="pm-loops">0</span>
        </div>
        <div class="pm-row">
          <span class="pm-label">页面可见</span>
          <span class="pm-value" id="pm-visible">是</span>
        </div>
        <div class="pm-status">
          <div id="pm-status-live2d">Live2D: <span>30 FPS</span></div>
          <div id="pm-status-star">星云: <span>未激活</span></div>
          <div id="pm-status-amb">氛围光: <span>30 FPS</span></div>
        </div>
      </div>
    `;

    const style = document.createElement('style');
    style.textContent = `
      #perf-monitor {
        position: fixed;
        top: 80px;
        right: 20px;
        width: 240px;
        background: rgba(10, 15, 30, 0.95);
        border: 1px solid rgba(102, 227, 255, 0.3);
        border-radius: 8px;
        font-family: 'Consolas', 'Monaco', monospace;
        font-size: 13px;
        color: #66e3ff;
        z-index: 99999;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(10px);
        display: none;
      }
      #perf-monitor.visible {
        display: block;
      }
      .pm-header {
        padding: 10px 12px;
        background: rgba(102, 227, 255, 0.1);
        border-bottom: 1px solid rgba(102, 227, 255, 0.2);
        font-weight: bold;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      #pm-close {
        background: none;
        border: none;
        color: #66e3ff;
        cursor: pointer;
        font-size: 16px;
        padding: 0;
        line-height: 1;
      }
      #pm-close:hover {
        color: #fff;
      }
      .pm-body {
        padding: 12px;
      }
      .pm-row {
        display: flex;
        justify-content: space-between;
        margin-bottom: 8px;
        padding: 6px 8px;
        background: rgba(102, 227, 255, 0.05);
        border-radius: 4px;
      }
      .pm-label {
        color: #8adaff;
      }
      .pm-value {
        font-weight: bold;
        color: #66e3ff;
      }
      .pm-value.good {
        color: #5eff8a;
      }
      .pm-value.warn {
        color: #ffb347;
      }
      .pm-value.bad {
        color: #ff6b6b;
      }
      .pm-status {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid rgba(102, 227, 255, 0.2);
        font-size: 11px;
      }
      .pm-status > div {
        margin-bottom: 6px;
        padding: 4px;
        background: rgba(102, 227, 255, 0.05);
        border-radius: 3px;
      }
      .pm-status span {
        color: #5eff8a;
        font-weight: bold;
      }
    `;
    document.head.appendChild(style);
    document.body.appendChild(panel);

    document.getElementById('pm-close').addEventListener('click', hide);
  }

  function updateStats() {
    if (!panel || !visible) return;

    const now = performance.now();
    const delta = now - stats.lastFrameTime;
    stats.lastFrameTime = now;

    // 平滑 FPS 计算
    stats.fps = Math.round(1000 / delta);
    stats.frameTime = delta.toFixed(1);

    // 更新显示
    const fpsEl = document.getElementById('pm-fps');
    const frameEl = document.getElementById('pm-frame');
    const loopsEl = document.getElementById('pm-loops');
    const visibleEl = document.getElementById('pm-visible');

    if (fpsEl) {
      fpsEl.textContent = stats.fps;
      fpsEl.className = 'pm-value ' +
        (stats.fps >= 50 ? 'good' : stats.fps >= 30 ? 'warn' : 'bad');
    }

    if (frameEl) {
      frameEl.textContent = stats.frameTime + 'ms';
      frameEl.className = 'pm-value ' +
        (delta <= 20 ? 'good' : delta <= 33 ? 'warn' : 'bad');
    }

    if (loopsEl) {
      const loops = window.RenderManager?.loops?.size || 0;
      loopsEl.textContent = loops;
    }

    if (visibleEl) {
      visibleEl.textContent = document.hidden ? '否' : '是';
      visibleEl.className = 'pm-value ' + (document.hidden ? 'warn' : 'good');
    }

    // 更新各模块状态
    const starEl = document.getElementById('pm-status-star');
    if (starEl) {
      const starActive = window.StarNebula3D?.isVisible;
      starEl.querySelector('span').textContent = starActive ? '45 FPS' : '未激活';
      starEl.querySelector('span').style.color = starActive ? '#5eff8a' : '#8adaff';
    }

    requestAnimationFrame(updateStats);
  }

  function show() {
    if (!panel) createPanel();
    visible = true;
    panel.classList.add('visible');
    updateStats();
  }

  function hide() {
    visible = false;
    if (panel) panel.classList.remove('visible');
  }

  function toggle() {
    visible ? hide() : show();
  }

  // 快捷键：Ctrl+Shift+P
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key === 'P') {
      e.preventDefault();
      toggle();
    }
  });

  // 暴露到全局
  window.PerfMonitor = { show, hide, toggle };

  console.log('[性能监控] 已加载。按 Ctrl+Shift+P 切换显示。');
})();
