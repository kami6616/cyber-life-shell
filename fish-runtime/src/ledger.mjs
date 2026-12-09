// 我做过的事（指向型去重）—— 2026-11-29 主人：「我让她评论她不知道自己已经回过了，还重复回复」
// 目的：①出去做过什么，写在这里；②同一个目标在窗口期内做过就不再重复做；③提示词里看得见「我今天已经做过的」。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'ledger.jsonl');
const LIMITS = { keep: 500, dupHours: 20, showMax: 8 };

function ensure() {
	try {
		fs.mkdirSync(path.dirname(FILE), { recursive: true });
	} catch {}
}

export function recordAction({ kind, target = '', title = '', text = '', ok = true, now = Date.now() }) {
	const row = { t: now, kind: String(kind || ''), target: String(target || ''), title: String(title || '').slice(0, 80), text: String(text || '').slice(0, 160), ok: Boolean(ok) };
	// 2026-12-09：指向型的 key 残缺（oid 没取到 → "0:"）就不往账本里写。
	// 写进去就是一个定时炸弹：以后每个合法的 作品:评论 都会含 "0:"，被判成「已经回过」。
	if (!validKey(row.target)) return row;
	ensure();
	try {
		fs.appendFileSync(FILE, JSON.stringify(row) + '\n', 'utf8');
	} catch {}
	return row;
}

export function readActions({ hours = 24, limit = LIMITS.keep, now = Date.now() } = {}) {
	let lines = [];
	try {
		lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
	const since = now - hours * 3600_000;
	const rows = [];
	for (const l of lines.slice(-limit)) {
		try {
			const r = JSON.parse(l);
			if (r && r.t >= since) rows.push(r);
		} catch {}
	}
	return rows;
}

/** 记一次工具调用：这是「她真的动手了」的证据，承诺兑现靠它核对（2026-11-29）。 */
export function noteToolCall({ name, args = '', ok = true, now = Date.now() }) {
	return recordAction({ kind: 'tool', target: String(name || ''), title: String(args || '').slice(0, 60), ok, now });
}

/** since 之后有没有真调过某个工具；match 是正则源（如 'watch_video|storyboard'），空则任意。 */
export function toolCallsSince(since, { match = '', limit = 300, now = Date.now() } = {}) {
	const hours = Math.max(1, (now - Number(since || 0)) / 3600_000 + 1);
	const rows = readActions({ hours, limit }).filter((r) => r.kind === 'tool' && r.t >= since);
	if (!match) return rows;
	try {
		const re = new RegExp(match);
		return rows.filter((r) => re.test(r.target));
	} catch {
		return rows;
	}
}

/**
 * 这条 target 值不值得拿去比。（2026-12-09）
 * 病根：oid 没取到时记成了 "0:"，空段又短，任何带 "0:" 的合法评论 key 都能被 includes 咬上。
 * 规矩：带冒号的是指向型 key（作品:评论），每一段都得有东西，第一段还不能是 0（0 = 没取到）。
 * 不带冒号的是工具名之类，照旧允许宽松匹配。
 */
function validKey(t) {
	const s = String(t || '');
	if (!s.includes(':')) return true;
	const parts = s.split(':');
	if (parts.length < 2) return false;
	if (parts.some((p) => p.trim() === '')) return false;
	if (parts[0] === '0') return false;
	return true;
}

/** 同一个 kind + target 在窗口期内做过没有。target 可以是视频 id、评论 id、会话名。 */
export function alreadyDone({ kind, target, withinHours = LIMITS.dupHours, now = Date.now() }) {
	if (!target) return null;
	const k = String(kind || '');
	const t = String(target || '');
	// 2026-12-09 修：以前这里用 includes 混着比，账本里有一条 target 是 "0:" 的脏记录
	// （当时 oid 没取到），结果 "117745773583070:326465928320" 里正好含 "0:"，
	// 于是任何一条 bili 评论都被判成「这个楼我 17:37 已经回过了」。
	// 现在：带冒号的指向型 key（作品:评论）必须完全相等；只有不带冒号的（工具名之类）才允许宽松匹配。
	const loose = !t.includes(':');
	if (!validKey(t)) return null;
	const hit = readActions({ hours: withinHours, now })
		.filter((r) => {
			if (!r.ok || r.kind !== k || !r.target || !validKey(r.target)) return false;
			if (r.target === t) return true;
			if (!loose) return false;
			if (String(r.target).includes(':')) return false;
			return r.target.includes(t) || t.includes(r.target);
		})
		.sort((a, b) => b.t - a.t);
	return hit[0] || null;
}

/**
 * 2026-12-05 主人：「你把回的每一条评论，做个已回标记，以后回过的消息就不回了，只会新消息」
 * 跟 alreadyDone 的区别：这个不过期，只要账本里回过一次，就永远算回过。
 * 之前漏回两条就是因为 20 小时窗口刚好卡在 20.5 小时，滚出去又当新消息。
 */
export function alreadyDoneEver({ kind, target, limit = 5000 } = {}) {
	if (!target) return null;
	const k = String(kind || '');
	const t = String(target || '');
	if (!validKey(t)) return null;
	let lines = [];
	try {
		lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
	} catch {
		return null;
	}
	let hit = null;
	for (const l of lines.slice(-limit)) {
		try {
			const r = JSON.parse(l);
			if (r && r.ok && r.kind === k && String(r.target || '') === t) {
				if (!hit || r.t > hit.t) hit = r;
			}
		} catch {}
	}
	return hit;
}

function hhmm(t) {
	const d = new Date(t);
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function nameOf(kind) {
	return (
		{
			douyin_comment: '在抖音评论了',
			douyin_reply: '回了抖音评论',
			bili_reply: '回了B站评论',
			bili_dynamic: '发了B站动态',
			douyin_post: '发了抖音图文',
			proactive: '主动跟他说了',
			dm: '回了私信',
			storyboard: '出了分镜',
			draw: '画了图',
		}[kind] || kind
	);
}

/** 提示词段：[我今天已经做过的]（过滤掉后台原始 JSON 工具调用碎片，只留人话动作） */
export function ledgerLines(now = Date.now()) {
	const rows = readActions({ hours: 20, now })
		.filter((r) => r.ok && r.kind !== 'tool' && !/^\s*\{/.test(String(r.title || '')))
		.slice(-LIMITS.showMax)
		.reverse();
	if (!rows.length) return '';
	const body = rows.map((r) => `- ${hhmm(r.t)} ${nameOf(r.kind)}${r.title ? `「${r.title.slice(0, 28)}」` : ''}${r.text ? `：${r.text.slice(0, 36)}` : ''}`);
	return ['[我今天已经做过的]', ...body, '（已经做过的事心里有数，别重复做同一遍。）'].join('\n');
}

export function ledgerStats(now = Date.now()) {
	const rows = readActions({ hours: 24, now });
	const by = {};
	for (const r of rows) by[r.kind] = (by[r.kind] || 0) + 1;
	return { total: rows.length, by };
}
