// message/message-formatter.mjs - 消息格式化和清理
// 清理消息文本、格式化输出等

/**
 * 清理输入文本
 * 去除特殊字符、CQ码、多余空白
 */
export function cleanInputText(raw = '') {
  let text = String(raw);

  // 去除 CQ 码
  text = text.replace(/\[CQ:[^\]]+\]/g, '');

  // 去除 @mention 的特殊格式
  text = text.replace(/\[at:(\d+)\]/g, '');

  // 去除表情标记
  text = text.replace(/\[表情\d+\]/g, '');

  // 统一空白
  text = text.replace(/\s+/g, ' ');

  // 去除首尾空白
  text = text.trim();

  return text;
}

/**
 * 格式化输出文本
 * 确保符合 QQ 消息规范
 */
export function formatOutputText(text = '') {
  let output = String(text);

  // 去除过长的空行
  output = output.replace(/\n{3,}/g, '\n\n');

  // 去除首尾空白
  output = output.trim();

  // 限制长度（QQ消息限制）
  const maxLength = 4500;
  if (output.length > maxLength) {
    output = output.slice(0, maxLength) + '…（消息太长，已截断）';
  }

  return output;
}

/**
 * 添加 @mention
 */
export function addMention(text, uin) {
  return `[CQ:at,qq=${uin}] ${text}`;
}

/**
 * 拆分长消息
 * 超过限制时拆成多条
 */
export function splitLongMessage(text = '', maxLength = 4000) {
  const t = text.trim();

  if (t.length <= maxLength) {
    return [t];
  }

  const parts = [];
  let remaining = t;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      parts.push(remaining);
      break;
    }

    // 尝试在句号、换行等位置分割
    let splitPos = maxLength;

    // 查找最近的断句点
    const breakPoints = [
      remaining.lastIndexOf('。', maxLength),
      remaining.lastIndexOf('！', maxLength),
      remaining.lastIndexOf('？', maxLength),
      remaining.lastIndexOf('\n', maxLength),
      remaining.lastIndexOf('，', maxLength)
    ];

    const bestBreak = Math.max(...breakPoints.filter(p => p > maxLength * 0.7));

    if (bestBreak > 0) {
      splitPos = bestBreak + 1;
    }

    parts.push(remaining.slice(0, splitPos).trim());
    remaining = remaining.slice(splitPos).trim();
  }

  return parts;
}

/**
 * 移除自我指称
 * 去除"我"、"我的"等，避免重复
 */
export function removeSelfReference(text = '') {
  // 这个函数需要根据实际情况定制
  // 暂时保持原样
  return text;
}

/**
 * 格式化时间戳为可读文本
 */
export function formatTimestamp(ts, format = 'short') {
  const date = new Date(ts + 8 * 3600_000);

  if (format === 'short') {
    return date.toLocaleString('zh-CN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  if (format === 'date') {
    return date.toISOString().slice(0, 10);
  }

  return date.toLocaleString('zh-CN', { hour12: false });
}

/**
 * 高亮关键信息
 * 用于日志输出
 */
export function highlightKeywords(text = '', keywords = []) {
  let result = text;

  keywords.forEach(kw => {
    const re = new RegExp(kw, 'gi');
    result = result.replace(re, `【${kw}】`);
  });

  return result;
}
