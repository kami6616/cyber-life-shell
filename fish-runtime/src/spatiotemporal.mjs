// 唯一权威主体时空事实源与来源域强绑定（纯确定性本地逻辑，零模型调用，纯第一人称）
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const BORN_FILE = path.join(RUNTIME_ROOT, 'state', 'born.json');
const STATE_FILE = path.join(RUNTIME_ROOT, 'state', 'state.json');

export function resolveSpatialOrigin(channelId = '') {
  const ch = String(channelId || '').trim().toLowerCase();
  if (!ch || ch.startsWith('local:') || ch.startsWith('panel') || ch === 'desktop') return 'local_pc';
  if (ch.startsWith('private:')) return 'qq_private';
  if (ch.startsWith('group:')) return 'qq_group';
  if (ch.startsWith('bili')) return 'bili';
  if (ch.startsWith('douyin')) return 'douyin';
  if (ch.startsWith('tieba')) return 'tieba';
  if (ch.startsWith('self:')) return 'self_inner';
  return 'UNKNOWN';
}

export function getBornAt() {
  try {
    if (fs.existsSync(BORN_FILE)) {
      const j = JSON.parse(fs.readFileSync(BORN_FILE, 'utf8'));
      if (Number(j?.bornAt) > 0) return Number(j.bornAt);
    }
  } catch {}
  try {
    if (fs.existsSync(STATE_FILE)) {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (Number(s?.bornAt) > 0) return Number(s.bornAt);
    }
  } catch {}
  return Date.now();
}

function fmtLocal(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 生成 1 行极简第一人称权威时空锚点，杜绝模型瞎猜存活天数或串台来源 */
export function buildSpatiotemporalAnchor({ channelId = '', now = Date.now() } = {}) {
  const bornAt = getBornAt();
  const days = Math.max(1, Math.floor((now - bornAt) / 86_400_000) + 1);
  const domain = resolveSpatialOrigin(channelId);
  const where = {
    local_pc: '本地私聊窗口',
    qq_private: 'QQ私聊窗口',
    qq_group: 'QQ群聊窗口',
    bili: 'B站外接窗口',
    douyin: '抖音外接窗口',
    tieba: '贴吧外接窗口',
    self_inner: '自己的内心独白',
    UNKNOWN: '未知外部通道',
  }[domain] || '本地空间';
  return `[此刻时空] 我已经在这台电脑里活了 ${days} 天，现在是 ${fmtLocal(now)}，正待在${where}里。`;
}
