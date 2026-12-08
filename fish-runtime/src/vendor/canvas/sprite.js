// 用三视图正面的像素立绘做角色（不是重画）。原始 RGBA 直接塞进 p5.Image，避开 loadImage。
(function (global) {
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const n = bin.length;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  global.initSprite = function (p) {
    const r = global.SPRITE_RAW;
    if (!r) return null;
    const img = p.createImage(r.w, r.h);
    img.loadPixels();
    const src = b64ToBytes(r.data);
    for (let i = 0; i < r.w * r.h * 4; i++) img.pixels[i] = src[i];
    img.updatePixels();
    global.__SPRITE_IMG = img;
    return img;
  };

  global.drawSprite = function drawSprite(p, T, x, y, h, o) {
    o = o || {};
    const img = global.__SPRITE_IMG;
    if (!img) return;
    const bob = (o.bob === false ? 0 : Math.sin(T * 2.2 + (o.ph || 0)) * h * 0.006);
    const sway = Math.sin(T * 1.6 + (o.ph || 0)) * h * 0.004;
    const w = h * img.width / img.height;
    p.push();
    p.translate(x + sway, y + bob);
    if (o.dir === -1) p.scale(-1, 1);
    p.drawingContext.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
    if (o.shade && o.shade < 1) p.drawingContext.filter = "brightness(" + o.shade + ")";
    p.imageMode(p.CENTER);
    p.noSmooth();
    p.image(img, 0, -h / 2, w, h);
    p.drawingContext.globalAlpha = 1;
    p.drawingContext.filter = "none";
    p.pop();
  };
})(window);
