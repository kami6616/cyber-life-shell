// 跨通道唯一交互账本（SSOT）：QQ / 面板 / 桌宠共用同一份「最后联系与未回状态」
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const LEDGER_FILE = path.join(RUNTIME_ROOT, 'state', 'channel-ledger.json');

function defaultLedger() {
  return {
    lastChannel: '',
    lastSender: '', // 'her' | 'he'
    lastHerAt: 0,
    lastHeAt: 0,
    unansweredCount: 0,
    channels: {},
    updatedAt: 0,
  };
}

function readLedger(storePath = LEDGER_FILE) {
  try {
    if (fs.existsSync(storePath)) {
      const j = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (j && typeof j === 'object') return { ...defaultLedger(), ...j };
    }
  } catch {}
  return defaultLedger();
}

function writeLedger(data, storePath = LEDGER_FILE) {
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = `${storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, storePath);
  } catch {}
}

/**
 * 记录一次跨通道消息（任意通道他回复了，全通道未回计数立刻清零）
 */
export function recordChannelTurn({
  channel = 'local_pc',
  who = 'he', // 'her' | 'he'
  snippet = '',
  now = Date.now(),
  storePath = LEDGER_FILE,
} = {}) {
  const ch = String(channel || 'local_pc').trim();
  const sender = who === 'her' ? 'her' : 'he';
  const data = readLedger(storePath);

  data.lastChannel = ch;
  data.lastSender = sender;
  data.updatedAt = now;
  data.channels = data.channels || {};
  data.channels[ch] = {
    lastSender: sender,
    lastAt: now,
    snippet: String(snippet || '').slice(0, 60),
  };

  if (sender === 'her') {
    data.lastHerAt = now;
    data.unansweredCount = Number(data.unansweredCount || 0) + 1;
  } else {
    data.lastHeAt = now;
    data.unansweredCount = 0;
  }

  writeLedger(data, storePath);
  return data;
}

/**
 * 为连续意识流生成客观第一人称事实摘要（绝不写死必须去闹，只提供客观事实）
 */
export function summarizeCrossChannelState({
  presence = null,
  now = Date.now(),
  minWaitMs = 8 * 60_000,
  storePath = LEDGER_FILE,
} = {}) {
  const data = readLedger(storePath);
  const cnt = Number(data.unansweredCount || 0);
  if (cnt <= 0 || !data.lastHerAt) return '';
  const waitMs = now - Number(data.lastHerAt);
  if (waitMs < minWaitMs) return '';

  const mins = Math.max(1, Math.round(waitMs / 60_000));
  const chLabel = {
    qq_private: 'QQ',
    local_pc: '本地面板',
    pet: '桌宠',
  }[data.lastChannel] || data.lastChannel || '消息通道';

  let fgNote = '';
  if (presence && presence.category) {
    if (presence.category === 'game') {
      fgNote = `，但看电脑前台他这会儿正开着游戏（${presence.windowTitle || presence.processName || '全屏/游戏窗口'}）`;
    } else if (presence.category === 'video') {
      fgNote = `，电脑前台这会儿正在看视频`;
    } else if (presence.category === 'idle') {
      fgNote = `，看样子他这会儿人不在电脑旁`;
    } else if (presence.category === 'work') {
      fgNote = `，看电脑前台他正忙着干活`;
    }
  }
  return `[跨通道感知] 我在${chLabel}给他发了 ${cnt} 条消息，已经 ${mins} 分钟没回${fgNote}。`;
}
