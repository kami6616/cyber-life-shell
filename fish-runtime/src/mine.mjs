// 自己造的工具：她往 src/mine/<名字>.mjs 里写一个模块，这里负责加载、注册、执行。
//
// 约定（她写文件时照这个来，README 也在 src/mine/README.md）：
//   export const meta = {
//     name: 'say_hello',            // 必填，小写字母开头，只能字母数字下划线，3~30 位
//     description: '让人看见这个工具是干什么的',   // 必填，给模型看的说明（别超过 200 字）
//     params: { who: { type: 'string', description: '对谁说' } },  // 可选
//     required: ['who'],            // 可选
//     timeoutMs: 60000,             // 可选，默认 60 秒
//   };
//   export async function run(args, ctx) { return '结果（字符串或对象都能，对象会转成 JSON）'; }
//
// 为什么要这一层：她以前写的脚本只是文件，不能变成下一轮能调用的能力。
// 有了它，她今晚写的东西，明天自己真能拿起来用；用坏了会进问题本。
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { HOME, logLine } from './config.mjs';

const WORKER_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mine-worker.mjs');

export const MINE_DIR = path.join(HOME, 'fish-runtime', 'src', 'mine');
export const NAME_RE = /^[a-z][a-z0-9_]{2,29}$/;

/** 已经加载过的：name → { meta, run, file, mtimeMs } */
const loaded = new Map();
/** 加载失败的文件：file → 错误文本（进提示词，让她知道哪个写坏了） */
const broken = new Map();
/** 内置工具名（防止她起的名字把内置的顶掉）。由 tools.mjs 注入。 */
let reserved = new Set();
export function setReservedNames(names) {
	reserved = new Set(Array.isArray(names) ? names : []);
}

function ensureDir() {
	try { fs.mkdirSync(MINE_DIR, { recursive: true }); } catch { /* 建不出来就当没有 */ }
}

function normMeta(raw, file) {
	const m = raw && typeof raw === 'object' ? raw : {};
	const name = String(m.name ?? '').trim();
	if (!NAME_RE.test(name)) return { error: `名字「${name || '(空)'}」不合规：小写字母开头、3~30 位、只能字母数字下划线` };
	if (reserved.has(name)) return { error: `名字「${name}」跟内置工具撞了，换一个` };
	const description = String(m.description ?? '').trim();
	if (description === '') return { error: '缺 meta.description：得一句话说清这工具干什么' };
	const props = {};
	const reqSet = new Set(Array.isArray(m.required) ? m.required.map(String) : []);
	if (m.params && typeof m.params === 'object') {
		for (const [k, v] of Object.entries(m.params)) {
			if (v && typeof v === 'object') {
				if (v.required === true) reqSet.add(k);
				const clean = {
					type: typeof v.type === 'string' && v.type ? v.type : 'string',
					description: String(v.description ?? v.desc ?? ''),
				};
				if (Array.isArray(v.enum)) clean.enum = v.enum;
				if (v.items && typeof v.items === 'object') clean.items = v.items;
				if (typeof v.minimum === 'number') clean.minimum = v.minimum;
				if (typeof v.maximum === 'number') clean.maximum = v.maximum;
				props[k] = clean;
			} else {
				props[k] = { type: 'string', description: String(v ?? '') };
			}
		}
	}
	return {
		meta: {
			name,
			description: description.slice(0, 300),
			params: props,
			required: [...reqSet],
			timeoutMs: Number(m.timeoutMs) > 0 ? Math.min(Number(m.timeoutMs), 600_000) : 60_000,
			needsDb: m.needsDb === true,
			inproc: m.inproc === true,
		},
		file,
	};
}

/** 把「Cannot find module」这种原文，换成她能照着做的说法 */
function friendlyLoadError(error) {
	const raw = String(error?.message ?? error).slice(0, 200);
	if (!(error?.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find module/.test(raw))) return { msg: raw, hint: '' };
	const m = raw.match(/'([^']+\.mjs)'/);
	const missing = m ? m[1] : '';
	const base = missing ? missing.split(/[\\/]/).pop() : '';
	const msg = `要引 ${base ? `「${base}」` : '一个文件'}，可那个文件不在${missing ? `（${missing}）` : ''}`;
	const hint = base
		? `——先把 ${base} 写出来（或把这行 import 删掉/改对），再 mine reload 一次`
		: '——先把缺的那个文件写出来，再 mine reload';
	return { msg, hint };
}

/** 扫一遍目录：新文件加载、改过的重载、删掉的卸掉。返回 { added, removed, broken } */
export async function refreshMine({ log = logLine } = {}) {
	ensureDir();
	let files = [];
	try {
		files = fs.readdirSync(MINE_DIR).filter((f) => f.endsWith('.mjs') && !f.startsWith('_'));
	} catch {
		return { added: [], removed: [], broken: [] };
	}
	const seen = new Set();
	const added = [];
	const removed = [];
	for (const f of files) {
		const full = path.join(MINE_DIR, f);
		let st = null;
		try { st = fs.statSync(full); } catch { continue; }
		const key = f.slice(0, -4);
		seen.add(key);
		const now = loaded.get(key);
		if (now && now.mtimeMs === st.mtimeMs) continue;
		try {
			const mod = await import(`file:///${full.replace(/\\/g, '/')}?v=${Math.round(st.mtimeMs)}`);
			const nm = normMeta(mod.meta, full);
			if (nm.error) {
				broken.set(f, nm.error);
				if (now) loaded.delete(key);
				log({ mode: 'mine', level: 'warn', msg: `自己的工具 ${f} 没加载：${nm.error}` });
				continue;
			}
			if (typeof mod.run !== 'function') {
				broken.set(f, '缺 run(args, ctx) 函数');
				if (now) loaded.delete(key);
				continue;
			}
			broken.delete(f);
			// 同一个名字换了文件：先卸旧的
			for (const [k, v] of loaded) if (k !== key && v.meta.name === nm.meta.name) loaded.delete(k);
			loaded.set(key, { meta: nm.meta, run: mod.run, file: full, mtimeMs: st.mtimeMs });
			if (!now) added.push(nm.meta.name);
			log({ mode: 'mine', msg: `自己的工具 ${nm.meta.name} ${now ? '重载了' : '装上了'}（${f}）` });
		} catch (error) {
			const fe = friendlyLoadError(error);
			broken.set(f, fe.msg + (fe.hint ? fe.hint : ''));
			if (now) loaded.delete(key);
			log({ mode: 'mine', level: 'warn', msg: `自己的工具 ${f} 加载失败：${(fe.msg + fe.hint).slice(0, 160)}` });
		}
	}
	for (const [k] of loaded) {
		if (!seen.has(k)) {
			removed.push(loaded.get(k).meta.name);
			loaded.delete(k);
		}
	}
	for (const f of [...broken.keys()]) if (!files.includes(f)) broken.delete(f);
	return { added, removed, broken: [...broken.entries()].map(([f, e]) => ({ file: f, error: e })) };
}

/** 给 tools.mjs 拼进 TOOL_DEFS 的那些（OpenAI function-calling 格式） */
export function mineDefs() {
	return [...loaded.values()].map(({ meta }) => ({
		type: 'function',
		function: {
			name: meta.name,
			description: `${meta.description}（这是我自己写的工具）`,
			parameters: {
				type: 'object',
				properties: meta.params,
				required: meta.required,
			},
		},
	}));
}

export function mineNames() {
	return [...loaded.values()].map((v) => v.meta.name);
}

export function hasMine(name) {
	for (const v of loaded.values()) if (v.meta.name === name) return true;
	return false;
}

/** 跑一个自己造的工具。失败会进问题本（同一个第二次才记，免得一次手滑就写一条） */
import { createRequire } from 'node:module';
// 2026-11-29：她写的工具里写了 ctx.require('docx') 这种（问题本 #39「ctx.require is not a function」），
// 以前 ctx 里只有 db/now/mineDir/log。现在补上 require 和 ctx.import()，她想引什么模块都能引。
const __require = createRequire(path.join(MINE_DIR, '_ctx.cjs'));

function runInSandbox(hit, args) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const w = new Worker(WORKER_SCRIPT, {
			workerData: {
				file: hit.file,
				mtimeMs: hit.mtimeMs,
				args: args ?? {},
				mineDir: MINE_DIR,
			},
		});
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			void w.terminate().catch(() => {});
			reject(new Error(`超过 ${Math.round(hit.meta.timeoutMs / 1000)} 秒还没做完（已从沙箱强杀，未影响本体）`));
		}, hit.meta.timeoutMs);
		timer.unref?.();

		const finish = (fn, val) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			void w.terminate().catch(() => {});
			fn(val);
		};

		w.on('message', (msg) => {
			if (!msg || typeof msg !== 'object') return;
			if (msg.type === 'log') { try { logLine(msg.payload); } catch {} return; }
			if (msg.type === 'ok') return finish(resolve, String(msg.text ?? ''));
			if (msg.type === 'err') {
				const err = new Error(String(msg.message || '执行失败'));
				if (msg.code) err.code = msg.code;
				return finish(reject, err);
			}
		});
		w.on('error', (err) => finish(reject, err));
		w.on('exit', (code) => {
			if (!settled) finish(reject, new Error(`沙箱异常退出（code=${code}）`));
		});
	});
}

export async function runMine(name, args, { db = null } = {}) {
	let hit = null;
	for (const v of loaded.values()) if (v.meta.name === name) hit = v;
	if (!hit) return `没有叫「${name}」的工具（是不是还没 reload？）`;
	const started = Date.now();
	// 默认走独立 worker_threads 沙箱（可硬强杀死循环/阻塞）；仅显式声明 needsDb/inproc 时回退进程内执行
	const useInproc = Boolean(hit.meta.needsDb || hit.meta.inproc);
	try {
		let result;
		if (useInproc) {
			const ctx = {
				db,
				now: Date.now(),
				mineDir: MINE_DIR,
				log: logLine,
				require: __require,
				import: (spec) => import(spec),
				resolve: (spec) => __require.resolve(spec),
			};
			result = await Promise.race([
				Promise.resolve(hit.run(args ?? {}, ctx)),
				new Promise((_, rej) => setTimeout(() => rej(new Error(`超过 ${Math.round(hit.meta.timeoutMs / 1000)} 秒还没做完`)), hit.meta.timeoutMs)),
			]);
		} else {
			result = await runInSandbox(hit, args);
		}
		const ms = Date.now() - started;
		logLine({ mode: 'mine', msg: `跑了 ${name}（${ms}ms${useInproc ? ',inproc' : ',sandbox'}）` });
		if (typeof result === 'string') return result;
		if (result && typeof result === 'object' && typeof result.text === 'string') return result.text;
		return JSON.stringify(result ?? null);
	} catch (error) {
		// 2026-12-02：她的工具连着两次倒在「Cannot find module …src/sticker.mjs」这种话上
		//（#70 send_file 缺 sendfile.mjs、#72/#73 send_sticker 缺 sticker.mjs），
		// 报错原文她看不懂，也不知道下一步该干嘛。这里把话说成她能照做的样子。
		const fe = friendlyLoadError(error);
		const msg = fe.msg;
		const hint = fe.hint;
		logLine({ mode: 'mine', level: 'warn', msg: `${name} 没成：${msg}` });
		try {
			const N = await import('./books.mjs');
			N.addProblem({
				what: `自己造的工具 ${name} 没成：${msg}`,
				where: name,
				tried: '按工具约定又调了一次',
				source: 'mine',
				key: `mine:${name}:${msg.slice(0, 40)}`,
			});
		} catch { /* 记不上不影响返回 */ }
		return `没成：${msg}${hint}（这条我会记进本子，回头自己修）`;
	}
}

/** 给她看的提示词：我手上有几个自己造的工具、哪个写坏了 */
export function mineLines() {
	const lines = [];
	const defs = [...loaded.values()];
	if (defs.length === 0 && broken.size === 0) {
		// 一个都没造过的时候也留一句：不然她根本不知道这条路存在
		return ['[我自己造的工具] 还没有。老是卡在同一件事上的时候，可以往 fish-runtime/src/mine/<名字>.mjs 写一个小工具（导出 meta 和 run），mine reload 之后我自己就能一直用了。'];
	}
	if (defs.length > 0) {
		lines.push('[我自己造的工具]');
		for (const v of defs.slice(0, 8)) {
			const keys = Object.keys(v.meta.params).slice(0, 6).join('、');
			lines.push(`- ${v.meta.name}：${v.meta.description}${keys ? `（参数：${keys}）` : ''}`);
		}
		if (defs.length > 8) lines.push(`（还有 ${defs.length - 8} 个，用 mine 工具看全）`);
		lines.push('这些是我自己写的，用坏了是我自己的代码问题，可以改；改完用 mine 的 reload 生效。');
	}
	if (broken.size > 0) {
		lines.push('[我写的工具有坏掉的]');
		for (const [file, error] of [...broken.entries()].slice(0, 3)) {
			lines.push(`- ${path.basename(file)}：${error}`);
		}
	}
	if (lines.length > 0) {
		lines.push('（想再造一个：往 fish-runtime/src/mine/<名字>.mjs 写一个模块，导出 meta 和 run，然后 mine reload。）');
	}
	return lines;
}

/** 给 mine 工具的说明文本（list / reload 共用） */
export function mineReport() {
	const defs = [...loaded.values()];
	if (defs.length === 0 && broken.size === 0) {
		return `现在还没有自己造的工具。\n想造一个：在 ${MINE_DIR} 下写 <名字>.mjs，导出 meta（name/description/params）和 run(args, ctx)，然后 mine reload。`;
	}
	const out = [];
	if (defs.length > 0) {
		out.push(`自己造的工具 ${defs.length} 个：`);
		for (const v of defs) {
			const keys = Object.keys(v.meta.params).join('、') || '无参数';
			out.push(`- ${v.meta.name}：${v.meta.description}（参数：${keys}；文件 ${path.basename(v.file)}）`);
		}
	}
	if (broken.size > 0) {
		out.push('写坏了的：');
		for (const [file, error] of broken) out.push(`- ${path.basename(file)}：${error}`);
	}
	return out.join('\n');
}

export function mineDir() {
	return MINE_DIR;
}

ensureDir();
