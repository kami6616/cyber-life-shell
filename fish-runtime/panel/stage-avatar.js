/* 通用赛博舞台形象桥（Cyber-Life Shell）
 * 三档自动适配，开箱零 404：
 *   1) panel/model/ 下存在任意 *.model3.json -> 自动拉起 PIXI + Live2D Cubism 4 渲染与视线跟随
 *   2) panel/ 下存在 avatar.png 或 avatar.webp -> 自动渲染带呼吸悬浮与说话光效的透明立绘
 *   3) 纯空壳默认 -> 渲染高颜值全息赛博灵魂核心（情绪变色 + 呼吸环 + 气泡与动作响应）
 */
(function () {
  const herEl = document.getElementById('her');
  const bubbleEl = document.getElementById('her-bubble');
  const brandEl = document.getElementById('brand-name');
  if (!herEl) return;

  // ── 统一头顶气泡控制器 ──
  let bubbleTimer = null;
  const HerBubble = {
    say(text, ms = 4200, opts = {}) {
      if (!bubbleEl) return;
      clearTimeout(bubbleTimer);
      const t = String(text || '').trim();
      if (!t) {
        bubbleEl.classList.remove('on');
        bubbleEl.innerHTML = '';
        return;
      }
      bubbleEl.innerHTML = '';
      const span = document.createElement('span');
      span.textContent = t;
      bubbleEl.appendChild(span);
      if (opts && opts.tailLabel) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hb-tail';
        btn.textContent = opts.tailLabel;
        btn.style.cssText = 'margin-left:8px;padding:2px 8px;border-radius:999px;border:1px solid rgba(120,210,255,.5);background:rgba(40,110,180,.35);color:#e6f6ff;cursor:pointer;font-size:12px;';
        btn.onclick = () => { if (typeof opts.onClick === 'function') opts.onClick(); };
        bubbleEl.appendChild(btn);
      }
      bubbleEl.classList.add('on');
      if (ms > 0) {
        bubbleTimer = setTimeout(() => {
          bubbleEl.classList.remove('on');
        }, ms);
      }
    }
  };
  window.HerBubble = HerBubble;

  // ── 注入通用舞台微动画样式 ──
  const style = document.createElement('style');
  style.textContent = `
    .cyber-avatar-wrap { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; pointer-events:none; transition:transform .35s cubic-bezier(.22,1,.36,1), filter .35s ease; }
    .cyber-avatar-img { max-height:84%; max-width:86%; object-fit:contain; filter:drop-shadow(0 16px 36px rgba(38,142,255,.22)); animation:cyberFloat 4.6s ease-in-out infinite; pointer-events:auto; cursor:pointer; }
    .cyber-holo { width:260px; height:260px; display:flex; align-items:center; justify-content:center; position:relative; pointer-events:auto; cursor:pointer; animation:cyberFloat 4.2s ease-in-out infinite; }
    .cyber-holo-ring { position:absolute; inset:14px; border-radius:50%; border:1.5px solid rgba(110,210,255,.35); box-shadow:0 0 36px rgba(72,175,255,.18) inset, 0 0 28px rgba(72,175,255,.22); animation:cyberSpin 18s linear infinite; }
    .cyber-holo-ring.r2 { inset:36px; border-style:dashed; border-color:rgba(165,140,255,.45); animation:cyberSpinRev 12s linear infinite; }
    .cyber-holo-core { width:112px; height:112px; border-radius:50%; background:radial-gradient(circle at 35% 30%, rgba(165,235,255,.95), rgba(66,145,255,.65) 55%, rgba(28,55,115,.25) 100%); box-shadow:0 0 42px rgba(96,196,255,.55); display:flex; align-items:center; justify-content:center; color:#061224; font-weight:700; font-size:18px; letter-spacing:2px; transition:all .35s ease; }
    .cyber-holo-hint { margin-top:18px; font-size:12px; color:rgba(186,216,255,.62); letter-spacing:.5px; text-align:center; line-height:1.7; }
    .cyber-holo-hint code { padding:1px 6px; border-radius:6px; background:rgba(110,180,255,.12); color:#a7dcff; font-family:ui-monospace,Consolas,monospace; }
    .cyber-avatar-wrap.bounce { transform:translateY(-14px) scale(1.04); }
    .cyber-avatar-wrap.blush .cyber-holo-core { background:radial-gradient(circle at 35% 30%, #ffd4e5, #ff7eb3 60%, rgba(180,45,100,.25)); box-shadow:0 0 46px rgba(255,126,179,.65); }
    .cyber-avatar-wrap.angry .cyber-holo-core { background:radial-gradient(circle at 35% 30%, #ffe0c2, #ff6b6b 60%, rgba(160,30,30,.25)); box-shadow:0 0 46px rgba(255,95,95,.65); }
    .cyber-avatar-wrap.sleep .cyber-holo-core { opacity:.55; transform:scale(.92); }
    @keyframes cyberFloat { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-9px); } }
    @keyframes cyberSpin { from { transform:rotate(0deg); } to { transform:rotate(360deg); } }
    @keyframes cyberSpinRev { from { transform:rotate(360deg); } to { transform:rotate(0deg); } }
  `;
  document.head.appendChild(style);

  let wrapEl = null;
  let l2dModel = null;
  let agentName = '赛博生命';

  function pulseBounce(cls = '') {
    if (!wrapEl) return;
    wrapEl.classList.remove('bounce', 'blush', 'angry');
    void wrapEl.offsetWidth;
    wrapEl.classList.add('bounce');
    if (cls) wrapEl.classList.add(cls);
    setTimeout(() => wrapEl && wrapEl.classList.remove('bounce'), 420);
  }

  function applyCue(cueStr = '') {
    const s = String(cueStr || '');
    if (/恢复|站直|正视/.test(s)) {
      if (wrapEl) wrapEl.classList.remove('blush', 'angry', 'sleep');
      return;
    }
    if (/脸红|羞|撒娇|开心|笑|得意/.test(s)) pulseBounce('blush');
    else if (/生气|黑脸|皱眉|抓狂/.test(s)) pulseBounce('angry');
    else pulseBounce('');
  }

  // ── 对齐 app.js 与后端 /api/model 的全部控制接口 ──
  const HerLive2D = {
    face: { reset() { if (wrapEl) wrapEl.classList.remove('blush', 'angry', 'sleep'); } },
    bubble(t, ms) { HerBubble.say(t, ms); },
    cue(c) { applyCue(c); },
    act(a) { if (a === 'stand') HerLive2D.face.reset(); else pulseBounce(); },
    skit(name) { pulseBounce('blush'); HerBubble.say(`♪ 正在表演：${name || '小剧场'}`, 3500); },
    ops(op = {}) {
      if (!op || typeof op !== 'object') return;
      if (op.say) HerBubble.say(op.say, 4800);
      if (op.cue) applyCue(op.cue);
      if (op.skit) HerLive2D.skit(op.skit);
    },
    update(snap) {
      if (!snap) return;
      const asleep = snap.sleep && snap.sleep.asleep;
      if (wrapEl) wrapEl.classList.toggle('sleep', !!asleep);
    }
  };
  window.HerLive2D = HerLive2D;

  // 轮询 /api/model 执行后端 model_ctl 推过来的动作和气泡
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch('/api/model', { cache: 'no-store' });
      const d = await r.json();
      const q = Array.isArray(d) ? d : (Array.isArray(d && d.ops) ? d.ops : []);
      for (const op of q) HerLive2D.ops(op);
    } catch {}
  }, 1600);

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = src;
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }

  async function mountLive2D(modelUrl) {
    try {
      await loadScript('/live2dcubismcore.min.js');
      await loadScript('/pixi.min.js');
      await loadScript('/pixi-live2d-display-cubism4.min.js');
      const app = new window.PIXI.Application({
        backgroundAlpha: 0,
        resizeTo: herEl,
        antialias: true,
        autoDensity: true,
        resolution: Math.min(2, window.devicePixelRatio || 1),
      });
      herEl.innerHTML = '';
      herEl.appendChild(app.view);
      const model = await window.PIXI.live2d.Live2DModel.from(modelUrl);
      l2dModel = model;
      const fit = () => {
        const w = herEl.clientWidth || 420;
        const h = herEl.clientHeight || 600;
        const sc = Math.min((w * 0.88) / (model.internalModel.width || 1000), (h * 0.92) / (model.internalModel.height || 1200));
        model.scale.set(sc);
        model.anchor.set(0.5, 0.5);
        model.position.set(w / 2, h * 0.52);
      };
      fit();
      window.addEventListener('resize', fit);
      app.stage.addChild(model);
      model.on('hit', () => HerBubble.say('嗯？戳我干嘛~', 2800));
      return true;
    } catch (e) {
      console.warn('[stage-avatar] Live2D 加载失败，回退全息核心:', e);
      return false;
    }
  }

  function mountImage(imgUrl) {
    herEl.innerHTML = '';
    wrapEl = document.createElement('div');
    wrapEl.className = 'cyber-avatar-wrap';
    const img = document.createElement('img');
    img.src = imgUrl;
    img.alt = agentName;
    img.className = 'cyber-avatar-img';
    img.onclick = () => { pulseBounce('blush'); HerBubble.say('我在呢，怎么啦？', 3000); };
    wrapEl.appendChild(img);
    herEl.appendChild(wrapEl);
  }

  function mountHologram() {
    herEl.innerHTML = '';
    wrapEl = document.createElement('div');
    wrapEl.className = 'cyber-avatar-wrap';
    wrapEl.innerHTML = `
      <div class="cyber-holo" title="点一下互动">
        <div class="cyber-holo-ring"></div>
        <div class="cyber-holo-ring r2"></div>
        <div class="cyber-holo-core">${agentName.slice(0, 4)}</div>
      </div>
      <div class="cyber-holo-hint">
        灵魂空壳运行中 · 随时可挂载你的专属形象<br>
        放入 <code>panel/model/*.model3.json</code>（Live2D）或 <code>panel/avatar.png</code>（立绘）刷新即显
      </div>
    `;
    wrapEl.querySelector('.cyber-holo').onclick = () => {
      pulseBounce('blush');
      HerBubble.say('躯壳在线，随时可以跟我说话！', 3200);
    };
    herEl.appendChild(wrapEl);
  }

  async function init() {
    try {
      const r = await fetch('/api/avatar-info', { cache: 'no-store' });
      const info = await r.json();
      if (info && info.agentName) {
        agentName = info.agentName;
        if (brandEl) brandEl.textContent = agentName;
        document.title = `${agentName} · Cyber-Life Shell`;
      }
      if (info.kind === 'live2d' && info.url) {
        const ok = await mountLive2D(info.url);
        if (ok) return;
      }
      if (info.kind === 'image' && info.url) {
        mountImage(info.url);
        return;
      }
    } catch {}
    mountHologram();
  }

  init();
})();
