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
	ensure();
	const row = { t: now, kind: String(kind || ''), target: String(target || ''), title: String(title || '').slice(0, 80), text: String(text || '').slice(0, 160), ok: Boolean(ok) };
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

/** 同一个 kind + target 在窗口期内做过没有。target 可以是视频 id、评论 id、会话名。 */
export function alreadyDone({ kind, target, withinHours = LIMITS.dupHours, now = Date.now() }) {
	if (!target) return null;
	const k = String(kind || '');
	const t = String(target || '');
	const hit = readActions({ hours: withinHours, now })
		.filter((r) => r.ok && r.kind === k && r.target && (r.target === t || r.target.includes(t) || t.includes(r.target)))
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
