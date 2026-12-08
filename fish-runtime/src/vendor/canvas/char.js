// 像素 Q 版角色：蓝发鲸尾女仆（小鱼）。纯几何拼色块，确定性绘制（只依赖 T）。
// drawChar(p, T, x, y, h, opts)：x,y = 脚底中心，h = 站高像素。
// opts: { pose:'stand'|'sit'|'lie', expr:'smile'|'happy'|'blink'|'shy'|'sad'|'wonder', ph }
(function (global) {
  const PAL = {
    deep: '#172644', water: '#294770', wave: '#3d5a8a', foam: '#7fb3c9', ice: '#9cc2e0',
    moon: '#f3ecd9', warm: '#e6b65c', white: '#f7f5ee', paper: '#f4f1e6', ink: '#0b1222',
    dress: '#1b2740', dress2: '#26344f', apron: '#f4f1e6',
    skin: '#f6e0d2', blush: '#e2a3a3', hair: '#294770', hair2: '#456f9e', hair3: '#7fb3c9',
    star: '#e8ecf5', gold: '#e6b65c'
  };

  global.drawChar = function drawChar(p, T, x, y, h, o = {}) {
    const expr = o.expr || 'smile';
    const pose = o.pose || 'stand';
    const ph = o.ph || 0;
    const bob = Math.sin(T * 2.2 + ph) * h * 0.005;
    const sway = Math.sin(T * 1.6 + ph) * h * 0.012;

    // 竖直骨架（脚底为 0，向上为负）
    const headR = h * 0.20;                  // 头半径 → 头占 0.40h
    const headCy = -(h - headR);             // 头顶贴 h
    const neckTop = headCy + headR * 0.86;
    const bodyTop = neckTop + h * 0.005;
    const bodyH = h * 0.28;
    const bodyBot = bodyTop + bodyH;
    const skirtBot = bodyBot + h * 0.11;
    const legTop = skirtBot - h * 0.015;
    const legBot = -h * 0.03;

    p.push();
    p.translate(x, y + bob);
    p.noStroke();

    // 影子
    p.fill('rgba(8,12,24,0.42)');
    p.ellipse(0, 1, h * 0.44, h * 0.055);

    // ── 尾巴（身后） ──
    const tw = Math.sin(T * 1.8 + ph) * h * 0.04;
    const tailY = skirtBot - h * 0.03;
    p.fill(PAL.water);
    p.beginShape();
    p.vertex(h * 0.10, tailY - h * 0.03);
    p.vertex(h * 0.36 + tw, tailY + h * 0.09);
    p.vertex(h * 0.60 + tw * 1.5, tailY + h * 0.15);
    p.vertex(h * 0.57 + tw * 1.5, tailY + h * 0.23);
    p.vertex(h * 0.28, tailY + h * 0.17);
    p.endShape(p.CLOSE);
    p.fill(PAL.wave);
    p.triangle(h * 0.57 + tw * 1.5, tailY + h * 0.12, h * 0.80 + tw * 1.7, tailY + h * 0.01, h * 0.74 + tw * 1.6, tailY + h * 0.28);
    p.fill(PAL.foam);
    for (let i = 0; i < 5; i++) {
      const t = i / 5;
      p.rect(h * (0.16 + t * 0.32) + tw * t, tailY + h * (0.02 + t * 0.11), h * 0.013, h * 0.013);
    }

    // ── 腿 / 过膝袜 / 鞋 ──
    if (pose === 'sit' || pose === 'lie') {
      // 坐姿：裙摆前露出两只并拢的膝盖
      for (const s of [-1, 1]) {
        p.fill(PAL.paper);
        p.rect(s * h * 0.075 - h * 0.055, skirtBot - h * 0.06, h * 0.11, h * 0.06, h * 0.025);
        p.fill(PAL.hair3);
        p.rect(s * h * 0.075 - h * 0.055, skirtBot - h * 0.06, h * 0.11, h * 0.014, h * 0.006);
      }
    } else {
      const legW = h * 0.072;
      const gap = h * 0.048;
      for (const s of [-1, 1]) {
        const lx = s * gap - legW / 2;
        p.fill(PAL.skin); p.rect(lx, legTop, legW, legBot - legTop - h * 0.03);
        p.fill(PAL.paper); p.rect(lx, legTop + h * 0.025, legW, legBot - legTop - h * 0.065);
        p.fill(PAL.hair3); p.rect(lx, legTop + h * 0.025, legW, h * 0.02);
        p.fill(PAL.dress); p.rect(lx - h * 0.012, legBot - h * 0.05, legW + h * 0.024, h * 0.05, h * 0.012);
        p.fill(PAL.gold); p.rect(lx - h * 0.012, legBot - h * 0.054, legW + h * 0.024, h * 0.012, h * 0.006);
      }
    }

    // ── 裙子 ──
    p.fill(PAL.dress);
    p.beginShape();
    p.vertex(-h * 0.135, bodyBot - h * 0.04);
    p.vertex(h * 0.135, bodyBot - h * 0.04);
    p.vertex(h * 0.30 + sway * 0.5, skirtBot);
    p.vertex(-h * 0.30 - sway * 0.5, skirtBot);
    p.endShape(p.CLOSE);
    p.fill(PAL.dress2); p.rect(-h * 0.30 - sway * 0.5, skirtBot - h * 0.02, h * 0.60 + sway, h * 0.02);
    p.fill(PAL.paper);
    for (let i = -26; i <= 22; i += 4) p.rect(h * i / 100, skirtBot - h * 0.013, h * 0.040, h * 0.013);

    // ── 上身 ──
    p.fill(PAL.dress); p.rect(-h * 0.125, bodyTop, h * 0.25, bodyH, h * 0.03);
    p.fill(PAL.apron); p.rect(-h * 0.055, bodyTop + h * 0.012, h * 0.11, bodyH - h * 0.02, h * 0.02);
    p.fill(PAL.dress2); p.rect(-h * 0.045, bodyTop + h * 0.006, h * 0.09, h * 0.032, h * 0.012);
    p.fill(PAL.hair3); p.rect(-h * 0.015, bodyTop + h * 0.015, h * 0.03, h * 0.024, h * 0.008);

    // ── 手臂 ──
    for (const s of [-1, 1]) {
      const ax = s * h * 0.145;
      p.fill(PAL.dress);
      p.rect(ax - h * 0.032, bodyTop + h * 0.006, h * 0.064, h * 0.045, h * 0.02); // 泡泡袖
      p.rect(ax - h * 0.019, bodyTop + h * 0.034, h * 0.038, bodyH * 0.88, h * 0.014);
      p.fill(PAL.gold);
      p.rect(ax - h * 0.023, bodyTop + h * 0.036, h * 0.046, h * 0.012, h * 0.005);
      p.fill(PAL.skin);
      p.ellipse(ax, bodyTop + h * 0.034 + bodyH * 0.92, h * 0.044, h * 0.044);
    }

    // ── 脖子 ──
    p.fill(PAL.skin); p.rect(-h * 0.025, neckTop - h * 0.012, h * 0.05, h * 0.03);

    // ── 后发 ──
    p.fill(PAL.hair);
    p.ellipse(0, headCy + headR * 0.08, headR * 2.16, headR * 2.20);
    // 两侧长发（贴身垂到胸口）
    for (const s of [-1, 1]) {
      p.beginShape();
      p.vertex(s * headR * 0.88, headCy - headR * 0.30);
      p.vertex(s * headR * 1.10, headCy + headR * 1.35);
      p.vertex(s * headR * 0.50, headCy + headR * 1.42);
      p.vertex(s * headR * 0.46, headCy - headR * 0.25);
      p.endShape(p.CLOSE);
    }

    // ── 脸 ──
    p.fill(PAL.skin);
    p.ellipse(0, headCy + headR * 0.12, headR * 1.66, headR * 1.60);
    p.fill(PAL.blush);
    p.ellipse(-headR * 0.58, headCy + headR * 0.46, headR * 0.36, headR * 0.24);
    p.ellipse(headR * 0.58, headCy + headR * 0.46, headR * 0.36, headR * 0.24);

    // ── 刘海（中分两片） ──
    p.fill(PAL.hair2);
    p.beginShape();
    p.vertex(-headR * 0.86, headCy - headR * 0.22);
    p.vertex(headR * 0.86, headCy - headR * 0.22);
    p.vertex(headR * 0.62, headCy - headR * 0.66);
    p.vertex(0, headCy - headR * 0.88);
    p.vertex(-headR * 0.62, headCy - headR * 0.66);
    p.endShape(p.CLOSE);
    // 中缝 + 两片斜刘海
    p.fill(PAL.hair);
    p.triangle(-headR * 0.86, headCy - headR * 0.50, -headR * 0.34, headCy - headR * 0.78, -headR * 0.20, headCy - headR * 0.16);
    p.triangle(headR * 0.86, headCy - headR * 0.50, headR * 0.34, headCy - headR * 0.78, headR * 0.20, headCy - headR * 0.16);
    // 呆毛
    p.fill(PAL.hair2); p.rect(-h * 0.006, headCy - headR * 1.30, h * 0.012, h * 0.045);

    // 发箍 + 鲸鱼发夹
    p.fill(PAL.paper); p.rect(-headR * 0.86, headCy - headR * 0.84, headR * 1.72, h * 0.014, h * 0.007);
    p.fill(PAL.ice);
    p.ellipse(headR * 0.74, headCy - headR * 0.60, h * 0.048, h * 0.030);
    p.triangle(headR * 0.74 + h * 0.024, headCy - headR * 0.60, headR * 0.74 + h * 0.041, headCy - headR * 0.71, headR * 0.74 + h * 0.041, headCy - headR * 0.49);

    // ── 眼睛 ──
    const ey = headCy + headR * 0.20;
    const eW = headR * 0.30, eH = headR * 0.40;
    const closed = Math.sin(T * 2.4 + ph) > 0.96 || expr === 'blink' || expr === 'happy';
    if (closed) {
      p.stroke(PAL.ink); p.strokeWeight(Math.max(2, h * 0.0035)); p.noFill();
      p.arc(-headR * 0.32, ey, eW * 1.25, eH * 0.75, Math.PI * 1.12, Math.PI * 1.88);
      p.arc(headR * 0.32, ey, eW * 1.25, eH * 0.75, Math.PI * 1.12, Math.PI * 1.88);
      p.noStroke();
    } else {
      for (const s of [-1, 1]) {
        const ex = s * headR * 0.32;
        p.fill(PAL.ink); p.rect(ex - eW / 2, ey - eH / 2, eW, eH, eW * 0.45);
        p.fill(PAL.hair3); p.rect(ex - eW * 0.28, ey - eH * 0.12, eW * 0.56, eH * 0.52, eW * 0.28);
        p.fill(PAL.star); p.rect(ex - eW * 0.10, ey - eH * 0.24, eW * 0.22, eH * 0.20);
      }
    }
    p.stroke(PAL.hair); p.strokeWeight(Math.max(1.5, h * 0.003));
    p.line(-headR * 0.48, ey - eH * 0.86, -headR * 0.16, ey - eH * 0.94);
    p.line(headR * 0.16, ey - eH * 0.94, headR * 0.48, ey - eH * 0.86);
    p.noStroke();

    // ── 嘴 ──
    const my = headCy + headR * 0.66;
    if (expr === 'happy' || expr === 'smile') {
      p.fill(PAL.ink); p.arc(0, my, h * 0.034, h * 0.024, 0, Math.PI);
    } else if (expr === 'sad') {
      p.stroke(PAL.ink); p.strokeWeight(Math.max(1.5, h * 0.003));
      p.line(-h * 0.013, my, h * 0.013, my + h * 0.004); p.noStroke();
    } else if (expr === 'shy') {
      p.stroke(PAL.ink); p.strokeWeight(Math.max(1.5, h * 0.003));
      p.line(-h * 0.012, my, h * 0.012, my); p.noStroke();
    } else {
      p.fill(PAL.ink); p.ellipse(0, my, h * 0.019, h * 0.017);
    }

    // ── 光环 ──
    p.noFill(); p.stroke(PAL.paper); p.strokeWeight(Math.max(2, h * 0.0035));
    p.ellipse(0, headCy - headR * 1.26, headR * 1.80, headR * 0.50);
    p.noStroke();

    p.pop();
  };
})(window);
