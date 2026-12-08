const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
/**
 * bili-upload.mjs —— B站 视频投稿（upos 上传 + 稿件提交）的最小可用实现。
 *
 * 实测结论（2026-11-26，本机账号）：
 *   现行 preupload（profile=ugcfx/bup）返回的 endpoint 是 //upos-cs-upcdn*.bilivideo.com，
 *   这条 CDN **不支持**老的分片会话（`?uploads&output=json` 一律 400 InvalidArgument ec=400001004），
 *   但支持「整文件 PUT」：PUT https:{endpoint}{uposPath}?{put_query}，带 `X-Upos-Auth` → 200 PUT_OK。
 *   所以 uploadFile 先试分片会话，失败自动回退整文件 PUT，返回值里 mode 会标出来。
 *
 * 流程：
 *   1) preupload   POST https://member.bilibili.com/preupload → endpoint / upos_uri / auth / biz_id / chunk_size / put_query
 *   2) 上传        A. 先试分片：POST {base}?uploads&output=json → upload_id → 逐片 → 合片
 *                  B. 回退整文件：PUT {base}?{put_query}
 *   3) 提交稿件    POST https://member.bilibili.com/x/vu/web/add/v3?t=毫秒&csrf= （失败回退 /x/vu/web/add）
 *
 * 设计约定：
 *  - 所有导出函数都**不 throw**，统一返回 {ok:true,...} / {ok:false, step, code, message, raw}；
 *  - B站 返回的 code / message 原样带出来，方便照着报错改；
 *  - submitVideo 默认 dry=true：只上传 + 返回将要提交的 body，**不发投稿请求**。
 *
 * 凭据：$DSH_HOME/fish-soul/bili-auth.json 里的 cookies（字段是大写 SESSDATA / bili_jct / DedeUserID …）。
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PREUPLOAD_URL = 'https://member.bilibili.com/preupload';
const ADD_V3_URL = 'https://member.bilibili.com/x/vu/web/add/v3';
const ADD_URL = 'https://member.bilibili.com/x/vu/web/add';
const COVER_URL = 'https://member.bilibili.com/x/vu/web/cover/up';
const MEMBER_REFERER = 'https://member.bilibili.com/platform/upload/video/frame';
const API_REFERER = 'https://www.bilibili.com/';
/** 整文件 PUT 的兜底 query（preupload 没给 put_query 时用） */
const DEFAULT_PUT_QUERY = 'os=upos&profile=ugcfx%2Fbup';

/** 默认凭据路径：优先 $DSH_HOME，其次本机固定位置。 */
export function defaultAuthPath() {
	const home = process.env.DSH_HOME || __CYBER_HOME;
	return process.env.FISH_SOUL_BILI_AUTH || join(home, 'fish-soul', 'bili-auth.json');
}

/** 读凭据（只读，不续期、不落盘）。 */
export function loadAuth(path = defaultAuthPath()) {
	if (!existsSync(path)) return { ok: false, error: `凭据文件不存在：${path}` };
	try {
		const raw = JSON.parse(readFileSync(path, 'utf8'));
		const cookies = raw.cookies ?? {};
		if (!cookies.SESSDATA || !cookies.bili_jct) return { ok: false, error: `${path} 里缺 SESSDATA 或 bili_jct` };
		return {
			ok: true,
			path,
			cookies,
			uid: String(raw.uid ?? cookies.DedeUserID ?? ''),
			uname: String(raw.uname ?? ''),
			csrf: String(cookies.bili_jct)
		};
	} catch (error) {
		return { ok: false, error: `凭据文件解析失败：${error instanceof Error ? error.message : error}` };
	}
}

function cookieHeader(cookies) {
	return Object.entries(cookies).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${v}`).join('; ');
}

/** 带超时 + 重试的 fetch；network / 5xx 才重试，业务 code 不重试。 */
async function request(url, { method = 'POST', body, cookies, referer = MEMBER_REFERER, headers = {}, timeoutMs = 60_000, retries = 2 } = {}) {
	let lastError;
	for (let attempt = 0; attempt <= retries; attempt++) {
		try {
			const h = {
				'User-Agent': UA,
				Referer: referer,
				Origin: 'https://member.bilibili.com',
				Accept: 'application/json, text/plain, */*',
				...headers
			};
			if (cookies) h.Cookie = cookieHeader(cookies);
			const res = await fetch(url, { method, headers: h, body, signal: AbortSignal.timeout(timeoutMs) });
			const text = await res.text();
			if (res.status >= 500 && attempt < retries) { lastError = new Error(`HTTP ${res.status}`); continue; }
			let json = null;
			try { json = JSON.parse(text); } catch { /* 非 JSON 时保留原文 */ }
			return { status: res.status, text, json };
		} catch (error) {
			lastError = error;
			if (attempt < retries) await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
		}
	}
	throw lastError ?? new Error('请求失败');
}

/** B站 JSON → 统一失败结果（code / message 原样保留）。 */
function fail(step, info, extra = {}) {
	const json = info?.json ?? {};
	const code = json.code ?? json.OK ?? info?.status;
	const message = json.message ?? json.msg ?? (info?.text ? String(info.text).slice(0, 200) : '');
	return { ...extra, ok: false, step, code, message, httpStatus: info?.status, raw: json ?? info?.text };
}

/** upos_uri（upos://ugcfx/xxx）→ 站点路径（/ugcfx/xxx）+ 文件名。 */
function splitUposUri(uposUri) {
	const noScheme = String(uposUri ?? '').replace(/^upos:\/\//, '');
	return { path: `/${noScheme}`, filename: basename(noScheme) };
}

/** 文件大小 + 存在性检查。 */
function inspectFile(file) {
	if (!file) return { ok: false, error: '没有给文件路径' };
	if (!existsSync(file)) return { ok: false, error: `文件不存在：${file}` };
	const st = statSync(file);
	if (!st.isFile()) return { ok: false, error: `不是文件：${file}` };
	if (st.size === 0) return { ok: false, error: `文件是空的：${file}` };
	return { ok: true, size: st.size, name: basename(file) };
}

/**
 * 候选上传基址：preupload 给的 endpoint 可能是 `//host`、`https://host` 或 `http://host`，
 * 另外还带一个 endpoints[] 备用列表（不同 CDN 节点）。统一成 `https://host + uposPath`。
 */
function uposBases(endpoint, endpoints, uposPath) {
	const out = [];
	const push = (raw) => {
		const s = String(raw ?? '').trim().replace(/\/+$/, '');
		if (!s) return;
		const full = /^https?:\/\//i.test(s) ? s : `https:${s.startsWith('//') ? '' : '//'}${s}`;
		const url = `${full}${uposPath}`;
		if (!out.includes(url)) out.push(url);
	};
	push(endpoint);
	for (const e of Array.isArray(endpoints) ? endpoints : []) push(e);
	return out;
}

/**
 * 第一步：预上传，拿 endpoint / upos_uri / auth / biz_id / chunk_size / put_query。
 * 注意：不再在这里开会话——现行 CDN 不支持分片会话，开不开交给 uploadFile 决定。
 * @param {{file: string, name?: string, authPath?: string}} opts
 */
export async function preupload({ file, name, authPath } = {}) {
	const target = name || basename(String(file ?? ''));
	const info = inspectFile(file);
	if (!info.ok) return { ok: false, step: 'preupload', message: info.error };
	const auth = loadAuth(authPath);
	if (!auth.ok) return { ok: false, step: 'preupload', message: auth.error };

	const url = `${PREUPLOAD_URL}?name=${encodeURIComponent(target)}&size=${info.size}&r=upos&profile=ugcfx%2Fbup`;
	let res;
	try {
		res = await request(url, { method: 'POST', body: '', cookies: auth.cookies, referer: MEMBER_REFERER });
	} catch (error) {
		return { ok: false, step: 'preupload', message: `预上传请求失败：${error instanceof Error ? error.message : error}` };
	}
	const j = res.json ?? {};
	// B站 限流：code=601「您上传视频过快」，要等冷却，重试没用
	if (j.code === 601) return { ...fail('preupload', res, { size: info.size }), rateLimited: true };
	if (j.OK !== 1 && j.code !== 0) return fail('preupload', res, { size: info.size });
	if (!j.endpoint || !j.upos_uri) return { ok: false, step: 'preupload', message: '预上传返回里没有 endpoint / upos_uri', raw: j };

	const { path, filename } = splitUposUri(j.upos_uri);
	return {
		ok: true,
		step: 'preupload',
		size: info.size,
		name: target,
		endpoint: String(j.endpoint),
		endpoints: Array.isArray(j.endpoints) ? j.endpoints : [],
		upos_uri: String(j.upos_uri),
		uposPath: path,
		filename,
		auth: String(j.auth ?? ''),
		biz_id: j.biz_id,
		chunk_size: Number(j.chunk_size) || 0,
		threads: Number(j.threads) || 1,
		put_query: String(j.put_query || DEFAULT_PUT_QUERY),
		raw: j
	};
}

/**
 * 第二步：上传文件内容。
 * 先试分片会话（老协议），失败自动回退「整文件 PUT」（现行 CDN 的实际用法）。
 * @param {{file: string, auth: object, authPath?: string, onProgress?: (done:number,total:number)=>void, mode?: 'auto'|'multipart'|'put'}} opts
 */
export async function uploadFile({ file, auth, authPath, onProgress, mode = 'auto' } = {}) {
	const info = inspectFile(file);
	if (!info.ok) return { ok: false, step: 'upload', message: info.error };
	if (!auth || !auth.ok) return { ok: false, step: 'upload', message: '缺少 preupload() 的结果（endpoint / upos_uri / auth）' };

	const cred = loadAuth(authPath);
	if (!cred.ok) return { ok: false, step: 'upload', message: cred.error };

	const total = info.size;
	const surfaces = uposBases(auth.endpoint, auth.endpoints, auth.uposPath);
	if (surfaces.length === 0) return { ok: false, step: 'upload', message: 'preupload 结果里没有可用的上传地址' };
	const started = Date.now();

	// ---------- A. 分片会话（老协议，现行 CDN 会拒绝）----------
	let initError = null;
	if (mode !== 'put') {
		for (const base of surfaces) {
			let res;
			try {
				res = await request(`${base}?uploads&output=json`, {
					method: 'POST',
					body: '',
					cookies: cred.cookies,
					headers: { 'X-Upos-Auth': auth.auth },
					timeoutMs: 30_000,
					retries: 0
				});
			} catch (error) {
				initError = { base, message: error instanceof Error ? error.message : String(error) };
				continue;
			}
			const j = res.json ?? {};
			if (j.upload_id) {
				const chunked = await uploadChunks({ file, auth, cred, base, uploadId: String(j.upload_id), total, onProgress, started });
				if (chunked.ok) return { ...chunked, mode: 'multipart', endpoint: base };
				return { ...chunked, mode: 'multipart', endpoint: base, initError };
			}
			initError = { base, httpStatus: res.status, code: j.code, message: j.message ?? String(res.text).slice(0, 160), raw: j };
		}
	}

	// ---------- B. 回退：整文件 PUT ----------
	const putResults = [];
	for (const base of surfaces) {
		const q = String(auth.put_query || DEFAULT_PUT_QUERY);
		let res;
		try {
			res = await request(`${base}?${q}`, {
				method: 'PUT',
				body: readFileSync(file),
				cookies: cred.cookies,
				headers: { 'X-Upos-Auth': auth.auth, 'Content-Type': 'application/octet-stream' },
				timeoutMs: 300_000,
				retries: 1
			});
		} catch (error) {
			putResults.push({ base, message: error instanceof Error ? error.message : String(error) });
			continue;
		}
		if (res.status === 200 || res.status === 201) {
			onProgress?.(1, 1);
			return {
				ok: true,
				step: 'upload',
				mode: 'put',
				endpoint: base,
				chunks: 1,
				bytes: total,
				elapsedMs: Date.now() - started,
				response: String(res.text).slice(0, 200),
				initError,
				upos_uri: auth.upos_uri,
				filename: auth.filename ?? basename(String(file))
			};
		}
		putResults.push({ base, httpStatus: res.status, body: String(res.text).slice(0, 200) });
	}
	return {
		ok: false,
		step: 'upload',
		message: '分片会话和整文件 PUT 都失败了',
		initError,
		putResults,
		hint: '分片会话 400 InvalidArgument 说明这条 CDN 不支持 ?uploads；整文件 PUT 失败看 putResults 里的原文'
	};
}

/** 分片上传 + 合片（只在分片会话可用时走到）。 */
async function uploadChunks({ file, auth, cred, base, uploadId, total, onProgress, started }) {
	const chunkSize = Number(auth.chunk_size) > 0 ? Number(auth.chunk_size) : 10 * 1024 * 1024;
	const chunks = Math.max(1, Math.ceil(total / chunkSize));
	const fd = openSync(file, 'r');
	const uploaded = [];
	try {
		for (let i = 0; i < chunks; i++) {
			const start = i * chunkSize;
			const size = Math.min(chunkSize, total - start);
			const buf = Buffer.alloc(size);
			readSync(fd, buf, 0, size, start);
			const q = new URLSearchParams({
				partNumber: String(i + 1),
				uploadId,
				chunk: String(i),
				chunks: String(chunks),
				size: String(size),
				start: String(start),
				end: String(start + size - 1),
				total: String(total)
			});
			if (cred.csrf) q.set('csrf', cred.csrf);
			let res;
			try {
				res = await request(`${base}?${q.toString()}`, {
					method: 'POST',
					body: buf,
					cookies: cred.cookies,
					headers: { 'X-Upos-Auth': auth.auth, 'Content-Type': 'application/octet-stream' },
					timeoutMs: 120_000
				});
			} catch (error) {
				return { ok: false, step: `upload:chunk${i}`, message: `第 ${i + 1}/${chunks} 片上传失败：${error instanceof Error ? error.message : error}`, uploaded };
			}
			const j = res.json ?? {};
			if (res.status >= 400 || (j.OK !== undefined && j.OK !== 1) || (j.code !== undefined && j.code !== 0)) {
				return { ...fail(`upload:chunk${i}`, res), uploaded };
			}
			uploaded.push({ chunk: i, size, status: res.status });
			onProgress?.(i + 1, chunks);
		}

		const fq = new URLSearchParams({
			output: 'json',
			profile: 'ugcfx/bup',
			name: auth.name || basename(file),
			uploadId,
			biz_id: String(auth.biz_id ?? '')
		});
		let fr;
		try {
			fr = await request(`${base}?${fq.toString()}`, {
				method: 'POST',
				body: '',
				cookies: cred.cookies,
				headers: { 'X-Upos-Auth': auth.auth }
			});
		} catch (error) {
			return { ok: false, step: 'upload:finish', message: `合片请求失败：${error instanceof Error ? error.message : error}`, uploaded };
		}
		const fj = fr.json ?? {};
		if (fr.status >= 400 || (fj.OK !== undefined && fj.OK !== 1)) return { ...fail('upload:finish', fr), uploaded };
		return {
			ok: true,
			step: 'upload',
			chunks,
			chunk_size: chunkSize,
			bytes: total,
			elapsedMs: Date.now() - started,
			uploaded,
			finish: fj,
			upload_id: uploadId,
			upos_uri: auth.upos_uri
		};
	} finally {
		try { closeSync(fd); } catch { /* 已经关了 */ }
	}
}

/** 封面：POST cover/up，form 里 `cover=data:image/jpeg;base64,xxx`（必须带 data 前缀）。 */
export async function uploadCover({ cover, authPath } = {}) {
	if (!cover) return { ok: true, url: '' };
	if (!existsSync(cover)) return { ok: false, step: 'cover', message: `封面文件不存在：${cover}` };
	const cred = loadAuth(authPath);
	if (!cred.ok) return { ok: false, step: 'cover', message: cred.error };
	const b64 = readFileSync(cover).toString('base64');
	const mime = /\.png$/i.test(cover) ? 'image/png' : 'image/jpeg';
	let res;
	try {
		res = await request(COVER_URL, {
			method: 'POST',
			body: new URLSearchParams({ cover: `data:${mime};base64,${b64}`, csrf: cred.csrf }).toString(),
			cookies: cred.cookies,
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
		});
	} catch (error) {
		return { ok: false, step: 'cover', message: `封面上传失败：${error instanceof Error ? error.message : error}` };
	}
	const j = res.json ?? {};
	if (j.code !== 0 || !j.data?.url) return fail('cover', res);
	return { ok: true, step: 'cover', url: String(j.data.url) };
}

/**
 * 第三步：提交稿件。
 * dry=true（默认）**不发**提交请求，只把将要发送的 body 返回出来（此时视频已经真上传到 upos）。
 * @param {{title:string, desc?:string, tag?:string, tid?:number|string, file:string, cover?:string,
 *          authPath?:string, dry?:boolean, preuploaded?:object, uploadedFile?:object,
 *          copyright?:number, source?:string, noReprint?:number, openElec?:number, includeCid?:boolean}} opts
 */
export async function submitVideo({
	title, desc = '', tag = '', tid, file, cover,
	authPath, dry = true, preuploaded, uploadedFile, copyright = 1, source = '', noReprint = 0, openElec = 1, includeCid = false
} = {}) {
	const name = String(title ?? '').trim();
	if (name === '') return { ok: false, step: 'submit', message: 'title 不能为空' };
	if (name.length > 80) return { ok: false, step: 'submit', message: 'title 过长（B站 上限 80 字）' };
	if (!tid) return { ok: false, step: 'submit', message: '缺 tid（投稿分区 id，见 https://api.bilibili.com/x/web-interface/archive/rank 或网页投稿页分区树）' };

	const cred = loadAuth(authPath);
	if (!cred.ok) return { ok: false, step: 'submit', message: cred.error };

	// 没传上传结果就先跑 preupload + upload
	let up = preuploaded;
	if (!up) {
		up = await preupload({ file, name: basename(String(file)), authPath });
		if (!up.ok) return up;
	}
	let upl = uploadedFile;
	if (!upl) {
		upl = await uploadFile({ file, auth: up, authPath });
		if (!upl.ok) return upl;
	}

	let coverUrl = '';
	if (cover) {
		const c = await uploadCover({ cover, authPath });
		if (!c.ok) return c;
		coverUrl = c.url;
	}

	const video = { filename: up.filename, title: name, desc: String(desc ?? '') };
	// 老接口 /x/vu/web/add 要求 cid，新接口 /add/v3 不带；默认不带，需要时传 includeCid:true
	if (includeCid) video.cid = 0;

	const body = {
		copyright: Number(copyright) || 1,
		source: Number(copyright) === 2 ? String(source ?? '') : '',
		tid: Number(tid),
		title: name,
		desc: String(desc ?? ''),
		tag: String(tag ?? ''),
		cover: coverUrl,
		videos: [video],
		no_reprint: Number(noReprint) || 0,
		open_elec: Number(openElec) || 0,
		up_close_danmaku: false,
		up_close_reply: false,
		up_close_dynamic: false,
		up_selection_reply: false
	};

	if (dry) {
		return {
			ok: true,
			step: 'submit:dry',
			dry: true,
			message: '干跑：视频已真上传到 upos 临时存储，未提交稿件',
			willPost: `${ADD_V3_URL}?t=<毫秒时间戳>&csrf=<bili_jct>`,
			body,
			upload: { mode: upl.mode, chunks: upl.chunks, bytes: upl.bytes, elapsedMs: upl.elapsedMs, upos_uri: up.upos_uri, filename: up.filename }
		};
	}

	// 真提交：先 v3，接口不存在再回退老接口
	const payload = JSON.stringify(body);
	const errors = [];
	const targets = [
		`${ADD_V3_URL}?t=${Date.now()}&csrf=${encodeURIComponent(cred.csrf)}`,
		`${ADD_URL}?csrf=${encodeURIComponent(cred.csrf)}`
	];
	for (const url of targets) {
		let res;
		try {
			res = await request(url, {
				method: 'POST',
				body: payload,
				cookies: cred.cookies,
				referer: MEMBER_REFERER,
				headers: { 'Content-Type': 'application/json;charset=UTF-8' }
			});
		} catch (error) {
			errors.push({ url, message: `请求失败：${error instanceof Error ? error.message : error}` });
			continue;
		}
		const j = res.json ?? {};
		if (j.code === 0) {
			return {
				ok: true,
				step: 'submit',
				aid: String(j.data?.aid ?? ''),
				bvid: String(j.data?.bvid ?? ''),
				message: '稿件已提交（还需在 B站 后台确认/审核）',
				body,
				raw: j
			};
		}
		errors.push({ url, code: j.code, message: j.message ?? j.msg ?? '', raw: j });
		if (j.code !== -404 && res.status !== 404) break;
	}
	const last = errors[errors.length - 1] ?? {};
	return { ok: false, step: 'submit', code: last.code, message: last.message || '提交稿件失败', errors, body };
}

/** 账号能不能投稿：nav + 投稿预检（need_* 相关提示原样带回）。 */
export async function checkAccount({ authPath } = {}) {
	const cred = loadAuth(authPath);
	if (!cred.ok) return { ok: false, step: 'account', message: cred.error };
	const out = { ok: true, step: 'account', uid: cred.uid, uname: cred.uname };

	try {
		const res = await request('https://api.bilibili.com/x/web-interface/nav', {
			method: 'GET', cookies: cred.cookies, referer: API_REFERER, headers: { Origin: 'https://www.bilibili.com' }
		});
		const d = res.json?.data ?? {};
		out.nav = {
			code: res.json?.code,
			isLogin: d.isLogin === true,
			mid: String(d.mid ?? ''),
			uname: String(d.uname ?? ''),
			level: Number(d.level_info?.current_level ?? -1),
			levelExp: Number(d.level_info?.current_exp ?? 0),
			nextExp: Number(d.level_info?.next_exp ?? 0),
			money: Number(d.money ?? 0),
			moral: Number(d.moral ?? -1),
			vipStatus: Number(d.vipStatus ?? 0),
			emailVerified: d.email_verified,
			telVerified: d.mobile_verified
		};
	} catch (error) {
		out.nav = { error: `nav 请求失败：${error instanceof Error ? error.message : error}` };
	}

	// 投稿预检：网页端进投稿页前会调这个，need_* 字段表示还差什么
	const probes = [
		['https://member.bilibili.com/x/vupre/web/archive/pre', 'GET'],
		['https://member.bilibili.com/x/web/archive/pre', 'GET']
	];
	out.precheck = [];
	for (const [url, method] of probes) {
		try {
			const res = await request(url, { method, cookies: cred.cookies, referer: MEMBER_REFERER });
			const j = res.json ?? {};
			const data = j.data ?? {};
			const needs = {};
			for (const [k, v] of Object.entries(data)) if (/need|forbid|limit|reject|real_name|tel|phone|bind/i.test(k)) needs[k] = v;
			out.precheck.push({ url, httpStatus: res.status, code: j.code, message: j.message ?? j.msg ?? '', needs, raw: res.status === 200 ? j : String(res.text).slice(0, 300) });
		} catch (error) {
			out.precheck.push({ url, error: `请求失败：${error instanceof Error ? error.message : error}` });
		}
	}
	return out;
}

/** 文件 sha256（排查用，可选）。 */
export function sha256Of(file) {
	return createHash('sha256').update(readFileSync(file)).digest('hex');
}
