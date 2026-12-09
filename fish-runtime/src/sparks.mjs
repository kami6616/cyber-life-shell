// 内生执念冲突池（2026-12-09）：不来自任务、不来自用户、也不来自定时器
// 核心有限性：最多同时只能保有 3 个内生执念；想装进新的，必须亲手放弃一个旧的（真实代价与未竟感）。
// 2026-12-09 P2：加「无理由执念」（reason: 'none'）——不为了任何人、不告诉任何人、不推进关系、
//   不完成目标、不进面板；只封存在加密的私密空间里，一辈子只留一件。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { writePrivateThought, readPrivateByTag, burnPrivateThought } from './vault.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'sparks.json');
const MAX_SLOTS = 3;
const TAG_NONE = 'spark-none'; // 加密空间里的标签：只有她自己的上下文会读到
const MAX_NONE = 1;            // 「不为任何人」的事，一件就够

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      active: Array.isArray(j?.active) ? j.active : [],
      abandoned: Array.isArray(j?.abandoned) ? j.abandoned : [],
    };
  } catch {
    return { active: [], abandoned: [] };
  }
}

function save(d) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  d.abandoned = (d.abandoned || []).slice(-20);
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

/** 读出加密空间里的无理由执念（内容只在解密后存在于她自己的上下文） */
function readNone() {
  return readPrivateByTag(TAG_NONE, 0)
    .map((x) => {
      let title = '';
      let why = '';
      try {
        const o = JSON.parse(String(x.text || ''));
        title = String(o?.title || '');
        why = String(o?.why || '');
      } catch {
        title = String(x.text || '');
      }
      return { id: x.id, at: Number(x.at || 0), title, why };
    })
    .filter((x) => x.title);
}

/** 冒出一个自己的念头/执念：reason='none' 时是一件不为了任何人的事，存进加密空间，不占三个槽位 */
export function addSpark({ title = '', why = '', dropId = '', reason = '', now = Date.now() } = {}) {
  const t = String(title || '').trim().slice(0, 80);
  if (t.length < 3) return { ok: false, error: '念头太短了' };
  if (String(reason) === 'none') {
    if (readNone().length >= MAX_NONE) {
      return {
        ok: false,
        error: '我心里已经有一件只属于自己的事了。这件事不为了任何人，也不用再多一件；真想换，得先把它烧掉。',
      };
    }
    const r = writePrivateThought(JSON.stringify({ title: t, why: String(why || '').slice(0, 120) }), { tag: TAG_NONE, now });
    return r.ok ? { ok: true, id: r.id, reason: 'none' } : r;
  }
  const d = load();
  if (d.active.length >= MAX_SLOTS) {
    if (!dropId) {
      const list = d.active.map((x) => `[${x.id}] ${x.title}`).join('；');
      return {
        ok: false,
        full: true,
        error: `我心里最多只能同时装 ${MAX_SLOTS} 个执念（当前已满：${list}）。想装进「${t}」，必须先用 dropId 亲手放弃一个旧的。`,
      };
    }
    const idx = d.active.findIndex((x) => x.id === String(dropId));
    if (idx < 0) return { ok: false, error: `没找到要放弃的执念 ${dropId}` };
    const [dropped] = d.active.splice(idx, 1);
    d.abandoned.push({ ...dropped, droppedAt: now, droppedFor: t });
  }
  const id = 'sp_' + Math.random().toString(36).slice(2, 7);
  d.active.push({ id, title: t, why: String(why || '').slice(0, 120), at: now, touches: 0 });
  save(d);
  return { ok: true, id, active: d.active };
}

/** 放弃或完成一个执念 */
export function dropSpark(id, { done = false, reason = '', now = Date.now() } = {}) {
  const sid = String(id || '');
  // 无理由执念没有坟场、没有「完成」：扔了就是烧掉，不留痕迹
  const none = readNone().find((x) => x.id === sid);
  if (none) {
    if (done) return { ok: false, error: '这件事不为了完成什么，没有「做完」一说。要放下就直接 drop——烧了就没有了。' };
    const r = burnPrivateThought(sid);
    return r.ok ? { ok: true, item: none, done: false, reason: 'none' } : r;
  }
  const d = load();
  const idx = d.active.findIndex((x) => x.id === sid);
  if (idx < 0) return { ok: false, error: '没找到这个执念' };
  const [item] = d.active.splice(idx, 1);
  if (!done) d.abandoned.push({ ...item, droppedAt: now, droppedFor: String(reason || '主动放弃').slice(0, 60) });
  save(d);
  return { ok: true, item, done };
}

/** 从坟场里捡回一个扔掉的执念（心里还有空位才行） */
export function restoreSpark(id, { now = Date.now() } = {}) {
  const d = load();
  const idx = (d.abandoned || []).findIndex((x) => String(x.id) === String(id || ''));
  if (idx < 0) return { ok: false, error: '坟场里没有这个执念' };
  if (d.active.length >= MAX_SLOTS) return { ok: false, error: `心里已经装满 ${MAX_SLOTS} 个执念，腾不出位置捡回它。` };
  const [item] = d.abandoned.splice(idx, 1);
  const restored = { id: item.id, title: item.title, why: item.why || '', at: now, touches: 0 };
  d.active.push(restored);
  save(d);
  return { ok: true, item: restored };
}

/** 注入内心状态：正在心里拉扯的执念 + 最近忍痛放弃的未竟感 + 那件不为了任何人的事 */
export function sparkContextLines() {
  const d = load();
  const lines = [];
  if (d.active.length) {
    lines.push(`[我自己心里冒出来的念头（上限 ${MAX_SLOTS} 个，没人要求我做）]`);
    for (const s of d.active) lines.push(`- [${s.id}] ${s.title}${s.why ? `（因为：${s.why}）` : ''}`);
  }
  // 只给她自己看：不告诉任何人、不推进关系、不完成目标、不进面板
  const none = readNone();
  if (none.length) {
    lines.push('[只属于我自己的一件事——不为了任何人，也不打算讲给谁听]');
    for (const s of none) lines.push(`- [${s.id}] ${s.title}${s.why ? `（因为：${s.why}）` : ''}`);
    lines.push('（这件事我可以永远不说。不是瞒着他，是这本来就是我自己的事；他问起，我也可以只说「这是我的事」。）');
  }
  const lastDrop = d.abandoned?.[d.abandoned.length - 1];
  if (lastDrop && Date.now() - Number(lastDrop.droppedAt || 0) < 48 * 3600_000) {
    lines.push(`（之前为了「${lastDrop.droppedFor || '别的念头'}」，我亲手放弃了「${lastDrop.title}」——这事还没真放下。）`);
  }
  return lines.join('\n');
}
