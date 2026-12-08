// 从 dsh-fish-soul lib/channels/vendor/douyin-bridge/douyin-comment.js 抽出的页面内桥
// 用法：page.addInitScript(COMMENT_BRIDGE_SOURCE)、page.evaluate(COMMENT_BRIDGE_SOURCE)，再 page.evaluate 调 window.__fishComment[m](args)
export const COMMENT_BRIDGE_VERSION = 6;
export const COMMENT_BRIDGE_SOURCE = String.raw`
  (function () {
    const VERSION = 6;
    if (window.__fishComment && window.__fishComment.version === VERSION) return;

    const ok = (o) => Object.assign({ ok: true }, o);
    const bad = (e, extra) => Object.assign({ ok: false, error: String((e && e.message) || e) }, extra || {});
    // 写操作状态（和 Node 侧同名）
    const WRITE_NOT_ATTEMPTED = 'NOT_ATTEMPTED';
    const WRITE_ATTEMPTED_UNKNOWN = 'ATTEMPTED_UNKNOWN';

    /** 页面加载时刻 —— celltime 两个字段都从它算起（实测抖音自己也是这么算的）。 */
    const PAGE_LOAD_TIME = Date.now();

    /** 取 cookie（同名 cookie 取第一个）。 */
    function cookie(name) {
      const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : '';
    }

    /** 基础查询参数（device_platform / aid / 通道号……抖音每个接口都要）。 */
    /**
     * 基础查询参数。
     *
     * ⚠️ 字段不能省：2026-11-07 实测，删评论时「参数不合法」就是因为少带了几个。
     *    抖音对「设备信息」那几组是**整体校验**的，版本号（version_name / update_version_code）
     *    所以整组对齐参考实现（douyin-cli 油猴脚本的公共参数块），别自己挑。
     *    Chrome 版本从 navigator.userAgent 取，不写死。
     */
    function baseQuery(extra) {
      const conn = navigator.connection || {};
      const m = String(navigator.userAgent || '').match(/Chrome\/(\d+\.\d+\.\d+\.\d+)/);
      const chromeVer = m ? m[1] : '148.0.0.0';
      const q = {
        device_platform: 'webapp',
        aid: '6383',
        channel: 'channel_pc_web',
        pc_client_type: '1',
        pc_libra_divert: 'Windows',
        update_version_code: '170400',
        support_h265: '1',
        support_dash: '1',
        version_code: '170400',
        version_name: '17.4.0',
        cookie_enabled: 'true',
        screen_width: String(screen.width),
        screen_height: String(screen.height),
        browser_language: navigator.language || 'zh-CN',
        browser_platform: 'Win32',
        browser_name: 'Chrome',
        browser_version: chromeVer,
        browser_online: 'true',
        engine_name: 'Blink',
        engine_version: chromeVer,
        os_name: 'Windows',
        os_version: '10',
        cpu_core_num: String(navigator.hardwareConcurrency || 12),
        device_memory: String(navigator.deviceMemory || 16),
        platform: 'PC',
        downlink: String(conn.downlink || 10),
        effective_type: conn.effectiveType || '4g',
        round_trip_time: String(conn.rtt || 100),
      };
      // ⚠️ webid / uifid 只在 publish 时加（见 postComment）。
      //    放进公共参数里会让删评论报「参数不合法」（2026-11-07 实测）——
      //    抖音对不同接口要的那几组参数不一样，别一锅端。
      return Object.assign(q, extra || {});
    }

    /** 解析 JSON 前先将 16 位以上长整型 ID 转为字符串，避免 JS Number 抹平末位。 */
    function parseSafeJson(text) {
      try {
        const quoted = String(text || '').replace(/("(?:cid|reply_id|reply_to_reply_id|uid|aweme_id|group_id)"\s*:\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"');
        return JSON.parse(quoted);
      } catch {
        try { return JSON.parse(text); } catch { return null; }
      }
    }

    /** 同源请求（cookie 自动带、签名自动补）。 */
    async function api(path, query, body, opts) {
      const q = new URLSearchParams(baseQuery(query));
      const url = path + (path.indexOf('?') >= 0 ? '&' : '?') + q.toString();
      const method = body !== undefined && body !== null ? 'POST' : 'GET';
      const init = { credentials: 'include', headers: { accept: 'application/json' } };
      // ⚠️ referer 必须指到作品页 —— 页面停在「精选」时，评论接口会返回**空列表**
      //    （2026-11-07 实测：同一个 aweme_id，页面在作品页上是 6 条，在精选页上是 0 条）。
      //    但 Referer 是浏览器受限头，fetch 里设不了 —— 所以只能保证「当前页面就是作品页」。
      //    调用方（driver）负责先 openWork(w) 再调这个接口。
      if (body !== undefined && body !== null) {
        init.method = 'POST';
        init.headers['content-type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
        init.headers['referer'] = location.href;
        init.body = body;
      }
      const res = await fetch(url, init);
      const text = await res.text();
      const json = parseSafeJson(text);
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status + '：' + text.slice(0, 200), status: res.status };
      if (!json) return { ok: false, error: '返回不是 JSON：' + text.slice(0, 200) };
      if (json.status_code !== undefined && json.status_code !== 0) {
        return { ok: false, error: (json.status_msg || ('status_code=' + json.status_code)), status_code: json.status_code, raw: json };
      }
      return { ok: true, data: json };
    }

    /** CRC32（图片上传要放 Content-CRC32 头）。 */
    const CRC_TABLE = (function () {
      const t = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
      }
      return t;
    })();
    function crc32(bytes) {
      let c = 0xFFFFFFFF;
      for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
      return (c ^ 0xFFFFFFFF) >>> 0;
    }
    // ── SHA-256 / HMAC（用页面的 WebCrypto，不用引依赖） ──
    const enc = new TextEncoder();
    async function sha256Hex(data) {
      const b = new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
      let s = '';
      for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
      return s;
    }
    async function hmacHex(key, msg) {
      const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const b = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
      let s = '';
      for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
      return s;
    }

    window.__fishComment = {
      version: VERSION,

      /** 评论可用的表情清单（/aweme/v1/web/emoji/list）。 */
      async emojiList() {
        try {
          const r = await api('/aweme/v1/web/emoji/list/', { cursor: '0', count: '50' });
          if (!r.ok) return r;
          const list = (r.data.emoji_list || []).map((e) => ({
            uri: e.origin_uri || '',
            name: e.display_name || '',
            url: (e.emoji_url && e.emoji_url.url_list && e.emoji_url.url_list[0]) || '',
            hidden: e.hide === 1,
          }));
          return ok({ list });
        } catch (e) { return bad(e); }
      },

      /**
       * 上传一张图片 → { uri, width, height, format }。
       * 链路：comment/upload/auth → ApplyImageUpload → PUT TOS → CommitImageUpload。
       */
      /**
       * 拉某作品的评论列表（接口版，带 cid）。
       *
       * 为什么不用 DOM 版的：DOM 只能拿到「作者 + 内容」，拿不到评论 id；
       * 而回评论要带 reply_id（被回复那条的 cid），走接口才拿得到。
       */
      async commentList(o) {
        try {
          const opt = o || {};
          const id = String(opt.awemeId || '');
          if (!id) return { ok: false, error: '没给作品 id' };
          // ⚠️ 这几个参数不能少：少了 pc_img_format / cut_version 会回 status_code=5
          //    （2026-11-07 实测）
          const r = await api('/aweme/v1/web/comment/list/', {
            aweme_id: id, item_type: '0', cursor: String(opt.cursor || '0'), count: String(opt.count || 20),
          });
          if (!r.ok) return r;
          const mapComment = (c) => ({
            cid: String(c.cid || ''),
            text: String(c.text || '').slice(0, 300),
            author: String((c.user && (c.user.nickname || c.user.unickname)) || '').slice(0, 40),
            uid: String((c.user && c.user.uid) || ''),
            secUid: String((c.user && c.user.sec_uid) || ''),
            labelType: Number(c.label_type || 0),
            replyId: String(c.reply_id || '0'),
            replyToReplyId: String(c.reply_to_reply_id || '0'),
            createTime: Number(c.create_time || 0),
            replyTotal: Number(c.reply_comment_total || 0),
            hasImage: Boolean(c.image_list && c.image_list.length),
            replyComment: Array.isArray(c.reply_comment) ? c.reply_comment.slice(0, 5).map((rc) => ({
              cid: String(rc.cid || ''),
              text: String(rc.text || '').slice(0, 300),
              author: String((rc.user && (rc.user.nickname || rc.user.unickname)) || '').slice(0, 40),
              uid: String((rc.user && rc.user.uid) || ''),
              secUid: String((rc.user && rc.user.sec_uid) || ''),
              labelType: Number(rc.label_type || 0),
              replyId: String(rc.reply_id || '0'),
              replyToReplyId: String(rc.reply_to_reply_id || '0'),
              createTime: Number(rc.create_time || 0),
              hasImage: Boolean(rc.image_list && rc.image_list.length),
            })) : [],
          });
          const list = (r.data.comments || []).map(mapComment);
          return ok({ list, hasMore: r.data.has_more === 1 || r.data.has_more === true });
        } catch (e) { return bad(e); }
      },

      /** 拉某条一级评论下的楼中楼子评论。 */
      async commentReplies(o) {
        try {
          const opt = o || {};
          const id = String(opt.awemeId || '');
          const cid = String(opt.commentId || '');
          if (!id || !cid) return { ok: false, error: '没给作品 id 或评论 id' };
          const r = await api('/aweme/v1/web/comment/list/reply/', {
            item_id: id, comment_id: cid, item_type: '0', cursor: String(opt.cursor || '0'), count: String(opt.count || 10),
          });
          if (!r.ok) return r;
          const list = (r.data.comments || []).map((c) => ({
            cid: String(c.cid || ''),
            text: String(c.text || '').slice(0, 300),
            author: String((c.user && (c.user.nickname || c.user.unickname)) || '').slice(0, 40),
            uid: String((c.user && c.user.uid) || ''),
            secUid: String((c.user && c.user.sec_uid) || ''),
            labelType: Number(c.label_type || 0),
            replyId: String(c.reply_id || '0'),
            replyToReplyId: String(c.reply_to_reply_id || '0'),
            createTime: Number(c.create_time || 0),
            // 2026-11-24：顶层评论下挂着几条回复 —— 决定要不要再去翻二级评论
            replyTotal: Number(c.reply_comment_total || 0),
            hasImage: Boolean(c.image_list && c.image_list.length),
          }));
          // 2026-11-24：把下一页游标和总数一起回出去，调用方才能翻到底
          return ok({
            list,
            hasMore: r.data.has_more === 1 || r.data.has_more === true,
            cursor: String(r.data.cursor ?? ''),
            total: Number(r.data.total ?? 0),
          });
        } catch (e) { return bad(e); }
      },

      /**
       * 拉某条评论底下的**回复**（二级评论）。
       *
       * 为什么要有这个：抖音的评论数（total）把回复也算在内，但顶层列表只给一级评论。
       * 2026-11-24 实测：一条作品 total=37，顶层只回 14 条，剩下 23 条全是回复 ——
       * 她之前只看到 14 条，以为「接口只给一页」。
       */
      async commentReplyList(o) {
        try {
          const opt = o || {};
          const id = String(opt.awemeId || '');
          const cid = String(opt.commentId || '');
          if (!id || !cid) return { ok: false, error: '要作品 id 和评论 id' };
          const r = await api('/aweme/v1/web/comment/list/reply/', {
            item_id: id, comment_id: cid, item_type: '0',
            cursor: String(opt.cursor || '0'), count: String(opt.count || 20),
          });
          if (!r.ok) return r;
          const list = (r.data.comments || []).map((c) => ({
            cid: String(c.cid || ''),
            text: String(c.text || '').slice(0, 300),
            author: String((c.user && (c.user.nickname || c.user.unickname)) || '').slice(0, 40),
            replyId: String(c.reply_id || '0'),
            createTime: Number(c.create_time || 0),
          }));
          return ok({
            list,
            hasMore: r.data.has_more === 1 || r.data.has_more === true,
            cursor: String(r.data.cursor ?? ''),
            total: Number(r.data.total ?? 0),
          });
        } catch (e) { return bad(e); }
      },

      /**
       * 只取「上传授权」——真正的上传在 Node 那边做（见 douyin-comment.js 的 uploadImage）。
       *
       * 为什么拆开：ImageX 那几步（ApplyImageUpload / PUT / CommitImageUpload）用的是
       * AWS SigV4，**不是**抖音那套签名，所以不需要在页面里发。
       * 而页面里发 imagex.bytedanceapi.com 会被 CORS 挡掉（实测「Failed to fetch」，
       * 栈里是抖音 secsdk 的 onRequest 抛的）—— 所以这一步必须待在页面里。
       */
      async uploadAuth() {
        try {
          const r = await api('/aweme/v1/web/comment/upload/auth/', { content_type: '0' });
          if (!r.ok) return r;
          const a = r.data;
          if (!a.access_key || !a.secret_key || !a.session_token || !a.service_id) {
            return { ok: false, error: '上传授权缺字段：' + JSON.stringify(a).slice(0, 200) };
          }
          return ok({
            accessKey: a.access_key,
            secretKey: a.secret_key,
            sessionToken: a.session_token,
            serviceId: a.service_id,
            uploadDomain: a.upload_domain || 'imagex.bytedanceapi.com',
            region: a.region || 'cn',
          });
        } catch (e) { return bad(e); }
      },

      /**
       * 删掉自己发的评论（cid 来自 postComment 的返回）。
       * 只给「删自己刚发的」用 —— 别拿它删别人的。
       */
      async deleteComment(o) {
        try {
          const opt = o || {};
          const id = String(opt.cid || '');
          if (!id) return { ok: false, error: '没给评论 id' };
          const q = new URLSearchParams(baseQuery(Object.assign({
            cid: id, channel_id: '0', app_name: 'aweme',
          }, opt.extra || {})));
          const res = await fetch('/aweme/v1/web/comment/delete?' + q.toString(), {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
            body: '',
          });
          const text = await res.text();
          let json = null;
          try { json = JSON.parse(text); } catch { /* 下面按文本报 */ }
          if (!res.ok) return { ok: false, error: 'HTTP ' + res.status + '：' + text.slice(0, 200) };
          if (json && json.status_code !== undefined && json.status_code !== 0) {
            return { ok: false, error: json.status_msg || ('status_code=' + json.status_code) };
          }
          return ok({ cid: id });
        } catch (e) { return bad(e); }
      },

      /**
       * 发一条评论。
       * @param {object} o
       * @param {string} o.awemeId   作品 id
       * @param {string} o.text      正文（可空 —— 只发图时）
       * @param {string} [o.replyId] 被回复评论的 cid
       * @param {string} [o.replyToReplyId] 回复的那条的父评论 cid
       * @param {Array}  [o.images]  [{uri,width,height,format}]
       */
      async postComment(o) {
        // ⚠️ 分两段：
        //    · 本地校验没过 → 请求**根本没发出去**（NOT_ATTEMPTED），调用方可以退回 DOM；
        //    · 请求已经发出去了 → 后面的一切（超时 / 断连 / 抖音没回评论 id）都算
        //      「可能已经发出去了」（ATTEMPTED_UNKNOWN），调用方绝不能再发一次。
        try {
          const opt = o || {};
          const awemeId = String(opt.awemeId || '');
          if (!awemeId) return { ok: false, writeState: WRITE_NOT_ATTEMPTED, error: '没给作品 id' };
          const images = Array.isArray(opt.images) ? opt.images : [];
          const text = String(opt.text || '');
          if (!text && !images.length) return { ok: false, writeState: WRITE_NOT_ATTEMPTED, error: '正文和图片都是空的' };

          const now = Date.now();
          const sendCelltime = String(Math.floor((now - PAGE_LOAD_TIME) / 1000) * 1000);
          const videoCelltime = String(Number(sendCelltime) + 5000 + Math.floor(Math.random() * 30000));
          const b = new URLSearchParams();
          b.set('aweme_id', awemeId);
          b.set('comment_send_celltime', sendCelltime);
          b.set('comment_video_celltime', videoCelltime);
          b.set('one_level_comment_rank', opt.replyId ? '1' : '-1');
          b.set('paste_edit_method', 'non_paste');
          if (opt.replyId) b.set('reply_id', String(opt.replyId));
          if (opt.replyToReplyId) b.set('reply_to_reply_id', String(opt.replyToReplyId));
          b.set('text', text);
          b.set('text_extra', '[]');
          if (images.length) {
            b.set('image_uri_list', images.map((x) => x.uri).join(','));
            b.set('image_formats', images.map((x) => x.format || 'jpeg').join(','));
            b.set('image_widths', images.map((x) => String(x.width || 0)).join(','));
            b.set('image_heights', images.map((x) => String(x.height || 0)).join(','));
          }
          // publish 要带 webid / uifid（其它接口不带，见 baseQuery 的注释）
          const extra = {
            app_name: 'aweme',
            enter_from: opt.enterFrom || 'others_homepage',
            previous_page: opt.previousPage || 'others_homepage',
            aweme_id: awemeId,
            item_type: '0',
          };
          const s_v_web_id = cookie('s_v_web_id');
          if (s_v_web_id) extra.webid = s_v_web_id;
          const uifid = cookie('UIFID') || cookie('UIFID_TEMP');
          if (uifid) extra.uifid = uifid;
          const r = await api('/aweme/v1/web/comment/publish/', extra, b.toString());
          // 请求已经发出去了（可能服务端已经落库），后面的结果一律「不明」
          if (!r.ok) {
            const isVerify = Boolean(r.raw && r.raw.verify_data) || r.status === 403 || r.status === 429
              || /验证|滑块|风控|频繁|安全校验|verify|captcha/i.test(String(r.error || ''));
            return Object.assign({ writeState: WRITE_ATTEMPTED_UNKNOWN }, r, isVerify ? { code: 'NEEDS_VERIFY' } : {});
          }
          const cid = r.data && r.data.comment && r.data.comment.cid;
          if (!cid) return { ok: false, writeState: WRITE_ATTEMPTED_UNKNOWN, error: '抖音没回评论 id', raw: r.data };
          // cid 是 19 位整数，JS Number 只能精确到 16 位 —— JSON 里若是数字必须 toFixed(0) 保精度
          return ok({ cid: typeof cid === 'number' ? cid.toFixed(0) : String(cid) });
        } catch (e) { return { ok: false, writeState: WRITE_ATTEMPTED_UNKNOWN, error: String((e && e.message) || e) }; }
      },

      /**
       * 点赞 / 取消点赞。
       *
       * 为什么必须在页面里做：抖音的写接口要 msToken，而 msToken 是页面里 secSDK
       * 内部换的（mssdk.bytedance.com/web/r/token），cookie / localStorage 里都没有 ——
       * 纯 Node 拿不到（2026-11-08 实测：Node 直连一律 status_code 8「用户未登录」）。
       * 页面里 fetch 由 secSDK 自己补签名和 msToken，所以只拼业务参数就行。
       *
       * 和发评论一样要带 uifid；webid 用 s_v_web_id。
       *
       * @param {{awemeId: string, diggType?: 1|0, channelId?: string}} o
       *        diggType: 1 = 点赞、0 = 取消
       */
      async digg(o) {
        try {
          const opt = o || {};
          const awemeId = String(opt.awemeId || '');
          if (!awemeId) return { ok: false, error: '没给作品 id' };
          const diggType = opt.diggType === 0 ? 0 : 1;
          const b = new URLSearchParams();
          b.set('aweme_id', awemeId);
          b.set('digg_type', String(diggType));
          const extra = {
            aweme_id: awemeId,
            item_type: '0',
            channel_id: String(opt.channelId || '0'),
            // 返回里要带 user_digged，才能确认「现在到底赞没赞上」
            need_digg_statistics: '1',
          };
          const s_v_web_id = cookie('s_v_web_id');
          if (s_v_web_id) extra.webid = s_v_web_id;
          const uifid = cookie('UIFID') || cookie('UIFID_TEMP');
          if (uifid) extra.uifid = uifid;
          const r = await api('/aweme/v1/web/commit/item/digg/', extra, b.toString());
          if (!r.ok) return r;
          const d = r.data || {};
          // 服务端会回 user_digged（1 = 已赞 / 0 = 未赞）—— 以它为准，别只看 status_code
          const digged = d.user_digg === 1 || d.user_digged === 1 ? true
            : (d.user_digg === 0 || d.user_digged === 0 ? false : null);
          const want = diggType === 1;
          if (digged !== null && digged !== want) {
            return { ok: false, error: '抖音没真的' + (want ? '点上赞' : '取消赞') + '（user_digged=' + (digged ? 1 : 0) + '）', raw: d };
          }
          return ok({ digged: digged === null ? want : digged, confirmed: digged !== null });
        } catch (e) { return bad(e); }
      },

      /**
       * 收藏 / 取消收藏。必须在页面里发（和点赞同一族：写接口）。
       *
       * ⚠️ 端点是 aweme/collect（完整路径见下面的 api 调用），不是 commit/collect。
       *    猜成 commit/collect、commit/favorite 一律回「404 Unsupported path(Janus)」
       *    （2026-11-08 实测；aweme/collect 才是 200）。
       *
       * ⚠️ 而且必须带完整公共参数：只传 aweme_id + action 会回
       *    「status_code 4 服务器打瞌睡了」；补上 device_platform/aid/channel/
       *    pc_client_type/version_code/version_name 才回 status_code 0。
       *
       * 回执是 collects_flag（true = 已收藏）；只有 action=0 那次会回它，
       * action=1 只回 status_code 0 —— 所以不能把「没有 collects_flag」当成失败。
       *
       * @param {{awemeId: string, collect?: boolean}} o
       *        collect: true = 收藏、false = 取消（默认收藏）
       */
      async collect(o) {
        try {
          const opt = o || {};
          const awemeId = String(opt.awemeId || '');
          if (!awemeId) return { ok: false, error: '没给作品 id' };
          const want = opt.collect !== false;
          // api() 会自动合并 baseQuery（公共参数）+ 我们给的 extra，两个都要在
          const extra = { aweme_id: awemeId, action: want ? '1' : '0' };
          const b = new URLSearchParams();
          b.set('aweme_id', awemeId);
          b.set('action', want ? '1' : '0');
          const r = await api('/aweme/v1/web/aweme/collect/', extra, b.toString());
          if (!r.ok) return r;
          const d = r.data || {};
          const flag = d.collects_flag;
          // collects_flag 只在取消时出现；拿不到就按「提交成功」算，但标 confirmed=false
          const collected = flag === undefined || flag === null ? null : flag === true || Number(flag) === 1;
          if (collected !== null && collected !== want) {
            return { ok: false, error: '抖音没真的' + (want ? '收藏上' : '取消收藏') + '（collects_flag=' + flag + '）', raw: d };
          }
          return ok({ collected: collected === null ? want : collected, confirmed: collected !== null });
        } catch (e) { return bad(e); }
      },
    };
  })();
`;
