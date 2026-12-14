/* 三维记忆星云（深空天文摄影 · 气态星云盘 + 无闪烁丝滑星尘版）
   核心视觉：
   - 解析式 GLSL FBM 气态星云盘：宏观上呈现优雅柔和的棒状银心 + 宽阔绵延的双翼星云光带（绝不拧成一根根细线，旋转 100% 丝滑无闪烁）
   - 抗锯齿平滑高斯星点：彻底消除 1px 亚像素闪烁/雪花跳动，星海稳重静谧
   - 8,000 颗真实记忆星自然融入星云盘与柔和星簇；默认纯净无杂线，悬停/选中时浮现纤细香槟金星座连线
   - 完整支持：搜索飞镜、随机漫游、三维度筛选、悬停浮窗、全息详情与关联跳转
*/

(async function () {
  const THREE = await import('/vendor/three/three.module.js');
  const { OrbitControls } = await import('/vendor/three/examples/jsm/controls/OrbitControls.js');
  const { EffectComposer } = await import('/vendor/three/examples/jsm/postprocessing/EffectComposer.js');
  const { RenderPass } = await import('/vendor/three/examples/jsm/postprocessing/RenderPass.js');
  const { UnrealBloomPass } = await import('/vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js');
  const { OutputPass } = await import('/vendor/three/examples/jsm/postprocessing/OutputPass.js');

  const GALAXY_RADIUS = 58;
  const DEFAULT_CAM_POS = new THREE.Vector3(0, 42, 82);
  const DEFAULT_TARGET = new THREE.Vector3(0, 0, 0);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
    }[c]));
  }

  function createSoftHaloTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    ctx.clearRect(0, 0, size, size);
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.78)');
    g.addColorStop(0.26, 'rgba(255, 255, 255, 0.32)');
    g.addColorStop(0.58, 'rgba(255, 255, 255, 0.08)');
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  class StarNebula3D {
    constructor() {
      this.canvas = document.getElementById('star-canvas');
      this.overlay = document.getElementById('star-overlay');
      this.stageContainer = document.getElementById('star-stage');

      this.scene = null;
      this.camera = null;
      this.renderer = null;
      this.controls = null;
      this.composer = null;
      this.bloomPass = null;

      this.universeGroup = null;
      this.nebulaDiskMesh = null;
      this.galaxyDust = null;
      this.deepStars = null;

      // 记忆星图数据与对象
      this.data = null;
      this.nodes = [];
      this.edges = [];
      this.adj = [];
      this.activeMask = null;
      this.memoryPoints = null;
      this.highlightEdgeLines = null;
      this.focusHalo = null;

      // 交互状态
      this.isVisible = false;
      this.spinOn = true;
      this.hoveredIdx = -1;
      this.selectedIdx = -1;
      this.searchQuery = '';
      this.searchHits = [];
      this.searchCursor = 0;
      this.filters = { level: new Set(), ws: new Set(), prov: new Set() };

      this.flyAnim = null;
      this.pointerDownPos = null;
      this.animationId = null;
      this.clock = new THREE.Clock();
      this.elapsed = 0;
      this.hasLoadedOnce = false;

      if (this.canvas) {
        this.init();
        this.bindUIControls();
        this.bindCanvasInteraction();
      }
    }

    init() {
      const w = Math.max(320, this.stageContainer?.clientWidth || 960);
      const h = Math.max(240, this.stageContainer?.clientHeight || 640);

      // 纯净深空底色
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x03040a);

      this.camera = new THREE.PerspectiveCamera(46, w / h, 0.2, 900);
      this.camera.position.copy(DEFAULT_CAM_POS);

      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      this.renderer.setSize(w, h, false);
      // 2026-12-11 性能优化：降低pixelRatio减少显存占用和提升帧率
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.02;

      this.controls = new OrbitControls(this.camera, this.canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.06;
      this.controls.rotateSpeed = 0.62;
      this.controls.zoomSpeed = 0.88;
      this.controls.minDistance = 12;
      this.controls.maxDistance = 190;
      this.controls.autoRotate = this.spinOn;
      this.controls.autoRotateSpeed = 0.16; // 极缓慢沉静自转，绝不晃眼
      this.controls.target.copy(DEFAULT_TARGET);

      this.controls.addEventListener('start', () => {
        this.flyAnim = null;
      });

      // 克制柔和的后期辉光（高阈值防止普通星点触发辉光闪烁）
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      // 2026-12-11 性能优化：降低bloom强度减少GPU负载
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        0.24, // 更柔和的微光（从0.34降到0.24）
        0.42,
        0.68  // 更高阈值，减少触发（从0.62提到0.68）
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());

      this.universeGroup = new THREE.Group();
      this.universeGroup.rotation.x = 0.12;
      this.universeGroup.rotation.z = -0.05;
      this.scene.add(this.universeGroup);

      // 1. 宏观连续气态星云盘（核心颜值担当：柔和银心 + 宽阔云带，零闪烁）
      this.createMacroNebulaDisk();
      // 2. 稳重深空远景星
      this.createDeepSpaceStars();
      // 3. 顺应星云盘形态的丝滑抗锯齿星尘
      this.createSmoothGalaxyDust();
      // 4. 选中星点柔和暖金星晕
      this.createFocusHalo();

      window.addEventListener('resize', () => this.onResize());
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.isVisible) this.hide();
      });
    }

    // 1. 宏观程序化气态星云盘（FBM 连续云雾：柔和棒状银心 + 宽阔绵延双翼星云带，绝不拧成细线）
    createMacroNebulaDisk() {
      const diskSize = GALAXY_RADIUS * 3.1;
      const geo = new THREE.PlaneGeometry(diskSize, diskSize, 1, 1);
      geo.rotateX(-Math.PI / 2);

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv * 2.0 - 1.0; // [-1, 1]
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          uniform float uTime;

          // 平滑 2D 噪声与 FBM，营造真实天文摄影里的气态星云与暗尘带
          float hash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
          }
          float noise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
              mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          float fbm(vec2 p) {
            float v = 0.0;
            float a = 0.52;
            mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
            for (int i = 0; i < 5; i++) {
              v += a * noise(p);
              p = rot * p * 2.02;
              a *= 0.5;
            }
            return v;
          }

          void main() {
            vec2 p = vUv;
            float r = length(p);
            if (r > 1.0) discard;

            // 1) 精致柔和的棒状银心（收敛不发糊、不过曝）
            float barAng = 0.35;
            mat2 barRot = mat2(cos(barAng), -sin(barAng), sin(barAng), cos(barAng));
            vec2 bp = barRot * p;
            float barDist = length(vec2(bp.x * 2.25, bp.y * 1.25));
            float coreBright = exp(-barDist * barDist * 95.0) * 0.42;
            float coreHalo = exp(-barDist * barDist * 18.0) * 0.12;

            // 2) 宽阔柔和的双翼气态旋云（极宽角调制 + 低频云雾扰动，连绵成片，绝不是细线）
            float theta = atan(p.y, p.x);
            float swirl = theta - r * 2.35 + 0.4;
            float broadArms = 0.52 + 0.48 * cos(swirl * 2.0);
            broadArms = pow(broadArms, 1.2);

            vec2 cloudCoord = vec2(
              p.x * cos(r * 1.4) - p.y * sin(r * 1.4),
              p.x * sin(r * 1.4) + p.y * cos(r * 1.4)
            );
            float n1 = fbm(cloudCoord * 3.8 + vec2(1.7, 3.1));
            float n2 = fbm(cloudCoord * 7.2 - vec2(4.2, 1.9));
            float dustLane = smoothstep(0.32, 0.72, n2);

            float radialDisk = exp(-r * r * 3.2) * smoothstep(1.0, 0.16, r);
            float outerVeil = exp(-r * r * 1.7) * smoothstep(1.0, 0.22, r) * 0.48;

            float cloudDensity = radialDisk * broadArms * (0.42 + 0.78 * n1) * (0.62 + 0.38 * dustLane);
            cloudDensity += outerVeil * n1 * 0.52;

            // 3) 收敛高级的深空星云色盘：柔白银心 -> 淡月蓝内云 -> 暮靛紫边缘
            vec3 cCore = vec3(0.98, 0.96, 0.94);
            vec3 cInner = vec3(0.46, 0.58, 0.90);
            vec3 cOuter = vec3(0.32, 0.26, 0.58);
            vec3 cWarmTint = vec3(0.84, 0.72, 0.62);

            vec3 diskCol = mix(cInner, cOuter, smoothstep(0.14, 0.76, r));
            diskCol = mix(diskCol, cWarmTint, smoothstep(0.62, 0.92, n1) * 0.18 * (1.0 - r * 0.5));

            vec3 col = diskCol * cloudDensity * 0.44 + cCore * (coreBright + coreHalo * 0.55) + cInner * coreHalo * 0.28;
            float alpha = clamp(cloudDensity * 0.46 + coreBright + coreHalo * 0.55, 0.0, 0.85);
            alpha *= smoothstep(1.0, 0.78, r);

            if (alpha < 0.003) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

      this.nebulaDiskMesh = new THREE.Mesh(geo, mat);
      this.universeGroup.add(this.nebulaDiskMesh);
    }

    // 2. 稳重远景深空星（不闪烁、不跳动）
    createDeepSpaceStars() {
      const count = 1600;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      const alphas = new Float32Array(count);

      const palette = [
        new THREE.Color(0xdbe5ff),
        new THREE.Color(0xf0f4ff),
        new THREE.Color(0xc2cef0),
        new THREE.Color(0xf2e7d5),
      ];

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        const r = 160 + Math.random() * 210;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);

        positions[i3] = r * Math.sin(phi) * Math.cos(theta);
        positions[i3 + 1] = r * Math.cos(phi);
        positions[i3 + 2] = r * Math.sin(phi) * Math.sin(theta);

        const c = palette[Math.floor(Math.random() * palette.length)];
        colors[i3] = c.r;
        colors[i3 + 1] = c.g;
        colors[i3 + 2] = c.b;

        sizes[i] = 1.4 + Math.pow(Math.random(), 2.6) * 2.2;
        alphas[i] = 0.16 + Math.pow(Math.random(), 2.0) * 0.42;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        },
        vertexShader: `
          attribute vec3 aColor;
          attribute float aSize;
          attribute float aAlpha;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vColor = aColor;
            vAlpha = aAlpha;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            // 最小点径 >= 2.6px 保证平滑高斯抗锯齿，杜绝亚像素跳动
            gl_PointSize = clamp(aSize * uPixelRatio * (150.0 / max(30.0, -mv.z)), 2.6, 5.5);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
            if (d > 1.0) discard;
            float glow = exp(-d * d * 5.2);
            gl_FragColor = vec4(vColor, glow * vAlpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      this.deepStars = new THREE.Points(geo, mat);
      this.scene.add(this.deepStars);
    }

    // 3. 顺应星云盘形态的丝滑抗锯齿星尘（7,500 颗，0 闪烁、0 雪花跳动）
    createSmoothGalaxyDust() {
      const count = 7500;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      const alphas = new Float32Array(count);

      const gauss = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2.0) * 0.85;

      const cCore = new THREE.Color(0xfffaf2);
      const cInner = new THREE.Color(0xdbe6ff);
      const cOuter = new THREE.Color(0xa6b2e0);
      const cWarm = new THREE.Color(0xffe7c8);
      const tmp = new THREE.Color();

      const coreCount = Math.floor(count * 0.28);
      const barAngle = 0.35;
      const cosB = Math.cos(barAngle);
      const sinB = Math.sin(barAngle);

      for (let i = 0; i < count; i++) {
        const i3 = i * 3;
        let x, y, z, rNorm;

        if (i < coreCount) {
          // 柔和银心星团
          const u = Math.pow(Math.random(), 1.8);
          const lx = gauss() * (3.2 + u * 7.2);
          const lz = gauss() * (5.6 + u * 10.8);
          x = lx * cosB - lz * sinB;
          z = lx * sinB + lz * cosB;
          y = gauss() * (2.2 * Math.exp(-u * 1.4) + 0.5);
          rNorm = Math.min(1, Math.hypot(x, z) / 24);

          tmp.copy(cCore).lerp(cInner, rNorm * 0.6);
          sizes[i] = 1.6 + Math.pow(Math.random(), 2.4) * 2.2;
          alphas[i] = 0.14 + Math.pow(Math.random(), 1.8) * 0.34;
        } else {
          // 宽阔柔雾盘面星尘（与 FBM 星云盘完全同相位，浑然一体）
          const arm = i % 2;
          const t = Math.pow(Math.random(), 0.82);
          const r = 7.0 + t * (GALAXY_RADIUS * 1.15);
          const baseAng = arm * Math.PI - 0.4 + t * 2.35;
          // 极宽的散射分布，绝不拧成细线
          const ang = baseAng + gauss() * (0.72 + t * 0.55);
          const rr = Math.max(4.0, r + gauss() * (4.0 + t * 8.5));

          x = Math.cos(ang) * rr;
          z = Math.sin(ang) * rr;
          y = gauss() * (2.5 * (1 - t * 0.4) + 0.8);
          rNorm = Math.min(1, rr / (GALAXY_RADIUS * 1.25));

          tmp.copy(cInner).lerp(cOuter, rNorm);
          if (Math.random() < 0.14) tmp.lerp(cWarm, 0.5);

          sizes[i] = 1.5 + Math.pow(Math.random(), 2.8) * 2.5;
          alphas[i] = (0.10 + Math.pow(Math.random(), 2.2) * 0.36) * (1.0 - rNorm * 0.32);
        }

        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;
        colors[i3] = tmp.r;
        colors[i3 + 1] = tmp.g;
        colors[i3 + 2] = tmp.b;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        },
        vertexShader: `
          attribute vec3 aColor;
          attribute float aSize;
          attribute float aAlpha;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vColor = aColor;
            vAlpha = aAlpha;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            // 最小点径 >= 2.8px + 柔和内部高斯核，移动时 100% 平滑不跳动
            gl_PointSize = clamp(aSize * uPixelRatio * (115.0 / max(15.0, -mv.z)), 2.8, 7.5);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
            if (d > 1.0) discard;
            float glow = exp(-d * d * 5.8);
            gl_FragColor = vec4(vColor, glow * vAlpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      this.galaxyDust = new THREE.Points(geo, mat);
      this.universeGroup.add(this.galaxyDust);
    }

    // 4. 选中星点柔和暖金星晕
    createFocusHalo() {
      const tex = createSoftHaloTexture();
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: 0xffe4b0,
        transparent: true,
        opacity: 0.44,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.focusHalo = new THREE.Sprite(mat);
      this.focusHalo.scale.set(5.2, 5.2, 1);
      this.focusHalo.visible = false;
      this.universeGroup.add(this.focusHalo);
    }

    async show() {
      if (this.overlay) this.overlay.classList.add('on');
      this.isVisible = true;
      this.onResize();
      this.startAnimation();
      if (!this.hasLoadedOnce) {
        await this.loadData();
      }
    }

    hide() {
      if (this.overlay) this.overlay.classList.remove('on');
      this.isVisible = false;
      this.hideTooltip();
      this.stopAnimation();
    }

    async loadData() {
      const statsEl = document.getElementById('star-stats');
      if (statsEl) statsEl.textContent = '正在汇聚星海记忆…';

      let d = null;
      try {
        const r = await fetch('/api/nebula');
        if (r.ok) {
          const j = await r.json();
          if (j && Array.isArray(j.nodes) && j.nodes.length > 0) d = j;
        }
      } catch {}

      if (!d) {
        try {
          const r2 = await fetch('/api/star');
          if (r2.ok) {
            const j2 = await r2.json();
            if (j2 && Array.isArray(j2.nodes) && j2.nodes.length > 0) {
              d = this.normalizeStarFallback(j2);
            }
          }
        } catch (e) {
          console.error('[StarNebula3D] 加载记忆数据失败:', e);
        }
      }

      if (!d || !d.nodes || d.nodes.length === 0) {
        if (statsEl) statsEl.textContent = '暂无记忆数据';
        return;
      }

      this.data = d;
      this.nodes = d.nodes;
      this.edges = d.edges || [];
      this.hasLoadedOnce = true;

      this.layoutNaturalGalaxyCoordinates(this.nodes);
      this.buildAdjacency();
      this.resetFiltersState();
      this.buildMemoryConstellation();
      this.buildFilterChips();
      this.updateStats();
      this.renderDetailPanel(-1);
    }

    normalizeStarFallback(d) {
      const LEVEL_NAMES = {
        fact: '事实', event: '事情', episode: '经历', feeling: '感受',
        thought: '念头', reflection: '复盘', stance: '立场', lesson: '学到的',
        knowledge: '知道的', diary: '日记', skill: '本事', weekly: '这一周',
      };
      const LEVEL_COLORS = {
        fact: '#7fd9ff', event: '#ffbe78', episode: '#a99bff', feeling: '#ff8fb1',
        thought: '#8fe3c2', reflection: '#c7b6ff', stance: '#ffd479', lesson: '#9fe08a',
        knowledge: '#9fb6e8', diary: '#ffd0e0', skill: '#8fe0c0',
      };
      const byLevel = {};
      const nodes = d.nodes.map((n) => {
        const k = n.k || 'fact';
        byLevel[k] = (byLevel[k] || 0) + 1;
        return {
          ...n,
          k,
          c: n.c || LEVEL_COLORS[k] || '#7fd9ff',
          ws: n.x2 ? String(n.x2).split(':')[0] : '鱼魂记忆库',
          prov: 'soul.db',
          imp: Number(n.imp) || 1,
          dg: 0,
        };
      });
      return {
        ...d,
        nodes,
        edges: d.edges || [],
        levelNames: LEVEL_NAMES,
        levelColors: LEVEL_COLORS,
        stats: {
          nodes: nodes.length,
          edges: (d.edges || []).length,
          byLevel,
          byWs: { 鱼魂记忆库: nodes.length },
          byProv: { 'soul.db': nodes.length },
        },
      };
    }

    // 与宏观 FBM 气态星云盘同相位的自然星团布局（宽阔柔和、有疏有密、绝无细线）
    layoutNaturalGalaxyCoordinates(nodes) {
      const n = nodes.length;
      if (!n) return;

      let seed = 20261211;
      const rnd = () => {
        seed = (seed * 16807 + 11) % 2147483647;
        return seed / 2147483647;
      };
      const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2.0) * 0.85;

      // 在两翼宽阔星云带内生成 12 个自然星簇中心
      const clusterCenters = [];
      for (let c = 0; c < 12; c++) {
        const arm = c % 2;
        const frac = (c + 0.5) / 12;
        const r = 13 + frac * (GALAXY_RADIUS * 0.78);
        const ang = arm * Math.PI - 0.4 + frac * 2.35 + (rnd() - 0.5) * 0.7;
        clusterCenters.push({
          x: Math.cos(ang) * r,
          y: (rnd() - 0.5) * 3.8,
          z: Math.sin(ang) * r,
          sigma: 5.0 + rnd() * 6.5,
        });
      }

      const ranked = Array.from({ length: n }, (_, i) => i).sort(
        (a, b) => (Number(nodes[b].imp || 1) - Number(nodes[a].imp || 1)) || (Number(nodes[b].t || 0) - Number(nodes[a].t || 0))
      );

      ranked.forEach((idx, rank) => {
        const u = (rank + 0.5) / n;
        let px, py, pz;

        const dice = rnd();
        if (u < 0.08 && dice < 0.55) {
          // 高重要度记忆舒展分布在中内星云带，便于点选和构图
          const arm = rank % 2;
          const t = 0.15 + rnd() * 0.65;
          const r = 11 + t * (GALAXY_RADIUS * 0.72);
          const ang = arm * Math.PI - 0.4 + t * 2.35 + gauss() * 0.65;
          px = Math.cos(ang) * r;
          pz = Math.sin(ang) * r;
          py = gauss() * 2.0;
        } else if (dice < 0.30) {
          const cl = clusterCenters[Math.floor(rnd() * clusterCenters.length)];
          px = cl.x + gauss() * cl.sigma;
          py = cl.y + gauss() * (cl.sigma * 0.24);
          pz = cl.z + gauss() * cl.sigma;
        } else if (dice < 0.88) {
          // 宽阔柔雾盘面分布（与星云 Shader 同相位，宽散射无细线）
          const arm = rank % 2;
          const t = Math.pow(rnd(), 0.82);
          const r = 8.0 + t * (GALAXY_RADIUS * 1.06);
          const ang = arm * Math.PI - 0.4 + t * 2.35 + gauss() * (0.72 + t * 0.52);
          const rr = Math.max(5.0, r + gauss() * (4.0 + t * 7.8));
          px = Math.cos(ang) * rr;
          pz = Math.sin(ang) * rr;
          py = gauss() * (2.4 * (1 - t * 0.4) + 0.7);
        } else {
          const r = 18 + Math.pow(rnd(), 0.72) * (GALAXY_RADIUS * 1.15);
          const ang = rnd() * Math.PI * 2;
          px = Math.cos(ang) * r;
          pz = Math.sin(ang) * r;
          py = gauss() * 4.5;
        }

        nodes[idx].px = px;
        nodes[idx].py = py;
        nodes[idx].pz = pz;
      });
    }

    buildAdjacency() {
      const n = this.nodes.length;
      this.adj = Array.from({ length: n }, () => []);
      for (const e of this.edges) {
        if (e.s >= 0 && e.s < n && e.t >= 0 && e.t < n && e.s !== e.t) {
          this.adj[e.s].push(e.t);
          this.adj[e.t].push(e.s);
        }
      }
    }

    buildMemoryConstellation() {
      if (this.memoryPoints) {
        this.universeGroup.remove(this.memoryPoints);
        this.memoryPoints.geometry.dispose();
        this.memoryPoints.material.dispose();
        this.memoryPoints = null;
      }
      if (this.highlightEdgeLines) {
        this.universeGroup.remove(this.highlightEdgeLines);
        this.highlightEdgeLines.geometry.dispose();
        this.highlightEdgeLines.material.dispose();
        this.highlightEdgeLines = null;
      }

      const n = this.nodes.length;
      const positions = new Float32Array(n * 3);
      const colors = new Float32Array(n * 3);
      const sizes = new Float32Array(n);
      const alphas = new Float32Array(n);
      const flares = new Float32Array(n);

      for (let i = 0; i < n; i++) {
        const node = this.nodes[i];
        positions[i * 3] = node.px;
        positions[i * 3 + 1] = node.py;
        positions[i * 3 + 2] = node.pz;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
      geo.setAttribute('aFlare', new THREE.BufferAttribute(flares, 1));

      // 稳重抗锯齿恒星着色器：彻底去掉高频闪烁，保持平滑高斯衰减，绝不雪花跳动
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        },
        vertexShader: `
          attribute vec3 aColor;
          attribute float aSize;
          attribute float aAlpha;
          attribute float aFlare;
          uniform float uPixelRatio;
          varying vec3 vColor;
          varying float vAlpha;
          varying float vFlare;
          void main() {
            vColor = aColor;
            vAlpha = aAlpha;
            vFlare = aFlare;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            // 最小点径 >= 2.8px 确保平滑亚像素抗锯齿，永不闪烁跳动
            float rawSize = aSize * (1.0 + aFlare * 0.42) * uPixelRatio * (128.0 / max(12.0, -mv.z));
            gl_PointSize = clamp(rawSize, 2.8, 28.0);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          varying vec3 vColor;
          varying float vAlpha;
          varying float vFlare;
          void main() {
            vec2 uv = gl_PointCoord - vec2(0.5);
            float r = length(uv) * 2.0;
            if (r > 1.0) discard;

            // 平滑高斯星核（靠高斯宽度与 alpha 体现精致大小，而非 1px 硬像素）
            float core = exp(-r * r * 14.0);
            float halo = exp(-r * r * 3.8) * 0.35;

            // 选中 / 悬停 / 搜索命中时绽放纤细优雅的四芒星芒
            float flare = 0.0;
            if (vFlare > 0.05) {
              float ax = exp(-abs(uv.y) * 32.0) * exp(-abs(uv.x) * 4.8);
              float ay = exp(-abs(uv.x) * 32.0) * exp(-abs(uv.y) * 4.8);
              flare = (ax + ay) * 0.80 * vFlare;
            }

            vec3 rgb = mix(vColor, vec3(1.0, 0.99, 0.96), clamp(core * 0.68 + flare * 0.35, 0.0, 1.0));
            float alpha = clamp((core * 0.92 + halo + flare) * vAlpha, 0.0, 1.0);
            if (alpha < 0.008) discard;
            gl_FragColor = vec4(rgb, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      this.memoryPoints = new THREE.Points(geo, mat);
      this.universeGroup.add(this.memoryPoints);

      this.refreshNodeVisuals();
      this.refreshHighlightEdges();
    }

    nodeMatchesFilter(n) {
      const F = this.filters;
      if (F.level.size && !F.level.has(n.k)) return false;
      if (F.ws.size && !F.ws.has(n.ws)) return false;
      if (F.prov.size && !F.prov.has(n.prov)) return false;
      return true;
    }

    refreshNodeVisuals() {
      if (!this.memoryPoints || !this.nodes.length) return;

      const geo = this.memoryPoints.geometry;
      const colors = geo.attributes.aColor.array;
      const sizes = geo.attributes.aSize.array;
      const alphas = geo.attributes.aAlpha.array;
      const flares = geo.attributes.aFlare.array;

      const q = this.searchQuery.trim().toLowerCase();
      const hasFilter = this.filters.level.size > 0 || this.filters.ws.size > 0 || this.filters.prov.size > 0;
      const hits = [];
      const activeMask = new Uint8Array(this.nodes.length);

      const focusIdx = this.selectedIdx >= 0 ? this.selectedIdx : this.hoveredIdx;
      const neighborSet = new Set(focusIdx >= 0 && this.adj[focusIdx] ? this.adj[focusIdx] : []);

      const softStarWhite = new THREE.Color(0xdce6fa);
      const warmGold = new THREE.Color(0xffe8b8);
      const softCyan = new THREE.Color(0xd8f3ff);
      const tmp = new THREE.Color();

      for (let i = 0; i < this.nodes.length; i++) {
        const node = this.nodes[i];
        const matchF = this.nodeMatchesFilter(node);
        const matchQ = !q || String(node.s || '').toLowerCase().includes(q) || String(node.ws || '').toLowerCase().includes(q);
        const isActive = matchF && matchQ;

        if (isActive) {
          activeMask[i] = 1;
          if (q) hits.push(i);
        }

        const imp = Math.max(1, Math.min(5, Number(node.imp || 1)));
        const baseSize = 1.65 + Math.pow(imp / 5, 1.6) * 2.1;

        tmp.set(node.c || '#9cb8e8').lerp(softStarWhite, 0.62);

        let size = baseSize;
        // 靠柔和透明度控制远近轻重，让星海有丝绸般的层次感而不刺眼
        let alpha = isActive ? (0.18 + Math.pow(imp / 5, 1.4) * 0.56) : 0.03;
        let flare = (isActive && imp >= 5) ? 0.35 : 0.0;

        if (hasFilter && isActive) {
          tmp.set(node.c || '#9cb8e8').lerp(softStarWhite, 0.32);
          size = baseSize * 1.25;
          alpha = 0.85;
        }

        if (q && isActive) {
          tmp.copy(warmGold);
          size = Math.max(3.0, baseSize * 1.55);
          alpha = 0.96;
          flare = 0.72;
        }

        if (focusIdx >= 0 && i !== focusIdx && !neighborSet.has(i) && !q && !hasFilter) {
          alpha *= 0.62;
        }

        if (neighborSet.has(i)) {
          tmp.copy(warmGold).lerp(softStarWhite, 0.22);
          size = Math.max(3.0, baseSize * 1.55);
          alpha = 0.95;
          flare = 0.52;
        }

        if (i === this.hoveredIdx) {
          tmp.copy(softCyan);
          size = Math.max(3.4, baseSize * 1.8);
          alpha = 1.0;
          flare = 0.82;
        }

        if (i === this.selectedIdx) {
          tmp.setHex(0xfff0c8);
          size = Math.max(4.4, baseSize * 2.25);
          alpha = 1.0;
          flare = 1.0;
        }

        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
        sizes[i] = size;
        alphas[i] = alpha;
        flares[i] = flare;
      }

      geo.attributes.aColor.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
      geo.attributes.aAlpha.needsUpdate = true;
      geo.attributes.aFlare.needsUpdate = true;

      this.activeMask = activeMask;
      this.searchHits = hits;

      if (this.selectedIdx >= 0 && this.nodes[this.selectedIdx]) {
        const sn = this.nodes[this.selectedIdx];
        this.focusHalo.position.set(sn.px, sn.py, sn.pz);
        this.focusHalo.visible = true;
      } else {
        this.focusHalo.visible = false;
      }

      this.updateSearchUI();
      this.updateStats();
    }

    refreshHighlightEdges() {
      if (this.highlightEdgeLines) {
        this.universeGroup.remove(this.highlightEdgeLines);
        this.highlightEdgeLines.geometry.dispose();
        this.highlightEdgeLines.material.dispose();
        this.highlightEdgeLines = null;
      }

      const idx = this.selectedIdx >= 0 ? this.selectedIdx : this.hoveredIdx;
      if (idx < 0 || !this.adj[idx] || this.adj[idx].length === 0) return;

      const src = this.nodes[idx];
      const neighbors = this.adj[idx].slice(0, 16);
      const pos = new Float32Array(neighbors.length * 6);
      const col = new Float32Array(neighbors.length * 6);

      const cStart = new THREE.Color(this.selectedIdx >= 0 ? 0xf5dfb0 : 0xc8e4ff);
      const cEnd = new THREE.Color(0x9fb3d9);

      let ptr = 0;
      for (const ni of neighbors) {
        const dst = this.nodes[ni];
        if (!dst) continue;
        pos[ptr] = src.px; pos[ptr + 1] = src.py; pos[ptr + 2] = src.pz;
        pos[ptr + 3] = dst.px; pos[ptr + 4] = dst.py; pos[ptr + 5] = dst.pz;

        col[ptr] = cStart.r; col[ptr + 1] = cStart.g; col[ptr + 2] = cStart.b;
        col[ptr + 3] = cEnd.r; col[ptr + 4] = cEnd.g; col[ptr + 5] = cEnd.b;
        ptr += 6;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, ptr), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, ptr), 3));

      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.54,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      this.highlightEdgeLines = new THREE.LineSegments(geo, mat);
      this.universeGroup.add(this.highlightEdgeLines);
    }

    pickNodeAt(clientX, clientY) {
      if (!this.nodes.length || !this.camera || !this.canvas) return -1;
      const rect = this.canvas.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;

      this.universeGroup.updateMatrixWorld();
      const worldMat = this.universeGroup.matrixWorld;
      const v = new THREE.Vector3();

      let bestIdx = -1;
      let bestDistSq = 225;

      for (let i = 0; i < this.nodes.length; i++) {
        if (this.activeMask && !this.activeMask[i]) continue;
        const n = this.nodes[i];
        v.set(n.px, n.py, n.pz).applyMatrix4(worldMat).project(this.camera);
        if (v.z < -1 || v.z > 1) continue;

        const sx = (v.x * 0.5 + 0.5) * rect.width;
        const sy = (-v.y * 0.5 + 0.5) * rect.height;
        const dx = sx - mx;
        const dy = sy - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    flyToNode(idx) {
      if (idx < 0 || idx >= this.nodes.length) return;
      this.selectedIdx = idx;
      this.refreshNodeVisuals();
      this.refreshHighlightEdges();
      this.renderDetailPanel(idx);

      const n = this.nodes[idx];
      this.universeGroup.updateMatrixWorld();
      const targetWorld = new THREE.Vector3(n.px, n.py, n.pz).applyMatrix4(this.universeGroup.matrixWorld);

      const dir = this.camera.position.clone().sub(targetWorld);
      if (dir.lengthSq() < 0.01) dir.set(0, 0.4, 1);
      dir.normalize();
      const desiredPos = targetWorld.clone().addScaledVector(dir, 26);
      desiredPos.y = Math.max(desiredPos.y, targetWorld.y + 5.5);

      this.flyAnim = {
        startTime: performance.now(),
        duration: 900,
        fromPos: this.camera.position.clone(),
        toPos: desiredPos,
        fromTarget: this.controls.target.clone(),
        toTarget: targetWorld,
      };
    }

    resetView() {
      this.selectedIdx = -1;
      this.refreshNodeVisuals();
      this.refreshHighlightEdges();
      this.renderDetailPanel(-1);

      this.flyAnim = {
        startTime: performance.now(),
        duration: 800,
        fromPos: this.camera.position.clone(),
        toPos: DEFAULT_CAM_POS.clone(),
        fromTarget: this.controls.target.clone(),
        toTarget: DEFAULT_TARGET.clone(),
      };
    }

    roamRandomMemory() {
      if (!this.nodes.length) return;
      const pool = [];
      for (let i = 0; i < this.nodes.length; i++) {
        if (this.activeMask && !this.activeMask[i]) continue;
        if ((Number(this.nodes[i].imp) || 1) >= 3 && this.adj[i] && this.adj[i].length > 0) pool.push(i);
      }
      const list = pool.length
        ? pool
        : this.nodes.map((_, i) => i).filter((i) => !this.activeMask || this.activeMask[i]);
      if (!list.length) return;
      const pick = list[Math.floor(Math.random() * list.length)];
      this.flyToNode(pick);
    }

    zoomBy(factor) {
      this.flyAnim = null;
      const offset = this.camera.position.clone().sub(this.controls.target);
      const len = THREE.MathUtils.clamp(offset.length() * factor, this.controls.minDistance, this.controls.maxDistance);
      offset.setLength(len);
      this.camera.position.copy(this.controls.target).add(offset);
      this.controls.update();
    }

    bindCanvasInteraction() {
      this.canvas.addEventListener('pointerdown', (e) => {
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (e.buttons !== 0) {
          this.hideTooltip();
          return;
        }
        const hit = this.pickNodeAt(e.clientX, e.clientY);
        if (hit !== this.hoveredIdx) {
          this.hoveredIdx = hit;
          this.canvas.style.cursor = hit >= 0 ? 'pointer' : 'grab';
          this.refreshNodeVisuals();
          if (this.selectedIdx < 0) this.refreshHighlightEdges();
        }
        if (hit >= 0) {
          this.showTooltip(hit, e.clientX, e.clientY);
        } else {
          this.hideTooltip();
        }
      });

      this.canvas.addEventListener('pointerleave', () => {
        if (this.hoveredIdx >= 0) {
          this.hoveredIdx = -1;
          this.refreshNodeVisuals();
          if (this.selectedIdx < 0) this.refreshHighlightEdges();
        }
        this.hideTooltip();
      });

      this.canvas.addEventListener('pointerup', (e) => {
        if (!this.pointerDownPos) return;
        const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        this.pointerDownPos = null;
        if (dist > 6) return;

        const hit = this.pickNodeAt(e.clientX, e.clientY);
        if (hit >= 0) {
          this.flyToNode(hit);
        } else if (this.selectedIdx >= 0) {
          this.selectedIdx = -1;
          this.refreshNodeVisuals();
          this.refreshHighlightEdges();
          this.renderDetailPanel(-1);
        }
      });
    }

    bindUIControls() {
      const closeBtn = document.getElementById('star-close');
      if (closeBtn) closeBtn.addEventListener('click', () => this.hide());

      if (this.overlay) {
        this.overlay.addEventListener('click', (e) => {
          if (e.target === this.overlay) this.hide();
        });
      }

      const homeBtn = document.getElementById('star-home-btn');
      if (homeBtn) homeBtn.addEventListener('click', () => this.resetView());

      const roamBtn = document.getElementById('star-roam-btn');
      if (roamBtn) roamBtn.addEventListener('click', () => this.roamRandomMemory());

      const spinBtn = document.getElementById('star-spin-btn');
      if (spinBtn) {
        spinBtn.addEventListener('click', () => {
          this.spinOn = !this.spinOn;
          this.controls.autoRotate = this.spinOn;
          spinBtn.classList.toggle('on', this.spinOn);
          spinBtn.textContent = this.spinOn ? '自转中' : '已暂停';
        });
      }

      const resetFilterBtn = document.getElementById('star-reset');
      if (resetFilterBtn) {
        resetFilterBtn.addEventListener('click', () => {
          this.resetFiltersState();
          this.refreshNodeVisuals();
        });
      }

      const zoomIn = document.getElementById('star-zoom-in');
      const zoomOut = document.getElementById('star-zoom-out');
      if (zoomIn) zoomIn.addEventListener('click', () => this.zoomBy(0.76));
      if (zoomOut) zoomOut.addEventListener('click', () => this.zoomBy(1.32));

      const searchInput = document.getElementById('star-search');
      const searchNext = document.getElementById('star-search-next');
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          this.searchQuery = searchInput.value;
          this.searchCursor = 0;
          this.refreshNodeVisuals();
        });
        searchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && this.searchHits.length > 0) {
            e.preventDefault();
            const target = this.searchHits[this.searchCursor % this.searchHits.length];
            this.searchCursor = (this.searchCursor + 1) % this.searchHits.length;
            this.flyToNode(target);
          }
        });
      }
      if (searchNext) {
        searchNext.addEventListener('click', () => {
          if (!this.searchHits.length) return;
          const target = this.searchHits[this.searchCursor % this.searchHits.length];
          this.searchCursor = (this.searchCursor + 1) % this.searchHits.length;
          this.flyToNode(target);
        });
      }
    }

    buildFilterChips() {
      const d = this.data;
      if (!d) return;
      const levBox = document.getElementById('star-levels');
      const wsBox = document.getElementById('star-ws');
      const provBox = document.getElementById('star-prov');

      const toggleChip = (kind, btn, attr) => {
        const key = btn.getAttribute(attr);
        const set = this.filters[kind];
        if (set.has(key)) {
          set.delete(key);
          btn.classList.remove('on');
        } else {
          set.add(key);
          btn.classList.add('on');
        }
        this.refreshNodeVisuals();
      };

      if (levBox) {
        const levels = Object.entries(d.stats?.byLevel || {}).sort((a, b) => b[1] - a[1]);
        levBox.innerHTML = levels.map(([k, v]) => {
          const color = (d.levelColors && d.levelColors[k]) || '#7fd9ff';
          const name = (d.levelNames && d.levelNames[k]) || k;
          return `<button type="button" class="star-chip" data-lev="${esc(k)}"><i style="background:${esc(color)}"></i>${esc(name)}<b>${v}</b></button>`;
        }).join('') || '<span class="star-empty">暂无</span>';
        levBox.querySelectorAll('[data-lev]').forEach((b) => {
          b.addEventListener('click', () => toggleChip('level', b, 'data-lev'));
        });
      }

      if (wsBox) {
        const wsEntries = Object.entries(d.stats?.byWs || {}).sort((a, b) => b[1] - a[1]);
        wsBox.innerHTML = wsEntries.map(([k, v]) =>
          `<button type="button" class="star-chip" data-ws="${esc(k)}">${esc(k)}<b>${v}</b></button>`
        ).join('') || '<span class="star-empty">暂无</span>';
        wsBox.querySelectorAll('[data-ws]').forEach((b) => {
          b.addEventListener('click', () => toggleChip('ws', b, 'data-ws'));
        });
      }

      if (provBox) {
        const provEntries = Object.entries(d.stats?.byProv || {}).sort((a, b) => b[1] - a[1]);
        provBox.innerHTML = provEntries.map(([k, v]) =>
          `<button type="button" class="star-chip" data-prov="${esc(k)}">${esc(k)}<b>${v}</b></button>`
        ).join('') || '<span class="star-empty">暂无</span>';
        provBox.querySelectorAll('[data-prov]').forEach((b) => {
          b.addEventListener('click', () => toggleChip('prov', b, 'data-prov'));
        });
      }
    }

    resetFiltersState() {
      this.filters.level.clear();
      this.filters.ws.clear();
      this.filters.prov.clear();
      this.searchQuery = '';
      this.searchHits = [];
      this.searchCursor = 0;
      const inp = document.getElementById('star-search');
      if (inp) inp.value = '';
      document.querySelectorAll('.star-chip.on').forEach((b) => b.classList.remove('on'));
    }

    showTooltip(idx, clientX, clientY) {
      const tip = document.getElementById('star-tooltip');
      if (!tip || !this.stageContainer || idx < 0) return;
      const n = this.nodes[idx];
      const d = this.data || {};
      const rect = this.stageContainer.getBoundingClientRect();
      const name = (d.levelNames && d.levelNames[n.k]) || n.k || '记忆';
      const color = (d.levelColors && d.levelColors[n.k]) || n.c || '#66e3ff';
      const txt = String(n.s || '（无内容）');

      tip.innerHTML = `<div class="st-top"><i style="background:${esc(color)}"></i><b>${esc(name)}</b><span>分量 ${esc(n.imp || 1)}</span></div><div class="st-txt">${esc(txt.slice(0, 72))}${txt.length > 72 ? '…' : ''}</div>`;

      let left = clientX - rect.left + 16;
      let top = clientY - rect.top - 12;
      if (left + 260 > rect.width) left = Math.max(12, clientX - rect.left - 270);
      if (top + 96 > rect.height) top = Math.max(12, rect.height - 100);
      if (top < 12) top = 12;

      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
      tip.classList.add('on');
    }

    hideTooltip() {
      const tip = document.getElementById('star-tooltip');
      if (tip) tip.classList.remove('on');
    }

    renderDetailPanel(idx) {
      const box = document.getElementById('star-info');
      const badge = document.getElementById('sdp-badge');
      const linksWrap = document.getElementById('sdp-links-wrap');
      const linksBox = document.getElementById('sdp-links');
      if (!box) return;

      if (idx < 0 || !this.nodes[idx]) {
        if (badge) {
          badge.textContent = '未选中';
          badge.style.borderColor = '';
          badge.style.color = '';
        }
        if (linksWrap) linksWrap.style.display = 'none';
        box.innerHTML = '<div class="sdp-placeholder">点击星海中的任意光点，或上方搜索关键词，查看完整记忆内容与它的关联星轨。</div>';
        return;
      }

      const n = this.nodes[idx];
      const d = this.data || {};
      const name = (d.levelNames && d.levelNames[n.k]) || n.k || '记忆';
      const color = (d.levelColors && d.levelColors[n.k]) || n.c || '#66e3ff';
      const when = n.t ? new Date(n.t).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
      const imp = Math.max(1, Math.min(5, Math.round(Number(n.imp || 1))));
      const stars = '★'.repeat(imp) + '☆'.repeat(5 - imp);
      const linkCount = this.adj[idx] ? this.adj[idx].length : (n.dg || 0);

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
          <span>关联：${esc(linkCount)} 条</span>
        </div>
      `;

      if (linksWrap && linksBox && this.adj[idx] && this.adj[idx].length > 0) {
        const nb = this.adj[idx].slice(0, 12);
        linksWrap.style.display = 'flex';
        linksBox.innerHTML = nb.map((ni) => {
          const nn = this.nodes[ni];
          const nc = (d.levelColors && d.levelColors[nn.k]) || nn.c || '#66e3ff';
          const nl = (d.levelNames && d.levelNames[nn.k]) || nn.k || '记忆';
          return `<button type="button" class="sdp-link-item" data-jump="${ni}"><i style="background:${esc(nc)}"></i><span><em>${esc(nl)}</em>${esc(String(nn.s || '').slice(0, 44))}</span></button>`;
        }).join('');
        linksBox.querySelectorAll('[data-jump]').forEach((b) => {
          b.addEventListener('click', () => this.flyToNode(Number(b.dataset.jump)));
        });
      } else if (linksWrap) {
        linksWrap.style.display = 'none';
      }
    }

    updateSearchUI() {
      const hitsEl = document.getElementById('star-search-hits');
      const nextBtn = document.getElementById('star-search-next');
      if (!hitsEl || !nextBtn) return;
      if (!this.searchQuery.trim()) {
        hitsEl.textContent = '';
        nextBtn.style.display = 'none';
        return;
      }
      const c = this.searchHits.length;
      hitsEl.textContent = c ? `命中 ${c} 颗` : '无匹配';
      nextBtn.style.display = c > 0 ? 'inline-flex' : 'none';
    }

    updateStats() {
      const el = document.getElementById('star-stats');
      if (!el || !this.nodes.length) return;
      const total = this.nodes.length;
      const active = this.activeMask ? this.activeMask.reduce((a, b) => a + b, 0) : total;
      const edgeCount = this.edges.length;
      el.textContent = (active === total ? '' : `${active.toLocaleString()} / `) +
        `${total.toLocaleString()} 颗记忆星 · ${edgeCount.toLocaleString()} 条星轨`;
    }

    onResize() {
      if (!this.stageContainer || !this.renderer || !this.camera) return;
      const w = this.stageContainer.clientWidth;
      const h = this.stageContainer.clientHeight;
      if (w < 10 || h < 10) return;

      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
      this.composer.setSize(w, h);
      if (this.bloomPass) this.bloomPass.setSize(w, h);
    }

    startAnimation() {
      if (this.animationId) return;
      this.clock.start();

      let lastRenderTime = 0;
      const targetFPS = 45; // 限制到 45 FPS，平衡流畅度和性能
      const frameInterval = 1000 / targetFPS;

      const animate = (currentTime) => {
        if (!this.isVisible) {
          this.animationId = null;
          return;
        }
        this.animationId = requestAnimationFrame(animate);

        // 帧率限制
        const elapsed = currentTime - lastRenderTime;
        if (elapsed < frameInterval) return;
        lastRenderTime = currentTime - (elapsed % frameInterval);

        const dt = Math.min(0.05, this.clock.getDelta());
        this.elapsed += dt;

        // 只在必要时更新
        let needsRender = false;

        if (this.flyAnim) {
          const t = Math.min(1, (performance.now() - this.flyAnim.startTime) / this.flyAnim.duration);
          const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          this.camera.position.lerpVectors(this.flyAnim.fromPos, this.flyAnim.toPos, ease);
          this.controls.target.lerpVectors(this.flyAnim.fromTarget, this.flyAnim.toTarget, ease);
          if (t >= 1) this.flyAnim = null;
          needsRender = true;
        }

        // 只在控制器变化时更新
        if (this.controls.autoRotate || this.controls.enabled) {
          this.controls.update();
          needsRender = true;
        }

        if (this.focusHalo && this.focusHalo.visible) {
          const s = 4.9 + 0.4 * Math.sin(this.elapsed * 1.8);
          this.focusHalo.scale.set(s, s, 1);
          needsRender = true;
        }

        // 只在需要时渲染
        if (needsRender || this.controls.autoRotate) {
          this.composer.render();
        }
      };

      animate(performance.now());
    }

    stopAnimation() {
      if (this.animationId) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      }
      this.clock.stop();
    }
  }

  window.StarNebula3D = new StarNebula3D();
  console.log('[StarNebula3D] 气态星云盘渲染器已就绪');
})();
