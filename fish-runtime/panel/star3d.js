/* 三维记忆星图 2.0（2026-12-10 全面重构）
   原生 WebGL 星海着色器（四芒星芒 + 呼吸闪烁 + 关联星座连线高亮）
   + 关键词实时搜索 & 平滑飞镜定位（Fly-To Camera）
   + 悬停即时中文浮窗 + 右侧全息详情与关联记忆一键跳转 + 随机漫游 */
(function () {
  const S = {
    gl: null,
    canvas: null,
    progP: null,
    progE: null,
    buffers: {},
    data: null,
    mode: 'nebula',
    yaw: 0.45,
    pitch: 0.56,
    dist: 1.55,
    // 平滑飞镜目标（为 null 时自由控制）
    fly: null,
    autoSpin: 0.032,
    spinOn: true,
    drag: null,
    moved: 0,
    hover: -1,
    sel: -1,
    searchQuery: '',
    searchHits: [],
    searchCursor: 0,
    adj: null, // 邻接表：点中某星点时高亮所有关联连线与右侧跳转列表
    filters: { level: new Set(), ws: new Set(), prov: new Set() },
    raf: 0,
    t0: performance.now(),
  };

  const M4 = {
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c += 1) {
        for (let r = 0; r < 4; r += 1) {
          let s = 0;
          for (let k = 0; k < 4; k += 1) s += a[k * 4 + r] * b[c * 4 + k];
          o[c * 4 + r] = s;
        }
      }
      return o;
    },
    persp(fovy, aspect, near, far) {
      const f = 1 / Math.tan(fovy / 2);
      const nf = 1 / (near - far);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
    },
    trans(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); },
    rotX(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]); },
    rotY(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]); },
    apply(m, v) {
      const [x, y, z] = v;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
      return [
        (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
        (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
        (m[2] * x + m[6] * y + m[10] * z + m[14]) / w,
      ];
    },
  };

  // 2026-12-10 锐利钻石恒星着色器：针尖级清晰星点，彻底消除模糊雪球与过曝糊团
  const VS_POINT = `
    attribute vec3 aPos;
    attribute vec4 aColor;
    attribute float aSize;
    uniform mat4 uMVP;
    uniform float uScale;
    uniform float uTime;
    uniform vec3 uSel;
    uniform vec3 uHover;
    varying vec4 vColor;
    varying float vStar;
    void main() {
      vec4 clip = uMVP * vec4(aPos, 1.0);
      gl_Position = clip;
      float d = distance(aPos, uSel);
      float h = distance(aPos, uHover);
      float phase = dot(aPos, vec3(19.3, 31.7, 43.1));
      float twinkle = 0.85 + 0.15 * sin(uTime * 2.2 + phase);
      float grow = 1.0;
      vec3 c = aColor.rgb;
      float a = aColor.a * twinkle;
      vStar = 0.0;
      if (d < 0.0008) {
        grow = 2.8 + 0.25 * sin(uTime * 4.2);
        c = vec3(1.0, 0.96, 0.78);
        a = 1.0;
        vStar = 1.0;
      } else if (h < 0.0008) {
        grow = 2.1;
        c = vec3(0.76, 0.97, 1.0);
        a = 1.0;
        vStar = 0.8;
      }
      gl_PointSize = clamp(aSize * uScale * grow / max(0.18, clip.w), 3.8, 30.0);
      vColor = vec4(c, a);
    }`;

  // 片元着色器：饱满明亮星核 + 细腻星彩光环（清晰有形状、不发糊、不过曝）
  const FS_POINT = `
    precision mediump float;
    varying vec4 vColor;
    varying float vStar;
    void main() {
      vec2 d = gl_PointCoord - vec2(0.5);
      float r = length(d) * 2.0;
      if (r > 1.0) discard;
      float crispCore = 1.0 - smoothstep(0.0, 0.52, r);
      float softHalo = pow(max(0.0, 1.0 - r), 2.3) * 0.68;
      float flare = 0.0;
      if (vStar > 0.2) {
        float ax = exp(-abs(d.y) * 26.0) * exp(-abs(d.x) * 4.2);
        float ay = exp(-abs(d.x) * 26.0) * exp(-abs(d.y) * 4.2);
        flare = (ax + ay) * 0.95 * vStar;
      }
      vec3 rgb = mix(vColor.rgb * 1.18, vec3(1.0, 1.0, 1.0), clamp(crispCore * 0.58, 0.0, 1.0));
      float a = clamp((crispCore * 0.95 + softHalo + flare) * vColor.a, 0.0, 1.0);
      if (a < 0.02) discard;
      gl_FragColor = vec4(rgb, a);
    }`;

  const VS_LINE = `
    attribute vec3 aPos;
    attribute vec4 aColor;
    uniform mat4 uMVP;
    varying vec4 vColor;
    void main() {
      gl_Position = uMVP * vec4(aPos, 1.0);
      vColor = aColor;
    }`;

  const FS_LINE = `
    precision mediump float;
    varying vec4 vColor;
    void main() { gl_FragColor = vec4(vColor.rgb * vColor.a, vColor.a); }`;

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader 编译失败');
    return sh;
  }

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'program 链接失败');
    return p;
  }

  function hexToRgb(hex) {
    const h = String(hex || '#7ad4ff').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function initGL() {
    if (S.gl) return S.gl;
    const cv = document.getElementById('star-canvas');
    if (!cv) return null;
    const gl = cv.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false });
    if (!gl) {
      const info = document.getElementById('star-info');
      if (info) info.textContent = '当前浏览器未开启 WebGL，无法渲染三维星图。';
      return null;
    }
    S.canvas = cv;
    S.gl = gl;
    S.progP = program(gl, VS_POINT, FS_POINT);
    S.progE = program(gl, VS_LINE, FS_LINE);
    S.locP = {
      aPos: gl.getAttribLocation(S.progP, 'aPos'),
      aColor: gl.getAttribLocation(S.progP, 'aColor'),
      aSize: gl.getAttribLocation(S.progP, 'aSize'),
      uMVP: gl.getUniformLocation(S.progP, 'uMVP'),
      uScale: gl.getUniformLocation(S.progP, 'uScale'),
      uTime: gl.getUniformLocation(S.progP, 'uTime'),
      uSel: gl.getUniformLocation(S.progP, 'uSel'),
      uHover: gl.getUniformLocation(S.progP, 'uHover'),
    };
    S.locE = {
      aPos: gl.getAttribLocation(S.progE, 'aPos'),
      aColor: gl.getAttribLocation(S.progE, 'aColor'),
      uMVP: gl.getUniformLocation(S.progE, 'uMVP'),
    };
    S.buffers = {
      pos: gl.createBuffer(),
      color: gl.createBuffer(),
      size: gl.createBuffer(),
      epos: gl.createBuffer(),
      ecolor: gl.createBuffer(),
    };
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // 改用标准 Alpha 混合，彻底杜绝几千颗星叠在一起过曝成死白糊球
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return gl;
  }

  function nodeMatchesFilter(n) {
    const F = S.filters;
    if (F.level.size && !F.level.has(n.k)) return false;
    if (F.ws.size && !F.ws.has(n.ws)) return false;
    if (F.prov.size && !F.prov.has(n.prov)) return false;
    return true;
  }

  /**
   * 2026-12-10 清晰四臂旋涡银河 + 外星环（保留清晰优美的四条大旋臂轮廓，彻底去掉中心球蛋，让四臂在正中央自然交汇）：
   */
  function layoutGalaxy(nodes) {
    const n = nodes.length;
    if (!n) return;
    let seed = 20261210;
    const rnd = () => { seed = (seed * 16807 + 11) % 2147483647; return seed / 2147483647; };
    const gauss = () => (rnd() + rnd() + rnd() - 1.5);
    const tilt = 0.28;
    const cosT = Math.cos(tilt), sinT = Math.sin(tilt);

    // 高重要度优先排在旋臂靠中心位置，全部均匀分入 4 条对称清晰的银河大旋臂（无中心球蛋！）
    const ranked = Array.from({ length: n }, (_, i) => i)
      .sort((a, b) => (Number(nodes[b].imp || 1) - Number(nodes[a].imp || 1)) || (Number(nodes[b].t || 0) - Number(nodes[a].t || 0)));
    const armLists = [[], [], [], []];
    for (let j = 0; j < n; j += 1) {
      armLists[j % 4].push(ranked[j]);
    }

    for (let arm = 0; arm < 4; arm += 1) {
      const list = armLists[arm];
      const baseAngle = arm * (Math.PI / 2);
      list.forEach((idx, k) => {
        const u = (k + 0.5) / Math.max(1, list.length);
        if (u > 0.86) {
          // 外围 14% 精致倾斜星环
          const ringAng = baseAngle + ((u - 0.86) / 0.14) * (Math.PI * 0.5) + gauss() * 0.05;
          const rr = 0.64 + gauss() * 0.026;
          const rx = Math.cos(ringAng) * rr;
          const ry0 = gauss() * 0.015;
          const rz0 = Math.sin(ringAng) * rr;
          nodes[idx].x = +rx.toFixed(4);
          nodes[idx].y = +(ry0 * cosT - rz0 * sinT).toFixed(4);
          nodes[idx].z = +(ry0 * sinT + rz0 * cosT).toFixed(4);
        } else {
          // 四条清晰紧致的银河旋臂：直接从中心 r=0.015 自然旋出展开到 0.60，彻底无蛋！
          const p = u / 0.86;
          const r = 0.015 + Math.pow(p, 0.82) * 0.585;
          const spiral = r * 4.6;
          const spread = (0.08 + 0.14 * p) * gauss();
          const ang = baseAngle + spiral + spread;
          const thick = (0.036 * (1 - 0.55 * p)) * gauss();
          nodes[idx].x = +(Math.cos(ang) * r).toFixed(4);
          nodes[idx].y = +(thick + Math.sin(ang * 2) * 0.014 * p).toFixed(4);
          nodes[idx].z = +(Math.sin(ang) * r).toFixed(4);
        }
      });
    }
  }

  function buildBuffers(d) {
    const gl = S.gl;
    layoutGalaxy(d.nodes || []);
    const n = d.nodes.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 4);
    const size = new Float32Array(n);
    S.baseRgb = new Float32Array(n * 3);
    S.nodeCol = new Float32Array(n * 4);
    S.nodeSize = new Float32Array(n);
    S.nodeAlpha = new Float32Array(n);
    S.nodeBaseSize = new Float32Array(n);
    S.active = new Uint8Array(n);
    S.adj = Array.from({ length: n }, () => []);

    const baseScale = n > 2500 ? 0.0112 : 0.0158;
    for (let i = 0; i < n; i += 1) {
      const nd = d.nodes[i];
      const c = hexToRgb(nd.c);
      const imp = Number(nd.imp || 1);
      c[0] = Math.min(1, c[0] * 1.15);
      c[1] = Math.min(1, c[1] * 1.15);
      c[2] = Math.min(1, c[2] * 1.18);
      const a = Math.min(0.98, 0.72 + imp * 0.06);
      const impBoost = imp >= 4 ? 1.55 : imp === 3 ? 1.24 : 1.0;
      const sz = baseScale * impBoost;
      pos[i * 3] = nd.x; pos[i * 3 + 1] = nd.y; pos[i * 3 + 2] = nd.z;
      S.baseRgb[i * 3] = c[0]; S.baseRgb[i * 3 + 1] = c[1]; S.baseRgb[i * 3 + 2] = c[2];
      col[i * 4] = c[0]; col[i * 4 + 1] = c[1]; col[i * 4 + 2] = c[2]; col[i * 4 + 3] = a;
      size[i] = sz;
      S.nodeCol[i * 4] = c[0]; S.nodeCol[i * 4 + 1] = c[1]; S.nodeCol[i * 4 + 2] = c[2]; S.nodeCol[i * 4 + 3] = a;
      S.nodeBaseSize[i] = sz;
      S.nodeSize[i] = sz;
      S.nodeAlpha[i] = a;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.pos);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.color);
    gl.bufferData(gl.ARRAY_BUFFER, col, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.size);
    gl.bufferData(gl.ARRAY_BUFFER, size, gl.DYNAMIC_DRAW);

    const m = d.edges.length;
    const epos = new Float32Array(m * 6);
    const ecol = new Float32Array(m * 8);
    S.edgePairs = new Uint32Array(m * 2);
    S.edgeCount = 0;
    const pairCount = new Map();
    const PAIR_CAP = 320;
    for (let i = 0; i < m; i += 1) {
      const e = d.edges[i];
      const a = d.nodes[e.s], b = d.nodes[e.t];
      if (!a || !b) continue;
      if (S.adj[e.s].length < 24) S.adj[e.s].push(e.t);
      if (S.adj[e.t].length < 24) S.adj[e.t].push(e.s);
      const ka = a.k + '|' + a.ws;
      const kb = b.k + '|' + b.ws;
      const pk = ka < kb ? ka + '>' + kb : kb + '>' + ka;
      const c = pairCount.get(pk) || 0;
      if (c >= PAIR_CAP) continue;
      pairCount.set(pk, c + 1);
      const j = S.edgeCount;
      epos[j * 6] = a.x; epos[j * 6 + 1] = a.y; epos[j * 6 + 2] = a.z;
      epos[j * 6 + 3] = b.x; epos[j * 6 + 4] = b.y; epos[j * 6 + 5] = b.z;
      S.edgePairs[j * 2] = e.s; S.edgePairs[j * 2 + 1] = e.t;
      S.edgeCount += 1;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.epos);
    gl.bufferData(gl.ARRAY_BUFFER, epos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.ecolor);
    gl.bufferData(gl.ARRAY_BUFFER, ecol, gl.DYNAMIC_DRAW);
    S.needsRecolor = true;
  }

  function recolor() {
    const d = S.data;
    if (!d) return;
    const gl = S.gl;
    const n = d.nodes.length;
    const q = S.searchQuery.trim().toLowerCase();
    const hasSearch = q.length > 0;
    const selIdx = S.sel;
    const selNeighbors = selIdx >= 0 && S.adj ? new Set(S.adj[selIdx]) : null;
    const hits = [];

    for (let i = 0; i < n; i += 1) {
      const nd = d.nodes[i];
      const filtOk = nodeMatchesFilter(nd);
      const searchOk = !hasSearch || String(nd.s || '').toLowerCase().includes(q) || String((d.levelNames && d.levelNames[nd.k]) || nd.k || '').toLowerCase().includes(q);
      if (hasSearch && filtOk && searchOk) hits.push(i);
      const on = filtOk && searchOk ? 1 : 0;
      S.active[i] = on;

      let r = S.baseRgb[i * 3], g = S.baseRgb[i * 3 + 1], b = S.baseRgb[i * 3 + 2];
      const baseSz = (S.nodeBaseSize && S.nodeBaseSize[i]) || 0.009;
      let a = on ? (S.nodeAlpha[i] || 0.65) : 0.05;
      let sz = on ? baseSz : baseSz * 0.42;

      if (hasSearch && on) {
        r = 1.0; g = 0.90; b = 0.48; a = 1.0; sz = baseSz * 1.9;
      } else if (selIdx >= 0) {
        if (i === selIdx) {
          r = 1.0; g = 0.98; b = 0.88; a = 1.0; sz = baseSz * 2.1;
        } else if (selNeighbors && selNeighbors.has(i)) {
          r = 0.52; g = 0.96; b = 1.0; a = 0.98; sz = baseSz * 1.45;
        } else if (on) {
          a *= 0.48;
        }
      }
      S.nodeCol[i * 4] = r; S.nodeCol[i * 4 + 1] = g; S.nodeCol[i * 4 + 2] = b; S.nodeCol[i * 4 + 3] = a;
      S.nodeSize[i] = sz;
    }

    S.searchHits = hits;
    updateSearchUI();

    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.color);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.nodeCol);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.size);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.nodeSize);

    const m = S.edgeCount;
    const ecol = new Float32Array(m * 8);
    for (let i = 0; i < m; i += 1) {
      const a = S.edgePairs[i * 2], b = S.edgePairs[i * 2 + 1];
      const isSelEdge = selIdx >= 0 && (a === selIdx || b === selIdx);
      const on = S.active[a] && S.active[b];
      let cr = 0.45, cg = 0.80, cb = 1.0, alpha = 0.014;
      if (isSelEdge) {
        cr = 0.58; cg = 0.96; cb = 1.0; alpha = 0.82;
      } else if (on) {
        const wk = S.data.nodes[a].k === 'knowledge' && S.data.nodes[b].k === 'knowledge';
        alpha = selIdx >= 0 ? 0.018 : (wk ? 0.045 : 0.11);
      }
      for (let v = 0; v < 2; v += 1) {
        ecol[i * 8 + v * 4] = cr;
        ecol[i * 8 + v * 4 + 1] = cg;
        ecol[i * 8 + v * 4 + 2] = cb;
        ecol[i * 8 + v * 4 + 3] = alpha;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.ecolor);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, ecol);
    S.needsRecolor = false;
    updateStats();
  }

  function mvp() {
    const cv = S.canvas;
    const aspect = Math.max(0.2, cv.width / Math.max(1, cv.height));
    const proj = M4.persp((42 * Math.PI) / 180, aspect, 0.05, 50);
    const view = M4.trans(0, 0, -S.dist);
    const rot = M4.mul(M4.rotX(S.pitch), M4.rotY(S.yaw));
    return M4.mul(M4.mul(proj, view), rot);
  }

  /** 平滑飞镜到指定记忆星点 */
  function flyToNode(idx) {
    const d = S.data;
    if (!d || idx < 0 || idx >= d.nodes.length) return;
    const n = d.nodes[idx];
    const targetYaw = Math.atan2(-n.x, n.z);
    const horiz = Math.hypot(n.x, n.z);
    const targetPitch = Math.max(-1.15, Math.min(1.15, Math.atan2(n.y, Math.max(0.08, horiz))));
    const targetDist = Math.max(0.95, Math.min(1.55, Math.hypot(n.x, n.y, n.z) + 0.92));
    // 处理角度最短路径插值
    let dy = targetYaw - S.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    S.fly = {
      t0: performance.now(),
      dur: 720,
      y0: S.yaw, y1: S.yaw + dy,
      p0: S.pitch, p1: targetPitch,
      d0: S.dist, d1: targetDist,
    };
    S.sel = idx;
    S.needsRecolor = true;
    showInfo(idx);
  }

  function draw() {
    const gl = S.gl;
    if (!gl || !S.data) return;
    const cv = S.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = cv.getBoundingClientRect();
    const W = Math.max(320, Math.round(rect.width * dpr));
    const H = Math.max(240, Math.round(rect.height * dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; gl.viewport(0, 0, W, H); }
    if (S.needsRecolor) recolor();
    gl.clear(gl.COLOR_BUFFER_BIT);
    const M = mvp();
    const scale = (H * 0.5) / Math.tan((21 * Math.PI) / 180);
    const tSec = (performance.now() - S.t0) / 1000;

    gl.useProgram(S.progE);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.epos);
    gl.enableVertexAttribArray(S.locE.aPos);
    gl.vertexAttribPointer(S.locE.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.ecolor);
    gl.enableVertexAttribArray(S.locE.aColor);
    gl.vertexAttribPointer(S.locE.aColor, 4, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(S.locE.uMVP, false, M);
    gl.drawArrays(gl.LINES, 0, S.edgeCount * 2);

    gl.useProgram(S.progP);
    const sel = S.sel >= 0 ? S.data.nodes[S.sel] : null;
    const hov = S.hover >= 0 ? S.data.nodes[S.hover] : null;
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.pos);
    gl.enableVertexAttribArray(S.locP.aPos);
    gl.vertexAttribPointer(S.locP.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.color);
    gl.enableVertexAttribArray(S.locP.aColor);
    gl.vertexAttribPointer(S.locP.aColor, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.size);
    gl.enableVertexAttribArray(S.locP.aSize);
    gl.vertexAttribPointer(S.locP.aSize, 1, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(S.locP.uMVP, false, M);
    gl.uniform1f(S.locP.uScale, scale);
    gl.uniform1f(S.locP.uTime, tSec);
    gl.uniform3f(S.locP.uSel, sel ? sel.x : 999, sel ? sel.y : 999, sel ? sel.z : 999);
    gl.uniform3f(S.locP.uHover, hov ? hov.x : 999, hov ? hov.y : 999, hov ? hov.z : 999);
    gl.drawArrays(gl.POINTS, 0, S.data.nodes.length);
  }

  function loop() {
    S.raf = requestAnimationFrame(loop);
    const ov = document.getElementById('star-overlay');
    if (ov && !ov.classList.contains('on')) return;
    if (S.fly) {
      const k = Math.min(1, (performance.now() - S.fly.t0) / S.fly.dur);
      const e = 1 - Math.pow(1 - k, 3); // easeOutCubic
      S.yaw = S.fly.y0 + (S.fly.y1 - S.fly.y0) * e;
      S.pitch = S.fly.p0 + (S.fly.p1 - S.fly.p0) * e;
      S.dist = S.fly.d0 + (S.fly.d1 - S.fly.d0) * e;
      if (k >= 1) S.fly = null;
    } else if (!S.drag && S.spinOn) {
      S.yaw += S.autoSpin * 0.016;
    }
    draw();
  }

  function pick(clientX, clientY) {
    const cv = S.canvas;
    const d = S.data;
    if (!cv || !d) return -1;
    const rect = cv.getBoundingClientRect();
    const M = mvp();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best = -1;
    let bestD = 1e9;
    for (let i = 0; i < d.nodes.length; i += 1) {
      if (S.active && !S.active[i]) continue;
      const n = d.nodes[i];
      const [x, y, z] = M4.apply(M, [n.x, n.y, n.z]);
      const sx = (x * 0.5 + 0.5) * rect.width;
      const sy = (-y * 0.5 + 0.5) * rect.height;
      if (z > 1 || z < -1) continue;
      const dx = sx - px, dy = sy - py;
      const dist = dx * dx + dy * dy;
      if (dist < bestD) { bestD = dist; best = i; }
    }
    return bestD <= 260 ? best : -1;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function updateTooltip(i, clientX, clientY) {
    const tip = document.getElementById('star-tooltip');
    const stage = document.getElementById('star-stage');
    const d = S.data;
    if (!tip || !stage || !d || i < 0) {
      if (tip) tip.classList.remove('on');
      return;
    }
    const n = d.nodes[i];
    const rect = stage.getBoundingClientRect();
    const name = (d.levelNames && d.levelNames[n.k]) || n.k || '记忆';
    const color = (d.levelColors && d.levelColors[n.k]) || '#66e3ff';
    tip.innerHTML = `<div class="st-top"><i style="background:${esc(color)}"></i><b>${esc(name)}</b><span>分量 ${esc(n.imp || 1)}</span></div><div class="st-txt">${esc(String(n.s || '').slice(0, 72))}${String(n.s || '').length > 72 ? '…' : ''}</div>`;
    let left = clientX - rect.left + 16;
    let top = clientY - rect.top - 12;
    if (left + 260 > rect.width) left = Math.max(12, clientX - rect.left - 270);
    if (top + 92 > rect.height) top = Math.max(12, rect.height - 96);
    if (top < 12) top = 12;
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    tip.classList.add('on');
  }

  function showInfo(i) {
    const box = document.getElementById('star-info');
    const badge = document.getElementById('sdp-badge');
    const linksWrap = document.getElementById('sdp-links-wrap');
    const linksBox = document.getElementById('sdp-links');
    const d = S.data;
    if (!box || !d) return;
    if (i < 0) {
      if (badge) badge.textContent = '未选中';
      if (linksWrap) linksWrap.style.display = 'none';
      box.innerHTML = '<div class="sdp-placeholder">点击星海中的任意光点，或在顶部搜索关键词，查看完整记忆内容与关联星轨。</div>';
      return;
    }
    const n = d.nodes[i];
    const name = (d.levelNames && d.levelNames[n.k]) || n.k || '记忆';
    const color = (d.levelColors && d.levelColors[n.k]) || '#66e3ff';
    const when = n.t ? new Date(n.t).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
    const imp = Math.max(1, Math.min(5, Math.round(Number(n.imp || 1))));
    const stars = '★'.repeat(imp) + '☆'.repeat(5 - imp);
    if (badge) {
      badge.textContent = name;
      badge.style.borderColor = color;
      badge.style.color = color;
    }
    box.innerHTML = `
      <div class="sdp-meta">
        <span class="sdp-stars" title="重要度 ${imp}/5">${stars}</span>
        <span class="sdp-time">${esc(when)}</span>
      </div>
      <div class="sdp-content">${esc(n.s || '（空记忆）')}</div>
      <div class="sdp-tags">
        <span>空间：${esc(n.ws || '默认')}</span>
        <span>来源：${esc(n.prov || '记忆库')}</span>
        <span>关联：${esc((S.adj && S.adj[i] ? S.adj[i].length : n.dg) || 0)} 条</span>
      </div>`;

    if (linksWrap && linksBox && S.adj && S.adj[i] && S.adj[i].length) {
      const nb = S.adj[i].slice(0, 10);
      linksWrap.style.display = 'flex';
      linksBox.innerHTML = nb.map((ni) => {
        const nn = d.nodes[ni];
        const nc = (d.levelColors && d.levelColors[nn.k]) || '#66e3ff';
        const nl = (d.levelNames && d.levelNames[nn.k]) || nn.k;
        return `<button type="button" class="sdp-link-item" data-jump="${ni}"><i style="background:${esc(nc)}"></i><span><em>${esc(nl)}</em>${esc(String(nn.s || '').slice(0, 44))}</span></button>`;
      }).join('');
      linksBox.querySelectorAll('[data-jump]').forEach((b) => {
        b.addEventListener('click', () => flyToNode(Number(b.dataset.jump)));
      });
    } else if (linksWrap) {
      linksWrap.style.display = 'none';
    }
  }

  function updateSearchUI() {
    const hitsEl = document.getElementById('star-search-hits');
    const nextBtn = document.getElementById('star-search-next');
    if (!hitsEl || !nextBtn) return;
    if (!S.searchQuery.trim()) {
      hitsEl.textContent = '';
      nextBtn.style.display = 'none';
      return;
    }
    const c = S.searchHits.length;
    hitsEl.textContent = c ? `命中 ${c} 颗` : '无匹配';
    nextBtn.style.display = c > 0 ? 'inline-flex' : 'none';
  }

  function updateStats() {
    const el = document.getElementById('star-stats');
    const d = S.data;
    if (!el || !d) return;
    const on = S.active ? S.active.reduce((a, b) => a + b, 0) : d.nodes.length;
    el.textContent = (on === d.nodes.length ? '' : on.toLocaleString() + ' / ') + d.nodes.length.toLocaleString() + ' 颗记忆星 · ' + S.edgeCount.toLocaleString() + ' 条星轨';
  }

  function buildChips() {
    const d = S.data;
    const lev = document.getElementById('star-levels');
    const wsBox = document.getElementById('star-ws');
    const prov = document.getElementById('star-prov');
    if (!d || !lev) return;
    const levels = Object.entries(d.stats.byLevel || {}).sort((a, b) => b[1] - a[1]);
    lev.innerHTML = levels.map(([k, v]) => '<button class="star-chip" data-lev="' + esc(k) + '"><i style="background:' + esc((d.levelColors || {})[k] || '#7ad4ff') + '"></i>' + esc((d.levelNames || {})[k] || k) + '<b>' + v + '</b></button>').join('') || '<span class="star-empty">暂无</span>';
    wsBox.innerHTML = Object.entries(d.stats.byWs || {}).map(([k, v]) => '<button class="star-chip" data-ws="' + esc(k) + '">' + esc(k) + '<b>' + v + '</b></button>').join('');
    prov.innerHTML = Object.entries(d.stats.byProv || {}).map(([k, v]) => '<button class="star-chip" data-prov="' + esc(k) + '">' + esc(k) + '<b>' + v + '</b></button>').join('');
    lev.querySelectorAll('[data-lev]').forEach((b) => b.addEventListener('click', () => toggle('level', b, 'data-lev')));
    wsBox.querySelectorAll('[data-ws]').forEach((b) => b.addEventListener('click', () => toggle('ws', b, 'data-ws')));
    prov.querySelectorAll('[data-prov]').forEach((b) => b.addEventListener('click', () => toggle('prov', b, 'data-prov')));
  }

  function toggle(kind, btn, attr) {
    const key = btn.getAttribute(attr);
    const set = S.filters[kind];
    if (set.has(key)) { set.delete(key); btn.classList.remove('on'); } else { set.add(key); btn.classList.add('on'); }
    S.needsRecolor = true;
  }

  function resetFilters() {
    S.filters.level.clear();
    S.filters.ws.clear();
    S.filters.prov.clear();
    S.searchQuery = '';
    S.searchHits = [];
    S.searchCursor = 0;
    const inp = document.getElementById('star-search');
    if (inp) inp.value = '';
    document.querySelectorAll('.star-chip.on').forEach((b) => b.classList.remove('on'));
    S.needsRecolor = true;
  }

  async function load(mode) {
    S.mode = mode;
    const stats = document.getElementById('star-stats');
    if (stats) stats.textContent = mode === 'nebula' ? '正在汇聚全部记忆星海…' : '正在连接核心记忆…';
    let r, d;
    if (mode === 'nebula') {
      // 优先走面板 7901 /api/nebula；若旧进程未重启报 502，自动无缝直连 7899 /api/nebula（8000 颗全量星海），再兜底 /api/star
      r = await fetch('/api/nebula').catch(() => ({ ok: false, status: 502 }));
      d = r.ok ? await r.json().catch(() => ({ error: 'bad json' })) : { error: '502' };
      if (!r.ok || d.error) {
        try {
          const r2 = await fetch('http://127.0.0.1:7899/api/nebula');
          const d2 = r2.ok ? await r2.json() : null;
          if (d2 && Array.isArray(d2.nodes) && d2.nodes.length > 0) { r = r2; d = d2; }
        } catch {}
      }
      if (!r.ok || d.error) return load('soul');
    } else {
      r = await fetch('/api/star');
      d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || ('接口 ' + r.status));
    }
    if (mode === 'soul') {
      // 把 /api/star 460 条记忆铺成 3D 旋臂星海，确保任何时候星图都能立即可用
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of d.nodes) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); }
      const span = Math.max(1, maxX - minX, maxY - minY);
      const LEVEL_NAMES = { fact: '事实', event: '事情', episode: '经历', reflection: '复盘', diary: '日记', skill: '本事', knowledge: '知道的', weekly: '这一周' };
      const LEVEL_COLORS = { fact: '#7fd9ff', event: '#ffbe78', episode: '#a99bff', reflection: '#c7b6ff', diary: '#ffd0e0', skill: '#8fe0c0', knowledge: '#9fb6e8' };
      d.nodes = d.nodes.map((n, idx) => {
        const ang = idx * 2.39996;
        const zz = Math.sin(ang) * 0.24;
        return {
          ...n,
          x: (n.x - (minX + maxX) / 2) / span,
          y: -(n.y - (minY + maxY) / 2) / span,
          z: zz,
          ws: n.channel || '鱼魂记忆库',
          prov: 'soul.db',
          k: n.k || 'fact',
          imp: n.imp || 1,
          c: n.c || LEVEL_COLORS[n.k] || '#7fd9ff',
        };
      });
      const byLevel = {};
      for (const n of d.nodes) byLevel[n.k] = (byLevel[n.k] || 0) + 1;
      d.stats = { nodes: d.nodes.length, edges: (d.edges || []).length, byLevel, byWs: { 鱼魂记忆库: d.nodes.length }, byProv: { 'soul.db': d.nodes.length } };
      d.levelNames = LEVEL_NAMES;
      d.levelColors = LEVEL_COLORS;
    }
    S.data = d;
    resetFilters();
    buildBuffers(d);
    buildChips();
    updateStats();
    showInfo(-1);
    draw();
  }

  function bindEvents() {
    const cv = document.getElementById('star-canvas');
    if (!cv || cv.dataset.bound) return;
    cv.dataset.bound = '1';
    cv.style.cursor = 'grab';
    cv.addEventListener('mousedown', (e) => {
      S.fly = null;
      S.drag = { x: e.clientX, y: e.clientY };
      S.moved = 0;
      cv.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', () => { if (S.drag) { S.drag = null; cv.style.cursor = 'grab'; } });
    cv.addEventListener('mousemove', (e) => {
      if (S.drag) {
        const dx = e.clientX - S.drag.x;
        const dy = e.clientY - S.drag.y;
        S.moved += Math.abs(dx) + Math.abs(dy);
        S.drag = { x: e.clientX, y: e.clientY };
        S.yaw += dx * 0.006;
        S.pitch = Math.max(-1.35, Math.min(1.35, S.pitch + dy * 0.006));
        updateTooltip(-1);
        return;
      }
      const i = pick(e.clientX, e.clientY);
      if (i !== S.hover) S.hover = i;
      updateTooltip(i, e.clientX, e.clientY);
    });
    cv.addEventListener('mouseleave', () => { S.hover = -1; updateTooltip(-1); });
    cv.addEventListener('click', (e) => {
      if (S.moved > 6) return;
      const idx = pick(e.clientX, e.clientY);
      if (idx >= 0) {
        flyToNode(idx);
      } else {
        S.sel = -1;
        S.needsRecolor = true;
        showInfo(-1);
      }
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      S.fly = null;
      S.dist = Math.max(0.45, Math.min(6.5, S.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });

    const reset = document.getElementById('star-reset');
    if (reset) reset.addEventListener('click', () => { resetFilters(); S.sel = -1; showInfo(-1); });

    // 搜索框 + 回车/下一颗飞镜定位
    const searchIn = document.getElementById('star-search');
    const nextBtn = document.getElementById('star-search-next');
    const jumpNextHit = () => {
      if (!S.searchHits.length) return;
      const idx = S.searchHits[S.searchCursor % S.searchHits.length];
      S.searchCursor = (S.searchCursor + 1) % S.searchHits.length;
      flyToNode(idx);
    };
    if (searchIn) {
      searchIn.addEventListener('input', () => {
        S.searchQuery = searchIn.value;
        S.searchCursor = 0;
        S.needsRecolor = true;
      });
      searchIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (S.needsRecolor) recolor();
          jumpNextHit();
        }
      });
    }
    if (nextBtn) nextBtn.addEventListener('click', jumpNextHit);

    // 自转开关
    const spinBtn = document.getElementById('star-spin-btn');
    if (spinBtn) {
      spinBtn.addEventListener('click', () => {
        S.spinOn = !S.spinOn;
        spinBtn.classList.toggle('on', S.spinOn);
        spinBtn.textContent = S.spinOn ? '自转中' : '已暂停';
      });
    }

    // 随机漫游到一颗高重要度记忆
    const roamBtn = document.getElementById('star-roam-btn');
    if (roamBtn) {
      roamBtn.addEventListener('click', () => {
        if (!S.data || !S.data.nodes.length) return;
        const pool = [];
        for (let i = 0; i < S.data.nodes.length; i += 1) {
          if (S.active && !S.active[i]) continue;
          if (Number(S.data.nodes[i].imp || 1) >= 3) pool.push(i);
        }
        const pickFrom = pool.length ? pool : S.data.nodes.map((_, i) => i);
        const idx = pickFrom[Math.floor(Math.random() * pickFrom.length)];
        flyToNode(idx);
      });
    }

    // 复位视角
    const homeBtn = document.getElementById('star-home-btn');
    if (homeBtn) {
      homeBtn.addEventListener('click', () => {
        S.fly = { t0: performance.now(), dur: 550, y0: S.yaw, y1: 0.45, p0: S.pitch, p1: 0.56, d0: S.dist, d1: 1.55 };
        S.sel = -1;
        S.needsRecolor = true;
        showInfo(-1);
      });
    }

    // 缩放按钮
    const zin = document.getElementById('star-zoom-in');
    const zout = document.getElementById('star-zoom-out');
    if (zin) zin.addEventListener('click', () => { S.fly = null; S.dist = Math.max(0.45, S.dist * 0.8); });
    if (zout) zout.addEventListener('click', () => { S.fly = null; S.dist = Math.min(6.5, S.dist * 1.25); });
  }

  function open() {
    const gl = initGL();
    if (!gl) return;
    bindEvents();
    if (!S.data) {
      load('nebula').catch((err) => {
        const st = document.getElementById('star-stats');
        if (st) st.textContent = '星云服务未启动（7891）：' + err.message;
      });
    }
    if (!S.raf) loop();
  }

  window.StarView = { open };
})();
