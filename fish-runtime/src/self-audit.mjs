// 反思进化闭环核心引擎（2026-12-10 建）
// 闭环：主人教 → 她日常学 → 本地自动出对照卷（0 Token）→ 大模型自判「教了白教」→ 三层归因自修（心智/记忆/代码）→ preflight 10项门禁托底 → 下轮复验销账

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJson, writeJsonAtomic, dayStr, hhmm } from './io.mjs';
import { getLessonsSnapshot, captureMasterLesson } from './lessons.mjs';
import { computeRepeatErrorRate } from './evolution-guard.mjs';

const __RT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER_PATH = path.join(__RT, 'state', 'evolution-ledger.json');
const PATCH_BAK_DIR = path.join(__RT, 'state', 'self-patch-backups');
const LOGS_DIR = path.join(__RT, 'logs');
const PREFLIGHT_PATH = path.join(__RT, 'src', 'preflight.mjs');
const RESTART_FLAG = path.join(__RT, 'RESTART');

// 严禁自我修改的安全护栏文件（保障门禁、安全备份与基础配置不可被破坏）
const FORBIDDEN_PATCH_FILES = new Set([
  'src/preflight.mjs',
  'src/soulguard.mjs',
  'src/config.mjs',
  'src/self-audit.mjs',
]);

// 识别主人带「教导 / 期望 / 批评 / 纠偏 / 引用吐槽」意味的话
const TEACH_OR_CRITIQUE_RE = /(教|白教|学不会|没效果|以后|下回|不要|别再|别老|别每次|应该|不对|不行|没礼貌|流水账|人机|鱼八股|起茧子|重复|原封不动|逆来顺受|烂好人|光说不做|骗我|先答应|给反馈|没说完|串台|记混|报.*名字|词是根|用词|表情包|引用了大肥鱼说的)/;

function loadLedger() {
  const d = readJson(LEDGER_PATH, null);
  if (d && Array.isArray(d.items)) return d;
  return { items: [], updatedAt: Date.now() };
}

function saveLedger(d) {
  d.updatedAt = Date.now();
  // 最多保留 80 条历史进化记录
  if (d.items.length > 80) d.items = d.items.slice(-80);
  writeJsonAtomic(LEDGER_PATH, d);
}

/** 扫描近 24 小时 serve 日志里的异常出口/假进度/报错统计（纯本地 0 Token） */
function summarizeRecentSignals(now = Date.now()) {
  const days = [dayStr(now), dayStr(now - 86_400_000)];
  const stats = { rewordRescue: 0, fakeProgress: 0, claimBlocked: 0, failedReply: 0, ackFirst: 0, samples: [] };
  for (const d of days) {
    const fp = path.join(LOGS_DIR, `serve-${d}.log`);
    if (!fs.existsSync(fp)) continue;
    try {
      const lines = fs.readFileSync(fp, 'utf8').split(/\r?\n/);
      for (const l of lines) {
        if (l.includes('reword-rescue')) stats.rewordRescue += 1;
        if (l.includes('blocked-fake-progress')) stats.fakeProgress += 1;
        if (l.includes('blocked-fake-send')) {
          stats.claimBlocked += 1;
          if (stats.samples.length < 4) stats.samples.push(l.slice(0, 110));
        }
        if (l.includes('[没回上]')) stats.failedReply += 1;
        if (l.includes('[先应声]')) stats.ackFirst += 1;
      }
    } catch {}
  }
  return stats;
}

/**
 * 纯本地自动出卷（0 Token）：
 * 抽出最近 hours 小时内主人的教导/吐槽，并对照「教完之后我真实说出去的话」以及「上次自修待复验项」。
 */
export function buildAuditExam(db, { hours = 72, now = Date.now() } = {}) {
  const since = now - hours * 3600_000;
  const masterLines = [];
  const fishSent = [];

  try {
    const hRows = db.prepare(
      "SELECT at, text FROM humanline WHERE at >= ? AND (platform='qq' OR channel_id LIKE 'qq:%') ORDER BY at ASC"
    ).all(since);
    for (const r of hRows) {
      const txt = String(r.text || '').replace(/\s+/g, ' ').trim();
      if (txt.length >= 4 && TEACH_OR_CRITIQUE_RE.test(txt)) {
        masterLines.push({ at: Number(r.at || 0), text: txt.slice(0, 110) });
      }
    }
  } catch {}

  try {
    const bRows = db.prepare(
      "SELECT at, text FROM behavior_log WHERE at >= ? AND kind='sent' AND channel_id LIKE 'private:%' ORDER BY at ASC"
    ).all(since);
    for (const r of bRows) {
      const txt = String(r.text || '').replace(/\s+/g, ' ').trim();
      if (txt) fishSent.push({ at: Number(r.at || 0), text: txt.slice(0, 90) });
    }
  } catch {}

  // 跨时段去簇抽样：相隔 < 5 分钟的连续教育只保留最具信息量的几条，确保 72 小时内不同主题都能上卷（最多 8 条）
  const deduped = [];
  for (const m of masterLines) {
    const prev = deduped[deduped.length - 1];
    if (prev && (m.at - prev.at) < 5 * 60_000) {
      if (m.text.length > prev.text.length) deduped[deduped.length - 1] = m;
    } else {
      deduped.push(m);
    }
  }
  const picked = deduped.slice(-8);
  const examBlocks = [];
  for (let i = 0; i < picked.length; i += 1) {
    const m = picked[i];
    const after = fishSent.filter((f) => f.at > m.at + 60_000).slice(0, 3);
    const tStr = `${dayStr(m.at).slice(5)} ${hhmm(m.at)}`;
    const afterStr = after.length
      ? after.map((a) => `「${a.text}」`).join(' / ')
      : '（教完后暂无更晚的私聊发言样本）';
    examBlocks.push(`${i + 1}. [${tStr}] 主人教/评：${m.text}\n   → 之后我实际说过：${afterStr}`);
  }

  // 待复验的往期自修账本
  const ledger = loadLedger();
  const pending = ledger.items.filter((x) => x.status === 'pending_verify' || x.status === 'needs_deeper_fix').slice(-5);
  const pendingLines = pending.map((p) => {
    const afterFix = fishSent.filter((f) => f.at > Number(p.fixedAt || p.at || 0)).slice(-3);
    const ev = afterFix.length ? afterFix.map((a) => `「${a.text}」`).join(' / ') : '修复后尚无新对话样本';
    return `- [#${p.id}][${p.status === 'needs_deeper_fix' ? '上次没修彻底' : '待复验'}][${p.layer}层] 问题：${p.issue} ｜ 上次修法：${p.fixSummary}\n  修复后的新发言样本：${ev}`;
  });

  const sig = summarizeRecentSignals(now);
  const snap = getLessonsSnapshot();

  const out = [];
  out.push('=== 自我反思对照考卷（真实记录，非空想）===');
  if (pendingLines.length) {
    out.push('【一、先复验上次自修有没有真生效】');
    out.push(...pendingLines);
  }
  out.push('【二、近 72 小时主人的教导/批评 vs 我事后的实际表现】');
  if (examBlocks.length) {
    out.push(...examBlocks);
  } else {
    out.push('（近 72 小时内未检测到明显的批评或教导语句，可重点复盘表达自然度与主动性。）');
  }
  out.push(
    `【三、近 24 小时身体运行异常信号】AI味触发重说=${sig.rewordRescue}次｜假进度拦截=${sig.fakeProgress}次｜假发消息拦截=${sig.claimBlocked}次｜没回上=${sig.failedReply}次｜先应声=${sig.ackFirst}次`
  );
  if (sig.samples.length) {
    out.push('   异常样本：' + sig.samples.join(' ; '));
  }
  const rate = computeRepeatErrorRate(ledger.items);
  out.push(`【四、当前已内化的长期准则数】${snap.lessons.length} 条准则，${snap.vocab.length} 个词库词｜历史自修复发率=${rate.repeatErrorRate}（已复验通过 ${rate.verifiedOk} 项）。`);

  return {
    text: out.join('\n'),
    examCount: picked.length,
    pendingCount: pending.length,
    signals: sig,
  };
}

/** 记录一次自考结果或自修闭环账单 */
export function recordSelfAudit({
  action = 'record_fix',
  id = '',
  issue = '',
  layer = 'mind', // mind | memory | code
  rootCause = '',
  fixSummary = '',
  targetFile = '',
  passed = false,
  note = '',
  addLesson = '',
  now = Date.now(),
} = {}) {
  const ledger = loadLedger();

  if (addLesson && String(addLesson).trim()) {
    try { captureMasterLesson(String(addLesson).trim(), { now }); } catch {}
  }

  if (action === 'verify' && id) {
    const item = ledger.items.find((x) => String(x.id) === String(id));
    if (!item) return { ok: false, error: `找不到进化账单 #${id}` };
    item.verifiedAt = now;
    item.verifyNote = String(note || '').slice(0, 160);
    if (passed) {
      item.status = 'verified';
    } else {
      item.retries = Number(item.retries || 0) + 1;
      item.status = 'needs_deeper_fix';
    }
    saveLedger(ledger);
    return { ok: true, text: `账单 #${id} 已标记为 ${item.status}（${item.verifyNote || '已更新'}）`, item };
  }

  const cleanIssue = String(issue || '').trim().slice(0, 120);
  if (!cleanIssue) return { ok: false, error: '必须说明发现了什么问题（issue）' };
  const newId = 'ev_' + Date.now().toString(36).slice(-6);
  const entry = {
    id: newId,
    at: now,
    fixedAt: now,
    status: 'pending_verify',
    layer: ['mind', 'memory', 'code'].includes(layer) ? layer : 'mind',
    issue: cleanIssue,
    rootCause: String(rootCause || '').slice(0, 180),
    fixSummary: String(fixSummary || '').slice(0, 180),
    targetFile: String(targetFile || '').slice(0, 80),
    retries: 0,
  };
  ledger.items.push(entry);
  saveLedger(ledger);
  return { ok: true, text: `已记入进化账本 #${newId}（${entry.layer}层，待下轮反思复验）：${entry.issue}`, item: entry };
}

/** B 层自修：将确认过时/误导自己的旧记忆安全标为 superseded（保留追溯，不物理删库） */
export function supersedeStaleMemory(db, { memoryId, reason = '' } = {}) {
  const idNum = Number(memoryId);
  if (!Number.isInteger(idNum) || idNum <= 0) return { ok: false, error: 'memoryId 必须是正整数' };
  const row = db.prepare('SELECT id, kind, status, content FROM memory WHERE id = ?').get(idNum);
  if (!row) return { ok: false, error: `记忆 #${idNum} 不存在` };
  if (row.status === 'superseded') return { ok: true, text: `记忆 #${idNum} 之前已经是 superseded 了。` };
  db.prepare("UPDATE memory SET status='superseded', valid_to=? WHERE id=?").run(Date.now(), idNum);
  recordSelfAudit({
    action: 'record_fix',
    issue: `清理过时/干扰记忆 #${idNum}`,
    layer: 'memory',
    rootCause: reason || '旧记忆过期并误导当下行为',
    fixSummary: `将 memory #${idNum}（${String(row.content || '').slice(0, 40)}）标记为 superseded`,
  });
  return { ok: true, text: `已把过时记忆 #${idNum} 标记为 superseded，不会再干扰我了。原内容：${String(row.content || '').slice(0, 60)}` };
}

/**
 * C 层安全自修引擎：
 * 只允许改 fish-runtime 下的 src/*.mjs 和 prompts/*.md（排除护栏文件）；
 * 改前自动备份 → 精准替换 → 强制跑 preflight.mjs 10项全仓门禁 → 通过则生效并写账本，失败则毫秒级自动回滚！
 */
export function safePatchRuntimeFile({ relPath = '', find = '', replace = '', reason = '', triggerRestart = false } = {}) {
  const normRel = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (!/^(src\/[a-zA-Z0-9._-]+\.mjs|prompts\/[a-zA-Z0-9._-]+\.md)$/.test(normRel)) {
    return { ok: false, error: `只允许安全自修 src/*.mjs 或 prompts/*.md，拒绝路径：${normRel}` };
  }
  if (FORBIDDEN_PATCH_FILES.has(normRel)) {
    return { ok: false, error: `${normRel} 属于安全护栏核心文件，禁止自我修改。` };
  }
  if (!find || String(find).length < 4) {
    return { ok: false, error: 'find 片段过短或为空，请提供能唯一命中的原文片段。' };
  }

  const absPath = path.resolve(__RT, normRel);
  if (!absPath.startsWith(__RT) || !fs.existsSync(absPath)) {
    return { ok: false, error: `目标文件不存在：${normRel}` };
  }

  const orig = fs.readFileSync(absPath, 'utf8');
  const firstIdx = orig.indexOf(find);
  if (firstIdx < 0) {
    return { ok: false, error: `在 ${normRel} 中未找到完全匹配的 find 原文片段。` };
  }
  if (orig.indexOf(find, firstIdx + find.length) >= 0) {
    return { ok: false, error: `find 片段在 ${normRel} 中命中了多处，请多带几行上下文保证唯一匹配。` };
  }

  // 1. 自动写安全备份
  fs.mkdirSync(PATCH_BAK_DIR, { recursive: true });
  const bakName = `${normRel.replace(/\//g, '__')}.${Date.now()}.bak`;
  const bakPath = path.join(PATCH_BAK_DIR, bakName);
  fs.writeFileSync(bakPath, orig, 'utf8');

  // 2. 应用补丁
  const next = orig.slice(0, firstIdx) + String(replace ?? '') + orig.slice(firstIdx + find.length);
  fs.writeFileSync(absPath, next, 'utf8');

  // 3. 强制运行 preflight.mjs 10 项全仓门禁验收
  let gateOut = '';
  let gateOk = false;
  try {
    gateOut = execFileSync(process.execPath, [PREFLIGHT_PATH], {
      cwd: __RT,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    gateOk = true;
  } catch (e) {
    gateOut = String(e?.stdout || '') + '\n' + String(e?.stderr || e?.message || '');
    gateOk = false;
  }

  if (!gateOk) {
    // 门禁未通过 → 立即自动回滚原文件，保障进程绝对安全
    fs.writeFileSync(absPath, orig, 'utf8');
    return {
      ok: false,
      rolledBack: true,
      error: `安全门禁 preflight.mjs 未通过，已自动回滚 ${normRel}！门禁报告：${gateOut.trim().slice(-400)}`,
    };
  }

  // 4. 门禁全绿 → 记入进化账本
  const rec = recordSelfAudit({
    action: 'record_fix',
    issue: reason || `自修 ${normRel}`,
    layer: 'code',
    rootCause: reason || `反思审计定位到 ${normRel} 逻辑缺口`,
    fixSummary: `已安全自修 ${normRel} 并通过 preflight 10/10 门禁（备份：${bakName}）`,
    targetFile: normRel,
  });

  if (triggerRestart) {
    try { fs.writeFileSync(RESTART_FLAG, `self-patch:${normRel}:${Date.now()}`, 'utf8'); } catch {}
  }

  return {
    ok: true,
    text: `自修成功并通过 preflight 10/10 门禁！文件：${normRel}，备份：${bakName}，进化账单：#${rec.item?.id || '?'}${triggerRestart ? '（已触发平滑重启生效）' : ''}`,
    backup: bakPath,
    ledgerId: rec.item?.id || '',
  };
}

export function getEvolutionSnapshot() {
  return loadLedger();
}
