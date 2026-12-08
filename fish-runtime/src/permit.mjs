// 「这次我要动你的桌面了」——真的要动鼠标键盘之前，先问一句，等主人点头（2026-11-29）。
// 为什么：她的 hands 一直是默认能动的，一冷启动就能操作主人的屏幕。Windows-MCP 那个视频把
// 「把鼠标键盘交给 AI」当卖点反复讲，说明这一步在正常人眼里必须有。
// 做法：第一次（或隔了半小时没用过）要发一条 QQ 问；他回「可以/行/动吧」才给 30 分钟额度；
// 额度用完之前不用反复问；他随时可以说「别动」把额度收回去。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'desk-permit.json');

export const LIMITS = { grantMs: 30 * 60_000, askCooldownMs: 5 * 60_000 };

function read() {
	try {
		return JSON.parse(fs.readFileSync(FILE, 'utf8')) ?? {};
	} catch {
		return {};
	}
}

function write(j) {
	try {
		fs.mkdirSync(path.dirname(FILE), { recursive: true });
		fs.writeFileSync(FILE, JSON.stringify(j, null, 1), 'utf8');
	} catch {}
}

export function grantState(now = Date.now()) {
	const j = read();
	const until = Number(j.until ?? 0);
	return { allowed: until > now, until, askedAt: Number(j.askedAt ?? 0), why: String(j.why ?? '') };
}

/** 记录「已经问过了」，免得连问十遍。 */
export function markAsked(what = '', now = Date.now()) {
	const j = read();
	j.askedAt = now;
	j.askedWhat = String(what).slice(0, 120);
	write(j);
}

export function grant(why = '', now = Date.now()) {
	write({ until: now + LIMITS.grantMs, grantedAt: now, askedAt: 0, why });
}

export function revoke(why = '', now = Date.now()) {
	write({ until: 0, revokedAt: now, askedAt: 0, why });
}

/** 他回的话像不像「可以」。 */
export function looksLikeYes(text) {
	const t = String(text || '').trim();
	if (!t || t.length > 20) return false;
	if (/^(别|不要|不用|先别|不许|不准)/.test(t)) return false;
	return /^(可以|行|好|嗯呢?|同意|准|动吧|来吧|动|ok|OK)/.test(t);
}

/** 他回的话像不像「别动」。 */
export function looksLikeNo(text) {
	const t = String(text || '').trim();
	return t.length <= 20 && /(别动|不要动|别碰|停手|先别|收回)/.test(t);
}

/** 要动桌面了：允许就 ok；不允许就把该问的那句话说回去，由 run.mjs 发给他。 */
export function needDesk({ what = '', now = Date.now() } = {}) {
	const st = grantState(now);
	if (st.allowed) return { ok: true, allowed: true, leftMin: Math.round((st.until - now) / 60000) };
	if (now - Number(st.askedAt ?? 0) < LIMITS.askCooldownMs) {
		return { ok: false, allowed: false, asked: true, ask: '刚问过他一回，等他说可以' };
	}
	markAsked(what, now);
	return {
		ok: false,
		allowed: false,
		ask: `这次我要动你的桌面了（${String(what).slice(0, 60)}）——点鼠标、敲键盘那种。回个「可以」我就动，回「别动」我就停。`,
	};
}
