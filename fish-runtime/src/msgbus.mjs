// 全局统一消息信封与会话分槽路由（2026-12-09）
// 解决：平台消息串台、裸 CQ 码污染上下文、好友私聊与主人混槽、后台动作污染对话历史。
import { loadConfig, masterUin } from './config.mjs';

/** 把残留的裸 CQ 码清洗为可读媒体占位，避免截断或乱码参数进上下文 */
export function cleanCqText(text = '') {
  return String(text || '')
    .replace(/\[CQ:image,[^\]]*\]/gi, '[图片]')
    .replace(/\[CQ:face,[^\]]*\]/gi, '[表情]')
    .replace(/\[CQ:mface,[^\]]*\]/gi, '[表情包]')
    .replace(/\[CQ:record,[^\]]*\]/gi, '[语音]')
    .replace(/\[CQ:video,[^\]]*\]/gi, '[视频]')
    .replace(/\[CQ:at,qq=(\d+)[^\]]*\]/gi, '@$1')
    .replace(/\[CQ:reply,[^\]]*\]/gi, '')
    .replace(/\[CQ:[^\]]+\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 严格计算会话槽位：绝不把其他好友、群聊或后台自主动作揉进 master 主线 */
export function sessionKeyOf(channelId = '', { isMaster = false } = {}) {
  const s = String(channelId || '').trim();
  if (!s) return 'master';
  if (/^(standalone:test|test)$/i.test(s)) return 'test';
  if (/^(self:|standalone:self)/i.test(s)) return 'self';
  if (/^(group:|douyin:|bili:|tieba:)/i.test(s)) return s;
  if (/^(panel|localchat|master)$/i.test(s)) return 'master';
  const m = s.match(/^private:(\d+)$/i);
  if (m) {
    if (isMaster) return 'master';
    const mu = masterUin(loadConfig());
    if (mu && m[1] === String(mu)) return 'master';
    return `private:${m[1]}`;
  }
  return s;
}

/** 构造标准消息信封 */
export function makeEnvelope({
  platform = 'qq',
  chatType = 'private',
  peerId = '',
  msgId = '',
  senderId = '',
  senderName = '',
  isMaster = false,
  text = '',
  at = Date.now(),
} = {}) {
  const channelId = chatType === 'group' ? `group:${peerId}` : `${platform === 'qq' ? 'private' : platform}:${peerId}`;
  const sessionKey = sessionKeyOf(channelId, { isMaster });
  return {
    id: `${platform}:${msgId || `${at}-${Math.random().toString(36).slice(2, 6)}`}`,
    platform,
    chatType,
    peerId: String(peerId || ''),
    channelId,
    sessionKey,
    sender: { id: String(senderId || peerId || ''), name: String(senderName || ''), isMaster: Boolean(isMaster) },
    text: cleanCqText(text),
    at,
  };
}
