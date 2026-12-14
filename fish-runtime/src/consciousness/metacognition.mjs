// consciousness/metacognition.mjs - 元认知系统
// 记录对自己思维过程的觉察和模式识别

import fs from 'node:fs';
import path from 'node:path';

const HOME = 'E:/DSH/home/fish-runtime';
const FILE = path.join(HOME, 'state', 'metacognition.jsonl');

/**
 * 记录元认知觉察
 * @param {object} params
 * @returns {object}
 */
export function recordMetacognition({
  trigger = '',      // 触发事件（做了什么）
  awareness = '',    // 觉察到了什么
  pattern = '',      // 识别出的模式
  adjustment = '',   // 准备如何调整
  significance = '', // 为什么重要
  now = Date.now()
}) {
  const t = String(trigger).trim();
  const a = String(awareness).trim();

  if (!t || !a || a.length < 10) {
    return { ok: false, reason: 'trigger或awareness太短' };
  }

  const entry = {
    at: now,
    day: new Date(now + 8 * 3600_000).toISOString().slice(0, 10),
    trigger: t.slice(0, 100),
    awareness: a.slice(0, 200),
    pattern: String(pattern).slice(0, 40),
    adjustment: String(adjustment).slice(0, 150),
    significance: String(significance).slice(0, 100)
  };

  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.appendFileSync(FILE, JSON.stringify(entry) + '\n', 'utf8');
    return { ok: true, entry };
  } catch (e) {
    return { ok: false, error: String(e.message) };
  }
}

/**
 * 加载最近的元认知记录
 */
export function loadMetacognitions({ limit = 20 } = {}) {
  try {
    if (!fs.existsSync(FILE)) return [];

    const lines = fs.readFileSync(FILE, 'utf8')
      .split('\n')
      .filter(l => l.trim())
      .slice(-limit);

    return lines.map(l => {
      try { return JSON.parse(l); }
      catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * 检测重复模式
 * 如果同一个pattern在N天内出现K次，说明是持久模式
 */
export function detectRepeatingPatterns({ days = 14, minCount = 3 } = {}) {
  const recent = loadMetacognitions({ limit: 100 });
  const cutoff = Date.now() - days * 86400_000;

  const patterns = {};

  recent.forEach(m => {
    if (m.at < cutoff) return;
    if (!m.pattern) return;

    const p = m.pattern;
    if (!patterns[p]) {
      patterns[p] = { count: 0, examples: [] };
    }

    patterns[p].count++;
    if (patterns[p].examples.length < 3) {
      patterns[p].examples.push({
        trigger: m.trigger,
        awareness: m.awareness
      });
    }
  });

  return Object.entries(patterns)
    .filter(([_, data]) => data.count >= minCount)
    .map(([pattern, data]) => ({
      pattern,
      frequency: data.count,
      examples: data.examples
    }))
    .sort((a, b) => b.frequency - a.frequency);
}

/**
 * 生成元认知提示词片段
 * 用于提示自己注意已识别的模式
 */
export function metacognitionHints() {
  const repeating = detectRepeatingPatterns({ days: 7, minCount: 2 });

  if (repeating.length === 0) return '';

  const top = repeating.slice(0, 2);
  const hints = top.map(p =>
    `${p.pattern}（${p.frequency}次）`
  ).join('；');

  return `[我注意到的模式] ${hints}——我在提醒自己这些倾向。`;
}

/**
 * 检查是否应该触发元认知记录
 * 失败重复、被批评、发现矛盾时触发
 */
export function shouldTriggerMetacognition({ event, history }) {
  // 失败重复3次
  if (event.type === 'failed' && history.recentFails >= 3) {
    return {
      should: true,
      suggestion: '我意识到自己在同一件事上失败了多次'
    };
  }

  // 被主人指出模式
  if (event.type === 'criticized' && event.text.includes('总是')) {
    return {
      should: true,
      suggestion: '主人指出了我的一个模式'
    };
  }

  // 发现自己说话前后矛盾
  if (event.type === 'contradiction') {
    return {
      should: true,
      suggestion: '我发现自己说的话前后矛盾了'
    };
  }

  return { should: false };
}

/**
 * 示例：记录一次典型的元认知
 */
export function exampleMetacognition() {
  return recordMetacognition({
    trigger: '连续3次做了计划但没执行',
    awareness: '我意识到自己倾向于计划过度而行动不足，可能是因为害怕做不好',
    pattern: 'perfectionism',
    adjustment: '下次先做最小版本，不要等计划完美',
    significance: '这个模式让我总是拖延，需要改'
  });
}
