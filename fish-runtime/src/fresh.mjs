// 新鲜感：太久没做的事，权重变高。
// 2026-11-29 主人提的：「给所有事情加个权重，很久没做的事情权重增高，越久越高，她想做的念头越强烈」。
// 做法：每种事记一个「上次做是什么时候」，按它自己的正常间隔算出一个倍数 1.0~2.5，
// 这个倍数乘进闭环给的倾向权重里；同时在提示词里写一句「好久没…了」，让念头自己也往那边歪。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'fresh.json');

// 每件事自己的正常间隔（小时）。超过它就开始痒，超过两倍痒到顶。
export const GAP_HOURS = {
	think: 3,
	speak: 5,
	browse: 6,
	nothing: 6,
	rest: 9,
	follow: 10,
	social: 14,
	admin: 30,
	learn: 30,
	make: 36,
};

export const FRESH_LABEL = {
	think: '想点事情',
	speak: '找他说句话',
	browse: '刷会儿视频',
	rest: '歇一会儿',
	nothing: '什么都不干，发会儿呆',
	follow: '去看一眼我关注的人',
	social: '回评论、跟人说话',
	admin: '收拾一下、归置归置',
	learn: '学点新东西',
	make: '写点东西',
};

const LIMITS = { maxBoost: 1.5, ageHours: 24 * 30 };

function readAll() {
	try {
		const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
		return j && typeof j === 'object' && j.kinds ? j : { kinds: {} };
	} catch {
		return { kinds: {} };
	}
}

function writeAll(j) {
	try {
		fs.mkdirSync(path.dirname(FILE), { recursive: true });
		const tmp = FILE + '.tmp';
		fs.writeFileSync(tmp, JSON.stringify(j, null, 1), 'utf8');
		fs.renameSync(tmp, FILE);
		return true;
	} catch {
		return false;
	}
}

/** 上次做这件事离现在多少小时；没做过当作「很久很久」。 */
export function hoursSince(kind, now = Date.now()) {
	const j = readAll();
	const at = Number(j.kinds?.[kind]?.lastAt ?? 0);
	if (!at) return LIMITS.ageHours;
	return Math.max(0, (now - at) / 3600_000);
}

/** 新鲜感倍数：1.0（刚做过）~2.5（两倍间隔以上没碰）。 */
export function freshness(kind, now = Date.now()) {
	const gap = GAP_HOURS[kind] ?? 3;
	const h = hoursSince(kind, now);
	const ratio = h / gap; // 1 = 到了正常间隔
	const boost = LIMITS.maxBoost * Math.min(1, Math.max(0, (ratio - 0.5) / 1.5));
	return 1 + Math.round(boost * 100) / 100;
}

/** 做完一件事记一笔。 */
export function noteDone(kind, now = Date.now()) {
	if (!kind) return;
	const j = readAll();
	const cur = j.kinds?.[kind] ?? { times: 0 };
	cur.lastAt = Number(now);
	cur.times = Number(cur.times ?? 0) + 1;
	j.kinds = { ...(j.kinds ?? {}), [kind]: cur };
	writeAll(j);
}

/** 把所有倾向按新鲜感放大（返回新的数组，不改原对象）。 */
export function applyFresh(sug, now = Date.now()) {
	if (!Array.isArray(sug)) return [];
	return sug
		.map((s) => {
			const f = freshness(s.kind, now);
			return { ...s, fresh: f, weight: Math.round(Number(s.weight ?? 0) * f * 100) / 100 };
		})
		.sort((a, b) => b.weight - a.weight);
}

/** 最痒的几件：给提示词用，让她自己也想着。 */
export function freshLines(now = Date.now(), max = 2) {
	const rows = Object.keys(GAP_HOURS)
		.map((kind) => ({ kind, f: freshness(kind, now), h: hoursSince(kind, now) }))
		.filter((r) => r.f >= 1.5)
		.sort((a, b) => b.f - a.f)
		.slice(0, max);
	if (!rows.length) return '';
	const parts = rows.map((r) => {
		const label = FRESH_LABEL[r.kind] ?? r.kind;
		const h = r.h;
		const ago = h >= 48 ? `${Math.floor(h / 24)} 天` : h >= 1 ? `${Math.round(h)} 个小时` : '刚一会儿';
		return `${label}（${ago}没碰了）`;
	});
	return `[有点想做的事] ${parts.join('；')}——不是非做不可，是心里有点痒。`;
}

/** 某件事的「痒」倍数（给换口味挑事用）。 */
export function freshnessOf(kind, now = Date.now()) {
	return freshness(kind, now);
}

/** 最痒的那件（给「差一点」的念头用）。 */
export function mostFresh(now = Date.now()) {
	let best = null;
	for (const kind of Object.keys(GAP_HOURS)) {
		const f = freshness(kind, now);
		if (!best || f > best.f) best = { kind, f };
	}
	return best;
}

export function freshReport(now = Date.now()) {
	const rows = Object.keys(GAP_HOURS).map((kind) => ({
		kind,
		label: FRESH_LABEL[kind] ?? kind,
		hours: Math.round(hoursSince(kind, now) * 10) / 10,
		fresh: freshness(kind, now),
	}));
	rows.sort((a, b) => b.fresh - a.fresh);
	return rows;
}
