/* 三维星云：原生 WebGL，点精灵 + 淡连线。拖动转，滚轮缩放，点一个看它是哪条记忆。
   数据来自 /api/nebula（memory-nebula 全图）或 /api/star（她自己那 460 条）。 */
(function () {
  const S = {
    gl: null,
    canvas: null,
    progP: null,
    progE: null,
    buffers: {},
    data: null,
    mode: 'nebula',
    yaw: 0.65,
    pitch: 0.28,
    dist: 1.95,
    autoSpin: 0.035,
    drag: null,
    moved: 0,
    hover: -1,
    sel: -1,
    filters: { level: new Set(), ws: new Set(), prov: new Set() },
    raf: 0,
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

  const VS_POINT = `
    attribute vec3 aPos;
    attribute vec4 aColor;
    attribute float aSize;
    uniform mat4 uMVP;
    uniform float uScale;
    uniform vec3 uSel;
    uniform vec3 uHover;
    varying vec4 vColor;
    void main() {
      vec4 clip = uMVP * vec4(aPos, 1.0);
      gl_Position = clip;
      float d = distance(aPos, uSel);
      float h = distance(aPos, uHover);
      float grow = 1.0;
      vec3 c = aColor.rgb;
      float a = aColor.a;
      if (d < 0.0008) { grow = 2.4; c = vec3(1.0, 0.98, 0.92); a = 1.0; }
      else if (h < 0.0008) { grow = 1.7; c = vec3(0.92, 0.97, 1.0); a = 1.0; }
      gl_PointSize = aSize * uScale * grow / max(0.08, clip.w);
      vColor = vec4(c, a);
    }`;

  const FS_POINT = `
    precision mediump float;
    varying vec4 vColor;
    void main() {
      vec2 d = gl_PointCoord - vec2(0.5);
      float r = length(d) * 2.0;
      float a = 1.0 - smoothstep(0.15, 1.0, r);
      a = pow(a, 2.2);
      gl_FragColor = vec4(vColor.rgb * a, a * vColor.a);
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
    const h = String(hex || '#8fa6c8').replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function initGL() {
    if (S.gl) return S.gl;
    const cv = document.getElementById('star-canvas');
    if (!cv) return null;
    const gl = cv.getContext('webgl', { antialias: true, alpha: false, premultipliedAlpha: false });
    if (!gl) {
      const info = document.getElementById('star-info');
      if (info) info.textContent = '这台机器的浏览器没开 WebGL，星云只能出二维版。';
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
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.clearColor(0.012, 0.02, 0.035, 1);
    return gl;
  }

  function nodeActive(n) {
    const F = S.filters;
    if (F.level.size && !F.level.has(n.k)) return false;
    if (F.ws.size && !F.ws.has(n.ws)) return false;
    if (F.prov.size && !F.prov.has(n.prov)) return false;
    return true;
  }

  function buildBuffers(d) {
    const gl = S.gl;
    const n = d.nodes.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 4);
    const size = new Float32Array(n);
    S.nodeCol = new Float32Array(n * 4);
    S.nodeSize = new Float32Array(n);
    S.nodeAlpha = new Float32Array(n);
    S.active = new Uint8Array(n);
    const cnt = Object.create(null);
    for (let i = 0; i < n; i += 1) cnt[d.nodes[i].k] = (cnt[d.nodes[i].k] || 0) + 1;
    const alphaFor = (k) => Math.max(0.045, Math.min(0.22, 0.18 * Math.sqrt(320 / (cnt[k] || 1))));
    for (let i = 0; i < n; i += 1) {
      const nd = d.nodes[i];
      const c = hexToRgb(nd.c);
      const rr = Math.hypot(nd.x, nd.z);
      const core = Math.max(0, Math.min(1, (0.34 - rr) / 0.30));
      c[0] = c[0] + (1.0 - c[0]) * core * 0.6;
      c[1] = c[1] + (0.98 - c[1]) * core * 0.6;
      c[2] = c[2] + (0.94 - c[2]) * core * 0.55;
      const a = alphaFor(nd.k);
      const sz = nd.r * 0.0062 * (cnt[nd.k] > 3000 ? 0.92 : 1);
      pos[i * 3] = nd.x; pos[i * 3 + 1] = nd.y; pos[i * 3 + 2] = nd.z;
      col[i * 4] = c[0]; col[i * 4 + 1] = c[1]; col[i * 4 + 2] = c[2]; col[i * 4 + 3] = a;
      size[i] = sz;
      S.nodeCol[i * 4] = c[0]; S.nodeCol[i * 4 + 1] = c[1]; S.nodeCol[i * 4 + 2] = c[2]; S.nodeCol[i * 4 + 3] = a;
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
    const PAIR_CAP = 300;
    for (let i = 0; i < m; i += 1) {
      const e = d.edges[i];
      const a = d.nodes[e.s], b = d.nodes[e.t];
      if (!a || !b) continue;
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
    for (let i = 0; i < n; i += 1) {
      const on = nodeActive(d.nodes[i]) ? 1 : 0;
      S.active[i] = on;
      S.nodeCol[i * 4 + 3] = on ? (S.nodeAlpha[i] || 0.05) : 0.012;
      S.nodeSize[i] = on ? d.nodes[i].r * 0.004 : d.nodes[i].r * 0.0015;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.color);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.nodeCol);
    gl.bindBuffer(gl.ARRAY_BUFFER, S.buffers.size);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, S.nodeSize);

    const m = S.edgeCount;
    const ecol = new Float32Array(m * 8);
    for (let i = 0; i < m; i += 1) {
      const a = S.edgePairs[i * 2], b = S.edgePairs[i * 2 + 1];
      const on = S.active[a] && S.active[b];
      const wk = S.data.nodes[a].k === 'knowledge' && S.data.nodes[b].k === 'knowledge';
      const base = on ? (wk ? 0.0012 : 0.0026) : 0.0005;
      for (let v = 0; v < 2; v += 1) {
        ecol[i * 8 + v * 4] = 0.55;
        ecol[i * 8 + v * 4 + 1] = 0.72;
        ecol[i * 8 + v * 4 + 2] = 1.0;
        ecol[i * 8 + v * 4 + 3] = base;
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
    gl.uniform3f(S.locP.uSel, sel ? sel.x : 999, sel ? sel.y : 999, sel ? sel.z : 999);
    gl.uniform3f(S.locP.uHover, hov ? hov.x : 999, hov ? hov.y : 999, hov ? hov.z : 999);
    gl.drawArrays(gl.POINTS, 0, S.data.nodes.length);
  }

  function loop() {
    S.raf = requestAnimationFrame(loop);
    if (!S.drag) S.yaw += S.autoSpin * 0.016;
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
      const n = d.nodes[i];
      const [x, y, z] = M4.apply(M, [n.x, n.y, n.z]);
      const sx = (x * 0.5 + 0.5) * rect.width;
      const sy = (-y * 0.5 + 0.5) * rect.height;
      if (z > 1 || z < -1) continue;
      const dx = sx - px, dy = sy - py;
      const dist = dx * dx + dy * dy;
      if (dist < bestD) { bestD = dist; best = i; }
    }
    return bestD <= 220 ? best : -1;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function showInfo(i) {
    const box = document.getElementById('star-info');
    const d = S.data;
    if (!box || !d) return;
    if (i < 0) { box.innerHTML = '点一个光点看它是哪条记忆。拖一拖能转，滚轮能放大缩小。'; return; }
    const n = d.nodes[i];
    const when = n.t ? new Date(n.t).toLocaleString('zh-CN', { hour12: false }) : '';
    box.innerHTML = '<b>' + esc((d.levelNames && d.levelNames[n.k]) || n.k) + '</b> · 分量 ' + esc(n.imp) + ' · 连着 ' + esc(n.dg || 0) + ' 条' + (when ? ' · ' + esc(when) : '') + '<br><span>' + esc(n.s) + '</span>';
  }

  function updateStats() {
    const el = document.getElementById('star-stats');
    const d = S.data;
    if (!el || !d) return;
    const on = S.active ? S.active.reduce((a, b) => a + b, 0) : d.nodes.length;
    el.textContent = (on === d.nodes.length ? '' : on.toLocaleString() + ' / ') + d.nodes.length.toLocaleString() + ' 个点 · ' + S.edgeCount.toLocaleString() + ' 根线';
  }

  function buildChips() {
    const d = S.data;
    const lev = document.getElementById('star-levels');
    const wsBox = document.getElementById('star-ws');
    const prov = document.getElementById('star-prov');
    if (!d || !lev) return;
    const levels = Object.entries(d.stats.byLevel || {}).sort((a, b) => b[1] - a[1]);
    lev.innerHTML = levels.map(([k, v]) => '<button class="star-chip" data-lev="' + esc(k) + '"><i style="background:' + esc((d.levelColors || {})[k] || '#8fa6c8') + '"></i>' + esc((d.levelNames || {})[k] || k) + '<b>' + v + '</b></button>').join('') || '<span class="star-empty">暂无</span>';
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
    document.querySelectorAll('.star-chip.on').forEach((b) => b.classList.remove('on'));
    S.needsRecolor = true;
  }

  async function load(mode) {
    S.mode = mode;
    const info = document.getElementById('star-info');
    const stats = document.getElementById('star-stats');
    if (stats) stats.textContent = mode === 'nebula' ? '正在把整张图拉过来' : '正在连她的记忆';
    const r = await fetch(mode === 'nebula' ? '/api/nebula' : '/api/star');
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    if (mode === 'soul') {
      // 她那些是平面坐标，塞进同一个三维空间里
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const n of d.nodes) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); }
      const span = Math.max(1, maxX - minX, maxY - minY);
      d.nodes = d.nodes.map((n) => ({
        ...n,
        x: (n.x - (minX + maxX) / 2) / span,
        y: -(n.y - (minY + maxY) / 2) / span,
        z: (((n.i || 0) % 97) / 97) * 0.35 - 0.17,
        ws: n.channel || '她自己的',
        prov: 'soul',
        k: n.k || 'fact',
        imp: n.imp || 1,
      }));
      d.stats = { nodes: d.nodes.length, edges: d.edges.length, byLevel: {}, byWs: { 她自己的: d.nodes.length }, byProv: { soul: d.nodes.length } };
      d.stats.byLevel = d.nodes.reduce((a, n) => { a[n.k] = (a[n.k] || 0) + 1; return a; }, {});
      d.levelNames = d.levelNames || {};
      d.levelColors = d.levelColors || {};
      S.edgeCount = d.edges.length;
    }
    S.data = d;
    resetFilters();
    buildBuffers(d);
    buildChips();
    updateStats();
    showInfo(-1);
    if (info) info.innerHTML = '点一个光点看它是哪条记忆。拖一拖能转，滚轮能放大缩小。';
    draw();
  }

  function bindEvents() {
    const cv = document.getElementById('star-canvas');
    if (!cv || cv.dataset.bound) return;
    cv.dataset.bound = '1';
    cv.style.cursor = 'grab';
    cv.addEventListener('mousedown', (e) => { S.drag = { x: e.clientX, y: e.clientY }; S.moved = 0; cv.style.cursor = 'grabbing'; });
    window.addEventListener('mouseup', () => { if (S.drag) { S.drag = null; cv.style.cursor = 'grab'; } });
    cv.addEventListener('mousemove', (e) => {
      if (S.drag) {
        const dx = e.clientX - S.drag.x;
        const dy = e.clientY - S.drag.y;
        S.moved += Math.abs(dx) + Math.abs(dy);
        S.drag = { x: e.clientX, y: e.clientY };
        S.yaw += dx * 0.006;
        S.pitch = Math.max(-1.35, Math.min(1.35, S.pitch + dy * 0.006));
        return;
      }
      const i = pick(e.clientX, e.clientY);
      if (i !== S.hover) { S.hover = i; showInfo(i); }
    });
    cv.addEventListener('mouseleave', () => { S.hover = -1; showInfo(-1); });
    cv.addEventListener('click', (e) => {
      if (S.moved > 6) return;
      S.sel = pick(e.clientX, e.clientY);
      showInfo(S.sel);
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      S.dist = Math.max(0.45, Math.min(6.5, S.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });
    const reset = document.getElementById('star-reset');
    if (reset) reset.addEventListener('click', () => { resetFilters(); S.sel = -1; showInfo(-1); });
    document.querySelectorAll('.star-tab').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('.star-tab').forEach((x) => x.classList.toggle('on', x === b));
      load(b.dataset.mode).catch((err) => { const st = document.getElementById('star-stats'); if (st) st.textContent = '读不到：' + err.message; });
    }));
  }

  function open() {
    const gl = initGL();
    if (!gl) return;
    bindEvents();
    if (!S.data) {
      // 2026-12-08：先试 nebula 全图，若 7891 服务未启则自动无缝回退原生 soul 记忆星图（/api/star）
      load('nebula').catch(() => load('soul')).catch((err) => {
        const st = document.getElementById('star-stats');
        if (st) st.textContent = '读不到：' + err.message;
      });
    }
    if (!S.raf) loop();
  }

  window.StarView = { open };
})();
