const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 她的嗓子，第二档：会唱歌。
//
// 2026-12-07 主人在窗外看她唱歌听得有点上头，说「补，补完把工具给她」。
// 链路：B站 找歌 → 抽一段音轨 → demucs 把伴奏和干声掰开 → seed-vc 把干声换成她的音色
//       → 再把伴奏垫回去 → 发给他听。
//
// 几个踩出来的坑，别再踩：
//  1. 参考音频只有前 25 秒有用（inference.py:280 ref_audio[:sr*25]），所以参考稿固定用
//     voice-samples/xiaoyu-ref-25s-curated.wav（六句语气不同的日常话，23 秒）。
//  2. 降调一定出鸭子音——seed-vc 只挪 F0 曲线、不动共振峰，腔体不变。
//     所以不做整首移调；只在 inference.py 里做两端的 F0 软压缩（--f0-compress）。
//  3. demucs 每次启动都会去 huggingface 找 yaml，墙内必超时、重试 5 次才落盘，
//     退出码还是 1（但文件是好的）。加 HF_HUB_OFFLINE=1 之后 12 秒干净跑完、exit 0。
//  4. seed-vc 的 --output 是目录不是文件。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME, logLine } from './config.mjs';

const FFMPEG = (process.env.FFMPEG_PATH || 'ffmpeg');
const PKG = (__CYBER_RT + '/src/vendor');
const SVC = (__CYBER_HOME + '/free-work/seed-vc');
const PY = path.join(SVC, '.venv', 'Scripts', 'python.exe');
// 2026-12-07 定参考（主人选的 B）：以后每首歌都用这份当她的音色。
const REF = (__CYBER_HOME + '/free-work/voice-samples/xiaoyu-ref-clean12s.wav');const TRAINED_DIR = path.join(SVC, 'runs', 'xiaoyu-f0-44k');
const TRAINED_CKPT = path.join(TRAINED_DIR, 'ft_model.pth');
const TRAINED_CFG = path.join(TRAINED_DIR, 'config_dit_mel_seed_uvit_whisper_base_f0_44k.yml');
const OUTDIR = path.join(HOME, 'fish-runtime', 'tmp', 'sing');

// 2026-12-07 第二次调音：主人说「只有雨爱那种特高音降一点，别把调磨平；低音太夹像鸭子」。
// 所以这里只做**两端软压缩**（inference.py --f0-compress）：参考带内 1:1 不动，
// 只有高过她 p95、低过她 p5 的音，斜率才被收一点。不做整首平移。
export const SING = {
  maxSeconds: 45, minSeconds: 12, defaultStart: 35, steps: 30, cfgRate: 0.85,
  f0Compress: true,
  f0High: 0.8,      // 高音端斜率：越大压得越少（0.8 = 几乎不压，只拦极少数特高音）
  f0Low: 0.5,       // 低音端斜率：越小抬得越多（0.5 = 低下去的部分只留一半，等于把下限托到 ~162Hz）
  f0Margin: 2.0,    // 高音膝点再往外推 2 个半音（约 499Hz 以上才动）
  f0MarginLow: 0.0, // 低音膝点 = 她说话的最低音（约 181Hz），开口的鸭子音直接托住
  useTrained: true, // 微调模型存在就用，不在就自动回落零样本
  // 2026-12-07 第三次调音：主人说「可以再抬高点整体音调」。用 seed-vc 自带的半音平移，
  // 不改前面那套两端软压缩——压缩管「太低托住/太高收一点」，平移管「整首抬起来」。
  semiShift: 2,     // 整体升几个半音（2 = 一个全音）
};

function run(cmd, args, { cwd = '', env = null, timeoutMs = 240000 } = {}) {  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const p = spawn(cmd, args, { windowsHide: true, cwd: cwd || undefined, env: env ? { ...process.env, ...env } : process.env });
    const timer = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, out, err });
    };
    p.stdout?.on('data', (d) => { out += String(d); });
    p.stderr?.on('data', (d) => { err += String(d); });
    p.on('close', (code) => finish(code));
    p.on('error', (e) => { err += String(e?.message ?? e); finish(-1); });
  });
}

/** 用 ffmpeg volumedetect 量一段音频的平均电平（dB），给伴奏配音量用。 */
async function meanDb(p) {
  const r = await run(FFMPEG, ['-hide_banner', '-i', p, '-af', 'volumedetect', '-f', 'null', '-'], { timeoutMs: 60000 });
  const m = String(r.err).match(/mean_volume:\s*(-?[\d.]+)/);
  return m ? Number(m[1]) : null;
}

function pickBV(s) {
  const m = String(s ?? '').match(/BV[0-9A-Za-z]{9,}/);
  return m ? m[0] : '';
}

async function biliClient(log) {
  const mod = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
  const BiliClient = mod.BiliClient ?? mod.default;
  return new BiliClient({ log });
}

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

function firstWav(dir) {
  try {
    const hit = fs.readdirSync(dir).filter((f) => /\.wav$/i.test(f)).sort();
    return hit.length ? path.join(dir, hit[0]) : '';
  } catch { return ''; }
}

/**
 * 唱一段。
 * @param {{song?: string, start?: number, seconds?: number, semiShift?: number, log?: Function}} o
 * @returns {Promise<{ok:boolean, file?:string, title?:string, bvid?:string, seconds?:number, error?:string}>}
 */
export async function singSong({ song = '', start = SING.defaultStart, seconds = SING.maxSeconds, semiShift = SING.semiShift, ref = REF, log = () => {} } = {}) {
  const q = String(song ?? '').trim();
  if (q === '') return { ok: false, error: '没给歌名' };
  if (!fs.existsSync(PY)) return { ok: false, error: '唱歌的环境不在（seed-vc 的 venv 找不到）' };
  const REFUSE = String(ref || REF);
  if (!fs.existsSync(REFUSE)) return { ok: false, error: '我的参考声不在（voice-samples 里那份找不到了）' };

  const secs = Math.max(SING.minSeconds, Math.min(SING.maxSeconds, Number(seconds) || SING.maxSeconds));
  let from = Math.max(0, Number(start) || SING.defaultStart);
  const stamp = Date.now().toString(36);
  const work = path.join(OUTDIR, stamp);
  fs.mkdirSync(work, { recursive: true });

  // ── 1. 找歌 ────────────────────────────────────────────────
  const client = await biliClient((m) => log('[bili] ' + m));
  let bvid = pickBV(q);
  let title = '';
  if (bvid) {
    const info = await client.view(bvid).catch(() => null);
    if (!info) return { ok: false, error: '这个 BV 号拿不到信息：' + bvid };
    title = String(info.title ?? '').slice(0, 40);
  } else {
    const hits = await client.search(q, 5).catch(() => []);
    if (!Array.isArray(hits) || !hits.length) return { ok: false, error: 'B站 上没搜到「' + q + '」' };
    // 搜出来的第一条常常是「翻唱/合集」，优先挑看起来像原曲音源的
    const rank = (h) => {
      const t = String(h.title ?? '');
      let n = 0;
      if (/伴奏|纯音乐|卡拉/.test(t)) n -= 2;
      if (/翻唱|合集|混剪|反应|reaction/i.test(t)) n -= 3;
      if (/无损|原唱|完整版/.test(t)) n += 1;
      return n;
    };
    const best = hits.slice().sort((a, b) => rank(b) - rank(a))[0];
    bvid = String(best.bvid);
    title = String(best.title ?? '').slice(0, 40);
  }
  log('[sing] 选了 ' + bvid + ' 《' + title + '》');

  const pages = await client.call('api', '/x/player/pagelist', { params: { bvid } }).catch(() => null);
  const cid = Number(pages?.data?.[0]?.cid ?? 0);
  if (!cid) return { ok: false, error: '拿不到这条视频的 cid' };
  const audioUrl = await audioUrlOf(client, bvid, cid);
  if (audioUrl === '') return { ok: false, error: '这条拿不到音轨地址（可能要大会员）' };

  // ── 2. 抽一段原音（44100 单声道，别用 video-audio 那个 16k）──────
  // 探针：先量一下这首歌到底多长，免得 from 填太大切出个空文件（demucs 会直接 assert 掉）
  const src = path.join(work, 'src.wav');
  const grab = async (ss) => {
    const r0 = await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(ss), '-t', String(secs),
      '-user_agent', 'Mozilla/5.0', '-referer', 'https://www.bilibili.com/', '-i', audioUrl,
      '-vn', '-ar', '44100', '-ac', '1', src], { timeoutMs: 120000 });
    if (r0.code !== 0 || !fs.existsSync(src)) return { ok: false, err: r0.err };
    const got = await run(FFMPEG.replace(/ffmpeg\.exe$/i, 'ffprobe.exe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', src], { timeoutMs: 20000 });
    const dur = Number(String(got.out).trim()) || 0;
    return { ok: true, dur, err: '' };
  };
  let g = await grab(from);
  // 从 35 秒切出来不到 6 秒，说明这首歌短/前奏长，退回从头切
  if (!g.ok || g.dur < 6) {
    try { fs.unlinkSync(src); } catch {}
    g = await grab(0);
    if (g.ok) from = 0;
  }
  if (!g.ok) return { ok: false, error: '抽音轨没成：' + String(g.err || '').slice(0, 120) };
  if (g.dur < 4) return { ok: false, error: '这条音轨太短或者没声音（只有 ' + g.dur.toFixed(1) + ' 秒），换一首吧' };

  // ── 3. 掰开伴奏和干声 ──────────────────────────────────────
  const stemDir = path.join(work, 'stem');
  const dm = await run(PY, ['-m', 'demucs', '--two-stems=vocals', '-n', 'htdemucs', '-o', stemDir, src], {
    cwd: SVC, timeoutMs: 180000,
    // 离线：否则 demucs 会去 huggingface 找 yaml，墙内必超时，白等两分钟
    env: { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
  });
  const cutDir = path.join(stemDir, 'htdemucs', path.basename(src, '.wav'));
  const vocals = path.join(cutDir, 'vocals.wav');
  const backing = path.join(cutDir, 'no_vocals.wav');
  if (!fs.existsSync(vocals)) return { ok: false, error: '人声没分出来：' + (dm.err || '').slice(-140) };

  // ── 4. 换成她的音色 ────────────────────────────────────────
  // 有微调模型（runs/xiaoyu-f0-44k/ft_model.pth）就用它；文件被删了自动回落零样本，
  // 不能因为一次实验失败就让她唱不出歌。
  const vcOut = path.join(work, 'vc');
  const trained = SING.useTrained && fs.existsSync(TRAINED_CKPT) && fs.existsSync(TRAINED_CFG);
  const vcArgs = ['inference.py', '--source', vocals.replace(/\\/g, '/'), '--target', REFUSE.replace(/\\/g, '/'),
    '--output', vcOut.replace(/\\/g, '/'), '--diffusion-steps', String(SING.steps),
    '--inference-cfg-rate', String(SING.cfgRate),
    '--f0-condition', 'True', '--fp16', 'True'];
  if (SING.f0Compress) {
    vcArgs.push('--f0-compress', 'True',
      '--f0-compress-strength', String(SING.f0High),
      '--f0-compress-strength-low', String(SING.f0Low),
      '--f0-compress-margin', String(SING.f0Margin),
      '--f0-compress-margin-low', String(SING.f0MarginLow));
  }
  if (trained) vcArgs.push('--checkpoint', TRAINED_CKPT.replace(/\\/g, '/'), '--config', TRAINED_CFG.replace(/\\/g, '/'));
  const __semi = Math.round(Number(semiShift) || 0);
  if (__semi) vcArgs.push('--semi-tone-shift', String(__semi));
  const vc = await run(PY, vcArgs, {
    cwd: SVC, timeoutMs: 420000,
    env: { HF_ENDPOINT: 'https://hf-mirror.com', HF_HOME: path.join(SVC, 'checkpoints', 'hf_home') },
  });
  const sung = firstWav(vcOut);
  if (!sung) return { ok: false, error: '没转成：' + (vc.out + vc.err).slice(-160) };
  const rtf = (vc.out.match(/RTF:\s*([\d.]+)/) || [])[1] || '';
  const f0c = (vc.out.match(/\[f0c\].*/) || [''])[0].trim();

  // ── 5. 垫回伴奏 + 转 mp3 ────────────────────────────────────
  const mp3 = path.join(work, 'sing-' + stamp + '.mp3');
  // 伴奏音量按电平自动配：让人声比伴奏高约 6dB（主人 2026-12-07：伴奏太大）。
  // 每首歌的伴奏本来就有响有轻，固定系数总会有一头不合适。
  let __bgDb = null;
  if (fs.existsSync(backing)) {
    const __vc = await meanDb(sung);
    const __bg = await meanDb(backing);
    if (__vc != null && __bg != null) __bgDb = Math.max(-24, Math.min(0, (__vc - 6) - __bg));
  }
  const mixArgs = fs.existsSync(backing)
    ? ['-y', '-hide_banner', '-loglevel', 'error', '-i', sung, '-i', backing,
      '-filter_complex', '[0:a]aresample=44100,volume=1.0[a0];' + (__bgDb != null ? `[1:a]aresample=44100,volume=${__bgDb.toFixed(1)}dB[a1];` : '[1:a]aresample=44100,volume=0.55[a1];') + '[a0][a1]amix=inputs=2:duration=shortest:normalize=0[out]',
      '-map', '[out]', '-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-q:a', '3', mp3]
    : ['-y', '-hide_banner', '-loglevel', 'error', '-i', sung, '-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-q:a', '3', mp3];
  const mx = await run(FFMPEG, mixArgs, { timeoutMs: 120000 });
  if (mx.code !== 0 || !fs.existsSync(mp3)) {
    // 混音失败就退回只发人声，别让整件事白跑
    const solo = path.join(work, 'sing-' + stamp + '-solo.mp3');
    const s2 = await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', sung, '-ar', '44100', '-ac', '1', '-c:a', 'libmp3lame', '-q:a', '3', solo], { timeoutMs: 120000 });
    if (s2.code !== 0 || !fs.existsSync(solo)) return { ok: false, error: '转 mp3 没成：' + (mx.err || s2.err || '').slice(0, 120) };
    const kb1 = Math.round(fs.statSync(solo).size / 1024);
    logLine({ mode: 'sing', ok: true, bvid, title, seconds: secs, from, kb: kb1, rtf, mixed: false, model: trained ? 'ft' : 'zero', f0c, file: solo.replace(/\\/g, '/') });
    return { ok: true, file: solo.replace(/\\/g, '/'), title, bvid, seconds: secs, kb: kb1, rtf, mixed: false };
  }

  const kb = Math.round(fs.statSync(mp3).size / 1024);
  logLine({ mode: 'sing', ok: true, bvid, title, seconds: secs, from, kb, rtf, mixed: true, model: trained ? 'ft' : 'zero', ref: path.basename(REFUSE), semi: __semi, bgDb: __bgDb, f0c, file: mp3.replace(/\\/g, '/') });
  log('[sing] 好了 ' + kb + 'KB RTF ' + rtf);
  return { ok: true, file: mp3.replace(/\\/g, '/'), title, bvid, seconds: secs, kb, rtf, mixed: true };
}
