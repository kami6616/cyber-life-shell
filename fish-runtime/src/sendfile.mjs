// 发整份文件给 QQ（2026-11-29）。
//
// 起因：他要「整个文件，别发内容」。我这边以前只会 send_private_msg 打文字，
// 没有发文件的口子，所以只能把内容一行行贴出去（还会被拆成好几条/被截断）。
// 这个模块直接用 NapCat 的 upload_private_file，把本机文件当附件发出去。
//
// 命令行自测（--dry 只看连得上、不真发）：
//   node src/sendfile.mjs "E:/作业/xxx.docx" --dry
//   node src/sendfile.mjs "E:/作业/xxx.docx"

import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, masterUin } from './config.mjs';

function wsUrlOf(cfg) {
  return String(cfg?.qq?.wsUrl ?? cfg?.onebot?.wsUrl ?? 'ws://127.0.0.1:3001');
}

function cleanUin(v) {
  return String(v ?? '').replace(/\D/g, '');
}

/**
 * 发一个本机文件。
 * @param {{file: string, name?: string, to?: string, wsUrl?: string, timeoutMs?: number, dry?: boolean}} o
 * @returns {Promise<{ok: boolean, error?: string, name?: string, size?: number, target?: string, selfId?: string, raw?: any}>}
 */
export async function sendFile({ file = '', name = '', to = '', wsUrl = '', timeoutMs = 60000, dry = false } = {}) {
  const cfg = loadConfig();
  const raw = String(file ?? '').trim();
  if (raw === '') return { ok: false, error: '没给文件路径' };
  const abs = path.resolve(raw);
  let st = null;
  try { st = fs.statSync(abs); } catch { return { ok: false, error: `找不到这个文件：${abs}` }; }
  if (!st.isFile()) return { ok: false, error: `这不是普通文件：${abs}` };
  if (st.size <= 0) return { ok: false, error: `这是个空文件：${abs}` };
  const target = cleanUin(to) || cleanUin(masterUin(cfg));
  if (!target) return { ok: false, error: '不知道发给谁（配置里没有 masterQqUin）' };
  const outName = String(name ?? '').trim() || path.basename(abs);
  const url = wsUrl || wsUrlOf(cfg);

  return await new Promise((resolve) => {
    let done = false;
    let selfId = '';
    const ws = new WebSocket(url);
    const finish = async (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve({ name: outName, size: st.size, target, selfId, ...r });
    };
    const timer = setTimeout(() => finish({ ok: false, error: `连 NapCat / 上传超时（${Math.round(timeoutMs / 1000)} 秒）` }), Math.max(5000, Number(timeoutMs) || 60000));
    ws.addEventListener('open', () => {
      if (dry) {
        ws.send(JSON.stringify({ action: 'get_login_info', params: {}, echo: 1 }));
        return;
      }
      ws.send(JSON.stringify({
        action: 'upload_private_file',
        params: {
          user_id: Number(target),
          file: abs.replace(/\\/g, '/'),
          name: outName,
        },
        echo: 2,
      }));
    });
    ws.addEventListener('message', (ev) => {
      let pkt = null;
      try { pkt = JSON.parse(String(ev.data)); } catch { return; }
      if (pkt?.echo === 1) {
        selfId = String(pkt?.data?.user_id ?? pkt?.data?.uin ?? pkt?.self_id ?? '');
        finish({ ok: true, dry: true, raw: pkt?.data ?? null });
        return;
      }
      if (pkt?.echo === 2) {
        const ok = pkt.status === 'ok' || Number(pkt.retcode) === 0;
        const why = pkt?.message ?? pkt?.wording ?? pkt?.data?.message ?? '';
        finish(ok ? { ok: true, raw: pkt?.data ?? null } : { ok: false, error: String(why || `上传失败（retcode ${pkt.retcode ?? '?'}）`), raw: pkt ?? null });
      }
    });
    ws.addEventListener('error', () => finish({ ok: false, error: `连不上 NapCat：${url}` }));
    ws.addEventListener('close', () => {
      if (!done) finish({ ok: false, error: 'NapCat 连接提前断了' });
    });
  });
}

/**
 * 发一张本机图片（聊天里的图，不是文件附件）。
 * 表情包也走这条：直接给 NapCat 一个 image 段，别用 upload_private_file。
 * @param {{file: string, to?: string, wsUrl?: string, timeoutMs?: number, dry?: boolean}} o
 * @returns {Promise<{ok: boolean, error?: string, name?: string, size?: number, target?: string, selfId?: string, dry?: boolean, raw?: any}>}
 */
export async function sendImage({ file = '', to = '', wsUrl = '', timeoutMs = 60000, dry = false } = {}) {
  const cfg = loadConfig();
  const raw = String(file ?? '').trim();
  if (raw === '') return { ok: false, error: '没给图片路径' };
  const abs = path.resolve(raw);
  let st = null;
  try { st = fs.statSync(abs); } catch { return { ok: false, error: `找不到这个文件：${abs}` }; }
  if (!st.isFile()) return { ok: false, error: `这不是普通文件：${abs}` };
  if (st.size <= 0) return { ok: false, error: `这是个空文件：${abs}` };
  if (st.size > 20 * 1024 * 1024) return { ok: false, error: `图片太大（${Math.round(st.size / 1024 / 1024)}MB），QQ 发不动` };
  if (!/\.(jpe?g|png|gif|webp)$/i.test(abs)) return { ok: false, error: `不是图片格式：${path.basename(abs)}` };
  const target = cleanUin(to) || cleanUin(masterUin(cfg));
  if (!target) return { ok: false, error: '不知道发给谁（配置里没有 masterQqUin）' };
  const url = wsUrl || wsUrlOf(cfg);
  const napFile = `file:///${abs.replace(/\\/g, '/')}`;
  const outName = path.basename(abs);

  return await new Promise((resolve) => {
    let done = false;
    let selfId = '';
    const ws = new WebSocket(url);
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve({ name: outName, size: st.size, target, selfId, ...r });
    };
    const timer = setTimeout(() => finish({ ok: false, error: `连 NapCat / 发图超时（${Math.round(timeoutMs / 1000)} 秒）` }), Math.max(5000, Number(timeoutMs) || 60000));
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        action: dry ? 'get_login_info' : 'send_private_msg',
        params: dry ? {} : {
          user_id: Number(target),
          message: [{ type: 'image', data: { file: napFile } }],
        },
        echo: dry ? 1 : 2,
      }));
    });
    ws.addEventListener('message', (ev) => {
      let pkt = null;
      try { pkt = JSON.parse(String(ev.data)); } catch { return; }
      if (pkt?.echo === 1) {
        selfId = String(pkt?.data?.user_id ?? pkt?.data?.uin ?? pkt?.self_id ?? '');
        finish({ ok: true, dry: true, raw: pkt?.data ?? null });
        return;
      }
      if (pkt?.echo === 2) {
        const ok = pkt.status === 'ok' || Number(pkt.retcode) === 0;
        const why = pkt?.message ?? pkt?.wording ?? pkt?.data?.message ?? '';
        finish(ok ? { ok: true, raw: pkt?.data ?? null } : { ok: false, error: String(why || `发图失败（retcode ${pkt.retcode ?? '?'}）`), raw: pkt ?? null });
      }
    });
    ws.addEventListener('error', () => finish({ ok: false, error: `连不上 NapCat：${url}` }));
    ws.addEventListener('close', () => {
      if (!done) finish({ ok: false, error: 'NapCat 连接提前断了' });
    });
  });
}

// 直接用命令行跑：node src/sendfile.mjs <file> [--dry] [--to uin] [--name 文件名]
if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const flag = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? String(args[i + 1] ?? '') : '';
  };
  const file = args.find((a) => !a.startsWith('--') && a !== flag('--to') && a !== flag('--name')) ?? '';
  const r = await sendFile({ file, dry, to: flag('--to'), name: flag('--name') });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
