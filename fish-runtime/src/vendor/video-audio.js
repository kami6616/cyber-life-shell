// 听视频：从播放地址里抽音轨 → 分段（每段 ≤50 秒）→ 交给转写接口 → 拼成带时间点的文字。
// 视频理解 = 字幕（有就用）+ 这段声音 + 九宫格画面，三样拼起来才不容易瞎猜。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveFfmpeg, playUrl, DOUYIN_UA } from './video-frames.js';

/** 一条视频最多听多久（秒）。默认整条听，但别真把两小时的直播录播送进去。 */
export const MAX_HEAR_SECONDS = 7200;

/** ffmpeg 抽一段音频（mp3 / 16k 单声道），不解视频。 */
export async function extractAudio(url, { dir, from = 0, seconds = 50, referer = '', userAgent = 'Mozilla/5.0', signal } = {}) {
	const ffmpeg = resolveFfmpeg();
	if (ffmpeg === '') throw new Error('找不到 ffmpeg');
	const work = dir ?? join(tmpdir(), 'fish-soul-audio');
	mkdirSync(work, { recursive: true });
	const out = join(work, `a-${Date.now()}-${Math.round(from)}.mp3`);
	const isHttp = /^https?:/i.test(String(url));
	await new Promise((resolve, reject) => {
		const child = spawn(ffmpeg, [
			'-hide_banner', '-loglevel', 'error', '-y',
			'-ss', String(Math.max(0, Math.round(from * 10) / 10)), '-t', String(Math.max(1, seconds)),
			...(isHttp ? ['-user_agent', userAgent, ...(referer ? ['-referer', referer] : [])] : []),
			'-i', url,
			'-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', out
		], { stdio: 'ignore' });
		const kill = () => { try { child.kill('SIGKILL'); } catch { /* 已经死了 */ } };
		const timer = signal ? setTimeout(kill, 60_000) : null;
		child.on('error', (error) => { if (timer) clearTimeout(timer); reject(error); });
		child.on('exit', (code) => { if (timer) clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`抽音轨失败（ffmpeg ${code}）`)); });
	});
	try {
		if (!existsSync(out)) throw new Error('抽音轨没出文件');
		return readFileSync(out);
	} finally {
		try { rmSync(out, { force: true }); } catch { /* 删不掉就留着 */ }
	}
}

/**
 * 把一条视频的声音转成带时间点的文字。
 *
 * @param {string|string[]} urls 播放地址（可能多个备份）
 * @param {object} opts
 * @param {number} opts.durationSec 时长；0 = 未知，按 maxSeconds 走
 * @param {object} opts.voice VoiceService（要有 transcribe / quotaLeft）
 * @returns {Promise<{text: string, chunks: number, seconds: number}>}
 */
export async function transcribeVideoAudio(urls, { durationSec = 0, referer = '', userAgent = 'Mozilla/5.0', voice, maxSeconds = 0, chunkSeconds = 50, signal, log = () => {} } = {}) {
	const list = (Array.isArray(urls) ? urls : [urls]).filter((u) => typeof u === 'string' && u !== '');
	if (list.length === 0) return { text: '', chunks: 0, seconds: 0 };
	if (!voice || typeof voice.transcribe !== 'function') return { text: '', chunks: 0, seconds: 0 };
	// 听多久 = 视频多长（2026-11-17 使用者定）：知道时长就听满，不知道才退回 maxSeconds（默认 10 分钟）。
	const known = Number(durationSec) > 0 ? Number(durationSec) : 0;
	const cap = Math.min(Number(maxSeconds) > 0 ? Number(maxSeconds) : (known > 0 ? known : 600), MAX_HEAR_SECONDS);
	const dur = known > 0 ? Math.min(known, cap) : cap;
	const parts = [];
	let chunks = 0;
	for (let from = 0; from < dur; from += chunkSeconds) {
		const left = Math.min(chunkSeconds, dur - from);
		if (left < 4) break;
		if (typeof voice.quotaLeft === 'function' && voice.quotaLeft('stt') <= 0) {
			log('warn', '[fish-soul] 今天听声音的次数用完了，这条视频只剩字幕和画面');
			break;
		}
		let bytes = null;
		for (const url of list) {
			try {
				bytes = await extractAudio(url, { from, seconds: left, referer, userAgent, signal });
				if (bytes && bytes.length > 2000) break;
				bytes = null;
			} catch (error) {
				log('warn', `[fish-soul] 抽音轨没成（${String(error?.message ?? error)}）`);
			}
		}
		if (!bytes) break;
		const text = await voice.transcribe(bytes);
		chunks += 1;
		if (text && text.trim() !== '') {
			const mm = String(Math.floor(from / 60)).padStart(2, '0');
			const ss = String(Math.round(from % 60)).padStart(2, '0');
			parts.push(`[${mm}:${ss}] ${text.trim()}`);
		}
	}
	// 每段一行：pointsFromSpeech 是按行解析 [mm:ss] 的（拼成一行就只有第一句能对上时间点）
	return { text: parts.join('\n').slice(0, 60000), chunks, seconds: dur };
}

/** 现在还能不能听：转写接口在、今天还有额度。 */
export function sttUsable(voice) {
	if (!voice || typeof voice.transcribe !== 'function') return false;
	try {
		if (typeof voice.readyFor === 'function' && voice.readyFor('stt') !== true) return false;
		if (typeof voice.quotaLeft === 'function' && Number(voice.quotaLeft('stt')) <= 0) return false;
	} catch { return false; }
	return true;
}

/** B站：bvid + cid → 播放地址 → 听完整条。失败返回 ''（调用方照旧只看文字）。 */
export async function videoAudio(client, { bvid, cid, durationSec = 0, voice, maxSeconds = 0, signal, log = () => {} } = {}) {
	if (!sttUsable(voice)) return '';
	try {
		// 2026-11-25 修：playUrl() 给的是 DASH 的**视频**流（?-1-30080.m4s），ffmpeg 抽不出音轨，
		// 会报「Output file does not contain any stream」。声音在 playurl 接口的 dash.audio[] 里。
		let url = '';
		try {
			const bang = await client.call('api', '/x/player/playurl', { params: { bvid, cid, fnval: 16, fourk: 1, fnver: 0, qn: 80 } });
			const dash = bang?.data?.dash;
			const list = Array.isArray(dash?.audio) ? dash.audio.slice() : [];
			list.sort((a, b) => Number(b?.bandwidth ?? 0) - Number(a?.bandwidth ?? 0));
			url = String(dash?.flac?.audio?.baseUrl || list[0]?.baseUrl || '');
		} catch { /* 退回老的 playUrl */ }
		if (url === '') {
			const play = await playUrl(client, bvid, cid);
			url = play.url;
		}
		const { text } = await transcribeVideoAudio(url, {
			durationSec, referer: 'https://www.bilibili.com/', voice, maxSeconds, signal, log
		});
		return text;
	} catch (error) {
		log('warn', `[fish-soul] 听 B站 声音没成（${String(error?.message ?? error)}）`);
		return '';
	}
}

/** 抖音：play_addr 直链（可能多条）→ 听完整条。失败返回 ''。 */
export async function douyinAudio(urls, { durationSec = 0, voice, maxSeconds = 0, signal, log = () => {} } = {}) {
	if (!sttUsable(voice)) return '';
	try {
		const { text } = await transcribeVideoAudio(urls, {
			durationSec, referer: 'https://www.douyin.com/', userAgent: DOUYIN_UA, voice, maxSeconds, signal, log
		});
		return text;
	} catch (error) {
		log('warn', `[fish-soul] 听抖音声音没成（${String(error?.message ?? error)}）`);
		return '';
	}
}