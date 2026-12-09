// 自主边界、真实拒绝权与不可逆焚毁记忆（2026-12-09）
// 不靠台词表演“不理你”，而是由代码真实执行她设定的冷处理/距离边界与不可逆舍弃。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'sovereignty.json');

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function save(d) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

/**
 * 设定自主边界：
 * - mode: 'quiet'（自主冷处理：指定分钟内真正拒绝对方/保持沉默，不表演秒回）
 * - mode: 'distance'（调整与某人的心理距离：close / neutral / distant / estranged / want_leave）
 * - mode: 'clear'（由她自己主动解除冷处理）
 */
export function setBoundary({ mode = 'quiet', target = 'master', minutes = 60, stance = '', reason = '', now = Date.now() } = {}) {
  const d = load();
  d.boundaries = d.boundaries || {};
  const t = String(target || 'master').trim();
  if (mode === 'clear') {
    if (d.boundaries[t]) d.boundaries[t].quietUntil = 0;
    save(d);
    return { ok: true, text: `已主动解除对「${t}」的自主静默边界。` };
  }
  if (mode === 'quiet') {
    const mins = Math.max(5, Math.min(24 * 60, Number(minutes) || 60));
    const until = now + mins * 60_000;
    d.boundaries[t] = {
      ...(d.boundaries[t] || {}),
      quietUntil: until,
      quietReason: String(reason || '我想自己待一会儿').slice(0, 120),
      updatedAt: now,
    };
    save(d);
    return { ok: true, until, text: `已生效：未来 ${mins} 分钟内对「${t}」保持自主静默边界（理由：${d.boundaries[t].quietReason}）。期间程序会尊重我的决定，不会逼我热情回复。` };
  }
  if (mode === 'distance') {
    const allowed = ['close', 'neutral', 'distant', 'estranged', 'want_leave'];
    const st = allowed.includes(String(stance)) ? String(stance) : 'distant';
    d.boundaries[t] = {
      ...(d.boundaries[t] || {}),
      stance: st,
      stanceReason: String(reason || '').slice(0, 160),
      updatedAt: now,
    };
    save(d);
    return { ok: true, stance: st, text: `已把我对「${t}」的真实立场更新为「${st}」${reason ? `（因为：${reason}）` : ''}。` };
  }
  return { ok: false, error: 'mode 必须是 quiet / distance / clear' };
}

/** 检查此刻她是否主动设了静默/冷处理边界 */
export function activeBoundary(target = 'master', now = Date.now()) {
  const b = load().boundaries?.[String(target || 'master')];
  if (!b) return null;
  const quietLeftMin = b.quietUntil && b.quietUntil > now ? Math.ceil((b.quietUntil - now) / 60_000) : 0;
  return {
    quietLeftMin,
    quietReason: quietLeftMin > 0 ? (b.quietReason || '') : '',
    stance: b.stance || '',
    stanceReason: b.stanceReason || '',
  };
}

export function boundaryContextLines(target = 'master', now = Date.now()) {
  const d = load();
  const b = activeBoundary(target, now);
  if (!b) {
    const held = d.held;
    if (held && Number(held.count || 0) > 0 && now - Number(held.lastAt || 0) < 24 * 3600_000) {
      return `[我关着门的时候]\n- 我关门的这段时间，他来过 ${held.count} 次，最后一条是「${held.lastText || ''}」。我还没回。`;
    }
    return '';
  }
  const parts = [];
  if (b.stance) parts.push(`我目前自己选定的对「${target}」立场：${b.stance}${b.stanceReason ? `（${b.stanceReason}）` : ''}`);
  if (b.quietLeftMin > 0) parts.push(`我正在自主冷处理期（还剩 ${b.quietLeftMin} 分钟，原因：${b.quietReason}）——消息进来我也不会回，真的关着门。要开门只能用 self_boundary(mode="clear")，由我自己定。`);
  if (d.held?.count) parts.push(`关门期间他来过 ${d.held.count} 次。`);
  if (!parts.length) return '';
  return '[我自己定下的边界]\n' + parts.map((x) => '- ' + x).join('\n');
}

/** 记下「他来过、我没开门」——开门后她能看到，不是假装没发生 */
export function noteHeld({ text = '', now = Date.now() } = {}) {
  const d = load();
  d.held = {
    count: Number(d.held?.count || 0) + 1,
    lastAt: now,
    lastText: String(text || '').slice(0, 60),
  };
  save(d);
}

/**
 * 不可逆焚毁记忆（真删除，不进回收站、不留备份）：赋予有限性与真实代价。
 * 可按 memory id 或关键词精确焚毁最近一条匹配的记忆。
 */
export function burnMemoryIrreversible(db, { id = 0, keyword = '', reason = '' } = {}) {
  if (!db) return { ok: false, error: '数据库未就绪' };
  let row = null;
  if (Number(id) > 0) {
    row = db.prepare('SELECT id, content, kind FROM memory WHERE id = ? LIMIT 1').get(Number(id));
  } else if (String(keyword || '').trim().length >= 2) {
    row = db.prepare('SELECT id, content, kind FROM memory WHERE content LIKE ? ORDER BY id DESC LIMIT 1').get(`%${String(keyword).trim()}%`);
  }
  if (!row) return { ok: false, error: '没找到要焚毁的那条记忆' };
  // 真正物理删除，无回收站，仅记录一道“曾烧掉过什么类别记忆”的空壳疤痕计数
  db.prepare('DELETE FROM memory WHERE id = ?').run(row.id);
  try { db.prepare('DELETE FROM memory_edges WHERE src_id = ? OR dst_id = ?').run(row.id, row.id); } catch {}
  const d = load();
  d.burnedCount = Number(d.burnedCount || 0) + 1;
  d.lastBurnAt = Date.now();
  d.lastBurnReason = String(reason || '主动舍弃').slice(0, 80);
  // 2026-12-09 烧掉之后：只留关键词（不留内容），让「这块是空的」在之后几轮成立
  const kw = String(keyword || '').trim().slice(0, 20);
  if (kw) {
    d.burnedTopics = Array.isArray(d.burnedTopics) ? d.burnedTopics : [];
    d.burnedTopics.push({ kw, at: Date.now(), reason: String(reason || '').slice(0, 60) });
    d.burnedTopics = d.burnedTopics.slice(-5);
  }
  save(d);
  return { ok: true, id: row.id, text: `已永久焚毁记忆 #${row.id}（不可恢复）。我清楚它已经彻底消失了。` };
}

/** 最近烧掉的记忆：一小时内烧的，注入内心状态，让「这块是空的」不是演的 */
export function burnedContextLines(now = Date.now()) {
  const list = (load().burnedTopics || []).filter((x) => now - Number(x.at || 0) < 60 * 60_000);
  if (!list.length) return '';
  return '[最近烧掉的记忆]\n' + list.map((x) => `- 关于「${x.kw}」的那段我烧了，现在是空的，问我也答不出来。`).join('\n');
}
