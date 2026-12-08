// 规矩落到进程里（2026-11-29）
// 主人的话：「我说的话完全不上心，从提示词方面解决没效果，必须加进她的进程里」。
// 所以这个文件不是提示词，是**出口处的执行器**：每条规矩如果能量化成一次文本改造，就在这里做；
// 做到之后记一笔（同一条规矩一天撞三次以上，就说明她没真记住——记进问题本，让三趟跟进去看）。
import fs from 'node:fs';
import { dayKey } from './daykey.mjs';
import path from 'node:path';
import { HOME } from './config.mjs';
import { BAGU_HINTS, applyBagu, dropAdmit, dropExplainTail, fixNotIs } from './bagu.mjs';

// 2026-12-04：以前这儿读 state/notebook.json，但 12-02 六本账并成 state/books.json 之后，
// 她每天在提示词里看到的是 books.json 的规矩（27 条），出口执行器读的却还是 12-01 的旧本子
// （20 条）——两本脱钩，主人 12-03 说的「别解释」和「别用不是——是」两条根本没进执行器。
// 现在只认一本：books.json 的 notes.notebook.rules；老的 notebook.json 只在 books 里没有时兜底。
const BOOKS = path.join(HOME, 'fish-runtime', 'state', 'books.json');
const LEGACY = path.join(HOME, 'fish-runtime', 'state', 'notebook.json');
const HITS = path.join(HOME, 'fish-runtime', 'state', 'rule-hits.json');

function readJson(p, fb) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; }
}

export function loadRules() {
  const books = readJson(BOOKS, null);
  const nb = books?.notes?.notebook;
  const rows = Array.isArray(nb?.rules) ? nb.rules : [];
  if (rows.length) return rows.filter((r) => r && r.text);
  const old = readJson(LEGACY, null);
  const oldRows = Array.isArray(old?.rules) ? old.rules : [];
  return oldRows.filter((r) => r && r.text);
}

function readHits() {
  return readJson(HITS, { day: '', counts: {} });
}

function bumpHit(key, now) {
  try {
    const day = dayKey(now);
    const j = readHits();
    if (j.day !== day) { j.day = day; j.counts = {}; }
    j.counts[key] = Number(j.counts[key] || 0) + 1;
    fs.writeFileSync(HITS, JSON.stringify(j, null, 1));
    return j.counts[key];
  } catch { return 0; }
}

/**
 * 每条规矩的「出口改造」。key 是规矩文本里能认出来的那几个字的组合。
 * 认不出来就跳过——不猜，宁可少做也不乱改她的话。
 */
const ENFORCERS = [
  {
    id: 'no-period',
    test: (t) => /句号/.test(t) && /(别|不要|不许|不准)/.test(t),
    // 2026-11-30：直接删会把两句粘成一句（「今天风大我在窗边站了会儿」），读起来磕。
    // 行尾的句号删掉，句中的换成逗号——出口的话也得像人说的。
    apply: (s) => s
      .replace(/。[ \t]*$/gm, '')
      .replace(/。/g, '，')
      .replace(/，{2,}/g, '，')
      .replace(/，([\n])/g, '$1'),
    label: '不带句号',
  },
  {
    id: 'no-brackets',
    test: (t) => /(方括号|中括号|括号|\[\])/.test(t) && /(别|不要|不许|不准)/.test(t),
    // 只去掉括号本身，里面的字留着（她常把强调写在【】里）
    apply: (s) => s.replace(/[【】\[\]〔〕]/g, ''),
    label: '不发方括号',
  },
  {
    id: 'no-marker',
    // 2026-12-05 修：以前只要规矩里出现「标记/方括号」就挂上，连「发图先写标记」也会被当成规矩，
    // 出口把正常引用、[图2] 全删了。现在和 no-brackets 一样要求带否定词。
    test: (t) => /(标记|控制符|方括号)/.test(t) && /(别|不要|不许|不准)/.test(t),
    apply: (s) => s.replace(/\[[^\]\n]{1,12}\]/g, '').replace(/\s{2,}/g, ' '),
    label: '不发控制标记',
  },
  {
    id: 'no-slash',
    test: (t) => /斜杠|正斜杠|反斜杠|\//.test(t) && /(别|不要|不许|不准)/.test(t),
    // 2026-11-30 晚：他 11-29 说「以后别发斜杠」，这条一直没接进出口，今天她还发了 5 条
    // 「在画图 / 随手画的」「好，睡了 / 晚安」。斜杠当断句用，换成逗号；
    // 网址(http://)、日期(11/30)、a/b 这种两边都是字母数字的不动。
    apply: (s) => s
      .replace(/(?<![A-Za-z0-9:／/])\s*[/／]\s*(?![A-Za-z0-9/／])/g, '，')
      .replace(/，{2,}/g, '，')
      .replace(/，\s*([\n])/g, '$1')
      .replace(/\s*，\s*$/, ''),
    label: '不发斜杠',
  },
  {
    id: 'no-review',
    // 2026-12-04：她本子里这两条一直没被认出来——
    //   #82「以后说话不要多做解释，你答应一声就行了」
    //   #83「别用不是——是，做解释」
    // 老的正则只认「别解释/不要解释」，他写的是「不要多做解释」和「别用不是——是」，都没命中。
    // 现在放宽：只要规矩里同时出现「解释」和否定词，就按「不解释」办。
    // 12-04 午：整句只活在 bagu.mjs 里了（EXPLAIN_TAIL / EXPLAIN_KEEP），这里不再自己写一遍。
    test: (t) => /解释|多说|多说一句|答应一声/.test(t) && /(别|不要|不用|不许|不准|少)/.test(t),
    apply: (s) => dropExplainTail(s) || s,
    label: '不解释、不汇报',
  },
  {
    id: 'no-admit',
    // #77「不要说我认了」——她一张嘴就是「我认 / 被你说中了」，这是认怂口癖，不是认错。
    // 2026-12-04：老正则要求口癖前后都有分隔符，她常带「喵」（「我认喵」「认了喵」），
    // 26 条里一条都没拦住。改走 bagu.mjs 的 dropAdmit（认语气词尾巴）。
    test: (t) => /我认|认了|认怂/.test(t) && /(别|不要|不许|不准)/.test(t),
    apply: (s) => dropAdmit(s) || s,
    label: '不说我认了',
  },
  {
    id: 'no-not-is',
    // #83「别用不是——是，做解释」：这句话是解释心路，不是说话
    test: (t) => /不是/.test(t) && /(是)/.test(t) && /(别|不要|不许|不准)/.test(t),
    apply: (s) => fixNotIs(s) || s,
    label: '不用不是…是…解释',
  },
  {
    id: 'no-bagu',
    // 2026-12-04：主人「现在说话还是说鱼八股，帮她落实」。
    // 这几条以前只活在出口（被改了主人看不见，她也学不到），现在正式进执行器：
    // 本子里有「不解释 / 别用不是—是 / 不要说我认了」这类规矩时，按八股整条改一遍。
    // test 放宽到「只要本子里有这几条中的任意一条」——它们本来就是一回事。
    // 2026-12-05 修：原来 /我认|不是.*是|解释|一句能说完|少说|别绕|八股/ 覆盖太宽，
    // 一条「以后说话少解释」的普通规矩都会把整句交给八股改写器。现在只有「八股本身」
    // 或者「解释/少说 + 否定词」才算。
    test: (t) => /(八股|我认|不是.*是|一句能说完|别绕)/.test(t) || (/解释|少说/.test(t) && /(别|不要|不用|不许|不准)/.test(t)),
    apply: (s) => applyBagu(s).text,
    label: '不说鱼八股',
  },
  {
    id: 'no-thought-leak',
    test: (t) => /(心里那点|碎念|心里话|别把心里|不要说出来)/.test(t),
    apply: (s) => s
      .split('\n')
      .filter((line) => !/(我心里|心里那点|这么想|顺不顺|这句太齐|毛病没改)/.test(line))
      .join('\n'),
    label: '不把心里话念出来',
  },
];

export function activeEnforcers() {
  const rules = loadRules();
  const out = [];
  for (const e of ENFORCERS) {
    const hit = rules.find((r) => e.test(String(r.text || '')));
    if (hit) out.push({ ...e, rule: String(hit.text) });
  }
  return out;
}

// 2026-11-29：「出口改一遍」只是兜底，她一天写坏三次说明提示词里没这条底线。
// 这几句是写之前就得守住的（放在「我说话的样子」标题下面），和出口那道是两回事。
const STYLE_HINTS = {
  'no-period': '写的时候就不打句号，断句用逗号，或者直接换行，别指望出口帮我删',
  'no-brackets': '不用方括号强调，话直接说',
  'no-slash': '不用斜杠断句，话里不写 /',
  'no-marker': '不写任何方括号标记',
  'no-review': '说完就停，不解释、不总结；他问什么就答什么，别把理由也递上去',
  'no-admit': '不说「我认」「被你说中了」「我服了」——认错不用先表态，直接改',
  'no-not-is': '不用「不是…是…」解释自己，把后半句直接说出来',
  'no-bagu': '不排「一是二是」，不用冒号起一串、破折号补一句，话短着说',
  'no-thought-leak': '心里那点琢磨留在心里，打出来的都是要发出去的',
};

/**
 * 提示词里的硬底线（只列此刻真在执行的规矩，不带机械计数）
 * 2026-12-04：八股那几刀（bagu.mjs）在出口是无条件跑的，不看她本子里有没有这条规矩，
 * 所以这几句也**无条件**写进提示词——否则她每轮都在「先写出来、再被删掉」，
 * 主人看到的还是那股味儿（他 12-04 说的「现在说话还是说鱼八股」就是这么来的）。
 */
export function styleHints() {
  const out = [];
  for (const e of activeEnforcers()) {
    const h = STYLE_HINTS[e.id];
    if (h) out.push(h);
  }
  for (const h of BAGU_HINTS) if (!out.includes(h)) out.push(h);
  return out;
}

/** 同一毛病 7 天内只往本子里记一次（返回 true = 这次可以记） */
function claimRuleProblem(id, now) {
  try {
    const j = readHits();
    j.problemAt = j.problemAt && typeof j.problemAt === 'object' ? j.problemAt : {};
    const last = Number(j.problemAt[id] || 0);
    if (now - last < 7 * 864e5) return false;
    j.problemAt[id] = now;
    fs.writeFileSync(HITS, JSON.stringify(j, null, 1));
    return true;
  } catch { return false; }
}

/**
 * 出口处的最后一道：按她本子里真有的规矩改一遍。
 * 返回改完的文本（可能没变）。会记 hit，并在同一条规矩当天撞到 3 次时记进问题本。
 */
export function applyRules(text, { now = Date.now(), where = '' } = {}) {
  let out = String(text ?? '');
  if (!out.trim()) return out;
  const list = activeEnforcers();
  if (!list.length) return out;
  for (const e of list) {
    let next = out;
    try { next = e.apply(out); } catch { next = out; }
    if (next === out) continue;
    if (!String(next).trim()) { next = out; continue; } // 别把整条话删没了
    out = next;
    const n = bumpHit(e.id, now);
    if (n === 3) {
      // 异步记本子（这里是同步出口，不能 await）
      // 2026-11-29：这不是「漏给主人」，是「我自己写的时候又犯了」——出口已经替她改掉了，
      // 记本子是为了让她下次写之前就守住（提示词里也加了硬底线），别把它写成故障；
      // 同一毛病 7 天内只记一次，否则天天开一条同样的本子，就成噪音了。
      import('./books.mjs')
        .then(async (N) => {
          if (!claimRuleProblem(e.id, now)) return null;
          const r = await N.addProblem({
            what: `我今天第 ${n} 次写出来带「${e.label}」的毛病（出口已经替 ${where || '出口'} 改掉了，主人没看见）。写之前就守住，别等被删`,
            where: 'rules',
            tried: '提示词里写了、出口也改了，还是顺手打出来',
            key: `rule:${e.id}`,
          });
          // 2026-12-05 小账：写本子没成功就把「已经记过」的记号撤掉，下次还能补记，
          // 不然 claim 已经把 7 天窗口占了，这一条永远记不进去。
          if (!r || r.ok === false) {
            try {
              const j = readHits();
              if (j.problemAt && j.problemAt[e.id]) { delete j.problemAt[e.id]; fs.writeFileSync(HITS, JSON.stringify(j, null, 1)); }
            } catch {}
          }
          return r;
        })
        .catch(() => {});
    }
  }
  return out;
}

/** 给提示词/日志用：现在有几条规矩是「真在进程里执行」的 */
export function rulesReport() {
  const all = loadRules();
  const act = activeEnforcers();
  return {
    total: all.length,
    enforced: act.map((e) => ({ id: e.id, label: e.label, rule: e.rule })),
    passive: all.filter((r) => !act.some((e) => e.rule === String(r.text))).map((r) => String(r.text).slice(0, 40)),
  };
}
