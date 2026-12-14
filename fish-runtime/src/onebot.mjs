// OneBot v11 客户端：自己连 NapCat，不经过宿主
// 用 Node 自带的全局 WebSocket（Node 22+）
import { stripMarkers } from './text.mjs';
import { guardOut, noteOut } from './speechfix.mjs';
import * as ML from './config.mjs';
import { checkLine } from './speechcheck.mjs';

// 复读闸拦下时留一行日志（她自己的 serve 日志里能看见，别静默吞话）
function noteRepeatSkip(why, text, where) {
  try {
    const line = `[repeat] 拦下一条（${where}）：${why} ｜ ${String(text).slice(0, 40)}`;
    // 2026-12-01：并进 machine 那一本，不再单开 repeat.log
    ML.machineLog(line);
  } catch {}
}
import { confirmOk } from './selfsnap.mjs';
import * as MB from './mailbox.mjs';
import { loadConfig, masterUin } from './config.mjs';

// 里世界的「门铃」：有人加她，不自动通过，也不打断她——先放进 mailbox，
// 她自己去看手机时才读到「门口有个人」（2026-11-30 主人：「让她自己判断，好比交朋友」）。
let gCall = null;
export async function setFriendRequest(flag, approve = true) {
  if (typeof gCall !== 'function') return { status: 'failed', retcode: -1, note: '还没连上 QQ' };
  return gCall('set_friend_add_request', { flag, approve: !!approve }, 15000);
}

export function connectOneBot({ url, onMessage, onClose, log = () => {}, disabled = false }) {
  if (disabled) {
    log('QQ 渠道未配置（masterQqUin 为占位符），跳过 OneBot 连接；可通过 7901 网页面板直接对话');
    return {
      isOpen: () => false,
      call: async () => ({ status: 'failed', retcode: -1, note: 'QQ 渠道未配置' }),
      sendPrivate: async () => ({ status: 'failed', retcode: -1, note: 'QQ 渠道未配置' }),
      sendGroup: async () => ({ status: 'failed', retcode: -1, note: 'QQ 渠道未配置' }),
      close: () => {},
    };
  }
  let ws = null;
  let closed = false;
  let echo = 0;
  const pending = new Map();
// 两秒合并窗（2026-11-29；2026-12-09 统一为 2000ms，与主人设定的「两秒内」对齐）
const BATCH_MS = 2000;
const msgBuf = new Map();
// 2026-12-08：解析 QQ 引用回复（reply 段或 [CQ:reply,id=xxx]），通过 OneBot get_msg 拉取被引用原话
function extractReplyId(msg) {
  if (!msg) return '';
  if (Array.isArray(msg.message)) {
    const seg = msg.message.find((s) => s && s.type === 'reply' && s.data?.id != null);
    if (seg) return String(seg.data.id);
  }
  const raw = String(msg.raw_message || (typeof msg.message === 'string' ? msg.message : ''));
  const m = raw.match(/\[CQ:reply,[^\]]*id=([^,\]]+)/i);
  return m ? String(m[1]).trim() : '';
}

function cleanQuotedText(m) {
  if (!m) return '';
  let txt = '';
  if (Array.isArray(m.message)) {
    txt = m.message.map((s) => {
      if (!s) return '';
      if (s.type === 'text') return String(s.data?.text || '');
      if (s.type === 'image') return '[图片]';
      if (s.type === 'record') return '[语音]';
      if (s.type === 'video') return '[视频]';
      if (s.type === 'file') return `[文件:${s.data?.file || ''}]`;
      return '';
    }).join('');
  } else {
    txt = String(m.raw_message || m.message || '').replace(/\[CQ:[^\]]+\]/g, '').trim();
  }
  return txt.replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function enrichReplyQuote(msg) {
  try {
    const rid = extractReplyId(msg);
    if (!rid || typeof gCall !== 'function') return;
    const res = await gCall('get_msg', { message_id: /^\d+$/.test(rid) ? Number(rid) : rid }, 3500);
    const data = res?.data;
    const quoted = cleanQuotedText(data);
    if (!quoted) return;
    const who = data?.sender?.card || data?.sender?.nickname || '';
    const prefix = `（他引用了${who ? who + '说的' : ''}「${quoted}」回复说：）\n`;
    const cleanedRaw = String(msg.raw_message || '').replace(/\[CQ:reply,[^\]]*\]\s*/gi, '').trim();
    msg.raw_message = prefix + cleanedRaw;
    if (typeof msg.message === 'string') {
      msg.message = msg.raw_message;
    } else if (Array.isArray(msg.message)) {
      msg.message = [{ type: 'text', data: { text: prefix } }, ...msg.message.filter((s) => s?.type !== 'reply')];
    }
    msg.__quoted = quoted;
  } catch {}
}

function flushBuf(key) {
  const e = msgBuf.get(key);
  if (!e) return;
  msgBuf.delete(key);
  clearTimeout(e.timer);
  // 2026-12-09：这里已经攒过一次窗，给 run.mjs 打标记，别让它再攒 2 秒（双重合并 = 3.8 秒延迟）
  if (e.msg && typeof e.msg === 'object') e.msg.__merged = true;
  msgChain = msgChain
    .then(async () => {
      await enrichReplyQuote(e.msg);
      const Q = globalThis.__FISH_INBOX;
      if (Q && typeof Q.enqueue === 'function') {
        const m = e.msg || {};
        const mu = masterUin(loadConfig());
        const isGroup = m.message_type === 'group';
        const isMaster = !isGroup && mu && String(m.user_id || '') === String(mu);
        const kind = isMaster ? 'master' : (isGroup ? 'comment' : 'dm');
        const prio = isMaster ? 100 : (isGroup ? 75 : 80);
        Q.enqueue({ kind, prio, payload: m, label: isGroup ? `qq:group:${m.group_id}` : `qq:${m.user_id}` });
        return;
      }
      return onMessage(e.msg);
    })
    .catch((err) => log('onMessage error', String(err?.message || err)));
}
  // 断线重连要退避：3s → 5s → 10s → 18s … 最多 60s；连上就复位（NapCat 抖的时候不再刷屏）
  let backoffMs = 3000;
  let errStreak = 0;
// 消息串行队列（见下方 2026-11-29 的说明）
let msgChain = Promise.resolve();

  const open = () => {
    ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      log('ws open', url);
      backoffMs = 3000;
      errStreak = 0;
      // 自改代码的自检（2026-11-28）：连上 QQ 再活 15 秒，这次改动才算成了。
      // 撑不到这儿就退出，守护会按改之前的留底整份退回去。
      setTimeout(() => {
        try {
          const r = confirmOk('ws open 后 15 秒还活着');
          if (r?.cleared) log('selfsnap 自检通过，这次改动算成了', r.id);
        } catch {}
      }, 15_000).unref?.();
    });
    ws.addEventListener('message', (ev) => {
      let pkt;
      try {
        pkt = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (pkt.echo !== undefined && pending.has(pkt.echo)) {
        const r = pending.get(pkt.echo);
        pending.delete(pkt.echo);
        r(pkt);
        return;
      }
      if (pkt.post_type === 'request') {
        // 加好友 / 进群：只放进里世界，表世界只多一个数字
        try {
          const sub = String(pkt.request_type || '');
          if (sub === 'friend' || sub === 'group') {
            const who = String(pkt.user_id || '') + (pkt.comment ? '：' + String(pkt.comment).slice(0, 80) : '');
            MB.put({
              kind: 'friend',
              from: who,
              text: String(pkt.comment || '（没写话）').slice(0, 300),
              meta: { flag: pkt.flag, requestType: sub, subType: pkt.sub_type ?? null, userId: pkt.user_id ?? null, groupId: pkt.group_id ?? null },
              at: Number(pkt.time) * 1000 || Date.now(),
            });
            log('门铃', who);
          }
        } catch (e) { log('request error', String(e?.message ?? e)); }
        return;
      }
      if (pkt.post_type === 'message') {
        if (pkt.self_id != null && String(pkt.user_id) === String(pkt.self_id)) return;
        const __key = String(pkt.message_type || '') + ':' + String(pkt.group_id || '') + ':' + String(pkt.user_id || '');
        const __now = Date.now();
        let __buf = msgBuf.get(__key);
        if (__buf && __now - __buf.at <= BATCH_MS) {
          __buf.msg.raw_message = String(__buf.msg.raw_message || '') + '\n' + String(pkt.raw_message ?? '');
          // 无损合并结构化段数组，绝不把富媒体拍成字符串覆盖
          if (Array.isArray(__buf.msg.message) && Array.isArray(pkt.message)) {
            __buf.msg.message = [...__buf.msg.message, { type: 'text', data: { text: '\n' } }, ...pkt.message];
          } else if (Array.isArray(__buf.msg.message)) {
            __buf.msg.message = [...__buf.msg.message, { type: 'text', data: { text: '\n' + String(pkt.raw_message ?? '') } }];
          } else {
            __buf.msg.message = __buf.msg.raw_message;
          }
          __buf.msg.time = pkt.time ?? __buf.msg.time;
          if (!String(__buf.msg.message_id || '').includes(String(pkt.message_id))) {
            __buf.msg.message_id = String(pkt.message_id);
          }
          __buf.at = __now;
          clearTimeout(__buf.timer);
          __buf.timer = setTimeout(() => flushBuf(__key), BATCH_MS);
          log('merged', __key);
        } else {
          const __entry = { msg: JSON.parse(JSON.stringify(pkt)), at: __now, timer: null };
          __buf = __entry;
          msgBuf.set(__key, __entry);
          __entry.timer = setTimeout(() => flushBuf(__key), BATCH_MS);
        }
      }
    });
    ws.addEventListener('close', () => {
      if (errStreak < 3) log('ws close');
      if (pending.size > 0) {
        for (const [, r] of pending) r({ status: 'failed', retcode: -1 });
        pending.clear();
      }
      if (!closed) {
        const wait = backoffMs;
        backoffMs = Math.min(60000, Math.round(backoffMs * 1.8));
        if (errStreak <= 3 || errStreak % 10 === 0) {
          log('ws retry in ' + Math.round(wait / 1000) + 's' + (errStreak > 3 ? ` (streak ${errStreak})` : ''));
        }
        setTimeout(open, wait);
      } else onClose?.();
    });
    ws.addEventListener('error', (ev) => {
      errStreak += 1;
      const detail = ev?.error?.code || ev?.error?.message || ev?.message || `无法连接到 ${url}（请确认 NapCat/OneBot 已启动）`;
      if (errStreak <= 2) log('ws error', detail);
    });
  };

  const call = (action, params, timeoutMs = 10000) =>
    new Promise((resolve) => {
      if (ws === null || ws.readyState !== 1) return resolve({ status: 'failed', retcode: -1 });
      echo += 1;
      const id = echo;
      pending.set(id, resolve);
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          resolve({ status: 'timeout', retcode: -1 });
        }
      }, timeoutMs);
      ws.send(JSON.stringify({ action, params, echo: id }));
    });
  gCall = call;

  open();

  // 2026-12-04：出口的最后一层在这儿，不在各条路上。
  // 以前「发消息前那层检查」只挂在 run.mjs 的私聊回话那一处，断线补话、慢工具补一句、
  // 醒来补发草稿都从别的地方直接 sendPrivate 出去了，等于没检查（主人：「现在说话还是说鱼八股」）。
  // 所有 QQ 出口都收口到这两个函数，这里过一遍，各条路就都过了。
  // paste=true 是他明确要「把原文给我」的时候——整段内容不能按说话的规矩改。
  const shape = (body, where) => {
    if (where.raw || !body) return { body, issues: [] };
    try {
      const r = checkLine(body);
      if (r.issues.length) {
        try { ML.machineLog(`[speechcheck] ${r.issues.map((i) => i.code).join(',')} ｜ ${body.slice(0, 40)}`); } catch {}
      }
      // 2026-12-04：整句就是「我认 / 这句我说得不准」这种空话时，这层会删光。
      // 删光 = 一个字都不回，比说八股还糟；那就留原话（宁可旧毛病，也别不回）。
      const out = String(r.text || '').trim();
      return { body: out || body, issues: r.issues };
    } catch { return { body, issues: [] }; }
  };

  return {
    call,
    async sendPrivate(userId, text, opts = {}) {
      const raw = stripMarkers(text);
      if (raw === '') return { status: 'skipped', retcode: 0, message: '剥完只剩标记，没发' };
      const body = shape(raw, opts).body;
      if (body.trim() === '') return { status: 'skipped', retcode: 0, message: '剥完什么都不剩，没发' };
      // 2026-11-30 复读闸：同样的话别刷屏
      try {
        const g = guardOut({ channel: 'qq', target: String(userId), text: body });
        if (!g.ok) { noteRepeatSkip(g.why, body, 'qq:' + userId); return { status: 'skipped', retcode: 0, message: g.why }; }
      } catch {}
      const __r = await call('send_private_msg', { user_id: Number(userId), message: [{ type: 'text', data: { text: body } }] });
      try { if (__r?.status === 'ok' || __r?.retcode === 0) noteOut({ channel: 'qq', target: String(userId), text: body }); } catch {}
      return __r;
    },
    /** 发一张本机图片（NapCat 认 file:// 本地路径）。 */
    async sendPrivateImage(userId, file) {
      const p = String(file ?? '').replace(/\\/g, '/');
      return call('send_private_msg', {
        user_id: Number(userId),
        message: [{ type: 'image', data: { file: `file:///${p}` } }],
      });
    },
    /** 发一条 QQ 语音（NapCat 认 file:// 本地 mp3/amr 路径）。 */
    async sendPrivateRecord(userId, file) {
      const p = String(file ?? '').replace(/\\/g, '/');
      return call('send_private_msg', {
        user_id: Number(userId),
        message: [{ type: 'record', data: { file: `file:///${p}` } }],
      });
    },
    async sendGroup(groupId, text, opts = {}) {
      const raw = stripMarkers(text);
      if (raw === '') return { status: 'skipped', retcode: 0, message: '剥完只剩标记，没发' };
      const body = shape(raw, opts).body;
      if (body.trim() === '') return { status: 'skipped', retcode: 0, message: '剥完什么都不剩，没发' };
      try {
        const g = guardOut({ channel: 'qq-group', target: String(groupId), text: body });
        if (!g.ok) { noteRepeatSkip(g.why, body, 'group:' + groupId); return { status: 'skipped', retcode: 0, message: g.why }; }
      } catch {}
      const __r = await call('send_group_msg', { group_id: Number(groupId), message: [{ type: 'text', data: { text: body } }] });
      try { if (__r?.status === 'ok' || __r?.retcode === 0) noteOut({ channel: 'qq-group', target: String(groupId), text: body }); } catch {}
      return __r;
    },
    async sendTo(pkt, text, opts = {}) {
      if (pkt.message_type === 'group') return this.sendGroup(pkt.group_id, text, opts);
      return this.sendPrivate(pkt.user_id, text, opts);
    },
    close() {
      closed = true;
      try {
        ws?.close();
      } catch {}
    },
  };
}
