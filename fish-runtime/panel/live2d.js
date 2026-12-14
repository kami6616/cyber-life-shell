/* Live2D（大肥鱼公皮）接线与桌宠级交互引擎：
   - 渲染管线严格对齐 C:\Users\admin\大肥鱼插件\renderer\main.cpp：
     loadParameters → IDLE/左手/右手三队列 Motion3 + 换装 → saveParameters →
     EyeBlink/Breath → Doll 通道/动画/表情/VTube 映射/眼睑 Lids → 131 组物理 → update → 绕脚底容器变换
   - 鼠标交互严格对齐 PetWindow.Touch.cs + Behavior.cs：
     分区点击（摸头/戳脸/开心/护裙/震惊/心虚/5连击挨打）、左键拖拽双级弹簧惯性与头晕/落地、右键实时摸头与摸后融化
   - 保持三种体型（全身/小只/Q版）统一落脚在底部对话框上沿，气泡自动贴合真实头顶。 */
(function () {
  const BASE = '/live2d/dfy/';
  const MODEL = BASE + 'dfy.model3.json';
  const OUTFIT_KEY = 'her.model.wardrobe2';
  const VIEW_MODE_KEY = 'her.model.viewMode';

  const WARDROBE = [
    { ch: 'dress', name: '裙子', opts: [{ id: 'long', name: '长裙', p: { Clothes1: 0 } }, { id: 'short', name: '短裙', p: { Clothes1: 1 } }] },
    { ch: 'chest', name: '胸口', opts: [{ id: 'close', name: '收口', p: { Clothes3: 0 } }, { id: 'open', name: '敞口', p: { Clothes3: 1 } }] },
    { ch: 'shoe', name: '鞋', opts: [{ id: 'on', name: '穿鞋', p: { Clothes4: 0 } }, { id: 'off', name: '脱鞋', p: { Clothes4: 1 } }] },
    { ch: 'tail', name: '尾巴', opts: [{ id: 'on', name: '带尾巴', p: { Clothes5: 1 } }, { id: 'off', name: '收起', p: { Clothes5: 0 } }] },
    { ch: 'body', name: '体型', opts: [{ id: 'full', name: '全身', p: { Clothes2: 0 } }, { id: 'small', name: '小只', p: { Clothes2: 0.4 } }, { id: 'q', name: 'Q 版', p: { Clothes2: 1 } }] },
  ];

  // 大肥鱼.vtube.json 中的核心映射（input -> [{ output, inLo, inHi, outLo, outHi, smooth }]）
  const VTUBE_MAP = [
    { input: 'FaceAngleX', output: 'AngleX', inLo: -30, inHi: 30, outLo: -30, outHi: 30, smooth: 15 },
    { input: 'FaceAngleY', output: 'AngleY', inLo: -20, inHi: 20, outLo: -30, outHi: 30, smooth: 4 },
    { input: 'FaceAngleZ', output: 'AngleZ', inLo: -30, inHi: 30, outLo: -30, outHi: 30, smooth: 30 },
    { input: 'FaceAngleX', output: 'PositionX', inLo: -30, inHi: 30, outLo: -30, outHi: 30, smooth: 20 },
    { input: 'FaceAngleY', output: 'PositionY', inLo: -30, inHi: 30, outLo: -30, outHi: 30, smooth: 20 },
    { input: 'FaceAngleZ', output: 'PositionZ', inLo: -30, inHi: 30, outLo: -30, outHi: 30, smooth: 20 },
    { input: 'EyeRightX', output: 'ParamEyeBallX', inLo: -0.6, inHi: 0.6, outLo: 1.0, outHi: -1.0, smooth: 8 },
    { input: 'EyeRightY', output: 'ParamEyeBallY', inLo: -0.7, inHi: 0.7, outLo: -1.0, outHi: 1.0, smooth: 8 },
  ];
  const mapState = VTUBE_MAP.map((m) => ({ ...m, value: 0, started: false }));

  let app = null, model = null, host = null, wrap = null, ready = false, loading = false;
  let baseX = 0, baseY = 0, baseScale = 1;
  let talkUntil = 0, lipSync = true, lastSaid = -1, mouth = 0, mouthTarget = 0;
  let ticker = null;
  let lookUnbind = null;
  let noseIdx = -1;
  let sleepingState = false;
  let moodScore = 60, moodStrain = 0;
  let sizeOffsetY = 0, sizeK = 1;
  let lastVisBox = null;
  let viewMode = 'half';
  let camScale = 1, camScaleTarget = 1;
  let camYShift = 0, camYShiftTarget = 0;

  function applyViewModeDom() {
    if (host) host.classList.toggle('view-half', viewMode === 'half');
    const stg = document.querySelector('.stage');
    if (stg) stg.dataset.viewMode = viewMode;
    const btn = document.getElementById('view-mode-btn');
    if (btn) {
      btn.textContent = viewMode === 'half' ? '视角 · 半身' : '视角 · 全身';
      btn.classList.toggle('on', viewMode === 'half');
    }
  }

  function updateHalfTargets() {
    const h = (app && app.screen ? app.screen.height : (host ? host.clientHeight : 720)) || 720;
    const body = wardrobe && wardrobe.body;
    // Q 版不做半身视角，默认都以全身踩在聊天框上方
    if (body === 'q') {
      camScaleTarget = 1.0;
      camYShiftTarget = 0;
      return;
    }
    if (viewMode === 'half') {
      // 大只/小只半身：适度上提并略收倍率，让大腿/袜边自然露在聊天框上方
      if (body === 'small') {
        camScaleTarget = 1.54;
        camYShiftTarget = h * 0.20;
      } else {
        camScaleTarget = 1.62;
        camYShiftTarget = h * 0.24;
      }
    } else {
      // 全身模式：不额外偏移，让 alignOnce() 自动计算脚底对齐聊天框上方
      camScaleTarget = 1.0;
      camYShiftTarget = 0;
    }
  }

  function setViewMode(mode, instant = false) {
    viewMode = mode === 'half' ? 'half' : 'full';
    lss(VIEW_MODE_KEY, viewMode);
    applyViewModeDom();
    // 切换视角只平滑驱动运镜缩放与位移，绝不触发 fit/alignOnce 重算基准，彻底消灭跳动和位置错乱
    updateHalfTargets();
    if (instant) {
      camScale = camScaleTarget;
      camYShift = camYShiftTarget;
    }
    return viewMode;
  }

  function enhanceModelTextures(m) {
    try {
      const im = m && m.internalModel;
      const texs = (im && im.textures) || [];
      for (const tex of texs) {
        const bt = tex && tex.baseTexture;
        if (!bt) continue;
        // 2026-12-11 彻底修复尾巴边缘泛色：
        // 1) 贴图（如 t04.png）透明区域含非零 RGB(223,223,231,0)，强制 ALPHA_MODES.UNPACK 在上传 GPU 时做预乘，
        //    彻底杜绝线性插值把透明区底色混入边缘导致泛灰/泛紫白边；
        // 2) 关闭硬件 Mipmap 避免透明边界色溢；
        if (window.PIXI && window.PIXI.ALPHA_MODES) bt.alphaMode = window.PIXI.ALPHA_MODES.UNPACK;
        if (window.PIXI && window.PIXI.MIPMAP_MODES) bt.mipmap = window.PIXI.MIPMAP_MODES.OFF;
        if (window.PIXI && window.PIXI.SCALE_MODES) bt.scaleMode = window.PIXI.SCALE_MODES.LINEAR;
        if (typeof bt.update === 'function') bt.update();
      }
      // 3) 模型含 49 组 Clipping Mask（4x4 切分），默认 256 缓冲区每块蒙版仅 64x64 像素，
      //    导致大尺寸尾巴(ArtMesh734~738)裁切出的深蓝尾背与高光严重糊边泛色；提升至 2048 (每块 512x512)！
      const r = im && im.renderer;
      if (r && typeof r.setClippingMaskBufferSize === 'function') {
        r.setClippingMaskBufferSize(2048);
        if (r.gl && r._clippingManager && typeof r._clippingManager.setGL === 'function') {
          r._clippingManager.setGL(r.gl);
        }
      }
    } catch (e) {
      console.warn('[live2d] enhanceModelTextures err', e);
    }
  }

  function ls(k, d) { try { return localStorage.getItem(k) || d; } catch { return d; } }
  function lss(k, v) { try { localStorage.setItem(k, v); } catch {} }

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = false;
      s.onload = () => res(true);
      s.onerror = () => rej(new Error('load fail ' + src));
      document.head.appendChild(s);
    });
  }

  async function ensureLibs() {
    if (!window.PIXI) await loadScript('/vendor/pixi.min.js');
    if (!window.Live2DCubismCore) await loadScript('/vendor/live2dcubismcore.min.js');
    if (!(window.PIXI && window.PIXI.live2d)) await loadScript('/vendor/pixi-live2d-display-cubism4.min.js');
    // 2026-12-10 修复动作系统：兜底保证 Motion3 + DollData + Doll 三大核心动作脚本全部加载就绪
    if (!window.Motion3) await loadScript('/motion3.js?v=2');
    if (!window.DOLL_ACTIONS) await loadScript('/doll-data.js?v=2');
    if (!window.Doll) await loadScript('/doll.js?v=2');
    if (window.Doll && typeof window.Doll._index === 'function') window.Doll._index();
    if (window.PIXI && window.PIXI.live2d && window.PIXI.live2d.config) {
      window.PIXI.live2d.config.autoUpdate = false;
    }
  }

  function setParam(id, v, w = 1) {
    try {
      const cm = model && model.internalModel && model.internalModel.coreModel;
      if (!cm) return;
      const idx = cm.getParameterIndex(id);
      if (idx === undefined || idx < 0) return;
      cm.setParameterValueById(id, v, w);
    } catch {}
  }

  function addParam(id, v) {
    try {
      const cm = model && model.internalModel && model.internalModel.coreModel;
      if (!cm) return;
      const idx = cm.getParameterIndex(id);
      if (idx === undefined || idx < 0) return;
      cm.addParameterValueById(id, v);
    } catch {}
  }

  function getParam(id) {
    try {
      const cm = model && model.internalModel && model.internalModel.coreModel;
      if (!cm) return 0;
      const idx = cm.getParameterIndex(id);
      if (idx === undefined || idx < 0) return 0;
      return cm.getParameterValueById(id);
    } catch { return 0; }
  }

  // ---- 视线与呼吸漂移（对齐 main.cpp:508-533） ----
  const look = { x: 0, y: 0, tx: 0, ty: 0, ex: 0, ey: 0, headRate: 10, eyeRate: 10 };
  const dragOff = { x: 0, y: 0 };
  let lookHold = 0;
  const sacc = { x: 0, y: 0, tx: 0, ty: 0, wait: 0 };
  let aliveT = 0, mouseAt = 0, mouseSeen = false;
  let swayTargetX = 0, swayTargetY = 0, swayX = 0, swayY = 0;

  function drift(t, a, b, c) {
    return (Math.sin(t * a) + 0.6 * Math.sin(t * b + 1.3) + 0.3 * Math.sin(t * c + 2.1)) / 1.9;
  }

  function eyePoint() {
    const cv = app && app.renderer ? app.renderer.view : null;
    if (!cv || !model) return null;
    const r = cv.getBoundingClientRect();
    if (!r.width) return null;
    const eyeRatio = wardrobe.body === 'q' ? 0.30 : wardrobe.body === 'small' ? 0.22 : 0.18;
    if (lastVisBox && lastVisBox.heightCss > 20) {
      return {
        x: lastVisBox.centerPage + dragOff.x,
        y: lastVisBox.topPage + lastVisBox.heightCss * eyeRatio + dragOff.y,
        r,
      };
    }
    const k = r.width / (app.renderer.width || 1);
    let b = null;
    try { b = model.getBounds(); } catch {}
    if (!b || !b.height) return { x: r.left + r.width / 2, y: r.top + r.height * 0.3, r };
    return {
      x: r.left + (b.x + b.width * 0.5) * k,
      y: r.top + (b.y + b.height * eyeRatio) * k,
      r,
    };
  }
  window.__eyePoint = () => eyePoint();

  function lookAt(px, py) {
    if (Date.now() - lookHold < 4000) return;
    const e = eyePoint();
    if (!e) return;
    const spanX = 520, spanY = 420;
    look.tx = Math.max(-1, Math.min(1, (px - e.x) / spanX));
    look.ty = Math.max(-1, Math.min(1, (e.y - py) / spanY));
    mouseAt = Date.now();
    mouseSeen = true;
  }

  // ---- 换装 ----
  let wardrobe = { dress: 'long', chest: 'close', shoe: 'on', tail: 'on', body: 'full' };

  function pinWardrobe() {
    for (const g of WARDROBE) {
      const it = g.opts.find((x) => x.id === wardrobe[g.ch]) || g.opts[0];
      for (const k in it.p) setParam(k, it.p[k]);
    }
  }

  function applyWardrobe(save) {
    pinWardrobe();
    if (save) lss(OUTFIT_KEY, JSON.stringify(wardrobe));
    syncMenu();
  }

  function pickWardrobe(ch, id) {
    if (!wardrobe[ch]) return;
    wardrobe[ch] = id;
    applyWardrobe(true);
    if (ch === 'body' || ch === 'dress' || ch === 'shoe' || ch === 'tail') {
      // 换体型或大件服饰时清空旧轮廓缓存，确保半身模式下也能同步重测真实基准落点
      lastVisBox = null;
      if (ready && model && app) {
        alignLeft = 0;
        try {
          pinWardrobe();
          // 同步刷新一次骨骼与顶点（不拖到下一帧），并立即离屏对齐落脚点，彻底消灭切体型瞬间的错位抽帧
          model.update(1);
          alignOnce();
          if (viewMode === 'half') {
            updateHalfTargets();
            camScale = camScaleTarget;
            camYShift = camYShiftTarget;
          }
          app.render();
        } catch {}
        setTimeout(() => { if (ready) needAlign(1); }, 320);
      } else {
        needAlign(2);
        setTimeout(() => { if (ready) needAlign(1); }, 320);
      }
    }
  }

  // ---- 交互状态机：弹簧、摸头、拖拽、头晕、悬停（对齐 PetWindow.Touch.cs + Behavior.cs） ----
  const springs = new Map();
  let springK = 130, springC = 13;
  function aim(id, target, k = 0, c = 0) {
    let sp = springs.get(id);
    if (!sp) { sp = { x: 0, v: 0, target: 0, k: 0, c: 0 }; springs.set(id, sp); }
    sp.target = target;
    sp.k = k;
    sp.c = c;
  }
  function aimed(id) { const sp = springs.get(id); return sp ? sp.x : 0; }
  function aimAllZero() { springs.forEach((sp) => { sp.target = 0; }); }

  function stepSprings(dt) {
    let moving = false;
    const out = {};
    for (const [id, sp] of springs.entries()) {
      const k = sp.k > 0 ? sp.k : springK;
      const c = sp.c > 0 ? sp.c : springC;
      const a = k * (sp.target - sp.x) - c * sp.v;
      sp.v += a * dt;
      sp.x += sp.v * dt;
      if (sp.target === 0 && Math.abs(sp.x) < 0.004 && Math.abs(sp.v) < 0.03) {
        springs.delete(id);
        continue;
      }
      moving = true;
      out[id] = sp.x;
    }
    return { moving, out };
  }

  // 触碰 / 摸头 / 头晕 / 悬停台词（摘自 C:\Users\admin\大肥鱼插件\touch.txt, stroke.txt, dizzy.txt, hover.txt）
  const TOUCH_LINES = {
    '摸头': ['别揉啦，头发都乱啦～', '……再摸一下也可以', '突、突然摸头，太犯规了……', '嘿嘿……好舒服……', '再摸下去，我会当真的哦', '摸了是要给大白饭的哦~'],
    '戳脸': ['戳我脸干嘛！', '脸会戳扁的！', '呜哇！', '别突然戳啊！', '老大你别弄！'],
    '开心': ['想要击掌吗？', '是想和我握手吗？', '耶！', '击掌！老大最棒啦！'],
    '护裙': ['喂……摸哪里呢？', '戳哪里呢？', '想干嘛……', '往哪点呢！'],
    '娇羞': ['那、那里……只有老大可以啦……', '唔……人家会害羞的嘛……', '讨厌啦……心跳得好快……'],
    '震惊': ['尾巴不能碰！', '吓、吓死鱼了'],
    '心虚': ['干、干嘛突然戳我……', '怎…怎么了吗？', '干嘛', '唔……你手好闲哦', '别戳，有点痒……', '阿巴阿巴'],
    '挨打': ['点这么多下干嘛', '谁让你一直点的……', 'token来……'],
    '抚摸头1': ['就摸这么一会吗……', '诶？这就完啦？', '才、才摸了一下下呀……', '老大这么快就收手了……'],
    '抚摸头2': ['手、手别这么快拿开嘛……', '还想再被摸一会儿……', '老大的手一走，头顶都空空的了……', '不要走……再摸摸嘛'],
    '抚摸头3': ['老大……我不想让你的手拿开……', '再摸摸嘛，求你了……', '摸得人家都软了，你要负责的哦……'],
    '抚摸头4': [
      '总感觉……〔慢歪头 笑眼〕脑子变得有点奇怪了~',
      '啊……被摸了这么久，〔瞟一眼〕却觉得还不够呢〔笑眼〕',
      '再这样下去〔嘟嘴 微摇头 ＞＜〕都要被你rua成鱼丸了~',
      '嘿嘿……〔闭眼 大笑 晃头〕嘿嘿嘿……',
      '老大……〔挑一下眉 微笑〕你真有毅力呢♡〔快眨单眼〕',
    ],
    '抚摸头5': ['嘿嘿……〔闭眼 大笑 晃头〕嘿嘿〔-闭眼 笑眼 爱心眼〕嘿……'],
    '头晕中': ['有、有点晕……', '天旋地转的……', '呜，让我缓一缓'],
    '头晕重': ['转、转圈圈……我看到好多个老大……', '晕鱼了……世界在转……', '我的头里有一台洗衣机在转……', '再转下去，我就要变成鱼丸了……'],
  };
  function pickLine(k) {
    const a = TOUCH_LINES[k] || TOUCH_LINES['心虚'];
    return a[Math.floor(Math.random() * a.length)];
  }
  function sayWithCue(raw) {
    if (!raw) return;
    // 支持台词内嵌 〔...〕，像桌宠 Line 一样剥离动作词在气泡只显示纯文字，并按节奏触发动作
    const parts = String(raw).split(/(〔[^〔〕]*〕)/).filter(Boolean);
    const plain = parts.filter((p) => !(p.startsWith('〔') && p.endsWith('〕'))).join('').trim();
    if (plain) bubble(plain, Math.max(2800, plain.length * 190));
    let delay = 0;
    for (const p of parts) {
      if (p.startsWith('〔') && p.endsWith('〕')) {
        const cue = p.slice(1, -1).trim();
        const at = delay;
        setTimeout(() => { if (window.Doll && cue) Doll.cue(cue, { toggle: false }); }, at);
      } else {
        delay += p.length * 110;
      }
    }
  }

  // 分区碰撞判定（对齐 Behavior.Zone + HeadBox）
  function bodyShapeKey() { return wardrobe.body === 'q' ? 'chibi' : wardrobe.body === 'full' ? 'full' : 'small'; }
  function visRect() {
    if (lastVisBox && lastVisBox.heightCss > 20) {
      const w = lastVisBox.widthCss || (lastVisBox.heightCss * 0.52);
      return {
        left: lastVisBox.centerPage - w * 0.5 + dragOff.x,
        top: lastVisBox.topPage + dragOff.y,
        width: w,
        height: lastVisBox.heightCss,
      };
    }
    const r = host ? host.getBoundingClientRect() : { left: 0, top: 0, width: 320, height: 640 };
    return r;
  }
  function headBoxPage() {
    const vr = visRect();
    const sh = bodyShapeKey();
    const cfg = sh === 'chibi' ? { x: 0.5, y: 0.36, rx: 0.38, ry: 0.25 }
      : sh === 'full' ? { x: 0.5, y: 0.21, rx: 0.24, ry: 0.11 }
        : { x: 0.5, y: 0.24, rx: 0.28, ry: 0.13 };
    return {
      hx: vr.left + vr.width * cfg.x,
      hy: vr.top + vr.height * cfg.y,
      rx: Math.max(36, vr.width * cfg.rx),
      ry: Math.max(36, vr.height * cfg.ry),
    };
  }
  function hitZone(px, py) {
    const vr = visRect();
    const nx = (px - vr.left) / Math.max(1, vr.width);
    const ny = (py - vr.top) / Math.max(1, vr.height);
    if (nx < -0.15 || nx > 1.15 || ny < -0.05 || ny > 1.05) return null;
    const sh = bodyShapeKey();
    let zone = 'body';
    if (sh === 'chibi') {
      zone = ny < 0.34 ? 'head' : ny < 0.56 ? (nx > 0.22 && nx < 0.78 ? 'face' : 'head')
        : ny < 0.70 && (nx < 0.36 || nx > 0.64) ? 'hand' : ny < 0.80 ? 'skirt' : 'body';
    } else if (sh === 'full') {
      zone = ny < 0.17 ? 'head' : ny < 0.27 ? (nx > 0.28 && nx < 0.72 ? 'face' : 'head')
        : ny > 0.45 && ny < 0.58 && (nx < 0.28 || nx > 0.72) ? 'hand'
          : ny > 0.42 && ny < 0.60 ? 'skirt'
            : ny >= 0.60 && (nx < 0.36 || nx > 0.64) ? 'tail' : 'body';
    } else {
      zone = ny < 0.16 ? 'head' : ny < 0.29 ? (nx > 0.26 && nx < 0.74 ? 'face' : 'head')
        : ny > 0.48 && ny < 0.62 && (nx < 0.28 || nx > 0.72) ? 'hand'
          : ny > 0.43 && ny < 0.64 ? 'skirt'
            : ny >= 0.64 && (nx < 0.36 || nx > 0.64) ? 'tail' : 'body';
    }
    if (zone === 'tail' && wardrobe.tail === 'off') zone = 'skirt';
    if (zone === 'body' && ny > 0.52 && wardrobe.dress === 'long') zone = 'skirt';
    return { zone, nx, ny, side: nx < 0.5 ? 1 : -1 };
  }

  const touchState = {
    stroking: false,
    strokeLast: null,
    strokeVel: { x: 0, y: 0 },
    strokeTravel: 0,
    strokeMoving: 0,
    strokeHeadTime: 0,
    strokeMaxTime: 0,
    strokeDeepTime: 0,
    strokeSide: 0,
    melted: false,
    melted30: false,
    strokeExps: {},

    dragging: false,
    dragMoved: false,
    dragFrom: null,
    dragLastPos: null,
    dragVel: { x: 0, y: 0 },
    dizzy: 0,
    dizzyAngle: null,
    dizzyOn: false,
    dizzyStart: 0,
    dizzyDur: 0,
    dizzyAmp: 0,

    afterStroke: null,
    afterStrokeAt: 0,
    afterStrokeMelt: false,

    clicks: [],
    skirtPokes: 0,
  };

  function setStrokeFace(sets, exps) {
    touchState.strokeExps = {};
    (exps || []).forEach((e) => { touchState.strokeExps[e] = 1; });
    touchState.strokeSets = sets || {};
  }

  function stepInteractive(dtSec) {
    const ts = touchState;
    const now = Date.now();

    if (ts.dizzyOn) {
      const t = (now - ts.dizzyStart) / 1000;
      if (t >= ts.dizzyDur) {
        ts.dizzyOn = false;
        ts.strokeExps = {};
        ts.strokeSets = {};
        aimAllZero();
        if (window.Doll) Doll.cue('眨眼', { toggle: false });
      } else {
        const amp = ts.dizzyAmp * Math.pow(1 - t / ts.dizzyDur, 1.3);
        const w = 2 * Math.PI * 1.05 * t;
        aim('FaceAngleX', amp * 13 * Math.sin(w));
        aim('FaceAngleY', amp * 7 * Math.cos(w) - amp * 3);
        aim('FaceAngleZ', amp * 9 * Math.sin(w + 1.2));
        aim('ViewRoll', amp * 2.2 * Math.sin(w * 0.7 + 0.5));
        aim('ViewX', amp * 0.01 * Math.sin(w * 0.7));
        aim('ParamBodyAngleX', amp * 3 * Math.sin(w + 0.6));
        aim('ViewSquash', 0.01 * amp);
      }
    }

    if (ts.dragging && ts.dragMoved) {
      const curPos = { x: dragOff.x, y: dragOff.y };
      const lastPos = ts.dragLastPos || curPos;
      const rawVx = (curPos.x - lastPos.x) / Math.max(0.004, dtSec);
      const rawVy = (curPos.y - lastPos.y) / Math.max(0.004, dtSec);
      ts.dragLastPos = curPos;
      const kVel = 1 - Math.exp(-dtSec / 0.05);
      ts.dragVel.x += (rawVx - ts.dragVel.x) * kVel;
      ts.dragVel.y += (rawVy - ts.dragVel.y) * kVel;
      const speed = Math.hypot(ts.dragVel.x, ts.dragVel.y);
      const fx = Math.max(-1, Math.min(1, ts.dragVel.x / 900));
      const fy = Math.max(-1, Math.min(1, ts.dragVel.y / 900));
      const boost = 1.3 + 0.3 * Math.max(0, Math.min(1, speed / 1500));
      const bodyAmp = 1.3 * boost, headGain = 0.98 * boost;
      const bK = 70, bC = 7, hK = 40, hC = 5;

      aim('ParamBodyAngleX', -fx * 4 * bodyAmp, bK, bC);
      aim('ParamBodyAngleZ', fx * 2.5 * bodyAmp, bK, bC);
      aim('ViewRoll', fx * 4 * bodyAmp, bK, bC);
      aim('ViewSquash', Math.max(-0.073 * boost, Math.min(0.091 * boost, fy * 0.082 * boost)), bK, bC);

      const maxBody = 4 * bodyAmp;
      const norm = maxBody > 0 ? Math.max(-1.2, Math.min(1.2, aimed('ParamBodyAngleX') / maxBody)) : 0;
      aim('FaceAngleZ', -headGain * norm * 18, hK, hC);
      aim('FaceAngleX', -headGain * norm * 7, hK, hC);
      aim('FaceAngleY', fy * 14.6 * boost, hK, hC);

      if (speed > 150) {
        const ang = Math.atan2(ts.dragVel.y, ts.dragVel.x);
        if (ts.dizzyAngle != null) {
          let d = ang - ts.dizzyAngle;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          ts.dizzy += Math.min(0.35, Math.abs(d)) * 3.2;
        }
        ts.dizzyAngle = ang;
      } else ts.dizzyAngle = null;
      if (speed > 900) ts.dizzy += (speed - 900) * dtSec * 0.018;
      ts.dizzy = Math.max(0, Math.min(100, ts.dizzy - 4.5 * dtSec));
    }

    const spRes = stepSprings(dtSec);

    if (ts.afterStroke) {
      if (ts.stroking || ts.dragging || ts.dizzyOn) {
        ts.afterStroke = null;
      } else if ((!spRes.moving && !ts.afterStrokeMelt) || now >= ts.afterStrokeAt) {
        const { mood, key } = ts.afterStroke;
        ts.afterStroke = null;
        ts.afterStrokeMelt = false;
        ts.strokeExps = {};
        ts.strokeSets = {};
        if (window.Doll) Doll.mood(mood);
        sayWithCue(pickLine(key));
      }
    }

    const merged = Object.assign({}, spRes.out, ts.strokeSets || {});
    if (window.Doll) Doll.setLive(merged);
    return ts.strokeExps || {};
  }

  // ---- 帧管线：完全复刻 renderer/main.cpp ----
  let lastTickAt = 0;
  function bindPipeline(m) {
    const im = m.internalModel;
    // 1. 动作与换装队列（saveParameters 之前）
    im.on('beforeMotionUpdate', () => {
      const now = Date.now();
      const dt = lastTickAt ? Math.min(0.1, Math.max(0.001, (now - lastTickAt) / 1000)) : 1 / 60;
      lastTickAt = now;
      if (window.Doll) Doll.tickMotions(dt);
      pinWardrobe();
    });

    // 2. 在 physics.evaluate 之前写入表情、VTube 映射、通道、动画、口型与 Lids 眨眼乘法
    const phy = im.physics;
    let physBase = null;
    if (phy) {
      const cm0 = im.coreModel;
      physBase = new Map();
      // 读取 physics3 全部输出参数默认值做 1.12 微幅增强（在 load 时异步挂入，先预备 hook）
      const origEval = phy.evaluate.bind(phy);
      phy.evaluate = (cm, dt) => {
        const blinkL = cm.getParameterValueById('ParamEyeLOpen');
        const blinkR = cm.getParameterValueById('ParamEyeROpen');
        const strokeExps = stepInteractive(dt);
        const d = window.Doll ? Doll.evaluate(dt) : { inputAdd: { FaceAngleX: 0, FaceAngleY: 0, FaceAngleZ: 0, EyeRightX: 0, EyeRightY: 0 }, paramSet: {}, paramAdd: {}, expOut: {}, view: { x: 0, y: 0, roll: 0, squash: 0 }, lidMul: [1, 1], blinkBlocked: false, rawActive: false };

        if (!d.rawActive) {
          // A. 脸上叠加表情 + 触碰表情（脸红/圈圈眼/流冷汗/＞＜）
          const allExp = Object.assign({}, d.expOut);
          if (strokeExps['脸红']) allExp.key7 = 1;
          if (strokeExps['圈圈眼']) allExp.key3 = 1;
          if (strokeExps['流冷汗']) allExp.key13 = 1;
          if (strokeExps['＞＜']) allExp.key5 = 1;
          for (const k of ['key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key7', 'key8', 'key9', 'key10', 'key11', 'key12', 'key13']) {
            cm.setParameterValueById(k, allExp[k] || 0, 1);
          }
          if (allExp.LeanInput) cm.setParameterValueById('LeanInput', allExp.LeanInput, 1);
          if (allExp.Movement3) cm.setParameterValueById('Movement3', allExp.Movement3, 1);
          if (allExp.Param40) cm.setParameterValueById('Param40', allExp.Param40, 1);

          // B. 视线 + 呼吸漂移 + Doll 输入叠加 → VTube 映射
          // 睡眠待机静默状态：彻底屏蔽鼠标跟随、停掉扫视、微低头平稳慢呼吸
          const sleepQuiet = sleepingState && Date.now() >= talkUntil;
          if (!window.__lookFreeze) {
            if (sleepQuiet) {
              look.tx = 0; look.ty = -0.26; look.headRate = 1.8; look.eyeRate = 3;
            } else if (mouseSeen && Date.now() - mouseAt > 5000 && Date.now() - lookHold > 4000) {
              look.tx = 0; look.ty = 0; look.headRate = 2.2; look.eyeRate = 10;
            } else {
              look.headRate = 10; look.eyeRate = 10;
            }
            const ease = 1 - Math.exp(-dt * look.headRate);
            const eyeEase = 1 - Math.exp(-dt * look.eyeRate);
            look.x += (look.tx - look.x) * ease;
            look.y += (look.ty - look.y) * ease;
            look.ex += (look.tx - look.ex) * eyeEase;
            look.ey += (look.ty - look.ey) * eyeEase;
          }
          aliveT += dt;
          if (sleepQuiet) {
            sacc.tx = 0; sacc.ty = 0;
            const sEase = 1 - Math.exp(-dt * 6);
            sacc.x += (0 - sacc.x) * sEase;
            sacc.y += (0 - sacc.y) * sEase;
          } else {
            sacc.wait -= dt;
            if (sacc.wait <= 0) {
              sacc.wait = 1.2 + Math.random() * 2.8;
              sacc.tx = (Math.random() - 0.5) * 0.24;
              sacc.ty = (Math.random() - 0.5) * 0.16;
            }
            const dart = 1 - Math.exp(-dt * 25);
            sacc.x += (sacc.tx - sacc.x) * dart;
            sacc.y += (sacc.ty - sacc.y) * dart;
          }

          const driftT = sleepQuiet ? aliveT * 0.45 : aliveT;
          const driftK = sleepQuiet ? 0.30 : 1.0;
          const inputs = {
            FaceAngleX: look.x * 20 + 2.2 * driftK * drift(driftT, 0.37, 0.91, 1.73) + d.inputAdd.FaceAngleX,
            FaceAngleY: look.y * 15 + 1.5 * driftK * drift(driftT, 0.29, 0.77, 1.41) + d.inputAdd.FaceAngleY,
            FaceAngleZ: (sleepQuiet ? -4.5 : 0) + 2.6 * driftK * drift(driftT, 0.23, 0.63, 1.19) + d.inputAdd.FaceAngleZ,
            EyeRightX: sleepQuiet ? 0 : (-0.6 * (look.ex + sacc.x) - d.inputAdd.EyeRightX),
            EyeRightY: sleepQuiet ? -0.25 : (0.7 * (look.ey + sacc.y) + d.inputAdd.EyeRightY),
          };

          for (const mp of mapState) {
            const iv = inputs[mp.input];
            if (iv == null) continue;
            const span = mp.inHi - mp.inLo;
            const part = span === 0 ? 0 : (iv - mp.inLo) / span;
            const target = mp.outLo + part * (mp.outHi - mp.outLo);
            const lag = mp.smooth * 0.005;
            mp.value = (!mp.started || lag <= 0) ? target : mp.value + (target - mp.value) * (1 - Math.exp(-dt / lag));
            mp.started = true;
            setParam(mp.output, mp.value, 1);
          }

          // C. 通道 Hold + 动画 Track 直接参数（main.cpp:611-612）
          Object.keys(d.paramSet).forEach((id) => {
            const it = d.paramSet[id];
            setParam(id, it.val, it.weight);
          });
          Object.keys(d.paramAdd).forEach((id) => {
            addParam(id, d.paramAdd[id]);
          });

          // D. 拖动惯性晃动（main.cpp:615-620）
          const swayEase = 1 - Math.exp(-dt * 8), swayDecay = Math.exp(-dt * 6);
          swayX += (swayTargetX - swayX) * swayEase;
          swayY += (swayTargetY - swayY) * swayEase;
          swayTargetX *= swayDecay;
          swayTargetY *= swayDecay;
          if (Math.abs(swayX) > 1e-3 || Math.abs(swayY) > 1e-3) {
            addParam('PositionX', swayX);
            addParam('PositionY', swayY);
            addParam('AngleZ', -swayX * 0.4);
          }

          // E. 眼睑乘法器 Lids（main.cpp:327-338）：保持半睁/笑眼时仍能自然眨眼，睡着与硬开关可靠控制
          if (window.__eyeForce != null) {
            const fv = Number(window.__eyeForce);
            setParam('ParamEyeLOpen', fv, 1);
            setParam('ParamEyeROpen', fv, 1);
          } else if (sleepingState) {
            setParam('ParamEyeLOpen', 0, 1);
            setParam('ParamEyeROpen', 0, 1);
          } else {
            const baseL = d.blinkBlocked ? 1.0 : blinkL;
            const baseR = d.blinkBlocked ? 1.0 : blinkR;
            setParam('ParamEyeLOpen', Math.max(0, Math.min(1.5, baseL * d.lidMul[0])), 1);
            setParam('ParamEyeROpen', Math.max(0, Math.min(1.5, baseR * d.lidMul[1])), 1);
          }

          // F. 说话口型（睡眠待机静默时保持闭嘴，不张大嘴）
          mouthTarget = (Date.now() < talkUntil && lipSync) ? (0.3 + 0.55 * Math.abs(Math.sin(aliveT * 14))) : 0;
          mouth += (mouthTarget - mouth) * (1 - Math.exp(-dt * (mouthTarget > mouth ? 30 : 16)));
          if (mouth > 0.01) {
            setParam('ParamMouthOpenY', Math.max(getParam('ParamMouthOpenY'), mouth), 1);
            setParam('JawOpen', Math.max(getParam('JawOpen'), mouth * 0.6), 1);
          } else if (sleepQuiet) {
            setParam('ParamMouthOpenY', 0, 1);
            setParam('JawOpen', 0, 1);
          }
        }

        if (noseIdx >= 0) { try { cm.setPartOpacityById('Part46', 0); } catch {} }
        origEval(cm, dt);

        // G. 131 组物理微增强
        const boost = window.__physBoost ?? 1.12;
        if (boost !== 1 && window.__physBaseMap) {
          for (const [id, b] of window.__physBaseMap) {
            const v = cm.getParameterValueById(id);
            if (Number.isFinite(v)) {
              try { cm.setParameterValueById(id, b + (v - b) * boost, 1); } catch {}
            }
          }
        }

        // H. 舞台容器层面同步绕脚底压扁 / 跳起 / 旋转（ViewX/Y/Roll/Squash）
        applyStageView(d.view);

        // I. 记录本帧实际送去渲染的核心参数快照（因为 model.update 结尾会调 loadParameters 恢复基线）
        try {
          const snap = {};
          const keys = [
            'AngleX', 'AngleY', 'AngleZ', 'PositionX', 'PositionY', 'PositionZ', 'LeanInput',
            'ParamBodyAngleX', 'ParamBodyAngleZ', 'ParamEyeLOpen', 'ParamEyeROpen',
            'ParamEyeBallX', 'ParamEyeBallY', 'EyeSmile', 'ParamMouthForm', 'ParamMouthOpenY',
            'JawOpen', 'TongueOut', 'CheeckPuff', 'BrowInnerUp',
            'Movement1', 'Movement2', 'Movement3', 'Param36', 'Param39', 'Param40', 'Param41', 'Param42', 'Param43',
            'Param59', 'Param60', 'Param61', 'Param62',
            'key1', 'key2', 'key3', 'key4', 'key5', 'key6', 'key7', 'key8', 'key9', 'key10', 'key11', 'key12', 'key13',
          ];
          for (const k of keys) {
            const idx = cm.getParameterIndex(k);
            if (idx >= 0) snap[k] = +cm.getParameterValueByIndex(idx).toFixed(3);
          }
          window.__renderedParams = snap;
        } catch {}
      };
    }

    // 异步读取物理基准表
    fetch(BASE + 'dfy.physics3.json').then((r) => r.json()).then((pj) => {
      const ids = new Set();
      (pj.PhysicsSettings || []).forEach((s) => (s.Output || []).forEach((o) => {
        if (o && o.Destination && o.Destination.Id) ids.add(o.Destination.Id);
      }));
      const cm0 = im.coreModel;
      const baseMap = new Map();
      ids.forEach((id) => {
        let i = -1;
        try { i = cm0.getParameterIndex(id); } catch {}
        if (!(i >= 0)) return;
        let d = NaN;
        try { d = cm0.getParameterDefaultValue(i); } catch {}
        baseMap.set(id, Number.isFinite(d) ? d : cm0.getParameterValueById(id));
      });
      window.__physBaseMap = baseMap;
      window.__physIds = [...baseMap.keys()];
    }).catch(() => {});
  }

  function applyStageView(v) {
    if (!model || !app) return;
    updateHalfTargets();
    camScale += (camScaleTarget - camScale) * 0.14;
    camYShift += (camYShiftTarget - camYShift) * 0.14;
    const wide = 1 + (v.squash || 0) * 0.6;
    const tall = Math.max(0.5, 1 - (v.squash || 0));
    const visH = (lastVisBox && lastVisBox.heightCss) || ((app.screen ? app.screen.height : 640) * 0.7);
    const footFromCenter = visH * 0.5;
    const squashComp = footFromCenter * (1 - tall);
    const stageH = app.screen ? app.screen.height : 640;

    model.scale.set(baseScale * sizeK * camScale * wide, baseScale * sizeK * camScale * tall);
    model.rotation = ((v.roll || 0) * Math.PI) / 180;
    model.x = baseX + dragOff.x + (v.x || 0) * stageH;
    model.y = baseY + sizeOffsetY + camYShift - (v.y || 0) * visH + squashComp + dragOff.y;
  }

  /* ---------- 头上的气泡 + 底部对话框 ---------- */
  let bubbleTimer = null;
  function bubble(text, ms, opts) {
    const el = document.getElementById('her-bubble');
    if (!el) return;
    if (!text) { el.classList.remove('on'); return; }
    const str = String(text);
    el.textContent = str;
    el.classList.add('on');
    // 气泡要是得等人戳一下（比如「叫醒」「让她睡」），就把按钮挂到气泡尖上；新的一句覆盖掉旧的
    if (opts && opts.tail) {
      let t = el.querySelector('.bubble-tail');
      if (!t) { t = document.createElement('span'); t.className = 'bubble-tail'; el.appendChild(t); }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bubble-act' + (opts.danger ? ' danger' : '');
      b.textContent = String(opts.tailLabel || opts.tail);
      b.dataset.act = String(opts.tail);
      t.replaceChildren(b);
      b.addEventListener('click', (e) => { e.stopPropagation(); if (typeof opts.onClick === 'function') opts.onClick(opts.tail, el); });
    } else {
      const t = el.querySelector('.bubble-tail');
      if (t) t.remove();
    }
    const dur = ms || 4200;
    // 真正开口说话时触发自然口型张合（纯省略号/思考中不张嘴）
    if (!/^[.。…嗯\s]+$/.test(str)) {
      talkUntil = Math.max(talkUntil, Date.now() + Math.min(dur, Math.max(1200, str.length * 140)));
    }
    if (!(opts && (opts.fromChat || opts.noChatSync)) && window.HerChatSync) {
      try { window.HerChatSync(str); } catch {}
    }
    clearTimeout(bubbleTimer);
    // 带按钮的气泡别自己消失：他在等着点呢
    if (!(opts && opts.tail)) bubbleTimer = setTimeout(() => el.classList.remove('on'), dur);
    else el.querySelector('.bubble-tail')?.scrollIntoView?.({ block: 'nearest' });
  }
  function dialog(text) {
    const el = document.getElementById('her-dialog');
    if (!el) return;
    const line = el.querySelector('.hd-text');
    if (line && text) { line.textContent = text; el.classList.add('on'); }
  }
  window.HerBubble = { say: bubble, dialog: dialog };

  /* ---------- 后台控制队列 /api/model ---------- */
  function applyOp(op) {
    if (!op) return;
    if (op.say) bubble(op.say, Number(op.ms) > 0 ? Number(op.ms) : 6000);
    if (op.text) dialog(op.text);
    if (op.dialog) { dialog(op.dialog); bubble(op.dialog, Number(op.ms) > 0 ? Number(op.ms) : 6000); }
    if (op.cue && window.Doll) Doll.cue(String(op.cue), { toggle: false });
    if (op.eyes && window.Doll) Doll.cue(op.eyes, { toggle: false });
    if (op.hand && window.Doll) Doll.hand(String(op.hand));
    if (op.mood && window.Doll) String(op.mood).split(/[,、\s]+/).filter(Boolean).forEach((m) => Doll.face(m));
    if (op.acc && window.Doll) String(op.acc).split(/[,、\s]+/).filter(Boolean).forEach((a) => Doll.cue(a, { toggle: false }));
    if (op.wardrobe) {
      String(op.wardrobe).split(/[,、\s]+/).filter(Boolean).forEach((p) => {
        const [ch, id] = p.split(':');
        if (ch && id) pickWardrobe(ch, id);
      });
    }
    if (op.act && window.Doll) { if (!Doll.act(op.act)) Doll.cue(String(op.act), { toggle: false }); }
    if (op.skit && window.Doll) Doll.skit(op.skit);
    if (op.look) {
      const [x, y] = String(op.look).split(',').map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        look.x = look.tx = Math.max(-1, Math.min(1, x));
        look.y = look.ty = Math.max(-1, Math.min(1, y));
        lookHold = Date.now();
      }
    }
  }
  async function pollOps() {
    try {
      const r = await fetch('/api/model', { cache: 'no-store' });
      if (!r.ok) return;
      const ops = ((await r.json()) || {}).ops || [];
      if (ops.length) window.__lastOps = ops;
      ops.forEach(applyOp);
    } catch {}
  }

  /* ---------- 落点：统一全身/小只/Q版脚底到对话框上沿 ---------- */
  function fit() {
    if (!app || !model || !host) return;
    const w = Math.max(120, host.clientWidth || 0);
    const h = Math.max(160, host.clientHeight || 0);
    const prevBaseScale = baseScale;
    const prevOffsetY = sizeOffsetY;
    const prevVisBox = lastVisBox;
    const sw = app.renderer.screen ? app.renderer.screen.width : app.renderer.width;
    const sh = app.renderer.screen ? app.renderer.screen.height : app.renderer.height;
    if (Math.abs(sw - w) > 1 || Math.abs(sh - h) > 1) app.renderer.resize(w, h);
    model.scale.set(1);
    model.anchor.set(0.5, 0.5);
    const bw = model.width || 1, bh = model.height || 1;
    // 全视口无框舞台下以人物比例参考宽（不大于 760）与舞台高度适配，四周拖拽甩尾绝不裁切
    const refW = Math.min(w * 0.56, 760);
    const s = Math.min((refW * 0.98) / bw, (h * 0.94) / bh);
    model.scale.set(s);
    model.x = w / 2;
    model.y = h / 2;
    baseScale = s;
    baseX = model.x;
    baseY = model.y;
    // 先按新旧比例继承偏移量（不先清零回正中），随后立刻同步离屏重算精确落脚并首帧重绘，避免 resize 清屏白闪/弹跳
    sizeK = 1;
    sizeOffsetY = (prevBaseScale > 0 && Math.abs(prevOffsetY) > 0.1) ? (prevOffsetY * (s / prevBaseScale)) : 0;
    lastVisBox = prevVisBox;
    model.y = baseY + sizeOffsetY;
    alignLeft = 0;
    try {
      pinWardrobe();
      model.update(1);
      alignOnce();
      app.render();
    } catch {
      alignBottom();
      needAlign(1);
    }
  }

  function alignBottom() {
    if (!model || !host) return;
    const h = host.clientHeight || 0;
    if (!h) return;
    let b;
    try { b = model.getBounds(); } catch { return; }
    if (!b || !b.height) return;
    const pad = Math.max(4, h * 0.012);
    const dy = (h - pad) - (b.y + b.height);
    if (Math.abs(dy) > 0.4) { baseY += dy; model.y = baseY + sizeOffsetY; }
    updateBubbleTop();
  }

  function updateBubbleTop() {
    try {
      const fs = window.__fitScale || 1;  // 面板整体缩放比：rect 是页面像素，CSS 变量要的是设计稿像素
      const stage = document.querySelector('.stage');
      const sr = stage ? stage.getBoundingClientRect() : null;
      if (lastVisBox && sr) {
        const topInStage = (lastVisBox.topPage - sr.top) / fs;
        const leftInStage = (lastVisBox.centerPage - sr.left) / fs;
        document.documentElement.style.setProperty('--bubble-top', Math.max(56, Math.round(topInStage - 14)) + 'px');
        document.documentElement.style.setProperty('--bubble-left', Math.round(leftInStage) + 'px');
        return;
      }
      if (!model || !host || !app) return;
      const bb = model.getBounds();
      const r = host.getBoundingClientRect();
      const ch = app.renderer.height || host.clientHeight || 1;
      const topPage = r.top + bb.y * (r.height / ch);
      const topInStage = sr ? ((topPage - sr.top) / fs) : (bb.y * (r.height / ch) / fs);
      document.documentElement.style.setProperty('--bubble-top', Math.max(56, Math.round(topInStage - 14)) + 'px');
    } catch {}
  }

  let alignBusy = false, alignLeft = 0, measureRT = null, measureBuf = null;
  function measureVisiblePage() {
    if (!app || !model || !host || !app.renderer || !app.renderer.gl) return null;
    const cv = app.view;
    if (!cv || !cv.width || !cv.height) return null;
    const cr = cv.getBoundingClientRect();
    if (!cr.width || !cr.height) return null;
    const stageW = (app.screen && app.screen.width) || host.clientWidth || cr.width;
    const stageH = (app.screen && app.screen.height) || host.clientHeight || cr.height;
    const H = Math.min(360, Math.max(120, Math.round(stageH)));
    const W = Math.max(1, Math.round((H * stageW) / Math.max(1, stageH)));
    if (!measureRT || measureRT.width !== W || measureRT.height !== H) {
      try { measureRT && measureRT.destroy(true); } catch {}
      measureRT = window.PIXI.RenderTexture.create({ width: W, height: H, resolution: 1 });
    }
    const prevSX = app.stage.scale.x, prevSY = app.stage.scale.y;
    let minY = -1, maxY = -1, minX = W, maxX = -1;
    try {
      // 纯离屏渲染到小尺寸 RenderTexture 测量轮廓：完全不触碰屏幕主画布，彻底杜绝闪屏与抽帧
      app.stage.scale.set(W / Math.max(1, stageW), H / Math.max(1, stageH));
      app.renderer.render(app.stage, { renderTexture: measureRT, clear: true });
      app.stage.scale.set(prevSX, prevSY);
      app.renderer.renderTexture.bind(measureRT);
      const gl = app.renderer.gl;
      const needLen = W * H * 4;
      if (!measureBuf || measureBuf.length !== needLen) measureBuf = new Uint8Array(needLen);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, measureBuf);
      app.renderer.renderTexture.bind(null);
      for (let y = 0; y < H; y++) {
        const row = y * W * 4;
        for (let x = 0; x < W; x++) {
          if (measureBuf[row + x * 4 + 3] > 15) {
            if (minY < 0) minY = y;
            maxY = y;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
    } catch {
      app.stage.scale.set(prevSX, prevSY);
      try { app.renderer.renderTexture.bind(null); } catch {}
      return null;
    }
    if (minY < 0 || maxY <= minY) return null;
    const ky = cr.height / H, kx = cr.width / W;
    return {
      topPage: cr.top + minY * ky,
      bottomPage: cr.top + maxY * ky,
      heightCss: (maxY - minY) * ky,
      widthCss: (maxX - minX) * kx,
      centerPage: cr.left + ((minX + maxX) * 0.5) * kx,
      cr,
    };
  }
  function alignOnce() {
    if (!model || !app || !host) return;
    if (touchState.dragging || Math.abs(dragOff.x) > 0.5 || Math.abs(dragOff.y) > 0.5) return;
    const body = wardrobe && wardrobe.body;
    // 半身视角期间锁定全身基准不重测（Q版除外，Q版始终保持全身踩在聊天框上方）
    if (viewMode === 'half' && body !== 'q' && lastVisBox) return;
    const prevY = model.y, prevScaleX = model.scale.x, prevScaleY = model.scale.y, prevRot = model.rotation;
    model.rotation = 0;
    model.scale.set(baseScale * sizeK);
    model.y = baseY;
    const m = measureVisiblePage();
    if (!m || !m.heightCss) {
      model.y = prevY; model.scale.set(prevScaleX, prevScaleY); model.rotation = prevRot;
      return;
    }
    // 大只脚底锚定底边；小只与Q版全身落脚点直接踩在聊天框上方
    let targetBottomPage = m.cr.bottom - 6;
    if (body === 'q' || body === 'small') {
      const dlg = document.getElementById('her-dialog');
      const dr = dlg ? dlg.getBoundingClientRect() : null;
      if (dr && dr.top > 120) targetBottomPage = Math.min(targetBottomPage, dr.top - 8);
    }
    let deltaCss = targetBottomPage - m.bottomPage;
    const stageEl = document.querySelector('.stage');
    const sr = stageEl ? stageEl.getBoundingClientRect() : null;
    const topPadding = Math.max(52, sr ? sr.height * 0.065 : 52);
    const minTopPage = sr ? (sr.top + topPadding) : (m.cr.top + topPadding);
    if (m.topPage + deltaCss < minTopPage) deltaCss = minTopPage - m.topPage;
    const stageH = app.screen ? app.screen.height : (host.clientHeight || m.cr.height);
    sizeOffsetY = deltaCss * (stageH / m.cr.height);
    // 若当前处于半身视角，保持当前帧的镜头变换，避免基准重测瞬间闪回全身缩放
    if (viewMode === 'half') {
      model.y = prevY;
      model.scale.set(prevScaleX, prevScaleY);
      model.rotation = prevRot;
    } else {
      model.y = baseY + sizeOffsetY;
    }
    lastVisBox = {
      topPage: m.topPage + deltaCss,
      bottomPage: m.bottomPage + deltaCss,
      heightCss: m.heightCss,
      widthCss: m.widthCss,
      centerPage: m.centerPage,
    };
    updateBubbleTop();
  }
  function needAlign(n) { alignLeft = Math.max(alignLeft, n || 2); }

  /* ---------- 初始化与指针交互 ---------- */
  async function boot() {
    if (loading || ready) return;
    loading = true;
    host = document.getElementById('her');
    if (!host) { loading = false; return; }
    try {
      await ensureLibs();
      wrap = document.createElement('div');
      wrap.className = 'her-l2d';
      host.innerHTML = '';
      host.appendChild(wrap);

      // 2026-12-10 渲染精度拉满：至少 2x 超采样抗锯齿（高分屏最高 3x）+ 高性能 WebGL + 4K 贴图 Mipmap 与各向异性过滤
      const targetRes = Math.min(3, Math.max(2, (window.devicePixelRatio || 1) * 1.5));
      app = new window.PIXI.Application({
        backgroundAlpha: 0,
        antialias: true,
        powerPreference: 'high-performance',
        resolution: targetRes,
        autoDensity: true,
        width: Math.max(120, host.clientWidth || 320),
        height: Math.max(160, host.clientHeight || 640),
      });
      const cv = app.view;
      cv.style.width = '100%';
      cv.style.height = '100%';
      cv.style.display = 'block';
      wrap.appendChild(cv);

      // 关键：autoInteract: false，由桌宠规则接管视线/表情/触碰，避免两套视线打架
      model = await window.PIXI.live2d.Live2DModel.from(MODEL, { autoInteract: false, autoUpdate: false });
      enhanceModelTextures(model);
      app.stage.addChild(model);
      window.__herModel = model;
      window.__herApp = app;

      viewMode = ls(VIEW_MODE_KEY, 'full') === 'half' ? 'half' : 'full';
      applyViewModeDom();
      updateHalfTargets();
      camScale = camScaleTarget;
      camYShift = camYShiftTarget;

      try {
        const w = JSON.parse(ls(OUTFIT_KEY, '{}') || '{}');
        for (const g of WARDROBE) if (g.opts.some((x) => x.id === w[g.ch])) wardrobe[g.ch] = w[g.ch];
      } catch {}

      if (window.Doll) Doll.init({ getModel: () => model });
      bindPipeline(model);

      const cm = model.internalModel.coreModel;
      noseIdx = ((cm && cm._partIds) || []).indexOf('Part46');

      pinWardrobe();
      fit();
      needAlign(2);
      setTimeout(() => { if (ready) needAlign(1); }, 450);

      // 恢复 60 FPS 丝滑渲染，并使用真实帧间隔（上限 50ms 防切屏跳帧）
      app.ticker.maxFPS = 60;

      ticker = () => {
        try {
          const dtMs = Math.min(50, (app && app.ticker && app.ticker.deltaMS) || 16.67);
          model.update(dtMs);
          // 同一帧内同步完成离屏校准，不再嵌套 rAF 拖到下一帧导致抽帧闪跳
          if (alignLeft > 0 && !alignBusy) {
            alignBusy = true;
            alignLeft -= 1;
            try { alignOnce(); } catch (e) { window.__alignErr = String((e && e.message) || e); }
            finally { alignBusy = false; }
          }
        } catch {}
      };
      app.ticker.add(ticker);

      const onMove = (e) => {
        if (sleepingState && Date.now() >= talkUntil) return;
        lookAt(e.clientX, e.clientY);
      };
      window.addEventListener('mousemove', onMove, { passive: true });
      lookUnbind = () => { window.removeEventListener('mousemove', onMove); };

      // 桌宠级指针交互：左键点击分区/5连击、左键拖拽惯性/头晕、右键摸头
      const cvEl = host.querySelector('canvas');
      if (cvEl) {
        let backRaf = 0;
        const springBack = () => {
          cancelAnimationFrame(backRaf);
          const step = () => {
            dragOff.x *= 0.82;
            dragOff.y *= 0.82;
            if (Math.abs(dragOff.x) < 0.4 && Math.abs(dragOff.y) < 0.4) { dragOff.x = 0; dragOff.y = 0; return; }
            backRaf = requestAnimationFrame(step);
          };
          step();
        };

        cvEl.addEventListener('contextmenu', (e) => {
          if (touchState.stroking || hitZone(e.clientX, e.clientY)) e.preventDefault();
        });

        const endStroke = () => {
          const ts = touchState;
          if (!ts.stroking) return;
          ts.stroking = false;
          cvEl.style.cursor = 'grab';
          const held = ts.strokeMaxTime;
          const touched = ts.strokeTravel > 8 && ts.strokeMoving >= 0.4 && !ts.dizzyOn;
          if (ts.melted) {
            ts.afterStroke = { mood: '摸后融化', key: ts.melted30 ? '抚摸头5' : '抚摸头4' };
            ts.afterStrokeMelt = true;
            ts.afterStrokeAt = Date.now() + 800;
            springK = 90; springC = 9;
            ['FaceAngleX', 'FaceAngleY', 'FaceAngleZ', 'ParamEyeBallX', 'ParamEyeBallY'].forEach((id) => aim(id, 0));
            return;
          }
          if (!touched) {
            setStrokeFace({}, []);
            aimAllZero();
            springK = 200; springC = 28;
            return;
          }
          setStrokeFace({}, ['脸红']);
          aimAllZero();
          springK = 200; springC = 28;
          ts.afterStroke = held >= 8 ? { mood: '摸后腻歪', key: '抚摸头3' }
            : held >= 3 ? { mood: '摸后不舍', key: '抚摸头2' }
              : { mood: '摸后失落', key: '抚摸头1' };
          ts.afterStrokeAt = Date.now() + 1200;
        };

        const onDown = (e) => {
          const ts = touchState;
          const hz = hitZone(e.clientX, e.clientY);
          // 右键在头/脸上按下 → 进入实时摸头
          if (e.button === 2) {
            if (!hz || (hz.zone !== 'head' && hz.zone !== 'face')) return;
            e.preventDefault();
            if (window.Doll) Doll.stopSkit(true);
            ts.stroking = true;
            ts.strokeLast = { x: e.clientX, y: e.clientY, at: Date.now() };
            ts.strokeVel = { x: 0, y: 0 };
            ts.strokeTravel = ts.strokeMoving = ts.strokeMaxTime = ts.strokeHeadTime = ts.strokeDeepTime = 0;
            ts.strokeSide = 0; ts.melted = false; ts.melted30 = false; ts.afterStroke = null; ts.afterStrokeMelt = false;
            springK = 150; springC = 14;
            cvEl.style.cursor = 'pointer';
            try { cvEl.setPointerCapture(e.pointerId); } catch {}
            return;
          }
          if (e.button !== 0 || !hz) return;
          if (window.Doll) Doll.stopSkit(true);
          cancelAnimationFrame(backRaf);
          ts.dragging = true;
          ts.dragMoved = false;
          ts.dragFrom = { x: e.clientX, y: e.clientY };
          ts.dragLastPos = { x: 0, y: 0 };
          ts.dragVel = { x: 0, y: 0 };
          ts.dizzy = 0;
          ts.dizzyAngle = null;
          ts.dizzyOn = false;
        };

        const onMovePointer = (e) => {
          const ts = touchState;
          if (ts.stroking) {
            const now = Date.now();
            const dt = Math.max(0.004, Math.min(0.05, (now - ts.strokeLast.at) / 1000));
            const dx = e.clientX - ts.strokeLast.x, dy = e.clientY - ts.strokeLast.y;
            ts.strokeLast = { x: e.clientX, y: e.clientY, at: now };
            ts.strokeTravel += Math.hypot(dx, dy);
            const kV = 1 - Math.exp(-dt / 0.06);
            ts.strokeVel.x += ((dx / dt) - ts.strokeVel.x) * kV;
            ts.strokeVel.y += ((dy / dt) - ts.strokeVel.y) * kV;
            const speed = Math.hypot(ts.strokeVel.x, ts.strokeVel.y);
            const hz = hitZone(e.clientX, e.clientY);
            const onHead = !!(hz && (hz.zone === 'head' || hz.zone === 'face'));
            const engaged = ts.strokeTravel > 8;
            if (engaged && onHead && speed > 40) { ts.strokeMoving += dt; ts.strokeHeadTime += dt; }
            else ts.strokeHeadTime = Math.max(0, ts.strokeHeadTime - dt * (onHead ? 0.25 : 1));
            ts.strokeMaxTime = Math.max(ts.strokeMaxTime, ts.strokeHeadTime);

            if (engaged && onHead && speed > 25) ts.strokeDeepTime += dt;
            else ts.strokeDeepTime = Math.max(0, ts.strokeDeepTime - dt * (onHead ? 0.1 : 1));
            if (!ts.melted && ts.strokeDeepTime >= 20) ts.melted = true;
            if (!ts.melted30 && ts.strokeDeepTime >= 30) ts.melted30 = true;
            const melt = ts.melted ? 1 : Math.max(0, Math.min(1, (ts.strokeDeepTime - 17) / 3));

            const hb = headBoxPage();
            const ux = Math.max(-1.3, Math.min(1.3, (e.clientX - hb.hx) / hb.rx));
            const uy = Math.max(-1.3, Math.min(1.3, (e.clientY - hb.hy) / hb.ry));
            if (ts.strokeSide === 0) ts.strokeSide = ux > 0.65 ? 1 : ux < -0.65 ? -1 : 0;
            else if (ts.strokeSide > 0 && ux < 0.5) ts.strokeSide = 0;
            else if (ts.strokeSide < 0 && ux > -0.5) ts.strokeSide = 0;

            if (ts.melted || (engaged && onHead)) {
              const open = 0.45 * (1 - melt);
              const sets = { EyeSmile: 1, ParamMouthForm: 1 };
              if (hz && hz.zone === 'face' && ts.strokeSide === 0) sets.EyeOpen = 0;
              else if (ts.strokeSide > 0) { sets.EyeOpen = open; sets.ParamEyeLOpen = 0; }
              else if (ts.strokeSide < 0) { sets.EyeOpen = open; sets.ParamEyeROpen = 0; }
              else sets.EyeOpen = open;
              if (melt > 0) sets.LeanInput = -17 * melt;
              if (ts.strokeHeadTime >= 8) { sets.BrowInnerUp = 0.5; sets.MouthPressLipOpen = 0.4; }
              setStrokeFace(sets, ts.strokeHeadTime >= 3 ? ['脸红'] : []);
            } else {
              setStrokeFace({}, []);
            }

            const fx = Math.max(-1, Math.min(1, ts.strokeVel.x / 600));
            const amp = (engaged && onHead) ? 1 : 0;
            const tilt = 6 * Math.sin(Math.PI * melt) + 3 * melt;
            aim('FaceAngleX', amp * ux * 22);
            aim('FaceAngleY', amp * uy * 14);
            aim('FaceAngleZ', amp * (ux * 7 - fx * 5) + tilt);
            aim('ParamEyeBallX', amp * Math.max(-1, Math.min(1, -ux * 0.9)));
            aim('ParamEyeBallY', amp * Math.max(-1, Math.min(1, -uy * 0.9)));
            return;
          }

          if (!ts.dragging || !ts.dragFrom) return;
          const dx = e.clientX - ts.dragFrom.x, dy = e.clientY - ts.dragFrom.y;
          if (!ts.dragMoved && Math.hypot(dx, dy) > 8) {
            ts.dragMoved = true;
            cvEl.style.cursor = 'grabbing';
            springK = 80; springC = 6;
            if (window.Doll) Doll.clearMood();
            setStrokeFace({ ParamMouthOpenY: 0.35, JawOpen: 0.2, MouthFunnel: 0.3, BrowInnerUp: 0.8 }, ['圈圈眼']);
          }
          if (ts.dragMoved) {
            dragOff.x = dx * 0.65;
            dragOff.y = dy * 0.65;
            swayTargetX = Math.max(-24, Math.min(24, dx * 0.08));
            swayTargetY = Math.max(-24, Math.min(24, dy * 0.08));
          }
        };

        const onUp = (e) => {
          const ts = touchState;
          if (e.button === 2 && ts.stroking) { endStroke(); return; }
          if (!ts.dragging) return;
          ts.dragging = false;
          cvEl.style.cursor = 'grab';
          if (ts.dragMoved) {
            ts.dragMoved = false;
            springBack();
            springK = 120; springC = 11;
            aimAllZero();
            if (ts.dizzy >= 30) {
              const lvl = ts.dizzy;
              ts.dizzyOn = true;
              ts.dizzyStart = Date.now();
              ts.dizzyDur = 1.6 + lvl * 0.0425;
              ts.dizzyAmp = 0.55 + (lvl / 100) * 0.6;
              springK = 70; springC = 9;
              setStrokeFace({ EyeOpen: 0.6, ParamMouthOpenY: 0.2, JawOpen: 0.1, BrowInnerUp: 0.6 }, lvl >= 65 ? ['圈圈眼', '流冷汗'] : ['圈圈眼']);
              sayWithCue(pickLine(lvl >= 65 ? '头晕重' : '头晕中'));
            } else {
              setStrokeFace({}, []);
              if (window.Doll) Doll.mood('落地');
            }
            return;
          }

          // 短按点击（分区反应 + 2.5秒5连击挨打）
          const hz = hitZone(e.clientX, e.clientY);
          if (!hz) return;
          const now = Date.now();
          ts.clicks = ts.clicks.filter((t) => now - t <= 2500);
          ts.clicks.push(now);
          if (ts.clicks.length >= 5) {
            ts.clicks = [];
            if (window.Doll) Doll.mood('挨打');
            sayWithCue(pickLine('挨打'));
            return;
          }
          if (hz.zone === 'skirt') {
            ts.skirtPokes += 1;
            const moodName = ts.skirtPokes >= 4 ? ['娇羞', '娇羞前倾', '娇羞抚胸'][Math.floor(Math.random() * 3)] : '护裙';
            if (window.Doll) Doll.mood(moodName, hz.side);
            sayWithCue(pickLine(ts.skirtPokes >= 4 ? '娇羞' : '护裙'));
            return;
          }
          ts.skirtPokes = 0;
          const moodMap = { head: '摸头', face: '戳脸', hand: '开心', tail: '震惊', body: '心虚' };
          const nm = moodMap[hz.zone] || '心虚';
          if (window.Doll) Doll.mood(nm, hz.side);
          sayWithCue(pickLine(nm));
        };

        cvEl.style.cursor = 'grab';
        cvEl.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMovePointer, { passive: true });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      }

      let lastHostW = host.clientWidth, lastHostH = host.clientHeight, resizeTimer = 0;
      const scheduleFit = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          const nw = host.clientWidth, nh = host.clientHeight;
          if (Math.abs(nw - lastHostW) >= 4 || Math.abs(nh - lastHostH) >= 4) {
            lastHostW = nw; lastHostH = nh;
            fit();
          }
        }, 70);
      };
      window.addEventListener('resize', scheduleFit);
      if (window.ResizeObserver) {
        new ResizeObserver(() => {
          const nw = host.clientWidth, nh = host.clientHeight;
          if (Math.abs(nw - lastHostW) >= 4 || Math.abs(nh - lastHostH) >= 4) {
            scheduleFit();
          }
        }).observe(host);
      }

      ready = true;
      loading = false;
      syncMenu();
      document.body.classList.add('l2d-on');
    } catch (e) {
      loading = false;
      console.warn('[live2d] boot failed', e && e.message ? e.message : e);
      if (wrap) wrap.innerHTML = '<div class="l2d-err">模型没载进来：' + String((e && e.message) || e) + '</div>';
    }
  }

  /* ---------- 控制台 UI ---------- */
  function ui() {
    let bar = document.getElementById('model-bar');
    if (bar) return bar;
    const stage = document.querySelector('.stage');
    if (!stage) return null;

    bar = document.createElement('div');
    bar.id = 'model-bar';
    bar.className = 'hcon folded';
    bar.innerHTML =
      '<div class="hc-head"><b>造型</b><button class="hc-fold" data-act="fold" title="展开/收起造型面板">▾</button></div>' +
      '<div class="hc-tabs">' +
        '<button data-tab="face" class="on">表情</button>' +
        '<button data-tab="act">动作</button>' +
        '<button data-tab="ward">换装</button>' +
        '<button data-tab="skit">小剧场</button>' +
      '</div>' +
      '<div class="hc-body">' +
        '<div class="hc-pane on" data-pane="face">' + (window.Doll ? Doll.paneFace() : '') + '</div>' +
        '<div class="hc-pane" data-pane="act">' + (window.Doll ? Doll.paneAct() : '') + '</div>' +
        '<div class="hc-pane" data-pane="ward">' +
          WARDROBE.map((g) => '<div class="hc-lbl">' + g.name + '</div><div class="hc-row">' +
            g.opts.map((o) => '<button data-ward="' + g.ch + ':' + o.id + '">' + o.name + '</button>').join('') + '</div>').join('') +
        '</div>' +
        '<div class="hc-pane" data-pane="skit">' + (window.Doll ? Doll.paneSkit() : '') + '</div>' +
      '</div>';
    stage.appendChild(bar);

    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (window.Doll && Doll.onClick(e)) return;
      const d = b.dataset;
      if (d.act === 'fold') {
        bar.classList.toggle('folded');
        b.textContent = bar.classList.contains('folded') ? '▾' : '▴';
        return;
      }
      if (d.tab) {
        bar.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
        bar.querySelectorAll('.hc-pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === d.tab));
        return;
      }
      if (d.ward) {
        const i = d.ward.indexOf(':');
        pickWardrobe(d.ward.slice(0, i), d.ward.slice(i + 1));
      }
    });
    return bar;
  }

  function syncMenu() {
    const bar = document.getElementById('model-bar');
    if (!bar) return;
    bar.querySelectorAll('[data-ward]').forEach((b) => {
      const i = b.dataset.ward.indexOf(':');
      b.classList.toggle('on', wardrobe[b.dataset.ward.slice(0, i)] === b.dataset.ward.slice(i + 1));
    });
  }

  function update(snap) {
    if (!ready || !snap || !snap.her) return;
    const her = snap.her;
    const feel = snap.feel || {};
    moodScore = Number((her.mood && her.mood.score) || 50);
    moodStrain = Number(feel.strain || 0);
    const wasSleeping = sleepingState;
    sleepingState = her.awake === false;
    if (sleepingState && !wasSleeping && window.Doll && typeof Doll.reset === 'function') {
      try { Doll.reset(); } catch {}
    }

    const said = Number(her.said || 0);
    if (lastSaid < 0) lastSaid = said;
    else if (said > lastSaid) {
      const burst = Math.min(3, said - lastSaid);
      lastSaid = said;
      talkUntil = Date.now() + 1100 + burst * 600;
    }
  }

  function init() {
    ui();
    syncMenu();
    pollOps();
    setInterval(pollOps, 1200);
    const tryBoot = () => boot();
    if (document.readyState === 'complete') setTimeout(tryBoot, 60);
    else window.addEventListener('load', () => setTimeout(tryBoot, 60));
  }

  window.HerLive2D = {
    init, update,
    setViewMode,
    getViewMode: () => viewMode,
    toggleViewMode: () => setViewMode(viewMode === 'half' ? 'full' : 'half'),
    mode: () => 'live2d',
    setMode: () => {},
    act: (id) => (window.Doll ? Doll.act(id) : false),
    cue: (s) => (window.Doll ? Doll.cue(s) : false),
    mood: (s, side) => (window.Doll ? Doll.mood(s, side) : false),
    skit: (id) => (window.Doll ? Doll.skit(id) : false),
    eyes: (v) => { window.__eyeForce = (v == null || v === '') ? null : Number(v); },
    realign: () => { try { needAlign(2); } catch {} },
    wardrobe: pickWardrobe,
    face: {
      mood: (id) => (window.Doll && Doll.face(id)),
      eyes: (id) => (window.Doll && Doll.face(id)),
      acc: (id) => (window.Doll && Doll.cue(id)),
      reset: () => (window.Doll && Doll.reset()),
    },
    bubble, dialog,
    hand: (id) => (window.Doll && Doll.hand(id)),
    ops: applyOp, pollOps,
    state: () => ({ wardrobe: { ...wardrobe }, doll: window.Doll ? Doll.state() : null }),
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
