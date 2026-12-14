/* 桌宠动作 / 表情 / 组合 / 小剧场引擎 —— 一比一对齐 C:\Users\admin\大肥鱼插件\src\FishPet\Body.cs + Behavior.cs + renderer/main.cpp。
 * 核心原则：
 *   1. 三队列 Motion3（IDLE / 左手抚胸 / 右手竖手指·狗尾草·脱捕），左右手互不掐断、不覆写；
 *   2. 保持动作按通道（tilt/turn/pitch/lean/gaze/eyes/brows/mouth）互斥并自由叠加，带 0.15s 指数平滑；
 *   3. 脸上表情 / 原版开关 / 临时道具带平滑淡入淡出（overlays）；
 *   4. 关键帧动作（tracks）使用 Smoothstep 插值，多个动作可叠加在保持姿势与鼠标跟随之上；
 *   5. 完整支持 Body.cs 的 Cue 语法（微/大/快/慢、×N、:左/:右/:上/:下、-取消、恢复、Combos 与跳舞）。
 */
(function () {
  var S = { getModel: function () { return null; } };
  var FACES = {};
  var ACTIONS = {};
  var ACTIONS_LIST = [];
  var SKITS = [];

  // -------------------- 1. 动作词库（完全对齐 Body.cs Words & Dance/Groove） --------------------
  function fmtTrack(keys, mulX, mulT) {
    return keys.map(function (kv) { return [kv[0] * (mulT || 1), kv[1] * (mulX || 1)]; });
  }
  function repeatKeys(times, each, down, back, downVal, backVal, rest) {
    var keys = [[0, 0]];
    var at = 0;
    for (var i = 0; i < times; i++) {
      keys.push([at + down, downVal]);
      keys.push([at + back, backVal]);
      at += each;
    }
    keys.push([at + rest, 0]);
    return keys;
  }
  function danceTrack(size, beats, hits, dip, stretch) {
    stretch = stretch || 1;
    var gaps = beats.map(function (b) { return b / 0.7 * stretch; });
    var times = [gaps[0] / 2];
    for (var i = 1; i < hits.length; i++) times.push(times[i - 1] + (gaps[i - 1] + gaps[i]) / 2);
    var end = gaps.reduce(function (a, b) { return a + b; }, 0);
    function track(amount, extra, atFn, lag) {
      lag = lag || 0;
      var k = [[0, 0]];
      for (var j = 0; j < hits.length; j++) {
        k.push([times[j] + lag, atFn(j) * amount * size]);
        if (j + 1 < hits.length && dip && Math.sign(hits[j]) === Math.sign(hits[j + 1])) {
          k.push([(times[j] + times[j + 1]) / 2 + lag, atFn(j) * amount * extra * size]);
        }
      }
      k.push([end + lag, 0]);
      return k;
    }
    function arch(high, low, lag) {
      lag = lag || 0;
      var k = [[0, 0]];
      for (var j = 0; j < hits.length; j++) {
        k.push([times[j] + lag, low * size]);
        if (j + 1 < hits.length) {
          var same = Math.sign(hits[j]) === Math.sign(hits[j + 1]);
          k.push([(times[j] + times[j + 1]) / 2 + lag, (same ? high * 0.25 : high) * size]);
        }
      }
      k.push([end + lag, 0]);
      return k;
    }
    var HeadLag = 0.14;
    return {
      ParamBodyAngleX: track(13, 0.55, function (i) { return hits[i]; }, 0),
      ParamBodyAngleZ: track(6.5, 0.55, function (i) { return hits[i]; }, 0),
      ViewRoll: track(2.5, 0.55, function (i) { return hits[i]; }, 0),
      ViewX: track(0.02, 0.55, function (i) { return hits[i]; }, 0),
      FaceAngleX: track(-19, 0.55, function (i) { return hits[i]; }, HeadLag),
      FaceAngleZ: track(-8, 0.55, function (i) { return hits[i]; }, HeadLag),
      FaceAngleY: arch(9.5, -4.5, HeadLag),
    };
  }
  function grooveTrack(size, beats, hits, stretch) {
    stretch = stretch || 1;
    var gaps = beats.map(function (b) { return b / 0.7 * stretch; });
    var times = [gaps[0] / 2];
    for (var i = 1; i < hits.length; i++) times.push(times[i - 1] + (gaps[i - 1] + gaps[i]) / 2);
    var end = gaps.reduce(function (a, b) { return a + b; }, 0);
    function again(idx) { return idx > 0 && Math.sign(hits[idx]) === Math.sign(hits[idx - 1]); }
    function side(amount, lag, back) {
      lag = lag || 0; back = back == null ? 0.45 : back;
      var k = [[0, 0]];
      for (var j = 0; j < hits.length; j++) {
        k.push([times[j] + lag, hits[j] * amount * (again(j) ? 1.15 : 1) * size]);
        if (j + 1 < hits.length && Math.sign(hits[j]) === Math.sign(hits[j + 1])) {
          k.push([(times[j] + times[j + 1]) / 2 + lag, hits[j] * amount * back * size]);
        }
      }
      k.push([end + lag, 0]);
      return k;
    }
    function bounce(down, up, lag) {
      lag = lag || 0;
      var k = [[0, 0]];
      for (var j = 0; j < hits.length; j++) {
        k.push([times[j] + lag, down * Math.abs(hits[j]) * size]);
        if (j + 1 < hits.length) {
          k.push([(times[j] + times[j + 1]) / 2 + lag, up * (Math.abs(hits[j]) + Math.abs(hits[j + 1])) / 2 * size]);
        }
      }
      k.push([end + lag, 0]);
      return k;
    }
    return {
      FaceAngleZ: side(21, 0.06),
      FaceAngleX: side(9, 0.1),
      FaceAngleY: bounce(-4, 3, 0.05),
      ShoulderYy: side(14),
      ShoulderX: side(10),
      ParamBodyAngleZ: side(5),
      ParamBodyAngleX: side(4),
      ViewRoll: side(1.2),
      ViewY: bounce(-0.008, 0.004),
    };
  }
  function sideDir(w) { return w === '右' ? -1 : 1; }
  function arr12() { return [1, -1, 1, -1, 1, -1, 1, -1, 1, -1, 1, -1]; }
  function arr6() { return [1, -1, 1, -1, 1, -1]; }
  function repArr(n, v) { var r = []; for (var i = 0; i < n; i++) r.push(v); return r; }

  var COMBOS = {
    '高兴': '张嘴 眯眼笑 晃头',
    '偷笑': '坏笑 瞟一眼:左 眯眼笑',
    '傻眼': '睁大 张嘴 冷汗 快眨眼×2',
    '无语': '斜眼 抿嘴 微摇头',
    '得瑟': '屑屑眼 晃头 后仰',
    '抓狂': '皱眉 ＞＜ 张嘴 快摇头×3',
    '犯困': '半睁 低头 张嘴 慢眨眼×2',
    '感动': '八字眉 眼泪 抚胸 微笑',
    '害怕': '缩一下 冷汗 八字眉 后仰',
    '鬼点子': '挑眉 坏笑 竖手指',
    '撒娇': '嘟嘴 歪头 八字眉 慢眨眼',
    '得救': '睁大 抬头 微笑 叹气',
    '警觉': '正视 站直 皱眉 看左边',
    '得意': '屑屑眼 晃头',
    '害羞': '低头 脸红 瞟一眼',
    '心虚': '瞟一眼 冷汗 抿嘴',
    '委屈': '瘪嘴 八字眉 低头',
    '生气': '皱眉 黑脸 鼓腮',
  };

  var OVERLAY_MAP = {
    '脸红': { key7: 1 },
    '黑脸': { key1: 1 },
    '冷汗': { key13: 1 },
    '流冷汗': { key13: 1 },
    '眼泪': { key2: 1 },
    '流泪': { key2: 1 },
    '爱心眼': { key4: 1 },
    '圈圈眼': { key3: 1 },
    '＞＜': { key5: 1 },
    '><': { key5: 1 },
    '屑屑眼': { key6: 1 },
    '加载': { key8: 1 },
  };
  var EYE_KEY_OVERLAYS = ['爱心眼', '圈圈眼', '＞＜', '屑屑眼'];

  var RAW_EXP_MAP = {
    '加载': { key8: 1 },
    '前倾·满': { LeanInput: -30 },
    '竖食指开': { Movement3: 1, Param40: 1 },
  };

  var PROP_MAP = {
    '兔牙': { key9: 1 },
    '钢盆': { key10: 1 },
    '黑框眼镜': { key11: 1 },
    '单片眼镜': { key12: 1 },
  };

  function makeWord(name, where, s, n) {
    s = s == null ? 1 : s;
    switch (name) {
      case '歪头': return { channel: 'tilt', hold: { FaceAngleZ: 16 * s * sideDir(where) } };
      case '转头': return { channel: 'turn', hold: { FaceAngleX: 20 * s * sideDir(where) } };
      case '低头': return { channel: 'pitch', hold: { FaceAngleY: -14 * s } };
      case '抬头': return { channel: 'pitch', hold: { FaceAngleY: 12 * s } };
      case '正视': return { clear: ['tilt', 'turn', 'pitch', 'gaze'] };
      case '前倾': return { channel: 'lean', hold: { LeanInput: -14 * s } };
      case '后仰': return { channel: 'lean', hold: { LeanInput: 9 * s } };
      case '站直': return { clear: ['lean'] };
      case '看过来': case '看你': return { clear: ['gaze'] };
      case '看左边': return { channel: 'gaze', hold: { ParamEyeBallX: 0.75 * s, FaceAngleX: 7 * s } };
      case '看右边': return { channel: 'gaze', hold: { ParamEyeBallX: -0.75 * s, FaceAngleX: -7 * s } };
      case '看上面': return { channel: 'gaze', hold: { ParamEyeBallY: 0.6 * s, FaceAngleY: 4 * s } };
      case '看下面': return { channel: 'gaze', hold: { ParamEyeBallY: -0.6 * s, FaceAngleY: -5 * s } };
      case '睁大': return { channel: 'eyes', hold: { EyeOpen: 1 + 0.35 * s } };
      case '半睁': return { channel: 'eyes', hold: { EyeOpen: 1 - 0.55 * s } };
      case '闭眼': return { channel: 'eyes', hold: { EyeOpen: 0 } };
      case '眯眼笑': return { channel: 'eyes', hold: { EyeOpen: 0, EyeSmile: 1 } };
      case '笑眼': return { channel: 'eyes', hold: { EyeOpen: 0.45, EyeSmile: 1 } };
      case '斜眼': return { channel: 'eyes', hold: { REyeSquint: 0.9 * s, LEyeSquint: 0.9 * s, EyeOpen: 0.7 } };
      case '眨单眼': return { channel: 'eyes', hold: { ParamEyeLOpen: 0, EyeSmile: 1 } };
      case '默认眼': return { channel: 'eyes', hold: { EyeOpen: 1, EyeSmile: 0 } };
      case '挑眉': return { channel: 'brows', hold: { ParamBrowLY: 0.6 * s, ParamBrowRY: 0.6 * s, BrowInnerUp: 0.4 * s } };
      case '皱眉': return { channel: 'brows', hold: { ParamBrowLY: -0.8 * s, ParamBrowRY: -0.8 * s, ParamBrowLAngle: -s, ParamBrowRAngle: -s } };
      case '八字眉': return { channel: 'brows', hold: { BrowInnerUp: s, ParamBrowLAngle: 0.6 * s, ParamBrowRAngle: 0.6 * s } };
      case '微笑': return { channel: 'mouth', hold: { ParamMouthForm: s } };
      case '大笑': return { channel: 'mouth', hold: { ParamMouthForm: 1, ParamMouthOpenY: 0.6 * s, JawOpen: 0.3 * s } };
      case '坏笑': return { channel: 'mouth', hold: { ParamMouthForm: 1, MouthX: 0.6 * s * sideDir(where) } };
      case '瘪嘴': return { channel: 'mouth', hold: { ParamMouthForm: -s } };
      case '张嘴': return { channel: 'mouth', hold: { ParamMouthOpenY: 0.7 * s, JawOpen: 0.4 * s, MouthFunnel: 0.3 } };
      case '嘟嘴': return { channel: 'mouth', hold: { MouthFunnel: 0.7, Mouthpucker: 1, ParamMouthForm: -0.4 } };
      case '鼓腮': return { channel: 'mouth', hold: { CheeckPuff: 1 } };
      case '抿嘴': return { channel: 'mouth', hold: { MouthPressLipOpen: -1, ParamMouthForm: -0.5 } };
      case '吐舌': return { channel: 'mouth', hold: { TongueOut: 1, ParamMouthOpenY: 0.35 } };
      case '抚胸': return { hand: 'chest' };
      case '竖手指': return { hand: 'point' };
      case '狗尾草': return { hand: 'foxtail' };
      case '放下手': return { handDown: true };
      case '恢复': return { reset: true };
      case '单眨眼': return { move: { ParamEyeLOpen: [[0, 0], [0.2, -1], [2.2, -1], [2.35, 0]] } };
      case '快眨单眼': return { channel: 'eyes', hold: { EyeOpen: 0.45, EyeSmile: 1 }, move: { ParamEyeLOpen: [[0, 0], [0.14, -1], [0.6, -1], [0.8, 0]], FaceAngleZ: [[0, 0], [0.14, 12], [0.6, 12], [0.8, 0]] } };
      case '单左眨眼': return { move: { ParamEyeLOpen: [[0, 0], [0.12, -1], [0.72, -1], [0.85, 0]] } };
      case '点头': return { move: { FaceAngleY: fmtTrack(repeatKeys(n || 2, 0.46, 0.17, 0.4, -10, 1, 0.14), s) } };
      case '摇头': return { move: { FaceAngleX: fmtTrack(repeatKeys(n || 2, 0.56, 0.17, 0.45, -11, 11, 0.22), s) } };
      case '眨眼': return { move: { EyeOpen: repeatKeys(n || 1, 0.22, 0.07, 0.16, -1, 0, 0) } };
      case '瞟一眼':
        if (where === '上' || where === '下') {
          return { move: { ParamEyeBallY: fmtTrack([[0, 0], [0.12, 0.7], [0.55, 0.7], [0.8, 0]], s * (where === '上' ? 1 : -1)) } };
        }
        return { move: { ParamEyeBallX: fmtTrack([[0, 0], [0.12, 0.85], [0.55, 0.85], [0.8, 0]], s * sideDir(where)) } };
      case '挑一下眉':
        return { move: { ParamBrowLY: fmtTrack([[0, 0], [0.1, 0.7], [0.45, 0.7], [0.7, 0]], s), ParamBrowRY: fmtTrack([[0, 0], [0.1, 0.7], [0.45, 0.7], [0.7, 0]], s), BrowInnerUp: fmtTrack([[0, 0], [0.1, 0.5], [0.45, 0.5], [0.7, 0]], s) } };
      case '歪一下头': return { move: { FaceAngleZ: fmtTrack([[0, 0], [0.2, 12], [0.6, 12], [0.9, 0]], s * sideDir(where)) } };
      case '晃头': return { move: { FaceAngleZ: fmtTrack([[0, 0], [0.3, -10], [0.7, 10], [1.1, -8], [1.5, 6], [2, 0]], s) } };
      case '慢歪头': return { move: { FaceAngleZ: fmtTrack([[0, 0], [1, 8], [2.2, -8], [3.4, 6], [4.6, 0]], s) } };
      case '缩一下': return { move: { ViewSquash: fmtTrack([[0, 0], [0.08, 0.05], [0.3, 0.01], [0.6, 0]], s), FaceAngleY: fmtTrack([[0, 0], [0.08, -8], [0.6, 0]], s) } };
      case '叹气':
        return {
          move: {
            LeanInput: [[0, 0], [0.8, 5], [1.8, -7], [2.8, -6], [3.5, 0]],
            FaceAngleY: [[0, 0], [0.8, 7], [1.8, -9], [2.8, -8], [3.5, 0]],
            ViewSquash: [[0, 0], [0.8, -0.02], [1.2, -0.02], [1.9, 0.03], [2.8, 0.025], [3.5, 0]],
            EyeOpen: [[0, 0], [0.8, -0.2], [1.8, -0.6], [2.8, -0.55], [3.5, 0]],
            MouthFunnel: [[0, 0], [1.1, 0], [1.4, 0.9], [2.2, 0.6], [2.6, 0]],
            ParamMouthOpenY: [[0, 0], [1.1, 0], [1.4, 0.3], [2.2, 0.12], [2.6, 0]],
          },
        };
      case '吓一跳':
        return {
          move: {
            ViewY: fmtTrack([[0, 0], [0.06, 0], [0.2, 0.06], [0.4, 0]], s),
            ViewSquash: fmtTrack([[0, 0], [0.06, 0.06], [0.18, -0.05], [0.4, 0.05], [0.6, 0]], s),
            EyeOpen: fmtTrack([[0, 0], [0.08, 0.35], [0.8, 0.3], [1.2, 0]], s),
            BrowInnerUp: fmtTrack([[0, 0], [0.08, 0.9], [1, 0.6], [1.4, 0]], s),
          },
        };
      case '摇摆一': return { move: danceTrack(s, repArr(12, 0.45), arr12(), false, 1) };
      case '摇摆二': return { move: grooveTrack(s, repArr(6, 0.4 * 8 / 6), arr6(), 1) };
      case '剧场摇摆一': return { move: danceTrack(s * 0.7, repArr(12, 0.45), arr12(), false, 1 / 0.7) };
      case '剧场摇摆二': return { move: grooveTrack(s * 0.7, repArr(6, 0.4 * 8 / 6), arr6(), 1 / 0.7) };
      case '慢摇': return { move: grooveTrack(s, [0.7, 0.9, 1.1], [1, -0.7, 0.4], 1) };
      case '左右张望':
        return {
          move: {
            ParamEyeBallX: fmtTrack([[0, 0], [0.15, 0.8], [0.75, 0.8], [1, -0.8], [1.6, -0.8], [1.9, 0]], s),
            FaceAngleX: fmtTrack([[0, 0], [0.15, 8], [0.75, 8], [1, -8], [1.6, -8], [1.9, 0]], s),
          },
        };
      default:
        if (OVERLAY_MAP[name]) return { overlay: name === '冷汗' ? '流冷汗' : name === '眼泪' ? '流泪' : name === '><' ? '＞＜' : name };
        return null;
    }
  }

  // -------------------- 2. 状态：通道、平滑 Hold、叠加表情、动作轨迹、临时行为反应 --------------------
  var channels = {};     // channel -> { word, params: { id: val } }
  var holds = {};        // paramId -> { value, target, weight, on }（0.15s 指数阻尼）
  var tracks = [];       // [{ id, keys, time, loop }]
  var overlays = {};     // name -> { weight, on, params, fade }
  var rawExps = {};      // name -> { weight, on, params, fade }
  var tempProps = {};    // 临时道具（小剧场/行为用）
  var liveParams = {};   // 实时触碰弹簧输出（live）

  // Behavior.Moods 临时反应（摸头/戳脸/护裙/挨打/落地/娇羞…）
  var moodState = null;  // { name, until, overlays:[], params:{}, endHand:bool }

  function syncChannelsToHolds() {
    var total = {};
    Object.keys(channels).forEach(function (ch) {
      var p = channels[ch].params || {};
      Object.keys(p).forEach(function (id) {
        total[id] = (total[id] || 0) + p[id];
      });
    });
    if (moodState && moodState.params) {
      Object.keys(moodState.params).forEach(function (id) {
        total[id] = (total[id] || 0) + moodState.params[id];
      });
    }
    // 先把不再存在的 hold 标为淡出
    Object.keys(holds).forEach(function (id) {
      if (total[id] == null) holds[id].on = false;
    });
    // 更新或新建 hold（与 main.cpp:892-899 set 完全一致）
    Object.keys(total).forEach(function (id) {
      var h = holds[id];
      if (!h) {
        holds[id] = { value: total[id], target: total[id], weight: 0, on: true };
      } else {
        var shown = h.weight >= 0.01;
        h.target = total[id];
        if (!shown) h.value = h.target;
        h.on = true;
      }
    });
  }

  function setOverlay(mapObj, name, on, params, fade) {
    var entry = mapObj[name];
    if (!entry && !on) return;
    if (!entry) entry = mapObj[name] = { weight: 0, on: false, params: params || {}, fade: fade || 0.28 };
    if (params) entry.params = params;
    entry.on = !!on;
  }

  function toggleOverlay(name) {
    var cur = overlays[name] && overlays[name].on;
    if (!cur && EYE_KEY_OVERLAYS.indexOf(name) >= 0) {
      EYE_KEY_OVERLAYS.forEach(function (k) {
        if (k !== name && overlays[k] && overlays[k].on) overlays[k].on = false;
      });
    }
    setOverlay(overlays, name, !cur, OVERLAY_MAP[name], 0.28);
    enforceDullMouthGuard();
  }

  function enforceDullMouthGuard() {
    var dullOn = overlays['屑屑眼'] && overlays['屑屑眼'].on;
    if (dullOn && channels.mouth && channels.mouth.word !== '鼓腮') {
      delete channels.mouth;
      syncChannelsToHolds();
    }
  }

  // -------------------- 3. 三队列 Motion3（IDLE + 左手 + 右手/脱捕） --------------------
  var M = 'live2d/dfy/motion/';
  var HAND_MOTION = {
    chest: ['handUpOn', 'handUpOff', 'left'],
    point: ['pointOn', 'pointOff', 'right'],
    foxtail: ['foxOn', 'foxOff', 'right'],
  };
  var idleCtrl = null;
  var leftState = { active: null, mode: 'idle', ctrl: null, frozen: null };   // mode: 'idle' | 'on' | 'off'
  var rightState = { active: null, mode: 'idle', ctrl: null, frozen: null, next: null, kaput: false, kaputClear: false };

  function loadIdle() {
    var model = S.getModel && S.getModel();
    if (!model || !window.Motion3) return;
    Motion3.load(M + 'idle.motion3.json').then(function (m) {
      idleCtrl = Motion3.play(model, m, { loop: true, fadeIn: 0 });
    }).catch(function () {});
  }

  function startMotionOn(slot, file, loop, onReady) {
    var model = S.getModel && S.getModel();
    if (!model || !window.Motion3) return;
    var gen = (slot._gen = (slot._gen || 0) + 1);
    Motion3.load(M + file + '.motion3.json').then(function (m) {
      if (slot._gen !== gen) return;
      slot.ctrl = Motion3.play(model, m, { loop: !!loop, fadeIn: 0.2 });
      slot.frozen = null;
      if (onReady) onReady(slot.ctrl);
    }).catch(function () {});
  }

  function currentHand() {
    if (rightState.kaput) return 'kaput';
    if (leftState.active === 'chest' && leftState.mode !== 'off') return 'chest';
    if (rightState.next) return rightState.next;
    if (rightState.active && rightState.mode !== 'off') return rightState.active;
    return 'rest';
  }

  function clearKaputResidue() {
    var m = S.getModel && S.getModel();
    var cm = m && m.internalModel && m.internalModel.coreModel;
    if (!cm) return;
    ['key3', 'key8', 'Movement1', 'Param36', 'Param39', 'Param41', 'Param42', 'Param43',
      'AngleX', 'AngleY', 'AngleZ', 'PositionX', 'PositionY', 'PositionZ',
      'ParamMouthForm', 'ParamMouthOpenY', 'JawOpen'].forEach(function (id) {
      try { cm.setParameterValueById(id, 0, 1); } catch (e) {}
    });
    ['ParamEyeLOpen', 'ParamEyeROpen'].forEach(function (id) {
      try { cm.setParameterValueById(id, 1, 1); } catch (e) {}
    });
  }

  function playHand(kind) {
    if (kind === 'rest') {
      if (rightState.kaput) {
        rightState.kaput = false;
        rightState.ctrl = null;
        rightState.kaputClear = true;
        clearKaputResidue();
      }
      if (leftState.active === 'chest' && leftState.mode !== 'off') {
        leftState.mode = 'off';
        startMotionOn(leftState, 'handUpOff', false);
      }
      rightState.next = null;
      if (rightState.active && rightState.mode !== 'off') {
        var rPair = HAND_MOTION[rightState.active];
        rightState.mode = 'off';
        if (rPair) startMotionOn(rightState, rPair[1], false);
      }
      markOn();
      return;
    }

    var spec = HAND_MOTION[kind];
    if (!spec) return;
    var side = spec[2];

    if (rightState.kaput) {
      rightState.kaput = false;
      rightState.ctrl = null;
      rightState.active = null;
      rightState.mode = 'idle';
      rightState.frozen = null;
      rightState.kaputClear = true;
      clearKaputResidue();
    }

    if (side === 'left') {
      // 互斥逻辑（Body.cs:382）：抬左手时，先优雅收回右手（若正举着）
      if (rightState.active && rightState.mode !== 'off') {
        var oldR = HAND_MOTION[rightState.active];
        rightState.next = null;
        rightState.mode = 'off';
        if (oldR) startMotionOn(rightState, oldR[1], false);
      }
      if (leftState.active === 'chest' && leftState.mode === 'on') return;
      leftState.active = 'chest';
      leftState.mode = 'on';
      startMotionOn(leftState, spec[0], false);
    } else {
      // 抬右手时，先优雅收回左手（若正抚胸）
      if (leftState.active === 'chest' && leftState.mode !== 'off') {
        leftState.mode = 'off';
        startMotionOn(leftState, 'handUpOff', false);
      }
      if (rightState.active === kind && rightState.mode === 'on' && !rightState.next) return;
      if (rightState.active && rightState.active !== kind && rightState.mode !== 'off') {
        // 同一只手切换不同姿势（竖手指 <-> 狗尾草）：先放回默认手，再自动接上新姿势，绝不重影
        var offFile = HAND_MOTION[rightState.active][1];
        rightState.next = kind;
        rightState.mode = 'off';
        startMotionOn(rightState, offFile, false);
      } else if (rightState.active && rightState.mode === 'off') {
        rightState.next = kind;
      } else {
        rightState.active = kind;
        rightState.mode = 'on';
        rightState.next = null;
        startMotionOn(rightState, spec[0], false);
      }
    }
    markOn();
  }

  function playRaw(name) {
    if (name !== 'kaput') return;
    if (rightState.kaput) {
      // 再点一次关闭卡机并清理残留参数
      rightState.kaput = false;
      rightState.ctrl = null;
      rightState.active = null;
      rightState.mode = 'idle';
      rightState.frozen = null;
      rightState.kaputClear = true;
      clearKaputResidue();
      markOn();
      return;
    }
    if (leftState.active === 'chest' && leftState.mode !== 'off') {
      leftState.mode = 'off';
      startMotionOn(leftState, 'handUpOff', false);
    }
    rightState.next = null;
    rightState.active = null;
    rightState.mode = 'idle';
    rightState.frozen = null;
    rightState.kaput = true;
    startMotionOn(rightState, 'kaput', true);
    markOn();
  }

  function stepHandSlot(slot, dt, onOffDone) {
    if (slot.frozen) {
      var cm = S.getModel && S.getModel();
      cm = cm && cm.internalModel && cm.internalModel.coreModel;
      if (cm) {
        Object.keys(slot.frozen).forEach(function (id) {
          try { cm.setParameterValueById(id, slot.frozen[id], 1); } catch (e) {}
        });
      }
      return;
    }
    if (!slot.ctrl) return;
    slot.ctrl.tick(dt);
    if (slot.ctrl.done) {
      if (slot.mode === 'on') {
        slot.frozen = slot.ctrl.endValues();
        slot.ctrl = null;
      } else if (slot.mode === 'off') {
        slot.ctrl = null;
        slot.frozen = null;
        slot.active = null;
        slot.mode = 'idle';
        if (onOffDone) onOffDone();
      }
    }
  }

  // 在 saveParameters() 之前调用：跑 IDLE + 左手队列 + 右手/脱捕队列
  function tickMotions(dt) {
    if (rightState.kaputClear) {
      rightState.kaputClear = false;
      clearKaputResidue();
    }
    if (idleCtrl) idleCtrl.tick(dt);
    stepHandSlot(leftState, dt);
    if (rightState.kaput) {
      if (rightState.ctrl) rightState.ctrl.tick(dt);
    } else {
      stepHandSlot(rightState, dt, function () {
        if (rightState.next) {
          var nextKind = rightState.next;
          rightState.next = null;
          var sp = HAND_MOTION[nextKind];
          if (sp) {
            rightState.active = nextKind;
            rightState.mode = 'on';
            startMotionOn(rightState, sp[0], false);
          }
        }
      });
    }
  }

  // -------------------- 4. Cue 解析与执行（Body.Apply） --------------------
  function paceKeys(keys, pace) {
    if (!pace || pace === 1) return keys;
    return keys.map(function (kv) { return [kv[0] * pace, kv[1]]; });
  }
  function mirrorKeys(keys) {
    return keys.map(function (kv) { return [kv[0], -kv[1]]; });
  }
  var SIDED = { FaceAngleX: 1, FaceAngleZ: 1, ParamEyeBallX: 1, MouthX: 1 };

  function pushMove(moveMap, pace) {
    if (!moveMap) return;
    Object.keys(moveMap).forEach(function (id) {
      var keys = pace ? paceKeys(moveMap[id], pace) : moveMap[id].map(function (kv) { return [kv[0], kv[1]]; });
      tracks.push({ id: id, keys: keys, time: 0, loop: false });
    });
  }

  function applySingleToken(token, opt) {
    opt = opt || {};
    if (!token) return;
    if (token[0] === '-' || token[0] === '－') {
      var goneName = token.slice(1);
      if (OVERLAY_MAP[goneName]) {
        var ovName = goneName === '冷汗' ? '流冷汗' : goneName === '眼泪' ? '流泪' : goneName === '><' ? '＞＜' : goneName;
        setOverlay(overlays, ovName, false);
      }
      var gw = makeWord(goneName, null, 1, null);
      if (gw && gw.channel && channels[gw.channel]) {
        delete channels[gw.channel];
        syncChannelsToHolds();
      }
      if (gw && gw.hand) playHand('rest');
      return;
    }

    var m = /^(.+?)(?:[×xX*](\d))?(?:[:：](.+))?$/.exec(token);
    var name = m ? m[1] : token;
    var count = m && m[2] ? Number(m[2]) : null;
    var where = m && m[3] ? m[3] : null;
    var size = null, speed = null;
    while (!makeWord(name, where, 1, count) && name.length > 1 && '微大快慢'.indexOf(name[0]) >= 0) {
      var ch0 = name[0];
      if (ch0 === '微') size = 0.5;
      else if (ch0 === '大') size = 1.4;
      else if (ch0 === '快') speed = 0.65;
      else speed = 1.7;
      name = name.slice(1);
    }
    var w = makeWord(name, where, size == null ? 1 : size, count);
    if (!w) return;
    if (w.reset) { reset(); return; }
    if (w.clear) {
      w.clear.forEach(function (c) { delete channels[c]; });
      syncChannelsToHolds();
    }
    if (w.channel && w.hold) {
      if (opt.toggle && channels[w.channel] && channels[w.channel].word === name && !where && size == null) {
        clearBounce('ch:' + w.channel);
        delete channels[w.channel];
      } else {
        channels[w.channel] = { word: name, params: w.hold };
        (function (chName, wName) {
          scheduleBounce('ch:' + chName, function () {
            if (channels[chName] && channels[chName].word === wName) {
              delete channels[chName];
              syncChannelsToHolds();
              enforceDullMouthGuard();
              markOn();
            }
          }, 3600);
        })(w.channel, name);
      }
      syncChannelsToHolds();
    }
    if (w.overlay) {
      if (opt.toggle) {
        toggleOverlay(w.overlay);
        if (overlays[w.overlay] && overlays[w.overlay].on) {
          (function (ovName) {
            scheduleBounce('ov:' + ovName, function () {
              if (overlays[ovName] && overlays[ovName].on) {
                setOverlay(overlays, ovName, false);
                enforceDullMouthGuard();
                markOn();
              }
            }, 3800);
          })(w.overlay);
        } else {
          clearBounce('ov:' + w.overlay);
        }
      } else {
        if (EYE_KEY_OVERLAYS.indexOf(w.overlay) >= 0) {
          EYE_KEY_OVERLAYS.forEach(function (k) { if (k !== w.overlay && overlays[k] && overlays[k].on) overlays[k].on = false; });
        }
        setOverlay(overlays, w.overlay, true, OVERLAY_MAP[w.overlay], 0.28);
        (function (ovName) {
          scheduleBounce('ov:' + ovName, function () {
            if (overlays[ovName] && overlays[ovName].on) {
              setOverlay(overlays, ovName, false);
              enforceDullMouthGuard();
              markOn();
            }
          }, 3800);
        })(w.overlay);
      }
      enforceDullMouthGuard();
    }
    if (w.handDown) { clearBounce('hand'); playHand('rest'); }
    if (w.hand) {
      if (opt.toggle && currentHand() === w.hand) {
        clearBounce('hand');
        playHand('rest');
      } else {
        playHand(w.hand);
        (function (hName) {
          scheduleBounce('hand', function () {
            if (currentHand() === hName) playHand('rest');
          }, 3600);
        })(w.hand);
      }
    }
    if (w.move) pushMove(w.move, speed || 1);
  }

  function applyCue(cueStr, opt) {
    if (!cueStr) return false;
    var raw = String(cueStr).split(/[\s　、，,]+/).filter(Boolean);
    var expanded = [];
    raw.forEach(function (tk) {
      if (COMBOS[tk]) COMBOS[tk].split(' ').forEach(function (sub) { expanded.push(sub); });
      else expanded.push(tk);
    });
    expanded.forEach(function (tk) { applySingleToken(tk, opt); });
    enforceDullMouthGuard();
    markOn();
    return expanded.length > 0;
  }

  // -------------------- 5. 面板交互接口（act / face / mood / reset） --------------------
  var bounceTimers = {};
  function clearBounce(key) {
    if (bounceTimers[key]) {
      clearTimeout(bounceTimers[key]);
      delete bounceTimers[key];
    }
  }
  function scheduleBounce(key, fn, ms) {
    clearBounce(key);
    bounceTimers[key] = setTimeout(function () {
      delete bounceTimers[key];
      try { fn(); } catch {}
    }, ms || 3600);
  }

  function act(id) {
    var a = ACTIONS[id];
    if (!a) return false;
    if (a.hand) {
      if (a.hand === 'rest' || currentHand() === a.hand) {
        clearBounce('hand');
        playHand('rest');
      } else {
        playHand(a.hand);
        scheduleBounce('hand', function () {
          if (currentHand() === a.hand) playHand('rest');
        }, 3400);
      }
      return true;
    }
    if (a.raw) {
      playRaw(a.raw);
      scheduleBounce('hand', function () { playHand('rest'); }, 3600);
      return true;
    }
    if (a.clear) {
      a.clear.forEach(function (c) { clearBounce('ch:' + c); delete channels[c]; });
      syncChannelsToHolds();
      markOn();
      return true;
    }
    if (a.channel && a.hold) {
      var cur = channels[a.channel];
      if (cur && cur.word === a.name) {
        clearBounce('ch:' + a.channel);
        delete channels[a.channel];
      } else {
        channels[a.channel] = { word: a.name, params: a.hold };
        scheduleBounce('ch:' + a.channel, function () {
          if (channels[a.channel] && channels[a.channel].word === a.name) {
            delete channels[a.channel];
            syncChannelsToHolds();
            enforceDullMouthGuard();
            markOn();
          }
        }, 3200);
      }
      syncChannelsToHolds();
      enforceDullMouthGuard();
      markOn();
      return true;
    }
    if (a.word || a.keys) {
      var w = a.word ? makeWord(a.word, null, 1, null) : null;
      pushMove((w && w.move) || a.keys, 1);
      return true;
    }
    return false;
  }

  function face(id) {
    var f = FACES[id];
    if (!f) return false;
    if (f.group === '脸上') {
      var ov = f.name === '流冷汗' ? '流冷汗' : f.name === '流泪' ? '流泪' : f.name;
      toggleOverlay(ov);
      if (overlays[ov] && overlays[ov].on) {
        scheduleBounce('ov:' + ov, function () {
          if (overlays[ov] && overlays[ov].on) { setOverlay(overlays, ov, false); markOn(); }
        }, 3800);
      } else {
        clearBounce('ov:' + ov);
      }
      markOn();
      return true;
    }
    if (f.group === '原版') {
      var curRaw = rawExps[f.name] && rawExps[f.name].on;
      setOverlay(rawExps, f.name, !curRaw, RAW_EXP_MAP[f.name] || f.params, 0.25);
      if (!curRaw) {
        scheduleBounce('raw:' + f.name, function () {
          if (rawExps[f.name] && rawExps[f.name].on) { setOverlay(rawExps, f.name, false); markOn(); }
        }, 3800);
      } else {
        clearBounce('raw:' + f.name);
      }
      markOn();
      return true;
    }
    if (f.group === '组合神情') {
      if (f.cue) applyCue(f.cue, { toggle: false });
      return true;
    }
    // 眼睛 / 眉毛 / 嘴 → 走 Body.cs 同款 Hold 通道，可再点取消、自由搭配，并独立计时回弹
    applySingleToken(f.name, { toggle: true });
    markOn();
    return true;
  }

  // -------------------- 6. Behavior.Moods 行为反应（点击/悬停/落地/摸后） --------------------
  var MOODS = {
    '摸头': { exps: ['脸红'], params: { EyeSmile: 0.9, ParamMouthForm: 1 }, sec: 3, move: { FaceAngleY: [[0, 0], [0.25, -18], [0.7, -12], [1.1, -19], [1.5, -12], [1.9, -16], [2.4, 0]], FaceAngleZ: [[0, 0], [0.5, 14], [1.1, -14], [1.7, 14], [2.4, 0]], ViewRoll: [[0, 0], [0.5, 2], [1.1, -2], [1.7, 2], [2.4, 0]], ViewSquash: [[0, 0], [0.25, 0.05], [1.9, 0.04], [2.4, 0]] } },
    '戳脸': { exps: ['＞＜'], params: { CheeckPuff: 0.8, FaceAngleX: 14, FaceAngleZ: 8 }, sec: 3, pushed: true, move: { FaceAngleX: [[0, 0], [0.08, 12], [0.3, 6], [1.2, 0]], FaceAngleY: [[0, 0], [0.08, -6], [0.4, -2], [1.2, 0]], ViewSquash: [[0, 0], [0.06, 0.04], [0.25, 0], [1.2, 0]] } },
    '开心': { exps: [], params: { EyeSmile: 1, EyeOpen: 0, ParamMouthForm: 1, ParamMouthOpenY: 0.5, FaceAngleY: 6 }, sec: 3, hand: 'chest', move: { FaceAngleZ: [[0, 0], [0.3, -10], [0.7, 10], [1.1, -8], [1.5, 6], [2, 0]], FaceAngleY: [[0, 0], [0.3, 6], [0.7, 2], [1.1, 6], [1.5, 2], [2, 0]] } },
    '护裙': { exps: ['黑脸', '脸红'], params: { CheeckPuff: 0.8, ParamBrowLY: -0.6, ParamBrowRY: -0.6, FaceAngleX: -16, FaceAngleY: -8, ParamEyeBallX: 0.5 }, sec: 3, hand: 'chest', move: { FaceAngleZ: [[0, 0], [0.2, -12], [0.5, -7], [1.6, -8], [2.8, 0]], ViewSquash: [[0, 0], [0.12, 0.05], [0.35, 0.01], [2.8, 0]], LeanInput: [[0, 0], [0.3, 5], [2.2, 4], [2.8, 0]] } },
    '震惊': { exps: ['圈圈眼'], params: { ParamMouthOpenY: 0.8, JawOpen: 0.5, FaceAngleX: -16, FaceAngleY: -8, ParamEyeBallX: -0.6, ParamEyeBallY: -0.5 }, sec: 3, pushed: true, move: { ViewSquash: [[0, 0], [0.06, 0.06], [0.18, -0.05], [0.4, 0.05], [0.6, 0]], ViewY: [[0, 0], [0.06, 0], [0.2, 0.06], [0.4, 0]], FaceAngleY: [[0, 0], [0.2, 16], [0.5, 4], [1.4, 0]] } },
    '心虚': { exps: ['流冷汗'], params: { ParamEyeBallX: 0.8, ParamEyeBallY: 0.3, MouthX: 0.6, ParamMouthForm: -0.5, FaceAngleX: 14, FaceAngleY: -8 }, sec: 3, pushed: true, move: { FaceAngleZ: [[0, 0], [0.3, -4], [0.6, 2], [0.9, -3], [1.2, 2], [1.5, -2], [2, 0]], ViewSquash: [[0, 0], [0.3, 0.03], [2, 0.02], [2.6, 0]], LeanInput: [[0, 0], [0.3, 6], [2, 5], [2.6, 0]] } },
    '挨打': { exps: ['钢盆', '流冷汗'], params: { ParamMouthForm: -0.6, FaceAngleY: -12 }, sec: 4, move: { ViewSquash: [[0, 0], [0.09, 0.11], [0.3, 0.02], [0.5, 0.05], [0.75, 0.01], [1.4, 0]], FaceAngleZ: [[0, 0], [0.15, 10], [0.4, -8], [0.65, 6], [0.9, -4], [1.2, 2], [1.6, 0]], FaceAngleY: [[0, 0], [0.1, -12], [0.5, -4], [1.6, 0]] } },
    '落地': { exps: ['圈圈眼'], params: { BrowInnerUp: 0.6, ParamMouthOpenY: 0.2 }, sec: 1.25, move: { ViewSquash: [[0, 0], [0.1, 0.06], [0.3, -0.02], [0.5, 0.015], [0.75, 0]], FaceAngleY: [[0, 0], [0.1, -10], [0.75, 0]], FaceAngleX: [[0, 0], [0.5, 0], [0.65, -8], [0.8, 8], [0.95, -6], [1.1, 4], [1.3, 0]], EyeOpen: [[0, 0], [1.15, 0], [1.25, -1], [1.4, 0]] } },
    '摸后失落': { exps: ['脸红'], params: { BrowInnerUp: 0.7, MouthPressLipOpen: 0.3, ParamMouthForm: -0.1, ParamEyeBallY: -0.4, FaceAngleY: -5, FaceAngleZ: 4 }, sec: 3.4, move: { FaceAngleZ: [[0, 0], [0.5, 3], [1.3, -2], [2.1, 3], [3.4, 0]], ViewSquash: [[0, 0], [0.3, 0.01], [2.8, 0.01], [3.4, 0]] } },
    '摸后不舍': { exps: ['脸红'], params: { EyeSmile: 0.45, BrowInnerUp: 0.9, MouthPressLipOpen: 0.5, ParamMouthForm: 0.2, ParamEyeBallY: -0.45, FaceAngleY: -8, FaceAngleZ: 7 }, sec: 4, move: { LeanInput: [[0, 0], [0.5, -9], [3.3, -8], [4, 0]], FaceAngleZ: [[0, 0], [0.7, 3], [1.5, -3], [2.3, 3], [3.1, -2], [4, 0]], ViewSquash: [[0, 0], [0.4, 0.02], [3.4, 0.02], [4, 0]] } },
    '摸后腻歪': { exps: ['脸红'], params: { EyeSmile: 0.6, ParamMouthForm: 1, MouthPressLipOpen: 0.4, BrowInnerUp: 0.6, FaceAngleY: -6, FaceAngleZ: 9 }, sec: 4.8, hand: 'chest', move: { LeanInput: [[0, 0], [0.5, -15], [3.9, -14], [4.8, 0]], FaceAngleZ: [[0, 0], [0.8, 3], [1.6, -3], [2.4, 3], [3.2, -3], [4, 2], [4.8, 0]], FaceAngleX: [[0, 0], [0.8, -4], [1.8, 4], [2.8, -4], [3.8, 3], [4.8, 0]], ViewSquash: [[0, 0], [0.5, 0.03], [4.1, 0.03], [4.8, 0]] } },
    '摸后融化': { exps: ['脸红'], params: { EyeSmile: 0.55, ParamMouthForm: 0.9, MouthPressLipOpen: 0.35, BrowInnerUp: 0.5, FaceAngleY: -4, FaceAngleZ: 4, LeanInput: -17 }, sec: 6, hand: 'chest', move: { LeanInput: [[0, 0], [0.8, 1], [4.8, 1], [6, 0]], FaceAngleZ: [[0, 0], [0.8, 5], [2, -2], [3.6, 3], [6, 0]], FaceAngleX: [[0, 0], [0.7, -3], [2.2, 2], [3.8, -2], [6, 0]], EyeOpen: [[0, 0], [0.2, -1], [0.28, -0.2], [0.45, 0], [0.95, -1], [1.03, -0.2], [1.2, 0], [6, 0]], ViewSquash: [[0, 0], [0.6, 0.02], [5.2, 0.02], [6, 0]] } },
  };

  function clearMood() {
    if (!moodState) return;
    (moodState.exps || []).forEach(function (nm) {
      if (PROP_MAP[nm]) setOverlay(tempProps, nm, false);
      else if (OVERLAY_MAP[nm]) setOverlay(overlays, nm, false);
    });
    if (moodState.didHand && currentHand() === moodState.hand) playHand('rest');
    moodState = null;
    syncChannelsToHolds();
    markOn();
  }

  function showMood(name, side) {
    clearMood();
    var m = MOODS[name];
    if (!m) return false;
    side = side == null ? 1 : side;
    var pMap = {};
    Object.keys(m.params || {}).forEach(function (k) {
      pMap[k] = (m.pushed && side < 0 && SIDED[k]) ? -m.params[k] : m.params[k];
    });
    (m.exps || []).forEach(function (nm) {
      if (PROP_MAP[nm]) setOverlay(tempProps, nm, true, PROP_MAP[nm], 0.18);
      else if (OVERLAY_MAP[nm]) setOverlay(overlays, nm, true, OVERLAY_MAP[nm], 0.18);
    });
    if (m.move) {
      Object.keys(m.move).forEach(function (id) {
        var keys = (m.pushed && side < 0 && SIDED[id]) ? mirrorKeys(m.move[id]) : m.move[id].map(function (kv) { return [kv[0], kv[1]]; });
        tracks.push({ id: id, keys: keys, time: 0, loop: false });
      });
    }
    var didHand = false;
    if (m.hand && currentHand() === 'rest') {
      playHand(m.hand);
      didHand = true;
    }
    moodState = { name: name, until: Date.now() + (m.sec || 3) * 1000, exps: m.exps || [], params: pMap, hand: m.hand || null, didHand: didHand };
    syncChannelsToHolds();
    markOn();
    return true;
  }

  // -------------------- 7. 重置与帧求值（Smoothstep + 0.15s 指数阻尼） --------------------
  function reset() {
    Object.keys(bounceTimers).forEach(clearBounce);
    channels = {};
    Object.keys(overlays).forEach(function (k) { overlays[k].on = false; });
    Object.keys(rawExps).forEach(function (k) { rawExps[k].on = false; });
    Object.keys(tempProps).forEach(function (k) { tempProps[k].on = false; });
    clearMood();
    tracks = [];
    liveParams = {};
    playHand('rest');
    syncChannelsToHolds();
    markOn();
  }

  function sampleTrack(keys, t) {
    if (!keys || !keys.length) return 0;
    if (t <= keys[0][0]) return keys[0][1];
    var last = keys[keys.length - 1];
    if (t >= last[0]) return last[1];
    var next = 1;
    while (next + 1 < keys.length && keys[next][0] < t) next++;
    var a = keys[next - 1], b = keys[next];
    var p = Math.max(0, Math.min(1, (t - a[0]) / Math.max(1e-4, b[0] - a[0])));
    // Smoothstep（main.cpp:582）
    p = p * p * (3 - 2 * p);
    return a[1] + (b[1] - a[1]) * p;
  }

  function tickExpMap(mapObj, dt, out) {
    Object.keys(mapObj).forEach(function (nm) {
      var e = mapObj[nm];
      var step = dt / (e.fade || 0.28);
      e.weight = e.on ? Math.min(1, e.weight + step) : Math.max(0, e.weight - step);
      if (e.weight <= 0.001) {
        if (!e.on) delete mapObj[nm];
        return;
      }
      var p = e.params || {};
      Object.keys(p).forEach(function (id) {
        out[id] = (out[id] || 0) + p[id] * e.weight;
      });
    });
  }

  function evaluate(dt) {
    if (moodState && Date.now() >= moodState.until) clearMood();

    var inputAdd = { FaceAngleX: 0, FaceAngleY: 0, FaceAngleZ: 0, EyeRightX: 0, EyeRightY: 0 };
    var paramSet = {};   // { val, weight }
    var paramAdd = {};
    var view = { x: 0, y: 0, roll: 0, squash: 0 };
    var lidMul = [1, 1];
    var blinkBlocked = false;

    function applyLid(id, open) {
      var both = id === 'EyeOpen', L = id === 'ParamEyeLOpen', R = id === 'ParamEyeROpen';
      if (both || L) lidMul[0] *= Math.max(0, open);
      if (both || R) lidMul[1] *= Math.max(0, open);
      return both || L || R;
    }

    function routeInput(id, val, asAdd, w) {
      if (id === 'FaceAngleX' || id === 'FaceAngleY' || id === 'FaceAngleZ') {
        inputAdd[id] += val * (w == null ? 1 : w);
        return true;
      }
      if (id === 'ParamEyeBallX') {
        // ParamEyeBallX 与 EyeRightX 方向相反（vtube.json 里 EyeRightX 是 -0.6*eye -> +1/-1）
        inputAdd.EyeRightX += val * (w == null ? 1 : w);
        return true;
      }
      if (id === 'ParamEyeBallY') {
        inputAdd.EyeRightY += val * (w == null ? 1 : w);
        return true;
      }
      if (id === 'ViewX') { view.x += val * (w == null ? 1 : w); return true; }
      if (id === 'ViewY') { view.y += val * (w == null ? 1 : w); return true; }
      if (id === 'ViewRoll') { view.roll += val * (w == null ? 1 : w); return true; }
      if (id === 'ViewSquash') { view.squash += val * (w == null ? 1 : w); return true; }
      if (!asAdd) {
        if (applyLid(id, 1 + (val - 1) * (w == null ? 1 : w))) return true;
        paramSet[id] = { val: val, weight: w == null ? 1 : w };
        return true;
      }
      if (applyLid(id, 1 + val)) {
        if (id === 'ParamEyeLOpen' || id === 'ParamEyeROpen') blinkBlocked = true;
        return true;
      }
      paramAdd[id] = (paramAdd[id] || 0) + val;
      return true;
    }

    // 1. 保持通道 Hold（0.15s 指数阻尼，main.cpp:550-551）
    var kHold = 1 - Math.exp(-dt / 0.15);
    Object.keys(holds).forEach(function (id) {
      var h = holds[id];
      h.weight += ((h.on ? 1 : 0) - h.weight) * kHold;
      h.value += (h.target - h.value) * kHold;
      if (!h.on && h.weight < 0.01) { delete holds[id]; return; }
      routeInput(id, h.value, false, h.weight);
    });

    // 2. 实时弹簧（摸头 / 拖拽惯性 / 头晕，压过或叠加）
    Object.keys(liveParams).forEach(function (id) {
      var v = liveParams[id];
      if (id === 'EyeOpen' || id === 'ParamEyeLOpen' || id === 'ParamEyeROpen') {
        applyLid(id, v);
        if (id !== 'EyeOpen') blinkBlocked = true;
      } else if (id === 'ViewX' || id === 'ViewY' || id === 'ViewRoll' || id === 'ViewSquash') {
        routeInput(id, v, true, 1);
      } else if (id === 'FaceAngleX' || id === 'FaceAngleY' || id === 'FaceAngleZ' || id === 'ParamEyeBallX' || id === 'ParamEyeBallY') {
        routeInput(id, v, true, 1);
      } else {
        paramSet[id] = { val: v, weight: 1 };
      }
    });

    // 3. 关键帧动作 Tracks（Smoothstep，多轨并行加法叠加，main.cpp:568-593）
    for (var i = tracks.length - 1; i >= 0; i--) {
      var tr = tracks[i];
      tr.time += dt;
      var end = tr.keys[tr.keys.length - 1][0];
      if (tr.time >= end) {
        if (!tr.loop) { tracks.splice(i, 1); continue; }
        tr.time = tr.time % end;
      }
      var val = sampleTrack(tr.keys, tr.time);
      routeInput(tr.id, val, true, 1);
    }

    // 4. 脸上表情 / 原版开关 / 临时道具（overlays + rawExps + tempProps）
    var expOut = {};
    tickExpMap(overlays, dt, expOut);
    tickExpMap(rawExps, dt, expOut);
    tickExpMap(tempProps, dt, expOut);

    return {
      inputAdd: inputAdd,
      paramSet: paramSet,
      paramAdd: paramAdd,
      expOut: expOut,
      view: view,
      lidMul: lidMul,
      blinkBlocked: blinkBlocked,
      rawActive: rightState.kaput,
    };
  }

  // -------------------- 8. 小剧场（含临时道具佩戴、随机台词、打断恢复） --------------------
  var skitTimer = null;
  var skitActive = false;

  function stopSkit(keepState) {
    if (skitTimer) { clearTimeout(skitTimer); skitTimer = null; }
    if (skitActive) {
      skitActive = false;
      if (!keepState) reset();
      else Object.keys(tempProps).forEach(function (k) { tempProps[k].on = false; });
    }
  }

  function skit(id) {
    var s = SKITS.find(function (x) { return x.id === id || x.name === id; });
    if (!s) return false;
    stopSkit(false);
    skitActive = true;
    var i = 0;
    function step() {
      if (!skitActive) return;
      if (i >= s.steps.length) {
        stopSkit(false);
        return;
      }
      var st = s.steps[i++];
      if (st.say && st.say.indexOf('〔道具〕') === 0) {
        var propName = st.say.replace('〔道具〕', '').trim();
        if (PROP_MAP[propName]) setOverlay(tempProps, propName, true, PROP_MAP[propName], 0.25);
      } else if (st.say && st.say.indexOf('（无台词') !== 0 && window.HerBubble) {
        var opts = st.say.split('｜');
        var line = opts[Math.floor(Math.random() * opts.length)].trim();
        if (line) window.HerBubble.say(line, Math.max(1600, st.sec * 1000));
      }
      if (st.cues && st.cues.length) applyCue(st.cues.join(' '), { toggle: false });
      skitTimer = setTimeout(step, Math.max(900, st.sec * 1000));
    }
    step();
    return true;
  }

  // -------------------- 9. 面板控制台 HTML 与高亮同步 --------------------
  function byGroup(list, g) { return list.filter(function (x) { return x.group === g; }); }
  function chips(list, attr) {
    return list.map(function (x) { return '<button data-' + attr + '="' + x.id + '">' + x.name + '</button>'; }).join('');
  }

  function paneFace() {
    var F = window.DOLL_FACES || [];
    var h = '';
    h += '<div class="hc-lbl">脸上 <i>可叠</i></div><div class="hc-row">' + chips(byGroup(F, '脸上'), 'fstack') + '</div>';
    h += '<div class="hc-lbl">眼睛</div><div class="hc-row">' +
      '<button data-eye="1">睁着眼</button><button data-eye="0">闭上眼</button><button data-eye="">跟随她</button>' +
      chips(byGroup(F, '眼睛'), 'fslot') + '</div>';
    ['眉毛', '嘴'].forEach(function (g) {
      h += '<div class="hc-lbl">' + g + '</div><div class="hc-row">' + chips(byGroup(F, g), 'fslot') + '</div>';
    });
    h += '<div class="hc-lbl">组合神情</div><div class="hc-row">' + chips(byGroup(F, '组合神情'), 'fpose') + '</div>';
    h += '<div class="hc-lbl">原版</div><div class="hc-row">' + chips(byGroup(F, '原版'), 'fraw') + '</div>';
    h += '<div class="hc-row"><button class="hc-reset" data-act="doll-reset">恢复平常</button></div>';
    return h;
  }

  function paneAct() {
    var A = window.DOLL_ACTIONS || [];
    var h = '';
    ['头和身体', '小动作', '手', '模型原版动作'].forEach(function (g) {
      h += '<div class="hc-lbl">' + g + '</div><div class="hc-row">' + chips(byGroup(A, g), 'dact') + '</div>';
    });
    return h;
  }

  function paneSkit() {
    var K = window.DOLL_SKITS || [];
    return '<div class="hc-lbl">小剧场 <i>' + K.length + ' 个</i></div><div class="hc-row">' +
      K.map(function (s) { return '<button data-dskit="' + s.id + '">' + s.name + '</button>'; }).join('') +
      '</div><p class="hc-tip">台词走头顶气泡，动作与临时道具按节奏演完自动收回。</p>';
  }

  function onClick(e) {
    var b = e.target.closest('button');
    if (!b || !b.dataset) return false;
    var d = b.dataset;
    if (d.eye !== undefined) {
      window.__eyeForce = (d.eye === '') ? null : Number(d.eye);
      markOn();
      return true;
    }
    if (d.fstack || d.fslot || d.fpose || d.fraw) {
      stopSkit(true);
      face(d.fstack || d.fslot || d.fpose || d.fraw);
      return true;
    }
    if (d.dact) {
      stopSkit(true);
      act(d.dact);
      return true;
    }
    if (d.dskit) { skit(d.dskit); return true; }
    if (d.act === 'doll-reset') { stopSkit(false); reset(); return true; }
    return false;
  }

  function markOn() {
    if (typeof document === 'undefined') return;
    var activeWords = {};
    Object.keys(channels).forEach(function (ch) {
      if (channels[ch] && channels[ch].word) activeWords[channels[ch].word] = true;
    });
    var curHand = currentHand();
    var q = document.querySelectorAll('[data-fstack],[data-fslot],[data-fpose],[data-fraw],[data-dact],[data-eye]');
    for (var i = 0; i < q.length; i++) {
      var el = q[i], dd = el.dataset, on = false;
      if (dd.eye !== undefined) {
        on = (dd.eye === '' && window.__eyeForce == null) || (dd.eye !== '' && window.__eyeForce === Number(dd.eye));
      } else if (dd.fstack) {
        on = !!(overlays[dd.fstack] && overlays[dd.fstack].on);
      } else if (dd.fraw) {
        on = !!(rawExps[dd.fraw] && rawExps[dd.fraw].on);
      } else if (dd.fslot) {
        on = !!activeWords[dd.fslot];
      } else if (dd.dact) {
        var a = ACTIONS[dd.dact];
        if (a && a.hand) on = a.hand === curHand;
        else if (a && a.raw) on = rightState.kaput;
        else if (a && a.channel) on = !!activeWords[a.name];
      }
      el.classList.toggle('on', !!on);
    }
  }

  window.Doll = {
    init: function (o) {
      S.getModel = o.getModel || function () { return null; };
      loadIdle();
      markOn();
    },
    tickMotions: tickMotions,
    evaluate: evaluate,
    act: act,
    face: face,
    cue: applyCue,
    mood: showMood,
    clearMood: clearMood,
    skit: skit,
    stopSkit: stopSkit,
    reset: reset,
    hand: playHand,
    setLive: function (map) { liveParams = map || {}; },
    clearLive: function () { liveParams = {}; },
    paneFace: paneFace,
    paneAct: paneAct,
    paneSkit: paneSkit,
    onClick: onClick,
    state: function () {
      var held = {};
      Object.keys(channels).forEach(function (c) { held[c] = channels[c].word; });
      return {
        held: held,
        overlays: Object.keys(overlays).filter(function (k) { return overlays[k].on; }),
        raw: Object.keys(rawExps).filter(function (k) { return rawExps[k].on; }),
        props: Object.keys(tempProps).filter(function (k) { return tempProps[k].on; }),
        hand: currentHand(),
        kaput: rightState.kaput,
        tracks: tracks.length,
        mood: moodState ? moodState.name : null,
      };
    },
    _index: function () {
      FACES = {}; (window.DOLL_FACES || []).forEach(function (f) { FACES[f.id] = f; });
      ACTIONS = {}; ACTIONS_LIST = window.DOLL_ACTIONS || [];
      ACTIONS_LIST.forEach(function (a) { ACTIONS[a.id] = a; });
      SKITS = window.DOLL_SKITS || [];
    },
  };
  window.Doll._index();
})();
