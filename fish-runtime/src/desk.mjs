// 桌面上的手（2026-11-29）：不写 shell，改成「按名字找控件 → 点 → 填 → 等 → 看一眼确认」。
// 出处：Windows-MCP 那个视频给的三条——①动作前要授权 ②延迟要短 ③动作要结构化。
// 这个文件负责 ②③；授权在 permit.mjs，tools.mjs 里先问再动。
//
// 只用系统自带：PowerShell + UIAutomation（按控件名找，不靠猜坐标）。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME } from './config.mjs';

const PS = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const LOG = path.join(HOME, 'fish-runtime', 'notes', 'desk.jsonl');

function ensureDir(d) {
	if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

function runPs(script, { timeoutMs = 12000 } = {}) {
	return new Promise((resolve) => {
		const out = [];
		const err = [];
		const p = spawn(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
			windowsHide: true,
		});
		const timer = setTimeout(() => {
			try {
				p.kill();
			} catch {}
		}, timeoutMs);
		p.stdout.on('data', (b) => out.push(b));
		p.stderr.on('data', (b) => err.push(b));
		p.on('close', (code) => {
			clearTimeout(timer);
			resolve({ code, out: Buffer.concat(out).toString('utf8').trim(), err: Buffer.concat(err).toString('utf8').trim() });
		});
		p.on('error', (e) => {
			clearTimeout(timer);
			resolve({ code: -1, out: '', err: String(e?.message ?? e) });
		});
	});
}

function log(o) {
	try {
		ensureDir(path.dirname(LOG));
		fs.appendFileSync(LOG, JSON.stringify({ at: Date.now(), ...o }) + '\n', 'utf8');
	} catch {}
}

// 共用的一段：把 UIA 树（当前前台窗口）读出来，按可见控件压成一层。
const UIA_HEAD = `
$ErrorActionPreference='Stop'
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class W32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int f,int dx,int dy,int d,int e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string n);
}
"@
function NoWindow(){
  $titles=@(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | Select-Object -ExpandProperty MainWindowTitle | Select-Object -First 6)
  if($titles.Count -gt 0){ return '现在没有窗口在前台（可能锁屏，或者都缩在任务栏）。开着的有：' + ($titles -join ' / ') + '；说个标题我把它提到前面' }
  return '现在一个窗口都没开（可能锁屏，或者全在后台）——先让我打开要用的那个'
}
# 2026-11-29：锁屏 / 切桌面时 GetForegroundWindow 会回 0，FromHandle(0) 直接抛 .NET 异常，
# 她连着撞了 3 次「hwnd 不能为 IntPtr.Zero」还看不懂。现在改成三级退：前台 → 焦点所在窗口 → 第一个有标题的窗口 → 说人话。
$h=[W32]::GetForegroundWindow()
$root=$null
$script:fallback=$false
if($h -ne [IntPtr]::Zero){ try{ $root=[System.Windows.Automation.AutomationElement]::FromHandle($h) }catch{ $root=$null } }
if($root -eq $null){
  try{
    $fe=[System.Windows.Automation.AutomationElement]::FocusedElement
    if($fe -ne $null){
      $tw=[System.Windows.Automation.TreeWalker]::ControlViewWalker
      $cur=$fe
      for($i=0;$i -lt 12;$i++){ $up=$tw.GetParent($cur); if($up -eq $null){break}; $cur=$up }
      if($cur -ne $null -and $cur.Current.ControlType.ProgrammaticName -eq 'ControlType.Window'){ $root=$cur; $script:fallback=$true }
    }
  }catch{}
}
if($root -eq $null){
  $wp=Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | Select-Object -First 1
  if($wp){ try{ $root=[System.Windows.Automation.AutomationElement]::FromHandle($wp.MainWindowHandle); $script:fallback=$true }catch{ $root=$null } }
}
if($root -eq $null){ [Console]::Error.WriteLine((NoWindow)); exit 3 }
$walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:rows=@()
`;

// 要动手（点/滚/打）时，窗口不在前台就不许动——不然坐标会落到别的窗口上
const FOCUS_GUARD = `
if($script:fallback -eq $true){ [Console]::Error.WriteLine('这一下要动手，但「' + [string]$root.Current.Name + '」不在前台——先用 focus 把它提到前面'); exit 3 }
`;

function uiaScript(depth = 2, max = 40) {
	return `${UIA_HEAD}
function Walk($el,$d){
  if($d -gt ${depth}){return}
  $c=$walker.GetFirstChild($el)
  while($c -ne $null){
    try{
      $r=$c.Current.BoundingRectangle
      $nm=$c.Current.Name
      if($c.Current.IsOffscreen -eq $false -and $r.Width -gt 4 -and $r.Height -gt 4 -and $nm -ne ''){
        $script:rows += [pscustomobject]@{ n=[string]$nm; t=[string]$c.Current.ControlType.ProgrammaticName.replace('ControlType.',''); x=[int]$r.X; y=[int]$r.Y; w=[int]$r.Width; h=[int]$r.Height }
      }
    }catch{}
    Walk $c ($d+1)
    $c=$walker.GetNextSibling($c)
  }
}
Walk $root 0
[pscustomobject]@{ title=[string]$root.Current.Name; proc=([string]$root.Current.ClassName); fallback=[bool]$script:fallback; rows=@($script:rows | Select-Object -First ${max}) } | ConvertTo-Json -Compress -Depth 4
`;
}

/** 前台窗口里能看见的控件（按名字找东西用）。整趟 ~200-400ms，不调模型。 */
export async function look({ depth = 2, max = 40 } = {}) {
	const t = Date.now();
	const r = await runPs(uiaScript(depth, max), { timeoutMs: 9000 });
	if (!r.out) return { ok: false, error: (r.err || 'UIA 没读出来').slice(0, 200), ms: Date.now() - t };
	let j = null;
	try {
		j = JSON.parse(r.out);
	} catch {
		return { ok: false, error: 'UIA 输出不是 JSON：' + r.out.slice(0, 120), ms: Date.now() - t };
	}
	const rows = Array.isArray(j.rows) ? j.rows : j.rows ? [j.rows] : [];
	return { ok: true, ms: Date.now() - t, title: String(j.title ?? ''), proc: String(j.proc ?? ''), fallback: j.fallback === true, rows };
}

/** 一眼说出他在干嘛——不调模型，就把标题和几个控件名串成人话。快。 */
export async function quickLook() {
	const l = await look({ depth: 2, max: 18 });
	if (!l.ok) return l;
	const names = [];
	for (const r of l.rows) {
		const n = String(r.n ?? '').trim();
		if (!n || n.length > 30) continue;
		if (names.includes(n)) continue;
		names.push(n);
		if (names.length >= 12) break;
	}
	const text = `前台是「${l.title || l.proc || '未知窗口'}」${l.fallback ? '（不在前台，可能缩在后台）' : ''}${names.length ? '，上面有：' + names.join(' / ') : ''}`;
	log({ kind: 'quick', title: l.title, fallback: l.fallback === true, ms: l.ms });
	return { ok: true, ms: l.ms, text, title: l.title, fallback: l.fallback === true, rows: l.rows.length };
}

/** 在控件里按名字找（包含匹配，忽略大小写）。 */
export async function find(name, { depth = 3, max = 120 } = {}) {
	const l = await look({ depth, max });
	if (!l.ok) return l;
	const key = String(name || '').toLowerCase();
	const hits = l.rows.filter((r) => String(r.n ?? '').toLowerCase().includes(key));
	log({ kind: 'find', name, hits: hits.length, title: l.title });
	return { ok: true, title: l.title, hits, total: l.rows.length };
}

async function clickAt(x, y) {
	const s = `${UIA_HEAD}${FOCUS_GUARD}
[W32]::SetCursorPos(${Math.round(x)},${Math.round(y)})
Start-Sleep -Milliseconds 40
[W32]::mouse_event(0x0002,0,0,0,0)
Start-Sleep -Milliseconds 30
[W32]::mouse_event(0x0004,0,0,0,0)
'ok'`;
	const r = await runPs(s, { timeoutMs: 9000 });
	return r.out.includes('ok') ? { ok: true } : { ok: false, error: (r.err || '点击没发出去').slice(0, 200) };
}

/** 按名字点一下（找到多个就点第一个，或者指定 index）。 */
export async function clickName(name, { index = 0 } = {}) {
	const f = await find(name);
	if (!f.ok) return f;
	if (!f.hits.length) return { ok: false, error: `屏幕上没有叫「${name}」的控件（这一窗共 ${f.total} 个）` };
	const el = f.hits[Math.min(index, f.hits.length - 1)];
	const r = await clickAt(Number(el.x) + Number(el.w) / 2, Number(el.y) + Number(el.h) / 2);
	log({ kind: 'click', name, index, el, ok: r.ok });
	return r.ok ? { ok: true, clicked: el.n, at: [el.x, el.y], size: [el.w, el.h] } : r;
}

/** 坐标点一下（没有名字的图、画布用）。 */
export async function clickAtPoint(x, y) {
	const r = await clickAt(x, y);
	log({ kind: 'click-point', x, y, ok: r.ok });
	return r;
}

/** 往下滚一屏。 */
export async function scroll(deltaY = -600) {
	const s = `${UIA_HEAD}${FOCUS_GUARD}
[W32]::SetCursorPos(600,400)
Start-Sleep -Milliseconds 30
[W32]::mouse_event(0x0800,0,0,${Math.round(deltaY)},0)
'ok'`;
	const r = await runPs(s, { timeoutMs: 9000 });
	log({ kind: 'scroll', deltaY, ok: r.out.includes('ok') });
	return r.out.includes('ok') ? { ok: true } : { ok: false, error: (r.err || '滚不动').slice(0, 160) };
}

/** 打字：先放剪贴板再 Ctrl+V（中文不会乱）。 */
export async function typeText(text) {
	const safe = String(text ?? '').replace(/`/g, '``').replace(/\$/g, '`$');
	const s = `${UIA_HEAD}${FOCUS_GUARD}
Set-Clipboard -Value '${safe}'
Start-Sleep -Milliseconds 80
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('^v')
'ok'`;
	const r = await runPs(s, { timeoutMs: 12000 });
	log({ kind: 'type', chars: String(text ?? '').length, ok: r.out.includes('ok') });
	return r.out.includes('ok') ? { ok: true, chars: String(text ?? '').length } : { ok: false, error: (r.err || '没打进去').slice(0, 200) };
}

const KEY_MAP = { enter: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}', backspace: '{BACKSPACE}', delete: '{DELETE}', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', space: ' ', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}' };

/** 按键 / 组合键：sendKey(['ctrl','s'])、sendKey(['enter'])。 */
export async function sendKey(keys) {
	const list = (Array.isArray(keys) ? keys : String(keys).split('+')).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
	if (!list.length) return { ok: false, error: '没说要按什么键' };
	const mods = { ctrl: '^', control: '^', alt: '%', shift: '+', win: '^{ESC}' };
	const mod = list.slice(0, -1).map((k) => mods[k] ?? '').join('');
	const last = list[list.length - 1];
	const key = KEY_MAP[last] ?? (last.length === 1 ? last : `{${last.toUpperCase()}}`);
	const expr = (mod + key).replace(/'/g, "''");
	const s = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${expr}')
'ok'`;
	const r = await runPs(s, { timeoutMs: 9000 });
	log({ kind: 'key', keys: list, ok: r.out.includes('ok') });
	return r.out.includes('ok') ? { ok: true, keys: list } : { ok: false, error: (r.err || '按键没发出去').slice(0, 160) };
}

/** 把一个窗口提到前台（按标题模糊找）。 */
export async function focusWindow(title) {
	const t = String(title ?? '').replace(/'/g, "''");
	const s = `${UIA_HEAD}
$procs = Get-Process | Where-Object { $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -like '*${t}*' } | Select-Object -First 1
if ($procs) { [W32]::SetForegroundWindow($procs.MainWindowHandle); "ok\t" + $procs.MainWindowTitle } else { "none" }`;
	const r = await runPs(s, { timeoutMs: 9000 });
	const line = r.out || '';
	if (line.startsWith('ok')) {
		const name = line.split('\t').slice(1).join('\t');
		log({ kind: 'focus', title: name });
		return { ok: true, title: name };
	}
	return { ok: false, error: `没找到标题里有「${title}」的窗口` };
}

/** 最近在桌面上做过什么（给她自己回想 / 给我查）。 */
export function recentActions(limit = 8) {
	try {
		if (!fs.existsSync(LOG)) return [];
		const lines = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean);
		return lines
			.slice(-limit)
			.reverse()
			.map((l) => {
				try {
					return JSON.parse(l);
				} catch {
					return null;
				}
			})
			.filter(Boolean);
	} catch {
		return [];
	}
}
