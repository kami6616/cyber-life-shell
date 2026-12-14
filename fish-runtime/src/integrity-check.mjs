// integrity-check.mjs - 言行一致性检查（2024-12-14）
//
// 问题来源：主人发的图中，她说"我去把它拉起来"但没动手、"活到嘴边自动接上了脑子没过一遍"。
// 这个模块做三件事：
// 1. 检查"说了要做"与"手上在做"是否一致
// 2. 检查承诺后是否及时开始行动
// 3. 检测重复违约模式

import { openDb as openMemory, releaseDb } from './memory.mjs';
import { openOwed } from './owed.mjs';
import { toolCallsSince } from './ledger.mjs';

/**
 * 检查"说了要做"与"手上在做"是否一致
 */
export function checkIntentionAction(st, now = Date.now()) {
  let db = null;
  try {
    db = openMemory({ write: false });
    const owed = openOwed(db, { limit: 3 });
    const doing = st?.doing;

    const issues = [];

    // 检查1: 有承诺但手上没动作
    if (owed.length > 0 && !doing) {
      for (const o of owed) {
        const idleMin = Math.round((now - o.created_at) / 60000);
        if (idleMin >= 3) {  // 承诺后3分钟还没开始
          issues.push({
            type: 'promise-idle',
            promise: o.text,
            owedId: o.id,
            idleMin,
            severity: idleMin >= 10 ? 'high' : 'medium'
          });
        }
      }
    }

    // 检查2: 说了"马上"但在做别的事
    if (owed.length > 0 && doing) {
      const urgent = owed.find(o => /马上|这就|立刻|现在就/.test(o.text));
      if (urgent) {
        const related = isRelated(urgent.text, doing.topic);
        if (!related) {
          const idleMin = Math.round((now - urgent.created_at) / 60000);
          issues.push({
            type: 'promise-mismatch',
            promise: urgent.text,
            owedId: urgent.id,
            actuallyDoing: doing.topic,
            doingKind: doing.kind,
            idleMin,
            severity: 'high'
          });
        }
      }
    }

    // 检查3: 重复违约模式（最近24小时内dropped的次数）
    const missedCount = countRecentMissed(db, { hours: 24 });
    if (missedCount >= 3) {
      issues.push({
        type: 'repeated-breach',
        count: missedCount,
        severity: 'critical',
        pattern: 'habitual-commitment-failure'
      });
    }

    // 检查4: 承诺后有没有真正调用工具（不只是saying，要有action）
    for (const o of owed) {
      const ageMin = Math.round((now - o.created_at) / 60000);
      if (ageMin >= 5 && o.attempts === 0) {
        // 承诺5分钟了，连一次尝试都没有
        const tools = toolCallsSince(o.created_at, { match: '' });
        if (tools.length === 0) {
          issues.push({
            type: 'promise-no-action',
            promise: o.text,
            owedId: o.id,
            idleMin: ageMin,
            severity: 'high'
          });
        }
      }
    }

    return issues;
  } catch (e) {
    return [];
  } finally {
    if (db) {
      try { releaseDb(db); } catch {}
    }
  }
}

/**
 * 判断承诺内容和正在做的事是否相关
 */
function isRelated(promiseText, doingTopic) {
  const p = String(promiseText || '').toLowerCase();
  const d = String(doingTopic || '').toLowerCase();

  if (!p || !d) return false;

  // 提取关键动作词
  const actions = extractActions(p);
  for (const act of actions) {
    if (d.includes(act)) return true;
  }

  // 检查关键名词重叠
  const pWords = p.match(/[一-龥]{2,}/g) || [];
  const dWords = d.match(/[一-龥]{2,}/g) || [];
  for (const pw of pWords) {
    for (const dw of dWords) {
      if (pw.includes(dw) || dw.includes(pw)) return true;
    }
  }

  return false;
}

function extractActions(text) {
  const matches = [];
  // 匹配"去/把/要/接/弄/看/听/发/写/改/试/查 + 宾语"
  const pattern = /(?:去|把|要|接|弄|看|听|发|写|改|试|查|拉|接|补)([^\s，。！？]{1,8})/g;
  let m;
  while ((m = pattern.exec(text)) !== null) {
    matches.push(m[1].trim());
  }
  return matches;
}

function countRecentMissed(db, { hours = 24 }) {
  const since = Date.now() - hours * 3600000;
  try {
    const r = db.prepare(
      "SELECT COUNT(*) as n FROM owed WHERE status='dropped' AND updated_at > ?"
    ).get(since);
    return Number(r?.n ?? 0);
  } catch {
    return 0;
  }
}

/**
 * 生成提示词片段
 */
export function integrityPrompt(issues) {
  if (!issues || issues.length === 0) return '';

  const lines = ['[我注意到的信号]'];

  for (const issue of issues) {
    if (issue.type === 'promise-idle') {
      lines.push(
        `• 我说过「${issue.promise.slice(0, 40)}」，${issue.idleMin} 分钟了，还没开始。`
      );
    }

    if (issue.type === 'promise-mismatch') {
      lines.push(
        `• 我说「${issue.promise.slice(0, 30)}」（${issue.idleMin}分钟前），但手上在做「${issue.actuallyDoing}」。`
      );
    }

    if (issue.type === 'promise-no-action') {
      lines.push(
        `• 我说「${issue.promise.slice(0, 40)}」${issue.idleMin}分钟了，连工具都没调——只说了，没动手。`
      );
    }

    if (issue.type === 'repeated-breach') {
      lines.push(
        `• 24小时内${issue.count}次说了没做。`
      );
    }
  }

  lines.push('');
  lines.push('这是信号。我自己判断：');
  lines.push('- 当时是真想做，还是嘴上随口一说？');
  lines.push('- 要不要停下来先把这件做掉？');
  lines.push('- 还是当时就不该答应？');

  return lines.join('\n');
}

/**
 * 检测惯性回应模式
 * 判断最近的回复是否有"脑子没过一遍就自动接上了"的迹象
 */
export function detectHabitualResponse(recentSaid = [], now = Date.now()) {
  if (!Array.isArray(recentSaid) || recentSaid.length < 3) {
    return { detected: false };
  }

  // 1. 检测高频快速回应词
  const quickPhrases = ['在看', '正在', '马上', '这就', '等我', '已经在', '刚'];
  const recent5 = recentSaid.slice(-5);
  const quickCount = recent5.filter(s =>
    quickPhrases.some(p => String(s).includes(p))
  ).length;

  // 2. 检测相同结构重复（"在X了" "正在X" 这种）
  const patterns = recent5.map(s => extractPattern(s));
  const repeatCount = countRepeatedPatterns(patterns);

  // 3. 检测"立即可用的答案"特征
  const lastSaid = String(recentSaid[recentSaid.length - 1] || '');
  const hasProgressWord = /在看|正在看|在做|正在做|看完了|弄好了|弄完了|这就去|马上就去|已经在/.test(lastSaid);

  if (quickCount >= 3 || (repeatCount >= 2 && hasProgressWord)) {
    return {
      detected: true,
      pattern: 'habitual-quick-response',
      evidence: {
        quickPhraseCount: quickCount,
        repeatedPatterns: repeatCount,
        lastSaid: lastSaid.slice(0, 30)
      },
      warning: "我注意到自己最近经常用'在看''正在''马上'这类词——可能在自动回答（惯性回应）"
    };
  }

  return { detected: false };
}

function extractPattern(text) {
  const s = String(text);
  if (/^.{0,2}(在|正在)[看做弄搞]/.test(s)) return 'ongoing';
  if (/(马上|这就|等我|立刻)/.test(s)) return 'immediate';
  if (/(完了|好了|成了)/.test(s)) return 'done';
  return 'other';
}

function countRepeatedPatterns(patterns) {
  if (patterns.length < 2) return 0;
  let count = 0;
  for (let i = 1; i < patterns.length; i++) {
    if (patterns[i] === patterns[i - 1] && patterns[i] !== 'other') {
      count++;
    }
  }
  return count;
}

/**
 * 惯性回应的提示词
 */
export function habitualResponsePrompt(detection) {
  if (!detection || !detection.detected) return '';

  return `
[回话模式]
我最近5次里有${detection.evidence.quickPhraseCount}次用了"在看/正在/马上"。

想起图里那句："活到嘴边自动接上了，脑子没真过一遍"。

停一下：我真在做这事吗？还是嘴上习惯这么说？
`.trim();
}
