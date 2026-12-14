// message/message-classifier.mjs - 消息分类和过滤
// 判断消息类型、是否应该响应等

/**
 * 判断消息是否来自主人
 */
export function isFromMaster(uin, masterQqUin) {
  return String(uin) === String(masterQqUin);
}

/**
 * 判断是否应该响应这个人
 * @param {string} uin - 对方QQ号
 * @param {array} allowList - 允许列表
 * @param {string} masterQqUin - 主人QQ号
 */
export function shouldRespondTo(uin, allowList = [], masterQqUin = '') {
  // 主人永远响应
  if (isFromMaster(uin, masterQqUin)) {
    return true;
  }

  // 检查白名单
  if (allowList.length > 0) {
    return allowList.includes(String(uin));
  }

  // 默认：只响应主人
  return false;
}

/**
 * 判断消息类型
 */
export function classifyMessage(msg = {}) {
  const { message_type, sub_type, group_id, user_id } = msg;

  // 私聊
  if (message_type === 'private') {
    return {
      type: 'private',
      subType: sub_type || 'friend',
      from: user_id,
      channel: `qq:${user_id}`
    };
  }

  // 群聊
  if (message_type === 'group') {
    return {
      type: 'group',
      groupId: group_id,
      from: user_id,
      channel: `qq:group:${group_id}`
    };
  }

  return {
    type: 'unknown',
    from: user_id,
    channel: 'unknown'
  };
}

/**
 * 检查是否是重复消息
 * @param {string} messageId
 * @param {Set} seenIds - 已处理的消息ID集合
 */
export function isDuplicateMessage(messageId, seenIds) {
  if (seenIds.has(messageId)) {
    return true;
  }

  seenIds.add(messageId);

  // 清理过期的ID（保留最近1000条）
  if (seenIds.size > 1000) {
    const arr = Array.from(seenIds);
    seenIds.clear();
    arr.slice(-500).forEach(id => seenIds.add(id));
  }

  return false;
}

/**
 * 提取消息的纯文本内容
 * 去除CQ码等特殊标记
 */
export function extractPlainText(rawMessage = '') {
  let text = String(rawMessage);

  // 去除CQ码
  text = text.replace(/\[CQ:[^\]]+\]/g, '');

  // 去除多余空白
  text = text.trim();

  return text;
}

/**
 * 判断是否是命令消息
 * 以 / 或 ! 开头
 */
export function isCommandMessage(text = '') {
  const t = text.trim();
  return t.startsWith('/') || t.startsWith('!');
}

/**
 * 解析命令
 */
export function parseCommand(text = '') {
  const t = text.trim();

  if (!isCommandMessage(t)) {
    return null;
  }

  const parts = t.slice(1).split(/\s+/);
  const command = parts[0];
  const args = parts.slice(1);

  return { command, args };
}

/**
 * 判断消息是否过短（无意义）
 */
export function isTooShort(text = '') {
  const t = extractPlainText(text);
  return t.length < 2;
}

/**
 * 判断是否是系统消息/通知
 */
export function isSystemMessage(msg = {}) {
  const { message_type, sub_type } = msg;

  // OneBot 的系统消息类型
  if (message_type === 'notice' || message_type === 'request') {
    return true;
  }

  // 群系统消息
  if (sub_type === 'group_increase' || sub_type === 'group_decrease') {
    return true;
  }

  return false;
}
