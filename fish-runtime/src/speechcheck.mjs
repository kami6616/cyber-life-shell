// 出口前的最后一层检查（2026-12-03 建，2026-12-04 补「鱼八股」）
// 主人：「发消息前再加一层检查，根据我教你说话的规矩」「还有用词，逻辑词，解释」。
// 12-04 他看完又说：「检查这层有没有做到位，现在说话还是说鱼八股，帮她落实」——
// 所以这层不只查标点：八股要真改，不是记个 issue 放过去。
// 纯本地规则，不叫模型、不花钱、不联网。
//
// 形状四样：句号 / 方括号 / 斜杠 / 逻辑词
// 八股四样：开头应声 / 认怂口癖 / 不是…是… / 解释尾巴（真改写在 bagu.mjs）
// 另外两条：气泡最多 4 条、单条超过 60 字在逗号处断开
import { applyBagu } from './bagu.mjs';
import { isEmptyMarkBubble } from './speech-polish.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_ROOT } from './root.mjs';

const MAX_BUBBLES = 3;
const MAX_LEN = 36;

// 基础种子词表 + 动态演化文件 state/speech-prefs.json（主人新教的禁忌词或她自己复盘发现的新口癖可随时写入生效）
const BASE_LOGIC_WORDS = ['因此', '虽然', '尽管', '总之', '甚至', '一方面', '另一方面', '与此同时', '综上所述', '总的来说'];
const PREFS_FILE = path.join(RUNTIME_ROOT, 'state', 'speech-prefs.json');
function loadDynamicSpeechPrefs() {
  try {
    if (!fs.existsSync(PREFS_FILE)) return { extraLogic: [], extraAwkward: [] };
    const j = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'));
    return {
      extraLogic: Array.isArray(j?.extraLogic) ? j.extraLogic.filter(Boolean) : [],
      extraAwkward: Array.isArray(j?.extraAwkward) ? j.extraAwkward.filter(Boolean) : [],
    };
  } catch { return { extraLogic: [], extraAwkward: [] }; }
}
const LOGIC_WORDS = [...new Set([...BASE_LOGIC_WORDS, ...loadDynamicSpeechPrefs().extraLogic])];
// 只标不改的：正常口语连接词，删了反而假
const SOFT_WORDS = ['但是', '因为', '所以', '不过', '其实', '而且', '并且', '说实话', '换句话说', '也就是说'];

// 2026-12-04 拿 1234 条真发出去的私聊量过：
//   「十分」4 条全是「十分钟」，「着手」2 条都在「接着手动试」里 ——
//   所以不做「书面词替换」，只把硬逻辑词删掉，其余留着标。
// 换个法子：技术汇报腔。这些词一出现，那一条就变成工作汇报，不是说话。
// 只标不改（改不了 —— 删掉词整句就散了），但标出来进日志，好回头看是不是又犯了。
const REPORT_WORDS = ['日志', '端口', '插件', '进程', '接口', '报错', '配置', '状态码', '代码里', '函数', '参数', '缓存', '部署', '重启'];

// 2026-12-06 + 2026-12-10：出口别扭的「鱼八股」、退让复读口癖与编造假物理环境流水账
// 命中直接触发 aiSmellScore >= 4 交由轻 rewordLine 自然重说，绝不生硬删词把句子删残
const YUBAGU_AWKWARD_RE = /(我守着你|守着你|在这儿?守着|一直守着|接住话|接住这话|接住你|没接住|接得住|攒着|攒下|攒了一|攒到|心里硌|硌着|硌一下|硌得慌|我认(?!错|识|真|得|为|出|准|清)了?|放锅里|这一拍|下一拍|我兜里|尾巴拍地|尾巴.{0,4}停不下来|尾巴就摇得|蹲这儿听你喘气|我陪你蹲着|心情不错就好|心里不堵就好|坐着还是躺着|懒得跟你计较|反正是你养的|笨蛋就笨蛋吧|你说的是这个吧)/;
const FAKE_ENV_RE = /(楼下.{0,6}挪车|倒车雷达.{0,8}声|冰箱.{0,8}(低低|响|声音|嗡嗡))/;

// 近期已发送短句环形缓存（纯内存 0ms，防同一句套话在短时间内反复说）
const RECENT_PHRASES = [];
const MAX_RECENT_PHRASES = 40;

export function rememberOutgoing(texts) {
  const arr = Array.isArray(texts) ? texts : [texts];
  for (const raw of arr) {
    const norm = String(raw || '').replace(/[\s，,。.！!？?~～…]+/g, '').trim();
    if (norm.length >= 6 && norm.length <= 36) {
      RECENT_PHRASES.push(norm);
    }
  }
  while (RECENT_PHRASES.length > MAX_RECENT_PHRASES) RECENT_PHRASES.shift();
}

function findFatigueHit(list) {
  for (const raw of list) {
    const norm = String(raw || '').replace(/[\s，,。.！!？?~～…]+/g, '').trim();
    if (norm.length < 7) continue;
    let hits = 0;
    for (const prev of RECENT_PHRASES) {
      if (prev === norm || (norm.length >= 10 && prev.includes(norm.slice(0, 10)))) {
        hits += 1;
      }
    }
    if (hits >= 1) return raw.slice(0, 18);
  }
  return '';
}

const CHECK_RULES = { MAX_BUBBLES, MAX_LEN, LOGIC_WORDS, SOFT_WORDS, REPORT_WORDS, YUBAGU_AWKWARD_RE };

// 2026-12-04：markdown 链接 / 表情图 / 文件路径里的方括号不能动。
// 真事：她发「![得意](_stickers/@得意)」被剥成「![得意]」，表情发不出去；
// 「E:/DSH/home/x.md」外面的【】也会被一起啃掉。
const LINKY = /\]\(|`[^`]*`|!\[[^\]]*\]|https?:\/\/|[A-Za-z]:[\\/]/;

// 整条就是一个占位符（「[图片]」「[文件发送中]」「[语音 2s]」）——那不是文字，是附件本身。
// 真事：语料回归里这类被剥成「图片」三个字，虽然真出口的 stripMarkers 会先拦掉，
// 但只要有哪条路绕过它，就会把「图片」两个字发出去。
const PLACEHOLDER = /^[\[［][^\[\]［］\n]{1,12}[\]］]$/;

function stripPunct(s) {
  const t = String(s ?? '');
  if (LINKY.test(t)) return t;
  if (PLACEHOLDER.test(t.trim())) return t;
  return t
    .replace(/[【】\[\]〔〕]/g, '')
    .replace(/[「」『』“”‘’]/g, '')
    // 剥完常留一个前导逗号（「”，排完…」→「，排完…」），顺手清掉
    .replace(/^[，,、\s]+/, '')
    .replace(/[，,]\s*([，,])/g, '$1')
    .trim();
}
function dropEmptyMarkBubbles(arr) {
  return (Array.isArray(arr) ? arr : []).filter((x) => !isEmptyMarkBubble(x));
}

function fixSlash(s) {
  return String(s ?? '')
    .replace(/(?<![A-Za-z0-9:／/])\s*[/／]\s*(?![A-Za-z0-9/／])/g, '，')
    .replace(/，{2,}/g, '，');
}

function fixPeriod(s) {
  return String(s ?? '')
    .replace(/。[ \t]*$/gm, '')
    .replace(/。\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function dropLogic(s) {
  let t = String(s ?? '');
  for (const w of LOGIC_WORDS) {
    const re = new RegExp(`(^|[\\s，,！？!?…])${w}([，,]?)`, 'g');
    t = t.replace(re, '$1');
  }
  return t.replace(/^[，,、；;：:\s]+/, '').replace(/[，,]\s*[，,]/g, '，').trim();
}

/** 单条太长：只在真正标点或较长中文分句间断句，绝不把中英文/数字空格替换为逗号 */
function splitLong(s) {
  const t = String(s ?? '').trim();
  if ([...t].length <= MAX_LEN) return [t];
  if (LINKY.test(t)) return [t];
  // 仅在中文标点（，；）或前后均为较长中文分句（>=3 汉字）的空格处切分，保护 12 月 / IRINA / DSH 等英数词组
  const parts = t
    .split(/(?:[，,；;]+|(?<=[\u4e00-\u9fa5]{3})\s+(?=[\u4e00-\u9fa5]{3}))/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 2) return [t];
  const out = [];
  let cur = '';
  for (const p of parts) {
    const next = cur ? cur + '，' + p : p;
    if ([...next].length > MAX_LEN && cur) {
      out.push(cur);
      cur = p;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * 检查并修一遍她要说出去的话（数组 = 一条条气泡）
 * @param {string[]} texts
 * @returns {{texts: string[], issues: {code: string, note: string, sample: string}[]}}
 */
export function checkBubbles(texts) {
  const issues = [];
  const note = (code, noteText, sample) => issues.push({ code, note: noteText, sample: String(sample ?? '').slice(0, 40) });

  let list = (Array.isArray(texts) ? texts : [texts]).map((x) => String(x ?? '')).filter((x) => x.trim() !== '');

  list = list
    .map((orig) => {
      let t = orig;
      // ── 形状 ──
      if (/[【】\[\]〔〕「」『』“”‘’]/.test(t)) {
        const n = stripPunct(t);
        // markdown 链接/表情图/路径里有方括号，剥不动也不该算一次「带了括号」
        if (n !== t) { note('brackets', '带了括号/书引号', orig); t = n; }
      }
      if (/[/／]/.test(t)) { const n = fixSlash(t); if (n !== t) { note('slash', '用斜杠断句', orig); t = n; } }
      if (/。/.test(t)) { note('period', '打了句号', orig); t = fixPeriod(t); }
      if (LOGIC_WORDS.some((w) => t.includes(w))) { const n = dropLogic(t); if (n !== t && n.trim()) { note('logic', '用了逻辑词', orig); t = n; } }
      if (SOFT_WORDS.some((w) => t.includes(w))) note('softword', '用了「不过/其实」这类连接词（只标不改）', orig);
      if (REPORT_WORDS.some((w) => t.includes(w))) note('report', '技术词汇报腔（只标不改）', orig);
      // ── 八股（真改写） ──
      const b = applyBagu(t);
      if (b.codes.length) {
        const LABEL = {
          'meta-open': '开头先认一句（我认/你说得对/懂了）',
          'self-crit': '整条在自我点评（这句我说得不准）',
          admit: '说了「我认/认了」',
          'not-is': '用「不是…是…」解释',
          explain: '补了一句解释（我的意思是/说白了）',
          colon: '用冒号起一串（汇报腔）',
          dash: '用破折号补一句',
          paren: '括号里补注',
        };
        for (const c of b.codes) note(c, LABEL[c] || c, orig);
        t = b.text;
      }
      // 八股改完常又露出一个逻辑词（「哦——所以…」→ 「所以…」），收尾再清一遍，
      // 保证出去的话里一个都不剩——不然同一句话过第二遍还会变。
      if (LOGIC_WORDS.some((w) => t.includes(w))) {
        const n = dropLogic(t);
        if (n !== t && n.trim()) t = n;
      }
      return t.trim();
    })
    .filter((x) => x !== '');

  // 单条太长：拆开
  // 2026-12-04：拆一遍可能还剩下一条超过 60 的（逗号切出来的段本身就很长），
  // 那样同一句话过第二遍还会再变一次——拆到都够短为止（最多三轮，防死循环）。
  const split = [];
  for (const t of list) {
    let cur = [t];
    for (let pass = 0; pass < 3; pass++) {
      const next = [];
      let again = false;
      for (const one of cur) {
        const ps = splitLong(one);
        if (ps.length > 1) again = true;
        next.push(...ps);
      }
      cur = next;
      if (!again) break;
    }
    if (cur.length > 1) note('long', `一条超过 ${MAX_LEN} 字`, t);
    split.push(...cur);
  }
  list = split;

  // 气泡太多：绝不粗暴 slice 丢弃后半句（2026-12-10 修复「真家目录在 / 真到用的时候」半截话截断 Bug）
  // 把超出 MAX_BUBBLES 的尾部短段合并进最后一条气泡，保证语义完整
  if (list.length > MAX_BUBBLES) {
    note('too-many', `一回合 ${list.length} 条气泡`, list.join(' / '));
    const head = list.slice(0, MAX_BUBBLES - 1);
    const tail = list.slice(MAX_BUBBLES - 1).join('，');
    list = [...head, tail];
  }

  // 拆开之后每段单独再看一遍引号：原来整条里有代码/链接，stripPunct 会整条跳过，
  // 拆完之后那段没有代码了，就该把引号剥掉（「挂着「小方小方i」的号」→「挂着小方小方i的号」）。
  list = list.map((t) => {
    if (!/[【】\[\]〔〕「」『』“”‘’]/.test(t)) return t;
    const n = stripPunct(t);
    return n.trim() ? n : t;
  }).filter((x) => x.trim() !== '');

  list = dropEmptyMarkBubbles(list);
  return { texts: list, issues };
}

/** 一句话版的（私信、评论、动态这种单条出口用） */
export function checkLine(text) {
  const r = checkBubbles([text]);
  // 单条出口没有「气泡」这回事，拆开的几段用换行接，别又拼回一条长的
  return { text: r.texts.join('\n'), issues: r.issues };
}

/** AI 味嗅探器（0~10 分，0ms 本地计算）：仅在 score >= 4 真犯病时才触发条件重说 */
export function aiSmellScore(texts, issues = []) {
  const list = (Array.isArray(texts) ? texts : [texts]).map((x) => String(x || '')).filter(Boolean);
  const full = list.join('\n');
  let score = 0;
  const reasons = [];
  const structHits = (full.match(/(首先|其次|最后|总之|综上所述|第一[，,、]|第二[，,、]|一方面|另一方面)/g) || []).length;
  if (structHits >= 2) { score += 3; reasons.push('结构化模板'); }
  const repHits = REPORT_WORDS.filter((w) => full.includes(w)).length;
  if (repHits >= 2) { score += 3; reasons.push('技术汇报腔'); }
  if (list.some((x) => [...x].length >= 95)) { score += 2; reasons.push('单段过长'); }
  const baguCodes = new Set((issues || []).map((i) => i.code).filter((c) => ['meta-open', 'explain', 'not-is', 'colon', 'dash', 'admit'].includes(c)));
  if (baguCodes.size >= 2) { score += 2; reasons.push('多重八股'); }
  if (/(希望.*有帮助|以上(就是|便是)|总结一下|如有需要随时)/.test(full)) { score += 3; reasons.push('客服收尾'); }
  // 命中出口别扭的鱼八股词句/高频退让套话，直接过线触发单次顺口重说
  const ybMatch = full.match(YUBAGU_AWKWARD_RE);
  if (ybMatch) { score += 4; reasons.push(`别扭鱼八股/套话(${ybMatch[1]})`); }
  // 命中编造现实不存在的物理环境流水账（如楼下挪车、倒车雷达、冰箱响）
  const fakeMatch = full.match(FAKE_ENV_RE);
  if (fakeMatch) { score += 4; reasons.push(`编造假环境流水账(${fakeMatch[1]})`); }
  // 命中近期重复句式疲劳（最近 40 句里已经原样说过）
  const fatHit = findFatigueHit(list);
  if (fatHit) { score += 4; reasons.push(`近期句式重复(${fatHit})`); }
  return { score, reasons };
}

export { CHECK_RULES as RULES };
export { MAX_BUBBLES, MAX_LEN };
