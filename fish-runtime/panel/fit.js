/* ── fit.js：把面板按 1440×900 设计稿等比缩进窗口 ────────────────────
   在 <head> 里同步执行，保证首帧就带着正确的 --fit，不会闪一下。

   s = min(窗宽/1440, 窗高/900)，夹在 [0.25, 1.25]
   --fit  = s                       → transform:scale(s)
   --fit-w/--fit-h = 窗口尺寸/s      → 设计稿在「多出来的那一轴」上撑满窗口
   （这样字和控件永远等比，不会挤；也不会出现上下/左右黑边，
    多出来的地方交给中间的舞台和列表自己长。）

   其它脚本要用当前缩放比就读 window.__fitScale。 */
(function () {
  var W = 1440, H = 900, MIN = 0.25, MAX = 1.25;
  function apply() {
    var vw = window.innerWidth || W;
    var vh = window.innerHeight || H;
    var s = Math.min(vw / W, vh / H);
    if (!isFinite(s) || s <= 0) s = 1;
    s = Math.max(MIN, Math.min(MAX, s));
    var r = Math.round(s * 10000) / 10000;
    var st = document.documentElement.style;
    st.setProperty('--fit', r);
    st.setProperty('--fit-w', Math.max(W, Math.round(vw / r)) + 'px');
    st.setProperty('--fit-h', Math.max(H, Math.round(vh / r)) + 'px');
    window.__fitScale = r;
    return r;
  }
  var pending = 0;
  function schedule() {
    if (pending) return;
    pending = requestAnimationFrame(function () { pending = 0; apply(); });
  }
  apply();
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule);
  // 第一次布局完再算一次（有些窗口起来时尺寸还不准）
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply, { once: true });
  } else {
    apply();
  }
})();
