// 抽帧：让 ffmpeg 直接读 B站 的播放地址，只解开头一段，抓 9 张拼成九宫格。
// 不整段下载（一条 20 分钟的视频上百 MB），实测 6.7 秒 / 136KB 出图。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';

/**
 * 九宫格：每 step 秒一格，每格缩放宽 480，拼 3×3。
 *
 * `referer` / `userAgent` 可覆盖：B站 和抖音 的 CDN 都校验 referer，
 * 写死成 bilibili 会让抖音的直链被 403（2026-11-08 实测）。
 */
export function buildFfmpegArgs({ url, out, seconds = 60, step = 6, cols = 3, rows = 3, scale = 480, skip = 3, referer = 'https://www.bilibili.com/', userAgent = 'Mozilla/5.0' }) {
	const isHttp = /^https?:/i.test(String(url));
	return [
		'-hide_banner', '-loglevel', 'error', '-y',
		// 跳过开头几秒（很多视频前 3 秒是台标/黑屏），只解 seconds 秒
		'-ss', String(skip), '-t', String(seconds),
		...(isHttp ? ['-user_agent', userAgent, '-referer', referer] : []),
		'-i', url,
		'-vf', `fps=1/${step},scale=${scale}:-2,tile=${cols}x${rows}`,
		'-frames:v', '1', '-q:v', '4', out
	];
}

/** 找 ffmpeg：环境变量 → PATH → winget 装的那个。找不到返回 ''。 */
export function resolveFfmpeg() {
	const env = String(process.env.FFMPEG_PATH ?? '').trim();
	if (env !== '' && existsSync(env)) return env;
	const win = process.platform === 'win32';
	const name = win ? 'ffmpeg.exe' : 'ffmpeg';
	for (const d of String(process.env.PATH ?? '').split(win ? ';' : ':').filter(Boolean)) {
		const p = join(d, name);
		if (existsSync(p)) return p;
	}
	if (win) {
		const base = join(process.env.LOCALAPPDATA ?? homedir(), 'Microsoft', 'WinGet', 'Packages');
		try {
			for (const dir of readdirSync(base)) {
				if (!/ffmpeg/i.test(dir)) continue;
				const root = join(base, dir);
				for (const sub of readdirSync(root)) {
					const p = join(root, sub, 'bin', name);
					if (existsSync(p)) return p;
				}
			}
		} catch { /* 没有 winget 目录 */ }
		// 装了剪映 / 其它剪辑软件的话，它们自带完整的 ffmpeg —— 比 PATH 里没有强
		// （2026-11-08 实测：这台机器 PATH 和 winget 都没有，只有剪映那份能用）
		for (const p of bundledFfmpegCandidates()) if (existsSync(p)) return p;
	}
	return '';
}

/**
 * 常见软件自带的 ffmpeg（Windows）。只在 PATH / winget 都没有时才用。
 * 剪映的版本号会随更新变，所以按目录扫而不是写死路径。
 */
function bundledFfmpegCandidates() {
	const out = [];
	const roots = [
		join('D:', 'App', 'JianyingPro'),
		join('C:', 'Program Files', 'JianyingPro'),
		join('C:', 'Program Files (x86)', 'JianyingPro'),
		join(process.env.LOCALAPPDATA ?? homedir(), 'JianyingPro'),
		join(process.env.ProgramFiles ?? 'C:\\Program Files', 'CapCut'),
	];
	for (const root of roots) {
		try {
			for (const ver of readdirSync(root)) out.push(join(root, ver, 'ffmpeg.exe'));
		} catch { /* 没装这个软件 */ }
	}
	// 版本越新越可能完整，倒序试
	return out.sort().reverse();
}

/**
 * 取播放地址（2026-11-24 改）：先要 DASH 里最高的一路。
 * 以前只取 fnval=1 的单文件（720p 封顶），抽出来的格子再一缩，字幕和小字就看不清了。
 * 登录状态下 DASH 能给到 1080p；拿不到再退回单文件。
 */
export async function playUrl(client, bvid, cid, qn = 80) {
	let best = null;
	try {
		const dash = await client.call('api', '/x/player/playurl', {
			params: { bvid, cid, qn: 120, fnval: 16, fourk: 1, platform: 'pc', high_quality: 1 },
			referer: 'https://www.bilibili.com/'
		});
		const videos = (dash?.data ?? dash)?.dash?.video ?? [];
		best = videos
			.filter((v) => v && typeof v.baseUrl === 'string' && v.baseUrl !== '')
			.slice()
			.sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0) || (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))[0] ?? null;
	} catch { /* DASH 失败就走单文件 */ }
	if (best?.baseUrl) return { url: String(best.baseUrl).replace(/&amp;/g, '&'), size: 0, height: Number(best.height) || 0 };
	const json = await client.call('api', '/x/player/playurl', {
		params: { bvid, cid, qn, fnval: 1, platform: 'pc', high_quality: 1 },
		referer: 'https://www.bilibili.com/'
	});
	const durl = (json?.data ?? json)?.durl?.[0];
	if (!durl?.url) throw new Error('没有拿到播放地址');
	return { url: String(durl.url).replace(/&amp;/g, '&'), size: Number(durl.size ?? 0), height: 0 };
}

function run(ffmpeg, args, signal) {
	return new Promise((resolve, reject) => {
		const p = spawn(ffmpeg, args, { windowsHide: true, stdio: 'ignore' });
		const onAbort = () => { try { p.kill(); } catch { /* 已经退了 */ } };
		signal?.addEventListener?.('abort', onAbort, { once: true });
		p.on('error', (e) => { signal?.removeEventListener?.('abort', onAbort); reject(e); });
		p.on('close', (code) => {
			signal?.removeEventListener?.('abort', onAbort);
			if (signal?.aborted) return reject(new Error('已取消'));
			code === 0 ? resolve() : reject(new Error(`ffmpeg 退出码 ${code}`));
		});
	});
}

/** 拼一张九宫格写到 out。 */
export async function grabMontage(url, out, { ffmpeg = resolveFfmpeg(), seconds, step, cols, rows, scale, referer, userAgent, signal } = {}) {
	if (ffmpeg === '') throw new Error('找不到 ffmpeg');
	await run(ffmpeg, buildFfmpegArgs({ url, out, seconds, step, cols, rows, scale, referer, userAgent }), signal);
	if (!existsSync(out)) throw new Error('抽帧没出图');
	return out;
}

// 抖音的 CDN 校验 referer，而且 UA 要求是完整浏览器串（实测空 UA 会被 403）
const DOUYIN_REFERER = 'https://www.douyin.com/';
export const DOUYIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

/**
 * 抖音抽帧：play_addr 直链 → ffmpeg 远程抽帧 → base64。
 *
 * play_addr.url_list 里常有多个备份域名，逐个试（有的是 403 有的是超时）。
 * 和 B站 那条一样：任何一步失败都抛错，调用方自己决定要不要退回纯文字。
 *
 * @param {string[]} urls play_addr.url_list
 * @param {{dir?:string, seconds?:number, step?:number, signal?:AbortSignal, id?:string}} o
 * @returns {Promise<{data:string, mediaType:string, name:string, bytes:number}>}
 */
/**
 * 按「说到哪儿」换算取帧时间点：转写每行是 `[mm:ss] 内容`，内容越长的地方给越多位置，
 * 画面就落在话最密的地方，而不是平均分摊（2026-11-17 主人说「四帧全落在空镜头上」）。
 * 拿不到时间行就返回 null，调用方退回均匀取帧。
 */
export function pointsFromSpeech(transcript, durationSec, count = 9) {
	const dur = Number(durationSec) > 0 ? Number(durationSec) : 0;
	if (dur < 5) return null;
	const cells = Math.max(4, Math.min(12, Math.floor(Number(count)) || 9));
	const segs = [];
	for (const line of String(transcript ?? '').split('\n')) {
		const m = /^\[(\d{1,3}):(\d{2})\]\s*(.*)$/.exec(line.trim());
		if (m === null) continue;
		const at = Number(m[1]) * 60 + Number(m[2]);
		const len = m[3].replace(/\s+/g, '').length;
		if (Number.isFinite(at) && at >= 0 && at < dur && len > 0) segs.push({ at, len });
	}
	if (segs.length < 2) return null;
	const total = segs.reduce((s, x) => s + x.len, 0);
	const out = [];
	for (let i = 0; i < segs.length; i++) {
		const seg = segs[i];
		const span = (i + 1 < segs.length ? segs[i + 1].at : dur) - seg.at;
		const share = Math.max(1, Math.round((seg.len / total) * cells));
		for (let k = 0; k < share && out.length < cells; k++) {
			// 在这段话的时间跨度里均匀散开，别全挤在开头
			out.push(seg.at + ((k + 0.5) * Math.max(1, span)) / share);
		}
	}
	while (out.length < cells) out.push(dur * (0.06 + (0.88 * out.length) / Math.max(1, cells - 1)));
	const uniq = [...new Set(out.map((t) => Math.max(0.5, Math.min(dur - 0.5, Math.round(t)))))].sort((a, b) => a - b);
	return uniq.length >= 2 ? uniq.slice(0, cells) : null;
}

export async function douyinFrames(urls, { dir, seconds, step, durationMs = 0, signal, id = 'video', count, speechPoints } = {}) {
	const list = (Array.isArray(urls) ? urls : []).filter((u) => typeof u === 'string' && u !== '');
	if (list.length === 0) throw new Error('没有播放地址');
	const work = dir ?? join(tmpdir(), 'fish-soul-frames');
	mkdirSync(work, { recursive: true });
	const out = join(work, `dy-${id}-${Date.now()}.jpg`);
	// 抖音的视频普遍很短（15~60 秒）。固定按 60 秒取 9 格，短视频会只出 2~3 格、
	// 下面全黑（2026-11-08 实测：30 秒的视频只出 3 格）。按真实时长铺满 9 格。
	const span = durationMs > 0 ? Math.max(3, Math.floor(durationMs / 1000) - 1) : (seconds ?? 60);
	// 格数不是越多越好：模型会把整张图缩到 ~2048 长边，格子越多每格越小、字越糊。
	// 9 格 3x3、每格 640 宽，是实测下「看得清 + 够覆盖」的平衡点。
	const cells = Math.max(4, Math.min(12, Number(count) || 9));
	// 只要 4 格 = 「细看」：2×2，每格更大（960），幻灯片/小字才看得清
	const __detail = cells <= 4;
	const __cols = __detail ? 2 : 3;
	const __rows = __detail ? 2 : (cells === 12 ? 4 : 3);
	const __scale = __detail ? 960 : 640;
	const cols = 3;
	const rows = cells === 6 ? 2 : cells === 12 ? 4 : 3;
	const gap = Math.max(1, Math.round(span / cells));
	const secs = seconds ?? span;
	const hinted = Array.isArray(speechPoints) ? speechPoints.filter((n) => Number.isFinite(n) && n >= 0) : [];
	let lastError = null;
	try {
		for (const url of list) {
			try {
				if (hinted.length >= 2) {
					// 有转写时间点：跟着「说到的位置」取帧
					await seekMontage(url, out, { points: hinted, cols, rows, scale: 640, referer: DOUYIN_REFERER, userAgent: DOUYIN_UA, signal });
				} else if (span > 100) {
					// 长口播/剧情类（3 分钟以上）：先找切镜再按时间分桶，别只解开头、也别连抓同一镜
					const { points } = await smartPoints(url, span, cells, { referer: DOUYIN_REFERER, userAgent: DOUYIN_UA, signal });
					await seekMontage(url, out, { points, cols, rows, scale: 640, referer: DOUYIN_REFERER, userAgent: DOUYIN_UA, signal });
				} else {
					await grabMontage(url, out, { seconds: secs, step: step ?? gap, cols, rows, scale: 640, referer: DOUYIN_REFERER, userAgent: DOUYIN_UA, signal });
				}
				const bytes = readFileSync(out);
				return { data: bytes.toString('base64'), mediaType: 'image/jpeg', name: `douyin-${id}-frames.jpg`, bytes: bytes.length };
			} catch (error) {
				lastError = error;
				// 换下一个备份域名再试；signal 取消就别继续了
				if (signal?.aborted) break;
			}
		}
		throw lastError ?? new Error('抽帧失败');
	} finally {
		try { rmSync(out, { force: true }); } catch { /* 删不掉就留着 */ }
	}
}

/**
 * 一步到位：取地址 → ffmpeg 远程抽帧 → 读成 base64 → 删临时文件。
 * 返回 { data, mediaType, name, bytes }；任何一步失败都抛错，调用方自己决定要不要重试。
 */
/**
 * 按时间点快速抓帧：每个点一次输入寻址（-ss 在 -i 前，不解整条视频），再拼成九宫格。
 * 长视频（B站十几分钟的那种）用这个，否则只看得到开头 60 秒。
 */
export async function seekMontage(url, out, { points, cols = 3, rows = 3, scale = 640, referer = '', userAgent = 'Mozilla/5.0', signal } = {}) {
	const ffmpeg = resolveFfmpeg();
	if (ffmpeg === '') throw new Error('找不到 ffmpeg');
	const isHttp = /^https?:/i.test(String(url));
	const list = (Array.isArray(points) ? points : []).filter((n) => Number.isFinite(n) && n >= 0);
	if (list.length === 0) throw new Error('没有时间点');
	const work = join(tmpdir(), `fish-soul-seek-${Date.now()}`);
	mkdirSync(work, { recursive: true });
	try {
		for (let i = 0; i < list.length; i++) {
			const one = join(work, `g${i}.jpg`);
			await run(ffmpeg, [
				'-hide_banner', '-loglevel', 'error', '-y',
				'-ss', String(Math.round(list[i] * 10) / 10), '-t', '3',
				...(isHttp ? ['-user_agent', userAgent, ...(referer ? ['-referer', referer] : [])] : []),
				'-i', url,
				'-vf', `fps=1,scale=${scale}:-2`, '-frames:v', '1', '-q:v', '4', one
			], signal);
		}
		await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(work, 'g%d.jpg'), '-vf', `tile=${cols}x${rows}`, '-frames:v', '1', '-q:v', '4', out], signal);
		if (!existsSync(out)) throw new Error('抽帧没出图');
		return out;
	} finally {
		try { rmSync(work, { recursive: true, force: true }); } catch { /* 删不掉就留着 */ }
	}
}

/** B站：按真实时长取整条（长视频按时间点跳着取，短视频整段铺满）。 */
/**
 * 画面变化点：整段扫一遍，但不调模型、不花钱（2026-11-24）。
 * 幻灯片/教程这类内容，均匀取样会连着抓好几张同一页；按切镜取样才不浪费格子。
 */
export async function scenePoints(url, { ffmpeg = resolveFfmpeg(), referer = 'https://www.bilibili.com/', userAgent = 'Mozilla/5.0', signal, want = 9 } = {}) {
	if (ffmpeg === '') return [];
	const isHttp = /^https?:/i.test(String(url));
	const scan = (th) => new Promise((resolve) => {
		const args = [
			'-hide_banner', '-loglevel', 'info', '-y',
			...(isHttp ? ['-user_agent', userAgent, ...(referer ? ['-referer', referer] : [])] : []),
			'-i', url, '-vf', `select='gt(scene,${th})',showinfo`, '-an', '-f', 'null', '-'
		];
		const p = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
		let err = '';
		p.stderr?.on('data', (b) => { if (err.length < 8_000_000) err += String(b); });
		p.on('error', () => resolve([]));
		p.on('close', () => {
			if (signal?.aborted) return resolve([]);
			resolve([...err.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1])).filter(Number.isFinite));
		});
	});
	try {
		let list = await scan(0.12);
		if (list.length < Math.max(3, Math.floor(want / 2))) list = await scan(0.06);
		return [...new Set(list.map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b);
	} catch {
		return [];
	}
}

/** 把切点挑成 cells 个：按时间分桶，每桶取最靠桶心的那个切点；空桶退回均匀点。 */
export function spreadPoints(dur, cells, scenes = [], { lead = 0.4 } = {}) {
	const total = Number(dur);
	if (!(total > 0)) return [];
	const list = (Array.isArray(scenes) ? scenes : []).filter((v) => Number.isFinite(v) && v >= 0);
	const out = [];
	for (let i = 0; i < cells; i++) {
		const lo = (total * i) / cells;
		const hi = (total * (i + 1)) / cells;
		const mid = (lo + hi) / 2;
		const inBucket = list.filter((v) => v >= lo && v < hi);
		if (inBucket.length === 0) { out.push(mid); continue; }
		inBucket.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
		out.push(inBucket[0] + lead);
	}
	return [...new Set(out.map((v) => Math.max(0.5, Math.min(total - 0.6, Math.round(v * 10) / 10))))];
}

/** 长视频取点：先找切镜，找不到再退回均匀铺。 */
async function smartPoints(url, dur, cells, { referer = 'https://www.bilibili.com/', userAgent = 'Mozilla/5.0', signal } = {}) {
	const scenes = await scenePoints(url, { referer, userAgent, signal, want: cells });
	const pts = spreadPoints(dur, cells, scenes);
	if (pts.length > 0) return { points: pts, mode: scenes.length >= 3 ? 'scene' : 'uniform' };
	const fallback = [];
	for (let i = 0; i < cells; i++) fallback.push(dur * (0.06 + (0.88 * i) / Math.max(1, cells - 1)));
	return { points: fallback, mode: 'uniform' };
}

export async function videoFrames(client, { bvid, cid, dir, seconds, step, durationSec = 0, count, signal, speechPoints } = {}) {
	if (!bvid || !cid) throw new Error('缺 bvid / cid');
	const work = dir ?? join(tmpdir(), 'fish-soul-frames');
	mkdirSync(work, { recursive: true });
	const out = join(work, `${bvid}-${Date.now()}.jpg`);
	const dur = Number(durationSec) > 0 ? Number(durationSec) : 0;
	const cells = Math.max(4, Math.min(12, Number(count) || 9));
	// 只要 4 格 = 「细看」：2×2，每格更大（960），幻灯片/小字才看得清
	const __detail = cells <= 4;
	const __cols = __detail ? 2 : 3;
	const __rows = __detail ? 2 : (cells === 12 ? 4 : 3);
	const __scale = __detail ? 960 : 640;
	try {
		const { url } = await playUrl(client, bvid, cid);
		const hinted = Array.isArray(speechPoints) ? speechPoints.filter((n) => Number.isFinite(n) && n >= 0) : [];
		if (hinted.length >= 2) {
			await seekMontage(url, out, { points: hinted, cols: __cols, rows: __rows, scale: __scale, referer: 'https://www.bilibili.com/', signal });
		} else if (dur > 100) {
			// 长视频：先找画面变化点（不花钱），按时间分桶挑 cells 个；一页一页的教程也不会连抓三张同一页
			const { points, mode } = await smartPoints(url, dur, cells, { referer: 'https://www.bilibili.com/', signal });
			await seekMontage(url, out, { points, cols: __cols, rows: __rows, scale: __scale, referer: 'https://www.bilibili.com/', signal });
		} else {
			const secs = Number(seconds) > 0 ? Number(seconds) : (dur > 0 ? dur : 60);
			const gap = Number(step) > 0 ? Number(step) : (dur > 0 ? Math.max(1, Math.round(dur / cells)) : 6);
			await grabMontage(url, out, { seconds: secs, step: gap, cols: __cols, rows: __rows, scale: __scale, referer: 'https://www.bilibili.com/', signal });
		}
		const bytes = readFileSync(out);
		return { data: bytes.toString('base64'), mediaType: 'image/jpeg', name: `${bvid}-frames.jpg`, bytes: bytes.length };
	} finally {
		try { rmSync(out, { force: true }); } catch { /* 删不掉就留着 */ }
	}
}