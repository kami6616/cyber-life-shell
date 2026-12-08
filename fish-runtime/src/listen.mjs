const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 一直听：把一条视频的声音从头听到尾（分块转写），而不是只听开头一小段。
//
// 和「看一眼」的区别：
//   看一眼 = 抽几帧，知道画面在拍什么；
//   一直听 = 整条音轨转成文字，知道它到底说了什么、有没有值得记的东西。
// 所以这一步比抽帧贵得多，必须限次数（默认一天最多 6 条、单条最多 15 分钟）。
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';
import * as hears from './hear.mjs';

const PKG = (__CYBER_RT + '/src/vendor');
const NOTES = path.join(HOME, 'fish-runtime', 'notes');

export const LISTEN = {
	maxSeconds: 3600, // 单条最多听 60 分钟（长视频分段转写）
	perDay: 200, // 一天最多听几条
	minGapMs: 10 * 60_000, // 两条之间至少隔 10 分钟
};

function dayStr(now = Date.now()) {
	return new Date(now).toLocaleDateString('sv-SE');
}

function heardFile() {
	return path.join(NOTES, `heard-${dayStr()}.jsonl`);
}

/** 今天已经听了几条、上一条是几点。 */
export function heardToday(now = Date.now()) {
	try {
		const file = heardFile();
		if (!fs.existsSync(file)) return { count: 0, lastAt: 0 };
		const rows = fs
			.readFileSync(file, 'utf-8')
			.split('\n')
			.filter((x) => x.trim() !== '')
			.map((x) => {
				try { return JSON.parse(x); } catch { return null; }
			})
			.filter(Boolean);
		const ok = rows.filter((r) => r.ok !== false);
		return { count: ok.length, lastAt: Math.max(0, ...ok.map((r) => Number(r.at ?? 0))) };
	} catch {
		return { count: 0, lastAt: 0 };
	}
}

export function canListen(now = Date.now(), { perDay = LISTEN.perDay, minGapMs = LISTEN.minGapMs } = {}) {
	const s = heardToday(now);
	if (s.count >= perDay) return { ok: false, why: `今天已经听完整条 ${s.count} 条了` };
	if (s.lastAt && now - s.lastAt < minGapMs) return { ok: false, why: '刚听完一条，缓一缓' };
	return { ok: true, count: s.count };
}

function appendHeard(row) {
	try {
		fs.mkdirSync(NOTES, { recursive: true });
		fs.appendFileSync(heardFile(), JSON.stringify(row) + '\n', 'utf-8');
	} catch { /* 记不上不影响听 */ }
}

async function biliClient(log = () => {}) {
	const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
	const BiliClient = mod.BiliClient ?? mod.default;
	return new BiliClient({ log });
}

/**
 * 这条视频的「声音」到底在哪个地址上。
 * 坑：playUrl()（video-frames.js）给的是**视频**流（30080 那种），ffmpeg 抽不出音轨，
 * 报「Output file does not contain any stream」。真正的音频在 playurl 的 dash.audio[] 里。
 */
async function audioUrlOf(client, bvid, cid) {
	const bang = await client
		.call('api', '/x/player/playurl', { params: { bvid, cid, fnval: 16, fourk: 1, fnver: 0, qn: 80 } })
		.catch(() => null);
	const dash = bang?.data?.dash;
	const flac = dash?.flac?.audio?.baseUrl;
	const list = Array.isArray(dash?.audio) ? dash.audio.slice() : [];
	list.sort((a, b) => Number(b?.bandwidth ?? 0) - Number(a?.bandwidth ?? 0));
	return String(flac || list[0]?.baseUrl || '');
}

// 插件那条转写链路要一个「像 VoiceService」的东西：只用到 transcribe / quotaLeft。
function voiceShim() {
	return {
		// 插件那条链路要的是「字节进去、字符串出来」；runtime 的 transcribe 返回 {ok,text}
		transcribe: async (bytes) => {
			const r = await hears.transcribe(bytes, { ext: 'wav' });
			return r?.ok ? String(r.text ?? '') : '';
		},
		readyFor: () => true,
		quotaLeft: () => 999,
	};
}

/**
 * 听完整条 B站 视频的声音。
 * @returns {{ok:boolean,bvid?:string,title?:string,seconds?:number,text?:string,error?:string}}
 */
export async function hearWholeBili(bvid, { maxSeconds = LISTEN.maxSeconds, log = () => {} } = {}) {
	const id = String(bvid ?? '').trim();
	if (!/^BV[0-9A-Za-z]{8,}$/.test(id)) return { ok: false, error: '不是 BV 号' };
	try {
		const client = await biliClient(log);
		const info = await client.view(id).catch(() => null);
		if (!info) return { ok: false, error: '拿不到这个视频的信息' };
		const pages = await client.call('api', '/x/player/pagelist', { params: { bvid: id } }).catch(() => null);
		const cid = Number(pages?.data?.[0]?.cid ?? 0);
		if (!cid) return { ok: false, error: '拿不到 cid' };
		const va = await import(new URL('./vendor/video-audio.js', import.meta.url).href);
		const audioUrl = await audioUrlOf(client, id, cid);
		if (audioUrl === '') return { ok: false, error: '拿不到这条视频的声音地址' };
		const { text } = await va.transcribeVideoAudio(audioUrl, {
			durationSec: Number(info.duration ?? 0),
			referer: 'https://www.bilibili.com/',
			userAgent: 'Mozilla/5.0',
			voice: voiceShim(),
			maxSeconds: Math.max(30, Math.min(LISTEN.maxSeconds, Number(maxSeconds) || LISTEN.maxSeconds)),
			log,
		});
		const row = {
			at: Date.now(),
			ok: String(text ?? '').trim() !== '',
			bvid: id,
			title: String(info.title ?? ''),
			owner: String(info.owner ?? ''),
			duration: Number(info.duration ?? 0),
			chars: String(text ?? '').length,
			text: String(text ?? '').slice(0, 12000),
		};
		appendHeard(row);
		if (!row.ok) return { ok: false, error: '声音没听出来（可能没人说话，或者转写没成）', title: row.title, bvid: id };
		return row;
	} catch (e) {
		const row = { at: Date.now(), ok: false, bvid: id, error: String(e?.message ?? e).slice(0, 160) };
		appendHeard(row);
		return { ok: false, error: row.error };
	}
}

/** 把听到的东西压成一句人话（她自己会说的一句话，不是摘要报告）。 */
export async function summarizeHeard(text, title, { callLlm, now = Date.now() } = {}) {
	const body = String(text ?? '').replace(/\s+/g, ' ').slice(0, 8000);
	if (body === '') return '';
	if (typeof callLlm !== 'function') return '';
	try {
		const r = await callLlm(
			[
				{ role: 'system', content: '你在帮她整理「刚听完一条视频」的印象。只输出一两句她自己的话，20~45 字，第一人称，不要标题、不要分点、不要评价它好不好。' },
				{ role: 'user', content: `视频标题：${title}\n听到的内容（带时间戳）：\n${body}` },
			],
			{ maxTokens: 400, temperature: 0.9, timeoutMs: 90000 },
		);
		if (!r?.ok) return '';
		return String(r.text ?? '').trim().split('\n').filter((x) => x.trim() !== '').slice(0, 2).join(' / ').slice(0, 160);
	} catch {
		return '';
	}
}

/** 最近听过什么（给她自己回忆 / 给 --status 用）。 */
export function recentHeard({ limit = 5 } = {}) {
	try {
		const file = heardFile();
		if (!fs.existsSync(file)) return [];
		return fs
			.readFileSync(file, 'utf-8')
			.split('\n')
			.filter((x) => x.trim() !== '')
			.map((x) => {
				try { return JSON.parse(x); } catch { return null; }
			})
			.filter(Boolean)
			.slice(-limit)
			.reverse();
	} catch {
		return [];
	}
}
