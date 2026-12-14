// 语言表达精修（纯本地 0 Token）：
// 1. 实体占位保护（代码块 / 行内代码 / URL / Windows路径 / Markdown图片），洗完原样还原
// 2. 句首舞台旁白结构兜底 + 伪工具调用念白拦截 + 空标点泡拦截
// 3. 统一口语留白口径（只去硬书面逻辑词，不误删正常口语连接词）
// 4. 低频说话习惯事实画像（state/speech-style.json，纯本地统计，不写台词模板）

import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const STYLE_FILE = path.join(RUNTIME_ROOT, 'state', 'speech-style.json');

const PROTECT_PATTERNS = [
  /```[\s\S]*?```/g,
  /`[^`\n]+`/g,
  /!\[[^\]]*\]\([^)]+\)/g,
  /\[[^\]]+\]\([^)]+\)/g,
  /https?:\/\/[^\s，。；、）】》,]+/g,
  /[A-Za-z]:[\\/][^\s，。；、）】》,]+/g,
];

const PH_OPEN = '\u0000';
const PH_CLOSE = '\u0001';
const PH_RE = /\u0000(\d+)\u0001/g;

// 伪工具调用念白：（调用 xxx：...）或（正在调用 xxx...）
const FAKE_TOOL_CALL_RE = /[（(\[【]\s*(?:正在)?(?:调用|使用|执行|call|invoke|run)\s*[a-zA-Z0-9_.-]{2,32}(?:[：:，,\s][^)）\]】]{0,80})?[)）\]】]/gi;

// 句首/泡首舞台旁白结构兜底：2~42字且含动作助词，排除时间与正常解释说明
const LEADING_STAGE_RE = /(?:^|\n)\s*[（(]([^（）()\n]{2,42})[）)]/g;
const ACTION_ASPECT_RE = /(?:着|了|一下|一口|一声|地)/;
const SAFE_EXPLAIN_RE = /(?:大概|左右|几点|点半|分钟|小时|元|块|不是|其实|比如|例如|就是|意思|简称|今天|明天|后天|昨天|上午|下午|中午|晚上|早上|周[一二三四五六日天]|[0-9０-９])/;

// 仅剩标点/引号/空白的空泡
const MARK_ONLY_RE = /^[\s\u3000“”"'‘’「」『』（）()\[\]【】{}<>…—\-~～,，.。!！?？:：;；、·|/\\*#=+_]+$/;

export function protectEntities(text) {
  const slots = [];
  let s = String(text ?? '');
  for (const pat of PROTECT_PATTERNS) {
    s = s.replace(pat, (m) => {
      let token = m;
      let tail = '';
      if (/^https?:\/\//i.test(token)) {
        const trimmed = token.replace(/[！!～~。，,]+$/, '');
        tail = token.slice(trimmed.length);
        token = trimmed;
      }
      const idx = slots.length;
      slots.push(token);
      return `${PH_OPEN}${idx}${PH_CLOSE}${tail}`;
    });
  }
  return { text: s, slots };
}

export function restoreEntities(text, slots = []) {
  if (!slots || !slots.length) return String(text ?? '');
  return String(text ?? '').replace(PH_RE, (m, i) => {
    const idx = Number(i);
    return idx >= 0 && idx < slots.length ? slots[idx] : m;
  });
}

export function stripStageAndFakeCalls(text) {
  let s = String(text ?? '');
  if (!s.trim()) return '';
  s = s.replace(FAKE_TOOL_CALL_RE, '');
  s = s.replace(LEADING_STAGE_RE, (full, body) => {
    const b = String(body || '').trim();
    if (!b) return '';
    if (SAFE_EXPLAIN_RE.test(b)) return full;
    if (ACTION_ASPECT_RE.test(b)) return '';
    return full;
  });
  return s.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function isEmptyMarkBubble(text) {
  const s = String(text ?? '').trim();
  if (!s) return true;
  return MARK_ONLY_RE.test(s);
}

/**
 * 纯本地统计说话习惯事实画像（不写台词模板，只记客观习惯）
 */
export function summarizeLocalStyle(texts = [], { save = false, stylePath = STYLE_FILE } = {}) {
  const list = (Array.isArray(texts) ? texts : []).map((x) => String(x || '').trim()).filter((x) => x.length >= 2);
  if (list.length < 3) return null;

  const avgLen = list.reduce((acc, x) => acc + [...x].length, 0) / list.length;
  const lenLabel = avgLen <= 14 ? '短' : avgLen <= 32 ? '中' : '长';
  const periodRate = list.filter((x) => x.includes('。')).length / list.length;
  const tildeRate = list.filter((x) => /[～~]/.test(x)).length / list.length;
  const punctHabit = periodRate < 0.15 ? '少用句号，多用逗号或直接断句' : '正常使用句号';
  const toneNote = tildeRate >= 0.2 ? '偶尔带轻尾音，整体口语自然' : '平实直接、口语化';

  const profile = {
    avgLen: Number(avgLen.toFixed(1)),
    lenLabel,
    punctHabit,
    toneNote,
    sampleCount: list.length,
    updatedAt: Date.now(),
  };

  if (save) {
    try {
      fs.mkdirSync(path.dirname(stylePath), { recursive: true });
      fs.writeFileSync(stylePath, JSON.stringify(profile, null, 2), 'utf8');
    } catch {}
  }
  return profile;
}
