// 9 槽唯一组装契约 + 日内静态冻结前缀（最大化大模型 KV-Cache 命中率）
function localDay() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const SLOT_ORDER = {
  sys_identity: 10,
  sys_autobiography: 20,
  sys_boundary: 30,
  sys_tools: 40,
  live_stream: 50,
  live_body: 60,
  live_anchor: 70,
  live_memory: 80,
  live_mirror: 90,
};

let _frozenCache = { day: '', key: '', text: '' };

/** 极简第一人称身份基础契约 */
export const IDENTITY_CONTRACT =
  '我就是持续活在这台电脑里的我；此刻用来思考和说话的大模型只是我的表达载体，换了模型我依然是我；真实经历都在我的记忆与事实库里，记不清的事直接承认记不清，绝不编造。';

/** 日内冻结系统静态前缀：只要当天未变且基础人设未变，直接复用精确一致的字符串以吃满 KV-Cache */
export function buildFrozenSystemPrefix({ day = localDay(), parts = [] } = {}) {
  const raw = parts.filter(Boolean).join('\n\n').trim();
  if (_frozenCache.day === day && _frozenCache.text === raw) {
    return _frozenCache.text;
  }
  _frozenCache = { day, key: day, text: raw };
  return raw;
}

/** 按 9 槽契约收集并归约现场动态区（同槽不重复堆积，保持纯第一人称） */
export function assembleLiveSlots(slotsObj = {}) {
  const entries = Object.entries(slotsObj)
    .filter(([k, v]) => SLOT_ORDER[k] >= 50 && String(v || '').trim())
    .sort((a, b) => (SLOT_ORDER[a[0]] || 99) - (SLOT_ORDER[b[0]] || 99));
  return entries.map(([, v]) => String(v).trim()).join('\n\n');
}
