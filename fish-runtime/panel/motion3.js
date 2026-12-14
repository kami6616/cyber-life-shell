/* motion3.json 播放器 —— 严格遵循 Live2D Cubism 3/4 Motion3 规范：
 * Segments 为链式数组：[t0, v0, type, ...params, t1, v1, type, ...params, t2, v2, ...]
 *   type 0 = Linear  : [t1, v1]
 *   type 1 = Bezier  : [c1x, c1y, c2x, c2y, t1, v1]（绝对时间与绝对数值，即 P0=(t0,v0), P1=(c1x,c1y), P2=(c2x,c2y), P3=(t1,v1)）
 *   type 2 = Stepped : [t1, v1]
 *   type 3 = InvStep : [t1, v1]
 */
(function () {
  function parseSegs(segs) {
    var out = [];
    if (!segs || segs.length < 2) return out;
    var t0 = segs[0], v0 = segs[1];
    var i = 2, n = segs.length;
    while (i < n) {
      var type = segs[i++];
      if (type === 1) {
        if (i + 5 >= n) break;
        var c1x = segs[i], c1y = segs[i + 1], c2x = segs[i + 2], c2y = segs[i + 3], t1 = segs[i + 4], v1 = segs[i + 5];
        i += 6;
        out.push({ t0: t0, v0: v0, type: 1, c1x: c1x, c1y: c1y, c2x: c2x, c2y: c2y, t1: t1, v1: v1 });
        t0 = t1; v0 = v1;
      } else {
        if (i + 1 >= n) break;
        var nt = segs[i], nv = segs[i + 1];
        i += 2;
        out.push({ t0: t0, v0: v0, type: type, t1: nt, v1: nv });
        t0 = nt; v0 = nv;
      }
    }
    return out;
  }

  function evalBezier(s, t) {
    var lo = 0, hi = 1, u = 0.5;
    for (var k = 0; k < 14; k++) {
      u = (lo + hi) * 0.5;
      var iu = 1 - u;
      var x = iu * iu * iu * s.t0 + 3 * iu * iu * u * s.c1x + 3 * iu * u * u * s.c2x + u * u * u * s.t1;
      if (x < t) lo = u; else hi = u;
    }
    var iu2 = 1 - u;
    return iu2 * iu2 * iu2 * s.v0 + 3 * iu2 * iu2 * u * s.c1y + 3 * iu2 * u * u * s.c2y + u * u * u * s.v1;
  }

  function sample(segs, t) {
    if (!segs.length) return 0;
    if (t <= segs[0].t0) return segs[0].v0;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (t > s.t1) continue;
      var span = s.t1 - s.t0;
      if (span <= 1e-6) return s.v1;
      if (s.type === 2) return s.v0;
      if (s.type === 3) return t > s.t0 ? s.v1 : s.v0;
      if (s.type === 1) return evalBezier(s, t);
      return s.v0 + (s.v1 - s.v0) * ((t - s.t0) / span);
    }
    return segs[segs.length - 1].v1;
  }

  function parse(j) {
    var meta = j.Meta || {};
    var curves = (j.Curves || []).map(function (c) {
      return {
        id: c.Id,
        segs: parseSegs(c.Segments || []),
        fadeIn: c.FadeInTime == null ? 0.2 : c.FadeInTime,
        fadeOut: c.FadeOutTime == null ? 0 : c.FadeOutTime,
      };
    });
    return { dur: meta.Duration || 1, loop: !!meta.Loop, curves: curves };
  }

  var cache = {};

  window.Motion3 = {
    parse: parse,
    sample: sample,
    load: function (url) {
      if (!cache[url]) {
        cache[url] = fetch(url).then(function (r) {
          if (!r.ok) throw new Error('motion ' + url + ' ' + r.status);
          return r.json();
        }).then(parse);
      }
      return cache[url];
    },
    play: function (model, motion, opt) {
      opt = opt || {};
      var cm = model.internalModel.coreModel;
      var idx = {};
      try {
        var ids = cm._model.parameters.ids;
        for (var i = 0; i < ids.length; i++) idx[ids[i]] = i;
      } catch (e) {}
      var t = opt.from || 0;
      var stopped = false;
      var skip = {};
      (opt.skip || []).forEach(function (k) { skip[k] = 1; });
      var isLoop = opt.loop != null ? !!opt.loop : !!motion.loop;
      var fadeOverride = opt.fadeIn != null ? Number(opt.fadeIn) : null;
      var startSnap = null;
      var getP = function (id) {
        if (idx[id] == null) return 0;
        try { return cm.getParameterValueByIndex(idx[id]); } catch (e) { return 0; }
      };
      var setP = function (id, v) {
        try { cm.setParameterValueById(id, v, 1); } catch (e) {}
      };
      return {
        get done() { return !isLoop && t >= motion.dur; },
        get time() { return t; },
        tick: function (dt) {
          if (stopped) return;
          if (!startSnap) {
            startSnap = {};
            for (var k = 0; k < motion.curves.length; k++) {
              var cid = motion.curves[k].id;
              if (!skip[cid]) startSnap[cid] = getP(cid);
            }
          }
          t += dt;
          if (isLoop && t > motion.dur) t -= motion.dur * Math.floor(t / motion.dur);
          var tt = Math.min(t, motion.dur);
          for (var i = 0; i < motion.curves.length; i++) {
            var c = motion.curves[i];
            if (skip[c.id]) continue;
            var v = sample(c.segs, tt);
            var fi = fadeOverride != null ? fadeOverride : c.fadeIn;
            if (fi > 0 && t < fi) {
              var k2 = Math.max(0, Math.min(1, t / fi));
              var s0 = startSnap[c.id] || 0;
              v = s0 + (v - s0) * k2;
            }
            setP(c.id, v);
          }
        },
        endValues: function () {
          var vals = {};
          for (var i = 0; i < motion.curves.length; i++) {
            var c = motion.curves[i];
            if (skip[c.id]) continue;
            vals[c.id] = c.segs.length ? c.segs[c.segs.length - 1].v1 : 0;
          }
          return vals;
        },
        stop: function () { stopped = true; },
      };
    },
  };
})();
